/* 演示模式：自建运行时（转场、背景、Auto-Animate、自动翻页、计时、备注、链接预览） */

import { $, esc, toast } from './util.js';
import { state, findPage } from './store.js';
import {
  ensureSlideRoot, slideSize, renderSlideInto, setFragmentsVisible,
  fragmentTotal, applyFitText, loadSlideAssets,
} from './slide.js';
import { attrsMap } from './serialize.js';

const DURATIONS = { default: 800, fast: 400, slow: 1200 };
const EASE = 'cubic-bezier(.26,.86,.44,.985)';

const PRES_CSS = `
.pres-layers { perspective: 1400px; }
.pres-slide { position: absolute; inset: 0; overflow: hidden; will-change: transform, opacity; }
.pres-slide .slides { position: absolute; inset: 0; }
.pres-slide .slide-bg { z-index: 0; }

/* reveal.js 原生方向键：几何与动效取自官方 reveal.scss */
@keyframes bounce-right {
  0%, 10%, 25%, 40%, 50% { transform: translateX(0); }
  20% { transform: translateX(10px); }
  30% { transform: translateX(-5px); }
}
@keyframes bounce-left {
  0%, 10%, 25%, 40%, 50% { transform: translateX(0); }
  20% { transform: translateX(-10px); }
  30% { transform: translateX(5px); }
}
@keyframes bounce-down {
  0%, 10%, 25%, 40%, 50% { transform: translateY(0); }
  20% { transform: translateY(10px); }
  30% { transform: translateY(-5px); }
}
.reveal .controls {
  position: absolute;
  top: auto; left: auto;
  bottom: 12px; right: 12px;
  z-index: 11;
  color: inherit;
  pointer-events: none;
  /* 跟随 reveal 官方 10px 基准再收小一档，配合画布缩放更克制 */
  font-size: 9px;
}
.reveal .controls button {
  position: absolute; margin: 0; padding: 0;
  border: 0; outline: 0; background-color: transparent;
  color: currentColor; cursor: pointer; font-size: inherit;
  z-index: 2; pointer-events: auto;
  transform: scale(.9999);
  transition: color .2s ease, opacity .2s ease, transform .2s ease;
  visibility: hidden; opacity: 0;
  -webkit-appearance: none;
  -webkit-tap-highlight-color: rgba(0, 0, 0, 0);
}
.reveal .controls .controls-arrow:before,
.reveal .controls .controls-arrow:after {
  content: ''; position: absolute; top: 0; left: 0;
  width: 2.6em; height: .5em; border-radius: .25em;
  background-color: currentColor;
  transition: all .15s ease, background-color .8s ease;
  transform-origin: .2em 50%;
  will-change: transform;
}
.reveal .controls .controls-arrow {
  position: relative; width: 3.6em; height: 3.6em;
}
.reveal .controls .controls-arrow:before {
  transform: translateX(.5em) translateY(1.55em) rotate(45deg);
}
.reveal .controls .controls-arrow:after {
  transform: translateX(.5em) translateY(1.55em) rotate(-45deg);
}
.reveal .controls .controls-arrow:hover:before {
  transform: translateX(.5em) translateY(1.55em) rotate(40deg);
}
.reveal .controls .controls-arrow:hover:after {
  transform: translateX(.5em) translateY(1.55em) rotate(-40deg);
}
.reveal .controls .controls-arrow:active:before {
  transform: translateX(.5em) translateY(1.55em) rotate(36deg);
}
.reveal .controls .controls-arrow:active:after {
  transform: translateX(.5em) translateY(1.55em) rotate(-36deg);
}
.reveal .controls .navigate-left {
  right: 6.4em; bottom: 3.2em;
  transform: translateX(-10px);
}
.reveal .controls .navigate-right {
  right: 0; bottom: 3.2em;
  transform: translateX(10px);
}
.reveal .controls .navigate-right .controls-arrow { transform: rotate(180deg); }
.reveal .controls .navigate-up {
  right: 3.2em; bottom: 6.4em;
  transform: translateY(-10px);
}
.reveal .controls .navigate-up .controls-arrow { transform: rotate(90deg); }
.reveal .controls .navigate-down {
  right: 3.2em; bottom: -1.4em;
  padding-bottom: 1.4em;
  transform: translateY(10px);
}
.reveal .controls .navigate-down .controls-arrow { transform: rotate(-90deg); }
.reveal .controls button.enabled {
  visibility: visible; opacity: .9; cursor: pointer; transform: none;
}
.reveal .controls button.enabled.fragmented { opacity: .5; }
.reveal .controls button.enabled:hover,
.reveal .controls button.enabled.fragmented:hover { opacity: 1; }
.reveal .controls .navigate-right.highlight {
  animation: bounce-right 2s 50 both ease-out;
}
.reveal .controls .navigate-left.highlight {
  animation: bounce-left 2s 50 both ease-out;
}
.reveal .controls .navigate-down.highlight {
  animation: bounce-down 2s 50 both ease-out;
}
/* 没有垂直分组时，左右箭头并排落在右下角 */
.reveal:not(.has-vertical-slides) .controls .navigate-left {
  bottom: 1.4em; right: calc(.5em + 1.4em + 3.6em);
}
.reveal:not(.has-vertical-slides) .controls .navigate-right {
  bottom: 1.4em; right: .5em;
}
`;

const CONTROLS_HTML = `<div class="controls">
  <button class="navigate-left" data-nav="left" aria-label="上一页" disabled><div class="controls-arrow"></div></button>
  <button class="navigate-right" data-nav="right" aria-label="下一页" disabled><div class="controls-arrow"></div></button>
  <button class="navigate-up" data-nav="up" aria-label="上一子页" disabled><div class="controls-arrow"></div></button>
  <button class="navigate-down" data-nav="down" aria-label="下一子页" disabled><div class="controls-arrow"></div></button>
</div>`;

