/* 编辑器入口：自动加载、模式切换、保存、演示、快捷键 */

import {
  $, $$, esc, toast, openDialog, closeDialog, closeAllDialogs,
  copyText, fileUrlToPath,
} from './util.js';
import {
  state, subscribe, initFile, hasFile, isDirty, currentPage, contentPages,
  saveDeck, undo, redo, addPage, setCurrent, pushUndo, setPageNotes, reparseDeck,
  isMultiSelect, exitMultiSelect, selectedPages,
} from './store.js';
import { parseDeck } from './parse.js';
import { loadSlideAssets } from './slide.js';
import { initOutline, renderOutline, markActivePage, ensureCurrentVisible } from './outline.js';
import {
  initCanvas, initPaste, renderCanvas, applyZoom, flushCanvas, selectedElement,
  selectedElements, clearSelection, canvasInteracting,
} from './canvas.js';
import {
  initPageSource, renderPageSource, refreshPromptTag,
} from './pagesource.js';
import {
  initControl, renderControl, renderChips,
} from './control.js';
import { loadConfigs, initSettings, renderOptions, warmGreenConnections } from './settings.js';
import {
  initSourceMode, enterSourceMode, leaveSourceMode, syncSourceArea,
} from './sourcemode.js';
import {
  initPresenter, openPresenter, isPresenterOpen, presenterKey, bootAudience,
} from './presenter.js';
import {
  pickFile, pickSaveFile, readDeckFile, loadFileHandle, saveFileHandle, clearFileHandle,
  ensurePermission, hasPermission, isFsaAvailable,
  saveLastPath, loadLastPath, saveDraft, loadDraft, clearDraft,
} from './fs.js';

let optionsOpen = false;
let capturedUrl = '';
let capturedPath = '';
let pendingAuthHandle = null;
/* 当前文件的磁盘完整路径（仅用于地址栏与提示，不参与解析） */
let currentPath = '';
let draftTimer = 0;

const LOCAL_FILE_KEY = 'lastLocalFileUrl';

/* ---------------- 本地文件地址（点击插件时捕获） ---------------- */

function hasExtStorage() {
  return typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.local);
}

function basenameOf(pathOrUrl) {
  return String(pathOrUrl).split(/[\\/]/).filter(Boolean).pop() || '';
}

/* 地址栏展示当前文件完整路径：editor.html?file=D:/…/x.html */
function syncUrlPath(path) {
  currentPath = path || '';
  try {
    if (!currentPath) {
      history.replaceState(null, '', `${location.pathname}${location.hash}`);
      return;
    }
    /* 逐段编码：中文、空格可读可刷新，斜杠保持层级 */
    const shown = currentPath.replace(/\\/g, '/').split('/').map(encodeURIComponent).join('/');
    history.replaceState(null, '', `${location.pathname}?file=${shown}${location.hash}`);
  } catch (err) { /* ignore */ }
}

function capturedPathFromUrl() {
  const params = new URLSearchParams(location.search);
  const raw = params.get('file') || '';
  return raw ? raw.replace(/\//g, '\\') : '';
}

/* ---------------- 未保存草稿 ---------------- */

/* localStorage 镜像：浏览器在卸载时会中断 IndexedDB 事务，同步写才能保证刷新不丢 */
const DRAFT_MIRROR_KEY = 'reveal.draftMirror';
const DRAFT_MIRROR_LIMIT = 2 * 1024 * 1024;

function mirrorDraft(draft) {
  try {
    if (!draft) {
      localStorage.removeItem(DRAFT_MIRROR_KEY);
      return;
    }
    const payload = JSON.stringify(draft);
    if (payload.length > DRAFT_MIRROR_LIMIT) {
      localStorage.removeItem(DRAFT_MIRROR_KEY);
      return;
    }
    localStorage.setItem(DRAFT_MIRROR_KEY, payload);
  } catch (err) { /* 配额不足时忽略，IndexedDB 仍有一份 */ }
}

function readMirrorDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_MIRROR_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && data.text ? data : null;
  } catch (err) {
    return null;
  }
}

