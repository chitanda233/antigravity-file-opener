/**
 * File Opener Sidecar backend (v1.0.0).
 *
 * Pure local Node.js HTTP service powered by Antigravity's `sidecar_sdk`.
 * - Zero Language Server RPC polling overhead
 * - Incremental O(delta) transcript.jsonl path extraction
 * - Executes local file/folder open, reveal, IDE, terminal, clipboard & Save As actions
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';
import {
  detectAvailableApps,
  normalizeTargetInput,
  performFileAction,
} from '../../lib/opener.mjs';
import {
  showNativeContextMenu,
  warmUpNativeMenuHost,
} from '../../lib/native_menu.mjs';
import {
  buildConversationFilesSnapshot,
  isValidConversationId,
  listRecentConversations,
  locateConversationAppData,
  resolveAppDataDirs,
} from '../../lib/transcript_files.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const NO_CACHE_HEADERS = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

const STATIC_ASSETS = {
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'application/javascript; charset=utf-8'],
};

const app = new SidecarApp();

app.page('/', () => new Response(readFileSync(join(__dirname, 'index.html'), 'utf-8'), {
  contentType: 'text/html; charset=utf-8',
  headers: NO_CACHE_HEADERS,
}));

for (const [route, [filename, contentType]] of Object.entries(STATIC_ASSETS)) {
  app.api(
    route,
    () => new Response(readFileSync(join(__dirname, filename), 'utf-8'), {
      contentType,
      headers: NO_CACHE_HEADERS,
    }),
    'GET',
  );
}

app.api('/api/apps', (data) => {
  warmUpNativeMenuHost().catch(() => {});
  const force = data?.refresh === '1' || data?.refresh === 'true';
  const { list } = detectAvailableApps(force);
  return {
    ok: true,
    platform: process.platform,
    apps: list,
  };
}, 'GET');

app.api('/api/files', (data) => {
  const convId = String(data?.conversationId || app.config.conversationId || '').trim();
  const appDataDirs = resolveAppDataDirs();

  if (!isValidConversationId(convId)) {
    return {
      conversationId: convId || null,
      hasData: false,
      error: convId ? 'invalid_conversation_id' : 'no_conversation_id',
      files: [],
      folders: [],
      counts: { all: 0, modified: 0, mentioned: 0, artifact: 0, folders: 0 },
    };
  }

  const appData = locateConversationAppData(convId, appDataDirs);
  if (!appData) {
    return {
      conversationId: convId,
      hasData: false,
      error: 'app_data_not_found',
      files: [],
      folders: [],
      counts: { all: 0, modified: 0, mentioned: 0, artifact: 0, folders: 0 },
    };
  }

  return buildConversationFilesSnapshot({
    appData,
    conversationId: convId,
    ifNoneMatch: typeof data?.etag === 'string' ? data.etag : '',
  });
}, 'GET');

app.api('/api/probe', (data) => {
  const raw = String(data?.path || '').trim();
  const info = normalizeTargetInput(raw);
  if (!info) return { ok: false };
  return { ok: true, item: info };
}, 'GET');

app.api('/api/conversations', (data) => {
  const limit = Math.min(Math.max(parseInt(data?.limit, 10) || 25, 5), 50);
  const currentId = String(data?.currentId || app.config.conversationId || '').trim();
  const appDataDirs = resolveAppDataDirs();
  const list = listRecentConversations(appDataDirs, limit).map((c) => ({
    ...c,
    isCurrent: c.conversationId === currentId,
  }));
  return {
    currentConversationId: currentId || null,
    conversations: list,
  };
}, 'GET');

app.api('/api/popup-menu', async (data) => {
  const targetPath = String(data?.path || '').trim();
  const line = data?.line ? Number(data.line) : null;
  const theme = data?.theme === 'light' ? 'light' : 'dark';
  if (!targetPath) return { ok: false, message: '缺少 path 参数' };

  const menuRes = await showNativeContextMenu({ targetPath, line, theme });
  if (menuRes.unsupported) return { ok: false, unsupported: true };
  if (!menuRes.ok) return { ok: false, message: menuRes.error || menuRes.message || '菜单调用失败' };
  const chosen = String(menuRes.action || '').trim();
  if (!chosen) return { ok: true, cancelled: true };
  if (chosen === 'agy_sidepane') return { ok: true, clientAction: 'agy_sidepane' };
  const outcome = await performFileAction({ action: chosen, targetPath, line });
  return { ...outcome, action: chosen };
}, 'POST');

app.api('/api/action', async (data) => {
  const action = String(data?.action || '').trim();
  const targetPath = String(data?.path || '').trim();
  const line = data?.line ? Number(data.line) : null;
  if (!action || !targetPath) {
    return { ok: false, message: '缺少 action 或 path 参数' };
  }
  return performFileAction({ action, targetPath, line });
}, 'POST');

app.run();
