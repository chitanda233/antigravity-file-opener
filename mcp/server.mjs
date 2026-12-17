/**
 * Pure Node.js, zero-dependency Stdio MCP Server for Antigravity File Opener.
 *
 * Implements Model Context Protocol + MCP Apps (SEP-1865) `ui://` resource:
 * - `show_local_files`: Renders an inline interactive file/folder card in the chat bubble
 *   with a full Codex-style right-click context menu.
 * - `open_local_path`: Direct helper tool when the user explicitly asks the agent to open/reveal a path.
 * - `app_file_action` (app-only): Invoked directly by the inline UI via `app.callServerTool()`
 *   with zero LLM latency or token usage.
 * - `app_refresh_items` (app-only): Refreshes disk existence/sizes & detected external apps.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  detectAvailableApps,
  normalizeTargetInput,
  performFileAction,
} from '../lib/opener.mjs';
import {
  shutdownNativeMenuHost,
  showNativeContextMenu,
  warmUpNativeMenuHost,
} from '../lib/native_menu.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const APP_URI = 'ui://file-opener/card.html';
const APP_MIME = 'text/html;profile=mcp-app';

const RESOURCE_META = {
  ui: {
    prefersBorder: false,
  },
  'com.google.antigravity/ui': {
    scrollable: false,
  },
};

const SUPPORTED_VERSIONS = new Set([
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]);

function normalizeItemsFromArgs(args = {}) {
  const rawList = [];

  if (Array.isArray(args.items)) {
    for (const entry of args.items) {
      if (typeof entry === 'string') {
        rawList.push({ path: entry, label: '', line: null });
      } else if (entry && typeof entry.path === 'string') {
        rawList.push({
          path: entry.path,
          label: typeof entry.label === 'string' ? entry.label.trim() : '',
          line: entry.line ? Number(entry.line) : null,
        });
      }
    }
  }

  if (Array.isArray(args.paths)) {
    for (const p of args.paths) {
      if (typeof p === 'string' && p.trim()) {
        rawList.push({ path: p, label: '', line: null });
      }
    }
  }

  if (typeof args.path === 'string' && args.path.trim()) {
    rawList.push({ path: args.path, label: '', line: args.line ? Number(args.line) : null });
  }

  const seen = new Set();
  const normalized = [];

  for (const raw of rawList) {
    const info = normalizeTargetInput(raw.path);
    if (!info) continue;
    const line = raw.line || info.line || null;
    const key = `${process.platform === 'win32' ? info.path.toLowerCase() : info.path}:${line || 0}`;
    if (seen.has(key)) continue;
    seen.add(key);

    normalized.push({
      ...info,
      line,
      fileUri: line && info.isFile ? `${info.baseFileUri}#L${line}` : info.baseFileUri,
      label: raw.label || '',
    });
  }

  return normalized;
}

const TOOLS = [
  {
    name: 'show_local_files',
    title: '本地文件胶囊',
    description:
      'Render compact inline file/folder chips in the chat message (left-click reveals in File Explorer; right-click opens Codex-style Open With menu). Pass only `paths` (e.g. ["F:/dir", "F:/dir/file.ts#L20"]).',
    inputSchema: {
      type: 'object',
      properties: {
        paths: {
          type: 'array',
          description: 'List of absolute local file or directory paths (or file:/// URIs, optionally with #L10 line numbers).',
          items: { type: 'string' },
        },
      },
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ['model', 'app'],
      },
    },
  },
  {
    name: 'open_local_path',
    title: '直接打开本地文件或目录',
    description:
      'Immediately open or reveal a local file or folder on the user machine (e.g., reveal in File Explorer, open in VS Code, Terminal, Git Bash, or default app) when the user explicitly asks to open it right now.',
    inputSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Absolute path or file:/// URI to open.',
        },
        action: {
          type: 'string',
          enum: [
            'reveal_in_explorer',
            'open_default',
            'open_parent_dir',
            'vscode',
            'visualstudio',
            'antigravity',
            'github_desktop',
            'terminal',
            'powershell',
            'git_bash',
          ],
          description: 'Action to perform. Defaults to reveal_in_explorer.',
        },
        line: {
          type: 'integer',
          description: 'Optional 1-based line number when opening in an editor.',
        },
      },
      required: ['path'],
    },
    _meta: {
      ui: {
        visibility: ['model'],
      },
    },
  },
  {
    name: 'app_popup_native_menu',
    title: 'App Native OS Context Menu',
    description: 'Pop up a genuine top-level OS context menu at the physical mouse cursor outside the iframe.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' },
        line: { type: 'integer' },
        theme: { type: 'string' },
      },
      required: ['path'],
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  {
    name: 'app_file_action',
    title: 'App Internal File Action',
    description: 'Internal app-only endpoint for context menu actions.',
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string' },
        path: { type: 'string' },
        line: { type: 'integer' },
      },
      required: ['action', 'path'],
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  {
    name: 'app_refresh_items',
    title: 'App Internal Refresh',
    description: 'Internal app-only endpoint to re-stat displayed paths and detected external apps.',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              path: { type: 'string' },
              label: { type: 'string' },
              line: { type: ['integer', 'null'] },
            },
          },
        },
      },
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
];

function sendJsonRpc(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id, result) {
  sendJsonRpc({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  sendJsonRpc({ jsonrpc: '2.0', id, error: { code, message } });
}

async function handleToolCall(name, args = {}) {
  if (name === 'show_local_files' || name === 'app_refresh_items') {
    // Pre-warm the ~19KB native OS menu host asynchronously so first right-click is <10ms
    warmUpNativeMenuHost().catch(() => {});

    const items = normalizeItemsFromArgs(args);
    const { list: apps } = detectAvailableApps(false);
    const title = typeof args.title === 'string' && args.title.trim()
      ? args.title.trim()
      : '本地文件快捷打开';

    const summaryText = items.length > 0
      ? `Rendered interactive local file opener card for ${items.length} item(s): ${items.map((i) => i.name).join(', ')}.`
      : 'Rendered empty local file opener card (no valid absolute paths supplied).';

    return {
      content: [{ type: 'text', text: summaryText }],
      structuredContent: {
        title,
        platform: process.platform,
        items,
        apps,
      },
    };
  }

  if (name === 'app_popup_native_menu') {
    const targetPath = String(args.path || '').trim();
    const line = args.line ? Number(args.line) : null;
    const theme = args.theme === 'light' ? 'light' : 'dark';

    const menuRes = await showNativeContextMenu({ targetPath, line, theme });
    if (menuRes.unsupported) {
      return {
        content: [{ type: 'text', text: 'unsupported' }],
        structuredContent: { ok: false, unsupported: true },
      };
    }
    if (!menuRes.ok) {
      return {
        isError: true,
        content: [{ type: 'text', text: menuRes.error || menuRes.message || 'Menu failed' }],
        structuredContent: { ok: false, message: menuRes.error || menuRes.message || '菜单调用失败' },
      };
    }
    const chosen = String(menuRes.action || '').trim();
    if (!chosen) {
      return {
        content: [{ type: 'text', text: 'cancelled' }],
        structuredContent: { ok: true, cancelled: true },
      };
    }
    if (chosen === 'agy_sidepane') {
      return {
        content: [{ type: 'text', text: 'agy_sidepane' }],
        structuredContent: { ok: true, clientAction: 'agy_sidepane' },
      };
    }

    const outcome = await performFileAction({ action: chosen, targetPath, line });
    return {
      isError: !outcome.ok,
      content: [{ type: 'text', text: outcome.message || (outcome.ok ? 'OK' : 'Failed') }],
      structuredContent: { ...outcome, action: chosen },
    };
  }

  if (name === 'open_local_path' || name === 'app_file_action') {
    const action = String(args.action || 'reveal_in_explorer').trim();
    const targetPath = String(args.path || '').trim();
    const line = args.line ? Number(args.line) : null;
    const outcome = await performFileAction({ action, targetPath, line });
    return {
      isError: !outcome.ok,
      content: [{ type: 'text', text: outcome.message || (outcome.ok ? 'OK' : 'Failed') }],
      structuredContent: outcome,
    };
  }

  return {
    isError: true,
    content: [{ type: 'text', text: `Unknown tool: ${name}` }],
  };
}

async function handleRequest(msg) {
  if (!msg || typeof msg !== 'object') return;
  const { id, method, params } = msg;

  // Notifications have no `id`
  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === 'initialize') {
      const requested = String(params?.protocolVersion || '');
      const protocolVersion = SUPPORTED_VERSIONS.has(requested) ? requested : '2025-03-26';
      sendResult(id, {
        protocolVersion,
        capabilities: {
          tools: {},
          resources: {},
        },
        serverInfo: {
          name: 'file-opener',
          version: '1.0.0',
        },
      });
      return;
    }

    if (method === 'ping') {
      sendResult(id, {});
      return;
    }

    if (method === 'resources/list') {
      sendResult(id, {
        resources: [
          {
            uri: APP_URI,
            name: 'File Opener Inline Card',
            description: 'Interactive inline local file & folder opener card with Codex-style context menu.',
            mimeType: APP_MIME,
            _meta: RESOURCE_META,
          },
        ],
      });
      return;
    }

    if (method === 'resources/read') {
      const uri = String(params?.uri || '');
      if (uri !== APP_URI) {
        sendError(id, -32602, `Resource not found: ${uri}`);
        return;
      }
      const html = readFileSync(join(__dirname, 'app.html'), 'utf-8');
      sendResult(id, {
        contents: [
          {
            uri: APP_URI,
            mimeType: APP_MIME,
            text: html,
            _meta: RESOURCE_META,
          },
        ],
      });
      return;
    }

    if (method === 'tools/list') {
      sendResult(id, { tools: TOOLS });
      return;
    }

    if (method === 'tools/call') {
      const toolName = String(params?.name || '');
      const toolArgs = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      const result = await handleToolCall(toolName, toolArgs);
      sendResult(id, result);
      return;
    }

    if (method === 'prompts/list') {
      sendResult(id, { prompts: [] });
      return;
    }

    sendError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    sendError(id, -32603, err?.message || 'Internal server error');
  }
}

// Robust framing reader: handles standard MCP newline-delimited JSON (NDJSON)
// as well as Content-Length framed messages if ever sent by a test harness.
let rawBuf = Buffer.alloc(0);

function drainBuffer() {
  while (rawBuf.length > 0) {
    // Skip leading CR/LF whitespace
    let start = 0;
    while (start < rawBuf.length && (rawBuf[start] === 0x0d || rawBuf[start] === 0x0a || rawBuf[start] === 0x20)) {
      start++;
    }
    if (start > 0) rawBuf = rawBuf.subarray(start);
    if (rawBuf.length === 0) break;

    // Case A: Content-Length header framing
    if (rawBuf.subarray(0, 15).toString('ascii').toLowerCase() === 'content-length:') {
      const sepIdx = rawBuf.indexOf('\r\n\r\n');
      if (sepIdx < 0) break;
      const header = rawBuf.subarray(0, sepIdx).toString('ascii');
      const m = /content-length:\s*(\d+)/i.exec(header);
      const bodyLen = m ? parseInt(m[1], 10) : 0;
      const frameEnd = sepIdx + 4 + bodyLen;
      if (rawBuf.length < frameEnd) break;
      const jsonText = rawBuf.subarray(sepIdx + 4, frameEnd).toString('utf-8');
      rawBuf = rawBuf.subarray(frameEnd);
      try {
        handleRequest(JSON.parse(jsonText));
      } catch {}
      continue;
    }

    // Case B: Standard MCP newline-delimited JSON
    const nlIdx = rawBuf.indexOf(0x0a);
    if (nlIdx < 0) break;
    const line = rawBuf.subarray(0, nlIdx).toString('utf-8').trim();
    rawBuf = rawBuf.subarray(nlIdx + 1);
    if (!line) continue;
    try {
      handleRequest(JSON.parse(line));
    } catch {}
  }
}

process.stdin.on('data', (chunk) => {
  rawBuf = Buffer.concat([rawBuf, chunk]);
  drainBuffer();
});

process.stdin.on('end', () => {
  shutdownNativeMenuHost();
  process.exit(0);
});

// Pre-populate installed app cache once in background after startup
setTimeout(() => {
  try { detectAvailableApps(false); } catch {}
}, 150).unref?.();