function scheduleDraftSave() {
  if (!hasFile()) return;
  clearTimeout(draftTimer);
  draftTimer = setTimeout(flushDraftNow, 500);
}

/* 立即落盘当前编辑现场：刷新 / 关闭标签页前也会调用 */
function flushDraftNow() {
  clearTimeout(draftTimer);
  if (!state.file) return;
  if (!isDirty()) {
    clearDraft();
    mirrorDraft(null);
    return;
  }
  const draft = {
    name: state.file.name,
    path: currentPath,
    text: state.text,
    savedAt: Date.now(),
  };
  saveDraft(draft);
  mirrorDraft(draft);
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
  if (isMultiSelect()) {
    const pages = selectedPages();
    parts.push('<span class="csep">/</span>');
    parts.push(`<span class="crumb-static">已选 ${pages.length} 页</span>`);
    if (pages[0]) {
      parts.push('<span class="csep">/</span>');
      parts.push(`<span class="crumb-static" title="合并接收页（大纲最靠前）">合并到「${esc(pages[0].title)}」</span>`);
    }
    crumbs.innerHTML = parts.join('');
    return;
  }
  if (page) {
    parts.push('<span class="csep">/</span>');
    parts.push(`<button class="crumb" data-crumb="page" title="${esc(page.title)}">${esc(page.title)}</button>`);
    parts.push('<span class="csep">/</span>');
    parts.push(`<span class="crumb last">#${esc(page.id)}</span>`);
    const list = selectedElements();
    parts.push('<span class="csep">/</span>');
    if (list.length > 1) {
      parts.push(`<span class="crumb-static">已选 ${list.length} 个元素</span>`);
    } else {
      const el = list[0] || selectedElement();
      parts.push(el
        ? `<span class="crumb-static" title="${esc(elementLabel(el))}">${esc(elementLabel(el))}</span>`
        : '<span class="crumb-static muted">未选中元素</span>');
    }
  }
  crumbs.innerHTML = parts.join('');
}

/* 多选期间强制大纲页签并禁用源码/控制/备注；退出后恢复 */
function syncMultiUi() {
  const multi = isMultiSelect();
  const app = $('#app');
  if (app) app.classList.toggle('multi-select', multi);
  $$('#sideTabs button').forEach((b) => {
    const side = b.getAttribute('data-side');
    const off = multi && side !== 'outline';
    b.disabled = off;
    b.title = off ? '多选状态下不可用，请单击某个页面退出多选' : '';
  });
}

