/**
 * Pre-warmed OS-native top-level popup menu bridge (Windows & macOS).
 *
 * Breaks out of the MCP App / Sidecar `<iframe>` sandbox rectangle cleanly by
 * popping up a genuine OS-level context menu right at the physical mouse cursor:
 *
 * - **Windows (`CodexMenuHost.cs` -> `CodexMenuHost.exe`)**:
 *   Win11 DWM rounded corners, High-DPI Per-Monitor V2, `WS_EX_TOOLWINDOW` stealth
 *   (zero taskbar / Alt+Tab icon), dedicated zero-lag input hook thread, and real `.exe` icons.
 *   Auto-compiled on first launch via built-in Windows `.NET Framework csc.exe`.
 *
 * - **macOS (`CodexMenuHostMac.m` -> `CodexMenuHostMac`)**:
 *   AppKit native vibrancy-blurred `NSMenu`, `NSApplicationActivationPolicyAccessory`
 *   (zero Dock / Cmd+Tab icon), `DarkAqua`/`Aqua` theme sync, and real `.app` Retina icons
 *   + SF Symbols. Auto-compiled on first launch via `/usr/bin/clang -framework Cocoa`.
 *
 * - Both platforms share the exact same stdin/stdout Base64 UTF-8 JSON line protocol,
 *   consume 0% idle CPU, and auto-hibernate after 10 minutes of inactivity.
 */
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, statSync } from 'node:fs';
import { platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { detectAvailableApps, normalizeTargetInput } from './opener.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OS = platform();
const IS_WIN = OS === 'win32';
const IS_MAC = OS === 'darwin';

const WIN_EXE = join(__dirname, 'CodexMenuHost.exe');
const WIN_CS = join(__dirname, 'CodexMenuHost.cs');

const MAC_BIN = join(__dirname, 'CodexMenuHostMac');
const MAC_OBJC = join(__dirname, 'CodexMenuHostMac.m');

const IDLE_SHUTDOWN_MS = 10 * 60 * 1000;

let hostProc = null;
let readyPromise = null;
let reqSeq = 1;
const pending = new Map();
let idleTimer = null;

function isBinaryUpToDate(srcPath, binPath) {
  if (!existsSync(binPath)) return false;
  if (!existsSync(srcPath)) return true;
  try {
    return statSync(binPath).mtimeMs >= statSync(srcPath).mtimeMs;
  } catch {
    return true;
  }
}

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

function resolveNativeMenuBinary() {
  if (IS_WIN) {
    if (isBinaryUpToDate(WIN_CS, WIN_EXE)) return WIN_EXE;
    const csc = findSystemCsc();
    if (!csc || !existsSync(WIN_CS)) return existsSync(WIN_EXE) ? WIN_EXE : null;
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
          `/out:${WIN_EXE}`,
          WIN_CS,
        ],
        { timeout: 15_000, windowsHide: true, stdio: 'ignore' },
      );
      return existsSync(WIN_EXE) ? WIN_EXE : null;
    } catch {
      return existsSync(WIN_EXE) ? WIN_EXE : null;
    }
  }

  if (IS_MAC) {
    if (isBinaryUpToDate(MAC_OBJC, MAC_BIN)) return MAC_BIN;
    if (!existsSync(MAC_OBJC)) return existsSync(MAC_BIN) ? MAC_BIN : null;
    const clang = existsSync('/usr/bin/clang') ? '/usr/bin/clang' : 'clang';
    try {
      execFileSync(
        clang,
        ['-O2', '-fobjc-arc', '-framework', 'Cocoa', MAC_OBJC, '-o', MAC_BIN],
        { timeout: 20_000, stdio: 'ignore' },
      );
      try {
        chmodSync(MAC_BIN, 0o755);
      } catch {}
      return existsSync(MAC_BIN) ? MAC_BIN : null;
    } catch {
      return existsSync(MAC_BIN) ? MAC_BIN : null;
    }
  }

  return null;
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
  if (!IS_WIN && !IS_MAC) return Promise.resolve(false);
  resetIdleTimer();
  if (readyPromise) return readyPromise;

  readyPromise = new Promise((resolve) => {
    let settled = false;
    const binPath = resolveNativeMenuBinary();
    if (!binPath) {
      readyPromise = null;
      resolve(false);
      return;
    }

    const child = spawn(binPath, [], {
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
  if (!IS_WIN && !IS_MAC) {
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
