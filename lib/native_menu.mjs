/**
 * Pre-warmed Windows native top-level popup menu bridge (`CodexMenuHost.exe`).
 *
 * Breaks out of the MCP App `<iframe>` sandbox rectangle cleanly by popping up
 * a genuine OS-level Win11 DWM rounded context menu right at the physical mouse
 * cursor position:
 * - Zero layout shift in the chat stream (the inline iframe stays 31px tall!)
 * - Real native `.exe` icons extracted from VS Code, Visual Studio, Antigravity, GitHub Desktop, Git Bash, etc.
 * - Dedicated high-priority input hook thread (short-circuits `WM_MOUSEMOVE` on instruction #1) + seamless outside right-click replay
 * - `WS_EX_TOOLWINDOW` stealth windows (never flashes on Windows Taskbar or Alt+Tab)
 * - Auto-compiles `CodexMenuHost.cs` on first launch via built-in Windows .NET `csc.exe` (no binary blob needed in git)
 * - 0% idle CPU and auto-hibernates after 10 minutes of inactivity.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectAvailableApps, normalizeTargetInput } from './opener.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const HOST_EXE = join(__dirname, 'CodexMenuHost.exe');
const HOST_CS = join(__dirname, 'CodexMenuHost.cs');
const IDLE_SHUTDOWN_MS = 10 * 60 * 1000;

let hostProc = null;
let readyPromise = null;
let reqSeq = 1;
const pending = new Map();
let idleTimer = null;

function findSystemCsc() {
  const winDir = process.env.WINDIR || 'C:\\Windows';
  const candidates = [
    join(winDir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    join(winDir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function ensureCompiledExe() {
  if (!existsSync(HOST_CS)) return existsSync(HOST_EXE);
  if (existsSync(HOST_EXE)) {
    try {
      const csTime = statSync(HOST_CS).mtimeMs;
      const exeTime = statSync(HOST_EXE).mtimeMs;
      if (exeTime >= csTime) return true;
    } catch {
      return true;
    }
  }
  const csc = findSystemCsc();
  if (!csc) return existsSync(HOST_EXE);
  try {
    execFileSync(
      csc,
      [
        '/nologo',
        '/optimize+',
        '/target:winexe',
        '/r:System.Windows.Forms.dll',
        '/r:System.Drawing.dll',
        '/r:System.Web.Extensions.dll',
        `/out:${HOST_EXE}`,
        HOST_CS,
      ],
      { timeout: 15_000, windowsHide: true, stdio: 'ignore' },
    );
    return existsSync(HOST_EXE);
  } catch {
    return existsSync(HOST_EXE);
  }
}

function resetIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    shutdownNativeMenuHost();
  }, IDLE_SHUTDOWN_MS);
  if (idleTimer.unref) idleTimer.unref();
}

export function shutdownNativeMenuHost() {
  clearTimeout(idleTimer);
  idleTimer = null;
  if (hostProc) {
    try {
      hostProc.kill();
    } catch {}
    hostProc = null;
  }
  readyPromise = null;
  for (const [, p] of pending) {
    p.resolve({ ok: false, error: 'menu_host_closed' });
  }
  pending.clear();
}

export function warmUpNativeMenuHost() {
  if (platform() !== 'win32') return Promise.resolve(false);
  resetIdleTimer();
  if (readyPromise) return readyPromise;

  readyPromise = new Promise((resolve) => {
    let settled = false;
    if (!ensureCompiledExe()) {
      readyPromise = null;
      resolve(false);
      return;
    }

    const child = spawn(HOST_EXE, [], {
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });

    hostProc = child;
    child.stdin?.on('error', () => {});
    let buf = '';

    child.stdout.on('data', (chunk) => {
      buf += chunk.toString('utf-8');
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;

        if (line === 'READY') {
          if (!settled) {
            settled = true;
            // Pre-extract all detected app icons into memory cache before first right-click!
            setImmediate(() => {
              try {
                if (hostProc !== child || child.killed || !child.stdin?.writable) return;
                const { list } = detectAvailableApps(false);
                const exes = list.map((a) => a.exe).filter(Boolean);
                const b64 = Buffer.from(JSON.stringify(exes), 'utf-8').toString('base64');
                child.stdin.write(`PRELOAD:${b64}\n`);
              } catch {}
            });
            resolve(true);
          }
          continue;
        }

        if (line.startsWith('RESULT:')) {
          try {
            const rawJson = Buffer.from(line.slice('RESULT:'.length), 'base64').toString('utf-8');
            const msg = JSON.parse(rawJson);
            const waiter = pending.get(msg.id);
            if (waiter) {
              pending.delete(msg.id);
              waiter.resolve(msg);
            }
          } catch {}
        }
      }
    });

    child.on('exit', () => {
      if (hostProc === child) {
        hostProc = null;
        readyPromise = null;
      }
      if (!settled) {
        settled = true;
        resolve(false);
      }
      for (const [, p] of pending) {
        p.resolve({ ok: false, error: 'menu_host_exited' });
      }
      pending.clear();
    });

    child.on('error', () => {
      if (!settled) {
        settled = true;
        resolve(false);
      }
    });
  });

  return readyPromise;
}

export async function showNativeContextMenu({ targetPath, line = null, theme = 'dark' }) {
  if (platform() !== 'win32') {
    return { ok: false, unsupported: true };
  }

  const info = normalizeTargetInput(targetPath);
  if (!info) {
    return { ok: false, message: `无效路径: ${String(targetPath ?? '')}` };
  }

  const ready = await warmUpNativeMenuHost();
  if (!ready || !hostProc) {
    return { ok: false, unsupported: true };
  }

  resetIdleTimer();
  const id = reqSeq++;
  const { list: apps } = detectAvailableApps(false);

  const payload = {
    id,
    theme: theme === 'light' ? 'light' : 'dark',
    path: info.path,
    name: info.name,
    isDir: info.isDir,
    exists: info.exists,
    line: Number(line) || info.line || 0,
    apps,
  };

  const b64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64');

  return new Promise((resolve) => {
    pending.set(id, { resolve });
    try {
      hostProc.stdin.write(`${b64}\n`);
    } catch (err) {
      pending.delete(id);
      resolve({ ok: false, error: err.message });
    }
  });
}
