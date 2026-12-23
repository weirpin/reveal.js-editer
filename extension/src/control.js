/* 左栏「控制」页签：reveal.js 原生标记面板 + 顶部固定标记 */

import { $, $$, esc, icon, toast } from './util.js';
import {
  state, hasFile, currentPage, pushUndo, rebuildIndex, emit,
} from './store.js';
import {
  selectedElement, selectedElements, applyRevealClass, syncCurrent, refreshPagePreview,
  FRAGMENT_ANIMS, applyFragmentAnimation, themeColors, themeBaseColor,
} from './canvas.js';
import {
  parseColor, toHex, mixColor, paletteHtml, pushRecent,
} from './colors.js';

/* ---------------- 标记清单 ---------------- */

const TRANSITION_OPTS = [
  ['none', '无'],
  ['fade', '淡入淡出'],
  ['slide', '滑动'],
  ['convex', '凸面'],
  ['concave', '凹面'],
  ['zoom', '缩放'],
];
const TRANSITION_NAMES = TRANSITION_OPTS.map(([v]) => v);
const TRANSITION_LABEL = new Map(TRANSITION_OPTS);

const FRAGMENT_CLASSES = [
  ['fade-out', '初始可见，下一步淡出', '淡出'],
  ['fade-up', '上滑 + 淡入', '上滑淡入'],
  ['fade-down', '下滑 + 淡入', '下滑淡入'],
  ['fade-left', '左滑 + 淡入', '左侧滑入'],
  ['fade-right', '右滑 + 淡入', '右侧滑入'],
  ['fade-in-then-out', '淡入，下一步淡出', '淡入后淡出'],
  ['fade-in-then-semi-out', '淡入，下一步半透明', '淡入后半透明'],
  ['semi-fade-out', '变为半透明 50%', '半透明'],
  ['grow', '放大', '放大'],
  ['shrink', '缩小', '缩小'],
  ['strike', '删除线', '删除线'],
  ['highlight-red', '红色高亮', '红色高亮'],
  ['highlight-blue', '蓝色高亮', '蓝色高亮'],
  ['highlight-green', '绿色高亮', '绿色高亮'],
  ['highlight-current-red', '当前步红色高亮', '当前步红高亮'],
  ['highlight-current-blue', '当前步蓝色高亮', '当前步蓝高亮'],
  ['highlight-current-green', '当前步绿色高亮', '当前步绿高亮'],
  ['current-visible', '仅当前步可见', '仅当前可见'],
];

const LAYOUT_CLASSES = [
  ['r-fit-text', '文字自动缩放适配容器', '文字自动缩放'],
  ['r-stretch', '图片/视频占满剩余高度', '媒体占满高度'],
  ['r-stack', '容器内元素居中堆叠', '元素堆叠'],
  ['r-frame', '给元素加外框', '元素外框'],
];

const GROUPS = [
  {
    id: 'transition',
    title: '转场',
    scope: 'page',
    note: '转场与速度在演示时生效',
    items: [
      { name: 'data-transition', label: '转场效果', type: 'transition', def: 'fade', desc: '进入 / 退出可分别选择；再次点击同一项取消' },
      {
        name: 'data-transition-speed',
        label: '转场速度',
        type: 'options',
        options: [['default', '默认'], ['fast', '快'], ['slow', '慢']],
        def: 'default',
        desc: '本页转场速度',
      },
      {
        name: 'data-background-transition',
        label: '背景转场',
        type: 'options',
        options: TRANSITION_OPTS,
        def: 'fade',
        desc: '背景独立转场',
      },
    ],
  },
  {
    id: 'background',
    title: '背景',
    scope: 'page',
    note: '可视化编辑背景；颜色 / 渐变 / 图片实时预览，视频与网页在演示时生效',
    bgEditor: true,
    items: [],
  },
  {
    id: 'animate',
    title: '页间自动动画',
    scope: 'page',
    note: '页间自动平滑动画，演示时生效',
    items: [
      { name: 'data-auto-animate', label: '启用自动动画', type: 'bool', desc: '与上一页自动匹配动画' },
      { name: 'data-auto-animate-id', label: '动画分组编号', type: 'text', ph: '分组编号', desc: '动画分组编号，跨页绑定同一组' },
      { name: 'data-auto-animate-restart', label: '强制重新开始', type: 'bool', desc: '强制重新开始，不接续上一页' },
      {
        name: 'data-auto-animate-unmatched',
        label: '未匹配元素参与动画',
        type: 'options',
        options: [['true', '参与'], ['false', '不参与']],
        def: 'true',
        desc: '未匹配元素是否参与动画',
      },
      {
        name: 'data-auto-animate-easing',
        label: '缓动方式',
        type: 'options',
        options: [
          ['ease', '平滑'],
          ['linear', '匀速'],
          ['ease-in', '缓入'],
          ['ease-out', '缓出'],
          ['ease-in-out', '缓入缓出'],
        ],
        def: 'ease',
        desc: '缓动函数',
      },
      { name: 'data-auto-animate-duration', label: '动画时长', type: 'slider', min: 0, max: 10, step: 0.1, def: 1, unit: '秒', desc: '动画时长' },
      { name: 'data-auto-animate-delay', label: '动画延迟', type: 'slider', min: 0, max: 10, step: 0.1, def: 0, unit: '秒', desc: '动画延迟' },
    ],
  },
  {
    id: 'state',
    title: '状态 · 可见性 · 自动翻页 · 计时',
    scope: 'page',
    note: '状态类名、自动翻页与计时在演示时生效',
    items: [
      { name: 'data-state', label: '自定义状态名', type: 'text', ph: '自定义状态名', desc: '页面激活时给页面根追加同名类名' },
      {
        name: 'data-visibility',
        label: '页面可见性',
        type: 'options',
        options: [['visible', '可见'], ['hidden', '隐藏'], ['uncounted', '不计入']],
        desc: 'hidden 隐藏页面；画布仍显示并加角标',
      },
      {
        name: 'data-autoslide',
        label: '自动翻页等待',
        type: 'slider',
        min: 0,
        max: 60000,
        step: 500,
        def: 5000,
        unit: '毫秒',
        quick: [['3s', '3000'], ['5s', '5000'], ['10s', '10000'], ['30s', '30000']],
        desc: '本页自动翻页等待（覆盖全局）',
      },
      {
        name: 'data-timing',
        label: '单页演讲计时',
        type: 'slider',
        min: 0,
        max: 3600,
        step: 5,
        def: 30,
        unit: '秒',
        quick: [['15s', '15'], ['30s', '30'], ['60s', '60'], ['5min', '300']],
        desc: '单页演讲倒计时（仅演讲者视图生效）',
      },
      { name: 'data-id', label: '页面引用编号', type: 'text', ph: '页面引用编号', desc: '供编程接口 / 链接跳转引用' },
    ],
  },
  {
    id: 'fragment',
    title: '分步动画',
    scope: 'el',
    requiresEl: true,
    note: '元素级标记 · 动画类单选，点击会自动补上分步出现并播放一次预览；演示时按步骤播放',
    classes: FRAGMENT_CLASSES,
    items: [
      {
        name: 'data-fragment-index',
        label: '播放顺序',
        type: 'slider',
        min: 0,
        max: 20,
        step: 1,
        def: 1,
        quick: [['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6']],
        desc: '片段播放顺序，可乱序；需先启用分步出现',
      },
    ],
  },
  {
    id: 'misc',
    title: '布局 · 媒体链接 · 代码块 · 备注',
    scope: 'el',
    requiresEl: true,
    note: '类名与属性作用于选中元素；链接预览与代码块在演示时生效',
    classes: LAYOUT_CLASSES,
    items: [
      {
        name: 'data-preview-link',
        label: '链接预览方式',
        type: 'options',
        options: [['true', '弹层预览'], ['false', '直接跳转']],
        def: 'true',
        desc: '链接在演示内弹层预览，不跳转（a 标签）',
      },
      { name: 'data-preview-image', label: '链接预览图', type: 'text', ph: '预览图地址', desc: '链接预览图（a 标签）' },
      { name: 'data-preview-video', label: '链接预览视频', type: 'text', ph: '预览视频地址', desc: '链接预览视频（a 标签）' },
      { name: 'data-trim', label: '去除代码空白', type: 'bool', desc: '代码块：移除前后空白与公共缩进（纯文本代码）' },
      { name: 'data-noescape', label: '保留代码标记', type: 'bool', badge: '仅导出后生效', desc: '代码块：由演示引擎的代码高亮插件处理' },
      { name: 'data-line-numbers', label: '代码行号与高亮', type: 'linenumbers', desc: '代码块行号 / 静态高亮行 / 分步高亮行' },
    ],
  },
];

