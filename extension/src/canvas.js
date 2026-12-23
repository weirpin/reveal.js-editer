/* 画布：渲染、选中、文本编辑、元素排序、缩放 */

import { $, $$, esc, debounce, toast } from './util.js';
import {
  state, currentPage, findPage, setPageClasses, rebuildIndex,
  pushUndo, emit, isMultiSelect, selectedPages,
} from './store.js';
import {
  mountSlide, slideSize, applyFitText, refreshSlidePreview, setFragmentsVisible,
} from './slide.js';
import { markdownToHtml, MD_BOX_STYLE_TAG } from './mdpaste.js';
import {
  parseColor, toHex, paletteHtml, pushRecent, isThemeColor, saturationOf,
} from './colors.js';

const SELECTABLE = 'div,p,h1,h2,h3,h4,h5,h6,ul,ol,li,table,thead,tbody,tr,td,th,img,blockquote,pre,figure,figcaption,span,a,aside';
const SKIP = '.empty-page, .container-page, .cp-item';

/* Fragment 动画类：单选互斥，必须依附 fragment 基础类 */
export const FRAGMENT_ANIMS = [
  'fade-out', 'fade-up', 'fade-down', 'fade-left', 'fade-right',
  'fade-in-then-out', 'fade-in-then-semi-out', 'semi-fade-out',
  'grow', 'shrink', 'strike',
  'highlight-red', 'highlight-blue', 'highlight-green',
  'highlight-current-red', 'highlight-current-blue', 'highlight-current-green',
  'current-visible',
];

let host = null;
let shadow = null;
let sectionEl = null;
let selectedEls = [];
let selectedEl = null;
let editing = null;
let moveDrag = null;
let sizeDrag = null;
let marquee = null;
let skipClick = false;
let suppressClick = false;
let mountedId = null;
let savedColorRange = null;
let multiTiles = [];

export function selectedElement() {
  return selectedEl;
}

export function selectedElements() {
  return selectedEls.slice();
}

/* 兼容旧调用：单选 / 清空 */
export function selectEl(el, { keepEditing = false } = {}) {
  selectElements(el ? [el] : [], { keepEditing });
}

export function clearSelection() {
  selectElements([]);
}

export function currentSection() {
  return sectionEl;
}

/* 画布是否处于交互中（拖动、缩放、文字编辑、框选），供外部判断是否忽略滚轮 */
export function canvasInteracting() {
  return !!(editing || moveDrag || sizeDrag || marquee);
}

function syncDebounced() {
  syncCurrent();
}

const scheduleSync = debounce(syncDebounced, 260);

function clearArtifacts(clone) {
  clone.querySelectorAll('.is-selected, .is-hover').forEach((el) => el.classList.remove('is-selected', 'is-hover'));
  clone.querySelectorAll('.ln-gutter, .ln-hl').forEach((el) => el.remove());
  clone.querySelectorAll('.ln-ready').forEach((el) => el.classList.remove('ln-ready'));
  clone.querySelectorAll('[contenteditable]').forEach((el) => {
    el.removeAttribute('contenteditable');
    el.removeAttribute('spellcheck');
  });
  clone.querySelectorAll('.r-fit-text').forEach((el) => {
    el.style.removeProperty('font-size');
    el.style.removeProperty('white-space');
    el.style.removeProperty('display');
    if (!el.getAttribute('style')) el.removeAttribute('style');
  });
  /* 粘贴引导占位为编辑器专用节点：section 内除它之外没有真实元素时，整页视为空 */
  if (clone.querySelector('.empty-page')) {
    const realChildren = Array.from(clone.children).filter((n) => !n.classList.contains('empty-page'));
    if (!realChildren.length) return '';
    clone.querySelectorAll('.empty-page').forEach((n) => n.remove());
  }
  return clone.innerHTML.trim();
}

export function syncCurrent() {
  const page = currentPage();
  if (!page || page.type !== 'html' || !sectionEl) return;
  if (mountedId !== state.currentId) return;
  const content = clearArtifacts(sectionEl.cloneNode(true));
  if (content === page.content) return;
  page.content = content;
  page.dirty = true;
  rebuildIndex();
  emit('content');
}

export function flushCanvas() {
  if (editing) commitEditing();
  else syncCurrent();
}

/* ===================== 粘贴文本 / Markdown → 当前页 ===================== */

const CENTER_BOX_CLASS = 'md-center-box';
/* 居中所需的 section 声明；直接落入 style，保证真实 reveal（center:false）下同样垂直+水平居中 */
const SECTION_CENTER_DECLS = [
  'position:absolute',
  'top:0',
  'left:0',
  'right:0',
  'bottom:0',
  'display:flex',
  'flex-direction:column',
  'justify-content:center',
];
/* 包裹层居中：宽度按内容收缩，但保留舒适阅读下限，避免短内容挤成窄栏；
   margin:auto 负责双向居中，内容超高时自动退化为顶部对齐而不是裁掉顶部 */
const CENTER_BOX_STYLE = [
  'margin:auto',
  'width:max-content',
  'min-width:min(680px,100%)',
  'max-width:100%',
  'text-align:left',
].join(';');

let pasteBound = false;

/* 合并写入 section 的 style 属性，保留已有未知声明 */
function mergeSectionCenterStyle(page) {
  const decls = new Map();
  const attr = (page.attrs || []).find((a) => a && a.name === 'style');
  String(attr ? attr.value : '').split(';').forEach((d) => {
    const i = d.indexOf(':');
    if (i > 0) decls.set(d.slice(0, i).trim().toLowerCase(), d.slice(i + 1).trim());
  });
  SECTION_CENTER_DECLS.forEach((d) => {
    const i = d.indexOf(':');
    decls.set(d.slice(0, i), d.slice(i + 1));
  });
  const merged = [...decls.entries()].map(([k, v]) => `${k}: ${v}`).join('; ');
  if (attr) attr.value = merged;
  else {
    if (!Array.isArray(page.attrs)) page.attrs = [];
    page.attrs.push({ name: 'style', value: merged });
  }
  if (sectionEl) sectionEl.setAttribute('style', merged);
}

/* 事件路径上存在输入类元素时不劫持，保证输入框/源码区/文字编辑中的原生粘贴 */
function pasteTargetEditable(e) {
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  return path.some((n) => n && n.nodeType === 1 && typeof n.matches === 'function'
    && n.matches('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'));
}

function htmlToNodes(html) {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  return Array.from(tpl.content.childNodes);
}

function applyPasteText(text) {
  const page = currentPage();
  if (!page || page.type !== 'html' || !sectionEl || mountedId !== state.currentId) return;
  const html = markdownToHtml(text);
  if (!html) return;

  const isBlank = !String(page.content || '').trim() || !!sectionEl.querySelector('.empty-page');
  /* 一次粘贴只入一次撤销栈 */
  pushUndo();

  if (isBlank) {
    sectionEl.querySelectorAll('.empty-page').forEach((n) => n.remove());
    Array.from(sectionEl.childNodes).forEach((n) => n.remove());
    mergeSectionCenterStyle(page);
    const box = document.createElement('div');
    box.className = CENTER_BOX_CLASS;
    box.setAttribute('style', CENTER_BOX_STYLE);
    /* 自带排版样式随内容一起入源码，保证保存后在真实 reveal 中代码块/表格/引用等同样美观 */
    box.innerHTML = MD_BOX_STYLE_TAG + html;
    sectionEl.appendChild(box);
    syncCurrent();
    selectElements([box]);
  } else {
    /* 非空页：优先追加进已有居中容器，否则追加到 section 末尾，不改动原布局 */
    const box = sectionEl.querySelector(`:scope > .${CENTER_BOX_CLASS}`);
    const target = box || sectionEl;
    const nodes = htmlToNodes(html);
    nodes.forEach((n) => target.appendChild(n));
    syncCurrent();
    const lastEl = nodes.filter((n) => n.nodeType === 1).pop();
    if (lastEl) selectElements([lastEl]);
  }
  applyFitText(sectionEl);
}