let list = [];
let groupOf = [];
let groupCount = 0;
let deckHasVertical = false;
let index = 0;
let fragsShown = 0;
let open_ = false;
let busy = false;
let currentStage = null;
let currentRoot = null;

let clockTimer = null;
let startedAt = 0;
let autoTimer = null;
let timingTimer = null;
let timingLeft = 0;
let notesOpen = false;
let linkOpen = false;
let navGuardAt = 0;
let navigatedH = false;
let navigatedV = false;
let highlightNav = null;

const CHANNEL_NAME = 'reveal-present';
let speakerOn = false;
let audienceWin = null;
let audienceWindowId = null;
let channel = null;

/* 是否运行在扩展环境（可用后台创建全屏窗口） */
function hasExtensionBridge() {
  return typeof chrome !== 'undefined'
    && !!(chrome.runtime && chrome.runtime.id && chrome.runtime.sendMessage)
    && location.protocol === 'chrome-extension:';
}

function page() {
  return list[index] || null;
}

function configOptions() {
  return (state.config && state.config.options) || {};
}

function visOf(p) {
  return attrsMap(p)['data-visibility'] || '';
}

/* ---------------- 导航数据 ---------------- */

function buildList() {
  const rows = [];
  state.pages.forEach((top, gi) => {
    const collect = (node) => {
      if (node.type === 'container') {
        (node.children || []).forEach(collect);
      } else {
        rows.push({ page: node, group: gi });
      }
    };
    collect(top);
  });
  const visible = rows.filter((r) => visOf(r.page) !== 'hidden');
  list = visible.map((r) => r.page);
  groupOf = visible.map((r) => r.group);
  groupCount = state.pages.length;
  deckHasVertical = state.pages.some((p) => p.type === 'container' && (p.children || []).length > 1);
}

function firstLeaf(node) {
  if (!node) return null;
  if (node.type !== 'container') return node;
  for (const child of node.children || []) {
    const hit = firstLeaf(child);
    if (hit) return hit;
  }
  return null;
}

/* ---------------- 渲染 ---------------- */

function ensureFrame({ reset = false } = {}) {
  const frame = $('#presFrame');
  if (!frame) return null;
  const needReset = reset || !frame.shadowRoot || !frame.shadowRoot.querySelector('.pres-layers');
  if (needReset) {
    currentRoot = ensureSlideRoot(frame, { editing: false });
    const style = document.createElement('style');
    style.textContent = PRES_CSS;
    currentRoot.appendChild(style);
    mountControls(currentRoot, handleNav);
    wireShadow(currentRoot);
  } else {
    currentRoot = frame.shadowRoot;
  }
  return currentRoot;
}

/* 在 shadow root 内挂载 reveal 原生方向键（结构与官方 controls.js 一致） */
function mountControls(root, onNav) {
  if (!root) return null;
  const reveal = root.querySelector('.reveal');
  if (!reveal) return null;
  let box = reveal.querySelector('.controls');
  if (!box) {
    reveal.insertAdjacentHTML('beforeend', CONTROLS_HTML);
    box = reveal.querySelector('.controls');
    box.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-nav]');
      if (!btn || btn.disabled) return;
      e.stopPropagation();
      navGuardAt = Date.now();
      onNav(btn.getAttribute('data-nav'));
    });
  }
  return box;
}

/* 当前页可用的方向：与 reveal.availableRoutes() 语义对齐 */
function navRoutes() {
  const group = groupOf[index];
  let start = index;
  while (start > 0 && groupOf[start - 1] === group) start--;
  let end = index;
  while (end < list.length - 1 && groupOf[end + 1] === group) end++;
  const total = fragmentTotal(sectionEl());
  return {
    left: start > 0,
    right: end < list.length - 1,
    up: index > start,
    down: index < end,
    hasVertical: end > start,
    fragPrev: fragsShown > 0,
    fragNext: fragsShown < total,
  };
}

/* 按 reveal 原生规则刷新方向键：enabled / fragmented / highlight */
function updateControlsFor(root, routes) {
  if (!root) return;
  const box = root.querySelector('.controls');
  if (!box) return;
  const reveal = root.querySelector('.reveal');
  if (reveal) {
    /* 布局类按整份演示判断，与官方一致 */
    reveal.classList.toggle('has-vertical-slides', deckHasVertical);
    reveal.classList.toggle('has-horizontal-slides', groupCount > 1);
  }
  const btn = (nav) => box.querySelector(`[data-nav="${nav}"]`);
  ['left', 'right', 'up', 'down'].forEach((nav) => {
    const el = btn(nav);
    if (!el) return;
    el.classList.remove('enabled', 'fragmented');
    el.disabled = true;
  });
  const enable = (nav) => {
    const el = btn(nav);
    if (!el) return;
    el.classList.add('enabled');
    el.disabled = false;
  };
  if (routes.left) enable('left');
  if (routes.right) enable('right');
  if (routes.up) enable('up');
  if (routes.down) enable('down');

  const fragment = (nav) => {
    const el = btn(nav);
    if (!el) return;
    el.classList.add('fragmented', 'enabled');
    el.disabled = false;
  };
  if (routes.hasVertical) {
    if (routes.fragPrev) fragment('up');
    if (routes.fragNext) fragment('down');
  } else {
    if (routes.fragPrev) fragment('left');
    if (routes.fragNext) fragment('right');
  }

  /* 首次引导：与官方 controlsTutorial 一致，先提示向下，再提示向右 */
  let target = null;
  if (!navigatedV && routes.down) target = 'down';
  else if (!navigatedH && routes.right) target = 'right';
  if (target !== highlightNav) {
    ['left', 'right', 'up', 'down'].forEach((nav) => btn(nav)?.classList.remove('highlight'));
    if (target) btn(target)?.classList.add('highlight');
    highlightNav = target;
  }
}

