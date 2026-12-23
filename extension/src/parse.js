/* index.html 解析：页面树、源码区间、可保留字节的原始切片 */

import { dedent } from './util.js';
import { pageBlock } from './serialize.js';

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'template', 'textarea']);

function isNameChar(c) {
  return /[a-zA-Z0-9:_-]/.test(c);
}

export function scanTags(text, from = 0, to = text.length) {
  const out = [];
  const stack = [];
  const lower = text.toLowerCase();
  let i = from;

  while (i < to) {
    const lt = text.indexOf('<', i);
    if (lt < 0 || lt >= to) break;

    if (text.startsWith('<!--', lt)) {
      const e = text.indexOf('-->', lt + 4);
      i = e < 0 ? to : e + 3;
      continue;
    }
    if (text.startsWith('<!', lt) || text.startsWith('<?', lt)) {
      const e = text.indexOf('>', lt);
      i = e < 0 ? to : e + 1;
      continue;
    }

    if (text[lt + 1] === '/') {
      const gt = text.indexOf('>', lt);
      const name = text.slice(lt + 2, gt).trim().toLowerCase().split(/\s/)[0];
      i = gt < 0 ? to : gt + 1;
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].name === name) {
          const node = stack[s];
          node.closeStart = lt;
          node.end = i;
          stack.length = s;
          out.push(node);
          break;
        }
      }
      continue;
    }

    let j = lt + 1;
    while (j < to && isNameChar(text[j])) j++;
    const name = text.slice(lt + 1, j).toLowerCase();
    if (!name) { i = lt + 1; continue; }

    let k = j;
    let quote = null;
    while (k < to) {
      const c = text[k];
      if (quote) { if (c === quote) quote = null; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
      k++;
    }
    const openEnd = Math.min(k + 1, to);
    const selfClose = /\/\s*>$/.test(text.slice(lt, openEnd));
    const node = {
      name,
      start: lt,
      openEnd,
      closeStart: openEnd,
      end: openEnd,
      attrsText: text.slice(j, k),
      depth: stack.length,
    };

    if (VOID.has(name) || selfClose) {
      out.push(node);
      i = openEnd;
      continue;
    }

    if (RAW.has(name)) {
      const close = lower.indexOf(`</${name}`, openEnd);
      if (close < 0) {
        node.closeStart = to;
        node.end = to;
        out.push(node);
        break;
      }
      const gt = text.indexOf('>', close);
      node.closeStart = close;
      node.end = gt < 0 ? to : gt + 1;
      out.push(node);
      i = node.end;
      continue;
    }

    stack.push(node);
    i = openEnd;
  }

  stack.forEach((node) => {
    node.closeStart = to;
    node.end = to;
    out.push(node);
  });

  return out.sort((a, b) => a.start - b.start);
}

export function parseAttrs(attrsText) {
  const out = {};
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let m;
  while ((m = re.exec(attrsText))) {
    const name = m[1].toLowerCase();
    if (name === '/' || name.startsWith('<!--')) continue;
    out[name] = m[2] != null ? m[2] : m[3] != null ? m[3] : m[4] != null ? m[4] : '';
  }
  return out;
}

function classNameOf(attrsText) {
  const attrs = parseAttrs(attrsText);
  return attrs.class || '';
}

/* section 上除 id/class/data-title 外的全部属性：原样保留，供控制面板读写 */
const RESERVED_ATTRS = new Set(['id', 'class', 'data-title']);
function sectionAttrList(el) {
  return Array.from(el.attributes)
    .filter((a) => !RESERVED_ATTRS.has(a.name.toLowerCase()))
    .map((a) => ({ name: a.name.toLowerCase(), value: a.value }));
}

function directSectionScans(scans, parent) {
  const inside = scans.filter((s) => s.name === 'section' && s.start >= parent.openEnd && s.end <= parent.closeStart + 1);
  return inside
    .filter((s) => !inside.some((o) => o !== s && o.start < s.start && o.end > s.end))
    .sort((a, b) => a.start - b.start);
}

function normalizeTextBlock(value) {
  const raw = String(value || '').replace(/\r\n?/g, '\n');
  const lines = raw.split('\n');
  const indents = lines.filter((l) => l.trim()).map((l) => (l.match(/^[ \t]*/) || [''])[0].length);
  const min = indents.length ? Math.min(...indents) : 0;
  return lines
    .map((l) => l.slice(min))
    .join('\n')
    .replace(/^\n+|\n+$/g, '')
    .replace(/[ \t]+$/gm, '');
}

function detectKind(el) {
  if (el.querySelector('.slide-cover')) return 'cover';
  if (el.querySelector('.quote-big')) return 'closing';
  if (el.querySelector('.cards')) return 'cards';
  if (el.querySelector('.metrics')) return 'metrics';
  if (el.querySelector('.risk-list')) return 'risk';
  if (el.querySelector('table')) return 'table';
  return 'default';
}

const TITLE_SELECTOR = '.slide-title, .quote-big, h1, h2, h3, h4';

function cleanTitle(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 30);
}

