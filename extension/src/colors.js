/* 颜色工具：主题色阶、通用色板、最近使用（控制面板背景色 / 格式栏字体色共用） */

const RECENT_KEY = 'revealRecentColors.v1';
const HEX6 = /^#[0-9a-f]{6}$/i;

export const HUES = [
  ['蓝', '#3b82f6'],
  ['青', '#06b6d4'],
  ['绿', '#22c55e'],
  ['黄', '#eab308'],
  ['橙', '#f97316'],
  ['红', '#ef4444'],
  ['紫', '#8b5cf6'],
  ['灰', '#6b7280'],
];

export function parseColor(input) {
  const s = String(input || '').trim();
  if (!s) return null;
  const hex = s.match(/^#([0-9a-f]{3,8})$/i);
  if (hex) {
    let h = hex[1];
    if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
    if (h.length < 6) return null;
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
    };
  }
  const rgb = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i);
  if (rgb) {
    return {
      r: Math.min(255, Math.round(Number(rgb[1]))),
      g: Math.min(255, Math.round(Number(rgb[2]))),
      b: Math.min(255, Math.round(Number(rgb[3]))),
    };
  }
  return null;
}

export function toHex(rgb) {
  if (!rgb) return '';
  const part = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${part(rgb.r)}${part(rgb.g)}${part(rgb.b)}`;
}

export function mixColor(a, b, t) {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca || !cb) return String(a || '');
  return toHex({
    r: ca.r + (cb.r - ca.r) * t,
    g: ca.g + (cb.g - ca.g) * t,
    b: ca.b + (cb.b - ca.b) * t,
  });
}

/* 由基色生成 9 档：4 浅 + 基色 + 4 深 */
export function shadeScale(base) {
  const c = parseColor(base) || { r: 31, g: 111, b: 235 };
  const hex = toHex(c);
  return [
    mixColor(hex, '#ffffff', 0.86),
    mixColor(hex, '#ffffff', 0.7),
    mixColor(hex, '#ffffff', 0.5),
    mixColor(hex, '#ffffff', 0.26),
    hex,
    mixColor(hex, '#000000', 0.16),
    mixColor(hex, '#000000', 0.32),
    mixColor(hex, '#000000', 0.48),
    mixColor(hex, '#000000', 0.64),
  ];
}

export function loadRecent() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter((v) => typeof v === 'string' && HEX6.test(v)).slice(0, 8);
  } catch (err) {
    return [];
  }
}

export function pushRecent(hex) {
  if (!HEX6.test(String(hex || ''))) return;
  const value = String(hex).toLowerCase();
  const list = [value, ...loadRecent().filter((v) => v.toLowerCase() !== value)].slice(0, 8);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list)); } catch (err) { /* ignore */ }
  return list;
}

function swatch(hex, active) {
  const on = String(active || '').toLowerCase() === String(hex).toLowerCase() ? 'on' : '';
  return `<button class="pal-sw ${on}" data-color="${hex}" style="--c:${hex}" title="${hex}"></button>`;
}

function rgbHsl(rgb) {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }
  return { h, s, l };
}

/* 是否适合作为主题色：过滤纯白 / 纯黑 / 灰调 / 透明 */
export function isThemeColor(hex) {
  const rgb = parseColor(hex);
  if (!rgb) return false;
  const { s, l } = rgbHsl(rgb);
  return s >= 0.1 && l > 0.07 && l < 0.94;
}

export function saturationOf(hex) {
  const rgb = parseColor(hex);
  return rgb ? rgbHsl(rgb).s : 0;
}

/* 按色相给主题色命名，如「主题蓝」 */
export function themeHueLabel(hex) {
  const rgb = parseColor(hex);
  if (!rgb) return '主题';
  const { h, s } = rgbHsl(rgb);
  if (s < 0.1) return '主题灰';
  if (h < 15 || h >= 345) return '主题红';
  if (h < 45) return '主题橙';
  if (h < 70) return '主题黄';
  if (h < 160) return '主题绿';
  if (h < 200) return '主题青';
  if (h < 250) return '主题蓝';
  if (h < 290) return '主题紫';
  return '主题粉';
}

function themeRows(colors, active) {
  const seen = new Map();
  return colors.map((hex) => {
    const base = themeHueLabel(hex);
    const n = (seen.get(base) || 0) + 1;
    seen.set(base, n);
    const label = n > 1 ? `${base}${n}` : base;
    return `<div class="pal-row pal-theme-row">
      <span class="pal-label" title="${hex}">${label}</span>
      ${shadeScale(hex).map((c) => swatch(c, active)).join('')}
    </div>`;
  }).join('');
}

/* scope: 'bg'（控制面板背景色）| 'fg'（格式栏字体色）；colors 为主题色列表，全部平铺 */
export function paletteHtml({ colors = [], themeBase = '#1f6feb', active = '', scope = 'fg' } = {}) {
  const theme = (colors && colors.length ? colors : [themeBase]).slice(0, 5);
  const recent = loadRecent();
  const rows = HUES.map(([label, base]) => `<div class="pal-row">
    <span class="pal-label">${label}</span>
    ${shadeScale(base).map((hex) => swatch(hex, active)).join('')}
  </div>`).join('');
  return `<div class="pal" data-pal-scope="${scope}">
    <div class="pal-theme">${themeRows(theme, active)}</div>
    <details class="pal-more">
      <summary>通用色板 · 8 色 × 9 阶</summary>
      <div class="pal-body">${rows}</div>
    </details>
    <div class="pal-row pal-recent">
      <span class="pal-label">最近</span>
      ${recent.length ? recent.map((hex) => swatch(hex, active)).join('') : '<span class="pal-empty">暂无使用记录</span>'}
    </div>
    <div class="pal-custom">
      <input type="color" class="pal-picker" data-pal-picker value="${parseColor(active) ? toHex(parseColor(active)) : theme[0]}">
      <input class="pal-hex" data-pal-hex placeholder="${theme[0]}">
      <button class="mini-btn" data-pal-apply>应用</button>
      <button class="mini-btn" data-pal-reset>恢复默认</button>
    </div>
  </div>`;
}
