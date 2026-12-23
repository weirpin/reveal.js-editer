/* AI 重构结果的统一安全归一化
 * ------------------------------------------------------------------
 * 重构弹窗预览与「应用」必须消费同一份 frag：
 *   1. 忠实保留 AI 返回的 section 属性（修复 applyAi 丢失 attrs）
 *   2. AI 未提供安全边距时，向 section style 注入基线 padding（不锁定居中布局）
 *   3. 裸 table/pre/code/blockquote 且 AI 未给样式时，追加 #页面id 作用域排版样式
 * 本模块不依赖项目内其他模块，仅使用全局 DOMParser / CSS，便于 jsdom 契约测试
 */

export const GUARD_STYLE_ATTR = 'data-refactor-guard';

/* 安全边距基线占画布比例：1280x720 -> 约 50/64；960x540 -> 约 38/48 */
const PAD_Y_RATIO = 0.07;
const PAD_X_RATIO = 0.05;
/* 认定「AI/宿主已自行处理边距」的最低阈值：识别有意识的安全边距即可，
   真实设计常用非对称 padding（如 40px 60px 28px），不能要求与兜底值完全一致 */
const COVER_MIN_Y_RATIO = 0.4;
const COVER_MIN_X_RATIO = 0.4;

const PADDING_PROPS = new Set([
  'padding', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
  'padding-block', 'padding-block-start', 'padding-block-end',
  'padding-inline', 'padding-inline-start', 'padding-inline-end',
]);

/* ---------------- CSS 解析小工具 ---------------- */

function stripCssComments(css) {
  return String(css || '').replace(/\/\*[\s\S]*?\*\//g, '');
}

function parseDeclarations(body) {
  const map = {};
  String(body || '').split(';').forEach((item) => {
    const i = item.indexOf(':');
    if (i <= 0) return;
    const prop = item.slice(0, i).trim().toLowerCase();
    let value = item.slice(i + 1).trim();
    value = value.replace(/\s*!important\s*$/i, '');
    if (prop && value) map[prop] = value;
  });
  return map;
}

/* 抽取普通样式规则；正则天然能取到 @media 等 at-rule 内部的普通规则 */
export function scanCssRules(css) {
  const text = stripCssComments(css);
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(text))) {
    const selectorText = m[1].trim();
    const body = m[2].trim();
    if (!selectorText || !body || selectorText.startsWith('@')) continue;
    rules.push({
      selectors: selectorText.split(',').map((s) => s.trim()).filter(Boolean),
      body,
      decls: parseDeclarations(body),
    });
  }
  return rules;
}

function lengthToPx(token) {
  const t = String(token == null ? '' : token).trim().toLowerCase();
  if (!t || t === 'auto' || t === 'none' || t === 'initial' || t === 'inherit' || t === 'unset') return null;
  if (t.endsWith('%')) return null;
  const n = parseFloat(t);
  if (!Number.isFinite(n)) return null;
  if (t.endsWith('rem') || t.endsWith('em')) return n * 16;
  return n;
}