function onWindowPaste(e) {
  if (state.mode !== 'visual') return;
  if (isMultiSelect()) return;
  if (document.querySelector('#presenter.show')) return;
  if (document.querySelector('#app.options-open')) return;
  if (document.querySelector('.overlay.show')) return;
  if (!sectionEl || mountedId !== state.currentId) return;
  if (pasteTargetEditable(e)) return;
  const cd = e.clipboardData;
  const text = cd ? cd.getData('text/plain') : '';
  if (!text || !text.trim()) return;
  e.preventDefault();
  applyPasteText(text);
}

export function initPaste() {
  if (pasteBound) return;
  pasteBound = true;
  window.addEventListener('paste', onWindowPaste);
}

function commitEditing() {
  if (!editing) return;
  const { el, pageId } = editing;
  editing = null;
  el.removeAttribute('contenteditable');
  el.removeAttribute('spellcheck');
  if (pageId !== state.currentId) return;
  syncCurrent();
}

function editablePage() {
  const page = currentPage();
  if (!page) return null;
  if (page.type !== 'html') {
    toast('分组页不支持直接编辑内容', 'err');
    return null;
  }
  return page;
}

function beginEdit(el) {
  if (!el || !sectionEl || !sectionEl.contains(el)) return;
  if (el.closest('.container-page')) return;
  if (!editablePage()) return;
  editing = { el, pageId: state.currentId };
  el.setAttribute('contenteditable', 'true');
  el.setAttribute('spellcheck', 'false');
  el.focus();
  try {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  } catch (err) { /* ignore */ }
  selectEl(el, { keepEditing: true });
}

/* 只在 section 内、且不属于编辑器占位元素才算可选中 */
function pickable(el) {
  return !!el && !!sectionEl && el !== sectionEl && sectionEl.contains(el)
    && !el.closest(SKIP);
}

/* 剔除被其他选中元素包含的后代，只保留最外层 */
function dedupeOutermost(list) {
  const arr = list.filter((el, i) => list.indexOf(el) === i);
  return arr.filter((el) => !arr.some((other) => other !== el && other.contains(el)));
}

/* 清掉浏览器原生文本选区，避免多选时连带高亮文字 */
function clearNativeSelection() {
  try {
    if (shadow && typeof shadow.getSelection === 'function') {
      const sel = shadow.getSelection();
      if (sel && sel.rangeCount) sel.removeAllRanges();
    }
  } catch (err) { /* ignore */ }
  try {
    const sel = window.getSelection();
    if (sel && sel.rangeCount && !sel.isCollapsed) sel.removeAllRanges();
  } catch (err) { /* ignore */ }
}

function selectElements(list, { keepEditing = false, anchor = null } = {}) {
  if (!keepEditing && editing) commitEditing();
  const next = dedupeOutermost(list.filter(pickable));
  if (!keepEditing) {
    clearNativeSelection();
    /* 选区变化后丢弃上一次的文字选区缓存，避免颜色写到已失效的旧范围 */
    savedColorRange = null;
  }
  $$('.is-selected', shadow).forEach((n) => n.classList.remove('is-selected'));
  selectedEls = next;
  selectedEl = anchor && next.includes(anchor) ? anchor : (next[next.length - 1] || null);
  state.selection = selectedEl;
  state.selections = next;
  hideSelBox();
  if (!next.length) {
    $('#selToolbar').classList.remove('show');
    $('#selTag').textContent = '—';
    emit('selection');
    return;
  }
  next.forEach((el) => el.classList.add('is-selected'));
  positionToolbar();
  $('#selTag').textContent = next.length > 1
    ? `${next.length} 个元素`
    : labelOf(selectedEl);
  emit('selection');
}

function labelOf(el) {
  if (!el) return '—';
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const cls = el.classList.length
    ? `.${Array.from(el.classList).filter((c) => c !== 'is-selected' && c !== 'is-hover').slice(0, 2).join('.')}`
    : '';
  return `${tag}${id}${cls}`;
}

/* 选区整体包围盒（屏幕坐标） */
function selectionRect() {
  const rects = selectedEls.filter((el) => el.isConnected).map((el) => el.getBoundingClientRect());
  if (!rects.length) return null;
  return rects.reduce((a, b) => ({
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
    width: Math.max(a.right, b.right) - Math.min(a.left, b.left),
    height: Math.max(a.bottom, b.bottom) - Math.min(a.top, b.top),
  }));
}

function hideSelBox() {
  const box = $('#selBox');
  if (!box) return;
  box.classList.remove('show', 'single', 'multi', 'sizing');
}

/* 多选显示整体虚线包围盒；单选显示实线框 + 8 向尺寸手柄 */
function showSelBox(rect) {
  const box = $('#selBox');
  const wrap = $('#canvasWrap');
  if (!box || !wrap || !rect) return;
  const wrapRect = wrap.getBoundingClientRect();
  box.style.left = `${rect.left - wrapRect.left}px`;
  box.style.top = `${rect.top - wrapRect.top}px`;
  box.style.width = `${rect.width}px`;
  box.style.height = `${rect.height}px`;
  const single = selectedEls.length === 1;
  box.classList.toggle('single', single);
  box.classList.toggle('multi', selectedEls.length > 1);
  box.classList.toggle('show', selectedEls.length > 0);
}

function positionToolbar() {
  const bar = $('#selToolbar');
  const wrap = $('#canvasWrap');
  const rect = selectionRect();
  if (!bar || !wrap || !rect) {
    if (bar) bar.classList.remove('show');
    return;
  }
  const wrapRect = wrap.getBoundingClientRect();
  const left = Math.min(Math.max(rect.left - wrapRect.left + rect.width / 2, 120), wrapRect.width - 120);
  let top = rect.top - wrapRect.top - 8;
  if (top < 44) top = rect.bottom - wrapRect.top + 40;
  bar.style.left = `${left}px`;
  bar.style.top = `${top}px`;
  bar.classList.add('show');
  showSelBox(rect);
}

export function renderCanvas() {
  host = $('#slideFrame');
  if (!host) return;
  if (!shadow) shadow = host.attachShadow({ mode: 'open' });
  const page = currentPage();
  selectedEls = [];
  selectedEl = null;
  state.selection = null;
  state.selections = [];
  editing = null;
  sizeDrag = null;
  moveDrag = null;
  $('#selToolbar').classList.remove('show');
  hideSelBox();
  hideGuides();

  const wrap = $('#canvasWrap');
  const multiBox = $('#multiPreview');
  const { width, height } = slideSize();
  $('#canvasSize').textContent = `${width} × ${height}`;

  /* 多选平铺模式：右侧改为只读缩略图网格 */
  if (isMultiSelect()) {
    mountedId = null;
    sectionEl = null;
    if (wrap) wrap.classList.add('multi-mode');
    if (multiBox) multiBox.classList.add('show');
    $('#canvasEmpty').classList.add('hide');
    renderMultiPreview();
    layoutMultiTiles();
    return;
  }

  if (wrap) wrap.classList.remove('multi-mode');
  if (multiBox) {
    multiBox.classList.remove('show');
    multiBox.innerHTML = '';
  }
  multiTiles = [];

  if (!page) {
    shadow.innerHTML = '<style>.empty{height:100%;display:grid;place-items:center;color:#9aa6b8;font:12px system-ui}</style><div class="empty">打开文件后开始编辑</div>';
    mountedId = null;
    $('#canvasEmpty').classList.remove('hide');
    return;
  }

  mountedId = page.id;
  sectionEl = mountSlide(host, page, { editing: true });
  applyFitText(sectionEl);

  $('#zoomLabel').textContent = `${Math.round(zoomScale() * 100)}%`;
  $('#canvasEmpty').classList.add('hide');
  applyZoom();
}

