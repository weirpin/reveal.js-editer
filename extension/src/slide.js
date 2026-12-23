/* 幻灯片渲染：Shadow DOM 隔离文件样式与编辑器 UI */

import { esc } from './util.js';
import { state } from './store.js';
import { attrsMap } from './serialize.js';

const cache = { base: '', white: '', black: '' };

export async function loadSlideAssets() {
  const assetUrl = (path) => (
    typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function'
      ? chrome.runtime.getURL(path)
      : path
  );
  const read = async (path) => {
    const res = await fetch(assetUrl(path));
    return res.text();
  };
  cache.base = await read('slide/base.css');
  cache.white = await read('slide/theme-white.css');
  cache.black = await read('slide/theme-black.css');
}

export function slideSize() {
  const opt = (state.config && state.config.options) || {};
  return {
    width: Math.max(320, Number(opt.width) || 960),
    height: Math.max(240, Number(opt.height) || 540),
  };
}

export function themeCss() {
  return state.config.theme === 'black' ? cache.black : cache.white;
}

const EDITOR_CSS = `
.container-page {
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 16px;
  padding: 8px 4px;
}
.cp-tag {
  display: inline-block;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: .1em;
  text-transform: uppercase;
  color: #1f6feb;
  background: #e8f0ff;
  border-radius: 4px;
  padding: 2px 7px;
  width: fit-content;
  margin-bottom: 8px;
}
.cp-title { font-size: 30px; font-weight: 700; letter-spacing: -.5px; color: #141922; margin: 0; }
.cp-sub { font-size: 12px; color: #8b94a5; margin: 6px 0 0; }
.cp-list { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.cp-item {
  display: flex; align-items: center; gap: 10px;
  border: 1px solid #e2e6ee; border-radius: 8px; background: #fbfcfe;
  padding: 9px 12px;
}
.cp-item .cp-idx {
  font-family: "Cascadia Code", Consolas, monospace; font-size: 10px; color: #1f6feb;
  background: #eef4ff; border-radius: 4px; padding: 2px 5px;
}
.cp-item .cp-name { font-size: 12.5px; color: #141922; font-weight: 600; }
.cp-item .cp-meta { margin-left: auto; font-size: 10px; color: #8b94a5; }
.empty-page {
  height: 100%; display: flex; align-items: center; justify-content: center;
  border: 1.5px dashed #cfd8e6; border-radius: 12px;
  background:
    radial-gradient(120% 120% at 50% 0%, rgba(31,111,235,.05), rgba(250,251,253,0) 60%),
    #fafbfd;
  color: #9aa6b8; font-size: 12px; text-align: center; padding: 24px;
  pointer-events: none;
}
.ep-inner { display: flex; flex-direction: column; align-items: center; gap: 10px; }
.ep-icon { color: #b7c2d4; margin-bottom: 2px; }
.ep-title { font-size: 22px; font-weight: 700; color: #7a869c; letter-spacing: .04em; }
.ep-hint { font-size: 13px; color: #5b6678; display: flex; align-items: center; gap: 6px; }
.ep-hint kbd {
  font-family: "Cascadia Code", Consolas, monospace; font-size: 11px; color: #33415c;
  background: #fff; border: 1px solid #d3dbe8; border-bottom-width: 2px; border-radius: 6px;
  padding: 1px 7px; line-height: 1.5;
}
.ep-sub { font-size: 11px; color: #a6b1c2; line-height: 1.7; }
.is-selected { outline: 2px solid #1f6feb !important; outline-offset: 2px; }
.is-hover { outline: 1px dashed rgba(31,111,235,.6) !important; outline-offset: 2px; }
/* 编辑画布禁止原生文字拖选，仅双击进入文字编辑后可选中文字 */
.reveal.editing .slide-stage { user-select: none; -webkit-user-select: none; }
.reveal.editing .slide-stage [contenteditable="true"],
.reveal.editing .slide-stage [contenteditable="true"] * { user-select: text; -webkit-user-select: text; }
[contenteditable="true"] {
  outline: 2px solid #1f6feb !important;
  outline-offset: 2px;
  background: rgba(31,111,235,.03);
  cursor: text;
}
.reveal .slides section ::selection { background: rgba(31,111,235,.22); }
.slide-bg { position: absolute; inset: 0; z-index: 0; pointer-events: none; overflow: hidden; }
.slide-bg video, .slide-bg iframe {
  position: absolute; inset: 0; width: 100%; height: 100%;
  border: 0; object-fit: cover;
}
.slide-bg.interactive { pointer-events: auto; }
.slide-stage, .pres-slide { position: absolute; inset: 0; }
/* 已设置页面背景时，强制 section / slides 透明，避免文件自带样式盖住背景层 */
.slide-stage.has-bg > .slides,
.pres-slide.has-bg > .slides,
.slide-stage.has-bg > .slides > section,
.pres-slide.has-bg > .slides > section {
  background-color: transparent !important;
  background-image: none !important;
}
.pres-layers { position: absolute; inset: 0; }
.pres-layers { position: absolute; inset: 0; }
pre.ln-ready { padding-left: 2.6em; }
.reveal .slides { z-index: 1; }
.slide-badges {
  position: absolute; right: 10px; top: 10px; z-index: 3;
  display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px;
  pointer-events: none;
}
.slide-badges.hide { display: none; }
.slide-badges span {
  font-size: 9px; line-height: 1.6; color: #fff;
  background: rgba(17, 24, 39, .72); border-radius: 999px; padding: 1px 7px;
}
pre.ln-ready { position: relative; }
pre.ln-ready > code { display: block; }
pre.ln-ready .ln-gutter {
  position: absolute; left: 0; top: 0; padding: 0 6px;
  text-align: right; color: rgba(128, 140, 160, .8);
  border-right: 1px solid rgba(128, 140, 160, .25);
  font: inherit; line-height: inherit; white-space: pre; pointer-events: none;
  user-select: none;
}
pre.ln-ready .ln-hl { position: absolute; left: 0; right: 0; pointer-events: none; }
pre.ln-ready .ln-hl > i {
  position: absolute; left: 0; right: 0; display: block;
  background: rgba(255, 196, 0, .18);
}
`;

