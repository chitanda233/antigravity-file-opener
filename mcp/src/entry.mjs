import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

const passthroughSchema = {
  '~standard': {
    version: 1,
    vendor: 'file-opener',
    validate: (value) => ({ value }),
  },
};

const state = {
  items: [],
  appsMap: {},
  platform: 'win32',
  ctxTarget: null,
  ctxChipEl: null,
  moreOpen: false,
  focusWatchTimer: null,
  menuSeq: 0,
};

const $ = (id) => document.getElementById(id);

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[ch]);

const ICONS = {
  open_file: `<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3.5 2.5h6l3 3v8h-9v-11Z"/><path d="M9.5 2.5v3h3"/></svg>`,
  vscode: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none"><path d="M17.5 2.2 7.3 11.4 3.4 8.4 1.8 9.3v5.4l1.6.9 3.9-3 10.2 9.2 4.7-2.3V4.5l-4.7-2.3Zm0 4.5v10.6L10.4 12l7.1-5.3Z" fill="#2489ca"/></svg>`,
  visualstudio: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none"><path d="M17.2 3 8.1 11.6 3.5 8.1 1.8 9v6l1.7.9 4.6-3.5L17.2 21l5-2.4V5.4L17.2 3Zm.3 5.1v7.8L11.6 12l5.9-3.9Z" fill="#a855f7"/></svg>`,
  antigravity: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none"><path d="M12 3.2 4.2 19.8h3.4l1.7-3.8h5.4l1.7 3.8h3.4L12 3.2Zm0 5.4 1.8 4.2h-3.6L12 8.6Z" fill="#818cf8"/></svg>`,
  sidepane: `<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2.5" width="12" height="11" rx="1.8"/><path d="M9.5 2.5v11"/></svg>`,
  github_desktop: `<svg viewBox="0 0 24 24" width="14" height="14" fill="none"><circle cx="12" cy="12" r="10" fill="#8b5cf6"/><path d="M12 6.3a5.8 5.8 0 0 0-1.8 11.3c.3.1.4-.1.4-.3v-1.1c-1.6.3-2-.7-2-.7-.2-.7-.6-.8-.6-.8-.5-.4.1-.4.1-.4.6 0 .9.6.9.6.5.9 1.4.6 1.7.5.1-.4.2-.6.4-.8-1.3-.1-2.7-.6-2.7-2.9 0-.6.2-1.2.6-1.6-.1-.1-.3-.7.1-1.6 0 0 .5-.2 1.6.6a5.5 5.5 0 0 1 2.9 0c1.1-.8 1.6-.6 1.6-.6.3.9.1 1.5.1 1.6.4.4.6 1 .6 1.6 0 2.3-1.4 2.8-2.7 2.9.2.2.4.6.4 1.1v1.6c0 .2.1.4.4.3A5.8 5.8 0 0 0 12 6.3Z" fill="#fff"/></svg>`,
  explorer: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none"><path d="M2.5 5.2A1.7 1.7 0 0 1 4.2 3.5h3.7l1.6 1.7h6.3a1.7 1.7 0 0 1 1.7 1.7v7.6a1.7 1.7 0 0 1-1.7 1.7H4.2a1.7 1.7 0 0 1-1.7-1.7V5.2Z" fill="#f59e0b"/></svg>`,
  terminal: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none"><rect x="2" y="3.5" width="16" height="13" rx="2.2" fill="#334155"/><path d="m5.5 8 2.5 2-2.5 2M9.5 12.2h4" stroke="#e2e8f0" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  powershell: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none"><rect x="2" y="3.5" width="16" height="13" rx="2.2" fill="#2563eb"/><path d="m5.8 7.8 2.7 2.2-2.7 2.2M9.6 12.3h4.2" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  git_bash: `<svg viewBox="0 0 20 20" width="14" height="14" fill="none"><path d="M9.1 2.4a1.3 1.3 0 0 1 1.8 0l6.7 6.7a1.3 1.3 0 0 1 0 1.8l-6.7 6.7a1.3 1.3 0 0 1-1.8 0L2.4 10.9a1.3 1.3 0 0 1 0-1.8l6.7-6.7Z" fill="#f97316"/><circle cx="10" cy="7" r="1.3" fill="#fff"/><circle cx="10" cy="13" r="1.3" fill="#fff"/><circle cx="13" cy="10" r="1.3" fill="#fff"/><path d="M10 7v6M10 7l3 3" stroke="#fff" stroke-width="1.2"/></svg>`,
  save_as: `<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 2.8h8l2.2 2.2v8.2H3V2.8Z"/><path d="M5.2 2.8v3.4h4.8V2.8M5 13.2V9.4h6v3.8"/></svg>`,
  copy: `<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="5.2" y="5.2" width="8" height="8" rx="1.4"/><path d="M3 10.5V3.8c0-.5.4-.8.8-.8h6.7"/></svg>`,
  copy_content: `<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="2.5" width="10" height="11" rx="1.5"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/></svg>`,
};