/* 把 padding 简写 / 逻辑属性 / 物理长写统一成 {t,r,b,l} 像素，无法确定的边为 null */
export function parsePaddingFromDecls(decls) {
  const out = { t: null, r: null, b: null, l: null };
  const applyShorthand = (value) => {
    const parts = String(value || '').trim().split(/\s+/).filter(Boolean);
    const nums = parts.map(lengthToPx);
    if (!nums.length || nums.some((n) => n == null)) return;
    if (nums.length === 1) out.t = out.r = out.b = out.l = nums[0];
    else if (nums.length === 2) { out.t = out.b = nums[0]; out.r = out.l = nums[1]; }
    else if (nums.length === 3) { out.t = nums[0]; out.r = out.l = nums[1]; out.b = nums[2]; }
    else { out.t = nums[0]; out.r = nums[1]; out.b = nums[2]; out.l = nums[3]; }
  };
  if (decls.padding != null) applyShorthand(decls.padding);
  if (decls['padding-block'] != null) {
    const p = String(decls['padding-block']).trim().split(/\s+/);
    if (p.length === 1) { const v = lengthToPx(p[0]); out.t = out.b = v; }
    else { out.t = lengthToPx(p[0]); out.b = lengthToPx(p[1]); }
  }
  if (decls['padding-inline'] != null) {
    const p = String(decls['padding-inline']).trim().split(/\s+/);
    if (p.length === 1) { const v = lengthToPx(p[0]); out.r = out.l = v; }
    else { out.r = lengthToPx(p[0]); out.l = lengthToPx(p[1]); }
  }
  const long = {
    'padding-top': 't', 'padding-right': 'r', 'padding-bottom': 'b', 'padding-left': 'l',
    'padding-block-start': 't', 'padding-block-end': 'b',
    'padding-inline-start': 'l', 'padding-inline-end': 'r',
  };
  Object.keys(long).forEach((prop) => {
    if (decls[prop] != null) out[long[prop]] = lengthToPx(decls[prop]);
  });
  return out;
}

function padCovers(pad, minY, minX) {
  return !!pad
    && [pad.t, pad.b, pad.l, pad.r].every((v) => typeof v === 'number' && Number.isFinite(v))
    && pad.t >= minY && pad.b >= minY && pad.l >= minX && pad.r >= minX;
}

function padAllZero(pad) {
  return !!pad && [pad.t, pad.b, pad.l, pad.r].every((v) => v === 0);
}

/* ---------------- DOM 构造 ---------------- */

/* 构造与编辑器一致的 .reveal .slides > section 层级，便于 matches 后代选择器 */
function buildSectionDoc(id, classes, content) {
  const doc = new DOMParser().parseFromString(
    '<!DOCTYPE html><html><body><div class="reveal"><div class="slides"></div></div></body></html>',
    'text/html',
  );
  const sectionEl = doc.createElement('section');
  sectionEl.id = String(id || '');
  sectionEl.setAttribute('class', classes || '');
  sectionEl.innerHTML = String(content || '');
  doc.querySelector('.slides').appendChild(sectionEl);
  return { doc, sectionEl };
}

function safeMatches(el, selector) {
  try {
    return el.matches(selector);
  } catch (err) {
    return false;
  }
}

/* ---------------- 宿主 deck 环境探测（供提示词与兜底决策） ---------------- */

export function detectDeckEnvironment(deckCss, env = {}) {
  const width = Number(env.width) || 960;
  const height = Number(env.height) || 540;
  const minY = Math.round(height * 0.04);
  const minX = Math.round(width * 0.03);
  const { sectionEl } = buildSectionDoc('__guard_probe__', '', '');

  let sawPositive = false;
  let sawZero = false;
  scanCssRules(deckCss).forEach((rule) => {
    const applies = rule.selectors.some((sel) => safeMatches(sectionEl, sel));
    if (!applies) return;
    const pad = parsePaddingFromDecls(rule.decls);
    if (padCovers(pad, minY, minX)) sawPositive = true;
    if (rule.decls.padding === '0' || rule.decls.padding === '0px' || padAllZero(pad)) sawZero = true;
  });

  /* 同特异性冲突时真实级联由顺序决定；演示稿里 section 基线通常只有一条规则，启发式足够 */
  const sectionPadding = sawPositive ? 'positive' : (sawZero ? 'zero' : 'unknown');
  return { sectionPadding, width, height };
}

/* ---------------- 边距兜底 ---------------- */

function inlinePaddingCovers(attrs, minY, minX) {
  const styleAttr = attrs.find((a) => a.name === 'style');
  if (!styleAttr) return false;
  const pad = parsePaddingFromDecls(parseDeclarations(styleAttr.value));
  return padCovers(pad, minY, minX);
}

