/**
 * Incremental, zero-RPC conversation file & directory extractor.
 *
 * Parses `<appData>/brain/<conversation-id>/.system_generated/logs/transcript.jsonl`
 * in O(delta) byte offsets (plus user-visible artifacts in `<appData>/brain/<conversation-id>`)
 * to collect every local file & folder referenced, modified, uploaded, or read in a conversation.
 */
import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve as resolvePath, sep } from 'node:path';
import { classifyExtension, normalizeTargetInput } from './opener.mjs';

const ID_RE = /^[0-9a-f-]{8,}$/i;
const V1_REALM_RE = /^[A-Za-z0-9_-]{1,64}$/;
const V1_ACTOR_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}(?:@[A-Za-z0-9][A-Za-z0-9_.-]{0,63})?$/;
const V1_LEAF_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

const CACHE_LIMIT = 24;
const SUMMARY_CACHE_LIMIT = 100;
const DIR_SCAN_TTL_MS = 5000;

// Priority order when a path appears in multiple roles
const ROLE_PRIORITY = {
  artifact: 4,
  modified: 5,
  mentioned: 3,
  user: 2,
  read: 1,
  workspace: 2,
};

const WRITE_TOOLS = new Set([
  'write_file',
  'edit_file',
  'multi_edit_file',
  'replace_file_content',
  'multi_replace_file_content',
  'create_file',
]);

const READ_TOOLS = new Set([
  'read_file',
  'view_file',
  'view_file_outline',
  'inspect_asset',
  'inspect_prefab',
  'list_dir',
]);

const PATH_ARG_KEYS = [
  'Path',
  'TargetFile',
  'DirectoryPath',
  'SearchPath',
  'ScriptPath',
  'Cwd',
];

const transcriptCache = new Map(); // transcriptPath -> state
const convSummaryCache = new Map(); // transcriptPath -> { mtimeMs, size, summary }
let recentScanCache = { key: '', at: 0, list: [] };
let cachedAppDataDirs = { at: 0, dirs: [] };

function lruSet(map, key, val, limit) {
  map.delete(key);
  map.set(key, val);
  if (map.size > limit) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
}

export function isValidConversationId(id) {
  if (typeof id !== 'string' || !id || id.includes('..')) return false;
  if (ID_RE.test(id)) return true;
  if (id.startsWith('v1/')) {
    const parts = id.split('/');
    return (
      parts.length === 4 &&
      V1_REALM_RE.test(parts[1]) &&
      V1_ACTOR_RE.test(parts[2]) &&
      V1_LEAF_RE.test(parts[3])
    );
  }
  return false;
}

function safeStat(p) {
  try {
    const st = statSync(p);
    return {
      mtimeMs: st.mtimeMs,
      size: st.size,
      ino: st.ino,
      isFile: st.isFile(),
      isDir: st.isDirectory(),
    };
  } catch {
    return null;
  }
}

function safeReaddir(p) {
  try {
    return readdirSync(p);
  } catch {
    return [];
  }
}

function readExact(fd, length, position) {
  if (length <= 0) return Buffer.alloc(0);
  const buf = Buffer.allocUnsafe(length);
  let total = 0;
  while (total < length) {
    const n = readSync(fd, buf, total, length - total, position + total);
    if (n <= 0) return null;
    total += n;
  }
  return buf;
}

function sidecarAppDataDir() {
  const raw = process.env.ANTIGRAVITY_SIDECAR_APP_DATA_DIR;
  if (!raw) return null;
  if (raw.trim() !== raw || /[\0,;]/.test(raw) || !isAbsolute(raw)) return '';
  const rest = /^[A-Za-z]:[\\/]/.test(raw) ? raw.slice(2) : raw;
  return rest.includes(':') ? '' : resolvePath(raw);
}