/* ---------------- 多选平铺预览 ---------------- */

function pageIndexLabel(id) {
  const walk = (list, prefix) => {
    for (let i = 0; i < list.length; i += 1) {
      const p = list[i];
      const label = prefix ? `${prefix}.${i + 1}` : String(i + 1);
      if (p.id === id) return label;
      if (p.children && p.children.length) {
        const hit = walk(p.children, label);
        if (hit) return hit;
      }
    }
    return '';
  };
  return walk(state.pages, '');
}

function renderMultiPreview() {
  const box = $('#multiPreview');
  if (!box) return;
  const pages = selectedPages();
  const target = pages[0];
  box.innerHTML = `
    <div class="multi-bar">
      <strong>已选 ${pages.length} 页</strong>
      <span>点击顶部「合并重构 ${pages.length} 页」按大纲顺序合并为一页</span>
      <span class="multi-target">接收页：「${esc(target ? target.title : '')}」（大纲最靠前）</span>
    </div>
    <div class="multi-grid" id="multiGrid"></div>`;
  const grid = box.querySelector('#multiGrid');
  multiTiles = pages.map((page) => {
    const tile = document.createElement('div');
    tile.className = 'multi-tile';
    tile.innerHTML = `
      <div class="multi-tile-cap"><span class="idx">${esc(pageIndexLabel(page.id))}</span><span class="name">${esc(page.title)}</span></div>
      <div class="multi-tile-frame"><div class="slide-frame"></div></div>`;
    const frame = tile.querySelector('.multi-tile-frame');
    const hostEl = tile.querySelector('.slide-frame');
    grid.appendChild(tile);
    const section = mountSlide(hostEl, page, { editing: false });
    applyFitText(section);
    setFragmentsVisible(section, 999);
    return { page, host: hostEl, frame, tile };
  });
}

/* 按画布区宽高与页数自动选行列，让每页等比完整显示且尽量大 */
function layoutMultiTiles() {
  const box = $('#multiPreview');
  const grid = $('#multiGrid');
  if (!box || !grid || !multiTiles.length) return;
  const { width: sw, height: sh } = slideSize();
  const gap = 16;
  const capH = 26;
  /* 网格自身宽度会被上一次布局收窄，必须按外层容器可用宽度计算 */
  const bcs = getComputedStyle(box);
  const W = box.clientWidth - (parseFloat(bcs.paddingLeft) || 0) - (parseFloat(bcs.paddingRight) || 0);
  const H = grid.clientHeight;
  if (W <= 0 || H <= 0) return;
  const n = multiTiles.length;
  let best = null;
  for (let cols = 1; cols <= n; cols += 1) {
    const rows = Math.ceil(n / cols);
    const cellW = (W - gap * (cols - 1)) / cols;
    const cellH = (H - gap * (rows - 1)) / rows - capH;
    if (cellW <= 0 || cellH <= 0) continue;
    const scale = Math.min(cellW / sw, cellH / sh);
    const waste = cols * rows - n;
    if (!best
      || scale > best.scale + 1e-4
      || (Math.abs(scale - best.scale) <= 1e-4
        && (waste < best.waste || (waste === best.waste && cols > best.cols)))) {
      best = { cols, rows, scale, waste };
    }
  }
  if (!best) return;
  const scale = Math.max(0.02, best.scale);
  const fw = Math.max(40, Math.round(sw * scale));
  const fh = Math.max(24, Math.round(sh * scale));
  const totalW = best.cols * fw + gap * (best.cols - 1);
  grid.style.width = `${Math.min(W, totalW)}px`;
  multiTiles.forEach(({ host: tileHost, frame, tile }) => {
    tile.style.width = `${fw}px`;
    frame.style.width = `${fw}px`;
    frame.style.height = `${fh}px`;
    tileHost.style.transform = `scale(${scale})`;
  });
}

export function applyZoom() {
  const wrap = $('#canvasWrap');
  if (!wrap || !wrap.clientWidth) return;
  if (isMultiSelect()) {
    layoutMultiTiles();
    return;
  }
  const { width, height } = slideSize();
  const fit = Math.min((wrap.clientWidth - 76) / width, (wrap.clientHeight - 76) / height);
  const scale = Math.max(0.08, fit * state.zoom);
  $('#canvasStage').style.setProperty('--s', scale.toFixed(4));
  $('#zoomLabel').textContent = `${Math.round(scale * 100)}%`;
  if (selectedEls.length) positionToolbar();
}

function zoomScale() {
  const wrap = $('#canvasWrap');
  if (!wrap) return 1;
  const { width, height } = slideSize();
  const fit = Math.min((wrap.clientWidth - 76) / width, (wrap.clientHeight - 76) / height);
  return Math.max(0.08, fit * state.zoom);
}

function offsetSize(el) {
  const style = getComputedStyle(el);
  const toPx = (v) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : 0;
  };
  const w = toPx(style.fontSize);
  return { w, unit: 'px' };
}

function setInline(el, prop, value) {
  if (!el) return;
  el.style.setProperty(prop, value);
}

function toggleStyle(el, prop, onVal, offVal = '') {
  const current = el.style.getPropertyValue(prop);
  if (current && current !== offVal) el.style.removeProperty(prop);
  else el.style.setProperty(prop, onVal);
}

function formatOne(el, cmd, extra) {
  if (cmd === 'font-inc' || cmd === 'font-dec') {
    const { w } = offsetSize(el);
    const next = Math.max(6, Math.round(w + (cmd === 'font-inc' ? 2 : -2)));
    setInline(el, 'font-size', `${next}px`);
    return el;
  }
  if (cmd === 'align-left') setInline(el, 'text-align', 'left');
  else if (cmd === 'align-center') setInline(el, 'text-align', 'center');
  else if (cmd === 'align-right') setInline(el, 'text-align', 'right');
  else if (cmd === 'bold') toggleStyle(el, 'font-weight', '700');
  else if (cmd === 'italic') toggleStyle(el, 'font-style', 'italic');
  else if (cmd === 'strike') toggleStyle(el, 'text-decoration', 'line-through');
  else if (cmd === 'code') {
    if (el.tagName === 'CODE') {
      const span = document.createElement('span');
      span.innerHTML = el.innerHTML;
      el.replaceWith(span);
      return span;
    }
    if (el.children.length === 0) {
      const code = document.createElement('code');
      code.innerHTML = el.innerHTML;
      el.innerHTML = '';
      el.appendChild(code);
    } else {
      toggleStyle(el, 'font-family', 'var(--mono), monospace');
    }
  } else if (cmd === 'link') {
    const url = extra;
    if (url) {
      if (el.tagName === 'A') el.setAttribute('href', url);
      else {
        const a = document.createElement('a');
        a.href = url;
        a.innerHTML = el.innerHTML;
        el.innerHTML = '';
        el.appendChild(a);
        return a;
      }
    }
  } else if (cmd === 'h1') {
    setInline(el, 'font-size', '2.4em');
    setInline(el, 'font-weight', '700');
  } else if (cmd === 'h2') {
    setInline(el, 'font-size', '1.8em');
    setInline(el, 'font-weight', '700');
  } else if (cmd === 'quote') {
    toggleStyle(el, 'border-left', '3px solid #bcd0f7');
    toggleStyle(el, 'padding-left', '14px');
    setInline(el, 'color', '#5a6474');
  }
  return el;
}

