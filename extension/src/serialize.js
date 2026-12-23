/* HTML 序列化：把画布 DOM 还原为整洁、可 diff 的源码 */

import { esc } from './util.js';

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const BLOCK = 'div,p,h1,h2,h3,h4,h5,h6,ul,ol,li,table,thead,tbody,tfoot,tr,td,th,section,aside,figure,figcaption,blockquote,pre,hr,script,style,video,iframe,nav,header,footer,main,article,dl,dt,dd';
const SKIP_ATTRS = new Set(['contenteditable', 'spellcheck', 'draggable', 'data-editor-selected']);

function escText(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function attrString(el) {
  return Array.from(el.attributes)
    .filter((a) => !SKIP_ATTRS.has(a.name) && !a.name.startsWith('data-editor'))
    .map((a) => ` ${a.name}="${esc(a.value)}"`)
    .join('');
}

function serializeNode(node, depth) {
  const pad = '  '.repeat(depth);
  if (node.nodeType === 3) {
    const text = node.textContent.replace(/\s+/g, ' ').trim();
    return text ? [pad + escText(text)] : [];
  }
  if (node.nodeType === 8) {
    const c = node.textContent.trim();
    return c ? [`${pad}<!--${c}-->`] : [];
  }
  if (node.nodeType !== 1) return [];

  const tag = node.tagName.toLowerCase();
  const attrs = attrString(node);

  if (VOID.has(tag)) return [`${pad}<${tag}${attrs}>`];

  if (tag === 'pre') {
    /* 保留 pre > code 包裹与语言/行号属性；代码文本必须转义，避免 < & 破坏源码 */
    const codeEl = Array.from(node.children).find((c) => c.tagName.toLowerCase() === 'code');
    if (codeEl) {
      const raw = String(codeEl.textContent || '').replace(/^\n/, '').replace(/\n$/, '');
      const codeAttrs = attrString(codeEl);
      /* 代码整体内联输出，避免格式化缩进被浏览器当成代码内容 */
      return [`${pad}<pre${attrs}><code${codeAttrs}>${escText(raw)}</code></pre>`];
    }
    const raw = String(node.textContent || '').replace(/^\n/, '').replace(/\n$/, '');
    return [`${pad}<pre${attrs}>`, ...raw.split('\n').map((l) => `${pad}  ${escText(l)}`), `${pad}</pre>`];
  }

  if (tag === 'textarea') {
    const raw = String(node.textContent || '').replace(/^\n/, '').replace(/\n$/, '');
    return [`${pad}<textarea${attrs}>`, ...raw.split('\n').map((l) => `${pad}  ${escText(l)}`), `${pad}</textarea>`];
  }

  if (tag === 'script' || tag === 'style') {
    const raw = String(node.textContent || '').replace(/^\n/, '').replace(/\n$/, '');
    return [`${pad}<${tag}${attrs}>`, ...raw.split('\n').map((l) => `${pad}  ${l}`), `${pad}</${tag}>`];
  }

  if (!node.childNodes.length) return [`${pad}<${tag}${attrs}></${tag}>`];

  const hasBlock = !!node.querySelector(BLOCK);
  if (!hasBlock) {
    const inner = String(node.innerHTML || '').replace(/\s+/g, ' ').trim();
    return [`${pad}<${tag}${attrs}>${inner}</${tag}>`];
  }

  return [
    `${pad}<${tag}${attrs}>`,
    ...Array.from(node.childNodes).flatMap((child) => serializeNode(child, depth + 1)),
    `${pad}</${tag}>`,
  ];
}

export function serializeHtml(html, depth = 0) {
  const host = document.createElement('div');
  host.innerHTML = String(html == null ? '' : html);
  return Array.from(host.childNodes).flatMap((n) => serializeNode(n, depth));
}

/* 已知 section 标记的输出顺序；未列出的属性按原顺序追加在最后 */
const ATTR_ORDER = [
  'data-transition', 'data-transition-speed', 'data-background-transition',
  'data-background', 'data-background-color', 'data-background-gradient',
  'data-background-image', 'data-background-size', 'data-background-position',
  'data-background-repeat', 'data-background-opacity', 'data-background-video',
  'data-background-video-loop', 'data-background-video-muted',
  'data-background-iframe', 'data-background-interactive',
  'data-auto-animate', 'data-auto-animate-id', 'data-auto-animate-restart',
  'data-auto-animate-unmatched', 'data-auto-animate-easing',
  'data-auto-animate-duration', 'data-auto-animate-delay',
  'data-state', 'data-visibility', 'data-autoslide', 'data-timing', 'data-id',
];

export function attrsMap(page) {
  const map = {};
  (page && page.attrs ? page.attrs : []).forEach((a) => {
    if (a && a.name) map[a.name] = a.value == null ? '' : a.value;
  });
  return map;
}

export function sectionAttrs(page, { withId = true } = {}) {
  const parts = [];
  if (withId && page.id) parts.push(` id="${esc(page.id)}"`);
  if (page.classes) parts.push(` class="${esc(page.classes)}"`);
  if (page.titleCustom && page.title) parts.push(` data-title="${esc(page.title)}"`);

  const rank = (name) => {
    const i = ATTR_ORDER.indexOf(name);
    return i < 0 ? ATTR_ORDER.length : i;
  };
  const extra = (page.attrs || [])
    .filter((a) => a && a.name && !['id', 'class', 'data-title'].includes(a.name))
    .map((a, i) => ({ ...a, i }))
    .sort((a, b) => (rank(a.name) - rank(b.name)) || (a.i - b.i));
  extra.forEach((a) => {
    parts.push(a.value === '' ? ` ${a.name}` : ` ${a.name}="${esc(a.value)}"`);
  });
  return parts.join('');
}

export function sectionSource(page) {
  const lines = [`<section${sectionAttrs(page)}>`];
  lines.push(...serializeHtml(page.content, 1));
  const notes = String(page.notes || '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
  if (notes.trim()) {
    lines.push('  <aside class="notes">');
    notes.split('\n').forEach((l) => lines.push(l ? `    ${l}` : ''));
    lines.push('  </aside>');
  }
  lines.push('</section>');
  return lines.join('\n');
}

export function indentBlock(text, indent) {
  return String(text).split('\n').map((l) => (l.trim() ? indent + l : '')).join('\n');
}

function subtreeDirty(page) {
  if (page.dirty) return true;
  return (page.children || []).some((c) => subtreeDirty(c));
}

export function pageBlock(page, indent) {
  if (page.type === 'container') {
    if (!subtreeDirty(page) && page.rawText != null) {
      return indentBlock(page.rawText, indent);
    }
    const open = `${indent}<section${sectionAttrs(page)}>`;
    const close = `${indent}</section>`;
    const kids = (page.children || []).map((c) => pageBlock(c, `${indent}  `));
    return [open, ...kids, close].join('\n');
  }
  if (!page.dirty && page.rawText != null) {
    return indentBlock(page.rawText, indent);
  }
  return indentBlock(sectionSource(page), indent);
}