export function resolveAppDataDirs() {
  const now = Date.now();
  if (cachedAppDataDirs.dirs.length > 0 && now - cachedAppDataDirs.at < 10_000) {
    return cachedAppDataDirs.dirs;
  }
  const override = sidecarAppDataDir();
  let dirs;
  if (override !== null) {
    dirs = override && existsSync(join(override, 'brain')) ? [override] : [];
  } else {
    const dataDir = process.env.ANTIGRAVITY_EXECUTABLE_DATA_DIR;
    let fromExec = null;
    if (dataDir) {
      for (let d = dataDir; d !== dirname(d); d = dirname(d)) {
        if (basename(d) !== 'sidecar_data') continue;
        const appData = dirname(d);
        if (existsSync(join(appData, 'brain'))) {
          fromExec = [appData];
          break;
        }
      }
    }
    if (fromExec) {
      dirs = fromExec;
    } else {
      const preferred = join(homedir(), '.gemini', 'antigravity');
      const root = join(homedir(), '.gemini');
      const found = [];
      if (existsSync(join(preferred, 'brain'))) found.push(preferred);
      for (const name of safeReaddir(root).sort()) {
        const candidate = join(root, name);
        if (candidate !== preferred && existsSync(join(candidate, 'brain'))) {
          found.push(candidate);
        }
      }
      dirs = found;
    }
  }
  cachedAppDataDirs = { at: now, dirs };
  return dirs;
}

export function resolveBrainPath(appData, convId, ...rel) {
  if (!appData || !isValidConversationId(convId)) return null;
  const brainRoot = resolvePath(appData, 'brain');
  const sub = resolvePath(brainRoot, ...convId.split('/'));
  const prefix = brainRoot.endsWith(sep) ? brainRoot : brainRoot + sep;
  if (!sub.startsWith(prefix)) return null;
  const full = join(sub, ...rel);
  if (!full.startsWith(prefix)) return null;
  return full;
}

export function locateConversationAppData(convId, appDataDirs) {
  if (!isValidConversationId(convId)) return null;
  for (const dir of appDataDirs) {
    const convRoot = resolveBrainPath(dir, convId);
    if (convRoot && existsSync(convRoot)) return dir;
  }
  return appDataDirs[0] || null;
}

function unwrapArg(val) {
  if (val === null || val === undefined) return '';
  if (typeof val !== 'string') return String(val);
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed === 'string') return parsed;
      return JSON.stringify(parsed);
    } catch {}
  }
  return trimmed;
}

function extractUserPromptText(rawContent) {
  const raw = String(rawContent ?? '');
  const reqMatch = /<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i.exec(raw);
  return (reqMatch ? reqMatch[1] : raw).trim();
}

function truncateTitle(text, maxLen = 90) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  return s.length <= maxLen ? s : `${s.slice(0, maxLen - 1)}…`;
}

// Ignore noisy internal skill/system paths unless user explicitly wrote/mentioned them in reply
function isBuiltinNoisePath(normPath, role) {
  if (role !== 'read') return false;
  const lower = normPath.replace(/\\/g, '/').toLowerCase();
  if (lower.includes('/.gemini/antigravity/builtin/')) return true;
  if (lower.includes('/.system_generated/logs/transcript')) return true;
  return false;
}

function recordPathEntry(entriesMap, rawCandidate, meta) {
  const info = normalizeTargetInput(rawCandidate);
  if (!info) return;
  if (isBuiltinNoisePath(info.path, meta.role)) return;

  // For inline backtick paths (heuristic), require existence on disk so fake examples aren't listed
  if (meta.requireExists && !info.exists) return;

  const key = process.platform === 'win32' ? info.path.toLowerCase() : info.path;
  const prev = entriesMap.get(key);
  const prio = ROLE_PRIORITY[meta.role] || 1;

  if (!prev) {
    entriesMap.set(key, {
      key,
      rawPath: info.path,
      role: meta.role,
      roles: new Set([meta.role]),
      rolePriority: prio,
      label: meta.label || '',
      line: info.line || null,
      endLine: info.endLine || null,
      firstTurn: meta.turnIndex || 0,
      lastTurn: meta.turnIndex || 0,
      lastStep: meta.stepIndex || 0,
      touchCount: 1,
      lastTool: meta.toolName || '',
    });
  } else {
    prev.roles.add(meta.role);
    if (prio >= prev.rolePriority) {
      prev.role = meta.role;
      prev.rolePriority = prio;
    }
    if (meta.label && (!prev.label || meta.role === 'mentioned')) {
      prev.label = meta.label;
    }
    if (info.line) {
      prev.line = info.line;
      prev.endLine = info.endLine || null;
    }
    if ((meta.turnIndex || 0) >= prev.lastTurn) {
      prev.lastTurn = meta.turnIndex || prev.lastTurn;
    }
    if ((meta.stepIndex || 0) >= prev.lastStep) {
      prev.lastStep = meta.stepIndex || prev.lastStep;
    }
    if (meta.toolName) prev.lastTool = meta.toolName;
    prev.touchCount += 1;
  }
}