function applyFormat(cmd) {
  const page = editablePage();
  if (!page) return;
  const targets = selectedEls.filter((el) => el.isConnected);
  if (!targets.length && cmd !== 'clear') {
    toast('先在画布中选择一个元素', 'err');
    return;
  }
  let extra = '';
  if (cmd === 'link') {
    const first = targets[0];
    const url = prompt('输入链接地址', first.tagName === 'A' ? first.getAttribute('href') || 'https://' : 'https://');
    if (!url) return;
    extra = url;
  }
  pushUndo();
  if (cmd === 'clear') {
    targets.forEach((el) => el.removeAttribute('style'));
    if (!targets.length && sectionEl) sectionEl.removeAttribute('style');
    updateColorBar('');
  } else {
    const next = targets.map((el) => formatOne(el, cmd, extra));
    const changed = next.some((el, i) => el !== targets[i]);
    if (changed) {
      selectElements(next, { keepEditing: !!editing });
    }
  }
  syncCurrent();
  if (selectedEls.length) positionToolbar();
}

/* ---------------- 字体颜色 ---------------- */

export function themeBaseColor() {
  const fallback = state.config.theme === 'black' ? '#7ab0ff' : '#1f6feb';
  if (!sectionEl) return fallback;
  try {
    const a = sectionEl.querySelector('a');
    if (a) {
      const parsed = parseColor(getComputedStyle(a).color);
      if (parsed) return toHex(parsed);
    }
  } catch (err) { /* ignore */ }
  return fallback;
}

/* 提取主题色：文件 :root / 主题变量 → theme-color 元信息 → 幻灯片高频计算色 */
export function themeColors() {
  const out = [];
  const seen = new Set();
  const add = (raw) => {
    if (out.length >= 5) return;
    const parsed = parseColor(raw);
    if (!parsed) return;
    const hex = toHex(parsed).toLowerCase();
    if (seen.has(hex) || !isThemeColor(hex)) return;
    seen.add(hex);
    out.push(hex);
  };

  const css = (state.deckStyles || []).join('\n');
  const vars = new Map();
  css.replace(/--([\w-]+)\s*:\s*([^;}\n]+)/g, (m, name, value) => {
    vars.set(name.toLowerCase(), value.trim());
    return m;
  });
  const varColor = (name, depth = 0) => {
    const raw = vars.get(name);
    if (!raw) return null;
    const ref = raw.match(/^var\(\s*--([\w-]+)\s*\)$/i);
    if (ref && depth < 3) return varColor(ref[1].toLowerCase(), depth + 1);
    return raw;
  };
  [
    'r-link-color', 'primary', 'accent', 'brand', 'r-link-color-hover',
    'r-heading-color', 'r-main-color', 'r-selection-color', 'r-background-color',
  ].forEach((name) => {
    if (vars.has(name)) add(varColor(name));
  });
  if (out.length < 5) {
    vars.forEach((value, name) => {
      if (/(color|primary|accent|brand|theme)/.test(name)) add(varColor(name));
    });
  }

  if (out.length < 5) {
    const tag = String(state.text || '').match(/<meta[^>]*name=["']theme-color["'][^>]*>/i);
    const content = tag && tag[0].match(/content=["']([^"']+)["']/i);
    if (content) add(content[1]);
  }

  if (out.length < 5 && sectionEl) {
    const score = new Map();
    const bump = (raw, weight) => {
      const parsed = parseColor(raw);
      if (!parsed) return;
      const hex = toHex(parsed).toLowerCase();
      if (!isThemeColor(hex)) return;
      score.set(hex, (score.get(hex) || 0) + weight * (0.3 + saturationOf(hex)));
    };
    const nodes = sectionEl.querySelectorAll('*');
    const limit = Math.min(nodes.length, 260);
    for (let i = 0; i < limit; i += 1) {
      const node = nodes[i];
      if (node.nodeType !== 1) continue;
      const cs = getComputedStyle(node);
      bump(cs.color, 1);
      if (cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)') bump(cs.backgroundColor, 0.8);
      if (parseFloat(cs.borderTopWidth) > 0) bump(cs.borderTopColor, 0.4);
    }
    [...score.entries()]
      .sort((a, b) => b[1] - a[1])
      .forEach(([hex]) => add(hex));
  }

  if (!out.length) out.push(themeBaseColor());
  return out.slice(0, 5);
}

function liveShadowSelection() {
  if (!shadow) return null;
  try {
    if (typeof shadow.getSelection === 'function') {
      const sel = shadow.getSelection();
      if (sel && sel.rangeCount) return sel;
    }
  } catch (err) { /* ignore */ }
  const sel = window.getSelection();
  if (sel && sel.rangeCount && sel.anchorNode && shadow.contains(sel.anchorNode)) return sel;
  return null;
}

function captureColorRange() {
  if (!selectedEl) return null;
  const sel = liveShadowSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!selectedEl.contains(range.commonAncestorContainer)) return null;
  return range.cloneRange();
}

function currentTextColor() {
  if (!selectedEl) return '';
  const parsed = parseColor(selectedEl.style.color);
  return parsed ? toHex(parsed) : '';
}

function updateColorBar(hex) {
  const bar = $('#fmtColorBar');
  if (!bar) return;
  bar.style.background = hex || 'var(--accent)';
}

function positionColorPop() {
  const pop = $('#fmtPop');
  const btn = $('#fmtColorBtn');
  const bar = $('.ctxbar');
  if (!pop || !btn || !bar) return;
  const barRect = bar.getBoundingClientRect();
  const btnRect = btn.getBoundingClientRect();
  const width = pop.offsetWidth || 268;
  const left = Math.min(Math.max(8, btnRect.left - barRect.left), Math.max(8, barRect.width - width - 10));
  pop.style.left = `${left}px`;
  pop.style.top = `${btnRect.bottom - barRect.top + 6}px`;
}

function openColorPop() {
  if (!editablePage()) return;
  const pop = $('#fmtPop');
  const body = $('#fmtPopBody');
  if (!pop || !body) return;
  savedColorRange = captureColorRange() || savedColorRange;
  const active = currentTextColor();
  body.innerHTML = paletteHtml({ colors: themeColors(), active, scope: 'fg' });
  pop.classList.remove('hidden');
  positionColorPop();
  updateColorBar(active);
}

function closeColorPop() {
  const pop = $('#fmtPop');
  if (pop) pop.classList.add('hidden');
}

function toggleColorPop() {
  const pop = $('#fmtPop');
  if (!pop) return;
  if (pop.classList.contains('hidden')) openColorPop();
  else closeColorPop();
}

function colorRange(range, hex) {
  try {
    const startEl = range.startContainer.nodeType === 1
      ? range.startContainer
      : range.startContainer.parentElement;
    const endEl = range.endContainer.nodeType === 1
      ? range.endContainer
      : range.endContainer.parentElement;
    const startSpan = startEl && startEl.closest ? startEl.closest('span[style*="color"]') : null;
    const endSpan = endEl && endEl.closest ? endEl.closest('span[style*="color"]') : null;
    if (startSpan && startSpan === endSpan && startSpan.textContent === range.toString()) {
      startSpan.style.color = hex;
      return true;
    }
    const span = document.createElement('span');
    span.style.color = hex;
    try {
      range.surroundContents(span);
    } catch (err) {
      const frag = range.extractContents();
      span.appendChild(frag);
      range.insertNode(span);
    }
    return true;
  } catch (err) {
    return false;
  }
}

function colorTargets() {
  return selectedEls.filter((el) => el.isConnected);
}

