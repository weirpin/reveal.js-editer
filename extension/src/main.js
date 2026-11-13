/* 编辑器入口：自动加载、模式切换、保存、演示、快捷键 */

import {
  $, $$, esc, toast, openDialog, closeDialog, closeAllDialogs,
  copyText, fileUrlToPath,
} from './util.js';
import {
  state, subscribe, initFile, hasFile, isDirty, currentPage, contentPages,
  saveDeck, undo, redo, addPage, setCurrent, emit, pushUndo, setPageNotes,
} from './store.js';
import { parseDeck } from './parse.js';
import { loadSlideAssets } from './slide.js';
import { initOutline, renderOutline, markActivePage, ensureCurrentVisible } from './outline.js';
import {
  initCanvas, renderCanvas, applyZoom, flushCanvas, selectedElement,
} from './canvas.js';
import {
  initPageSource, renderPageSource,
} from './pagesource.js';
import {
  initControl, renderControl, renderChips,
} from './control.js';
import { loadConfigs, initSettings, renderOptions } from './settings.js';
import {
  initSourceMode, enterSourceMode, leaveSourceMode, syncSourceArea,
} from './sourcemode.js';
import {
  initPresenter, openPresenter, isPresenterOpen, presenterKey, bootAudience,
} from './presenter.js';
import {
  pickFile, pickSaveFile, readDeckFile, loadFileHandle, saveFileHandle,
  ensurePermission, hasPermission, isFsaAvailable,
} from './fs.js';

let optionsOpen = false;
let capturedUrl = '';
let capturedPath = '';
let pendingAuthHandle = null;

const LOCAL_FILE_KEY = 'lastLocalFileUrl';

/* ---------------- 本地文件地址（点击插件时捕获） ---------------- */

function hasExtStorage() {
  return typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.local);
}

function basenameOf(pathOrUrl) {
  return String(pathOrUrl).split(/[\\/]/).filter(Boolean).pop() || '';
}

async function readCapturedFile() {
  if (!hasExtStorage()) return null;
  try {
    const store = await chrome.storage.local.get(LOCAL_FILE_KEY);
    const url = store[LOCAL_FILE_KEY] || '';
    if (!url.startsWith('file://')) return null;
    return { url, path: fileUrlToPath(url) };
  } catch (err) {
    return null;
  }
}

function watchCapturedFile() {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged) return;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[LOCAL_FILE_KEY]) return;
    const url = changes[LOCAL_FILE_KEY].newValue || '';
    if (!url.startsWith('file://')) return;
    capturedUrl = url;
    capturedPath = fileUrlToPath(url);
    updateChrome();
  });
}

/* ---------------- 界面同步 ---------------- */

function updateChrome() {
  const name = state.file ? state.file.name : '';
  $('#app').classList.toggle('has-file', !!state.file);
  const pagesEl = $('#statusPages');
  if (pagesEl) {
    pagesEl.textContent = state.file
      ? `${contentPages().length} 页 · ${state.pages.length} 顶层`
      : '—';
  }
  const theme = $('#statusTheme');
  if (theme) theme.textContent = `主题 ${state.config.theme || 'white'}`;
  document.title = state.file ? `${state.title || name} · Reveal 编辑器` : 'Reveal 可视化编辑器';
}

function updateSaveState() {
  const dirty = hasFile() && isDirty();
  const status = $('#statusDirty');
  if (status) {
    status.innerHTML = `<span class="dot ${dirty ? 'dirty' : 'ok'}"></span>${hasFile() ? (dirty ? '待保存' : '已保存') : '无文件'}`;
    status.classList.toggle('clean', hasFile() && !dirty);
  }
  const saveBtn = $('#saveBtn');
  if (saveBtn) saveBtn.classList.toggle('dirty-pulse', dirty);
}

function updateUndoButtons() {
  const u = $('#undoBtn');
  const r = $('#redoBtn');
  if (u) u.disabled = !state.undo.length;
  if (r) r.disabled = !state.redo.length;
}

function elementLabel(el) {
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const cls = Array.from(el.classList)
    .filter((c) => c !== 'is-selected' && c !== 'is-hover')
    .slice(0, 2);
  return `${tag}${id}${cls.length ? `.${cls.join('.')}` : ''}`;
}