function chipIcon(cat, isDir) {
  if (isDir || cat === 'folder') return ICONS.explorer;
  if (cat === 'code' || cat === 'config') {
    return `<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="#3b82f6" stroke-width="1.7"><path d="m5.5 5.2-3 2.8 3 2.8M10.5 5.2l3 2.8-3 2.8"/></svg>`;
  }
  if (cat === 'image' || cat === 'asset') {
    return `<svg viewBox="0 0 16 16" width="13.5" height="13.5" fill="none" stroke="#a855f7" stroke-width="1.5"><rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.6"/><circle cx="5.6" cy="6" r="1.1"/><path d="m3 11.8 3.3-3.2 2.4 2.2 1.8-1.6 2.5 2.6"/></svg>`;
  }
  return ICONS.open_file;
}

const app = new App({ name: 'File Opener Chips', version: '1.3.0' }, { autoResize: true });

function applyThemeContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.dataset.theme = ctx.theme;
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

/**
 * Zero-height-shift inline feedback directly inside the chip label!
 */
function flashChipFeedback(chipEl, labelText, isError = false) {
  if (!chipEl) return;
  const nameEl = chipEl.querySelector('.chip-name');
  if (!nameEl) return;
  const orig = nameEl.dataset.origName || nameEl.textContent;
  nameEl.dataset.origName = orig;
  nameEl.textContent = isError ? `✕ ${labelText}` : `✓ ${labelText}`;
  chipEl.classList.toggle('err-flash', isError);
  chipEl.classList.toggle('ok-flash', !isError);
  clearTimeout(chipEl._flashTimer);
  chipEl._flashTimer = setTimeout(() => {
    nameEl.textContent = orig;
    chipEl.classList.remove('err-flash', 'ok-flash');
  }, 1300);
}

async function openInSidePane(item, chipEl) {
  try {
    const res = await app.request(
      {
        method: 'com.google.antigravity/toggle-aux-pane',
        params: {
          tabType: 'fileView',
          uri: item.fileUri || item.baseFileUri,
        },
      },
      passthroughSchema,
    );
    if (res && res.isError) flashChipFeedback(chipEl, '不支持预览', true);
  } catch {
    flashChipFeedback(chipEl, '不支持预览', true);
  }
}

// Fallback non-Windows compact action bar
function stopFocusWatch() {
  if (state.focusWatchTimer) {
    clearInterval(state.focusWatchTimer);
    state.focusWatchTimer = null;
  }
}

function closeFallbackBar() {
  stopFocusWatch();
  const bar = $('action-bar');
  bar.classList.add('hidden');
  bar.innerHTML = '';
  if (state.ctxChipEl) {
    state.ctxChipEl.classList.remove('active');
    state.ctxChipEl = null;
  }
  state.ctxTarget = null;
  state.moreOpen = false;
}

function isAvail(id) {
  const found = state.appsMap[id];
  return found ? Boolean(found.available) : true;
}

function renderFallbackBar() {
  const item = state.ctxTarget;
  const bar = $('action-bar');
  if (!item) {
    bar.classList.add('hidden');
    return;
  }
  const isDir = Boolean(item.isDir);
  const exists = item.exists !== false;
  const vsLabel = !isDir && item.line ? `VS Code :${item.line}` : 'VS Code';

  const btns = [
    { id: 'reveal_in_explorer', label: '资源管理器', icon: ICONS.explorer, show: true },
    { id: 'open_default', label: isDir ? '打开目录' : '默认打开', icon: isDir ? ICONS.explorer : ICONS.open_file, show: exists },
    { id: 'vscode', label: vsLabel, icon: ICONS.vscode, show: exists && isAvail('vscode') },
    { id: 'terminal', label: 'Terminal', icon: ICONS.terminal, show: exists && isAvail('terminal') },
    { id: 'git_bash', label: 'Git Bash', icon: ICONS.git_bash, show: exists && isAvail('git_bash') },
    { id: 'copy_path', label: '复制路径', icon: ICONS.copy, show: true },
  ].filter((b) => b.show);

  bar.innerHTML = `
    <div class="bar-row">
      ${btns.map((b) => `<button type="button" class="act-pill" data-act="${esc(b.id)}"><span class="p-ico">${b.icon}</span><span>${esc(b.label)}</span></button>`).join('')}
      <button type="button" class="bar-close" data-close-bar="1">✕</button>
    </div>
  `;
  bar.classList.remove('hidden');
}

async function executeDirectAction(action, item, chipEl) {
  closeFallbackBar();
  if (!item?.path) return;
  if (action === 'agy_sidepane') {
    await openInSidePane(item, chipEl);
    return;
  }
  try {
    const args = { action, path: item.path };
    if (item.line) args.line = Number(item.line);
    const result = await app.callServerTool({
      name: 'app_file_action',
      arguments: args,
    });
    const out = result?.structuredContent || {};
    if (out.copiedText !== undefined) {
      try { await navigator.clipboard.writeText(out.copiedText); } catch {}
    }
    if (result?.isError || out.ok === false) {
      flashChipFeedback(chipEl, '失败', true);
    } else if (action.startsWith('copy_')) {
      flashChipFeedback(chipEl, '已复制');
    }
  } catch {
    flashChipFeedback(chipEl, '失败', true);
  }
}

