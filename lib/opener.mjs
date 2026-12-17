/**
 * Core local file & directory action engine for Antigravity File Opener.
 *
 * Shared by both:
 * 1) Sidecar Aux Pane server (`sidecars/file_opener/main.mjs`)
 * 2) Stdio MCP App server (`mcp/server.mjs`)
 *
 * Zero external dependencies. Uses safe argument arrays / environment variables
 * to prevent shell injection and handle spaces, CJK characters, brackets, and
 * special symbols cleanly on Windows (with macOS/Linux fallbacks).
 */
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, normalize, parse as parsePath, resolve as resolvePath } from 'node:path';

const IS_WIN = platform() === 'win32';
const IS_MAC = platform() === 'darwin';

const MAX_COPY_CONTENT_BYTES = 5 * 1024 * 1024; // 5 MiB
const BINARY_PROBE_BYTES = 8192;

let appCache = { at: 0, list: null, map: null };
// Cache detected installed apps for 30 minutes so right-clicking never blocks on `where.exe`
const APP_CACHE_TTL_MS = 30 * 60 * 1000;

/**
 * Classify extension into UI icon/badge categories.
 */
export function classifyExtension(ext, isDir = false) {
  if (isDir) return 'folder';
  const e = String(ext || '').toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp', '.ico', '.psd', '.tga', '.dds', '.astc'].includes(e)) {
    return 'image';
  }
  if (['.spine', '.skel', '.atlas', '.prefab', '.fire', '.scene', '.anim', '.mat', '.fbx', '.gltf', '.glb'].includes(e)) {
    return 'asset';
  }
  if (['.zip', '.7z', '.rar', '.tar', '.gz', '.tgz', '.asar'].includes(e)) {
    return 'archive';
  }
  if (['.md', '.txt', '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.csv', '.html', '.htm'].includes(e)) {
    return 'doc';
  }
  if (['.json', '.jsonl', '.yaml', '.yml', '.toml', '.ini', '.xml', '.env', '.meta'].includes(e)) {
    return 'config';
  }
  if (['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.go', '.rs', '.c', '.cpp', '.h', '.cs', '.java', '.ps1', '.sh', '.bat', '.cmd', '.css', '.scss', '.vue'].includes(e)) {
    return 'code';
  }
  if (['.exe', '.msi', '.dll', '.so', '.dylib'].includes(e)) {
    return 'binary';
  }
  return 'file';
}

/**
 * Parse and normalize any file reference:
 * - `file:///F:/dir/file.ts#L10-L20`
 * - `F:\dir\file.ts:10:5`
 * - `C:/Users/you/...`
 */