function updateCrumbs() {
  const crumbs = $('#crumbs');
  if (!crumbs) return;
  if (!state.file) {
    crumbs.innerHTML = '';
    return;
  }
  const page = currentPage();
  const parts = [`<button class="crumb" data-crumb="file" title="${esc(state.file.name)}">${esc(state.file.name)}</button>`];
  if (page) {
    parts.push('<span class="csep">/</span>');
    parts.push(`<button class="crumb" data-crumb="page" title="${esc(page.title)}">${esc(page.title)}</button>`);
    parts.push('<span class="csep">/</span>');
    parts.push(`<span class="crumb last">#${esc(page.id)}</span>`);
    const el = selectedElement();
    parts.push('<span class="csep">/</span>');
    parts.push(el
      ? `<span class="crumb-static" title="${esc(elementLabel(el))}">${esc(elementLabel(el))}</span>`
      : '<span class="crumb-static muted">未选中元素</span>');
  }
  crumbs.innerHTML = parts.join('');
}

function renderAll() {
  renderOutline();
  renderCanvas();
  renderPageSource();
  renderChips();
  renderControl({ force: true });
  renderNotesPane();
  syncSourceArea();
  updateChrome();
  updateCrumbs();
  updateSaveState();
  updateUndoButtons();
  applyZoom();
}

/* ---------------- 演讲备注 ---------------- */

let notesSessionDirty = false;

function renderNotesPane() {
  const area = $('#notesArea');
  if (!area) return;
  const page = currentPage();
  const editable = !!page && page.type !== 'container';
  if (document.activeElement !== area) area.value = editable ? (page.notes || '') : '';
  area.disabled = !editable;
  area.placeholder = !page
    ? '打开文件后编辑本页演讲备注'
    : page.type === 'container' ? '分组页不保存演讲备注' : '输入本页演讲备注…';
  const label = $('#notesPage');
  if (label) label.textContent = page ? `${page.title} · #${page.id}` : '—';
}

function initNotesPane() {
  const area = $('#notesArea');
  if (!area) return;

  area.addEventListener('input', () => {
    const page = currentPage();
    if (!page || page.type === 'container' || !state.file) return;
    if (!notesSessionDirty) {
      pushUndo();
      notesSessionDirty = true;
    }
    setPageNotes(page.id, area.value);
  });
  area.addEventListener('blur', () => { notesSessionDirty = false; });

  renderNotesPane();
}

/* ---------------- 打开 / 恢复 / 自动加载 ---------------- */

async function loadFromHandle(handle, { silent = false } = {}) {
  const res = await readDeckFile(handle);
  const deck = parseDeck(res.text, (res.name || '').replace(/\.html?$/i, '') || '演示');
  initFile({ name: res.name, handle, text: res.text, deck });
  state.mode = 'visual';
  $('#app').classList.remove('source-mode-on');
  $$('#modeSwitch button').forEach((b) => b.classList.toggle('on', b.getAttribute('data-mode') === 'visual'));
  setSideTab('outline');
  renderAll();
  if (!silent) toast(`已打开 ${res.name} · ${contentPages().length} 页`);
  return deck;
}

async function loadFromText(text, name) {
  const deck = parseDeck(text, (name || '').replace(/\.html?$/i, '') || '演示');
  initFile({ name, handle: null, text, deck });
  $('#app').classList.remove('source-mode-on');
  setSideTab('outline');
  renderAll();
  if (state.externalCss > 0) {
    toast(`文件引用了 ${state.externalCss} 个外部样式表，预览可能不完整`, 'err', 4600);
  }
  toast(`已载入 ${name} · 首次保存时需选择一次文件以获得写权限`, 'ok', 4200);
  return deck;
}

function showAuthBanner(handle, sub) {
  pendingAuthHandle = handle;
  const el = $('#authSub');
  if (el) el.textContent = sub;
  openDialog('dlgAuth');
}

async function restoreLastFile() {
  const handle = await loadFileHandle();
  if (!handle) {
    toast('还没有历史文件：点击「打开文件」选择 HTML 演示', 'ok', 3600);
    return;
  }
  if (!(await hasPermission(handle))) {
    showAuthBanner(handle, `上次文件「${handle.name}」的授权已过期，需要重新授权`);
    return;
  }
  try {
    await loadFromHandle(handle, { silent: true });
    toast(`已恢复 ${handle.name} · ${contentPages().length} 页`);
  } catch (err) {
    toast(`恢复上次文件失败：${err.message}`, 'err', 4200);
  }
}