function updateControls() {
  const root = currentRoot;
  if (!root) return;
  updateControlsFor(root, navRoutes());
}

function makeStage(p) {
  const root = ensureFrame();
  const layers = root.querySelector('.pres-layers');
  const stage = document.createElement('div');
  stage.className = 'pres-slide';
  layers.appendChild(stage);
  const section = renderSlideInto(stage, p, { present: true });
  applyFitText(section);
  return { stage, section };
}

function frameScale() {
  const frame = $('#presFrame');
  if (!frame) return 1;
  const { width } = slideSize();
  const rect = frame.getBoundingClientRect();
  return rect.width ? rect.width / width : 1;
}

function fitStage() {
  const stage = $('#presStage');
  const frame = $('#presFrame');
  if (!stage || !frame) return;
  const { width, height } = slideSize();
  const pad = 48;
  const scale = Math.min(
    (stage.clientWidth - pad) / width,
    (stage.clientHeight - pad) / height,
  );
  frame.style.transform = `scale(${Math.max(0.05, scale)})`;
}

function updateBar() {
  const total = list.filter((p) => visOf(p) !== 'uncounted').length;
  const shown = list.slice(0, index + 1).filter((p) => visOf(p) !== 'uncounted').length;
  const pageEl = $('#presPage');
  const bar = $('#presProgress');
  if (pageEl) pageEl.textContent = `${shown} / ${total}`;
  if (bar) bar.style.width = `${total ? (shown / total) * 100 : 0}%`;
  const meta = $('#presSpMeta');
  if (meta) meta.textContent = `${shown} / ${total} 页`;
}

/* ---------------- 转场 ---------------- */

function splitTransition(raw) {
  const parts = String(raw || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { inName: 'none', outName: 'none' };
  const parseOne = (token) => {
    const m = token.match(/^(.*?)-(in|out)$/i);
    return m ? { name: m[1].toLowerCase(), dir: m[2].toLowerCase() } : null;
  };
  if (parts.length === 1) {
    const one = parseOne(parts[0]);
    if (one) {
      return one.dir === 'in'
        ? { inName: one.name, outName: 'none' }
        : { inName: 'none', outName: one.name };
    }
    const name = parts[0].toLowerCase();
    return { inName: name, outName: name };
  }
  let inName = 'none';
  let outName = 'none';
  parts.forEach((token) => {
    const one = parseOne(token);
    if (!one) {
      inName = token.toLowerCase();
      outName = token.toLowerCase();
    } else if (one.dir === 'in') inName = one.name;
    else outName = one.name;
  });
  return { inName, outName };
}

function slideFrames(name, dir, axis, role) {
  const tx = axis === 'y' ? 'translateY' : 'translateX';
  const sign = role === 'in' ? dir : -dir;
  if (!name || name === 'none') return null;
  if (name === 'fade' || name === 'fade-in') {
    return role === 'in' ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }];
  }
  if (name === 'fade-out') return role === 'in' ? null : [{ opacity: 1 }, { opacity: 0 }];
  if (name === 'slide' || name === 'slide-in') {
    return role === 'in'
      ? [{ transform: `${tx}(${dir * 100}%)` }, { transform: 'none' }]
      : [{ transform: 'none' }, { transform: `${tx}(${-dir * 100}%)` }];
  }
  if (name === 'slide-out') {
    return role === 'in' ? null : [{ transform: 'none' }, { transform: `${tx}(${-dir * 100}%)` }];
  }
  if (name === 'convex' || name === 'concave') {
    const rot = name === 'convex' ? 12 : -12;
    return role === 'in'
      ? [{ opacity: 0.5, transform: `${tx}(${sign * 55}%) rotateY(${sign * rot}deg)` }, { opacity: 1, transform: 'none' }]
      : [{ opacity: 1, transform: 'none' }, { opacity: 0.35, transform: `${tx}(${sign * 45}%) rotateY(${-sign * rot}deg)` }];
  }
  if (name === 'zoom') {
    return role === 'in'
      ? [{ opacity: 0, transform: 'scale(.86)' }, { opacity: 1, transform: 'none' }]
      : [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(1.14)' }];
  }
  return null;
}

function bgFrames(name, dir, axis, finalOpacity) {
  const tx = axis === 'y' ? 'translateY' : 'translateX';
  if (!name || name === 'none') return null;
  if (name === 'fade') return [{ opacity: 0 }, { opacity: finalOpacity }];
  if (name === 'slide') return [{ transform: `${tx}(${dir * 100}%)` }, { transform: 'none' }];
  if (name === 'convex' || name === 'concave') {
    const rot = name === 'convex' ? 8 : -8;
    return [{ opacity: 0.4, transform: `${tx}(${dir * 60}%) rotateY(${dir * rot}deg)` }, { opacity: finalOpacity, transform: 'none' }];
  }
  if (name === 'zoom') return [{ opacity: 0, transform: 'scale(.9)' }, { opacity: finalOpacity, transform: 'none' }];
  return null;
}

function animateBg(oldBg, newBg, name, dir, axis, duration) {
  if (!newBg) return [];
  const finalOpacity = newBg.style.opacity || '1';
  const frames = bgFrames(name, dir, axis, finalOpacity);
  if (!frames) {
    newBg.style.opacity = finalOpacity;
    return [];
  }
  newBg.style.opacity = '1';
  const anim = newBg.animate(frames, { duration, easing: EASE, fill: 'both' });
  if (oldBg && name !== 'fade') oldBg.style.opacity = '0';
  return [anim];
}