export function normalizeTargetInput(rawInput) {
  if (typeof rawInput !== 'string') return null;
  let s = rawInput.trim();
  if (!s) return null;

  // Strip surrounding quotes or backticks if pasted
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")) || (s.startsWith('`') && s.endsWith('`'))) {
    s = s.slice(1, -1).trim();
  }
  if (!s) return null;

  let line = null;
  let endLine = null;

  // Extract #L12 or #L12-L34 anchor
  const hashMatch = /#L(\d+)(?:-L?(\d+))?$/i.exec(s);
  if (hashMatch) {
    line = Number(hashMatch[1]) || null;
    endLine = hashMatch[2] ? Number(hashMatch[2]) || null : null;
    s = s.slice(0, hashMatch.index);
  }

  // Handle file:// URI
  if (/^file:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      let p = decodeURIComponent(u.pathname || '');
      if (IS_WIN) {
        // `/C:/foo` -> `C:/foo`
        if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
        if (u.host && u.host.toLowerCase() !== 'localhost') {
          p = `//${u.host}${p}`;
        }
      }
      s = p;
    } catch {
      s = s.replace(/^file:\/\/\/?/i, '');
      try {
        s = decodeURIComponent(s);
      } catch {}
    }
  } else {
    // Decode percent-encoded sequences if it came from a partial markdown link
    if (/%[0-9A-Fa-f]{2}/.test(s)) {
      try {
        const decoded = decodeURIComponent(s);
        if (decoded) s = decoded;
      } catch {}
    }
  }

  // Extract trailing `:line` or `:line:col` (avoid stripping Windows drive `C:`)
  const colonMatch = /^(.*[A-Za-z]:[\\/][^:]+|\/[^:]+):(\d+)(?::(\d+))?$/.exec(s);
  if (colonMatch) {
    s = colonMatch[1];
    if (!line) line = Number(colonMatch[2]) || null;
  }

  // Reject obvious template placeholders or URLs
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) return null;
  if (/[<>|?*\0]/.test(s)) return null;

  // Expand `~/`
  if (s === '~' || s.startsWith('~/') || s.startsWith('~\\')) {
    s = join(homedir(), s.slice(1));
  }

  if (IS_WIN) {
    // Ensure drive letter uppercase consistency: `f:/foo` -> `F:\foo`
    if (/^[a-z]:[\\/]/i.test(s)) {
      s = s[0].toUpperCase() + s.slice(1);
    }
  }

  if (!isAbsolute(s)) return null;

  const normPath = normalize(resolvePath(s));
  // Trim trailing slash unless root (`F:\` or `/`)
  const root = parsePath(normPath).root;
  const cleanPath = normPath.length > root.length ? normPath.replace(/[\\/]+$/, '') : normPath;
  const posixPath = cleanPath.replace(/\\/g, '/');
  const fileUri = encodeURI(
    IS_WIN && /^[A-Za-z]:\//.test(posixPath) ? `file:///${posixPath}` : `file://${posixPath}`,
  );

  let exists = false;
  let isDir = false;
  let isFile = false;
  let size = 0;
  let mtimeMs = 0;

  try {
    const st = statSync(cleanPath);
    exists = true;
    isDir = st.isDirectory();
    isFile = st.isFile();
    size = isFile ? st.size : 0;
    mtimeMs = st.mtimeMs;
  } catch {
    // If non-existent, guess directory vs file heuristically from raw input trailing slash
    if (/[\\/]$/.test(rawInput.trim())) {
      isDir = true;
    }
  }

  const name = basename(cleanPath) || cleanPath;
  const ext = isDir ? '' : extname(name);
  const parentDir = dirname(cleanPath);
  const parentName = basename(parentDir) || parentDir;

  return {
    path: cleanPath,
    posixPath,
    fileUri: line ? `${fileUri}#L${line}${endLine ? `-L${endLine}` : ''}` : fileUri,
    baseFileUri: fileUri,
    line,
    endLine,
    exists,
    isDir,
    isFile,
    size,
    mtimeMs,
    name,
    ext,
    extCategory: classifyExtension(ext, isDir),
    parentDir,
    parentName,
  };
}