async function autoOpen() {
  const cap = await readCapturedFile();
  if (cap) {
    capturedUrl = cap.url;
    capturedPath = cap.path;
  }
  updateChrome();

  if (capturedPath) {
    const base = basenameOf(capturedPath);
    const handle = await loadFileHandle();
    if (handle && handle.name === base) {
      if (await hasPermission(handle)) {
        await loadFromHandle(handle, { silent: true });
        toast(`已载入当前浏览的文件 ${handle.name} · ${contentPages().length} 页`);
        return;
      }
      showAuthBanner(handle, `检测到正在浏览「${base}」，授权后自动载入`);
      return;
    }
    try {
      const res = await fetch(capturedUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      await loadFromText(text, base);
      return;
    } catch (err) {
      /* 未开启「允许访问文件网址」或读取失败 → 继续走恢复逻辑 */
    }
  }
  await restoreLastFile();
}

async function refreshCaptured() {
  const cap = await readCapturedFile();
  if (!cap) return;
  if (hasFile() && isDirty() && !window.confirm('当前有未保存改动，放弃并加载刚刚点击的文件？')) return;
  capturedUrl = cap.url;
  capturedPath = cap.path;
  await autoOpen();
}

async function openFile() {
  if (!isFsaAvailable()) {
    toast('当前浏览器不支持 File System Access，请使用 Edge / Chrome 114+', 'err', 4200);
    return false;
  }
  try {
    const handle = await pickFile();
    if (!handle) return false;
    if (!(await ensurePermission(handle))) {
      toast('未获得文件读写权限', 'err', 3600);
      return false;
    }
    await loadFromHandle(handle);
    if (capturedPath && basenameOf(capturedPath) !== handle.name) {
      capturedUrl = '';
      capturedPath = '';
      updateChrome();
    }
    return true;
  } catch (err) {
    if (err.name === 'AbortError') return false;
    if (err.code === 'MD_UNSUPPORTED') toast(err.message, 'err', 5200);
    else toast(`打开失败：${err.message}`, 'err', 4200);
    return false;
  }
}

/* ---------------- 保存 ---------------- */

function refreshAfterSave() {
  updateChrome();
  updateCrumbs();
  updateSaveState();
  updateUndoButtons();
  syncSourceArea();
  renderPageSource();
}

async function saveToSource() {
  flushCanvas();
  if (!state.file) {
    const opened = await openFile();
    if (!opened) return;
    flushCanvas();
  }
  if (!isDirty()) {
    toast('没有需要保存的改动');
    return;
  }
  try {
    const handle = state.file.handle;
    if (handle && (await hasPermission(handle))) {
      await saveDeck();
      refreshAfterSave();
      toast(`已保存到 ${state.file.name}`);
      return;
    }
    if (capturedPath) {
      const ok = await copyText(capturedPath);
      toast(
        ok ? '源文件路径已复制，粘贴到文件名框即可覆盖保存' : `请手动复制路径后粘贴保存：${capturedPath}`,
        ok ? 'ok' : 'err',
        4200,
      );
    }
    const picked = await pickSaveFile(state.file.name);
    if (!picked) return;
    if (!(await ensurePermission(picked))) {
      toast('未获得文件写权限', 'err', 3600);
      return;
    }
    state.file.handle = picked;
    state.file.name = picked.name;
    await saveFileHandle(picked);
    await saveDeck();
    refreshAfterSave();
    toast(`已保存到 ${picked.name}`);
  } catch (err) {
    if (err.name === 'AbortError') {
      toast('已取消保存', 'err', 3600);
      return;
    }
    toast(`保存失败：${err.message}`, 'err', 4600);
  }
}

/* ---------------- 模式 / 页签 / 宽度 ---------------- */

function switchMode(mode) {
  if (mode === state.mode) return;
  if (mode === 'source') {
    flushCanvas();
    state.mode = 'source';
    $('#app').classList.add('source-mode-on');
    enterSourceMode();
  } else {
    state.mode = 'visual';
    $('#app').classList.remove('source-mode-on');
    leaveSourceMode();
  }
  $$('#modeSwitch button').forEach((b) => b.classList.toggle('on', b.getAttribute('data-mode') === state.mode));
  applyZoom();
}

function setSideTab(tab) {
  state.sideTab = tab;
  $$('#sideTabs button').forEach((b) => b.classList.toggle('on', b.getAttribute('data-side') === tab));
  $('#app').classList.toggle('side-source', tab === 'source');
  $('#app').classList.toggle('side-control', tab === 'control');
  $('#app').classList.toggle('side-notes', tab === 'notes');
  setSideWidthForTab();
  if (tab === 'source') renderPageSource();
  if (tab === 'control') renderControl({ force: true });
  if (tab === 'notes') renderNotesPane();
  applyZoom();
}

function widthKey(tab) {
  return `sideW.${tab}`;
}

function defaultWidth(tab) {
  if (tab === 'source') return 420;
  if (tab === 'control') return 340;
  return 300;
}

function loadWidth(tab) {
  const raw = Number(localStorage.getItem(widthKey(tab)));
  if (Number.isFinite(raw) && raw >= 240 && raw <= 560) return raw;
  return defaultWidth(tab);
}

function setSideWidth(w) {
  const width = Math.max(240, Math.min(560, Math.round(w)));
  const workspace = $('#workspace');
  if (workspace) workspace.style.gridTemplateColumns = `${width}px 6px minmax(0, 1fr)`;
  return width;
}

function currentSideWidth() {
  const workspace = $('#workspace');
  if (!workspace) return 300;
  const first = parseFloat(workspace.style.gridTemplateColumns);
  return Number.isFinite(first) ? first : loadWidth(state.sideTab);
}

function setSideWidthForTab() {
  setSideWidth(loadWidth(state.sideTab));
}

function initSideResize() {
  setSideWidthForTab();
  const resizer = $('#sideResizer');
  if (!resizer) return;
  resizer.addEventListener('pointerdown', (e) => {
    const startX = e.clientX;
    const startW = currentSideWidth();
    try { resizer.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const move = (ev) => setSideWidth(startW + ev.clientX - startX);
    const up = () => {
      resizer.removeEventListener('pointermove', move);
      resizer.removeEventListener('pointerup', up);
      try { localStorage.setItem(widthKey(state.sideTab), String(currentSideWidth())); } catch (err) { /* ignore */ }
    };
    resizer.addEventListener('pointermove', move);
    resizer.addEventListener('pointerup', up);
    e.preventDefault();
  });
  resizer.addEventListener('dblclick', () => {
    const def = defaultWidth(state.sideTab);
    setSideWidth(def);
    try { localStorage.setItem(widthKey(state.sideTab), String(def)); } catch (err) { /* ignore */ }
  });
}

/* ---------------- 选项页 ---------------- */

function openOptions() {
  optionsOpen = true;
  $('#app').classList.add('options-open');
  renderOptions();
}

function closeOptions() {
  optionsOpen = false;
  $('#app').classList.remove('options-open');
}

/* ---------------- 方向键翻页 ---------------- */

function stepPage(delta) {
  const list = contentPages();
  if (!list.length) return;
  const idx = list.findIndex((p) => p.id === state.currentId);
  const next = idx < 0 ? 0 : Math.max(0, Math.min(list.length - 1, idx + delta));
  if (list[next].id !== state.currentId) setCurrent(list[next].id);
}

/* ---------------- 事件绑定 ---------------- */

function bindStore() {
  subscribe((reason) => {
    switch (reason) {
      case 'project':
      case 'restore':
      case 'reparse':
        renderAll();
        break;
      case 'structure':
        renderOutline();
        renderCanvas();
        renderPageSource();
        renderControl();
        renderNotesPane();
        syncSourceArea();
        updateChrome();
        updateCrumbs();
        updateSaveState();
        updateUndoButtons();
        applyZoom();
        break;
      case 'current':
        notesSessionDirty = false;
        markActivePage();
        renderCanvas();
        renderPageSource();
        renderControl({ force: true });
        renderNotesPane();
        updateCrumbs();
        ensureCurrentVisible();
        break;
      case 'content':
        renderOutline();
        renderPageSource();
        renderControl();
        updateSaveState();
        updateCrumbs();
        syncSourceArea();
        break;
      case 'apply':
        renderCanvas();
        renderOutline();
        renderPageSource();
        renderControl({ force: true });
        updateSaveState();
        break;
      case 'selection':
        renderControl();
        updateCrumbs();
        break;
      case 'history':
        updateUndoButtons();
        updateSaveState();
        break;
      case 'meta':
        renderControl();
        updateChrome();
        updateSaveState();
        break;
      case 'files':
      case 'saved':
        updateSaveState();
        break;
      default:
        break;
    }
  });
}

function bindToolbar() {
  $('#openFileBtn').addEventListener('click', openFile);
  $('#saveBtn').addEventListener('click', saveToSource);
  $('#presentBtn').addEventListener('click', () => openPresenter(state.currentId));
  $('#undoBtn').addEventListener('click', () => undo());
  $('#redoBtn').addEventListener('click', () => redo());
  $('#optionsBtn').addEventListener('click', () => (optionsOpen ? closeOptions() : openOptions()));
  $('#optionsBack').addEventListener('click', closeOptions);
  $('#addPageBtn').addEventListener('click', () => addPage('html'));

  $$('#modeSwitch button').forEach((btn) => {
    btn.addEventListener('click', () => switchMode(btn.getAttribute('data-mode')));
  });

  $$('#sideTabs button').forEach((btn) => {
    btn.addEventListener('click', () => setSideTab(btn.getAttribute('data-side')));
  });

  $('#crumbs').addEventListener('click', (e) => {
    const fileCrumb = e.target.closest('[data-crumb="file"]');
    if (fileCrumb) switchMode('source');
  });
}

function bindDialogs() {
  $$('.overlay').forEach((overlay) => {
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeDialog(overlay.id);
    });
  });
  $$('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeDialog(btn.getAttribute('data-close')));
  });
  $('#authGrant').addEventListener('click', async () => {
    if (!pendingAuthHandle) return;
    const ok = await ensurePermission(pendingAuthHandle);
    if (!ok) {
      toast('未获得文件权限', 'err', 3600);
      return;
    }
    const handle = pendingAuthHandle;
    pendingAuthHandle = null;
    closeDialog('dlgAuth');
    await loadFromHandle(handle, { silent: true });
    toast(`已载入 ${handle.name} · ${contentPages().length} 页`);
  });
  $('#authOther').addEventListener('click', () => {
    pendingAuthHandle = null;
    closeDialog('dlgAuth');
    openFile();
  });
}

