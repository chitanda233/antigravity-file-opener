(() => {
  const ACTIVE_POLL_MS = 2200;
  const IDLE_POLL_MS = 6000;
  const $ = (id) => document.getElementById(id);

  const rawSearch =
    (typeof window.__ANTIGRAVITY_SIDECAR_SEARCH__ === 'string' &&
      window.__ANTIGRAVITY_SIDECAR_SEARCH__) ||
    location.search;
  const urlParams = new URLSearchParams(rawSearch);
  const hostConversationId = () =>
    window.sidecar?.conversationId || urlParams.get('conversationId') || '';

  const apiFetch = (url, opts) =>
    window.sidecar?.fetch ? window.sidecar.fetch(url, opts) : fetch(url, opts);

  const state = {
    activeConvId: hostConversationId(),
    tab: 'all', // all | modified | mentioned | folders
    query: '',
    etag: '',
    snap: null,
    apps: [],
    appsMap: {},
    workspaceUris: [],
    probedItem: null,
    probeToken: 0,
    unchangedPolls: 0,
    timer: null,
    inFlight: false,
    ctxTarget: null,
    ctxRowEl: null,
    submenuOpen: false,
    toastTimer: null,
  };

  // ---------------- Theme Sync ----------------
  function syncTheme() {
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;color:var(--background, #f6f7f9)';
    document.documentElement.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    const nums = (c.match(/[\d.]+/g) || []).map(Number);
    if (nums.length < 3) return;
    const scale = c.startsWith('color(') ? 1 : 255;
    const [r, g, b] = nums.slice(0, 3).map((v) => v / scale);
    const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    document.documentElement.dataset.theme = lum < 0.5 ? 'dark' : 'light';
  }
  syncTheme();
  new MutationObserver(syncTheme).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['style'],
  });

  // ---------------- Workspace Subscription ----------------
  if (window.sidecar?.onWorkspaceChange) {
    window.sidecar.onWorkspaceChange((uris) => {
      state.workspaceUris = Array.isArray(uris) ? uris : [];
      renderQuickRoots();
    });
  }

  // ---------------- Helpers & Brand SVG Icons ----------------
  const esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    })[ch]);

  function fmtSize(bytes) {
    const b = Number(bytes) || 0;
    if (b <= 0) return '';
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  }

  const APP_ICONS = {
    open_file: `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3.5 2.5h6l3 3v8h-9v-11Z"/><path d="M9.5 2.5v3h3"/></svg>`,
    vscode: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none"><path d="M17.5 2.2 7.3 11.4 3.4 8.4 1.8 9.3v5.4l1.6.9 3.9-3 10.2 9.2 4.7-2.3V4.5l-4.7-2.3Zm0 4.5v10.6L10.4 12l7.1-5.3Z" fill="#2489ca"/></svg>`,
    visualstudio: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none"><path d="M17.2 3 8.1 11.6 3.5 8.1 1.8 9v6l1.7.9 4.6-3.5L17.2 21l5-2.4V5.4L17.2 3Zm.3 5.1v7.8L11.6 12l5.9-3.9Z" fill="#a855f7"/></svg>`,
    antigravity: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none"><path d="M12 3.2 4.2 19.8h3.4l1.7-3.8h5.4l1.7 3.8h3.4L12 3.2Zm0 5.4 1.8 4.2h-3.6L12 8.6Z" fill="url(#agyG)"/><defs><linearGradient id="agyG" x1="4" y1="4" x2="20" y2="20" gradientUnits="userSpaceOnUse"><stop stop-color="#60a5fa"/><stop offset="0.5" stop-color="#a78bfa"/><stop offset="1" stop-color="#f472b6"/></linearGradient></defs></svg>`,
    sidepane: `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="2.5" width="12" height="11" rx="1.8"/><path d="M9.5 2.5v11"/></svg>`,
    github_desktop: `<svg viewBox="0 0 24 24" width="15" height="15" fill="none"><circle cx="12" cy="12" r="10" fill="#8b5cf6"/><path d="M12 6.3a5.8 5.8 0 0 0-1.8 11.3c.3.1.4-.1.4-.3v-1.1c-1.6.3-2-.7-2-.7-.2-.7-.6-.8-.6-.8-.5-.4.1-.4.1-.4.6 0 .9.6.9.6.5.9 1.4.6 1.7.5.1-.4.2-.6.4-.8-1.3-.1-2.7-.6-2.7-2.9 0-.6.2-1.2.6-1.6-.1-.1-.3-.7.1-1.6 0 0 .5-.2 1.6.6a5.5 5.5 0 0 1 2.9 0c1.1-.8 1.6-.6 1.6-.6.3.9.1 1.5.1 1.6.4.4.6 1 .6 1.6 0 2.3-1.4 2.8-2.7 2.9.2.2.4.6.4 1.1v1.6c0 .2.1.4.4.3A5.8 5.8 0 0 0 12 6.3Z" fill="#fff"/></svg>`,
    default_app: `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2.2" y="3" width="11.6" height="10" rx="2"/><path d="M2.2 6h11.6"/></svg>`,
    explorer: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none"><path d="M2.5 5.2A1.7 1.7 0 0 1 4.2 3.5h3.7l1.6 1.7h6.3a1.7 1.7 0 0 1 1.7 1.7v7.6a1.7 1.7 0 0 1-1.7 1.7H4.2a1.7 1.7 0 0 1-1.7-1.7V5.2Z" fill="#f59e0b"/></svg>`,
    terminal: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none"><rect x="2" y="3.5" width="16" height="13" rx="2.2" fill="#334155"/><path d="m5.5 8 2.5 2-2.5 2M9.5 12.2h4" stroke="#e2e8f0" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    powershell: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none"><rect x="2" y="3.5" width="16" height="13" rx="2.2" fill="#2563eb"/><path d="m5.8 7.8 2.7 2.2-2.7 2.2M9.6 12.3h4.2" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
    git_bash: `<svg viewBox="0 0 20 20" width="15" height="15" fill="none"><path d="M9.1 2.4a1.3 1.3 0 0 1 1.8 0l6.7 6.7a1.3 1.3 0 0 1 0 1.8l-6.7 6.7a1.3 1.3 0 0 1-1.8 0L2.4 10.9a1.3 1.3 0 0 1 0-1.8l6.7-6.7Z" fill="#f97316"/><circle cx="10" cy="7" r="1.3" fill="#fff"/><circle cx="10" cy="13" r="1.3" fill="#fff"/><circle cx="13" cy="10" r="1.3" fill="#fff"/><path d="M10 7v6M10 7l3 3" stroke="#fff" stroke-width="1.2"/></svg>`,
    open_with: `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M6 3.5H3.8A1.3 1.3 0 0 0 2.5 4.8v7.4c0 .7.6 1.3 1.3 1.3h7.4c.7 0 1.3-.6 1.3-1.3V10"/><path d="M9.5 2.5h4v4M13.3 2.7 7.8 8.2"/></svg>`,
    save_as: `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 2.8h8l2.2 2.2v8.2H3V2.8Z"/><path d="M5.2 2.8v3.4h4.8V2.8M5 13.2V9.4h6v3.8"/></svg>`,
    copy: `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="5.2" y="5.2" width="8" height="8" rx="1.4"/><path d="M3 10.5V3.8c0-.5.4-.8.8-.8h6.7"/></svg>`,
    copy_content: `<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="2.5" width="10" height="11" rx="1.5"/><path d="M5.5 6h5M5.5 8.5h5M5.5 11h3"/></svg>`,
  };

  function categorySvg(cat) {
    if (cat === 'folder') {
      return `<svg class="icon" viewBox="0 0 16 16"><path d="M2 4.6A1.4 1.4 0 0 1 3.4 3.2h3l1.3 1.4h4.9A1.4 1.4 0 0 1 14 6v5.8a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 11.8V4.6Z"/></svg>`;
    }
    if (cat === 'image' || cat === 'asset') {
      return `<svg class="icon" viewBox="0 0 16 16"><rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.6"/><circle cx="5.6" cy="6" r="1.1"/><path d="m3 11.8 3.3-3.2 2.4 2.2 1.8-1.6 2.5 2.6"/></svg>`;
    }
    if (cat === 'code' || cat === 'config') {
      return `<svg class="icon" viewBox="0 0 16 16"><path d="m5.5 5.2-3 2.8 3 2.8M10.5 5.2l3 2.8-3 2.8M8.8 3.8 7.2 12.2"/></svg>`;
    }
    if (cat === 'archive') {
      return `<svg class="icon" viewBox="0 0 16 16"><rect x="2.5" y="3" width="11" height="10.5" rx="1.5"/><path d="M2.5 6.2h11M6.5 8.5h3"/></svg>`;
    }
    return `<svg class="icon" viewBox="0 0 16 16"><path d="M3.5 2.5h6l3 3v8h-9v-11Z"/><path d="M9.5 2.5v3h3"/></svg>`;
  }

  function roleBadgeHtml(item) {
    if (!item.exists) {
      return `<span class="role-pill role-missing" title="磁盘上暂未找到该路径（可能已被移动或清理）">不存在</span>`;
    }
    if (item.role === 'modified') {
      return `<span class="role-pill role-modified">${item.isCurrentTurn ? '本轮修改' : '已修改'}</span>`;
    }
    if (item.role === 'artifact') {
      return `<span class="role-pill role-artifact">产物</span>`;
    }
    if (item.role === 'mentioned') {
      return `<span class="role-pill role-mentioned">提及</span>`;
    }
    return '';
  }

  // ---------------- Toast ----------------
  function showToast(msg, isError = false) {
    const el = $('toast');
    el.textContent = isError ? `✕ ${msg}` : `✓ ${msg}`;
    el.classList.toggle('err', Boolean(isError));
    el.classList.remove('hidden');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 2600);
  }

  // ---------------- Execute Action ----------------
  async function runAction(action, item) {
    closeContextMenu();
    if (!item?.path) return;

    if (action === 'agy_sidepane') {
      if (window.sidecar?.ui?.toggleAuxPane) {
        window.sidecar.ui.toggleAuxPane({
          tabType: 'fileView',
          uri: item.fileUri || item.baseFileUri,
        });
        showToast(`已在侧边栏预览: ${item.name}`);
      } else {
        showToast('当前视图不支持侧边栏文件预览', true);
      }
      return;
    }

    try {
      const res = await apiFetch('/api/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          path: item.path,
          line: item.line || null,
        }),
      });
      const out = await res.json();
      if (out.copiedText !== undefined) {
        try {
          await navigator.clipboard.writeText(out.copiedText);
        } catch {}
      }
      if (!out.ok) {
        showToast(out.message || '执行失败', true);
      } else if (!out.cancelled) {
        showToast(out.message || '已打开');
      }
    } catch (err) {
      showToast(`请求失败: ${err.message}`, true);
    }
  }

  // ---------------- Codex-Style Context Menu ----------------
  function closeContextMenu() {
    $('ctx-backdrop').classList.add('hidden');
    const menu = $('ctx-menu');
    menu.classList.add('hidden');
    menu.innerHTML = '';
    const oldSub = document.getElementById('ctx-submenu-float');
    if (oldSub) oldSub.remove();
    if (state.ctxRowEl) {
      state.ctxRowEl.classList.remove('ctx-open');
      state.ctxRowEl = null;
    }
    state.ctxTarget = null;
    state.submenuOpen = false;
  }

  function buildOpenWithEntries(item) {
    const entries = [
      { id: 'vscode', label: item.line && !item.isDir ? `VS Code (:${item.line})` : 'VS Code', icon: APP_ICONS.vscode },
      { id: 'visualstudio', label: 'Visual Studio', icon: APP_ICONS.visualstudio },
      { id: 'antigravity', label: 'Antigravity', icon: APP_ICONS.antigravity },
      ...(item.isFile ? [{ id: 'agy_sidepane', label: 'AGY 侧栏预览', icon: APP_ICONS.sidepane, alwaysAvailable: true }] : []),
      { id: 'github_desktop', label: 'GitHub Desktop', icon: APP_ICONS.github_desktop },
      { id: 'default_app', label: 'Default app', icon: APP_ICONS.default_app, alwaysAvailable: true },
      { id: 'explorer', label: 'File Explorer', icon: APP_ICONS.explorer, alwaysAvailable: true },
      { id: 'terminal', label: 'Terminal', icon: APP_ICONS.terminal },
      { id: 'powershell', label: 'PowerShell', icon: APP_ICONS.powershell },
      { id: 'git_bash', label: 'Git Bash', icon: APP_ICONS.git_bash },
    ];

    return entries.map((e) => {
      const detected = state.appsMap[e.id];
      const available = e.alwaysAvailable || (detected ? detected.available : true);
      return { ...e, available };
    });
  }

  function openSubmenu(triggerBtn, item) {
    const existing = document.getElementById('ctx-submenu-float');
    if (existing) existing.remove();

    const entries = buildOpenWithEntries(item);
    const sub = document.createElement('div');
    sub.id = 'ctx-submenu-float';
    sub.className = 'ctx-submenu';
    sub.setAttribute('role', 'menu');

    sub.innerHTML = entries
      .map(
        (e) => `
      <button type="button" class="ctx-item ${e.available ? '' : 'disabled'}" data-sub-action="${esc(e.id)}" role="menuitem">
        <span class="ctx-ico">${e.icon}</span>
        <span class="ctx-label">${esc(e.label)}${e.available ? '' : ' (未安装)'}</span>
      </button>`,
      )
      .join('');

    sub.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-sub-action]');
      if (!btn) return;
      ev.stopPropagation();
      runAction(btn.dataset.subAction, item);
    });

    const menuRect = $('ctx-menu').getBoundingClientRect();
    const trigRect = triggerBtn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Ultra-narrow pane (< 350px): render inline accordion inside menu so nothing clips
    if (vw < 355) {
      sub.classList.add('inline-mode');
      triggerBtn.insertAdjacentElement('afterend', sub);
      // Re-clamp parent menu bottom if needed
      const updated = $('ctx-menu').getBoundingClientRect();
      if (updated.bottom > vh - 6) {
        $('ctx-menu').style.top = `${Math.max(6, vh - updated.height - 6)}px`;
      }
      return;
    }

    document.body.appendChild(sub);
    const subRect = sub.getBoundingClientRect();

    // Prefer opening to the right (like Codex), flip to left if overflowing
    let left = menuRect.right + 3;
    if (left + subRect.width > vw - 6) {
      left = Math.max(6, menuRect.left - subRect.width - 3);
    }
    let top = trigRect.top - 4;
    if (top + subRect.height > vh - 6) {
      top = Math.max(6, vh - subRect.height - 6);
    }
    sub.style.left = `${left}px`;
    sub.style.top = `${top}px`;
  }

  function showContextMenu(x, y, item, rowEl = null) {
    closeContextMenu();
    state.ctxTarget = item;
    if (rowEl) {
      state.ctxRowEl = rowEl;
      rowEl.classList.add('ctx-open');
    }
    try {
      window.focus();
    } catch {}

    const isDir = Boolean(item.isDir);
    const exists = item.exists !== false;
    const vscodeAvail = state.appsMap.vscode ? state.appsMap.vscode.available : true;
    const vscodeLabel = !isDir && item.line ? `在 VS Code 中打开 (:${item.line})` : '在 VS Code 中打开';

    const menu = $('ctx-menu');
    menu.innerHTML = `
      <button type="button" class="ctx-item ${exists ? '' : 'disabled'}" data-action="open_default" role="menuitem">
        <span class="ctx-ico">${isDir ? APP_ICONS.explorer : APP_ICONS.open_file}</span>
        <span class="ctx-label">${isDir ? '打开文件夹' : '打开文件'}</span>
      </button>
      <button type="button" class="ctx-item ${exists && vscodeAvail ? '' : 'disabled'}" data-action="vscode" role="menuitem">
        <span class="ctx-ico">${APP_ICONS.vscode}</span>
        <span class="ctx-label">${esc(vscodeLabel)}</span>
      </button>
      <button type="button" id="ctx-open-with-btn" class="ctx-item ${exists ? '' : 'disabled'}" data-submenu="1" role="menuitem" aria-haspopup="true">
        <span class="ctx-ico">${APP_ICONS.open_with}</span>
        <span class="ctx-label">打开方式</span>
        <span class="ctx-arrow">›</span>
      </button>
      <div class="ctx-sep"></div>
      <button type="button" class="ctx-item ${exists ? '' : 'disabled'}" data-action="save_as" role="menuitem">
        <span class="ctx-ico">${APP_ICONS.save_as}</span>
        <span class="ctx-label">${isDir ? '打包另存为 ZIP...' : '另存为...'}</span>
      </button>
      <button type="button" class="ctx-item" data-action="copy_path" role="menuitem">
        <span class="ctx-ico">${APP_ICONS.copy}</span>
        <span class="ctx-label">复制路径</span>
      </button>
      <button type="button" class="ctx-item" data-action="copy_posix_path" role="menuitem">
        <span class="ctx-ico">${APP_ICONS.copy}</span>
        <span class="ctx-label">复制正斜杠路径</span>
      </button>
      <button type="button" class="ctx-item ${!isDir && exists ? '' : 'disabled'}" data-action="copy_content" role="menuitem">
        <span class="ctx-ico">${APP_ICONS.copy_content}</span>
        <span class="ctx-label">复制文件内容</span>
      </button>
      <button type="button" class="ctx-item" data-action="reveal_in_explorer" role="menuitem">
        <span class="ctx-ico">${APP_ICONS.explorer}</span>
        <span class="ctx-label">在资源管理器中打开</span>
      </button>
    `;

    $('ctx-backdrop').classList.remove('hidden');
    menu.classList.remove('hidden');

    const rect = menu.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(6, Math.min(x, vw - rect.width - 6));
    const top = Math.max(6, Math.min(y, vh - rect.height - 6));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    const openWithBtn = $('ctx-open-with-btn');
    if (openWithBtn && exists) {
      openWithBtn.addEventListener('mouseenter', () => {
        if (window.innerWidth >= 355) {
          openWithBtn.classList.add('open');
          openSubmenu(openWithBtn, item);
        }
      });
      openWithBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const sub = document.getElementById('ctx-submenu-float');
        if (sub) {
          sub.remove();
          openWithBtn.classList.remove('open');
        } else {
          openWithBtn.classList.add('open');
          openSubmenu(openWithBtn, item);
        }
      });
    }

    // Close floating submenu when hovering sibling primary items
    menu.querySelectorAll('.ctx-item:not([data-submenu])').forEach((el) => {
      el.addEventListener('mouseenter', () => {
        if (window.innerWidth >= 355) {
          const sub = document.getElementById('ctx-submenu-float');
          if (sub) sub.remove();
          openWithBtn?.classList.remove('open');
        }
      });
    });
  }

  $('ctx-backdrop').addEventListener('click', closeContextMenu);
  $('ctx-backdrop').addEventListener('contextmenu', (e) => {
    e.preventDefault();
    closeContextMenu();
    // Immediately pierce through to any file row / root pill underneath the cursor!
    const under = document.elementFromPoint(e.clientX, e.clientY);
    const row = under?.closest('[data-item-key]');
    const pill = under?.closest('[data-root-key]');
    const key = row?.dataset.itemKey || pill?.dataset.rootKey;
    const item = key ? renderedLookup.get(key) : null;
    if (item) {
      triggerSmartContextMenu(e.clientX, e.clientY, item, row || pill);
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeContextMenu();
  });
  window.addEventListener('blur', closeContextMenu);

  $('ctx-menu').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-action]');
    if (!btn || !state.ctxTarget) return;
    ev.stopPropagation();
    runAction(btn.dataset.action, state.ctxTarget);
  });

  // ---------------- Rendering ----------------
  function buildRowHtml(item, idx, prefix = 'f') {
    const subParts = [];
    if (item.isDir && typeof item.fileCount === 'number' && item.fileCount > 0) {
      subParts.push(`含 ${item.fileCount} 个对话文件`);
    } else if (item.isFile && item.size > 0) {
      subParts.push(fmtSize(item.size));
    }
    subParts.push(item.isDir ? item.path : item.parentDir || item.path);

    const lineTag = !item.isDir && item.line ? `<span class="line-pill">L${item.line}</span>` : '';

    return `
      <div class="file-row ${item.exists === false ? 'missing' : ''}" data-item-key="${prefix}-${idx}" title="${esc(item.path)}&#10;左键：在资源管理器打开 · 右键：弹出原生打开方式菜单">
        <div class="file-icon cat-${esc(item.extCategory || 'file')}">
          ${categorySvg(item.extCategory)}
        </div>
        <div class="file-body">
          <div class="file-title-line">
            <span class="file-name">${esc(item.name)}</span>
            ${lineTag}
            ${roleBadgeHtml(item)}
          </div>
          <div class="file-sub">${esc(subParts.join(' · '))}</div>
        </div>
        <div class="row-actions">
          <button type="button" class="act-btn" data-quick="reveal_in_explorer" title="在资源管理器中打开">
            ${APP_ICONS.explorer}
          </button>
          <button type="button" class="act-btn" data-quick="vscode" title="在 VS Code 中打开">
            ${APP_ICONS.vscode}
          </button>
          <button type="button" class="act-btn" data-quick="menu" title="更多打开方式 (同右键菜单)">
            <svg class="icon" viewBox="0 0 16 16"><circle cx="3.5" cy="8" r="1.1" fill="currentColor"/><circle cx="8" cy="8" r="1.1" fill="currentColor"/><circle cx="12.5" cy="8" r="1.1" fill="currentColor"/></svg>
          </button>
        </div>
      </div>
    `;
  }

  const renderedLookup = new Map();

  function parseUriToDisplayRoot(uri) {
    try {
      const u = new URL(uri);
      let p = decodeURIComponent(u.pathname || '');
      if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
      const winPath = p.replace(/\//g, '\\').replace(/\\+$/, '');
      const name = winPath.split(/[\\/]/).pop() || winPath;
      return {
        path: winPath,
        posixPath: p,
        fileUri: uri,
        baseFileUri: uri,
        name,
        exists: true,
        isDir: true,
        isFile: false,
        extCategory: 'folder',
      };
    } catch {
      return null;
    }
  }

  function renderQuickRoots() {
    const container = $('quick-roots');
    const roots = [];

    for (const uri of state.workspaceUris) {
      const parsed = parseUriToDisplayRoot(uri);
      if (parsed) roots.push({ ...parsed, tag: '工作区' });
    }
    if (state.snap?.brainDir) {
      roots.push({
        path: state.snap.brainDir,
        posixPath: state.snap.brainDir.replace(/\\/g, '/'),
        fileUri: `file:///${encodeURI(state.snap.brainDir.replace(/\\/g, '/'))}`,
        name: 'Brain 产物目录',
        exists: true,
        isDir: true,
        isFile: false,
        extCategory: 'folder',
        tag: '对话目录',
      });
    }

    if (roots.length === 0) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    container.classList.remove('hidden');
    container.innerHTML = roots
      .map((r, i) => {
        const key = `root-${i}`;
        renderedLookup.set(key, r);
        return `
          <button type="button" class="root-pill" data-root-key="${key}" title="${esc(r.path)}&#10;左键在资源管理器打开 · 右键更多打开方式">
            ${APP_ICONS.explorer}
            <span class="root-pill-name">${esc(r.name)}</span>
            <span class="root-pill-tag">${esc(r.tag)}</span>
          </button>
        `;
      })
      .join('');
  }

  function renderDirectProbe() {
    const box = $('direct-probe');
    const item = state.probedItem;
    if (!item) {
      box.classList.add('hidden');
      box.innerHTML = '';
      return;
    }
    renderedLookup.set('probe-0', item);
    box.classList.remove('hidden');
    box.innerHTML = `
      <div class="probe-label">已识别输入路径（可直接打开或右键选择打开方式）</div>
      ${buildRowHtml(item, 0, 'probe')}
    `;
  }

  function getFilteredItems() {
    if (!state.snap) return [];
    const q = state.query.trim().toLowerCase();
    let list = [];

    if (state.tab === 'folders') {
      list = state.snap.folders || [];
    } else {
      const files = state.snap.files || [];
      if (state.tab === 'modified') {
        list = files.filter((x) => x.roles?.includes('modified') || x.roles?.includes('artifact'));
      } else if (state.tab === 'mentioned') {
        list = files.filter((x) => x.roles?.includes('mentioned') || x.roles?.includes('user'));
      } else {
        list = files;
      }
    }

    if (!q) return list;
    return list.filter(
      (x) =>
        x.name.toLowerCase().includes(q) ||
        x.path.toLowerCase().includes(q) ||
        (x.label && x.label.toLowerCase().includes(q)),
    );
  }

  function renderList() {
    // Keep root & probe entries fresh
    renderedLookup.clear();
    renderQuickRoots();
    renderDirectProbe();

    const snap = state.snap;
    const counts = snap?.counts || { all: 0, modified: 0, mentioned: 0, artifact: 0, folders: 0 };
    $('badge-all').textContent = String(counts.all || 0);
    $('badge-modified').textContent = String((counts.modified || 0) + (counts.artifact || 0));
    $('badge-mentioned').textContent = String(counts.mentioned || 0);
    $('badge-folders').textContent = String(counts.folders || 0);

    if (window.sidecar?.ui?.setTabTitle) {
      window.sidecar.ui.setTabTitle(counts.all > 0 ? `File Opener (${counts.all})` : 'File Opener');
    }

    if (snap) {
      $('conv-title').textContent = snap.title || `对话 ${(snap.conversationId || '').slice(0, 8)}`;
      $('conv-meta').textContent = snap.turnCount ? `共 ${snap.turnCount} 轮 · 右键打开菜单` : '右键打开菜单';
    }

    const items = getFilteredItems();
    const listEl = $('file-list');
    const emptyEl = $('empty-state');

    if (items.length === 0) {
      listEl.innerHTML = '';
      emptyEl.classList.remove('hidden');
      return;
    }

    emptyEl.classList.add('hidden');

    if (state.tab === 'folders' || state.query.trim()) {
      listEl.innerHTML = items
        .map((it, idx) => {
          renderedLookup.set(`item-${idx}`, it);
          return buildRowHtml(it, idx, 'item');
        })
        .join('');
      return;
    }

    // Group into "本轮文件" vs "较早轮次" for instant visual focus
    const currentTurnItems = items.filter((x) => x.isCurrentTurn);
    const earlierItems = items.filter((x) => !x.isCurrentTurn);
    const chunks = [];
    let cursor = 0;

    if (currentTurnItems.length > 0) {
      chunks.push(`<div class="group-header"><span>当前轮次 (Turn #${snap.turnCount})</span><span>${currentTurnItems.length}</span></div>`);
      for (const it of currentTurnItems) {
        renderedLookup.set(`item-${cursor}`, it);
        chunks.push(buildRowHtml(it, cursor, 'item'));
        cursor++;
      }
    }
    if (earlierItems.length > 0) {
      if (currentTurnItems.length > 0) {
        chunks.push(`<div class="group-header"><span>本对话较早轮次</span><span>${earlierItems.length}</span></div>`);
      }
      for (const it of earlierItems) {
        renderedLookup.set(`item-${cursor}`, it);
        chunks.push(buildRowHtml(it, cursor, 'item'));
        cursor++;
      }
    }

    listEl.innerHTML = chunks.join('');
  }

  let menuSeq = 0;

  async function triggerSmartContextMenu(x, y, item, rowEl = null) {
    closeContextMenu();
    if (!item?.path) return;
    const mySeq = ++menuSeq;
    document.querySelectorAll('.ctx-open').forEach((el) => el.classList.remove('ctx-open'));
    if (rowEl) rowEl.classList.add('ctx-open');
    try {
      const theme = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
      const res = await apiFetch('/api/popup-menu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: item.path, line: item.line || null, theme }),
      });
      const out = await res.json();
      if (out.unsupported) {
        showContextMenu(x, y, item, rowEl);
        return;
      }
      if (out.clientAction === 'agy_sidepane') {
        await runAction('agy_sidepane', item);
        return;
      }
      if (out.copiedText !== undefined) {
        try { await navigator.clipboard.writeText(out.copiedText); } catch {}
      }
      if (!out.ok) {
        showToast(out.message || '执行失败', true);
      } else if (!out.cancelled && out.message) {
        showToast(out.message);
      }
    } catch {
      showContextMenu(x, y, item, rowEl);
    } finally {
      if (rowEl && mySeq === menuSeq && state.ctxRowEl !== rowEl) {
        rowEl.classList.remove('ctx-open');
      }
    }
  }

  // ---------------- Delegated Row Interactions ----------------
  function bindRowContainer(container) {
    container.addEventListener('contextmenu', (ev) => {
      const row = ev.target.closest('[data-item-key]');
      const pill = ev.target.closest('[data-root-key]');
      const key = row?.dataset.itemKey || pill?.dataset.rootKey;
      if (!key) return;
      const item = renderedLookup.get(key);
      if (!item) return;
      ev.preventDefault();
      triggerSmartContextMenu(ev.clientX, ev.clientY, item, row || pill);
    });

    container.addEventListener('click', (ev) => {
      const pill = ev.target.closest('[data-root-key]');
      if (pill) {
        const item = renderedLookup.get(pill.dataset.rootKey);
        if (item) runAction('reveal_in_explorer', item);
        return;
      }

      const row = ev.target.closest('[data-item-key]');
      if (!row) return;
      const item = renderedLookup.get(row.dataset.itemKey);
      if (!item) return;

      const quickBtn = ev.target.closest('[data-quick]');
      if (quickBtn) {
        ev.stopPropagation();
        const act = quickBtn.dataset.quick;
        if (act === 'menu') {
          triggerSmartContextMenu(ev.clientX, ev.clientY, item, row);
        } else {
          runAction(act, item);
        }
        return;
      }

      // Align with MCP inline chips: Left-click reveals in File Explorer, Right-click (or ⋯) pops up native Codex menu
      runAction('reveal_in_explorer', item);
    });
  }

  bindRowContainer($('main'));

  // ---------------- Tabs & Search / Direct Path Probe ----------------
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', b === btn ? 'true' : 'false');
      });
      state.tab = btn.dataset.tab;
      renderList();
    });
  });

  async function maybeProbeDirectPath(raw) {
    const trimmed = raw.trim();
    const looksLikePath =
      /^file:\/\//i.test(trimmed) ||
      /^[A-Za-z]:[\\/]/.test(trimmed) ||
      /^["'`][A-Za-z]:[\\/]/.test(trimmed) ||
      trimmed.startsWith('/') ||
      trimmed.startsWith('~/');

    if (!looksLikePath) {
      if (state.probedItem) {
        state.probedItem = null;
        renderDirectProbe();
      }
      return;
    }

    const token = ++state.probeToken;
    try {
      const res = await apiFetch(`/api/probe?path=${encodeURIComponent(trimmed)}`);
      const data = await res.json();
      if (token !== state.probeToken) return;
      state.probedItem = data.ok ? data.item : null;
      renderDirectProbe();
    } catch {}
  }

  $('search-input').addEventListener('input', (ev) => {
    state.query = ev.target.value || '';
    renderList();
    maybeProbeDirectPath(state.query);
  });

  // ---------------- Polling & App Discovery ----------------
  async function loadApps(force = false) {
    try {
      const res = await apiFetch(`/api/apps${force ? '?refresh=1' : ''}`);
      const data = await res.json();
      if (data.ok && Array.isArray(data.apps)) {
        state.apps = data.apps;
        state.appsMap = Object.fromEntries(data.apps.map((a) => [a.id, a]));
      }
    } catch {}
  }

  async function pollFiles(force = false) {
    if (state.inFlight || document.hidden) return;
    const convId = state.activeConvId || hostConversationId();
    if (!convId) {
      $('conv-title').textContent = '未绑定对话';
      $('empty-state').classList.remove('hidden');
      return;
    }
    state.activeConvId = convId;
    state.inFlight = true;
    try {
      const qs = new URLSearchParams({
        conversationId: convId,
        ...(force || !state.etag ? {} : { etag: state.etag }),
      });
      const res = await apiFetch(`/api/files?${qs}`);
      const data = await res.json();
      if (data.notModified) {
        state.unchangedPolls += 1;
      } else {
        state.unchangedPolls = 0;
        state.etag = data.etag || '';
        state.snap = data;
        renderList();
      }
    } catch (err) {
      $('conv-meta').textContent = '连接本地服务重试中…';
    } finally {
      state.inFlight = false;
      scheduleNextPoll();
    }
  }

  function scheduleNextPoll() {
    clearTimeout(state.timer);
    if (document.hidden) return;
    const delay = state.unchangedPolls >= 4 ? IDLE_POLL_MS : ACTIVE_POLL_MS;
    state.timer = setTimeout(() => pollFiles(false), delay);
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pollFiles(false);
    else clearTimeout(state.timer);
  });

  $('btn-refresh').addEventListener('click', () => {
    state.etag = '';
    loadApps(true);
    pollFiles(true);
    showToast('已刷新文件列表与本机应用状态');
  });

  // ---------------- History Conversation Switcher ----------------
  async function toggleDrawer() {
    const drawer = $('conv-drawer');
    const isOpening = drawer.classList.contains('hidden');
    if (!isOpening) {
      drawer.classList.add('hidden');
      return;
    }
    drawer.classList.remove('hidden');
    const listEl = $('conv-list');
    listEl.innerHTML = `<div style="padding:8px;color:var(--fo-fg-muted)">正在加载近期对话…</div>`;
    try {
      const currentHostId = hostConversationId();
      const res = await apiFetch(`/api/conversations?currentId=${encodeURIComponent(currentHostId)}&limit=25`);
      const data = await res.json();
      const convs = data.conversations || [];
      listEl.innerHTML = convs
        .map(
          (c) => `
        <button type="button" class="conv-option ${c.conversationId === state.activeConvId ? 'active' : ''}" data-cid="${esc(c.conversationId)}">
          <span class="conv-opt-title">${esc(c.title)}</span>
          <span class="conv-opt-tag">${c.isCurrent ? '当前对话' : new Date(c.updatedAt).toLocaleDateString('zh-CN')}</span>
        </button>`,
        )
        .join('');
    } catch {
      listEl.innerHTML = `<div style="padding:8px;color:var(--c-missing)">读取对话列表失败</div>`;
    }
  }

  $('btn-switcher').addEventListener('click', toggleDrawer);
  $('btn-drawer-close').addEventListener('click', () => $('conv-drawer').classList.add('hidden'));
  $('conv-list').addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-cid]');
    if (!btn) return;
    const cid = btn.dataset.cid;
    state.activeConvId = cid;
    state.etag = '';
    $('conv-drawer').classList.add('hidden');
    $('btn-back-current').classList.toggle('hidden', cid === hostConversationId());
    pollFiles(true);
  });

  $('btn-back-current').addEventListener('click', () => {
    state.activeConvId = hostConversationId();
    state.etag = '';
    $('btn-back-current').classList.add('hidden');
    pollFiles(true);
  });

  // Boot
  loadApps(false).then(() => pollFiles(true));
})();