function applyTextColor(hex) {
  const page = editablePage();
  if (!page) return;
  const targets = colorTargets();
  const range = captureColorRange() || (savedColorRange && savedColorRange.startContainer.isConnected ? savedColorRange : null);
  if (!targets.length && !range) {
    toast('先选中文字或元素，再设置字体颜色', 'err');
    return;
  }
  pushUndo();
  if (range) {
    if (!colorRange(range, hex) && selectedEl) selectedEl.style.setProperty('color', hex);
    targets.filter((el) => el !== selectedEl).forEach((el) => el.style.setProperty('color', hex));
  } else {
    targets.forEach((el) => el.style.setProperty('color', hex));
  }
  pushRecent(hex);
  updateColorBar(hex);
  syncCurrent();
}

function clearTextColor() {
  const page = editablePage();
  if (!page) return;
  const targets = colorTargets();
  const range = captureColorRange() || (savedColorRange && savedColorRange.startContainer.isConnected ? savedColorRange : null);
  if (!targets.length && !range) {
    toast('先选中文字或元素，再恢复默认颜色', 'err');
    return;
  }
  pushUndo();
  if (range) {
    const root = selectedEl || sectionEl;
    $$('span[style*="color"]', root).forEach((span) => {
      try {
        if (!range.intersectsNode(span)) return;
      } catch (err) {
        return;
      }
      span.style.removeProperty('color');
      if (!span.getAttribute('style')) span.removeAttribute('style');
    });
    targets.filter((el) => el !== selectedEl).forEach((el) => el.style.removeProperty('color'));
  } else {
    targets.forEach((el) => el.style.removeProperty('color'));
  }
  updateColorBar('');
  syncCurrent();
}

function markPaletteActive(pop, btn) {
  pop.querySelectorAll('[data-color]').forEach((sw) => sw.classList.toggle('on', sw === btn));
}

function onColorPopClick(e) {
  const pop = $('#fmtPop');
  if (!pop) return;
  if (e.target.closest('#fmtPopClose')) {
    closeColorPop();
    return;
  }
  const sw = e.target.closest('[data-color]');
  if (sw) {
    applyTextColor(sw.getAttribute('data-color'));
    markPaletteActive(pop, sw);
    return;
  }
  if (e.target.closest('[data-pal-apply]')) {
    const hexInput = pop.querySelector('[data-pal-hex]');
    const picker = pop.querySelector('[data-pal-picker]');
    const raw = (hexInput && hexInput.value.trim()) || (picker && picker.value);
    const parsed = parseColor(raw);
    if (!parsed) {
      toast('颜色格式无效，请输入 #RRGGBB', 'err');
      return;
    }
    applyTextColor(toHex(parsed));
    return;
  }
  if (e.target.closest('[data-pal-reset]')) clearTextColor();
}

export function refreshPagePreview() {
  const page = currentPage();
  if (!host || !page) return;
  refreshSlidePreview(host, page);
}

/* ---------------- Fragment 预览 ---------------- */

const FX_COLORS = {
  'highlight-red': 'rgba(255,44,45,.55)',
  'highlight-current-red': 'rgba(255,44,45,.55)',
  'highlight-blue': 'rgba(27,145,255,.55)',
  'highlight-current-blue': 'rgba(27,145,255,.55)',
  'highlight-green': 'rgba(23,181,46,.55)',
  'highlight-current-green': 'rgba(23,181,46,.55)',
};

function fxKeyframes(name) {
  const fade = (transform) => [
    { opacity: 0, transform, offset: 0 },
    { opacity: 1, transform: 'none', offset: 1 },
  ];
  if (name === 'fragment') return fade('translateY(4px)');
  if (name === 'fade-up') return fade('translateY(24px)');
  if (name === 'fade-down') return fade('translateY(-24px)');
  if (name === 'fade-left') return fade('translateX(24px)');
  if (name === 'fade-right') return fade('translateX(-24px)');
  if (name === 'fade-out') return [{ opacity: 1 }, { opacity: 0.18 }];
  if (name === 'current-visible') return [{ opacity: 1 }, { opacity: 0.18 }];
  if (name === 'semi-fade-out') return [{ opacity: 1 }, { opacity: 0.5 }];
  if (name === 'fade-in-then-out') {
    return [{ opacity: 0 }, { opacity: 1, offset: 0.55 }, { opacity: 0.18 }];
  }
  if (name === 'fade-in-then-semi-out') {
    return [{ opacity: 0 }, { opacity: 1, offset: 0.55 }, { opacity: 0.5 }];
  }
  if (name === 'grow') return [{ transform: 'scale(1)' }, { transform: 'scale(1.15)' }];
  if (name === 'shrink') return [{ transform: 'scale(1)' }, { transform: 'scale(.85)' }];
  if (name === 'strike') return [{ opacity: 1 }, { opacity: 0.35, offset: 0.5 }, { opacity: 1 }];
  const color = FX_COLORS[name];
  if (color) {
    return [
      { boxShadow: '0 0 0 0 rgba(0,0,0,0)' },
      { boxShadow: `0 0 0 4px ${color}`, offset: 0.5 },
      { boxShadow: '0 0 0 0 rgba(0,0,0,0)' },
    ];
  }
  return [{ opacity: 0.35 }, { opacity: 1 }];
}

export function previewFragmentClass(el, name) {
  if (!el || !el.isConnected || typeof el.animate !== 'function') return;
  try {
    if (el.__fxPreview) el.__fxPreview.cancel();
    el.__fxPreview = el.animate(fxKeyframes(name), {
      duration: 620,
      easing: 'cubic-bezier(.22,.61,.36,1)',
      fill: 'none',
    });
  } catch (err) { /* ignore */ }
}

export function applyFragmentAnimation(name) {
  if (!editablePage()) return false;
  const targets = selectedEls.filter((el) => el.isConnected);
  if (!targets.length) {
    toast('先在画布中选中一个元素，再应用分步动画', 'err');
    return false;
  }
  if (!FRAGMENT_ANIMS.includes(name)) return false;
  pushUndo();
  const previews = [];
  targets.forEach((target) => {
    const had = target.classList.contains(name);
    FRAGMENT_ANIMS.forEach((cls) => target.classList.remove(cls));
    target.classList.add('fragment');
    if (!had) {
      target.classList.add(name);
      previews.push(target);
    }
  });
  syncCurrent();
  previews.forEach((target) => previewFragmentClass(target, name));
  positionToolbar();
  return true;
}

export function applyRevealClass(cls) {
  if (!editablePage()) return false;
  const targets = selectedEls.filter((el) => el.isConnected);
  if (!targets.length) {
    toast('先在画布中选中一个元素，再应用标记', 'err');
    return false;
  }
  pushUndo();
  /* 全部已启用时统一取消，否则统一启用 */
  const allOn = targets.every((el) => el.classList.contains(cls));
  targets.forEach((target) => {
    target.classList.toggle(cls, !allOn);
    if (cls === 'fragment' && !target.classList.contains('fragment')) {
      FRAGMENT_ANIMS.forEach((anim) => target.classList.remove(anim));
    }
    if (cls === 'r-fit-text') {
      if (target.classList.contains('r-fit-text')) {
        applyFitText(sectionEl);
      } else {
        target.style.removeProperty('font-size');
        target.style.removeProperty('white-space');
        target.style.removeProperty('display');
      }
    }
  });
  syncCurrent();
  positionToolbar();
  return true;
}

/* 按文档顺序排序，保证批量上移/下移结果稳定 */
function inDocOrder(list) {
  return list.slice().sort((a, b) => {
    if (a === b) return 0;
    const pos = a.compareDocumentPosition(b);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });
}