/**
 * Primary right-click handler:
 * Pops up a genuine Windows OS-level top-level Codex popup menu right at the
 * physical mouse cursor, completely OUTSIDE the `<iframe>`!
 * The `<iframe>` stays 31px tall — zero layout shift, zero black space!
 */
async function triggerNativeContextMenu(item, chipEl) {
  closeFallbackBar();
  const token = ++state.menuSeq;
  document.querySelectorAll('.chip.active').forEach((el) => el.classList.remove('active'));
  chipEl.classList.add('active');

  try {
    const args = {
      path: item.path,
      theme: document.documentElement.dataset.theme === 'light' ? 'light' : 'dark',
    };
    if (item.line) args.line = Number(item.line);

    const result = await app.callServerTool({
      name: 'app_popup_native_menu',
      arguments: args,
    });
    const out = result?.structuredContent || {};

    if (out.unsupported) {
      if (token === state.menuSeq) {
        state.ctxTarget = item;
        state.ctxChipEl = chipEl;
        renderFallbackBar();
      }
      return;
    }

    if (out.clientAction === 'agy_sidepane') {
      await openInSidePane(item, chipEl);
      return;
    }

    if (out.copiedText !== undefined) {
      try { await navigator.clipboard.writeText(out.copiedText); } catch {}
    }

    if (result?.isError || out.ok === false) {
      flashChipFeedback(chipEl, '操作失败', true);
    } else if (out.action && out.action.startsWith('copy_')) {
      flashChipFeedback(chipEl, '已复制');
    } else if (out.action === 'save_as' && !out.cancelled) {
      flashChipFeedback(chipEl, '已另存');
    }
  } catch {
    flashChipFeedback(chipEl, '调用失败', true);
  } finally {
    if (token === state.menuSeq && state.ctxChipEl !== chipEl) {
      chipEl.classList.remove('active');
    }
  }
}

function renderChips() {
  const wrap = $('chips');
  if (state.items.length === 0) {
    wrap.innerHTML = '';
    return;
  }

  const nameCounts = {};
  for (const it of state.items) {
    const k = (it.name || '').toLowerCase();
    nameCounts[k] = (nameCounts[k] || 0) + 1;
  }

  wrap.innerHTML = state.items
    .map((it, idx) => {
      const dup = nameCounts[(it.name || '').toLowerCase()] > 1;
      const displayName = dup && it.parentName ? `${it.parentName}/${it.name}` : it.name;
      const lineStr = !it.isDir && it.line ? `<span class="chip-line">:${it.line}</span>` : '';

      return `<button type="button" class="chip ${it.exists === false ? 'missing' : ''}" data-idx="${idx}" title="${esc(it.path)}&#10;左键：在资源管理器打开 · 右键：弹出原生打开方式菜单"><span class="chip-ico">${chipIcon(it.extCategory, it.isDir)}</span><span class="chip-name">${esc(displayName)}</span>${lineStr}</button>`;
    })
    .join('');
}

$('chips').addEventListener('contextmenu', (ev) => {
  const chip = ev.target.closest('[data-idx]');
  if (!chip) return;
  const item = state.items[Number(chip.dataset.idx)];
  if (!item) return;
  ev.preventDefault();
  triggerNativeContextMenu(item, chip);
});

$('chips').addEventListener('click', (ev) => {
  const chip = ev.target.closest('[data-idx]');
  if (!chip) {
    closeFallbackBar();
    return;
  }
  const item = state.items[Number(chip.dataset.idx)];
  if (!item) return;
  executeDirectAction('reveal_in_explorer', item, chip);
});

$('action-bar').addEventListener('click', (ev) => {
  if (ev.target.closest('[data-close-bar]')) {
    closeFallbackBar();
    return;
  }
  const actBtn = ev.target.closest('[data-act]');
  if (actBtn && state.ctxTarget) {
    executeDirectAction(actBtn.dataset.act, state.ctxTarget, state.ctxChipEl);
  }
});

window.addEventListener('blur', closeFallbackBar);
window.addEventListener('keydown', (ev) => {
  if (ev.key === 'Escape') closeFallbackBar();
});

app.ontoolinput = ({ arguments: args }) => {
  if (state.items.length === 0 && Array.isArray(args?.paths)) {
    state.items = args.paths.map((p) => {
      const clean = String(p || '').replace(/#L\d+(?:-L?\d+)?$/i, '');
      const name = clean.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || clean;
      return { path: clean, name, exists: true, isDir: /[\\/]$/.test(clean) };
    });
    renderChips();
  }
};

app.ontoolresult = (result) => {
  const sc = result?.structuredContent;
  if (sc) {
    if (sc.platform) state.platform = sc.platform;
    state.items = Array.isArray(sc.items) ? sc.items : [];
    if (Array.isArray(sc.apps)) {
      state.appsMap = Object.fromEntries(sc.apps.map((a) => [a.id, a]));
    }
  }
  renderChips();
};

app.onhostcontextchanged = (ctx) => {
  applyThemeContext(ctx);
};

app.connect().then(() => {
  applyThemeContext(app.getHostContext());
});