/* 内容 <style> 中直接作用于 section 自身的规则（如 #page-1{padding:40px 60px}） */
function sectionRuleCovers(sectionEl, rules, minY, minX) {
  return rules.some((rule) => {
    const applies = rule.selectors.some((sel) => safeMatches(sectionEl, sel));
    return applies && padCovers(parsePaddingFromDecls(rule.decls), minY, minX);
  });
}

/* 顶层包裹容器自带边距（如 .slide{padding:52px 64px} 或 <div style="padding:..">） */
function wrapperCovers(sectionEl, rules, minY, minX) {
  const wrappers = Array.from(sectionEl.children)
    .filter((el) => ['STYLE', 'SCRIPT', 'TEMPLATE'].indexOf(el.tagName) < 0);
  return wrappers.some((el) => {
    if (padCovers(parsePaddingFromDecls(parseDeclarations(el.getAttribute('style') || '')), minY, minX)) {
      return true;
    }
    return rules.some((rule) => {
      const applies = rule.selectors.some((sel) => safeMatches(el, sel));
      return applies && padCovers(parsePaddingFromDecls(rule.decls), minY, minX);
    });
  });
}

/* 在 section 的 style 属性末尾写入 padding（先剔除旧 padding 声明，保证新值生效且不丢其他声明） */
function injectSectionPadding(attrs, padV, padH) {
  const styleAttr = attrs.find((a) => a.name === 'style');
  let decls = [];
  if (styleAttr && styleAttr.value) {
    decls = styleAttr.value
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((d) => {
        const i = d.indexOf(':');
        return !(i > 0 && PADDING_PROPS.has(d.slice(0, i).trim().toLowerCase()));
      });
  }
  decls.push(`padding:${padV}px ${padH}px`);
  const merged = decls.join('; ');
  if (styleAttr) styleAttr.value = merged;
  else attrs.push({ name: 'style', value: merged });
}

/* ---------------- 排版兜底样式 ---------------- */

/* 作用域使用普通 ID 选择器（ID 特异性）：
   必须能压住编辑器 base.css / reveal 主题的元素基线，否则会出现
   「guard 的浅色文字 + 基线的浅色底」这类属性跨规则拼接，导致代码块不可读；
   AI 自带样式已在注入前按元素检测并整体跳过，元素内联样式特异性更高仍可覆盖 */
function cssScope(id) {
  let escaped = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '\\$&');
  if (typeof CSS !== 'undefined' && CSS.escape) {
    try { escaped = CSS.escape(id); } catch (err) { /* 用回退实现 */ }
  }
  return `#${escaped}`;
}

/* 该类元素是否已被内容中的某条 CSS 规则覆盖（被覆盖则不重复注入） */
function kindStyledByCss(sectionEl, rules, selector) {
  const els = Array.from(sectionEl.querySelectorAll(selector));
  if (!els.length) return true;
  return els.some((el) => rules.some((rule) => rule.selectors.some((sel) => safeMatches(el, sel))));
}