function bindKeys() {
  document.addEventListener('keydown', (e) => {
    if (presenterKey(e)) return;

    const k = e.key.toLowerCase();
    if ((e.ctrlKey || e.metaKey) && k === 's') {
      e.preventDefault();
      saveToSource();
      return;
    }

    const target = e.target;
    const inField = target.closest
      && !!(target.closest('input, textarea, select, [contenteditable]'));

    if ((e.ctrlKey || e.metaKey) && k === 'z' && !inField) {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }

    if (k === 'escape') {
      if ($$('.overlay.show').length) {
        closeAllDialogs();
        return;
      }
      if (optionsOpen) {
        closeOptions();
        return;
      }
      if (isPresenterOpen()) return;
      if (state.mode === 'source') {
        switchMode('visual');
        return;
      }
      if (state.selection) {
        emit('selection');
        state.selection = null;
        return;
      }
    }

    if (inField || optionsOpen || state.mode !== 'visual') return;
    if ($$('.overlay.show').length) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      stepPage(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      stepPage(-1);
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (hasFile() && isDirty()) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  window.addEventListener('reveal:configs', () => {
    renderPageSource();
    if (optionsOpen) renderOptions();
  });
}

function bindGlobal() {
  window.addEventListener('reveal:goto', (e) => {
    if (e.detail && e.detail.id) setCurrent(e.detail.id);
  });
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg) => {
      if (msg && msg.type === 'reveal:captured') refreshCaptured();
    });
  }
}

/* ---------------- 启动 ---------------- */

async function boot() {
  const params = new URLSearchParams(location.search);
  if (params.get('view') === 'audience') {
    await bootAudience();
    return;
  }

  initOutline();
  initCanvas();
  initPageSource();
  initControl({ setSideTab });
  initSettings();
  initSourceMode();
  initPresenter();
  initNotesPane();
  bindStore();
  bindToolbar();
  bindDialogs();
  bindKeys();
  bindGlobal();
  initSideResize();

  await loadSlideAssets();
  await loadConfigs();

  updateChrome();
  updateCrumbs();
  updateSaveState();

  if (params.get('view') === 'options') {
    openOptions();
    return;
  }

  if (!isFsaAvailable()) {
    toast('当前浏览器不支持 File System Access，请使用 Edge / Chrome 114+', 'err', 4200);
    return;
  }

  watchCapturedFile();
  await autoOpen();
}

boot();