const DEF = new Map();
const CLASS_MAP = new Map();
GROUPS.forEach((g) => {
  const scope = g.scope === 'page' ? 'page' : 'el';
  (g.items || []).forEach((it) => {
    it.scope = scope;
    DEF.set(it.name, it);
  });
  (g.classes || []).forEach(([name, desc, label]) => {
    CLASS_MAP.set(name, { name, desc, label: label || name });
  });
});
CLASS_MAP.set('fragment', {
  name: 'fragment',
  desc: '基础类：启用后元素按步骤出现',
  label: '分步出现',
});

/* ---------------- 背景编辑器常量 ---------------- */

const BG_TYPES = [
  ['none', '无'],
  ['color', '颜色'],
  ['gradient', '渐变'],
  ['image', '图片'],
  ['video', '视频'],
  ['iframe', '网页'],
];

const BG_ATTRS = {
  color: ['data-background-color'],
  gradient: ['data-background-gradient'],
  image: [
    'data-background-image', 'data-background-size', 'data-background-position',
    'data-background-repeat', 'data-background-opacity',
  ],
  video: [
    'data-background-video', 'data-background-video-loop',
    'data-background-video-muted', 'data-background-opacity',
  ],
  iframe: ['data-background-iframe', 'data-background-interactive', 'data-background-opacity'],
};
const BG_ALL = new Set(['data-background']);
Object.keys(BG_ATTRS).forEach((key) => BG_ATTRS[key].forEach((name) => BG_ALL.add(name)));