function buildTypographyGuard(sectionEl, rules, id) {
  if (!id || !sectionEl.querySelector('table,pre,code,blockquote')) return { css: '', kinds: [] };
  const scope = cssScope(id);
  const parts = [];
  const kinds = [];

  if (sectionEl.querySelector('table') && !kindStyledByCss(sectionEl, rules, 'table')) {
    kinds.push('table');
    parts.push(
      `${scope} table{border-collapse:collapse;margin:.75em 0;font-size:.92em;max-width:100%;}`,
      `${scope} th,${scope} td{border:1px solid #d0d7de;padding:.42em .9em;text-align:left;}`,
      `${scope} th{background:#f6f8fa;font-weight:700;color:#1f2329;}`,
      `${scope} tbody tr:nth-child(even) td{background:#fafbfd;}`,
    );
  }

  if (sectionEl.querySelector('pre') && !kindStyledByCss(sectionEl, rules, 'pre')) {
    kinds.push('pre');
    parts.push(
      `${scope} pre{margin:.75em 0;padding:.85em 1.15em;background:#0d1117;border-radius:10px;overflow:auto;line-height:1.6;}`,
      `${scope} pre code{background:none;color:#e6edf3;padding:0;font-size:.86em;white-space:pre;}`,
    );
  }

  /* 行内 code（pre 内的 code 由上面的 pre code 覆盖；通用规则特异性更低，不会冲突） */
  if (sectionEl.querySelector('code') && !kindStyledByCss(sectionEl, rules, 'code')) {
    kinds.push('code');
    parts.push(
      `${scope} code{font-family:"Cascadia Code",Consolas,"Courier New",monospace;font-size:.88em;background:#eef1f5;color:#c7254e;padding:.15em .42em;border-radius:5px;}`,
    );
  }

  if (sectionEl.querySelector('blockquote') && !kindStyledByCss(sectionEl, rules, 'blockquote')) {
    kinds.push('blockquote');
    parts.push(
      `${scope} blockquote{margin:.75em 0;padding:.55em 1.05em;border-left:4px solid #1f6feb;background:#f2f6ff;color:#33415c;border-radius:0 8px 8px 0;}`,
    );
  }

  return { css: parts.join('\n'), kinds };
}

/* ---------------- 主入口 ---------------- */

export function guardRefactorResult(frag, page, env = {}) {
  const source = frag || {};
  const id = (page && page.id) || source.id || '';
  const classes = String(source.classes || '');
  const width = Number(env.width) || 960;
  const height = Number(env.height) || 540;
  const padV = Math.round(height * PAD_Y_RATIO);
  const padH = Math.round(width * PAD_X_RATIO);
  const minY = Math.round(padV * COVER_MIN_Y_RATIO);
  const minX = Math.round(padH * COVER_MIN_X_RATIO);

  const attrs = (source.attrs || [])
    .filter((a) => a && a.name)
    .map((a) => ({ name: String(a.name).toLowerCase(), value: a.value == null ? '' : String(a.value) }));

  const { doc, sectionEl } = buildSectionDoc(id, classes, source.content);

  /* 幂等：移除上一轮归一化注入的兜底样式，按本次结果重新评估 */
  Array.from(sectionEl.querySelectorAll(`style[${GUARD_STYLE_ATTR}]`)).forEach((n) => n.remove());

  const contentCss = Array.from(sectionEl.querySelectorAll('style'))
    .map((n) => n.textContent || '')
    .join('\n');
  const rules = scanCssRules(contentCss);

  const meta = { paddingInjected: false, typography: [] };

  /* 边距判定：AI 内联 / AI 内容样式 / 顶层包裹容器 / 宿主 deck 基线，任一已覆盖即不重复注入 */
  let handled = inlinePaddingCovers(attrs, minY, minX)
    || sectionRuleCovers(sectionEl, rules, minY, minX)
    || wrapperCovers(sectionEl, rules, minY, minX);

  if (!handled) {
    const deck = detectDeckEnvironment(env.deckStylesText || '', { width, height });
    if (deck.sectionPadding === 'positive') handled = true;
  }

  if (!handled) {
    injectSectionPadding(attrs, padV, padH);
    meta.paddingInjected = true;
  }

  /* 排版兜底样式随 content 保存，编辑器画布与真实 reveal 放映同时生效 */
  const typo = buildTypographyGuard(sectionEl, rules, id);
  if (typo.css) {
    const styleEl = doc.createElement('style');
    styleEl.setAttribute(GUARD_STYLE_ATTR, 'typography');
    styleEl.textContent = typo.css;
    sectionEl.appendChild(styleEl);
    meta.typography = typo.kinds;
  }

  return {
    ...source,
    id: source.id || id,
    classes,
    attrs,
    content: sectionEl.innerHTML,
    guard: meta,
  };
}