function renderAll() {
  syncMultiUi();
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

function rememberPathFor(name, candidate) {
  if (!candidate) return '';
  return basenameOf(candidate).toLowerCase() === String(name || '').toLowerCase() ? candidate : '';
}

async function persistCurrentFile(handle, path) {
  syncUrlPath(path || '');
  await saveFileHandle(handle);
  await saveLastPath(currentPath);
  clearDraft();
  mirrorDraft(null);
}

async function loadFromHandle(handle, { silent = false, path = '' } = {}) {
  const res = await readDeckFile(handle);
  const deck = parseDeck(res.text, (res.name || '').replace(/\.html?$/i, '') || '演示');
  initFile({ name: res.name, handle, text: res.text, deck });
  const nextPath = rememberPathFor(res.name, path)
    || rememberPathFor(res.name, capturedPath)
    || rememberPathFor(res.name, currentPath);
  await persistCurrentFile(handle, nextPath);
  state.mode = 'visual';
  $('#app').classList.remove('source-mode-on');
  $$('#modeSwitch button').forEach((b) => b.classList.toggle('on', b.getAttribute('data-mode') === 'visual'));
  setSideTab('outline');
  renderAll();
  if (!silent) toast(`已打开 ${res.name} · ${contentPages().length} 页`);
  return deck;
}

async function loadFromText(text, name, path = '') {
  const deck = parseDeck(text, (name || '').replace(/\.html?$/i, '') || '演示');
  initFile({ name, handle: null, text, deck });
  syncUrlPath(path);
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

/* 优先按路径打开；句柄不可用则读取磁盘文件文本 */
async function openByPath(path, { silent = false } = {}) {
  if (!path) return false;
  const base = basenameOf(path);
  const handle = await loadFileHandle();
  if (handle && handle.name === base && (await hasPermission(handle))) {
    await loadFromHandle(handle, { silent, path });
    return true;
  }
  try {
    const url = `file:///${path.replace(/\\/g, '/').replace(/^\/+/, '')}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    await loadFromText(text, base, path);
    return true;
  } catch (err) {
    return false;
  }
}

/* 恢复未保存草稿：磁盘文本作基线保证「待保存」状态，句柄存在时保留写回能力 */
async function restoreDraft(draft, handle) {
  let diskText = '';
  if (handle && (await hasPermission(handle))) {
    try {
      const res = await readDeckFile(handle);
      diskText = res.text;
    } catch (err) {
      diskText = '';
    }
  }
  const name = draft.name || (handle ? handle.name : '演示');
  const baseText = diskText || draft.text;
  const deck = parseDeck(baseText, (name || '').replace(/\.html?$/i, '') || '演示');
  /* 句柄保留，保存时再申请一次授权即可写回原文件 */
  initFile({ name, handle: handle || null, text: baseText, deck });
  /* 读不到磁盘原文时，把草稿视为待保存改动，避免误报「已保存」 */
  if (!diskText) {
    state.original = '';
    state.dirty = true;
  }
  const path = rememberPathFor(name, draft.path) || rememberPathFor(name, capturedPath);
  if (handle) await saveFileHandle(handle);
  await saveLastPath(path);
  syncUrlPath(path);
  setSideTab('outline');
  renderAll();
  if (diskText && draft.text !== diskText) {
    reparseDeck(draft.text, { keepCurrent: false });
    toast(`已恢复上次编辑现场 ${name} · 含未保存改动`, 'ok', 4200);
  } else {
    toast(`已恢复上次编辑现场 ${name}`, 'ok', 4200);
  }
  /* 现场恢复后同步刷新镜像，避免下一次刷新读到旧草稿 */
  flushDraftNow();
}

async function restoreLastFile() {
  const handle = await loadFileHandle();
  const savedPath = await loadLastPath();
  /* 草稿双读：IndexedDB 主存 + localStorage 镜像兜底 */
  const stored = (await loadDraft()) || readMirrorDraft();
  /* 草稿文件名与句柄不一致时视为过期草稿，避免把 A 文件内容写进 B 文件 */
  const draft = stored && (!handle || !stored.name || stored.name === handle.name) ? stored : null;
  const urlPath = capturedPathFromUrl();
  /* 地址栏路径最可信（刚刷新过），其次上次保存路径，最后浏览器抓取路径 */
  const path = urlPath || savedPath || capturedPath;

  if (handle) {
    const granted = await hasPermission(handle);
    /* 有未保存草稿时先恢复现场（即使授权过期，文本也不丢） */
    if (draft && draft.text) {
      await restoreDraft(draft, handle);
      return;
    }
    if (granted) {
      try {
        await loadFromHandle(handle, { silent: true, path });
        toast(`已恢复 ${handle.name} · ${contentPages().length} 页`);
        return;
      } catch (err) {
        /* 句柄失效 → 继续尝试路径恢复 */
      }
    } else {
      showAuthBanner(handle, `上次文件「${handle.name}」的授权已过期，需要重新授权`);
      return;
    }
  }

  if (draft && draft.text) {
    await restoreDraft(draft, null);
    return;
  }

  if (path && (await openByPath(path, { silent: true }))) {
    toast(`已恢复 ${basenameOf(path)}`);
    return;
  }

  toast('还没有历史文件：点击「打开文件」选择 HTML 演示', 'ok', 3600);
}

/* preferCaptured=true：用户刚点插件图标，优先加载浏览器当前浏览的文件
   否则（刷新页面）优先恢复上次编辑现场，避免被另一个标签页的文件顶掉 */
async function autoOpen({ preferCaptured = false } = {}) {
  const cap = await readCapturedFile();
  if (cap) {
    capturedUrl = cap.url;
    capturedPath = cap.path;
  }
  updateChrome();

  const urlPath = capturedPathFromUrl();
  const hasSession = !!(urlPath || (await loadFileHandle()) || (await loadLastPath()));
  if (hasSession && !preferCaptured) {
    await restoreLastFile();
    return;
  }

  if (capturedPath) {
    const base = basenameOf(capturedPath);
    const handle = await loadFileHandle();
    if (handle && handle.name === base) {
      if (await hasPermission(handle)) {
        await loadFromHandle(handle, { silent: true, path: capturedPath });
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
      await loadFromText(text, base, capturedPath);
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
  await autoOpen({ preferCaptured: true });
}

async function openFile() {
  if (!isFsaAvailable()) {
    toast('当前浏览器不支持 File System Access，请使用 Edge / Chrome 114+', 'err', 4200);
    return false;
  }
  if (hasFile() && isDirty()
    && !window.confirm(`「${state.file.name}」有未保存改动，切换文件会丢弃这些改动。继续？`)) {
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

/* ---------------- PPT 参考（只读） ---------------- */

const REFERENCE_DIR = 'reference';
let refMenuOpen = false;
let refMenuToken = 0;

function hasExtRuntime() {
  return typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.getURL);
}

function referenceViewerBase() {
  return chrome.runtime.getURL('reference-viewer.html');
}

function isReferenceTab(tab, fileName) {
  if (!tab || !tab.url) return false;
  const base = referenceViewerBase();
  if (!tab.url.startsWith(base)) return false;
  try {
    return new URL(tab.url).searchParams.get('file') === fileName;
  } catch (err) {
    return false;
  }
}

/* 实时读取扩展包内 reference/ 顶层所有 .html 文件名（放入/删除文件后无需重载扩展） */
function listReferenceFiles() {
  return new Promise((resolve, reject) => {
    if (!hasExtRuntime() || typeof chrome.runtime.getPackageDirectoryEntry !== 'function') {
      reject(new Error('当前环境不支持读取参考目录'));
      return;
    }
    chrome.runtime.getPackageDirectoryEntry((root) => {
      if (!root) {
        reject(new Error('无法读取扩展目录'));
        return;
      }
      root.getDirectory(REFERENCE_DIR, { create: false }, (dir) => {
        const reader = dir.createReader();
        const names = [];
        const readNext = () => {
          reader.readEntries((batch) => {
            if (!batch.length) {
              resolve(names
                .filter((n) => /\.html$/i.test(n) && !n.startsWith('.'))
                .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true, sensitivity: 'base' })));
              return;
            }
            batch.forEach((entry) => {
              if (entry.isFile && /\.html$/i.test(entry.name) && !entry.name.startsWith('.')) names.push(entry.name);
            });
            readNext();
          }, (err) => reject(new Error((err && err.message) || '读取参考目录失败')));
        };
        readNext();
      }, (err) => reject(new Error((err && err.message) || '未找到参考目录')));
    });
  });
}

/* 只读打开参考文件：不影响当前编辑现场；同一文件已打开则聚焦已有标签页 */
async function openReference(fileName) {
  if (!hasExtRuntime()) {
    toast('参考文件仅在扩展环境中可用', 'err', 3600);
    return false;
  }
  const fileUrl = chrome.runtime.getURL(`${REFERENCE_DIR}/${fileName}`);
  let exists = false;
  try {
    const res = await fetch(fileUrl, { cache: 'no-store' });
    exists = res.ok && !!(await res.text()).trim();
  } catch (err) {
    exists = false;
  }
  if (!exists) {
    toast(`未找到 ${fileName} · 请将其放入扩展目录 extension/reference/ 下`, 'err', 6000);
    return false;
  }
  const viewerUrl = `${referenceViewerBase()}?file=${encodeURIComponent(fileName)}`;
  try {
    const tabs = await chrome.tabs.query({});
    const hit = tabs.find((t) => isReferenceTab(t, fileName));
    if (hit) {
      await chrome.tabs.update(hit.id, { active: true });
      if (hit.windowId != null && chrome.windows) {
        try { await chrome.windows.update(hit.windowId, { focused: true }); } catch (err) { /* ignore */ }
      }
      return true;
    }
    await chrome.tabs.create({ url: viewerUrl, active: true });
    return true;
  } catch (err) {
    window.open(viewerUrl, '_blank');
    return true;
  }
}

function closeRefMenu() {
  if (!refMenuOpen) return;
  refMenuOpen = false;
  refMenuToken++;
  $('#pptRefMenu').classList.remove('show');
  $('#pptRefWrap').classList.remove('open');
  $('#pptRefBtn').setAttribute('aria-expanded', 'false');
}

function refEmptyHint(parts) {
  const box = document.createElement('div');
  box.className = 'ref-empty';
  parts.forEach((part, idx) => {
    if (idx) box.appendChild(document.createElement('br'));
    if (part && typeof part === 'object') {
      const code = document.createElement('code');
      code.textContent = part.code;
      box.appendChild(code);
    } else {
      box.appendChild(document.createTextNode(part));
    }
  });
  return box;
}

async function renderRefMenu(token) {
  const menu = $('#pptRefMenu');
  let files = null;
  try {
    files = await listReferenceFiles();
  } catch (err) {
    files = null;
  }
  if (token !== refMenuToken) return;
  menu.replaceChildren();
  if (files === null) {
    menu.appendChild(refEmptyHint(['无法读取参考目录']));
    return;
  }
  if (!files.length) {
    menu.appendChild(refEmptyHint(['暂无参考文件', '请将 .html 文件放入 ', { code: 'extension/reference/' }]));
    return;
  }
  files.forEach((name) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.title = name;
    item.setAttribute('role', 'menuitem');
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('class', 'icon sm');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#i-file');
    icon.appendChild(use);
    const label = document.createElement('span');
    label.className = 'ref-name';
    label.textContent = name.replace(/\.html$/i, '');
    item.append(icon, label);
    item.addEventListener('click', () => {
      closeRefMenu();
      openReference(name);
    });
    menu.appendChild(item);
  });
}

function toggleRefMenu() {
  if (refMenuOpen) {
    closeRefMenu();
    return;
  }
  refMenuOpen = true;
  const token = ++refMenuToken;
  $('#pptRefWrap').classList.add('open');
  $('#pptRefMenu').classList.add('show');
  $('#pptRefBtn').setAttribute('aria-expanded', 'true');
  renderRefMenu(token);
}

/* ---------------- 新建 ---------------- */

const NEW_DECK_NAME = '未命名演示.html';
const NEW_DECK_TITLE = '未命名演示';
const NEW_DECK_TEMPLATE = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>未命名演示</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/reveal.js@4.6.1/dist/reveal.css">
</head>
<body>
<div class="reveal">
<div class="slides">
  <section id="page-1" data-title="新页面"></section>
</div>
</div>
<script src="https://cdn.jsdelivr.net/npm/reveal.js@4.6.1/dist/reveal.js"></script>
<script>
Reveal.initialize({
  width: 1280,
  height: 720,
  margin: 0,
  center: false,
  hash: true,
  transition: 'none',
  controls: true,
  progress: true,
  slideNumber: false,
  keyboard: true,
  overview: true
});
</script>
</body>
</html>
`;

async function newFile() {
  if (hasFile() && isDirty()
    && !window.confirm('当前文件有未保存改动，新建会丢弃这些改动。继续？')) {
    return;
  }
  const deck = parseDeck(NEW_DECK_TEMPLATE, NEW_DECK_TITLE);
  initFile({ name: NEW_DECK_NAME, handle: null, text: NEW_DECK_TEMPLATE, deck, isNew: true });
  /* 新文件与旧文件彻底解绑：清空旧句柄、路径与抓取地址，避免保存时误覆盖旧文件 */
  await clearFileHandle();
  await saveLastPath('');
  capturedUrl = '';
  capturedPath = '';
  syncUrlPath('');
  state.mode = 'visual';
  $('#app').classList.remove('source-mode-on');
  $$('#modeSwitch button').forEach((b) => b.classList.toggle('on', b.getAttribute('data-mode') === 'visual'));
  setSideTab('outline');
  renderAll();
  flushDraftNow();
  toast('已新建演示文件 · 保存时选择位置', 'ok', 3600);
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
      await saveLastPath(currentPath);
      flushDraftNow();
      refreshAfterSave();
      toast(`已保存到 ${state.file.name}`);
      return;
    }
    if (capturedPath && !state.file.isNew) {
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
    state.file.isNew = false;
    await saveFileHandle(picked);
    await saveDeck();
    flushDraftNow();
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
  if (isMultiSelect()) exitMultiSelect();
  clearSelection();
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
  if (isMultiSelect() && tab !== 'outline') return;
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

/* 扁平化内容页，并记录所属分组：顶层页各自成组，垂直子页归属父分组 */
function flatLeaves() {
  const out = [];
  const walk = (list, parentId) => {
    list.forEach((p) => {
      if (p.type === 'container' && (p.children || []).length) {
        walk(p.children, p.id);
        return;
      }
      out.push({ page: p, group: parentId || `root:${p.id}` });
    });
  };
  walk(state.pages, null);
  return out;
}

/* ↑/↓：只在同组垂直子页之间移动，到边界停留 */
function stepVertical(delta) {
  const flat = flatLeaves();
  const idx = flat.findIndex((r) => r.page.id === state.currentId);
  if (idx < 0) return;
  const cur = flat[idx];
  const next = flat[idx + delta];
  if (!next || next.group !== cur.group) return;
  setCurrent(next.page.id);
}

/* ←/→：跳到上一组 / 下一组的第一个子页 */
function stepGroup(delta) {
  const flat = flatLeaves();
  const idx = flat.findIndex((r) => r.page.id === state.currentId);
  if (idx < 0) return;
  const group = flat[idx].group;
  let start = idx;
  while (start > 0 && flat[start - 1].group === group) start--;
  let end = idx;
  while (end < flat.length - 1 && flat[end + 1].group === group) end++;
  if (delta > 0) {
    if (end + 1 < flat.length) setCurrent(flat[end + 1].page.id);
    return;
  }
  if (start - 1 < 0) return;
  const prevGroup = flat[start - 1].group;
  let first = start - 1;
  while (first > 0 && flat[first - 1].group === prevGroup) first--;
  setCurrent(flat[first].page.id);
}

/* ---------------- 画布滚轮翻页 ---------------- */

/* 滚轮事件会连续高频触发，必须累积位移达阈值后翻一页，再冷却，避免「拨一格跳多页」 */
const WHEEL_STEP = 40;        // 累积位移达此值翻一页（低阈值，跟手）
const WHEEL_COOLDOWN = 220;   // 翻页后锁定时长（毫秒），吸收同一次拨动的惯性余量
const WHEEL_RESET_IDLE = 400; // 停止滚动多久后清空累积量

let wheelAcc = 0;
let wheelLockUntil = 0;
let wheelIdleTimer = 0;

/* 全文档线性顺序翻页：上滚→前一页，下滚→后一页，到边界停住 */
function stepLinear(delta) {
  const flat = flatLeaves();
  const idx = flat.findIndex((r) => r.page.id === state.currentId);
  if (idx < 0) return false;
  const next = idx + delta;
  if (next < 0 || next >= flat.length) return false;
  flushCanvas();
  clearSelection();
  setCurrent(flat[next].page.id);
  ensureCurrentVisible();
  return true;
}

/* 滚轮是否应当被忽略：侧栏/弹窗/源码编辑/拖拽/修饰键 */
function wheelBlocked(e) {
  if (optionsOpen || state.mode !== 'visual') return true;
  if (isMultiSelect()) return true;
  if ($$('.overlay.show').length) return true;
  if (isPresenterOpen()) return true;
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return true;
  if (canvasInteracting()) return true;
  /* 事件路径可能穿过 Shadow DOM，用 composedPath 判断是否落在输入/可滚动区域 */
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  const blocked = 'input, textarea, select, [contenteditable], .sidebar, .ctxbar, .overlay, .presenter, #sourceMode, #optionsPage, .ai-preview, .dialog';
  for (let i = 0; i < path.length; i += 1) {
    const node = path[i];
    if (node && node.nodeType === 1 && typeof node.matches === 'function' && node.matches(blocked)) {
      return true;
    }
    if (node === document || node === window) break;
  }
  return false;
}

function onCanvasWheel(e) {
  if (wheelBlocked(e)) return;
  if (!hasFile() || !state.currentId) return;
  if ($('#canvasEmpty') && !$('#canvasEmpty').classList.contains('hide')) return;

  /* 位移方向明确才处理，横向滚动忽略 */
  const dy = e.deltaY;
  if (!dy) return;
  const now = Date.now();

  clearTimeout(wheelIdleTimer);
  wheelIdleTimer = setTimeout(() => { wheelAcc = 0; }, WHEEL_RESET_IDLE);

  if (now < wheelLockUntil) {
    e.preventDefault();
    return;
  }

  /* 方向反转时立刻清空累积，保证反向操作即时响应 */
  if (wheelAcc && Math.sign(wheelAcc) !== Math.sign(dy)) wheelAcc = 0;
  wheelAcc += dy;

  if (Math.abs(wheelAcc) >= WHEEL_STEP) {
    const dir = wheelAcc > 0 ? 1 : -1;
    wheelAcc = 0;
    if (stepLinear(dir)) {
      wheelLockUntil = now + WHEEL_COOLDOWN;
      e.preventDefault();
    }
  }
}

function initWheelPaging() {
  const wrap = $('#canvasWrap');
  if (!wrap) return;
  /* 挂在画布容器上：只处理画布内的滚轮，且非 passive 才能阻止默认滚动 */
  wrap.addEventListener('wheel', onCanvasWheel, { passive: false });
}

/* 顶栏「新增页面」：在当前选中页之后、同层级插入新页 */
function addAfterCurrent() {
  if (!hasFile()) {
    toast('先打开一个 HTML 演示文件', 'err');
    return;
  }
  const cur = currentPage();
  if (!cur) addPage('html');
  else addPage('html', { afterId: cur.id });
}

/* ---------------- 事件绑定 ---------------- */

function bindStore() {
  subscribe((reason) => {
    if (reason === 'content' || reason === 'structure' || reason === 'apply'
      || reason === 'history' || reason === 'restore' || reason === 'meta'
      || reason === 'files' || reason === 'reparse') {
      scheduleDraftSave();
    }
    /* 打开文件或切页时提前预热已授权模型源的连接（内部有去重与冷却） */
    if (reason === 'project' || reason === 'current') warmGreenConnections();
    switch (reason) {
      case 'project':
      case 'restore':
      case 'reparse':
        renderAll();
        break;
      case 'structure':
        syncMultiUi();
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
      case 'multi':
        notesSessionDirty = false;
        markActivePage();
        renderCanvas();
        setSideTab('outline');
        syncMultiUi();
        renderPageSource();
        updateCrumbs();
        updateSaveState();
        break;
      case 'current':
        notesSessionDirty = false;
        syncMultiUi();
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
        syncMultiUi();
        renderCanvas();
        renderOutline();
        renderPageSource();
        renderControl({ force: true });
        updateCrumbs();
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
  $('#newFileBtn').addEventListener('click', newFile);
  $('#openFileBtn').addEventListener('click', openFile);
  $('#pptRefBtn').addEventListener('click', toggleRefMenu);
  document.addEventListener('pointerdown', (e) => {
    if (!refMenuOpen) return;
    if (e.target.closest && e.target.closest('#pptRefWrap')) return;
    closeRefMenu();
  }, true);
  $('#saveBtn').addEventListener('click', saveToSource);
  $('#presentBtn').addEventListener('click', () => openPresenter(state.currentId));
  $('#undoBtn').addEventListener('click', () => undo());
  $('#redoBtn').addEventListener('click', () => redo());
  $('#optionsBtn').addEventListener('click', () => (optionsOpen ? closeOptions() : openOptions()));
  $('#optionsBack').addEventListener('click', closeOptions);
  $('#addPageBtn').addEventListener('click', () => addAfterCurrent());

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
      if (refMenuOpen) {
        closeRefMenu();
        return;
      }
      if ($$('.overlay.show').length) {
        closeAllDialogs();
        return;
      }
      if (optionsOpen) {
        closeOptions();
        return;
      }
      if (isPresenterOpen()) return;
      if (isMultiSelect()) {
        exitMultiSelect();
        return;
      }
      if (state.mode === 'source') {
        switchMode('visual');
        return;
      }
      if (state.selection || selectedElements().length) {
        clearSelection();
        return;
      }
    }

    if (inField || optionsOpen || state.mode !== 'visual') return;
    if (isMultiSelect()) return;
    if ($$('.overlay.show').length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      stepVertical(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      stepVertical(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepGroup(1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepGroup(-1);
    }
  });

  /* 未保存改动已实时写入本地草稿，刷新后会自动恢复，因此不再阻断刷新 */
  window.addEventListener('beforeunload', () => {
    flushDraftNow();
  });

  /* 模型配置变化只刷新顶部按钮可用性，不重建源码区以免丢失未写回内容 */
  window.addEventListener('reveal:configs', () => {
    refreshPromptTag();
    if (optionsOpen) renderOptions();
  });

  /* 提示词切换同样只刷新按钮提示 */
  window.addEventListener('reveal:prompts', () => {
    refreshPromptTag();
  });

  /* 画布滚轮翻页 */
  initWheelPaging();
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
  initPaste();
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

  const urlPath = capturedPathFromUrl();
  if (urlPath) currentPath = urlPath;

  updateChrome();
  updateCrumbs();
  updateSaveState();

  if (params.get('view') === 'options') {
    openOptions();
    return;
  }

  /* 编辑器启动即预热一次，避免首次点【重构此页】才新建连接 */
  warmGreenConnections();

  if (!isFsaAvailable()) {
    toast('当前浏览器不支持 File System Access，请使用 Edge / Chrome 114+', 'err', 4200);
    return;
  }

  watchCapturedFile();

  /* 新开标签页 → 优先加载点击插件时浏览的文件；刷新 → 优先恢复上次编辑现场 */
  const BOOT_FLAG = 'reveal.booted';
  let freshTab = true;
  try {
    freshTab = !sessionStorage.getItem(BOOT_FLAG);
    sessionStorage.setItem(BOOT_FLAG, '1');
  } catch (err) { /* ignore */ }
  await autoOpen({ preferCaptured: freshTab });
}

boot();