const BG_SIZE_OPTS = [
  ['cover', '铺满'],
  ['contain', '完整'],
  ['auto', '原始'],
  ['100% 100%', '拉伸'],
  ['100% auto', '宽铺满'],
  ['auto 100%', '高铺满'],
];
const BG_REPEAT_OPTS = [
  ['repeat', '平铺'],
  ['no-repeat', '不平铺'],
  ['repeat-x', '横向'],
  ['repeat-y', '纵向'],
];
const BG_POS_OPTS = [
  ['top left', '↖'], ['top', '↑'], ['top right', '↗'],
  ['left', '←'], ['center', '·'], ['right', '→'],
  ['bottom left', '↙'], ['bottom', '↓'], ['bottom right', '↘'],
];
const VIDEO_RE = /\.(mp4|webm|ogv|ogg|mov|m4v)(\?|#|$)/i;
const IMAGE_RE = /\.(png|jpe?g|gif|svg|webp|avif|bmp)(\?|#|$)/i;

/* 背景类型视图：按页面记住用户手动切换的类型 */
const bgView = new Map();

/* ---------------- 顶部固定标记 ---------------- */

const CHIP_KEY = 'revealChips.v1';
const DEFAULT_CHIPS = [
  { scope: 'el', kind: 'class', name: 'r-fit-text' },
  { scope: 'el', kind: 'class', name: 'r-stretch' },
  { scope: 'el', kind: 'class', name: 'fragment' },
];

let chipCfg = [];
let openControlHook = null;
let lastSignature = '';
let internalWrite = false;
let panelTimer = 0;
const openGroups = new Set(GROUPS.map((g) => g.id));

function normalizeChip(raw) {
  if (!raw || typeof raw.name !== 'string') return null;
  const name = raw.name.trim();
  if (!name) return null;
  if (raw.kind === 'class') {
    return CLASS_MAP.has(name) ? { scope: 'el', kind: 'class', name } : null;
  }
  const def = DEF.get(name);
  return def ? { scope: def.scope, kind: 'attr', name } : null;
}

function loadChips() {
  try {
    const raw = JSON.parse(localStorage.getItem(CHIP_KEY) || 'null');
    if (Array.isArray(raw)) {
      const list = raw.map(normalizeChip).filter(Boolean);
      if (list.length) return list;
    }
  } catch (err) { /* 配置损坏时回到默认 */ }
  return DEFAULT_CHIPS.map((c) => ({ ...c }));
}

function saveChips() {
  try { localStorage.setItem(CHIP_KEY, JSON.stringify(chipCfg)); } catch (err) { /* ignore */ }
}

function chipState(cfg) {
  if (!hasFile()) return 'disabled';
  if (cfg.scope === 'page') {
    const page = currentPage();
    if (!page) return 'disabled';
    return pageAttrValue(page, cfg.name) !== null ? 'on' : 'off';
  }
  const list = liveSelection();
  if (!list.length) return 'disabled';
  if (cfg.kind === 'class') {
    const st = classState(cfg.name);
    return st.on ? 'on' : st.mixed ? 'mixed' : 'off';
  }
  const set = attrValues(cfg.name).filter((v) => v !== null).length;
  if (set === list.length) return 'on';
  return set > 0 ? 'mixed' : 'off';
}

function chipLabel(cfg) {
  if (cfg.kind === 'class') {
    const hit = CLASS_MAP.get(cfg.name);
    return hit ? hit.label : cfg.name;
  }
  const def = DEF.get(cfg.name);
  return def && def.label ? def.label : cfg.name;
}

export function renderChips() {
  const box = $('#revealChips');
  if (!box) return;
  const chips = chipCfg.map((c, i) => {
    const s = chipState(c);
    const label = chipLabel(c);
    const title = c.kind === 'class'
      ? `${label}（${c.name}）· 类名，作用于选中元素`
      : `${label}（${c.name}）· ${c.scope === 'page' ? '页面属性' : '元素属性'}`;
    return `<button class="chip ${s === 'on' ? 'on' : ''} ${s === 'mixed' ? 'mixed' : ''} ${s === 'disabled' ? 'disabled' : ''}"
      data-chip="${i}" ${c.kind === 'class' ? `data-cls="${esc(c.name)}"` : ''}
      data-scope="${c.scope}" title="${esc(title)}">
      <span class="chip-txt">${esc(label)}</span>
      <span class="chip-x" data-unpin="${i}" title="从标记栏移除">×</span>
    </button>`;
  }).join('');
  box.innerHTML = `<span class="chips-label">固定</span>${chips || '<span class="chips-empty">未固定标记</span>'}`;
}

function renderChipsState() {
  $$('#revealChips .chip[data-chip]').forEach((chip) => {
    const cfg = chipCfg[Number(chip.getAttribute('data-chip'))];
    if (!cfg) return;
    const s = chipState(cfg);
    chip.classList.toggle('on', s === 'on');
    chip.classList.toggle('mixed', s === 'mixed');
    chip.classList.toggle('disabled', s === 'disabled');
  });
}

/* ---------------- 读写标记 ---------------- */

/* 代码块属性在 reveal 中应写在 pre > code 上 */
const CODE_ATTRS = new Set(['data-trim', 'data-noescape', 'data-line-numbers']);

function resolveTarget(el, name) {
  if (!el) return null;
  if (CODE_ATTRS.has(name) && el.tagName === 'PRE') return el.querySelector('code') || el;
  return el;
}

function pageAttrValue(page, name) {
  if (!page) return null;
  const hit = (page.attrs || []).find((a) => a.name === name);
  return hit ? hit.value : null;
}

/* ---------------- 多选取值 ---------------- */

function liveSelection() {
  return selectedElements().filter((el) => el.isConnected);
}

/* 所有选中元素在同一属性上的值；值不一致时视为多值 */
function attrValues(name) {
  return liveSelection().map((el) => {
    const target = resolveTarget(el, name);
    return target && target.hasAttribute(name) ? target.getAttribute(name) : null;
  });
}

function commonValue(values) {
  if (!values.length) return { value: null, mixed: false };
  const first = values[0];
  const mixed = values.some((v) => v !== first);
  return { value: mixed ? null : first, mixed };
}

function elAttrState(name) {
  return commonValue(attrValues(name));
}

function classState(name) {
  const list = liveSelection();
  if (!list.length) return { on: false, mixed: false, disabled: true };
  const count = list.filter((el) => el.classList.contains(name)).length;
  return {
    on: count === list.length,
    mixed: count > 0 && count < list.length,
    disabled: false,
  };
}

function pageAttrsMap(page) {
  const map = {};
  (page && page.attrs ? page.attrs : []).forEach((a) => { map[a.name] = a.value; });
  return map;
}

function writePageAttrs(page, entries) {
  if (!page || !entries || !entries.length) return;
  pushUndo();
  internalWrite = true;
  try {
    const map = new Map((page.attrs || []).map((a) => [a.name, a.value]));
    entries.forEach(([name, value]) => {
      if (value === null) map.delete(name);
      else map.set(name, String(value));
    });
    page.attrs = Array.from(map, ([name, value]) => ({ name, value }));
    page.dirty = true;
    rebuildIndex();
    refreshPagePreview();
    emit('content');
  } finally {
    internalWrite = false;
  }
  schedulePanelRefresh();
}

function writePageAttr(page, name, value) {
  writePageAttrs(page, [[name, value]]);
}

function applyAttr(el, name, value) {
  if (!el) return;
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value === '' ? '' : String(value));
}

/* 元素级写入：一次撤销，同时作用于全部选中元素 */
function writeElAttr(el, name, value) {
  const list = liveSelection();
  const targets = list.length
    ? list.map((node) => resolveTarget(node, name)).filter(Boolean)
    : [el].filter(Boolean);
  if (!targets.length) return;
  pushUndo();
  internalWrite = true;
  try {
    targets.forEach((target) => applyAttr(target, name, value));
    syncCurrent();
    if (name === 'data-line-numbers' || name === 'data-trim') refreshPagePreview();
    emit('selection');
  } finally {
    internalWrite = false;
  }
  schedulePanelRefresh();
}

function schedulePanelRefresh() {
  clearTimeout(panelTimer);
  panelTimer = setTimeout(() => {
    if (document.body.contains($('#paneControl'))) renderControl({ force: true });
  }, 350);
}

function togglePageAttr(page, name) {
  const def = DEF.get(name);
  if (pageAttrValue(page, name) !== null) {
    writePageAttr(page, name, null);
    return;
  }
  if (!def) return;
  if (def.type === 'bool') writePageAttr(page, name, '');
  else if (def.def != null) writePageAttr(page, name, String(def.def));
  else locateItem('page', name);
}

function toggleElAttr(el, name) {
  const def = DEF.get(name);
  const target = resolveTarget(el, name);
  const list = liveSelection();
  const setCount = list.filter((node) => {
    const t = resolveTarget(node, name);
    return t && t.hasAttribute(name);
  }).length;
  /* 已全部设置时统一移除，否则统一启用 */
  if (list.length && setCount === list.length) {
    writeElAttr(target, name, null);
    return;
  }
  if (!def) return;
  if (def.type === 'bool') writeElAttr(target, name, '');
  else if (def.def != null) writeElAttr(target, name, String(def.def));
  else locateItem('el', name);
}

function activateChip(cfg) {
  if (!hasFile()) {
    toast('先打开一个 HTML 演示文件', 'err');
    return;
  }
  if (cfg.scope === 'el' || cfg.kind === 'class') {
    const el = selectedElement();
    if (!el && !liveSelection().length) {
      toast('先在画布中选中一个元素，再使用该标记', 'err');
      return;
    }
    if (cfg.kind === 'class') applyRevealClass(cfg.name);
    else toggleElAttr(el, cfg.name);
    return;
  }
  const page = currentPage();
  if (page) togglePageAttr(page, cfg.name);
}

function isPinned(scope, kind, name) {
  return chipCfg.some((c) => c.scope === scope && c.kind === kind && c.name === name);
}

function togglePin(scope, kind, name) {
  const i = chipCfg.findIndex((c) => c.scope === scope && c.kind === kind && c.name === name);
  if (i >= 0) chipCfg.splice(i, 1);
  else chipCfg.push({ scope, kind, name });
  saveChips();
  renderChips();
  renderChipsState();
  renderControl({ force: true });
}

function removeChip(index) {
  if (index < 0 || index >= chipCfg.length) return;
  chipCfg.splice(index, 1);
  saveChips();
  renderChips();
  renderChipsState();
  renderControl({ force: true });
}

function resetChips() {
  chipCfg = DEFAULT_CHIPS.map((c) => ({ ...c }));
  saveChips();
  renderChips();
  renderChipsState();
  renderControl({ force: true });
}

/* ---------------- 面板渲染 ---------------- */

function signature(page, el) {
  const els = liveSelection();
  const elSig = els.length
    ? els.map((node) => ({
      tag: node.tagName,
      cls: Array.from(node.classList).filter((c) => c !== 'is-selected' && c !== 'is-hover').sort(),
      attrs: Array.from(node.attributes).map((a) => [a.name, a.value]).sort((a, b) => (a[0] < b[0] ? -1 : 1)),
    }))
    : (el ? [{ tag: el.tagName }] : null);
  return JSON.stringify({
    id: state.currentId,
    title: page.title,
    attrs: page.attrs || [],
    notes: page.notes || '',
    el: elSig,
  });
}

/* 元素级项的多选状态：值为 null 且 mixed 为 true 表示选中元素取值不一致 */
function itemState(item, ctx) {
  if (item.scope === 'page') return { value: pageAttrValue(ctx.page, item.name), mixed: false };
  return elAttrState(item.name);
}

function rowValue(scope, name) {
  if (scope === 'page') return pageAttrValue(currentPage(), name);
  return elAttrState(name).value;
}

function normOpts(list) {
  return (list || []).map((o) => {
    if (Array.isArray(o)) return { v: String(o[0]), l: String(o[1] == null ? o[0] : o[1]), d: o[2] || '' };
    if (o && typeof o === 'object') return { v: String(o.v), l: String(o.l == null ? o.v : o.l), d: o.d || '' };
    return { v: String(o), l: String(o), d: '' };
  });
}

function litRow(row, value, mixed = false) {
  if (!row) return;
  const on = value !== null;
  row.classList.toggle('on', on);
  row.classList.toggle('mixed', !!mixed && !on);
  const stateEl = row.querySelector('.ctl-state');
  if (stateEl && !/需/.test(stateEl.textContent)) {
    const isBool = row.classList.contains('bool');
    stateEl.textContent = mixed && !on
      ? '多值'
      : on
        ? (isBool ? '已启用' : '已设置')
        : (isBool ? '未启用' : '未设置');
  }
  const remove = row.querySelector('[data-remove]');
  if (remove) remove.disabled = !on;
  row.querySelectorAll('[data-opt]').forEach((btn) => {
    btn.classList.toggle('on', on && btn.getAttribute('data-opt') === String(value));
  });
  const boolBtn = row.querySelector('[data-bool]');
  if (boolBtn) boolBtn.classList.toggle('on', on);
}

function optGrid(item, value, disabled) {
  const cur = value === null ? null : String(value);
  const opts = normOpts(item.options);
  return `<div class="ctl-opts">${opts.map((o) => {
    const on = cur === o.v;
    const isDef = cur === null && item.def != null && String(item.def) === o.v;
    return `<button class="ctl-opt ${on ? 'on' : ''} ${isDef ? 'is-def' : ''}"
      data-opt="${esc(o.v)}" title="${esc(o.d || (isDef ? `${o.l}（默认）` : o.l))}"
      ${disabled ? 'disabled' : ''}>${esc(o.l)}</button>`;
  }).join('')}</div>`;
}

function sliderHtml(item, value, disabled) {
  const min = item.min == null ? 0 : item.min;
  const max = item.max == null ? 100 : item.max;
  const step = item.step == null ? 1 : item.step;
  const num = value === null ? null : Number(value);
  const base = Number.isFinite(num) ? num : (item.def == null ? min : item.def);
  const quick = (item.quick || []).map(([label, v]) => `<button data-set-quick="${esc(v)}">${esc(label)}</button>`).join('');
  return `<div class="ctl-slider">
    <input class="ctl-range" type="range" data-range min="${min}" max="${max}" step="${step}"
      value="${base}" ${disabled ? 'disabled' : ''}>
    <input class="ctl-slider-num" type="number" data-range-num min="${min}" max="${max}" step="${step}"
      value="${Number.isFinite(num) ? num : ''}" placeholder="${item.def == null ? '' : item.def}"
      ${disabled ? 'disabled' : ''}>
    ${item.unit ? `<span class="ctl-unit">${esc(item.unit)}</span>` : ''}
  </div>
  ${quick ? `<div class="ctl-quick">${quick}</div>` : ''}`;
}

function boolHtml(value, disabled) {
  const on = value !== null;
  return `<div class="ctl-opts"><button class="ctl-opt ${on ? 'on' : ''}" data-bool ${disabled ? 'disabled' : ''}>启用</button></div>`;
}

function mixedHint(mixed) {
  return mixed
    ? '<div class="ctl-g-hint">选中元素取值不一致 · 任意操作会统一写入全部元素</div>'
    : '';
}

function lineNumbersHtml(item, value, disabled) {
  const raw = value === null ? '' : String(value);
  let mode = 'off';
  if (raw) mode = raw.includes('|') ? 'steps' : 'range';
  if (raw === 'true') mode = 'all';
  const rangeVal = mode === 'range' ? raw : '';
  const stepsVal = mode === 'steps' ? raw : '';
  const modeBtn = (m, label) => `<button class="ctl-opt ${mode === m ? 'on' : ''}" data-ln-mode="${m}">${label}</button>`;
  const dis = disabled ? ' disabled' : '';
  return `<div class="ctl-ln">
    <div class="ctl-opts">
      ${modeBtn('off', '关闭')}
      ${modeBtn('all', '全部行号')}
      ${modeBtn('range', '静态高亮')}
      ${modeBtn('steps', '分步高亮')}
    </div>
    <div class="ctl-ln-row" data-ln-row="range" ${mode === 'range' ? '' : 'hidden'}>
      <input class="ctl-input" data-ln-range value="${esc(rangeVal)}" placeholder="如 1,3-5"${dis}>
      <div class="ctl-quick">
        <button data-ln-quick="1">1</button>
        <button data-ln-quick="1-3">1-3</button>
        <button data-ln-quick="1,3-5">1,3-5</button>
      </div>
    </div>
    <div class="ctl-ln-row" data-ln-row="steps" ${mode === 'steps' ? '' : 'hidden'}>
      <input class="ctl-input" data-ln-steps value="${esc(stepsVal)}" placeholder="如 1|2-3|4"${dis}>
      <div class="ctl-quick">
        <button data-ln-quick="|1|2|3">逐行</button>
        <button data-ln-quick="|1-2|3-4">两行一步</button>
        <button data-ln-quick="|1|2-3|4">自定义</button>
      </div>
    </div>
    <div class="ctl-g-hint">${mode === 'steps' ? '每一步高亮一组行；会自动补上演示引擎需要的前导 |' : '建议选中代码块（pre &gt; code）后使用'}</div>
  </div>`;
}

function itemInput(item, value, disabled, mixed = false) {
  if (item.type === 'bool') return boolHtml(value, disabled) + mixedHint(mixed);
  if (item.type === 'options') return optGrid(item, value, disabled) + mixedHint(mixed);
  if (item.type === 'slider') return sliderHtml(item, value, disabled) + mixedHint(mixed);
  if (item.type === 'linenumbers') return lineNumbersHtml(item, value, disabled) + mixedHint(mixed);
  const dis = disabled ? ' disabled' : '';
  const quick = item.list
    ? `<div class="ctl-quick">${item.list.map((v) => `<button data-quick="${esc(v)}">${esc(v)}</button>`).join('')}</div>`
    : '';
  const ph = mixed ? '多值' : (item.ph || (item.def != null ? String(item.def) : '输入值'));
  return `<input class="ctl-input" data-set type="text" value="${value === null ? '' : esc(value)}"
    placeholder="${esc(ph)}"${dis}>${quick}${mixedHint(mixed)}`;
}

function rowHead(item, meta) {
  const { set, stateText, disabled, pinned } = meta;
  return `<div class="ctl-row-head">
    <span class="ctl-name" title="${esc(item.name)}">${esc(item.label || item.name)}</span>
    ${item.badge ? `<span class="ctl-badge">${esc(item.badge)}</span>` : ''}
    <span class="ctl-state">${stateText}</span>
    <div class="ctl-row-tools">
      <button class="ctl-icon ${pinned ? 'on' : ''}" data-pin title="固定到顶部标记栏">${icon('pin', 'sm')}</button>
      <button class="ctl-icon danger" data-remove title="移除该标记" ${set && !disabled ? '' : 'disabled'}>${icon('x', 'sm')}</button>
    </div>
  </div>`;
}

function transitionLabel(name) {
  return TRANSITION_LABEL.get(name) || '无';
}

function transitionRow(item, ctx, meta) {
  const parsed = parseTransitionValue(meta.value);
  const cell = (side, label) => `<div class="ctl-split-col">
    <span class="ctl-split-label">${label}</span>
    <div class="ctl-opts">${TRANSITION_OPTS.map(([v, l]) => {
      const on = (side === 'in' ? parsed.inName : parsed.outName) === v;
      return `<button class="ctl-opt ${on ? 'on' : ''}" data-transition-side="${side}" data-opt-val="${v}"
        title="${esc(l)}" ${meta.disabled ? 'disabled' : ''}>${esc(l)}</button>`;
    }).join('')}</div>
  </div>`;
  return `<div class="ctl-row ${meta.set ? 'on' : ''} ${meta.disabled ? 'disabled' : ''}"
      data-name="${esc(item.name)}" data-scope="${item.scope}">
    ${rowHead(item, meta)}
    <div class="ctl-split">${cell('in', '进入')}${cell('out', '退出')}</div>
    <div class="ctl-g-hint">
      ${meta.value === null
      ? '未设置 · 跟随全局转场'
      : `当前：进入 ${transitionLabel(parsed.inName)} · 退出 ${transitionLabel(parsed.outName)}`}
    </div>
    <div class="ctl-desc">${esc(item.desc || '')}</div>
  </div>`;
}

function markerRow(item, ctx) {
  const elScope = item.scope === 'el';
  const needsFrag = item.name === 'data-fragment-index'
    && !liveSelection().some((node) => node.classList.contains('fragment'));
  const disabled = (elScope && !ctx.el) || needsFrag;
  const st = itemState(item, ctx);
  const value = st.value;
  const set = value !== null;
  const mixed = elScope && st.mixed;
  const pinned = isPinned(item.scope, 'attr', item.name);
  const isBool = item.type === 'bool';
  const stateText = elScope && !ctx.el
    ? '需选中元素'
    : needsFrag
      ? '需先启用「分步出现」'
      : mixed
        ? '多值'
        : isBool
          ? (set ? '已启用' : '未启用')
          : set ? '已设置' : '未设置';
  const meta = { set, disabled, pinned, stateText, value, mixed };
  if (item.type === 'transition') return transitionRow(item, ctx, meta);
  return `<div class="ctl-row ${set ? 'on' : ''} ${isBool ? 'bool' : ''} ${disabled ? 'disabled' : ''} ${mixed ? 'mixed' : ''}"
      data-name="${esc(item.name)}" data-scope="${item.scope}" ${isBool ? 'data-bool-row' : ''}>
    ${rowHead(item, meta)}
    ${itemInput(item, value, disabled, mixed)}
    <div class="ctl-desc">${esc(item.desc || '')}</div>
  </div>`;
}

function classRow(name, desc, ctx) {
  const hit = CLASS_MAP.get(name);
  const label = hit ? hit.label : name;
  const st = classState(name);
  const disabled = !ctx.el;
  const pinned = isPinned('el', 'class', name);
  const stateText = st.mixed ? '部分选中' : st.on ? '已启用' : '未启用';
  return `<div class="ctl-cls-row ${st.on ? 'on' : ''} ${st.mixed ? 'mixed' : ''} ${disabled ? 'disabled' : ''}"
      data-name="${esc(name)}" data-scope="el" data-kind="class">
    <button class="ctl-cls ${st.on || st.mixed ? 'on' : ''}" data-class="${esc(name)}" title="${esc(`${name} · ${stateText}`)}"${disabled ? ' disabled' : ''}>${esc(label)}</button>
    <span class="ctl-cls-desc">${esc(st.mixed ? `${stateText} · 点击统一启用` : desc)}</span>
    <button class="ctl-icon ${pinned ? 'on' : ''}" data-pin title="固定到顶部标记栏">${icon('pin', 'sm')}</button>
  </div>`;
}

function animGrid(ctx) {
  const el = ctx.el;
  const disabled = !el;
  const hasBase = liveSelection().some((node) => node.classList.contains('fragment'));
  const cells = FRAGMENT_CLASSES.map(([name, desc, label]) => {
    const st = classState(name);
    const pinned = isPinned('el', 'class', name);
    return `<div class="ctl-anim ${st.on ? 'on' : ''} ${st.mixed ? 'mixed' : ''} ${disabled ? 'disabled' : ''}"
        data-anim="${esc(name)}" title="${esc(`${label} · ${name} · ${desc}`)}">
      <span class="ctl-anim-name">${esc(label)}</span>
      <button class="ctl-icon ${pinned ? 'on' : ''}" data-pin data-scope="el"
        data-kind="class" data-name="${esc(name)}" title="固定到顶部标记栏">${icon('pin', 'sm')}</button>
    </div>`;
  }).join('');
  return `<div class="ctl-anim-wrap">
    <div class="ctl-anim-grid">${cells}</div>
    <div class="ctl-g-hint">${hasBase ? '已启用分步出现 · 动画单选，再次点击取消' : '未启用分步出现 · 点击动画会自动补上基础类'}</div>
  </div>`;
}

/* ---------------- 背景编辑器 ---------------- */

function stripUrl(raw) {
  return String(raw || '').trim()
    .replace(/^url\(\s*["']?/i, '')
    .replace(/["']?\s*\)$/i, '');
}

function firstUrl(raw) {
  return stripUrl(raw).split(',')[0].trim();
}

function shorthandColor(raw) {
  const m = String(raw || '').trim().match(/^(#[0-9a-f]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\))/i);
  return m ? m[1] : '';
}

function bgTypeOfShorthand(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'none';
  if (/gradient\(/i.test(s)) return 'gradient';
  if (VIDEO_RE.test(s)) return 'video';
  if (/^(#|rgb|hsl)/i.test(s)) return 'color';
  if (IMAGE_RE.test(s) || /^(https?:|data:|file:|\.{0,2}\/)/i.test(s)) return 'image';
  return 'color';
}

function detectBgType(page) {
  const attrs = pageAttrsMap(page);
  if (attrs['data-background-video']) return 'video';
  if (attrs['data-background-iframe']) return 'iframe';
  if (attrs['data-background-image']) return 'image';
  if (attrs['data-background-gradient']) return 'gradient';
  if (attrs['data-background-color']) return 'color';
  return bgTypeOfShorthand(attrs['data-background']);
}

function hex6(value, fallback) {
  const parsed = parseColor(value);
  return parsed ? toHex(parsed) : fallback;
}

function themeMain() {
  return themeColors()[0] || themeBaseColor() || '#1f6feb';
}

function themeDark() {
  return mixColor(themeMain(), '#0f172a', 0.72);
}

function isRelativeUrl(url) {
  const s = String(url || '').trim();
  if (!s) return false;
  if (/^(https?:|data:|blob:|file:|about:|#)/i.test(s)) return false;
  return !/^[a-z][a-z0-9+.-]*:/i.test(s);
}

function relPathHint(url) {
  if (!isRelativeUrl(firstUrl(url))) return '';
  return `<div class="ctl-bg-note">
    <span>相对路径无法在编辑器内加载预览；导出或直接打开 HTML 时，会按文件所在目录解析</span>
  </div>`;
}

function parseGradient(raw) {
  const s = String(raw || '').trim();
  if (!s || !/gradient\(/i.test(s)) return null;
  const radial = /radial-gradient/i.test(s);
  const angleMatch = s.match(/(-?[\d.]+)deg/i);
  const colors = s.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)/gi) || [];
  return {
    mode: radial ? 'radial' : 'linear',
    angle: angleMatch ? ((Math.round(Number(angleMatch[1])) % 360) + 360) % 360 : 135,
    from: hex6(colors[0], themeMain()),
    to: hex6(colors[1] || colors[0], themeDark()),
  };
}

function gradientCss(p) {
  return p.mode === 'radial'
    ? `radial-gradient(circle at center, ${p.from}, ${p.to})`
    : `linear-gradient(${p.angle}deg, ${p.from}, ${p.to})`;
}

function bgSub(kind, label, opts, current) {
  return `<div class="ctl-bg-sub">
    <span class="ctl-bg-label">${label}</span>
    <div class="ctl-opts">${opts.map(([v, l]) => `<button class="ctl-opt ${current === v ? 'on' : ''}"
      data-bg-opt="${kind}" data-val="${esc(v)}" title="${esc(v)}">${esc(l)}</button>`).join('')}</div>
  </div>`;
}

function bgPosGrid(current) {
  return `<div class="ctl-bg-sub">
    <span class="ctl-bg-label">位置</span>
    <div class="ctl-bg-grid">${BG_POS_OPTS.map(([v, l]) => `<button class="ctl-opt ${current === v ? 'on' : ''}"
      data-bg-opt="position" data-val="${esc(v)}" title="${esc(v)}">${l}</button>`).join('')}</div>
  </div>`;
}

function bgOpacityRow(attrs) {
  const raw = attrs['data-background-opacity'];
  const has = raw != null && String(raw).trim() !== '';
  const n = Number(raw);
  const val = has && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5;
  return `<div class="ctl-bg-sub">
    <span class="ctl-bg-label">透明度</span>
    <input class="ctl-range" type="range" min="0" max="1" step="0.05" value="${val}" data-bg-opacity>
    <span class="ctl-slider-num mono" data-bg-opacity-out>${has ? val : '默认'}</span>
  </div>`;
}

function bgColorBody(page) {
  const attrs = pageAttrsMap(page);
  const active = attrs['data-background-color'] || shorthandColor(attrs['data-background']) || '';
  return `<div class="ctl-bg-preview" style="background:${active ? esc(active) : 'transparent'}"></div>
    ${paletteHtml({ colors: themeColors(), active, scope: 'bg' })}
    <div class="ctl-g-hint">点击色块立即生效；主题色自动取自当前演示文件</div>`;
}

function bgGradientBody(page) {
  const attrs = pageAttrsMap(page);
  const p = parseGradient(attrs['data-background-gradient']) || {
    mode: 'linear', angle: 135, from: themeMain(), to: themeDark(),
  };
  return `<div class="ctl-bg-grad-preview" data-grad-preview style="background:${esc(gradientCss(p))}"></div>
    <div class="ctl-bg-line">
      <div class="ctl-opts">
        <button class="ctl-opt ${p.mode === 'linear' ? 'on' : ''}" data-grad-mode="linear">线性</button>
        <button class="ctl-opt ${p.mode === 'radial' ? 'on' : ''}" data-grad-mode="radial">径向</button>
      </div>
    </div>
    <div class="ctl-bg-line" data-grad-angle-row ${p.mode === 'radial' ? 'hidden' : ''}>
      <input class="ctl-range" type="range" min="0" max="360" step="5" value="${p.angle}" data-grad-angle>
      <span class="ctl-slider-num mono" data-grad-angle-out>${p.angle}°</span>
    </div>
    <div class="ctl-bg-line">
      <label class="ctl-bg-color"><input type="color" value="${p.from}" data-grad-from><span>起点</span></label>
      <label class="ctl-bg-color"><input type="color" value="${p.to}" data-grad-to><span>终点</span></label>
      <button class="mini-btn primary" data-bg-apply="gradient">应用渐变</button>
    </div>`;
}

function bgImageBody(page) {
  const attrs = pageAttrsMap(page);
  const url = stripUrl(attrs['data-background-image']);
  const thumb = url && !isRelativeUrl(firstUrl(url))
    ? `<img class="ctl-bg-thumb" src="${esc(firstUrl(url))}" alt="背景预览" loading="lazy">`
    : '';
  return `<div class="ctl-bg-line">
      <input class="ctl-input" data-bg-url="image" value="${esc(url)}" placeholder="图片地址，多张用逗号分隔">
      <button class="mini-btn primary" data-bg-apply="image">应用</button>
    </div>
    ${relPathHint(url)}
    ${thumb}
    ${bgSub('size', '尺寸', BG_SIZE_OPTS, attrs['data-background-size'] || '')}
    ${bgPosGrid(attrs['data-background-position'] || '')}
    ${bgSub('repeat', '平铺', BG_REPEAT_OPTS, attrs['data-background-repeat'] || '')}
    ${bgOpacityRow(attrs)}`;
}

function bgVideoBody(page) {
  const attrs = pageAttrsMap(page);
  const url = attrs['data-background-video'] || '';
  const loop = attrs['data-background-video-loop'] != null;
  const muted = attrs['data-background-video-muted'] != null;
  return `<div class="ctl-bg-line">
      <input class="ctl-input" data-bg-url="video" value="${esc(firstUrl(url))}" placeholder="mp4 / webm 地址">
      <button class="mini-btn primary" data-bg-apply="video">应用</button>
    </div>
    ${relPathHint(url)}
    ${url && !isRelativeUrl(firstUrl(url))
    ? `<video class="ctl-bg-thumb" src="${esc(firstUrl(url))}" muted playsinline preload="metadata"></video>`
    : '<div class="ctl-bg-empty">填写视频地址后生效</div>'}
    <div class="ctl-bg-line">
      <div class="ctl-opts">
        <button class="ctl-opt ${loop ? 'on' : ''}" data-bg-flag="data-background-video-loop">循环</button>
        <button class="ctl-opt ${muted ? 'on' : ''}" data-bg-flag="data-background-video-muted">静音</button>
      </div>
    </div>
    ${bgOpacityRow(attrs)}`;
}

function bgIframeBody(page) {
  const attrs = pageAttrsMap(page);
  const url = attrs['data-background-iframe'] || '';
  const interactive = attrs['data-background-interactive'] != null;
  return `<div class="ctl-bg-line">
      <input class="ctl-input" data-bg-url="iframe" value="${esc(url)}" placeholder="https://…">
      <button class="mini-btn primary" data-bg-apply="iframe">应用</button>
    </div>
    ${relPathHint(url)}
    ${url && !isRelativeUrl(url)
    ? `<iframe class="ctl-bg-frame" src="${esc(url)}" loading="lazy" tabindex="-1" title="网页背景预览"></iframe>`
    : '<div class="ctl-bg-empty">填写网页地址后生效</div>'}
    <div class="ctl-bg-line">
      <div class="ctl-opts">
        <button class="ctl-opt ${interactive ? 'on' : ''}" data-bg-flag="data-background-interactive">允许交互</button>
      </div>
    </div>
    ${bgOpacityRow(attrs)}`;
}

function backgroundEditor(page) {
  const attrs = pageAttrsMap(page);
  const detected = detectBgType(page);
  const type = bgView.get(page.id) || detected;
  const seg = BG_TYPES.map(([v, l]) => `<button class="ctl-opt ${type === v ? 'on' : ''}"
    data-bg-type="${v}">${l}</button>`).join('');
  let body = '<div class="ctl-bg-empty">未设置背景 · 点选上方类型即启用默认效果</div>';
  if (type === 'color') body = bgColorBody(page);
  else if (type === 'gradient') body = bgGradientBody(page);
  else if (type === 'image') body = bgImageBody(page);
  else if (type === 'video') body = bgVideoBody(page);
  else if (type === 'iframe') body = bgIframeBody(page);
  const shorthand = String(attrs['data-background'] || '').trim();
  const legacy = shorthand
    ? `<div class="ctl-bg-note">
        <span>当前使用简写 <code>${esc(shorthand)}</code></span>
        <button class="mini-btn" data-bg-split>转换为细分项</button>
      </div>`
    : '';
  return `<div class="ctl-bg" data-bg data-bg-current="${type}">
    ${legacy}
    <div class="ctl-opts">${seg}</div>
    <div class="ctl-bg-body">${body}</div>
  </div>`;
}

function writeBg(page, type, entries) {
  if (!page) return;
  const keep = new Set(BG_ATTRS[type] || []);
  const pairs = [];
  BG_ALL.forEach((name) => {
    if (name !== 'data-background' && !keep.has(name)) pairs.push([name, null]);
  });
  pairs.push(['data-background', null]);
  entries.forEach((entry) => pairs.push(entry));
  writePageAttrs(page, pairs);
  bgView.set(page.id, type);
}

function splitBgShorthand() {
  const page = currentPage();
  if (!page) return;
  const shorthand = String(pageAttrValue(page, 'data-background') || '').trim();
  if (!shorthand) return;
  const type = bgTypeOfShorthand(shorthand);
  const attr = {
    color: ['data-background-color', shorthand],
    gradient: ['data-background-gradient', shorthand],
    image: ['data-background-image', stripUrl(shorthand)],
    video: ['data-background-video', shorthand],
  }[type] || ['data-background-color', shorthand];
  writePageAttrs(page, [['data-background', null], attr]);
  bgView.set(page.id, type);
}

/* ---------------- 分组渲染 ---------------- */

function groupHtml(group, ctx) {
  const items = group.items || [];
  const classes = group.classes || [];
  const isFrag = group.id === 'fragment';
  const isBg = !!group.bgEditor;
  const disabled = !!group.requiresEl && !ctx.el;
  let total = items.length + classes.length + (isFrag ? 1 : 0) + (isBg ? 1 : 0);
  let applied = 0;
  items.forEach((it) => { if (itemState(it, ctx).value !== null) applied++; });
  classes.forEach(([name]) => { if (classState(name).on) applied++; });
  if (isFrag && classState('fragment').on) applied++;
  if (isBg && detectBgType(ctx.page) !== 'none') applied++;

  const pinCount = [...items.map((it) => isPinned(it.scope, 'attr', it.name)),
    ...classes.map(([name]) => isPinned('el', 'class', name)),
    ...(isFrag ? [isPinned('el', 'class', 'fragment')] : [])].filter(Boolean).length;
  const count = disabled ? '—' : `${applied}/${total}`;
  const open = openGroups.has(group.id);
  const hint = group.note
    ? `<div class="ctl-g-hint">${esc(group.note)}</div>`
    : '';
  const bodyRows = isFrag
    ? [classRow('fragment', '基础类：启用后元素按步骤出现', ctx), animGrid(ctx)]
    : classes.map(([name, desc]) => classRow(name, desc, ctx));
  const rows = [
    ...bodyRows,
    ...(isBg ? [backgroundEditor(ctx.page)] : []),
    ...items.map((it) => markerRow(it, ctx)),
  ].join('');

  return `<details class="ctl-group ${disabled ? 'disabled' : ''}" data-group="${group.id}" ${open ? 'open' : ''}>
    <summary>
      <span class="ctl-g-title">${esc(group.title)}</span>
      <span class="ctl-tag ${group.scope === 'page' ? 'page' : 'el'}">${group.scope === 'page' ? '页面' : '元素'}</span>
      <span class="ctl-g-count">${count}</span>
      ${pinCount ? `<span class="ctl-g-pin" title="已固定 ${pinCount} 项">★${pinCount}</span>` : ''}
    </summary>
    ${hint}
    <div class="ctl-rows">${rows}</div>
  </details>`;
}

export function renderControl({ force = false } = {}) {
  const pane = $('#paneControl');
  if (!pane) return;
  if (internalWrite) {
    renderChipsState();
    return;
  }
  if (!hasFile()) {
    lastSignature = '';
    pane.innerHTML = '<div class="empty-rule">打开文件后，这里显示 reveal 原生标记控制面板。</div>';
    renderChipsState();
    return;
  }
  const page = currentPage();
  if (!page) {
    lastSignature = '';
    pane.innerHTML = '<div class="empty-rule">没有选中页面。</div>';
    renderChipsState();
    return;
  }
  const el = selectedElement();
  const sig = signature(page, el);
  if (!force && sig === lastSignature) {
    renderChipsState();
    return;
  }
  lastSignature = sig;

  const keepTop = pane.scrollTop;
  const groups = GROUPS.map((g) => groupHtml(g, { page, el })).join('');
  pane.innerHTML = `<div class="ctl-groups">${groups}</div>
    <div class="ctl-foot">
      <button class="mini-btn" data-act="reset-chips">恢复默认标记</button>
      <span class="ctl-foot-note">顶部固定标记保存在本机浏览器</span>
    </div>`;
  pane.scrollTop = keepTop;
  renderChipsState();
}

/* ---------------- 定位 / 高亮 ---------------- */

function locateItem(scope, name) {
  if (openControlHook) openControlHook();
  renderControl({ force: true });
  requestAnimationFrame(() => {
    const row = document.querySelector(`#paneControl [data-scope="${scope}"][data-name="${name}"]`);
    if (!row) {
      toast('该项在当前页面不适用', 'err');
      return;
    }
    row.classList.add('focus');
    row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const input = row.querySelector('[data-set]:not([disabled])');
    if (input) {
      try { input.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
    }
    setTimeout(() => row.classList.remove('focus'), 1800);
  });
}

/* ---------------- 事件绑定 ---------------- */

function commitValue(row, value) {
  if (!row) return;
  const name = row.getAttribute('data-name');
  const scope = row.getAttribute('data-scope');
  if (scope === 'page') {
    const page = currentPage();
    if (page) writePageAttr(page, name, value);
    return;
  }
  const el = selectedElement();
  if (el || liveSelection().length) writeElAttr(el, name, value);
}

function onPaneClick(e) {
  const pin = e.target.closest('[data-pin]');
  if (pin) {
    const row = pin.closest('[data-name]');
    if (!row) return;
    const scope = row.getAttribute('data-scope');
    const kind = row.getAttribute('data-kind') === 'class' ? 'class' : 'attr';
    togglePin(scope, kind, row.getAttribute('data-name'));
    return;
  }

  const remove = e.target.closest('[data-remove]');
  if (remove) {
    const row = remove.closest('.ctl-row');
    if (row) {
      litRow(row, null);
      commitValue(row, null);
    }
    return;
  }

  const anim = e.target.closest('[data-anim]');
  if (anim) {
    if (!selectedElement()) {
      toast('先在画布中选中一个元素，再应用分步动画', 'err');
      return;
    }
    applyFragmentAnimation(anim.getAttribute('data-anim'));
    return;
  }

  const clsRow = e.target.closest('.ctl-cls-row[data-kind="class"]');
  if (clsRow) {
    if (!selectedElement()) {
      toast('先在画布中选中一个元素，再应用标记', 'err');
      return;
    }
    if (clsRow.classList.contains('disabled')) return;
    applyRevealClass(clsRow.getAttribute('data-name'));
    return;
  }

  const side = e.target.closest('[data-transition-side]');
  if (side) {
    const row = side.closest('.ctl-row');
    const page = currentPage();
    if (!row || !page) return;
    const parsed = parseTransitionValue(pageAttrValue(page, 'data-transition'));
    let inName = parsed.inName || 'none';
    let outName = parsed.outName || 'none';
    const dir = side.getAttribute('data-transition-side');
    const val = side.getAttribute('data-opt-val');
    if (dir === 'in') inName = inName === val ? 'none' : val;
    else outName = outName === val ? 'none' : val;
    row.querySelectorAll('[data-transition-side]').forEach((btn) => {
      const d = btn.getAttribute('data-transition-side');
      const v = btn.getAttribute('data-opt-val');
      btn.classList.toggle('on', (d === 'in' ? inName : outName) === v);
    });
    const next = composeTransition(inName, outName);
    litRow(row, next);
    commitValue(row, next);
    return;
  }

  const opt = e.target.closest('[data-opt]');
  if (opt) {
    const row = opt.closest('.ctl-row');
    if (!row) return;
    const name = row.getAttribute('data-name');
    const cur = rowValue(row.getAttribute('data-scope'), name);
    const val = opt.getAttribute('data-opt');
    const next = cur !== null && String(cur) === val ? null : val;
    litRow(row, next);
    commitValue(row, next);
    return;
  }

  const boolRow = e.target.closest('.ctl-row.bool[data-bool-row]');
  if (boolRow) {
    if (boolRow.classList.contains('disabled')) return;
    const on = boolRow.classList.contains('on');
    const next = on ? null : '';
    litRow(boolRow, next);
    commitValue(boolRow, next);
    return;
  }

  const setQuick = e.target.closest('[data-set-quick]');
  if (setQuick) {
    const row = setQuick.closest('.ctl-row');
    if (!row) return;
    const val = setQuick.getAttribute('data-set-quick');
    const range = row.querySelector('[data-range]');
    const num = row.querySelector('[data-range-num]');
    if (range) range.value = val;
    if (num) num.value = val;
    litRow(row, val);
    commitValue(row, val);
    return;
  }

  const lnMode = e.target.closest('[data-ln-mode]');
  if (lnMode) {
    const row = lnMode.closest('.ctl-row');
    if (!row) return;
    const mode = lnMode.getAttribute('data-ln-mode');
    const cur = rowValue('el', 'data-line-numbers');
    let next = null;
    if (mode === 'all') next = 'true';
    else if (mode === 'range') next = cur && cur !== 'true' && !String(cur).includes('|') ? cur : '1';
    else if (mode === 'steps') next = cur && String(cur).includes('|') ? cur : '|1|2';
    row.querySelectorAll('[data-ln-mode]').forEach((btn) => {
      btn.classList.toggle('on', btn === lnMode && mode !== 'off');
    });
    row.querySelectorAll('[data-ln-row]').forEach((el) => {
      el.hidden = el.getAttribute('data-ln-row') !== mode;
    });
    litRow(row, next);
    commitValue(row, next);
    return;
  }

  const lnQuick = e.target.closest('[data-ln-quick]');
  if (lnQuick) {
    const row = lnQuick.closest('.ctl-row');
    if (!row) return;
    const val = lnQuick.getAttribute('data-ln-quick');
    litRow(row, val);
    commitValue(row, val);
    return;
  }

  const quick = e.target.closest('[data-quick]');
  if (quick) {
    const row = quick.closest('.ctl-row');
    const input = row && row.querySelector('[data-set]');
    if (input) {
      input.value = quick.getAttribute('data-quick');
      litRow(row, input.value);
      commitValue(row, input.value);
    }
    return;
  }

  const bgType = e.target.closest('[data-bg-type]');
  if (bgType) {
    const page = currentPage();
    if (!page) return;
    const type = bgType.getAttribute('data-bg-type');
    const current = detectBgType(page);
    if (type === 'none') {
      writeBg(page, 'none', []);
      renderControl({ force: true });
      return;
    }
    if (type === 'color') {
      bgView.set(page.id, 'color');
      if (current === 'color') renderControl({ force: true });
      else {
        writeBg(page, 'color', [['data-background-color', themeMain()]]);
        renderControl({ force: true });
      }
      return;
    }
    if (type === 'gradient') {
      bgView.set(page.id, 'gradient');
      if (current === 'gradient') {
        renderControl({ force: true });
      } else {
        writeBg(page, 'gradient', [[
          'data-background-gradient',
          gradientCss({ mode: 'linear', angle: 135, from: themeMain(), to: themeDark() }),
        ]]);
        renderControl({ force: true });
      }
      return;
    }
    bgView.set(page.id, type);
    renderControl({ force: true });
    requestAnimationFrame(() => {
      const input = document.querySelector(`#paneControl [data-bg-url="${type}"]`);
      if (input) {
        try {
          input.focus({ preventScroll: true });
          input.select();
        } catch (err) { /* ignore */ }
      }
    });
    toast('粘贴地址后点「应用」即可生效', 'ok');
    return;
  }

  const bgSplit = e.target.closest('[data-bg-split]');
  if (bgSplit) {
    splitBgShorthand();
    return;
  }

  const swatchBtn = e.target.closest('[data-bg] [data-color]');
  if (swatchBtn) {
    const page = currentPage();
    const color = swatchBtn.getAttribute('data-color');
    if (!page || !color) return;
    const hex = toHex(parseColor(color) || { r: 0, g: 0, b: 0 });
    writeBg(page, 'color', [['data-background-color', hex]]);
    pushRecent(hex);
    const bgRoot = swatchBtn.closest('[data-bg]');
    const preview = bgRoot && bgRoot.querySelector('.ctl-bg-preview');
    if (preview) preview.style.background = hex;
    if (bgRoot) {
      bgRoot.querySelectorAll('[data-color]').forEach((btn) => btn.classList.toggle('on', btn === swatchBtn));
    }
    return;
  }

  const palApply = e.target.closest('[data-bg] [data-pal-apply]');
  if (palApply) {
    const palRoot = palApply.closest('.pal');
    const hexInput = palRoot && palRoot.querySelector('[data-pal-hex]');
    const picker = palRoot && palRoot.querySelector('[data-pal-picker]');
    const raw = (hexInput && hexInput.value.trim()) || (picker && picker.value);
    const parsed = parseColor(raw);
    if (!parsed) {
      toast('颜色格式无效，请输入 #RRGGBB', 'err');
      return;
    }
    applyBgPaletteColor(toHex(parsed));
    return;
  }

  const palReset = e.target.closest('[data-bg] [data-pal-reset]');
  if (palReset) {
    const page = currentPage();
    if (!page) return;
    writePageAttrs(page, [['data-background-color', null], ['data-background', null]]);
    bgView.set(page.id, 'color');
    return;
  }

  const bgOpt = e.target.closest('[data-bg-opt]');
  if (bgOpt) {
    const page = currentPage();
    if (!page) return;
    const kind = bgOpt.getAttribute('data-bg-opt');
    const name = {
      size: 'data-background-size',
      position: 'data-background-position',
      repeat: 'data-background-repeat',
    }[kind];
    if (!name) return;
    const val = bgOpt.getAttribute('data-val');
    const cur = pageAttrValue(page, name);
    const next = cur === val ? null : val;
    writePageAttrs(page, [[name, next]]);
    const bgRoot = bgOpt.closest('[data-bg]');
    if (bgRoot) {
      bgRoot.querySelectorAll(`[data-bg-opt="${kind}"]`).forEach((btn) => {
        btn.classList.toggle('on', btn === bgOpt && next !== null);
      });
    }
    return;
  }

  const bgFlag = e.target.closest('[data-bg-flag]');
  if (bgFlag) {
    const page = currentPage();
    const name = bgFlag.getAttribute('data-bg-flag');
    if (!page || !name) return;
    const on = pageAttrValue(page, name) !== null;
    writePageAttrs(page, [[name, on ? null : '']]);
    bgFlag.classList.toggle('on', !on);
    return;
  }

  const bgApply = e.target.closest('[data-bg-apply]');
  if (bgApply) {
    const kind = bgApply.getAttribute('data-bg-apply');
    if (kind === 'gradient') applyGradient();
    else applyBgUrl(kind);
    return;
  }

  const gradMode = e.target.closest('[data-grad-mode]');
  if (gradMode) {
    const bgRoot = gradMode.closest('[data-bg]');
    if (!bgRoot) return;
    const mode = gradMode.getAttribute('data-grad-mode');
    bgRoot.querySelectorAll('[data-grad-mode]').forEach((btn) => btn.classList.toggle('on', btn === gradMode));
    const angleRow = bgRoot.querySelector('[data-grad-angle-row]');
    if (angleRow) angleRow.hidden = mode === 'radial';
    const preview = bgRoot.querySelector('[data-grad-preview]');
    if (preview) preview.style.background = gradientCss(currentGradient(bgRoot));
    return;
  }

  const reset = e.target.closest('[data-act="reset-chips"]');
  if (reset) resetChips();
}

function applyBgUrl(kind) {
  const page = currentPage();
  if (!page) return;
  const input = $(`#paneControl [data-bg-url="${kind}"]`);
  const url = input ? input.value.trim() : '';
  if (!url) {
    toast('先填写地址，再应用背景', 'err');
    return;
  }
  const attr = {
    image: 'data-background-image',
    video: 'data-background-video',
    iframe: 'data-background-iframe',
  }[kind];
  if (!attr) return;
  writeBg(page, kind, [[attr, url]]);
}

function currentGradient(bgRoot) {
  const modeBtn = bgRoot.querySelector('[data-grad-mode].on');
  const angleInput = bgRoot.querySelector('[data-grad-angle]');
  const fromInput = bgRoot.querySelector('[data-grad-from]');
  const toInput = bgRoot.querySelector('[data-grad-to]');
  return {
    mode: modeBtn ? modeBtn.getAttribute('data-grad-mode') : 'linear',
    angle: angleInput ? Number(angleInput.value) || 0 : 135,
    from: fromInput ? fromInput.value : '#1f6feb',
    to: toInput ? toInput.value : '#0f172a',
  };
}

function applyGradient() {
  const page = currentPage();
  const bgRoot = $('#paneControl [data-bg]');
  if (!page || !bgRoot) return;
  writeBg(page, 'gradient', [['data-background-gradient', gradientCss(currentGradient(bgRoot))]]);
}

function applyBgPaletteColor(color) {
  const page = currentPage();
  const parsed = parseColor(color);
  if (!page || !parsed) return;
  const hex = toHex(parsed);
  writeBg(page, 'color', [['data-background-color', hex]]);
  pushRecent(hex);
}

function onPaneInput(e) {
  const range = e.target.closest('[data-range]');
  if (range) {
    const row = range.closest('.ctl-row');
    const num = row && row.querySelector('[data-range-num]');
    if (num) num.value = range.value;
    return;
  }
  const angle = e.target.closest('[data-grad-angle]');
  if (angle) {
    const bgRoot = angle.closest('[data-bg]');
    if (!bgRoot) return;
    const out = bgRoot.querySelector('[data-grad-angle-out]');
    if (out) out.textContent = `${angle.value}°`;
    const preview = bgRoot.querySelector('[data-grad-preview]');
    if (preview) preview.style.background = gradientCss(currentGradient(bgRoot));
    return;
  }
  const opacity = e.target.closest('[data-bg-opacity]');
  if (opacity) {
    const bgRoot = opacity.closest('[data-bg]');
    if (!bgRoot) return;
    const out = bgRoot.querySelector('[data-bg-opacity-out]');
    if (out) out.textContent = opacity.value;
  }
}

function normalizeSteps(raw) {
  const parts = String(raw || '').split('|').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  return `|${parts.join('|')}`;
}

function onPaneChange(e) {
  const lnRange = e.target.closest('[data-ln-range]');
  if (lnRange) {
    commitValue(lnRange.closest('.ctl-row'), lnRange.value.trim() || null);
    return;
  }
  const lnSteps = e.target.closest('[data-ln-steps]');
  if (lnSteps) {
    commitValue(lnSteps.closest('.ctl-row'), normalizeSteps(lnSteps.value));
    return;
  }
  const range = e.target.closest('[data-range]');
  if (range) {
    commitValue(range.closest('.ctl-row'), range.value);
    return;
  }
  const num = e.target.closest('[data-range-num]');
  if (num) {
    const value = num.value === '' ? null : num.value;
    const rangeEl = num.closest('.ctl-row').querySelector('[data-range]');
    if (rangeEl && value !== null) rangeEl.value = value;
    commitValue(num.closest('.ctl-row'), value);
    return;
  }
  const picker = e.target.closest('[data-pal-picker]');
  if (picker) {
    applyBgPaletteColor(picker.value);
    const hexInput = picker.closest('.pal').querySelector('[data-pal-hex]');
    if (hexInput) hexInput.value = picker.value;
    return;
  }
  const gradColor = e.target.closest('[data-grad-from], [data-grad-to]');
  if (gradColor) {
    const bgRoot = gradColor.closest('[data-bg]');
    const preview = bgRoot && bgRoot.querySelector('[data-grad-preview]');
    if (preview && bgRoot) preview.style.background = gradientCss(currentGradient(bgRoot));
    return;
  }
  const bgOpacity = e.target.closest('[data-bg-opacity]');
  if (bgOpacity) {
    const page = currentPage();
    if (page) writePageAttrs(page, [['data-background-opacity', bgOpacity.value]]);
    return;
  }
  const input = e.target.closest('[data-set]');
  if (!input) return;
  const row = input.closest('.ctl-row');
  if (!row) return;
  let value;
  if (input.type === 'checkbox') value = input.checked ? '' : null;
  else value = input.value === '' ? null : input.value;
  commitValue(row, value);
}

function onPaneKeydown(e) {
  if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
  if (e.target.type === 'checkbox') return;
  e.preventDefault();
  e.target.blur();
}

function onPaneToggle(e) {
  const group = e.target.closest('.ctl-group');
  if (!group) return;
  const id = group.getAttribute('data-group');
  if (!id) return;
  if (group.open) openGroups.add(id);
  else openGroups.delete(id);
}

/* ---------------- 转场解析 ---------------- */

function parseTransitionValue(raw) {
  const parts = String(raw || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return { inName: null, outName: null };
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

function composeTransition(inName, outName) {
  if (inName === 'none' && outName === 'none') return null;
  if (inName === outName) return inName;
  return `${inName}-in ${outName}-out`;
}

/* ---------------- 初始化 ---------------- */

export function initControl({ setSideTab } = {}) {
  openControlHook = typeof setSideTab === 'function' ? () => setSideTab('control') : null;
  chipCfg = loadChips();
  renderChips();

  const chips = $('#revealChips');
  if (chips) {
    chips.addEventListener('click', (e) => {
      const un = e.target.closest('[data-unpin]');
      if (un) {
        e.stopPropagation();
        e.preventDefault();
        removeChip(Number(un.getAttribute('data-unpin')));
        return;
      }
      const chip = e.target.closest('[data-chip]');
      if (!chip) return;
      const cfg = chipCfg[Number(chip.getAttribute('data-chip'))];
      if (cfg) activateChip(cfg);
    });
  }

  const pane = $('#paneControl');
  if (!pane) return;
  pane.addEventListener('click', onPaneClick);
  pane.addEventListener('change', onPaneChange);
  pane.addEventListener('input', onPaneInput);
  pane.addEventListener('keydown', onPaneKeydown);
  pane.addEventListener('toggle', onPaneToggle, true);
}