function headingTitle(el) {
  const el2 = el.querySelector(TITLE_SELECTOR);
  if (!el2) return '';
  return cleanTitle(el2.textContent);
}

function sectionRangeInfo(text, scan) {
  if (!scan) return { rawText: null, indent: '' };
  const lineStart = text.lastIndexOf('\n', scan.start - 1) + 1;
  const before = text.slice(lineStart, scan.start);
  const indent = /^[ \t]*$/.test(before) ? before : '';
  const raw = text.slice(scan.start, scan.end);
  return { rawText: dedent(raw, indent), indent };
}

export function parseDeck(text, fallbackTitle = '未命名演示') {
  const src = String(text || '');
  const doc = new DOMParser().parseFromString(src, 'text/html');

  if (doc.querySelector('[data-markdown]')) {
    const err = new Error('文件包含 data-markdown（Markdown 幻灯片），当前版本仅支持纯 HTML 单文件');
    err.code = 'MD_UNSUPPORTED';
    throw err;
  }

  const slidesEl = doc.querySelector('.reveal .slides')
    || doc.querySelector('.slides')
    || doc.querySelector('.reveal');
  if (!slidesEl) {
    const err = new Error('没有找到 .reveal .slides 容器');
    err.code = 'NO_SLIDES';
    throw err;
  }

  const deckStyles = Array.from(doc.querySelectorAll('style'))
    .filter((s) => !s.closest('.slides'))
    .map((s) => s.textContent || '');
  const externalCss = Array.from(doc.querySelectorAll('link[rel="stylesheet"]')).length;

  const scans = scanTags(src);
  const slidesTag = scans.find((t) => (
    t.start < src.length
    && classNameOf(t.attrsText).split(/\s+/).includes('slides')
    && t.name === 'div'
  )) || scans.find((t) => classNameOf(t.attrsText).split(/\s+/).includes('slides'));

  const meta = {
    prefix: slidesTag ? src.slice(0, slidesTag.openEnd) : '',
    suffix: slidesTag ? src.slice(slidesTag.closeStart) : '',
    closeIndent: '',
    innerIndent: '      ',
  };

  if (slidesTag) {
    const lineStart = src.lastIndexOf('\n', slidesTag.closeStart - 1) + 1;
    const before = src.slice(lineStart, slidesTag.closeStart);
    meta.closeIndent = /^[ \t]*$/.test(before) ? before : '';
    const direct = directSectionScans(scans, slidesTag);
    if (direct.length) {
      const first = direct[0];
      const ls = src.lastIndexOf('\n', first.start - 1) + 1;
      const ind = src.slice(ls, first.start);
      if (/^[ \t]*$/.test(ind)) meta.innerIndent = ind;
    } else {
      meta.innerIndent = `${meta.closeIndent}  `;
    }
    meta.innerStart = slidesTag.openEnd;
    meta.innerEnd = slidesTag.closeStart;
  }

  const config = (() => {
    const cfgEl = doc.querySelector('script#deck-config, script.deck-config');
    if (cfgEl) {
      try {
        const parsed = JSON.parse(cfgEl.textContent || '{}');
        return {
          theme: parsed.theme || 'white',
          options: {
            width: Number(parsed.options?.width || parsed.width) || 960,
            height: Number(parsed.options?.height || parsed.height) || 540,
            transition: parsed.options?.transition || parsed.transition || 'none',
            transitionSpeed: parsed.options?.transitionSpeed || parsed.transitionSpeed || 'default',
            backgroundTransition: parsed.options?.backgroundTransition || parsed.backgroundTransition || 'fade',
            autoSlide: Number(parsed.options?.autoSlide || parsed.autoSlide) || 0,
          },
          raw: parsed,
        };
      } catch (err) { /* 配置损坏时使用默认值 */ }
    }
    const initMatch = src.match(/Reveal\s*\.\s*initialize\s*\(\s*\{([\s\S]*?)\}\s*\)/);
    if (initMatch) {
      const body = initMatch[1];
      const width = Number((/["']?width["']?\s*:\s*(\d+)/.exec(body) || [])[1]);
      const height = Number((/["']?height["']?\s*:\s*(\d+)/.exec(body) || [])[1]);
      const strOpt = (name) => {
        const m = new RegExp(`["']?${name}["']?\\s*:\\s*["']([^"']+)["']`).exec(body);
        return m ? m[1] : undefined;
      };
      const autoSlide = Number((/["']?autoSlide["']?\s*:\s*(\d+)/.exec(body) || [])[1]);
      return {
        theme: 'white',
        options: {
          width: width >= 320 ? width : 960,
          height: height >= 240 ? height : 540,
          transition: strOpt('transition') || 'none',
          transitionSpeed: strOpt('transitionSpeed') || 'default',
          backgroundTransition: strOpt('backgroundTransition') || 'fade',
          autoSlide: Number.isFinite(autoSlide) ? autoSlide : 0,
        },
        raw: {},
      };
    }
    return { theme: 'white', options: { width: 960, height: 540 }, raw: {} };
  })();

  let counter = 0;
  const usedIds = new Set();

  function parsePages(domEls, scanList, depth) {
    const pairs = domEls.map((el, i) => ({ el, sc: domEls.length === scanList.length ? scanList[i] : null }));
    return pairs.map(({ el, sc }) => {
      let id = (el.getAttribute('id') || '').trim();
      if (!id || usedIds.has(id)) id = `page-${counter + 1}`;
      counter++;
      usedIds.add(id);

      const classes = (el.getAttribute('class') || '').trim();
      const notesEl = Array.from(el.children).find((c) => c.tagName === 'ASIDE' && c.classList.contains('notes'));
      const notes = notesEl ? normalizeTextBlock(notesEl.textContent) : '';
      const childEls = Array.from(el.children).filter((c) => c.tagName === 'SECTION');

      const page = {
        id,
        classes,
        attrs: sectionAttrList(el),
        notes,
        type: 'html',
        kind: 'default',
        title: '',
        titleCustom: false,
        content: '',
        children: [],
        rawText: null,
        indent: '',
        dirty: false,
      };

      const info = sectionRangeInfo(src, sc);
      page.rawText = info.rawText;
      page.indent = info.indent || meta.innerIndent;

      const titleAttr = (el.getAttribute('data-title') || '').trim();
      if (titleAttr) {
        page.title = titleAttr;
        page.titleCustom = true;
      }

      if (childEls.length) {
        page.type = 'container';
        page.kind = 'container';
        const scansForChildren = sc ? directSectionScans(scans, sc) : [];
        page.children = parsePages(childEls, scansForChildren, depth + 1);
        page.title = page.title || '分组';
      }

      if (page.type !== 'container') {
        const clone = el.cloneNode(true);
        Array.from(clone.children).forEach((c) => {
          if (c.tagName === 'SECTION') c.remove();
          else if (c.tagName === 'ASIDE' && c.classList.contains('notes')) c.remove();
          else if (c.tagName === 'SCRIPT' && (c.getAttribute('type') || '').toLowerCase() === 'text/template') c.remove();
        });
        page.content = clone.innerHTML.trim();
      }

      page.kind = detectKind(el);
      page.title = page.title || headingTitle(el) || (page.type === 'container' ? '分组' : `第 ${counter} 页`);
      return page;
    });
  }

  const domSections = Array.from(slidesEl.children).filter((el) => el.tagName === 'SECTION');
  const topScans = slidesTag ? directSectionScans(scans, slidesTag) : [];
  const pages = parsePages(domSections, topScans, 0);

  return {
    title: (doc.title || '').trim() || fallbackTitle,
    config,
    pages,
    meta,
    styles: deckStyles,
    externalCss,
  };
}

export function buildIndex(state) {
  const meta = state.indexMeta;
  if (!meta) throw new Error('演示尚未解析');
  const blocks = state.pages.map((p) => pageBlock(p, meta.innerIndent));
  if (!blocks.length) {
    return `${meta.prefix}\n${meta.closeIndent}${meta.suffix}`;
  }
  return `${meta.prefix}\n${blocks.join('\n\n')}\n${meta.closeIndent}${meta.suffix}`;
}

export function findSectionRange(text, id) {
  if (!id) return null;
  const scans = scanTags(text);
  const hit = scans.find((t) => t.name === 'section' && parseAttrs(t.attrsText).id === id);
  if (!hit) return null;
  return { start: hit.start, end: hit.end, text: text.slice(hit.start, hit.end) };
}

export function parseSectionFragment(fragment) {
  const doc = new DOMParser().parseFromString(`<div id="__host">${fragment}</div>`, 'text/html');
  const host = doc.getElementById('__host');
  const el = host && host.firstElementChild;
  if (!el || el.tagName !== 'SECTION') return null;

  const notesEl = Array.from(el.children).find((c) => c.tagName === 'ASIDE' && c.classList.contains('notes'));
  const clone = el.cloneNode(true);
  Array.from(clone.children).forEach((c) => {
    if (c.tagName === 'SECTION') c.remove();
    else if (c.tagName === 'ASIDE' && c.classList.contains('notes')) c.remove();
    else if (c.tagName === 'SCRIPT' && (c.getAttribute('type') || '').toLowerCase() === 'text/template') c.remove();
  });

  return {
    id: el.getAttribute('id') || '',
    dataTitle: (el.getAttribute('data-title') || '').trim(),
    classes: el.getAttribute('class') || '',
    attrs: sectionAttrList(el),
    notes: notesEl ? normalizeTextBlock(notesEl.textContent) : '',
    content: clone.innerHTML.trim(),
  };
}

/* 重构结果的大纲标题：优先内容中第一个标题元素，其次 section 的 data-title，清洗并截断 30 字 */
export function fragmentTitle(frag) {
  if (!frag) return '';
  const html = String(frag.content || '');
  if (html) {
    const doc = new DOMParser().parseFromString(`<div id="__title_host">${html}</div>`, 'text/html');
    const host = doc.getElementById('__title_host');
    const hit = host && host.querySelector(TITLE_SELECTOR);
    const fromHeading = hit ? cleanTitle(hit.textContent) : '';
    if (fromHeading) return fromHeading;
  }
  return cleanTitle(frag.dataTitle || '');
}