function animatePage(oldStage, newStage, { dir = 1, axis = 'x' } = {}) {
  const target = page();
  const attrs = attrsMap(target);
  const opt = configOptions();
  const raw = attrs['data-transition'] || opt.transition || 'none';
  const speed = attrs['data-transition-speed'] || opt.transitionSpeed || 'default';
  const duration = DURATIONS[speed] || DURATIONS.default;
  const { inName, outName } = splitTransition(raw);

  const newSec = newStage.querySelector('section');
  const oldSec = oldStage.querySelector('section');
  newStage.style.zIndex = '2';
  oldStage.style.zIndex = '1';

  const anims = [];
  const inFrames = slideFrames(inName, dir, axis, 'in');
  if (newSec && inFrames) anims.push(newSec.animate(inFrames, { duration, easing: EASE, fill: 'both' }));
  const outFrames = slideFrames(outName, dir, axis, 'out');
  if (oldSec && outFrames) anims.push(oldSec.animate(outFrames, { duration, easing: EASE, fill: 'both' }));

  const bgRaw = attrs['data-background-transition'] || opt.backgroundTransition || 'fade';
  anims.push(...animateBg(
    oldStage.querySelector('.slide-bg'),
    newStage.querySelector('.slide-bg'),
    bgRaw, dir, axis, duration,
  ));

  return Promise.all(anims.map((a) => a.finished.catch(() => {}))).then(() => {
    if (oldStage.isConnected) oldStage.remove();
  });
}

/* ---------------- Auto-Animate 基础版 ---------------- */