function actOnElement(act) {
  if (!editablePage()) return;
  const targets = inDocOrder(selectedEls.filter((el) => el.isConnected));
  if (!targets.length) return;
  if (act === 'del') {
    pushUndo();
    targets.forEach((el) => el.remove());
    selectElements([]);
    syncCurrent();
    return;
  }
  pushUndo();
  if (act === 'up') {
    /* 自上而下逐个上移，保持相对顺序 */
    targets.forEach((el) => {
      const prev = el.previousElementSibling;
      if (prev && !targets.includes(prev)) el.parentElement.insertBefore(el, prev);
    });
  } else if (act === 'down') {
    /* 自下而上逐个下移，保持相对顺序 */
    targets.slice().reverse().forEach((el) => {
      const next = el.nextElementSibling;
      if (next && !targets.includes(next)) el.parentElement.insertBefore(next, el);
    });
  } else if (act === 'dup') {
    const copies = targets.map((el) => {
      const copy = el.cloneNode(true);
      copy.classList.remove('is-selected', 'is-hover');
      copy.removeAttribute('contenteditable');
      el.parentElement.insertBefore(copy, el.nextSibling);
      return copy;
    });
    syncCurrent();
    selectElements(copies);
    return;
  } else if (act === 'frag') {
    const allOn = targets.every((el) => el.classList.contains('fragment'));
    targets.forEach((el) => {
      el.classList.toggle('fragment', !allOn);
      if (allOn) FRAGMENT_ANIMS.forEach((anim) => el.classList.remove(anim));
    });
  }
  syncCurrent();
  selectElements(targets);
}

/* ---------------- 元素自由拖动定位（仅手柄触发） ---------------- */

const SNAP_PX = 6;
const GRID_STEP = 8;

function dragScale() {
  const stage = $('#canvasStage');
  const raw = stage ? parseFloat(getComputedStyle(stage).getPropertyValue('--s')) : 1;
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

function startMoveDrag(e) {
  const targets = selectedEls.filter((el) => el.isConnected);
  if (!targets.length || !sectionEl) return false;
  if (!editablePage()) return false;
  const rect = selectionRect();
  if (!rect) return false;
  const parent = selectedEl ? selectedEl.parentElement : null;
  const parentRect = parent ? parent.getBoundingClientRect() : null;
  const siblings = parent
    ? Array.from(parent.children)
      .filter((n) => n.nodeType === 1 && !targets.includes(n))
      .slice(0, 80)
      .map((n) => n.getBoundingClientRect())
    : [];
  moveDrag = {
    items: targets.map((el) => ({
      el,
      baseLeft: parseFloat(el.style.left) || 0,
      baseTop: parseFloat(el.style.top) || 0,
    })),
    sx: e.clientX,
    sy: e.clientY,
    active: false,
    scale: dragScale(),
    origin: { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
    parentRect,
    siblings,
    sectionRect: sectionEl.getBoundingClientRect(),
  };
  return true;
}

function snapAxis(axis, start, size, parentRect, siblings, sectionRect) {
  if (!state.showGuides) return null;
  const tol = SNAP_PX;
  const starts = [start, start + size / 2, start + size];
  const targets = [];
  if (parentRect) {
    const p0 = axis === 'x' ? parentRect.left : parentRect.top;
    const plen = axis === 'x' ? parentRect.width : parentRect.height;
    targets.push(p0, p0 + plen / 2, p0 + plen);
  }
  siblings.forEach((r) => {
    const s0 = axis === 'x' ? r.left : r.top;
    const slen = axis === 'x' ? r.width : r.height;
    targets.push(s0, s0 + slen / 2, s0 + slen);
  });
  let best = null;
  starts.forEach((st) => {
    targets.forEach((tg) => {
      const d = tg - st;
      if (Math.abs(d) <= tol && (!best || Math.abs(d) < Math.abs(best.d))) {
        best = { d, line: tg };
      }
    });
  });
  return best;
}

function gridDelta(axis, start, sectionRect, scale) {
  if (!state.showGrid || !sectionRect) return null;
  const origin = axis === 'x' ? sectionRect.left : sectionRect.top;
  const step = GRID_STEP * scale;
  const rel = start - origin;
  const d = Math.round(rel / step) * step - rel;
  return { d, line: null };
}

function showGuide(axis, clientPos) {
  const wrap = $('#canvasWrap');
  if (!wrap) return;
  const wrapRect = wrap.getBoundingClientRect();
  if (axis === 'x') {
    const g = $('#guideX');
    if (!g) return;
    g.style.left = `${clientPos - wrapRect.left}px`;
    g.classList.add('show');
  } else {
    const g = $('#guideY');
    if (!g) return;
    g.style.top = `${clientPos - wrapRect.top}px`;
    g.classList.add('show');
  }
}

function hideGuides() {
  ['#guideX', '#guideY'].forEach((sel) => {
    const g = $(sel);
    if (g) g.classList.remove('show');
  });
}

function moveElement(e) {
  if (!moveDrag) return;
  const { items, scale, origin, parentRect, siblings, sectionRect } = moveDrag;
  if (mountedId !== state.currentId || items.some((it) => !it.el.isConnected)) {
    endMoveDrag();
    return;
  }
  const dxScreen = e.clientX - moveDrag.sx;
  const dyScreen = e.clientY - moveDrag.sy;
  if (!moveDrag.active) {
    if (Math.abs(dxScreen) < 3 / scale && Math.abs(dyScreen) < 3 / scale) return;
    moveDrag.active = true;
    suppressClick = true;
    pushUndo();
    items.forEach(({ el }) => {
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    });
  }

  let dx = dxScreen / scale;
  let dy = dyScreen / scale;

  const snapX = snapAxis('x', origin.x + dxScreen, origin.w, parentRect, siblings, sectionRect);
  if (snapX) {
    dx += snapX.d / scale;
    showGuide('x', snapX.line);
  } else {
    const gx = gridDelta('x', origin.x + dxScreen, sectionRect, scale);
    if (gx) dx += gx.d / scale;
    $('#guideX')?.classList.remove('show');
  }

  const snapY = snapAxis('y', origin.y + dyScreen, origin.h, parentRect, siblings, sectionRect);
  if (snapY) {
    dy += snapY.d / scale;
    showGuide('y', snapY.line);
  } else {
    const gy = gridDelta('y', origin.y + dyScreen, sectionRect, scale);
    if (gy) dy += gy.d / scale;
    $('#guideY')?.classList.remove('show');
  }

  items.forEach(({ el, baseLeft, baseTop }) => {
    el.style.left = `${Math.round(baseLeft + dx)}px`;
    el.style.top = `${Math.round(baseTop + dy)}px`;
  });
  positionToolbar();
}

function endMoveDrag() {
  if (!moveDrag) return;
  const { active } = moveDrag;
  moveDrag = null;
  hideGuides();
  if (active) {
    syncCurrent();
    positionToolbar();
  }
  setTimeout(() => { suppressClick = false; }, 0);
}

function initElDrag() {
  const handle = $('#dragElBtn');
  if (!handle) return;

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !selectedEls.length || !editablePage()) return;
    if (!startMoveDrag(e)) return;
    try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    e.preventDefault();
  });
  handle.addEventListener('pointermove', moveElement);
  handle.addEventListener('pointerup', endMoveDrag);
  handle.addEventListener('pointercancel', endMoveDrag);
}

/* ---------------- 单选元素尺寸调整（8 向手柄） ---------------- */

const MIN_SIZE = 8;

function sizeLabel(w, h) {
  const el = $('#selBoxSize');
  if (el) el.textContent = `${Math.round(w)} × ${Math.round(h)}`;
}