function containerHtml(page) {
  const kids = page.children || [];
  const rows = kids.map((child, i) => `
    <div class="cp-item">
      <span class="cp-idx">${String(i + 1).padStart(2, '0')}</span>
      <span class="cp-name">${esc(child.title)}</span>
      <span class="cp-meta">${child.type === 'container' ? `${(child.children || []).length} 个子页` : 'HTML'}</span>
    </div>`).join('');
  return `<div class="container-page">
    <div>
      <span class="cp-tag">分组</span>
      <h2 class="cp-title">${esc(page.title)}</h2>
      <p class="cp-sub">这一页不直接展示内容，演示时按顺序进入 ${kids.length} 个垂直子页</p>
    </div>
    <div class="cp-list">${rows || '<div class="cp-item"><span class="cp-name">还没有子页，拖动其他页面到此处</span></div>'}</div>
  </div>`;
}

export function pageInnerHtml(page) {
  if (!page) return '';
  if (page.type === 'container') return containerHtml(page);
  return page.content || `<div class="empty-page">
    <div class="ep-inner">
      <svg class="ep-icon" width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="5" y="4" width="14" height="17" rx="2"/>
        <path d="M9 4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1H9V4z"/>
        <path d="M9 11h6M9 15h4"/>
      </svg>
      <div class="ep-title">空白页面</div>
      <div class="ep-hint">按 <kbd>Ctrl</kbd><span>+</span><kbd>V</kbd> 粘贴文本 / Markdown 内容</div>
      <div class="ep-sub">支持标题 · 加粗斜体 · 列表 · 引用 · 链接图片 · 代码块 · 表格<br>粘贴后内容将在页面中居中排布</div>
    </div>
  </div>`;
}

const RESERVED_PAGE_ATTRS = new Set(['id', 'class', 'data-title']);

export function applyPageAttrs(el, page) {
  if (!el) return;
  Array.from(el.attributes).forEach((a) => {
    if (a.name.startsWith('data-') && a.name !== 'data-title') el.removeAttribute(a.name);
  });
  (page && page.attrs ? page.attrs : []).forEach((a) => {
    if (!a || !a.name || RESERVED_PAGE_ATTRS.has(a.name)) return;
    el.setAttribute(a.name, a.value == null ? '' : a.value);
  });
}