const MD_FILE_LINK_RE = /\[([^\]]*)\]\((file:\/\/\/[^)\s]+)\)/gi;
const BARE_FILE_URI_RE = /file:\/\/\/[^\s<>)"'`]+/gi;
const BACKTICK_WIN_PATH_RE = /`([A-Za-z]:[\\/][^`\r\n<>|?*]{2,240})`/g;
const BACKTICK_UNIX_PATH_RE = /`(\/(?:Users|home|opt|var|etc|mnt|Volumes)\/[^`\r\n<>|?*]{2,240})`/g;

function extractPathsFromMarkdown(text, entriesMap, baseMeta) {
  if (!text) return;
  const s = String(text);

  MD_FILE_LINK_RE.lastIndex = 0;
  let m;
  while ((m = MD_FILE_LINK_RE.exec(s)) !== null) {
    const label = (m[1] || '').trim();
    const uri = m[2];
    recordPathEntry(entriesMap, uri, { ...baseMeta, label });
  }

  BARE_FILE_URI_RE.lastIndex = 0;
  while ((m = BARE_FILE_URI_RE.exec(s)) !== null) {
    recordPathEntry(entriesMap, m[0], baseMeta);
  }

  BACKTICK_WIN_PATH_RE.lastIndex = 0;
  while ((m = BACKTICK_WIN_PATH_RE.exec(s)) !== null) {
    recordPathEntry(entriesMap, m[1], { ...baseMeta, requireExists: true });
  }

  BACKTICK_UNIX_PATH_RE.lastIndex = 0;
  while ((m = BACKTICK_UNIX_PATH_RE.exec(s)) !== null) {
    recordPathEntry(entriesMap, m[1], { ...baseMeta, requireExists: true });
  }
}

/**
 * If a PLANNER_RESPONSE line in `transcript.jsonl` had `content` truncated,
 * look up the untruncated line in `transcript_full.jsonl` when reasonably sized.
 */
function lookupFullPlannerContent(fullTranscriptPath, stepIndex) {
  const st = safeStat(fullTranscriptPath);
  if (!st || !st.isFile || st.size > 24 * 1024 * 1024) return null;
  let fd;
  try {
    fd = openSync(fullTranscriptPath, 'r');
    const buf = readExact(fd, st.size, 0);
    if (!buf) return null;
    const needle = `"step_index":${stepIndex},`;
    const lines = buf.toString('utf-8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (!line || !line.includes(needle)) continue;
      try {
        const obj = JSON.parse(line);
        if (obj.step_index === stepIndex && typeof obj.content === 'string') {
          return obj.content;
        }
      } catch {}
    }
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
  return null;
}

function processTranscriptLine(line, acc, fullTranscriptPath) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let ev;
  try {
    ev = JSON.parse(trimmed);
  } catch {
    return;
  }
  const stepIndex = typeof ev.step_index === 'number' ? ev.step_index : acc.lastStep + 1;
  acc.lastStep = Math.max(acc.lastStep, stepIndex);

  if (ev.type === 'USER_INPUT') {
    acc.turnCount += 1;
    const promptText = extractUserPromptText(ev.content);
    if (!acc.title && promptText) {
      acc.title = truncateTitle(promptText);
    }
    if (Array.isArray(ev.media)) {
      for (const item of ev.media) {
        if (item?.uri) {
          recordPathEntry(acc.entriesMap, item.uri, {
            role: 'user',
            turnIndex: acc.turnCount,
            stepIndex,
            label: '用户上传附件',
          });
        }
      }
    }
    extractPathsFromMarkdown(promptText, acc.entriesMap, {
      role: 'user',
      turnIndex: acc.turnCount,
      stepIndex,
    });
    return;
  }

  if (ev.type === 'PLANNER_RESPONSE') {
    const turnIndex = Math.max(1, acc.turnCount);

    if (Array.isArray(ev.tool_calls)) {
      for (const tc of ev.tool_calls) {
        const toolName = String(tc?.name || '');
        const args = tc?.args || {};
        const isWrite = WRITE_TOOLS.has(toolName);
        const isRead = READ_TOOLS.has(toolName);

        for (const key of PATH_ARG_KEYS) {
          if (args[key] === undefined) continue;
          const rawVal = unwrapArg(args[key]);
          if (!rawVal) continue;
          const role = key === 'Cwd'
            ? 'workspace'
            : isWrite
              ? 'modified'
              : isRead
                ? 'read'
                : 'mentioned';
          recordPathEntry(acc.entriesMap, rawVal, {
            role,
            turnIndex,
            stepIndex,
            toolName,
          });
        }
      }
    }

    if (typeof ev.content === 'string' && ev.content) {
      let contentText = ev.content;
      if (
        Array.isArray(ev.truncated_fields) &&
        ev.truncated_fields.includes('content') &&
        fullTranscriptPath
      ) {
        const full = lookupFullPlannerContent(fullTranscriptPath, stepIndex);
        if (full) contentText = full;
      }
      extractPathsFromMarkdown(contentText, acc.entriesMap, {
        role: 'mentioned',
        turnIndex,
        stepIndex,
      });
    }
  }
}

function parseTranscriptIncremental(transcriptPath, fullTranscriptPath) {
  const st = safeStat(transcriptPath);
  if (!st || !st.isFile) return null;

  let cached = transcriptCache.get(transcriptPath);
  if (
    cached &&
    cached.ino === st.ino &&
    cached.size === st.size &&
    cached.mtimeMs === st.mtimeMs
  ) {
    return cached;
  }

  // Reset if file shrank or inode changed
  if (!cached || cached.ino !== st.ino || st.size < cached.readOffset) {
    cached = {
      ino: st.ino,
      mtimeMs: 0,
      size: 0,
      readOffset: 0,
      acc: {
        title: '',
        turnCount: 0,
        lastStep: -1,
        entriesMap: new Map(),
      },
    };
  }

  const deltaLen = st.size - cached.readOffset;
  if (deltaLen > 0) {
    let fd;
    try {
      fd = openSync(transcriptPath, 'r');
      const buf = readExact(fd, deltaLen, cached.readOffset);
      if (buf) {
        const lastNewline = buf.lastIndexOf(0x0a); // '\n'
        if (lastNewline >= 0) {
          const slice = buf.subarray(0, lastNewline + 1).toString('utf-8');
          for (const line of slice.split('\n')) {
            processTranscriptLine(line, cached.acc, fullTranscriptPath);
          }
          cached.readOffset += lastNewline + 1;
        } else if (st.size === deltaLen) {
          // Single line without trailing newline
          processTranscriptLine(buf.toString('utf-8'), cached.acc, fullTranscriptPath);
          cached.readOffset = st.size;
        }
      }
    } finally {
      if (fd !== undefined) {
        try { closeSync(fd); } catch {}
      }
    }
  }

  cached.mtimeMs = st.mtimeMs;
  cached.size = st.size;
  lruSet(transcriptCache, transcriptPath, cached, CACHE_LIMIT);
  return cached;
}

function collectBrainArtifacts(brainDir, entriesMap, turnCount) {
  if (!brainDir || !existsSync(brainDir)) return;
  const names = safeReaddir(brainDir);
  for (const name of names) {
    if (!name || name.startsWith('.')) continue;
    if (name === 'browser_sandbox') continue;
    const full = join(brainDir, name);
    const st = safeStat(full);
    if (!st) continue;
    recordPathEntry(entriesMap, full, {
      role: 'artifact',
      turnIndex: turnCount,
      stepIndex: 999999,
      label: st.isDir ? '对话产物子目录' : '对话 Artifact 产物',
    });
  }
}

/**
 * Build full snapshot of files & aggregated directories for a conversation.
 */
export function buildConversationFilesSnapshot({ appData, conversationId, ifNoneMatch = '' }) {
  const brainDir = resolveBrainPath(appData, conversationId);
  const transcriptPath = resolveBrainPath(
    appData,
    conversationId,
    '.system_generated',
    'logs',
    'transcript.jsonl',
  );
  const fullTranscriptPath = resolveBrainPath(
    appData,
    conversationId,
    '.system_generated',
    'logs',
    'transcript_full.jsonl',
  );

  const parsed = transcriptPath ? parseTranscriptIncremental(transcriptPath, fullTranscriptPath) : null;
  const brainStat = brainDir ? safeStat(brainDir) : null;

  if (!parsed && !brainStat) {
    return {
      conversationId,
      hasData: false,
      title: '',
      turnCount: 0,
      files: [],
      folders: [],
      counts: { all: 0, modified: 0, mentioned: 0, artifact: 0, folders: 0 },
    };
  }

  // Clone map so brain dir live scan doesn't mutate incremental transcript accumulator
  const merged = new Map();
  if (parsed) {
    for (const [k, v] of parsed.acc.entriesMap.entries()) {
      merged.set(k, { ...v, roles: new Set(v.roles) });
    }
  }
  const turnCount = parsed?.acc.turnCount || 0;
  collectBrainArtifacts(brainDir, merged, turnCount);

  // Build ETag from transcript size/mtime + entry count + brainDir mtime
  const hash = createHash('sha1');
  hash.update(`${conversationId}|${parsed?.size || 0}|${parsed?.mtimeMs || 0}|${brainStat?.mtimeMs || 0}|${merged.size}`);
  const etag = hash.digest('hex').slice(0, 16);

  if (ifNoneMatch && ifNoneMatch === etag) {
    return { conversationId, notModified: true, etag };
  }

  const items = [];
  const folderMap = new Map();

  const registerFolder = (dirPath, reasonRole, lastTurn, isModifiedChild = false, label = '') => {
    const info = normalizeTargetInput(dirPath);
    if (!info) return;
    const key = process.platform === 'win32' ? info.path.toLowerCase() : info.path;
    let f = folderMap.get(key);
    if (!f) {
      f = {
        path: info.path,
        posixPath: info.posixPath,
        fileUri: info.baseFileUri,
        name: info.name,
        parentDir: info.parentDir,
        exists: info.exists,
        isDir: true,
        isFile: false,
        extCategory: 'folder',
        fileCount: 0,
        modifiedCount: 0,
        lastTurn: lastTurn || 0,
        role: reasonRole || 'folder',
        label: label || '',
      };
      folderMap.set(key, f);
    }
    if (!info.isFile) {
      if ((lastTurn || 0) > f.lastTurn) f.lastTurn = lastTurn;
      if (isModifiedChild) f.modifiedCount += 1;
      if (label && !f.label) f.label = label;
    }
    return f;
  };

  if (brainDir && brainStat?.isDir) {
    registerFolder(brainDir, 'artifact', turnCount, false, '当前对话 Brain / Artifact 目录');
  }

  for (const entry of merged.values()) {
    const info = normalizeTargetInput(entry.rawPath);
    if (!info) continue;

    const roles = Array.from(entry.roles);
    const isCurrentTurn = turnCount > 0 && entry.lastTurn === turnCount;

    items.push({
      path: info.path,
      posixPath: info.posixPath,
      fileUri: entry.line ? `${info.baseFileUri}#L${entry.line}` : info.baseFileUri,
      baseFileUri: info.baseFileUri,
      name: info.name,
      ext: info.ext,
      extCategory: info.extCategory,
      parentDir: info.parentDir,
      parentName: info.parentName,
      exists: info.exists,
      isDir: info.isDir,
      isFile: info.isFile,
      size: info.size,
      mtimeMs: info.mtimeMs,
      line: entry.line,
      endLine: entry.endLine,
      role: entry.role,
      roles,
      label: entry.label,
      firstTurn: entry.firstTurn,
      lastTurn: entry.lastTurn,
      lastStep: entry.lastStep,
      isCurrentTurn,
      touchCount: entry.touchCount,
      lastTool: entry.lastTool,
    });

    if (info.isDir) {
      registerFolder(info.path, entry.role, entry.lastTurn, entry.role === 'modified', entry.label);
    } else if (info.parentDir) {
      const f = registerFolder(
        info.parentDir,
        entry.role,
        entry.lastTurn,
        entry.role === 'modified',
      );
      if (f) f.fileCount += 1;
    }
  }

  // Sort items: latest turn first -> higher role priority -> latest step
  items.sort((a, b) => {
    if (b.lastTurn !== a.lastTurn) return b.lastTurn - a.lastTurn;
    const pa = ROLE_PRIORITY[a.role] || 0;
    const pb = ROLE_PRIORITY[b.role] || 0;
    if (pb !== pa) return pb - pa;
    if (b.lastStep !== a.lastStep) return b.lastStep - a.lastStep;
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  const folders = Array.from(folderMap.values()).sort((a, b) => {
    if (a.role === 'artifact' && b.role !== 'artifact') return -1;
    if (b.role === 'artifact' && a.role !== 'artifact') return 1;
    if (b.modifiedCount !== a.modifiedCount) return b.modifiedCount - a.modifiedCount;
    if (b.lastTurn !== a.lastTurn) return b.lastTurn - a.lastTurn;
    return b.fileCount - a.fileCount;
  });

  const counts = {
    all: items.length,
    modified: items.filter((x) => x.roles.includes('modified')).length,
    mentioned: items.filter((x) => x.roles.includes('mentioned')).length,
    artifact: items.filter((x) => x.roles.includes('artifact')).length,
    read: items.filter((x) => x.role === 'read').length,
    folders: folders.length,
  };

  return {
    conversationId,
    hasData: true,
    etag,
    title: parsed?.acc.title || `对话 ${conversationId.slice(0, 8)}`,
    turnCount,
    brainDir: brainStat?.isDir ? brainDir : null,
    files: items,
    folders,
    counts,
  };
}

/**
 * Scan recent conversations so the user can also inspect files from past sessions.
 */
export function listRecentConversations(appDataDirs, limit = 30) {
  const now = Date.now();
  const key = appDataDirs.join('|');
  if (recentScanCache.key === key && now - recentScanCache.at < DIR_SCAN_TTL_MS) {
    return recentScanCache.list.slice(0, limit);
  }

  const candidates = [];
  for (const appData of appDataDirs) {
    const brainRoot = join(appData, 'brain');
    for (const id of safeReaddir(brainRoot)) {
      if (!ID_RE.test(id)) continue;
      const transcriptPath = join(brainRoot, id, '.system_generated', 'logs', 'transcript.jsonl');
      const st = safeStat(transcriptPath);
      if (!st || !st.isFile) continue;
      candidates.push({ id, appData, transcriptPath, mtimeMs: st.mtimeMs, size: st.size });
    }
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const top = candidates.slice(0, Math.max(limit, 30));

  const list = top.map((c) => {
    const cached = convSummaryCache.get(c.transcriptPath);
    if (cached && cached.mtimeMs === c.mtimeMs && cached.size === c.size) {
      return cached.summary;
    }
    let title = '';
    let fd;
    try {
      fd = openSync(c.transcriptPath, 'r');
      const head = readExact(fd, Math.min(c.size, 16384), 0);
      if (head) {
        for (const line of head.toString('utf-8').split('\n')) {
          if (!line.includes('"USER_INPUT"')) continue;
          try {
            const ev = JSON.parse(line);
            if (ev.type === 'USER_INPUT') {
              title = truncateTitle(extractUserPromptText(ev.content), 72);
              if (title) break;
            }
          } catch {}
        }
      }
    } catch {} finally {
      if (fd !== undefined) {
        try { closeSync(fd); } catch {}
      }
    }
    const summary = {
      conversationId: c.id,
      title: title || `对话 ${c.id.slice(0, 8)}`,
      updatedAt: c.mtimeMs,
    };
    lruSet(convSummaryCache, c.transcriptPath, { mtimeMs: c.mtimeMs, size: c.size, summary }, SUMMARY_CACHE_LIMIT);
    return summary;
  });

  recentScanCache = { key, at: now, list };
  return list.slice(0, limit);
}