function startSizeDrag(e, dir) {
  if (!selectedEl || selectedEls.length !== 1 || !sectionEl) return false;
  if (!editablePage()) return false;
  const el = selectedEl;
  const rect = el.getBoundingClientRect();
  const scale = dragScale();
  sizeDrag = {
    el,
    dir,
    sx: e.clientX,
    sy: e.clientY,
    scale,
    baseW: rect.width / scale,
    baseH: rect.height / scale,
    baseLeft: parseFloat(el.style.left) || 0,
    baseTop: parseFloat(el.style.top) || 0,
    active: false,
    w: rect.width / scale,
    h: rect.height / scale,
  };
  return true;
}

function resizeElement(e) {
  if (!sizeDrag) return;
  const { el, dir, scale, sx, sy, baseW, baseH, baseLeft, baseTop } = sizeDrag;
  if (!el.isConnected || mountedId !== state.currentId) {
    endSizeDrag();
    return;
  }
  const dxScreen = e.clientX - sx;
  const dyScreen = e.clientY - sy;
  if (!sizeDrag.active) {
    if (Math.abs(dxScreen) < 2 && Math.abs(dyScreen) < 2) return;
    sizeDrag.active = true;
    suppressClick = true;
    pushUndo();
    const cs = getComputedStyle(el);
    if (cs.position === 'static') el.style.position = 'relative';
    /* 行内元素不吃宽高，转为行内块才能拖出尺寸 */
    if (cs.display === 'inline') el.style.display = 'inline-block';
    $('#selBox').classList.add('sizing');
  }

  const dx = dxScreen / scale;
  const dy = dyScreen / scale;
  let w = baseW;
  let h = baseH;
  let left = baseLeft;
  let top = baseTop;

  if (dir.includes('e')) w = baseW + dx;
  if (dir.includes('s')) h = baseH + dy;
  if (dir.includes('w')) {
    w = baseW - dx;
    left = baseLeft + dx;
  }
  if (dir.includes('n')) {
    h = baseH - dy;
    top = baseTop + dy;
  }
  if (w < MIN_SIZE) {
    if (dir.includes('w')) left = baseLeft + (baseW - MIN_SIZE);
    w = MIN_SIZE;
  }
  if (h < MIN_SIZE) {
    if (dir.includes('n')) top = baseTop + (baseH - MIN_SIZE);
    h = MIN_SIZE;
  }

  sizeDrag.w = w;
  sizeDrag.h = h;
  el.style.width = `${Math.round(w)}px`;
  el.style.height = `${Math.round(h)}px`;
  if (dir.includes('w')) el.style.left = `${Math.round(left)}px`;
  if (dir.includes('n')) el.style.top = `${Math.round(top)}px`;
  sizeLabel(w, h);
  positionToolbar();
}

function endSizeDrag() {
  if (!sizeDrag) return;
  const active = sizeDrag.active;
  sizeDrag = null;
  $('#selBox').classList.remove('sizing');
  if (active) {
    syncCurrent();
    positionToolbar();
  }
  setTimeout(() => { suppressClick = false; }, 0);
}

function initSizeHandles() {
  const box = $('#selBox');
  if (!box) return;
  box.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest('.sb-handle');
    if (!handle || e.button !== 0) return;
    if (!startSizeDrag(e, handle.getAttribute('data-h'))) return;
    /* 捕获到把手上：即使选中态变化导致把手隐藏，拖动也不中断 */
    try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    e.preventDefault();
    e.stopPropagation();
  });
  box.addEventListener('pointermove', resizeElement);
  box.addEventListener('pointerup', endSizeDrag);
  box.addEventListener('pointercancel', endSizeDrag);
}

/* ---------------- 框选（空白处拖动） ---------------- */

const MARQUEE_MIN = 4;

function hitTarget(node) {
  const el = node && node.nodeType === 1 ? node : null;
  const hit = el && el.closest ? el.closest(SELECTABLE) : null;
  return hit && hit !== sectionEl && sectionEl.contains(hit) && !hit.closest(SKIP) ? hit : null;
}

function marqueeBox() {
  return $('#marquee');
}

function drawMarquee(x1, y1, x2, y2) {
  const box = marqueeBox();
  const wrap = $('#canvasWrap');
  if (!box || !wrap) return;
  const wrapRect = wrap.getBoundingClientRect();
  box.style.left = `${Math.min(x1, x2) - wrapRect.left}px`;
  box.style.top = `${Math.min(y1, y2) - wrapRect.top}px`;
  box.style.width = `${Math.abs(x2 - x1)}px`;
  box.style.height = `${Math.abs(y2 - y1)}px`;
  box.classList.add('show');
}

function hideMarquee() {
  const box = marqueeBox();
  if (box) box.classList.remove('show');
}

function marqueeCandidates(rect, contain) {
  if (!sectionEl) return [];
  /* 外扩 1px，贴边拖到元素边界时也能命中 */
  const box = {
    left: rect.left - 1,
    top: rect.top - 1,
    right: rect.right + 1,
    bottom: rect.bottom + 1,
  };
  const hits = [];
  sectionEl.querySelectorAll(SELECTABLE).forEach((el) => {
    if (el === sectionEl || el.closest(SKIP)) return;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 && r.height <= 0) return;
    const inside = r.left >= box.left && r.top >= box.top
      && r.right <= box.right && r.bottom <= box.bottom;
    const overlap = r.left < box.right && r.right > box.left
      && r.top < box.bottom && r.bottom > box.top;
    if (contain ? inside : overlap) hits.push(el);
  });
  return hits;
}

function moveMarquee(e) {
  if (!marquee) return;
  marquee.contain = e.altKey;
  const dx = e.clientX - marquee.sx;
  const dy = e.clientY - marquee.sy;
  if (!marquee.active) {
    if (Math.abs(dx) < MARQUEE_MIN && Math.abs(dy) < MARQUEE_MIN) return;
    marquee.active = true;
  }
  e.preventDefault();
  marquee.ex = e.clientX;
  marquee.ey = e.clientY;
  drawMarquee(marquee.sx, marquee.sy, e.clientX, e.clientY);
}

function endMarquee(e) {
  document.removeEventListener('pointermove', moveMarquee);
  document.removeEventListener('pointerup', endMarquee);
  document.removeEventListener('pointercancel', endMarquee);
  if (shadow) shadow.removeEventListener('selectstart', blockSelect, true);
  const info = marquee;
  marquee = null;
  hideMarquee();
  if (!info) return;
  if (!info.active) return; /* 未达阈值：交给 click 处理清空 */
  const x2 = e.clientX == null ? info.ex : e.clientX;
  const y2 = e.clientY == null ? info.ey : e.clientY;
  const rect = {
    left: Math.min(info.sx, x2),
    top: Math.min(info.sy, y2),
    right: Math.max(info.sx, x2),
    bottom: Math.max(info.sy, y2),
  };
  const hits = marqueeCandidates(rect, info.contain);
  selectElements(info.additive ? [...info.startSel, ...hits] : hits);
  /* 只吞掉本次框选产生的合成 click；下一次真实按下会重置该标记 */
  skipClick = true;
  return;
}

function blockSelect(e) {
  e.preventDefault();
}

function beginMarquee(e) {
  if (editing || moveDrag || marquee) return false;
  if (!sectionEl || !editablePage()) return false;
  marquee = {
    sx: e.clientX,
    sy: e.clientY,
    ex: e.clientX,
    ey: e.clientY,
    active: false,
    additive: e.shiftKey,
    contain: e.altKey,
    startSel: selectedEls.slice(),
  };
  document.addEventListener('pointermove', moveMarquee);
  document.addEventListener('pointerup', endMarquee);
  document.addEventListener('pointercancel', endMarquee);
  document.addEventListener('selectstart', blockSelect, true);
  if (shadow) shadow.addEventListener('selectstart', blockSelect, true);
  return true;
}