const VIDEO_RE = /\.(mp4|webm|ogv|ogg|mov|m4v)(\?|#|$)/i;
const IMAGE_RE = /\.(png|jpe?g|gif|svg|webp|avif|bmp)(\?|#|$)/i;

function backgroundOf(page) {
  const attrs = attrsMap(page);
  const bg = {
    color: '', image: '', size: '', position: '', repeat: '', opacity: null,
    video: '', iframe: '', loop: false, muted: false, interactive: false,
  };
  const shorthand = String(attrs['data-background'] || '').trim();
  if (shorthand) {
    if (/gradient\(/i.test(shorthand)) bg.image = shorthand;
    else if (/^(#|rgb|hsl)/i.test(shorthand)) bg.color = shorthand;
    else if (VIDEO_RE.test(shorthand)) bg.video = shorthand;
    else if (IMAGE_RE.test(shorthand) || /^(https?:|data:|file:|\.{0,2}\/)/i.test(shorthand)) {
      bg.image = `url("${shorthand}")`;
    } else bg.color = shorthand;
  }
  if (attrs['data-background-color']) bg.color = attrs['data-background-color'];
  if (attrs['data-background-gradient']) bg.image = attrs['data-background-gradient'];
  if (attrs['data-background-image']) {
    const raw = String(attrs['data-background-image']).trim();
    bg.image = /^url\(/i.test(raw)
      ? raw
      : raw.split(',').map((u) => `url("${u.trim()}")`).join(', ');
  }
  bg.size = attrs['data-background-size'] || '';
  bg.position = attrs['data-background-position'] || '';
  bg.repeat = attrs['data-background-repeat'] || '';
  bg.video = attrs['data-background-video'] || bg.video;
  bg.iframe = attrs['data-background-iframe'] || '';
  bg.loop = attrs['data-background-video-loop'] != null;
  bg.muted = attrs['data-background-video-muted'] != null;
  bg.interactive = attrs['data-background-interactive'] != null;
  const op = Number(attrs['data-background-opacity']);
  if (Number.isFinite(op) && String(attrs['data-background-opacity']).trim() !== '') {
    bg.opacity = Math.min(1, Math.max(0, op));
  }
  return bg;
}

export function renderSlideBackground(root, page, { interactive = false, allowAudio = false } = {}) {
  if (!root) return;
  const layer = root.querySelector('.slide-bg');
  if (!layer) return;
  const bg = backgroundOf(page);
  layer.replaceChildren();
  layer.style.background = 'transparent';
  layer.style.backgroundImage = 'none';
  layer.style.opacity = '1';
  layer.classList.toggle('interactive', !!interactive && bg.interactive);
  root.classList.toggle('has-bg', !!(bg.color || bg.image || bg.video || bg.iframe));

  if (bg.video) {
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.loop = bg.loop;
    video.muted = bg.muted || !allowAudio;
    const sources = bg.video.split(',').map((s) => s.trim()).filter(Boolean);
    sources.forEach((src) => {
      const source = document.createElement('source');
      source.src = src;
      video.appendChild(source);
    });
    if (bg.opacity != null) video.style.opacity = String(bg.opacity);
    layer.appendChild(video);
    const play = () => {
      const p = video.play();
      if (p && p.catch) {
        p.catch(() => {
          video.muted = true;
          const retry = video.play();
          if (retry && retry.catch) retry.catch(() => {});
        });
      }
    };
    play();
    return;
  }
  if (bg.iframe) {
    const frame = document.createElement('iframe');
    frame.src = bg.iframe;
    frame.loading = 'lazy';
    frame.setAttribute('allowfullscreen', '');
    if (bg.opacity != null) frame.style.opacity = String(bg.opacity);
    layer.appendChild(frame);
    return;
  }

  layer.style.backgroundColor = bg.color || 'transparent';
  layer.style.backgroundImage = bg.image || 'none';
  layer.style.backgroundSize = bg.image ? (bg.size || '') : '';
  layer.style.backgroundPosition = bg.image ? (bg.position || '') : '';
  layer.style.backgroundRepeat = bg.image ? (bg.repeat || '') : '';
  layer.style.opacity = bg.image && bg.opacity != null ? String(bg.opacity) : '1';
}

function badgeList(page) {
  const attrs = attrsMap(page);
  const out = [];
  if (attrs['data-background-video']) out.push('已设置背景视频');
  if (attrs['data-background-iframe']) out.push('已设置背景 iframe');
  if (attrs['data-visibility']) out.push(`visibility: ${attrs['data-visibility']}`);
  return out;
}

export function renderSlideBadges(root, page, { enabled = true } = {}) {
  if (!root) return;
  const box = root.querySelector('.slide-badges');
  if (!box) return;
  const list = enabled ? badgeList(page) : [];
  box.innerHTML = list.map((t) => `<span>${esc(t)}</span>`).join('');
  box.classList.toggle('hide', !list.length);
}

export function refreshSlidePreview(host, page) {
  if (!host || !host.shadowRoot) return;
  const root = host.shadowRoot;
  const stage = root.querySelector('.slide-stage') || root;
  const sectionEl = stage.querySelector('section');
  if (sectionEl) applyPageAttrs(sectionEl, page);
  renderSlideBackground(stage, page, { interactive: false });
  applyStateClass(root.querySelector('.reveal'), page);
  renderSlideBadges(root, page, { enabled: true });
  prepareCodeBlocks(stage, { trim: false });
}

export function ensureSlideRoot(host, { editing = false } = {}) {
  const root = host.shadowRoot || host.attachShadow({ mode: 'open' });
  const { width, height } = slideSize();
  host.style.setProperty('--w', `${width}px`);
  host.style.setProperty('--h', `${height}px`);
  const theme = state.config.theme === 'black' ? cache.black : cache.white;
  const deck = (state.deckStyles || []).join('\n');
  root.innerHTML = `
    <style>${cache.base}</style>
    <style>${theme}</style>
    <style data-deck>${deck}</style>
    <style>${EDITOR_CSS}</style>
    <div class="reveal ${editing ? 'editing' : ''}">
      <div class="pres-layers"><div class="slide-stage"></div></div>
      <div class="slide-badges hide"></div>
    </div>`;
  return root;
}

export function renderSlideInto(stage, page, { editing = false, present = false } = {}) {
  if (!stage) return null;
  stage.innerHTML = `<div class="slide-bg"></div>
    <div class="slides"><section id="${esc(page ? page.id : 'empty')}" class="${esc(page ? page.classes : '')} present">${pageInnerHtml(page)}</section></div>`;
  const sectionEl = stage.querySelector('section');
  applyPageAttrs(sectionEl, page);
  renderSlideBackground(stage, page, { interactive: present, allowAudio: present });
  applyStateClass(stage.closest('.reveal'), page);
  prepareCodeBlocks(stage, { trim: !editing });
  return sectionEl;
}

export function applyStateClass(root, page) {
  if (!root) return;
  if (root.__states) root.__states.forEach((c) => root.classList.remove(c));
  const raw = attrsMap(page)['data-state'];
  const states = raw ? String(raw).split(/\s+/).filter(Boolean) : [];
  states.forEach((c) => root.classList.add(c));
  root.__states = states;
}

export function mountSlide(host, page, { editing = false } = {}) {
  const root = ensureSlideRoot(host, { editing });
  const stage = root.querySelector('.slide-stage');
  const sectionEl = renderSlideInto(stage, page, { editing });
  renderSlideBadges(root, page, { enabled: editing });
  return sectionEl;
}

/* r-fit-text：二分字号，让单行标题撑满父容器 */
export function applyFitText(root) {
  if (!root) return;
  root.querySelectorAll('.r-fit-text').forEach((el) => {
    const parent = el.parentElement;
    if (!parent) return;
    const cs = getComputedStyle(parent);
    const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
    const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const maxW = Math.max(40, parent.clientWidth - padX);
    const maxH = Math.max(20, parent.clientHeight - padY);
    el.style.whiteSpace = 'nowrap';
    el.style.display = 'inline-block';
    const fits = () => el.scrollWidth <= maxW + 1 && el.scrollHeight <= maxH + 1;
    let lo = 6;
    let hi = Math.max(24, Math.min(maxH, 240));
    el.style.fontSize = `${hi}px`;
    if (!fits()) {
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) / 2;
        el.style.fontSize = `${mid}px`;
        if (fits()) lo = mid;
        else hi = mid;
      }
      el.style.fontSize = `${Math.max(6, Math.floor(lo))}px`;
    }
  });
}

/* ---------------- 代码块：trim / 行号 / 高亮行 ---------------- */

function parseRanges(text) {
  const out = [];
  String(text || '').split(',').forEach((seg) => {
    const part = seg.trim();
    if (!part) return;
    const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) out.push(i);
    } else if (/^\d+$/.test(part)) {
      out.push(Number(part));
    }
  });
  return out;
}

function drawCodeHighlight(info, ranges) {
  const box = info.hlBox;
  if (!box) return;
  box.replaceChildren();
  if (!ranges || !ranges.length) return;
  ranges.forEach((n) => {
    const bar = document.createElement('i');
    bar.style.top = `${info.padTop + (n - 1) * info.lineHeight}px`;
    bar.style.height = `${info.lineHeight}px`;
    box.appendChild(bar);
  });
}

function clearCodeMarks(pre) {
  pre.querySelectorAll('.ln-gutter, .ln-hl').forEach((n) => n.remove());
  pre.classList.remove('ln-ready');
  const code = pre.querySelector('code');
  if (code && code.__ln) {
    code.__ln = null;
  }
}

export function prepareCodeBlocks(scope, { trim = true } = {}) {
  if (!scope) return;
  scope.querySelectorAll('pre').forEach((pre) => {
    clearCodeMarks(pre);
    const code = pre.querySelector('code');
    if (!code) return;
    const lnValue = code.getAttribute('data-line-numbers') ?? pre.getAttribute('data-line-numbers');
    const doTrim = trim && (code.hasAttribute('data-trim') || pre.hasAttribute('data-trim'));
    if (doTrim && code.children.length === 0) {
      const lines = code.textContent.replace(/\t/g, '  ').split('\n');
      while (lines.length && !lines[0].trim()) lines.shift();
      while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
      const indents = lines.filter((l) => l.trim()).map((l) => (l.match(/^ */) || [''])[0].length);
      const min = indents.length ? Math.min(...indents) : 0;
      code.textContent = lines.map((l) => l.slice(min)).join('\n');
    }
    if (lnValue === null) return;

    const raw = String(lnValue).trim();
    const stepped = raw.startsWith('|');
    const segments = stepped ? raw.split('|').map((s) => s.trim()).filter(Boolean) : [];
    const steps = stepped ? segments.map(parseRanges).filter((r) => r.length) : [];
    const staticRanges = !stepped && raw && raw !== 'true' ? parseRanges(raw) : [];

    const totalLines = code.textContent.replace(/\n$/, '').split('\n').length;
    const gutter = document.createElement('span');
    gutter.className = 'ln-gutter';
    gutter.textContent = Array.from({ length: totalLines }, (_, i) => i + 1).join('\n');
    pre.classList.add('ln-ready');
    pre.appendChild(gutter);

    const hlBox = document.createElement('span');
    hlBox.className = 'ln-hl';
    pre.appendChild(hlBox);

    const cs = getComputedStyle(pre);
    const fs = parseFloat(cs.fontSize) || 16;
    let lh = parseFloat(cs.lineHeight);
    if (!Number.isFinite(lh)) lh = fs * 1.45;
    code.__ln = {
      pre,
      code,
      hlBox,
      lineHeight: lh,
      padTop: parseFloat(cs.paddingTop) || 0,
      staticRanges,
      steps,
    };
    drawCodeHighlight(code.__ln, steps.length ? null : staticRanges);
  });
}

export function applyCodeStep(scope, step) {
  if (!scope) return;
  scope.querySelectorAll('pre > code').forEach((code) => {
    const info = code.__ln;
    if (!info) return;
    if (!info.steps.length) {
      drawCodeHighlight(info, info.staticRanges);
      return;
    }
    if (step < 0) {
      drawCodeHighlight(info, null);
      return;
    }
    const idx = Math.min(step, info.steps.length - 1);
    drawCodeHighlight(info, info.steps[idx]);
  });
}

export function codeStepTotal(scope) {
  if (!scope) return 0;
  let max = 0;
  scope.querySelectorAll('pre > code').forEach((code) => {
    const n = code.__ln ? code.__ln.steps.length : 0;
    if (n > max) max = n;
  });
  return max;
}

/* ---------------- Fragment ---------------- */

export function fragmentElements(sectionEl) {
  if (!sectionEl) return [];
  return Array.from(sectionEl.querySelectorAll('.fragment'))
    .map((el, i) => {
      const raw = parseInt(el.getAttribute('data-fragment-index'), 10);
      return { el, i, idx: Number.isFinite(raw) ? raw : null };
    })
    .sort((a, b) => {
      if (a.idx !== null && b.idx !== null) return a.idx - b.idx || a.i - b.i;
      if (a.idx !== null) return -1;
      if (b.idx !== null) return 1;
      return a.i - b.i;
    })
    .map((x) => x.el);
}

export function fragmentTotal(sectionEl) {
  return fragmentElements(sectionEl).length + codeStepTotal(sectionEl);
}

export function setFragmentsVisible(sectionEl, count) {
  if (!sectionEl) return 0;
  const frags = fragmentElements(sectionEl);
  frags.forEach((el, i) => {
    el.classList.toggle('visible', i < count);
    el.classList.toggle('current-fragment', i === count - 1);
  });
  const step = count - frags.length - 1;
  applyCodeStep(sectionEl, step >= 0 ? step : -1);
  return frags.length + codeStepTotal(sectionEl);
}