function seconds(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function autoConfig(from, to) {
  if (!from || !to) return null;
  const a = attrsMap(to);
  const b = attrsMap(from);
  if (a['data-auto-animate'] == null || b['data-auto-animate'] == null) return null;
  if (a['data-auto-animate-restart'] != null) return null;
  const ida = a['data-auto-animate-id'] || '';
  const idb = b['data-auto-animate-id'] || '';
  if (ida && idb && ida !== idb) return null;
  return {
    duration: seconds(a['data-auto-animate-duration'], 1) * 1000,
    delay: seconds(a['data-auto-animate-delay'], 0) * 1000,
    easing: a['data-auto-animate-easing'] || 'ease',
    unmatched: String(a['data-auto-animate-unmatched'] || 'true') !== 'false',
  };
}

function autoIds(section) {
  return section ? section.querySelectorAll('[data-id]').length : 0;
}

function runAutoAnimate(oldStage, newStage, cfg, dir) {
  const scale = frameScale() || 1;
  const oldSec = oldStage.querySelector('section');
  const newSec = newStage.querySelector('section');
  const oldMap = new Map();
  const newMap = new Map();
  oldSec.querySelectorAll('[data-id]').forEach((el) => oldMap.set(el.getAttribute('data-id'), el));
  newSec.querySelectorAll('[data-id]').forEach((el) => newMap.set(el.getAttribute('data-id'), el));

  newStage.style.zIndex = '2';
  oldStage.style.zIndex = '1';
  const anims = [];

  newMap.forEach((newEl, id) => {
    const oldEl = oldMap.get(id);
    if (!oldEl) {
      if (cfg.unmatched) {
        anims.push(newEl.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: cfg.duration, delay: cfg.delay, easing: cfg.easing, fill: 'both',
        }));
      }
      return;
    }
    const o = oldEl.getBoundingClientRect();
    const n = newEl.getBoundingClientRect();
    if (!o.width || !n.width) return;
    const dx = (o.left - n.left) / scale;
    const dy = (o.top - n.top) / scale;
    const sx = o.width / n.width;
    const sy = o.height / n.height;
    anims.push(newEl.animate([
      { transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` },
      { transform: 'none' },
    ], { duration: cfg.duration, delay: cfg.delay, easing: cfg.easing, fill: 'both' }));
    oldEl.style.opacity = '0';
  });
  oldMap.forEach((oldEl, id) => {
    if (!newMap.has(id)) oldEl.style.opacity = '0';
  });

  anims.push(...animateBg(
    oldStage.querySelector('.slide-bg'),
    newStage.querySelector('.slide-bg'),
    'fade', dir, 'x', cfg.duration,
  ));
  return Promise.all(anims.map((a) => a.finished.catch(() => {}))).then(() => {
    if (oldStage.isConnected) oldStage.remove();
  });
}

/* ---------------- 计时 / 自动翻页 ---------------- */

function tickClock() {
  const el = $('#presClock');
  if (!el) return;
  const sec = Math.floor((Date.now() - startedAt) / 1000);
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  el.textContent = `${m}:${s}`;
  const side = $('#presSpClock');
  if (side) side.textContent = `${m}:${s}`;
  /* 普通窗口模式下可原地感知关闭；全屏窗口模式依赖 audience-closed 广播 */
  if (speakerOn && audienceWin && audienceWin.closed) {
    resetSpeaker();
    toast('副屏播放窗口已关闭，已退出演讲视图', 'ok', 3200);
  }
}

function startClock() {
  stopClock();
  startedAt = Date.now();
  tickClock();
  clockTimer = setInterval(tickClock, 1000);
}

function stopClock() {
  if (clockTimer) clearInterval(clockTimer);
  clockTimer = null;
}

function renderTiming(sec) {
  const el = $('#presTiming');
  if (!el) return;
  const neg = sec < 0;
  const abs = Math.abs(sec);
  const m = String(Math.floor(abs / 60)).padStart(2, '0');
  const s = String(abs % 60).padStart(2, '0');
  el.textContent = `本页 ${neg ? '-' : ''}${m}:${s}`;
  el.classList.toggle('over', neg);
}

function resetTiming() {
  if (timingTimer) clearInterval(timingTimer);
  timingTimer = null;
  const el = $('#presTiming');
  const raw = attrsMap(page())['data-timing'];
  const total = Number(raw);
  if (!el || !Number.isFinite(total) || total <= 0) {
    if (el) { el.textContent = ''; el.classList.remove('over'); }
    return;
  }
  timingLeft = Math.round(total);
  renderTiming(timingLeft);
  timingTimer = setInterval(() => {
    timingLeft -= 1;
    renderTiming(timingLeft);
  }, 1000);
}

function clearAuto() {
  if (autoTimer) clearTimeout(autoTimer);
  autoTimer = null;
}

function resetAuto() {
  clearAuto();
  if (!open_ || notesOpen || linkOpen) return;
  const attrs = attrsMap(page());
  let ms = Number(attrs['data-autoslide']);
  if (!Number.isFinite(ms) || ms <= 0) ms = Number(configOptions().autoSlide) || 0;
  if (ms > 0) autoTimer = setTimeout(() => { if (open_ && !busy) next(); }, ms);
}

/* ---------------- 备注 / 链接预览 ---------------- */

function renderNotes() {
  const body = $('#presNotesBody');
  if (body) body.textContent = (page() && page().notes) || '本页没有演讲备注';
  renderSpeakerNotes();
}

function renderSpeakerNotes() {
  const el = $('#presSpNotes');
  if (!el) return;
  const raw = String((page() && page().notes) || '').trim();
  el.textContent = raw || '本页没有演讲备注';
  el.classList.toggle('empty', !raw);
}

function setNotes(force) {
  notesOpen = typeof force === 'boolean' ? force : !notesOpen;
  const box = $('#presNotes');
  if (box) box.classList.toggle('hide', !notesOpen);
  if (notesOpen) {
    renderNotes();
    clearAuto();
  } else {
    resetAuto();
  }
}

function openLink(a) {
  const holder = a.closest('[data-preview-link], [data-preview-image], [data-preview-video]') || a;
  const img = holder.getAttribute('data-preview-image') || a.getAttribute('data-preview-image');
  const video = holder.getAttribute('data-preview-video') || a.getAttribute('data-preview-video');
  const href = a.getAttribute('href') || '';
  const body = $('#presLinkBody');
  const title = $('#presLinkTitle');
  if (!body) return;
  if (title) title.textContent = (a.textContent || '').trim() || href || '链接预览';
  if (img) {
    body.innerHTML = `<img src="${esc(img)}" alt="">`;
  } else if (video) {
    body.innerHTML = `<video src="${esc(video)}" controls autoplay playsinline></video>`;
  } else if (href && href !== '#') {
    body.innerHTML = `<iframe src="${esc(href)}" title="链接预览"></iframe>`;
  } else {
    return;
  }
  linkOpen = true;
  const box = $('#presLink');
  if (box) box.classList.remove('hide');
  clearAuto();
}

function closeLink() {
  linkOpen = false;
  const box = $('#presLink');
  if (box) box.classList.add('hide');
  const body = $('#presLinkBody');
  if (body) body.innerHTML = '';
  resetAuto();
}

function wireShadow(root) {
  if (!root || root.__presWired) return;
  root.__presWired = true;
  root.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    const holder = a.closest('[data-preview-link], [data-preview-image], [data-preview-video]');
    const attr = a.getAttribute('data-preview-link');
    if (attr === 'false') return;
    const preview = attr != null || !!holder
      || a.hasAttribute('data-preview-image') || a.hasAttribute('data-preview-video');
    if (!preview) return;
    e.preventDefault();
    e.stopPropagation();
    openLink(a);
  }, true);
}

/* ---------------- 页面切换 ---------------- */

function sectionEl() {
  return currentStage ? currentStage.querySelector('section') : null;
}

function stepFragment(dir) {
  const el = sectionEl();
  if (!el) return false;
  const total = fragmentTotal(el);
  if (dir > 0) {
    if (fragsShown >= total) return false;
    fragsShown++;
  } else {
    if (fragsShown <= 0) return false;
    fragsShown--;
  }
  setFragmentsVisible(el, fragsShown);
  updateControls();
  if (speakerOn) syncAudience();
  return true;
}

function switchTo(nextIndex, { dir = 1, axis = 'x' } = {}) {
  if (busy || !open_) return;
  if (nextIndex < 0 || nextIndex >= list.length || nextIndex === index) return;
  const from = page();
  const oldStage = currentStage;
  const target = list[nextIndex];
  if (axis === 'y') navigatedV = true;
  else navigatedH = true;
  index = nextIndex;
  busy = true;

  const { stage, section } = makeStage(target);
  currentStage = stage;
  fragsShown = dir < 0 ? fragmentTotal(section) : 0;
  setFragmentsVisible(section, fragsShown);
  updateBar();
  resetTiming();
  clearAuto();
  updateControls();
  if (speakerOn) {
    renderSpeakerSide();
    syncAudience();
  }

  const cfg = autoConfig(from, target);
  let finished;
  if (!oldStage) {
    finished = Promise.resolve();
  } else if (cfg && autoIds(section)) {
    finished = runAutoAnimate(oldStage, stage, cfg, dir);
  } else {
    finished = animatePage(oldStage, stage, { dir, axis });
  }
  finished.then(() => {
    busy = false;
    resetAuto();
    if (notesOpen) renderNotes();
  });
}

function next() {
  if (!open_ || busy) return;
  if (stepFragment(1)) {
    resetAuto();
    return;
  }
  switchTo(index + 1, { dir: 1, axis: 'x' });
}

function prev() {
  if (!open_ || busy) return;
  if (stepFragment(-1)) {
    resetAuto();
    return;
  }
  switchTo(index - 1, { dir: -1, axis: 'x' });
}

function jumpGroup(dir) {
  if (!open_ || busy) return;
  const current = groupOf[index];
  for (let gi = current + dir; gi >= 0 && gi < groupCount; gi += dir) {
    const first = groupOf.indexOf(gi);
    if (first >= 0) {
      switchTo(first, { dir, axis: 'x' });
      return;
    }
  }
}

function stepSlide(dir) {
  if (!open_ || busy) return;
  if (stepFragment(dir)) {
    resetAuto();
    return;
  }
  const target = index + dir;
  if (target < 0 || target >= list.length) return;
  if (groupOf[target] !== groupOf[index]) return;
  switchTo(target, { dir, axis: 'y' });
}

/* ---------------- 演讲者视图（副屏投屏） ---------------- */

function audiencePageUrl({ native = false } = {}) {
  const path = `editor.html?view=audience${native ? '&native=1' : ''}`;
  if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
    return chrome.runtime.getURL(path);
  }
  return path;
}

async function secondaryScreen() {
  if (typeof window.getScreenDetails === 'function') {
    try {
      const details = await window.getScreenDetails();
      const sec = (details.screens || []).find((s) => !s.isPrimary);
      if (sec) {
        return {
          left: Number(sec.availLeft != null ? sec.availLeft : sec.left) || 0,
          top: Number(sec.availTop != null ? sec.availTop : sec.top) || 0,
          width: Number(sec.availWidth || sec.width) || 1280,
          height: Number(sec.availHeight || sec.height) || 720,
        };
      }
      return null;
    } catch (err) {
      /* 权限被拒绝时退回 screen.isExtended 判断 */
    }
  }
  const scr = window.screen;
  if (scr && scr.isExtended) {
    const left = Number(scr.availLeft) || 0;
    const top = Number(scr.availTop) || 0;
    const width = Number(scr.availWidth) || 1280;
    const height = Number(scr.availHeight) || 720;
    return { left: left + width, top, width, height };
  }
  return null;
}

function openAudienceWindow(bounds) {
  const features = [
    'popup=yes',
    'toolbar=no',
    'menubar=no',
    'location=no',
    'status=no',
    'scrollbars=no',
    'resizable=yes',
    `left=${Math.round(bounds.left)}`,
    `top=${Math.round(bounds.top)}`,
    `width=${Math.round(bounds.width)}`,
    `height=${Math.round(bounds.height)}`,
  ].join(',');
  let win = null;
  try {
    win = window.open(audiencePageUrl(), 'reveal-audience-window', features);
  } catch (err) {
    win = null;
  }
  if (!win) return null;
  try {
    win.moveTo(Math.round(bounds.left), Math.round(bounds.top));
    win.resizeTo(Math.round(bounds.width), Math.round(bounds.height));
  } catch (err) { /* 部分环境禁止脚本移动窗口 */ }
  return win;
}

/* 通过后台在副屏创建 fullscreen 窗口（等同 F11，无标题栏与地址栏） */
async function openAudienceNative(bounds) {
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'reveal:open-audience',
      url: audiencePageUrl({ native: true }),
      bounds,
    });
    if (!res || !res.ok) return null;
    audienceWindowId = res.windowId;
    return { native: true, windowId: res.windowId };
  } catch (err) {
    return null;
  }
}

function ensureChannel() {
  if (channel) return channel;
  if (typeof BroadcastChannel !== 'function') return null;
  channel = new BroadcastChannel(CHANNEL_NAME);
  channel.addEventListener('message', (e) => {
    const msg = e.data || {};
    if (msg.type === 'audience-ready') {
      sendAudienceInit();
    } else if (msg.type === 'audience-closed') {
      if (!speakerOn) return;
      resetSpeaker();
      toast('副屏播放窗口已关闭，已退出演讲视图', 'ok', 3200);
    } else if (msg.type === 'key') {
      handlePresentKey(msg.key);
    }
  });
  return channel;
}

function sendAudienceInit() {
  if (!channel) return;
  channel.postMessage({
    type: 'init',
    deck: {
      config: state.config,
      deckStyles: state.deckStyles,
      pages: state.pages,
    },
    index,
    frags: fragsShown,
  });
}

function syncAudience() {
  if (!speakerOn || !channel) return;
  channel.postMessage({ type: 'sync', index, frags: fragsShown });
}

function closeAudience() {
  if (channel) channel.postMessage({ type: 'close' });
  if (audienceWindowId != null && hasExtensionBridge()) {
    try {
      chrome.runtime.sendMessage({ type: 'reveal:close-audience', windowId: audienceWindowId })
        .catch(() => {});
    } catch (err) { /* ignore */ }
  }
  audienceWindowId = null;
  if (audienceWin && !audienceWin.closed) {
    try { audienceWin.close(); } catch (err) { /* ignore */ }
  }
  audienceWin = null;
}

function resetSpeaker() {
  speakerOn = false;
  closeAudience();
  $('#presenter')?.classList.remove('speaker');
  const box = $('#presSpeaker');
  if (box) box.checked = false;
}

function scaleNextFrame() {
  const fit = $('#presNextFit');
  const frame = $('#presNextFrame');
  if (!fit || !frame) return;
  const { width, height } = slideSize();
  const w = fit.clientWidth;
  if (!w) return;
  const s = w / width;
  fit.style.height = `${Math.round(height * s)}px`;
  frame.style.transform = `scale(${s})`;
}

function renderSpeakerSide() {
  if (!speakerOn) return;
  const next = list[index + 1] || null;
  const label = $('#presNextLabel');
  if (label) label.textContent = next ? `第 ${index + 2} / ${list.length} 页` : '已是最后一页';
  const frame = $('#presNextFrame');
  if (frame) {
    const root = frame.shadowRoot || ensureSlideRoot(frame, { editing: false });
    const layers = root.querySelector('.pres-layers');
    if (layers) layers.replaceChildren();
    if (next && layers) {
      const stage = document.createElement('div');
      stage.className = 'pres-slide';
      layers.appendChild(stage);
      const sec = renderSlideInto(stage, next, { present: false });
      setFragmentsVisible(sec, 0);
      applyFitText(sec);
    }
    scaleNextFrame();
  }
  renderSpeakerNotes();
}

async function setSpeaker(on) {
  const box = $('#presSpeaker');
  if (on === speakerOn) return;
  if (on) {
    const bounds = await secondaryScreen();
    if (!bounds) {
      if (box) box.checked = false;
      toast('未检测到副屏，无法启动演讲视图（请连接第二个显示器）', 'err', 4600);
      return;
    }
    if (!ensureChannel()) {
      if (box) box.checked = false;
      toast('当前浏览器不支持跨窗口同步，无法启动演讲视图', 'err', 4200);
      return;
    }
    speakerOn = true;
    /* 扩展环境优先用后台创建 fullscreen 窗口，等同 F11 无标题栏 */
    let opened = null;
    if (hasExtensionBridge()) opened = await openAudienceNative(bounds);
    if (!opened) {
      audienceWin = openAudienceWindow(bounds);
      opened = audienceWin ? { native: false } : null;
    }
    if (!opened) {
      speakerOn = false;
      if (box) box.checked = false;
      toast('播放窗口未能打开，请检查浏览器是否拦截弹窗', 'err', 4200);
      return;
    }
    $('#presenter')?.classList.add('speaker');
    if (box) box.checked = true;
    renderSpeakerSide();
    fitStage();
    try { window.focus(); } catch (err) { /* ignore */ }
  } else {
    resetSpeaker();
    requestAnimationFrame(() => { if (open_) fitStage(); });
  }
}

/* ---------------- 打开 / 关闭 ---------------- */

export function isPresenterOpen() {
  return open_;
}

export function openPresenter(fromId) {
  if (!state.file) {
    toast('先打开文件再演示', 'err');
    return;
  }
  if (speakerOn) resetSpeaker();
  buildList();
  if (!list.length) {
    toast('没有可演示的页面', 'err');
    return;
  }
  const cur = fromId || state.currentId;
  let idx = list.findIndex((p) => p.id === cur);
  if (idx < 0) {
    const leaf = firstLeaf(findPage(cur));
    if (leaf) idx = list.findIndex((p) => p.id === leaf.id);
  }
  index = idx >= 0 ? idx : 0;
  open_ = true;
  busy = false;
  notesOpen = false;
  linkOpen = false;
  navigatedH = false;
  navigatedV = false;
  highlightNav = null;
  $('#presNotes')?.classList.add('hide');
  $('#presLink')?.classList.add('hide');
  ensureFrame({ reset: true });
  const root = currentRoot;
  root.querySelector('.pres-layers').replaceChildren();
  currentStage = null;
  const { stage, section } = makeStage(page());
  currentStage = stage;
  fragsShown = 0;
  setFragmentsVisible(section, 0);
  updateBar();
  updateControls();
  resetTiming();

  $('#presenter').classList.add('show');
  fitStage();
  startClock();
  resetAuto();
  requestAnimationFrame(() => {
    fitStage();
    const btn = $('#presClose');
    if (btn) btn.focus();
  });
}

export function closePresenter() {
  if (!open_) return;
  open_ = false;
  busy = false;
  resetSpeaker();
  stopClock();
  clearAuto();
  if (timingTimer) clearInterval(timingTimer);
  timingTimer = null;
  notesOpen = false;
  linkOpen = false;
  $('#presenter').classList.remove('show');
  $('#presNotes')?.classList.add('hide');
  $('#presLink')?.classList.add('hide');
  const body = $('#presLinkBody');
  if (body) body.innerHTML = '';
  if (currentRoot) {
    currentRoot.querySelector('.pres-layers')?.replaceChildren();
    currentRoot.__presWired = false;
    currentRoot.innerHTML = '';
  }
  currentRoot = null;
  currentStage = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

/* 方向键点击：左右跨组，上下在当前垂直组内（含 fragment） */
function handleNav(nav) {
  if (!open_ || busy) return;
  if (nav === 'left') jumpGroup(-1);
  else if (nav === 'right') jumpGroup(1);
  else if (nav === 'up') stepSlide(-1);
  else if (nav === 'down') stepSlide(1);
}

function handlePresentKey(key) {
  if (!open_) return false;
  if (key === 'Escape') {
    if (linkOpen) closeLink();
    else if (notesOpen) setNotes(false);
    else closePresenter();
    return true;
  }
  if (key === 'n' || key === 'N') {
    setNotes();
    return true;
  }
  if (key === 'ArrowRight' || key === 'ArrowLeft') {
    jumpGroup(key === 'ArrowRight' ? 1 : -1);
    return true;
  }
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    stepSlide(key === 'ArrowDown' ? 1 : -1);
    return true;
  }
  if ([' ', 'PageDown', 'Enter'].includes(key)) {
    next();
    return true;
  }
  if (['PageUp', 'Backspace'].includes(key)) {
    prev();
    return true;
  }
  return false;
}

export function presenterKey(e) {
  if (!open_) return false;
  if (!handlePresentKey(e.key)) return false;
  e.preventDefault();
  return true;
}

export function initPresenter() {
  const presenter = $('#presenter');
  if (!presenter) return;
  $('#presClose').addEventListener('click', closePresenter);
  $('#presNext').addEventListener('click', next);
  $('#presPrev').addEventListener('click', prev);
  $('#presNotesBtn').addEventListener('click', () => setNotes());
  $('#presNotesClose').addEventListener('click', () => setNotes(false));
  $('#presLinkClose').addEventListener('click', closeLink);
  $('#presSpeaker').addEventListener('change', (e) => setSpeaker(e.target.checked));
  $('#presNotes').addEventListener('click', (e) => {
    if (e.target === $('#presNotes')) setNotes(false);
  });
  $('#presLink').addEventListener('click', (e) => {
    if (e.target === $('#presLink')) closeLink();
  });
  presenter.addEventListener('click', (e) => {
    if (e.target.closest('.pres-bar') || e.target.closest('.pres-side') || e.target.closest('.pres-overlay')) return;
    if (notesOpen || linkOpen) return;
    /* 点击画布内方向键时，事件会穿透 shadow DOM 到这里，需忽略 */
    if (Date.now() - navGuardAt < 300) return;
    next();
  });
  window.addEventListener('resize', () => {
    if (!open_) return;
    fitStage();
    if (speakerOn) scaleNextFrame();
  });
}

/* ---------------- 副屏播放端 ---------------- */

export async function bootAudience() {
  document.body.classList.add('audience-mode');
  document.title = 'Reveal 播放视图';
  /* native=1 表示窗口本身已由后台切成 fullscreen（等同 F11），无需再请求文档全屏 */
  const nativeMode = new URLSearchParams(location.search).get('native') === '1';
  await loadSlideAssets();

  const host = document.createElement('div');
  host.id = 'audienceFrame';
  host.className = 'slide-frame audience-frame';
  document.body.appendChild(host);

  /* 副屏播放页进入全屏；被浏览器拦截时改为点击画面进入 */
  const enterFullscreen = async () => {
    if (document.fullscreenElement) return true;
    const el = document.documentElement;
    try {
      if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
      else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
      return !!document.fullscreenElement;
    } catch (err) {
      return false;
    }
  };

  /* 全屏被浏览器拦截时，提示点击画面进入全屏 */
  const showFsHint = () => {
    if ($('#audienceFsHint')) return;
    const tip = document.createElement('div');
    tip.id = 'audienceFsHint';
    tip.className = 'audience-fs-hint';
    tip.textContent = '点击画面进入全屏播放';
    document.body.appendChild(tip);
  };
  const clearFsHint = () => {
    const tip = $('#audienceFsHint');
    if (tip) tip.remove();
  };

  const fit = () => {
    const { width, height } = slideSize();
    const s = Math.min(window.innerWidth / width, window.innerHeight / height);
    host.style.transform = `translate(-50%, -50%) scale(${Math.max(0.05, s)})`;
  };
  document.addEventListener('fullscreenchange', () => {
    fit();
    if (document.fullscreenElement) clearFsHint();
  });
  window.addEventListener('resize', fit);

  const bus = new BroadcastChannel(CHANNEL_NAME);
  let root = null;
  let ready = false;

  const paint = (idx, frags) => {
    if (!list.length) return;
    const i = Math.max(0, Math.min(list.length - 1, Number(idx) || 0));
    index = i;
    fragsShown = Math.max(0, Number(frags) || 0);
    if (!root) {
      root = ensureSlideRoot(host, { editing: false });
      const style = document.createElement('style');
      style.textContent = PRES_CSS;
      root.appendChild(style);
    }
    const layers = root.querySelector('.pres-layers');
    if (!layers) return;
    const stage = document.createElement('div');
    stage.className = 'pres-slide';
    layers.appendChild(stage);
    const sec = renderSlideInto(stage, list[i], { present: true });
    setFragmentsVisible(sec, fragsShown);
    applyFitText(sec);
    const olds = Array.from(layers.children).filter((n) => n !== stage && n.tagName !== 'STYLE');
    if (olds.length) {
      const drop = () => olds.forEach((n) => n.remove());
      const anim = stage.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: EASE });
      if (anim && anim.finished) anim.finished.then(drop).catch(drop);
      else drop();
    }
    fit();
  };

  bus.addEventListener('message', (e) => {
    const msg = e.data || {};
    if (msg.type === 'init' && msg.deck) {
      state.config = msg.deck.config || state.config;
      state.deckStyles = msg.deck.deckStyles || [];
      state.pages = msg.deck.pages || [];
      root = null;
      buildList();
      ready = true;
      paint(msg.index, msg.frags);
    } else if (msg.type === 'sync' && ready) {
      paint(msg.index, msg.frags);
    } else if (msg.type === 'close') {
      window.close();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown', ' ', 'PageDown', 'PageUp',
      'Backspace', 'Enter', 'Escape', 'n', 'N'].includes(e.key)) return;
    e.preventDefault();
    /* 首次按键时顺带补一次全屏，避免自动全屏被拦截后一直窗口化 */
    if (!nativeMode && !document.fullscreenElement && e.key !== 'Escape') {
      enterFullscreen().then((ok) => { if (ok) clearFsHint(); });
    }
    bus.postMessage({ type: 'key', key: e.key });
  });
  host.addEventListener('click', async () => {
    /* 全屏被拦截时，首次点击画面先补一次全屏，不翻页 */
    if (!nativeMode && !document.fullscreenElement) {
      const ok = await enterFullscreen();
      fit();
      if (ok) { clearFsHint(); return; }
    }
    bus.postMessage({ type: 'key', key: ' ' });
  });
  window.addEventListener('pagehide', () => bus.postMessage({ type: 'audience-closed' }));

  fit();
  bus.postMessage({ type: 'audience-ready' });
  if (!nativeMode) {
    /* 普通标签页场景：打开后立即尝试全屏投放到副屏 */
    enterFullscreen().then((ok) => {
      fit();
      if (!ok) showFsHint();
    });
  }
}