/* 点击画布之外的区域时取消当前选择；以下区域属于「作用于当前选中元素」的延伸操作，保留选择 */
const KEEP_SELECTION_ZONES = [
  '#canvasWrap', '#selToolbar', '#selBox', '.ctxbar', '#paneControl',
  '.side-tabs', '.sidebar-head', '.side-resizer',
  '.overlay', '#presenter', '#optionsPage', '#sourceMode',
  'input', 'textarea', 'select', '[contenteditable]',
].join(', ');

function onDocumentPointerDown(e) {
  /* 任何新的按下都作废上一次框选留下的合成 click 标记 */
  skipClick = false;
  if (!selectedEls.length && !editing) return;
  const target = e.target;
  if (!target || !target.closest) return;
  if (target.closest(KEEP_SELECTION_ZONES)) return;
  if (editing) commitEditing();
  selectElements([]);
}

/* 指针事件是否命中画布内的可选元素（穿透 Shadow DOM 判断） */
function pathHitsSelectable(e) {
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  return path.some((node) => (
    node && node.nodeType === 1 && node !== sectionEl
    && typeof node.closest === 'function'
    && node.matches && node.matches(SELECTABLE)
    && sectionEl && sectionEl.contains(node)
  ));
}

/* 指针事件是否落在幻灯片区域内（用于区分画布留白） */
function pathInsideSlide(e) {
  const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  return path.some((node) => node === host);
}

/* ---------------- 初始化 ---------------- */

export function initCanvas() {
  host = $('#slideFrame');
  if (!host) return;
  if (!shadow) shadow = host.attachShadow({ mode: 'open' });

  shadow.addEventListener('click', (e) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    if (skipClick) {
      skipClick = false;
      return;
    }
    if (editing && editing.el && editing.el.contains(e.target)) return;
    if (!sectionEl) return;
    const hit = hitTarget(e.target);
    if (!hit) {
      if (editing) commitEditing();
      selectElements([]);
      return;
    }
    if (e.shiftKey) {
      if (selectedEls.includes(hit)) {
        selectElements(selectedEls.filter((n) => n !== hit));
        return;
      }
      /* 命中已选中祖先的子元素时，用子元素替换该祖先，避免被层级去重吃掉 */
      const base = selectedEls.filter((n) => !n.contains(hit));
      selectElements([...base, hit], { anchor: hit });
      return;
    }
    selectElements([hit]);
  });

  shadow.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || editing || !sectionEl) return;
    if (hitTarget(e.target)) {
      /* 按住 Shift 是多选意图，阻止浏览器顺带扩展原生文字选区 */
      if (e.shiftKey) e.preventDefault();
      return;
    }
    beginMarquee(e);
  });

  /* 画布留白区域也可作为框选起点（允许从幻灯片外起拖） */
  const wrap = $('#canvasWrap');
  if (wrap) {
    wrap.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || editing || !sectionEl) return;
      if (marquee || moveDrag || sizeDrag) return;
      if (e.target.closest && e.target.closest('#selToolbar, #selBox, .canvas-empty, .canvas-foot')) return;
      if (pathHitsSelectable(e)) return;
      if (pathInsideSlide(e)) return;
      beginMarquee(e);
    });
    /* 点击幻灯片外的画布留白：取消当前选择 */
    wrap.addEventListener('click', (e) => {
      if (skipClick) {
        skipClick = false;
        return;
      }
      if (!selectedEls.length && !editing) return;
      if (pathInsideSlide(e)) return;
      if (e.target.closest && e.target.closest('#selToolbar, #selBox')) return;
      if (editing) commitEditing();
      selectElements([]);
    });
  }
  document.addEventListener('pointerdown', onDocumentPointerDown, true);

  /* 多选状态下禁止原生文字选区，避免整片文字被高亮 */
  const guardNativeSelection = () => {
    if (editing || marquee) return;
    if (selectedEls.length > 1) clearNativeSelection();
  };
  document.addEventListener('selectionchange', guardNativeSelection);
  if (typeof shadow.addEventListener === 'function') {
    shadow.addEventListener('selectionchange', guardNativeSelection);
  }

  shadow.addEventListener('dblclick', (e) => {
    const hit = e.target.closest(SELECTABLE);
    if (!hit || !sectionEl || !sectionEl.contains(hit)) return;
    if (hit.closest('.container-page, .empty-page')) return;
    e.preventDefault();
    beginEdit(hit);
  });

  shadow.addEventListener('input', () => {
    if (editing) scheduleSync();
  });

  shadow.addEventListener('focusout', (e) => {
    if (!editing) return;
    const next = e.relatedTarget;
    if (next && editing.el && editing.el.contains(next)) return;
    setTimeout(() => {
      if (!editing) return;
      const active = shadow.activeElement;
      if (active && editing.el.contains(active)) return;
      commitEditing();
    }, 0);
  });

  shadow.addEventListener('mouseover', (e) => {
    if (editing || moveDrag) return;
    const hit = e.target.closest(SELECTABLE);
    if (!hit || hit === sectionEl || hit.closest(SKIP)) return;
    hit.classList.add('is-hover');
  });
  shadow.addEventListener('mouseout', (e) => {
    const hit = e.target.closest(SELECTABLE);
    if (hit) hit.classList.remove('is-hover');
  });

  $('#selToolbar').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-act]');
    if (btn) actOnElement(btn.getAttribute('data-act'));
  });

  $('#fmtGroup').addEventListener('pointerdown', (e) => {
    if (!e.target.closest('[data-fmt="color"]')) return;
    savedColorRange = captureColorRange() || savedColorRange;
  });

  $('#fmtGroup').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-fmt]');
    if (!btn) return;
    const cmd = btn.getAttribute('data-fmt');
    if (cmd === 'color') {
      toggleColorPop();
      return;
    }
    applyFormat(cmd);
  });

  const colorPop = $('#fmtPop');
  if (colorPop) {
    colorPop.addEventListener('click', onColorPopClick);
    colorPop.addEventListener('pointerdown', (e) => {
      if (!e.target.closest('button')) return;
      savedColorRange = captureColorRange() || savedColorRange;
      e.preventDefault();
    });
    colorPop.addEventListener('change', (e) => {
      if (e.target.matches('[data-pal-picker]')) {
        applyTextColor(e.target.value);
        const hexInput = colorPop.querySelector('[data-pal-hex]');
        if (hexInput) hexInput.value = e.target.value;
      }
    });
  }

  document.addEventListener('pointerdown', (e) => {
    const pop = $('#fmtPop');
    if (!pop || pop.classList.contains('hidden')) return;
    if (e.target.closest('#fmtPop') || e.target.closest('#fmtColorBtn')) return;
    closeColorPop();
  }, true);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeColorPop();
  });

  $('#zoomIn').addEventListener('click', () => { state.zoom = Math.min(3, state.zoom * 1.12); applyZoom(); });
  $('#zoomOut').addEventListener('click', () => { state.zoom = Math.max(0.35, state.zoom / 1.12); applyZoom(); });
  $('#fitBtn').addEventListener('click', () => { state.zoom = 1; applyZoom(); });
  $('#gridBtn').addEventListener('click', (e) => {
    state.showGrid = !state.showGrid;
    e.currentTarget.classList.toggle('on', state.showGrid);
    $('.canvas-col').classList.toggle('no-grid', !state.showGrid);
  });
  $('#guideBtn').addEventListener('click', (e) => {
    state.showGuides = !state.showGuides;
    e.currentTarget.classList.toggle('on', state.showGuides);
  });

  window.addEventListener('resize', debounce(applyZoom, 120));
  initElDrag();
  initSizeHandles();
}