function executableExists(p) {
  if (!p) return false;
  if (existsSync(p)) return true;
  try {
    // Windows Store App Execution Aliases (e.g. WindowsApps\wt.exe) fail statSync/existsSync
    // because CreateFile cannot follow IO_REPARSE_TAG_APPEXECLINK, while lstatSync succeeds.
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

function findCommandOnPath(cmd) {
  try {
    if (IS_WIN) {
      const out = execFileSync('where.exe', [cmd], {
        encoding: 'utf-8',
        timeout: 1500,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      });
      const first = out.split(/\r?\n/).map((l) => l.trim()).find((l) => l && executableExists(l));
      return first || null;
    }
    const out = execFileSync('which', [cmd], {
      encoding: 'utf-8',
      timeout: 1500,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out && executableExists(out) ? out : null;
  } catch {
    return null;
  }
}

function findExistingPath(candidates) {
  for (const p of candidates) {
    if (p && executableExists(p)) return p;
  }
  return null;
}

function detectVisualStudioExe() {
  if (!IS_WIN) return null;
  const direct = findExistingPath([
    'C:\\Program Files\\Microsoft Visual Studio\\18\\Community\\Common7\\IDE\\devenv.exe',
    'C:\\Program Files\\Microsoft Visual Studio\\18\\Professional\\Common7\\IDE\\devenv.exe',
    'C:\\Program Files\\Microsoft Visual Studio\\18\\Enterprise\\Common7\\IDE\\devenv.exe',
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\Common7\\IDE\\devenv.exe',
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\Professional\\Common7\\IDE\\devenv.exe',
    'C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise\\Common7\\IDE\\devenv.exe',
  ]);
  if (direct) return direct;

  const vswhere = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\Installer\\vswhere.exe';
  if (existsSync(vswhere)) {
    try {
      const out = execFileSync(vswhere, ['-latest', '-property', 'productPath'], {
        encoding: 'utf-8',
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
        windowsHide: true,
      }).trim();
      if (out && existsSync(out)) return out;
    } catch {}
  }
  return findCommandOnPath('devenv.exe');
}

/**
 * Discover installed external openers/editors/terminals on this machine.
 */
export function detectAvailableApps(force = false) {
  const now = Date.now();
  if (!force && appCache.list && now - appCache.at < APP_CACHE_TTL_MS) {
    return appCache;
  }

  const localAppData = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  const progFiles = process.env.ProgramFiles || 'C:\\Program Files';
  const progFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const macHomeApps = join(homedir(), 'Applications');

  const vscodeExe = IS_WIN
    ? findExistingPath([
        join(localAppData, 'Programs', 'Microsoft VS Code', 'Code.exe'),
        join(progFiles, 'Microsoft VS Code', 'Code.exe'),
      ]) || findCommandOnPath('code.cmd')
    : IS_MAC
      ? findExistingPath([
          '/Applications/Visual Studio Code.app/Contents/Resources/app/bin/code',
          join(macHomeApps, 'Visual Studio Code.app/Contents/Resources/app/bin/code'),
        ]) || findCommandOnPath('code') || findExistingPath([
          '/Applications/Visual Studio Code.app',
          join(macHomeApps, 'Visual Studio Code.app'),
        ])
      : findCommandOnPath('code');

  const cursorExe = IS_WIN
    ? findExistingPath([
        join(localAppData, 'Programs', 'cursor', 'Cursor.exe'),
        join(progFiles, 'Cursor', 'Cursor.exe'),
      ]) || findCommandOnPath('cursor.cmd')
    : IS_MAC
      ? findExistingPath([
          '/Applications/Cursor.app/Contents/Resources/app/bin/cursor',
          join(macHomeApps, 'Cursor.app/Contents/Resources/app/bin/cursor'),
          '/Applications/Cursor.app',
          join(macHomeApps, 'Cursor.app'),
        ]) || findCommandOnPath('cursor')
      : findCommandOnPath('cursor');

  const vsExe = detectVisualStudioExe();

  const xcodeExe = IS_MAC
    ? findExistingPath(['/Applications/Xcode.app', join(macHomeApps, 'Xcode.app')])
    : null;

  const agyExe = IS_WIN
    ? findExistingPath([
        join(localAppData, 'Programs', 'Antigravity', 'Antigravity.exe'),
        join(progFiles, 'Antigravity', 'Antigravity.exe'),
      ]) || findCommandOnPath('agy.cmd') || findCommandOnPath('agy')
    : IS_MAC
      ? findExistingPath([
          '/Applications/Antigravity.app/Contents/Resources/app/bin/agy',
          join(macHomeApps, 'Antigravity.app/Contents/Resources/app/bin/agy'),
        ]) || findCommandOnPath('agy') || findExistingPath([
          '/Applications/Antigravity.app',
          join(macHomeApps, 'Antigravity.app'),
        ])
      : findCommandOnPath('agy');

  const ghDesktopExe = IS_WIN
    ? findExistingPath([
        join(localAppData, 'GitHubDesktop', 'GitHubDesktop.exe'),
      ])
    : IS_MAC
      ? findExistingPath([
          '/Applications/GitHub Desktop.app',
          join(macHomeApps, 'GitHub Desktop.app'),
        ])
      : null;

  const wtExe = IS_WIN
    ? findExistingPath([
        join(localAppData, 'Microsoft', 'WindowsApps', 'wt.exe'),
      ]) || findCommandOnPath('wt.exe')
    : null;

  const macTerminalApp = IS_MAC
    ? findExistingPath([
        '/System/Applications/Utilities/Terminal.app',
        '/Applications/Utilities/Terminal.app',
      ])
    : null;

  const itermExe = IS_MAC
    ? findExistingPath(['/Applications/iTerm.app', join(macHomeApps, 'iTerm.app')])
    : null;

  const pwshExe = IS_WIN
    ? findCommandOnPath('pwsh.exe') || findExistingPath([
        join(progFiles, 'PowerShell', '7', 'pwsh.exe'),
        'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
      ])
    : null;

  const gitBashExe = IS_WIN
    ? findExistingPath([
        join(progFiles, 'Git', 'git-bash.exe'),
        join(progFilesX86, 'Git', 'git-bash.exe'),
        join(localAppData, 'Programs', 'Git', 'git-bash.exe'),
      ])
    : null;

  const apps = [
    {
      id: 'vscode',
      label: 'VS Code',
      available: Boolean(vscodeExe),
      exe: vscodeExe,
      supportsLine: true,
    },
    {
      id: 'cursor',
      label: 'Cursor',
      available: Boolean(cursorExe),
      exe: cursorExe,
      supportsLine: true,
    },
    {
      id: 'visualstudio',
      label: 'Visual Studio',
      available: Boolean(vsExe),
      exe: vsExe,
      supportsLine: false,
    },
    {
      id: 'xcode',
      label: 'Xcode',
      available: Boolean(xcodeExe),
      exe: xcodeExe,
      supportsLine: true,
    },
    {
      id: 'antigravity',
      label: 'Antigravity',
      available: Boolean(agyExe),
      exe: agyExe,
      supportsLine: true,
    },
    {
      id: 'github_desktop',
      label: 'GitHub Desktop',
      available: Boolean(ghDesktopExe),
      exe: ghDesktopExe,
      supportsLine: false,
    },
    {
      id: 'default_app',
      label: 'Default app',
      available: true,
      exe: null,
      supportsLine: false,
    },
    {
      id: 'explorer',
      label: IS_MAC ? 'Finder' : 'File Explorer',
      available: true,
      exe: IS_WIN ? 'explorer.exe' : (IS_MAC ? '/System/Library/CoreServices/Finder.app' : null),
      supportsLine: false,
    },
    {
      id: 'terminal',
      label: 'Terminal',
      available: IS_WIN ? Boolean(wtExe || pwshExe) : true,
      exe: IS_WIN ? (wtExe || pwshExe) : macTerminalApp,
      supportsLine: false,
    },
    {
      id: 'iterm',
      label: 'iTerm2',
      available: Boolean(itermExe),
      exe: itermExe,
      supportsLine: false,
    },
    {
      id: 'powershell',
      label: 'PowerShell',
      available: IS_WIN && Boolean(pwshExe),
      exe: pwshExe,
      supportsLine: false,
    },
    {
      id: 'git_bash',
      label: 'Git Bash',
      available: Boolean(gitBashExe),
      exe: gitBashExe,
      supportsLine: false,
    },
  ];

  const map = Object.fromEntries(apps.map((a) => [a.id, a]));
  appCache = { at: now, list: apps, map };
  return appCache;
}

function spawnDetached(command, args = [], options = {}) {
  return new Promise((resolve, reject) => {
    try {
      const child = spawn(command, args, {
        detached: true,
        stdio: 'ignore',
        windowsHide: Boolean(options.windowsHide),
        windowsVerbatimArguments: Boolean(options.windowsVerbatimArguments),
        cwd: options.cwd || undefined,
        env: options.env ? { ...process.env, ...options.env } : process.env,
      });
      child.once('error', (err) => reject(err));
      // Resolve shortly after spawn succeeds without error
      setTimeout(() => {
        try {
          child.unref();
        } catch {}
        resolve();
      }, 45);
    } catch (err) {
      reject(err);
    }
  });
}

function findNearestExistingDir(targetPath) {
  let cur = targetPath;
  for (let i = 0; i < 24; i++) {
    try {
      const st = statSync(cur);
      if (st.isDirectory()) return cur;
      if (st.isFile()) return dirname(cur);
    } catch {}
    const parent = dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  return null;
}

function findGitRepoRoot(startPath) {
  let cur = findNearestExistingDir(startPath);
  while (cur) {
    if (existsSync(join(cur, '.git'))) return cur;
    const parent = dirname(cur);
    if (!parent || parent === cur) break;
    cur = parent;
  }
  return null;
}

/**
 * Write text directly to OS clipboard (essential fallback when iframe CSP blocks navigator.clipboard).
 */
export function copyTextToSystemClipboard(text) {
  const value = String(text ?? '');
  if (IS_WIN) {
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', 'Set-Clipboard -Value $env:FO_CLIP_TEXT'],
      {
        env: { ...process.env, FO_CLIP_TEXT: value },
        timeout: 4000,
        stdio: 'ignore',
        windowsHide: true,
      },
    );
    return true;
  }
  if (IS_MAC) {
    const child = spawn('pbcopy', [], { stdio: ['pipe', 'ignore', 'ignore'] });
    child.stdin.end(value, 'utf-8');
    return true;
  }
  const child = spawn('xclip', ['-selection', 'clipboard'], { stdio: ['pipe', 'ignore', 'ignore'] });
  child.stdin.end(value, 'utf-8');
  return true;
}

function readUtf8FileForCopy(filePath) {
  const st = statSync(filePath);
  if (!st.isFile()) {
    throw new Error('目标不是文件，无法复制文件内容');
  }
  if (st.size > MAX_COPY_CONTENT_BYTES) {
    throw new Error(`文件过大 (${(st.size / (1024 * 1024)).toFixed(1)} MB)，超过 5 MB 剪贴板安全上限`);
  }
  if (st.size === 0) {
    return { content: '', lines: 0, size: 0 };
  }
  const probeLen = Math.min(st.size, BINARY_PROBE_BYTES);
  const probeBuf = Buffer.allocUnsafe(probeLen);
  const fd = openSync(filePath, 'r');
  try {
    const bytesRead = readSync(fd, probeBuf, 0, probeLen, 0);
    for (let i = 0; i < bytesRead; i++) {
      if (probeBuf[i] === 0) {
        throw new Error('检测到二进制文件，不支持复制为纯文本内容');
      }
    }
  } finally {
    closeSync(fd);
  }
  const content = readFileSync(filePath, 'utf-8');
  const lines = content.split(/\r?\n/).length;
  return { content, lines, size: st.size };
}

function runWindowsSaveAsDialog(info) {
  return new Promise((resolve) => {
    const isDir = info.isDir;
    const defaultName = isDir ? `${info.name}.zip` : info.name;
    const ext = isDir ? '.zip' : (info.ext || '');
    const filter = ext
      ? `*${ext}|*${ext}|All Files (*.*)|*.*`
      : 'All Files (*.*)|*.*';

    const psScript = `
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.SaveFileDialog
$dlg.Title = if ($env:FO_IS_DIR -eq '1') { '将文件夹打包另存为 ZIP...' } else { '另存为...' }
$dlg.FileName = $env:FO_DEFAULT_NAME
$dlg.Filter = $env:FO_FILTER
$dlg.InitialDirectory = $env:FO_INIT_DIR
$dlg.OverwritePrompt = $true
$top = New-Object System.Windows.Forms.Form
$top.TopMost = $true
$top.ShowInTaskbar = $false
$res = $dlg.ShowDialog($top)
$top.Dispose()
if ($res -ne [System.Windows.Forms.DialogResult]::OK -or [string]::IsNullOrWhiteSpace($dlg.FileName)) {
  Write-Output 'CANCELLED'
  exit 0
}
$dst = $dlg.FileName
if ($env:FO_IS_DIR -eq '1') {
  if (Test-Path -LiteralPath $dst) { Remove-Item -LiteralPath $dst -Force }
  Compress-Archive -LiteralPath $env:FO_SRC -DestinationPath $dst -Force
} else {
  Copy-Item -LiteralPath $env:FO_SRC -Destination $dst -Force
}
Write-Output ("SAVED:" + $dst)
`;

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-Sta', '-WindowStyle', 'Hidden', '-Command', psScript],
      {
        env: {
          ...process.env,
          FO_SRC: info.path,
          FO_IS_DIR: isDir ? '1' : '0',
          FO_DEFAULT_NAME: defaultName,
          FO_FILTER: filter,
          FO_INIT_DIR: findNearestExistingDir(info.parentDir) || homedir(),
        },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );

    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString('utf-8'); });
    child.stderr.on('data', (d) => { stderr += d.toString('utf-8'); });
    child.on('close', (code) => {
      const out = stdout.trim();
      if (out.startsWith('SAVED:')) {
        const savedPath = out.slice('SAVED:'.length).trim();
        resolve({
          ok: true,
          savedPath,
          message: isDir ? `已打包另存至 ${basename(savedPath)}` : `已另存至 ${basename(savedPath)}`,
        });
      } else if (out.includes('CANCELLED')) {
        resolve({ ok: true, cancelled: true, message: '已取消另存为' });
      } else {
        resolve({
          ok: false,
          message: `另存为失败 (exit ${code}): ${(stderr || out || '未知错误').trim().slice(0, 160)}`,
        });
      }
    });
    child.on('error', (err) => {
      resolve({ ok: false, message: `无法调起另存为对话框: ${err.message}` });
    });
  });
}

function runMacSaveAsDialog(info) {
  return new Promise((resolve) => {
    const isDir = info.isDir;
    const defaultName = isDir ? `${info.name}.zip` : info.name;
    const initDir = findNearestExistingDir(info.parentDir) || homedir();

    // Use JXA (JavaScript for Automation) + env vars so filenames with quotes/spaces/CJK never break escaping
    const jxaScript = `
ObjC.import('stdlib');
const app = Application.currentApplication();
app.includeStandardAdditions = true;
app.activate();
const promptText = $.getenv('FO_IS_DIR') === '1' ? '将文件夹打包另存为 ZIP...' : '另存为...';
const defName = $.getenv('FO_DEFAULT_NAME');
const initDir = $.getenv('FO_INIT_DIR');
try {
  const chosen = app.chooseFileName({
    withPrompt: promptText,
    defaultName: defName,
    defaultLocation: Path(initDir),
  });
  console.log('DEST:' + chosen.toString());
} catch (e) {
  console.log('CANCELLED');
}
`;

    const child = spawn('osascript', ['-l', 'JavaScript', '-e', jxaScript], {
      env: {
        ...process.env,
        FO_IS_DIR: isDir ? '1' : '0',
        FO_DEFAULT_NAME: defaultName,
        FO_INIT_DIR: initDir,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let combined = '';
    child.stdout.on('data', (d) => { combined += d.toString('utf-8'); });
    child.stderr.on('data', (d) => { combined += d.toString('utf-8'); });
    child.on('close', () => {
      const destLine = combined.split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith('DEST:'));
      if (!destLine) {
        resolve({ ok: true, cancelled: true, message: '已取消另存为' });
        return;
      }
      const dst = destLine.slice('DEST:'.length).trim();
      if (!dst) {
        resolve({ ok: true, cancelled: true, message: '已取消另存为' });
        return;
      }
      try {
        if (isDir) {
          execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', info.path, dst], {
            timeout: 60_000,
            stdio: 'ignore',
          });
        } else {
          execFileSync('/bin/cp', ['-f', info.path, dst], {
            timeout: 30_000,
            stdio: 'ignore',
          });
        }
        resolve({
          ok: true,
          savedPath: dst,
          message: isDir ? `已打包另存至 ${basename(dst)}` : `已另存至 ${basename(dst)}`,
        });
      } catch (err) {
        resolve({ ok: false, message: `另存为写入失败: ${err.message}` });
      }
    });
    child.on('error', (err) => {
      resolve({ ok: false, message: `无法调起 macOS 另存为面板: ${err.message}` });
    });
  });
}

/**
 * Execute a file/directory action requested by Sidecar UI or MCP App UI.
 *
 * Supported actions:
 * - `open_default` | `default_app` : Open file with OS default program (or open folder)
 * - `reveal_in_explorer` | `explorer` : Reveal & highlight file in Explorer (`explorer /select,"..."`) or open folder
 * - `open_parent_dir` : Open containing parent folder in Explorer
 * - `vscode` : Open in VS Code (with `-g path:line` if line available)
 * - `visualstudio` : Open in Visual Studio (`devenv.exe /Edit`)
 * - `antigravity` : Open in Antigravity IDE
 * - `github_desktop` : Open enclosing Git repository in GitHub Desktop
 * - `terminal` : Open Windows Terminal (or PowerShell) at directory
 * - `powershell` : Open PowerShell window at directory
 * - `git_bash` : Open Git Bash at directory
 * - `save_as` : Native Save As dialog (copies file, or zips folder)
 * - `copy_path` : Copy native OS path to clipboard
 * - `copy_posix_path` : Copy forward-slash path to clipboard
 * - `copy_content` : Copy UTF-8 file text content to clipboard
 */
export async function performFileAction({ action, targetPath, line: explicitLine }) {
  const info = normalizeTargetInput(targetPath);
  if (!info) {
    return { ok: false, message: `无效的本地路径: ${String(targetPath ?? '')}` };
  }
  const effectiveLine = Number(explicitLine) || info.line || null;

  // Clipboard actions work even if target no longer exists on disk (except copy_content)
  if (action === 'copy_path') {
    try {
      copyTextToSystemClipboard(info.path);
    } catch {}
    return { ok: true, copiedText: info.path, message: `已复制路径: ${info.name}` };
  }

  if (action === 'copy_posix_path') {
    try {
      copyTextToSystemClipboard(info.posixPath);
    } catch {}
    return { ok: true, copiedText: info.posixPath, message: `已复制正斜杠路径: ${info.name}` };
  }

  if (action === 'copy_content') {
    if (!info.exists) {
      return { ok: false, message: `文件不存在: ${info.path}` };
    }
    try {
      const { content, lines, size } = readUtf8FileForCopy(info.path);
      try {
        copyTextToSystemClipboard(content);
      } catch {}
      const kb = (size / 1024).toFixed(size >= 1024 ? 1 : 2);
      return {
        ok: true,
        copiedText: content,
        message: `已复制文件内容 (${lines} 行 · ${kb} KB)`,
      };
    } catch (err) {
      return { ok: false, message: err.message || '复制文件内容失败' };
    }
  }

  // Reveal in Explorer: gracefully fall back to nearest existing ancestor directory if file was deleted
  if (action === 'reveal_in_explorer' || action === 'explorer') {
    if (IS_WIN) {
      if (info.exists && info.isFile) {
        // CRITICAL: explorer.exe requires `/select,"C:\path with spaces\file.ext"` verbatim
        await spawnDetached('explorer.exe', [`/select,"${info.path}"`], {
          windowsVerbatimArguments: true,
        });
        return { ok: true, message: `已在资源管理器中定位: ${info.name}` };
      }
      if (info.exists && info.isDir) {
        await spawnDetached('explorer.exe', [`"${info.path}"`], {
          windowsVerbatimArguments: true,
        });
        return { ok: true, message: `已在资源管理器中打开目录: ${info.name}` };
      }
      const fallbackDir = findNearestExistingDir(info.parentDir);
      if (fallbackDir) {
        await spawnDetached('explorer.exe', [`"${fallbackDir}"`], {
          windowsVerbatimArguments: true,
        });
        return {
          ok: true,
          message: `原文件不存在，已打开上级目录: ${basename(fallbackDir) || fallbackDir}`,
        };
      }
      return { ok: false, message: `路径及其上级目录均不存在: ${info.path}` };
    }
    if (IS_MAC) {
      if (info.exists && info.isFile) {
        await spawnDetached('open', ['-R', info.path]);
        return { ok: true, message: `已在 Finder 中定位: ${info.name}` };
      }
      if (info.exists && info.isDir) {
        await spawnDetached('open', [info.path]);
        return { ok: true, message: `已在 Finder 中打开目录: ${info.name}` };
      }
      const fallbackDir = findNearestExistingDir(info.parentDir);
      if (fallbackDir) {
        await spawnDetached('open', [fallbackDir]);
        return { ok: true, message: `原文件不存在，已在 Finder 打开上级目录: ${basename(fallbackDir)}` };
      }
      return { ok: false, message: `路径不存在: ${info.path}` };
    }
    await spawnDetached('xdg-open', [info.isDir ? info.path : info.parentDir]);
    return { ok: true, message: `已打开所在目录: ${info.name}` };
  }

  if (action === 'open_parent_dir') {
    const dir = findNearestExistingDir(info.isDir ? info.path : info.parentDir);
    if (!dir) return { ok: false, message: `目录不存在: ${info.parentDir}` };
    if (IS_WIN) {
      await spawnDetached('explorer.exe', [`"${dir}"`], { windowsVerbatimArguments: true });
    } else if (IS_MAC) {
      await spawnDetached('open', [dir]);
    } else {
      await spawnDetached('xdg-open', [dir]);
    }
    return { ok: true, message: `已打开文件夹: ${basename(dir) || dir}` };
  }

  if (!info.exists) {
    return { ok: false, message: `本地路径不存在: ${info.path}` };
  }

  if (action === 'open_default' || action === 'default_app') {
    if (IS_WIN) {
      if (info.isDir) {
        await spawnDetached('explorer.exe', [`"${info.path}"`], { windowsVerbatimArguments: true });
        return { ok: true, message: `已打开文件夹: ${info.name}` };
      }
      await spawnDetached(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', 'Invoke-Item -LiteralPath $env:FO_TARGET'],
        { env: { FO_TARGET: info.path }, windowsHide: true },
      );
      return { ok: true, message: `已用默认应用打开: ${info.name}` };
    }
    if (IS_MAC) {
      await spawnDetached('open', [info.path]);
      return { ok: true, message: `已打开: ${info.name}` };
    }
    await spawnDetached('xdg-open', [info.path]);
    return { ok: true, message: `已打开: ${info.name}` };
  }

  if (action === 'save_as') {
    if (IS_WIN) return runWindowsSaveAsDialog(info);
    if (IS_MAC) return runMacSaveAsDialog(info);
    return { ok: false, message: '原生另存为对话框当前仅支持 Windows 与 macOS' };
  }

  const { map: apps } = detectAvailableApps();
  const workingDir = info.isDir ? info.path : info.parentDir;

  async function launchCodeLikeEditor(app, displayName) {
    if (!app?.available || !app.exe) {
      return { ok: false, message: `未检测到 ${displayName} 安装路径` };
    }
    if (IS_MAC && app.exe.toLowerCase().endsWith('.app')) {
      const openArgs = info.isFile && effectiveLine
        ? ['-a', app.exe, '--args', '-g', `${info.path}:${effectiveLine}`]
        : ['-a', app.exe, info.path];
      await spawnDetached('open', openArgs);
    } else {
      const args = info.isFile && effectiveLine
        ? ['-g', `${info.path}:${effectiveLine}`]
        : [info.path];
      if (/\.(cmd|bat)$/i.test(app.exe)) {
        await spawnDetached('cmd.exe', ['/c', app.exe, ...args], { windowsHide: true });
      } else {
        await spawnDetached(app.exe, args);
      }
    }
    return {
      ok: true,
      message: effectiveLine && info.isFile
        ? `已在 ${displayName} 打开 ${info.name}:${effectiveLine}`
        : `已在 ${displayName} 打开 ${info.name}`,
    };
  }

  if (action === 'vscode') {
    return launchCodeLikeEditor(apps.vscode, 'VS Code');
  }

  if (action === 'cursor') {
    return launchCodeLikeEditor(apps.cursor, 'Cursor');
  }

  if (action === 'xcode') {
    const app = apps.xcode;
    if (!app?.available || !app.exe) {
      return { ok: false, message: '未检测到 Xcode' };
    }
    const xed = findCommandOnPath('xed');
    if (xed && info.isFile && effectiveLine) {
      await spawnDetached(xed, ['--line', String(effectiveLine), info.path]);
      return { ok: true, message: `已在 Xcode 打开 ${info.name}:${effectiveLine}` };
    }
    await spawnDetached('open', ['-a', app.exe, info.path]);
    return { ok: true, message: `已在 Xcode 打开: ${info.name}` };
  }

  if (action === 'visualstudio') {
    const app = apps.visualstudio;
    if (!app?.available || !app.exe) {
      return { ok: false, message: '未检测到 Visual Studio (devenv.exe)' };
    }
    const isSolutionOrProj = /\.(sln|slnx|csproj|vcxproj|fsproj)$/i.test(info.ext);
    const args = info.isFile && !isSolutionOrProj ? ['/Edit', info.path] : [info.path];
    await spawnDetached(app.exe, args);
    return { ok: true, message: `已在 Visual Studio 打开: ${info.name}` };
  }

  if (action === 'antigravity') {
    return launchCodeLikeEditor(apps.antigravity, 'Antigravity');
  }

  if (action === 'github_desktop') {
    const app = apps.github_desktop;
    if (!app?.available || !app.exe) {
      return { ok: false, message: '未检测到 GitHub Desktop' };
    }
    const repoRoot = findGitRepoRoot(workingDir);
    const target = repoRoot || workingDir;
    if (IS_WIN) {
      await spawnDetached(app.exe, repoRoot ? ['--open-repo', target] : [target]);
    } else if (IS_MAC) {
      await spawnDetached('open', ['-a', app.exe, target]);
    }
    return {
      ok: true,
      message: repoRoot
        ? `已在 GitHub Desktop 打开仓库: ${basename(repoRoot)}`
        : '已启动 GitHub Desktop（当前路径不在 Git 仓库内）',
    };
  }

  if (action === 'terminal') {
    if (IS_WIN) {
      const wt = apps.terminal?.exe;
      if (wt && /wt\.exe$/i.test(wt)) {
        await spawnDetached(wt, ['-d', workingDir]);
        return { ok: true, message: `已在 Windows Terminal 打开: ${basename(workingDir) || workingDir}` };
      }
      const pwsh = apps.powershell?.exe || 'powershell.exe';
      await spawnDetached('cmd.exe', ['/c', 'start', '""', '/D', workingDir, pwsh, '-NoExit']);
      return { ok: true, message: `已在终端打开: ${basename(workingDir) || workingDir}` };
    }
    if (IS_MAC) {
      await spawnDetached('open', ['-a', 'Terminal', workingDir]);
      return { ok: true, message: `已在 Terminal 打开: ${basename(workingDir)}` };
    }
    return { ok: false, message: '未找到可用终端程序' };
  }

  if (action === 'iterm') {
    const app = apps.iterm;
    if (!IS_MAC || !app?.available || !app.exe) {
      return { ok: false, message: '未检测到 iTerm2' };
    }
    await spawnDetached('open', ['-a', app.exe, workingDir]);
    return { ok: true, message: `已在 iTerm2 打开: ${basename(workingDir)}` };
  }

  if (action === 'powershell') {
    if (!IS_WIN) return { ok: false, message: 'PowerShell 仅在 Windows 可用' };
    const pwsh = apps.powershell?.exe || 'powershell.exe';
    await spawnDetached('cmd.exe', ['/c', 'start', '""', '/D', workingDir, pwsh, '-NoExit']);
    return { ok: true, message: `已在 PowerShell 打开: ${basename(workingDir) || workingDir}` };
  }

  if (action === 'git_bash') {
    const app = apps.git_bash;
    if (!app?.available || !app.exe) {
      return { ok: false, message: '未检测到 Git Bash (git-bash.exe)' };
    }
    await spawnDetached(app.exe, [`--cd=${workingDir}`], { cwd: workingDir });
    return { ok: true, message: `已在 Git Bash 打开: ${basename(workingDir) || workingDir}` };
  }

  return { ok: false, message: `未知操作类型: ${String(action)}` };
}
