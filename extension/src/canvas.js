/* 画布：渲染、选中、文本编辑、元素排序、缩放 */

import { $, $$, debounce, toast } from './util.js';
import {
  state, currentPage, findPage, setPageClasses, rebuildIndex,
  pushUndo, emit,
} from './store.js';
import { mountSlide, slideSize, applyFitText, refreshSlidePreview } from './slide.js';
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
let selectedEl = null;
let editing = null;
let moveDrag = null;
let suppressClick = false;
let mountedId = null;
let savedColorRange = null;

export function selectedElement() {
  return selectedEl;
}

export function currentSection() {
  return sectionEl;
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
  const empty = clone.querySelector('.empty-page');
  if (empty) {
    if (clone.children.length === 1 && (clone.textContent || '').trim() === '空白页 · 双击可输入') return '';
    empty.remove();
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

function selectEl(el, { keepEditing = false } = {}) {
  if (!keepEditing && editing) commitEditing();
  $$('.is-selected', shadow).forEach((n) => n.classList.remove('is-selected'));
  selectedEl = el || null;
  state.selection = el || null;
  if (!el) {
    $('#selToolbar').classList.remove('show');
    return;
  }
  el.classList.add('is-selected');
  positionToolbar(el);
  const tag = el.tagName.toLowerCase();
  const id = el.id ? `#${el.id}` : '';
  const cls = el.classList.length ? `.${Array.from(el.classList).filter((c) => c !== 'is-selected').slice(0, 2).join('.')}` : '';
  $('#selTag').textContent = `${tag}${id}${cls}`;
  emit('selection');
}

function positionToolbar(el) {
  const bar = $('#selToolbar');
  const wrapRect = $('#canvasWrap').getBoundingClientRect();
  const rect = el.getBoundingClientRect();
  const left = Math.min(Math.max(rect.left - wrapRect.left + rect.width / 2, 120), wrapRect.width - 120);
  let top = rect.top - wrapRect.top - 8;
  if (top < 44) top = rect.bottom - wrapRect.top + 40;
  bar.style.left = `${left}px`;
  bar.style.top = `${top}px`;
  bar.classList.add('show');
}

export function renderCanvas() {
  host = $('#slideFrame');
  if (!host) return;
  if (!shadow) shadow = host.attachShadow({ mode: 'open' });
  const page = currentPage();
  selectedEl = null;
  state.selection = null;
  editing = null;
  $('#selToolbar').classList.remove('show');

  if (!page) {
    shadow.innerHTML = '<style>.empty{height:100%;display:grid;place-items:center;color:#9aa6b8;font:12px system-ui}</style><div class="empty">打开文件后开始编辑</div>';
    mountedId = null;
    $('#canvasEmpty').classList.remove('hide');
    return;
  }

  mountedId = page.id;
  sectionEl = mountSlide(host, page, { editing: true });
  applyFitText(sectionEl);

  const { width, height } = slideSize();
  $('#canvasSize').textContent = `${width} × ${height}`;
  $('#zoomLabel').textContent = `${Math.round(zoomScale() * 100)}%`;
  $('#canvasEmpty').classList.add('hide');
  applyZoom();
}

export function applyZoom() {
  const wrap = $('#canvasWrap');
  if (!wrap || !wrap.clientWidth) return;
  const { width, height } = slideSize();
  const fit = Math.min((wrap.clientWidth - 76) / width, (wrap.clientHeight - 76) / height);
  const scale = Math.max(0.08, fit * state.zoom);
  $('#canvasStage').style.setProperty('--s', scale.toFixed(4));
  $('#zoomLabel').textContent = `${Math.round(scale * 100)}%`;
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

function applyFormat(cmd) {
  const page = editablePage();
  if (!page) return;
  const el = selectedEl;
  if (!el && cmd !== 'clear') {
    toast('先在画布中选择一个元素', 'err');
    return;
  }
  pushUndo();
  if (cmd === 'font-inc' || cmd === 'font-dec') {
    const { w } = offsetSize(el);
    const next = Math.max(6, Math.round(w + (cmd === 'font-inc' ? 2 : -2)));
    setInline(el, 'font-size', `${next}px`);
  } else if (cmd === 'align-left') setInline(el, 'text-align', 'left');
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
      selectedEl = span;
      span.classList.add('is-selected');
    } else if (el.children.length === 0) {
      const code = document.createElement('code');
      code.innerHTML = el.innerHTML;
      el.innerHTML = '';
      el.appendChild(code);
    } else {
      toggleStyle(el, 'font-family', 'var(--mono), monospace');
    }
  } else if (cmd === 'link') {
    const url = prompt('输入链接地址', el.tagName === 'A' ? el.getAttribute('href') || 'https://' : 'https://');
    if (url) {
      if (el.tagName === 'A') el.setAttribute('href', url);
      else {
        const a = document.createElement('a');
        a.href = url;
        a.innerHTML = el.innerHTML;
        el.innerHTML = '';
        el.appendChild(a);
        selectedEl = a;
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
  } else if (cmd === 'clear') {
    const target = el || sectionEl;
    if (target) target.removeAttribute('style');
    updateColorBar('');
  }
  syncCurrent();
  if (selectedEl) {
    try { selectEl(selectedEl); } catch (err) { /* ignore */ }
  }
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

function applyTextColor(hex) {
  const page = editablePage();
  if (!page) return;
  const target = selectedEl;
  const range = captureColorRange() || (savedColorRange && savedColorRange.startContainer.isConnected ? savedColorRange : null);
  if (!target && !range) {
    toast('先选中文字或元素，再设置字体颜色', 'err');
    return;
  }
  pushUndo();
  if (range) {
    if (!colorRange(range, hex)) {
      if (target) target.style.setProperty('color', hex);
    }
  } else if (target) {
    target.style.setProperty('color', hex);
  }
  pushRecent(hex);
  updateColorBar(hex);
  syncCurrent();
}

function clearTextColor() {
  const page = editablePage();
  if (!page) return;
  const target = selectedEl;
  const range = captureColorRange() || (savedColorRange && savedColorRange.startContainer.isConnected ? savedColorRange : null);
  if (!target && !range) {
    toast('先选中文字或元素，再恢复默认颜色', 'err');
    return;
  }
  pushUndo();
  if (range) {
    const root = target || sectionEl;
    $$('span[style*="color"]', root).forEach((span) => {
      try {
        if (!range.intersectsNode(span)) return;
      } catch (err) {
        return;
      }
      span.style.removeProperty('color');
      if (!span.getAttribute('style')) span.removeAttribute('style');
    });
  } else if (target) {
    target.style.removeProperty('color');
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
  if (!selectedEl || !sectionEl || !sectionEl.contains(selectedEl)) {
    toast('先在画布中选中一个元素，再应用分步动画', 'err');
    return false;
  }
  if (!FRAGMENT_ANIMS.includes(name)) return false;
  const target = selectedEl;
  pushUndo();
  const had = target.classList.contains(name);
  FRAGMENT_ANIMS.forEach((cls) => target.classList.remove(cls));
  target.classList.add('fragment');
  if (!had) target.classList.add(name);
  syncCurrent();
  if (!had) previewFragmentClass(target, name);
  if (selectedEl === target) positionToolbar(target);
  return true;
}

export function applyRevealClass(cls) {
  if (!editablePage()) return false;
  if (!selectedEl || !sectionEl || !sectionEl.contains(selectedEl)) {
    toast('先在画布中选中一个元素，再应用标记', 'err');
    return false;
  }
  const target = selectedEl;
  pushUndo();
  target.classList.toggle(cls);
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
  syncCurrent();
  if (selectedEl) positionToolbar(selectedEl);
  return true;
}

function actOnElement(act) {
  if (!editablePage()) return;
  const el = selectedEl;
  if (!el || !sectionEl || !sectionEl.contains(el)) return;
  if (act === 'del') {
    pushUndo();
    el.remove();
    selectEl(null);
    syncCurrent();
    return;
  }
  pushUndo();
  if (act === 'up') {
    const prev = el.previousElementSibling;
    if (prev) el.parentElement.insertBefore(el, prev);
  } else if (act === 'down') {
    const next = el.nextElementSibling;
    if (next) el.parentElement.insertBefore(next, el);
  } else if (act === 'dup') {
    const copy = el.cloneNode(true);
    copy.classList.remove('is-selected');
    copy.removeAttribute('contenteditable');
    el.parentElement.insertBefore(copy, el.nextSibling);
    syncCurrent();
    selectEl(copy);
    return;
  } else if (act === 'frag') {
    el.classList.toggle('fragment');
  }
  syncCurrent();
  selectEl(el);
}

/* ---------------- 元素自由拖动定位（仅手柄触发） ---------------- */

const SNAP_PX = 6;
const GRID_STEP = 8;

function dragScale() {
  const stage = $('#canvasStage');
  const raw = stage ? parseFloat(getComputedStyle(stage).getPropertyValue('--s')) : 1;
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
}

function startMoveDrag(el, e) {
  if (!el || !sectionEl || !sectionEl.contains(el)) return false;
  if (!editablePage()) return false;
  const rect = el.getBoundingClientRect();
  const parent = el.parentElement;
  const parentRect = parent ? parent.getBoundingClientRect() : null;
  const siblings = parent
    ? Array.from(parent.children)
      .filter((n) => n !== el && n.nodeType === 1)
      .slice(0, 80)
      .map((n) => n.getBoundingClientRect())
    : [];
  moveDrag = {
    el,
    sx: e.clientX,
    sy: e.clientY,
    baseLeft: parseFloat(el.style.left) || 0,
    baseTop: parseFloat(el.style.top) || 0,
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
  const { el, scale, origin, parentRect, siblings, sectionRect } = moveDrag;
  if (!el.isConnected || mountedId !== state.currentId) {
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
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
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

  el.style.left = `${Math.round(moveDrag.baseLeft + dx)}px`;
  el.style.top = `${Math.round(moveDrag.baseTop + dy)}px`;
  positionToolbar(el);
}

function endMoveDrag() {
  if (!moveDrag) return;
  const { el, active } = moveDrag;
  moveDrag = null;
  hideGuides();
  if (active) {
    syncCurrent();
    positionToolbar(el);
  }
  setTimeout(() => { suppressClick = false; }, 0);
}

function initElDrag() {
  const handle = $('#dragElBtn');
  if (!handle) return;

  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !selectedEl || !editablePage()) return;
    if (!startMoveDrag(selectedEl, e)) return;
    try { handle.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    e.preventDefault();
  });
  handle.addEventListener('pointermove', moveElement);
  handle.addEventListener('pointerup', endMoveDrag);
  handle.addEventListener('pointercancel', endMoveDrag);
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
    if (editing && editing.el && editing.el.contains(e.target)) return;
    if (!sectionEl) return;
    const hit = e.target.closest(SELECTABLE);
    if (!hit || hit === sectionEl || !sectionEl.contains(hit) || hit.closest(SKIP)) {
      if (editing) commitEditing();
      selectEl(null);
      return;
    }
    selectEl(hit);
  });

  shadow.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || editing || !sectionEl) return;
    const hit = e.target.closest(SELECTABLE);
    if (!hit || hit === sectionEl || !sectionEl.contains(hit) || hit.closest(SKIP)) return;
    if (hit !== selectedEl) selectEl(hit);
  });

  shadow.addEventListener('dblclick', (e) => {
    const hit = e.target.closest(SELECTABLE);
    if (!hit || !sectionEl || !sectionEl.contains(hit)) return;
    if (hit.closest('.container-page')) return;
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
}
