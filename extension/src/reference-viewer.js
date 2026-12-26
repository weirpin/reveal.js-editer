/* 只读参考查看页：读取扩展目录 reference/ 下的 reveal.js 单文件演示，用本地 reveal.js 离线渲染
   不提供编辑与保存入口 */

const REF_DIR = 'reference/';
const SKIP = Symbol('skip');

/* 仅允许 reference/ 顶层的 .html 文件名，禁止路径分隔符与隐藏文件 */
function isValidRefName(name) {
  const n = String(name || '');
  if (!n || n !== n.trim()) return false;
  if (/[\\/]/.test(n)) return false;
  if (n.startsWith('.')) return false;
  return /\.html$/i.test(n);
}

function showMessage(tag, title, lines) {
  document.title = `只读参考 · ${title}`;
  const box = document.createElement('div');
  box.id = 'rvError';
  const card = document.createElement('div');
  card.className = 'rv-card';
  const tagEl = document.createElement('span');
  tagEl.className = 'rv-tag';
  tagEl.textContent = tag;
  const h1 = document.createElement('h1');
  h1.textContent = title;
  card.append(tagEl, h1);
  (lines || []).forEach((line) => {
    const p = document.createElement('p');
    if (line.path) {
      p.className = 'rv-path';
      p.textContent = line.path;
    } else {
      p.textContent = line.text || String(line);
    }
    card.appendChild(p);
  });
  box.appendChild(card);
  document.body.replaceChildren(box);
}

/* ---------------- 初始化参数解析 ---------------- */

function skipQuoted(text, start) {
  const quote = text[start];
  let i = start + 1;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') { i += 2; continue; }
    if (c === quote) return i;
    i++;
  }
  return text.length - 1;
}

function findMatchingParen(text, openIdx) {
  if (text[openIdx] !== '(') return -1;
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      i = skipQuoted(text, i);
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      i += 2;
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/* 容错解析 Reveal.initialize({...}) 里的对象字面量（只支持配置常见字面量，无法识别的值跳过） */
function parseJsObjectLiteral(src) {
  let i = 0;
  const len = src.length;
  const fail = (msg) => { throw new Error(msg); };

  function skipWs() {
    while (i < len) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === '/' && src[i + 1] === '/') {
        i += 2;
        while (i < len && src[i] !== '\n') i++;
        continue;
      }
      if (c === '/' && src[i + 1] === '*') {
        i += 2;
        while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i++;
        i += 2;
        continue;
      }
      break;
    }
  }

  function readString() {
    const quote = src[i++];
    let out = '';
    while (i < len) {
      const c = src[i++];
      if (c === '\\') {
        const n = src[i++];
        if (n === 'n') out += '\n';
        else if (n === 'r') out += '\r';
        else if (n === 't') out += '\t';
        else if (n === 'b') out += '\b';
        else if (n === 'f') out += '\f';
        else if (n === 'u') {
          const hex = src.slice(i, i + 4);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) { out += String.fromCharCode(parseInt(hex, 16)); i += 4; }
          else out += 'u';
        } else if (n === 'x') {
          const hex = src.slice(i, i + 2);
          if (/^[0-9a-fA-F]{2}$/.test(hex)) { out += String.fromCharCode(parseInt(hex, 16)); i += 2; }
          else out += 'x';
        } else if (n !== '\n' && n !== undefined) {
          out += n;
        }
      } else if (c === quote) {
        return out;
      } else {
        out += c;
      }
    }
    fail('字符串未闭合');
    return out;
  }

  function readTemplate() {
    i++;
    let out = '';
    while (i < len) {
      const c = src[i++];
      if (c === '\\') { out += src[i++] || ''; continue; }
      if (c === '`') return out;
      if (c === '$' && src[i] === '{') return SKIP;
      out += c;
    }
    fail('模板字符串未闭合');
    return '';
  }

  function skipExpression() {
    let depth = 0;
    while (i < len) {
      skipWs();
      if (i >= len) break;
      const c = src[i];
      if (c === '"' || c === "'") { readString(); continue; }
      if (c === '`') { readTemplate(); continue; }
      if (c === '/' && src[i + 1] === '/') {
        i += 2;
        while (i < len && src[i] !== '\n') i++;
        continue;
      }
      if (c === '/' && src[i + 1] === '*') {
        i += 2;
        while (i < len && !(src[i] === '*' && src[i + 1] === '/')) i++;
        i += 2;
        continue;
      }
      if (c === '{' || c === '[' || c === '(') { depth++; i++; continue; }
      if (c === '}' || c === ']' || c === ')') {
        if (depth === 0) break;
        depth--; i++; continue;
      }
      if (c === ',' && depth === 0) break;
      i++;
    }
    return SKIP;
  }

  function readValue() {
    skipWs();
    if (i >= len) fail('缺少值');
    const c = src[i];
    if (c === '{') return readObject();
    if (c === '[') return readArray();
    if (c === '"' || c === "'") return readString();
    if (c === '`') return readTemplate();
    if (c === '-' || c === '+' || c === '.' || (c >= '0' && c <= '9')) {
      const m = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
      if (m) { i += m[0].length; return Number(m[0]); }
    }
    const kw = /^(true|false|null|undefined|NaN|Infinity)\b/.exec(src.slice(i));
    if (kw) {
      i += kw[0].length;
      if (kw[0] === 'true') return true;
      if (kw[0] === 'false') return false;
      if (kw[0] === 'null') return null;
      return SKIP;
    }
    return skipExpression();
  }

  function readObject() {
    i++;
    const obj = {};
    while (true) {
      skipWs();
      if (i >= len) fail('对象未闭合');
      if (src[i] === '}') { i++; return obj; }
      if (src[i] === ',') { i++; continue; }
      let key = '';
      if (src[i] === '"' || src[i] === "'") key = readString();
      else if (src[i] === '`') {
        const t = readTemplate();
        key = t === SKIP ? '' : t;
      } else {
        const m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i));
        if (m) { key = m[0]; i += m[0].length; }
        else {
          const nm = /^\d+/.exec(src.slice(i));
          if (!nm) fail('无效的对象键');
          key = nm[0];
          i += nm[0].length;
        }
      }
      skipWs();
      if (src[i] !== ':') fail('缺少冒号');
      i++;
      const val = readValue();
      if (val !== SKIP && key) obj[key] = val;
      skipWs();
      if (src[i] === ',') { i++; continue; }
      if (src[i] === '}') { i++; return obj; }
      fail('对象语法错误');
    }
  }

  function readArray() {
    i++;
    const arr = [];
    while (true) {
      skipWs();
      if (i >= len) fail('数组未闭合');
      if (src[i] === ']') { i++; return arr; }
      if (src[i] === ',') { i++; continue; }
      const val = readValue();
      if (val !== SKIP) arr.push(val);
      skipWs();
      if (src[i] === ',') { i++; continue; }
      if (src[i] === ']') { i++; return arr; }
      fail('数组语法错误');
    }
  }

  skipWs();
  const result = readValue();
  return result === SKIP ? {} : result;
}

function extractConfig(doc) {
  const out = {};
  Array.from(doc.querySelectorAll('script'))
    .filter((s) => !s.getAttribute('src'))
    .forEach((script) => {
      const text = script.textContent || '';
      const re = /Reveal\s*\.\s*initialize\s*\(/g;
      let m;
      while ((m = re.exec(text))) {
        const openIdx = text.indexOf('(', m.index);
        const closeIdx = findMatchingParen(text, openIdx);
        if (closeIdx < 0) continue;
        const arg = text.slice(openIdx + 1, closeIdx).trim();
        if (!arg.startsWith('{')) continue;
        try {
          const parsed = parseJsObjectLiteral(arg);
          if (parsed && typeof parsed === 'object') Object.assign(out, parsed);
        } catch (err) { /* 解析失败时沿用 reveal.js 默认配置 */ }
      }
    });
  return out;
}

/* ---------------- 渲染 ---------------- */

function isRevealCssLink(href) {
  return /reveal(?:\.min)?\.css(?:[?#]|$)/i.test(String(href || ''));
}

function isAbsoluteRef(value) {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(String(value || '').trim());
}

function resolveRefUrl(value, refBase) {
  const raw = String(value || '').trim();
  if (!raw || isAbsoluteRef(raw)) return value;
  try { return new URL(raw, refBase).href; } catch (err) { return value; }
}

function rewriteCssUrls(css, refBase) {
  if (!css) return css;
  return css
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/gi, (m, quote, url) => {
      const next = resolveRefUrl(url, refBase);
      return next === url ? m : `url("${next}")`;
    })
    .replace(/@import\s+(['"])([^'"]+)\1/gi, (m, quote, url) => {
      const next = resolveRefUrl(url, refBase);
      return next === url ? m : `@import "${next}"`;
    });
}

/* 参考文件内的相对资源（图片 / 字体 / 链接等）按 reference/ 目录解析
   注意不能用 <base> 标签：它会改变 history.replaceState 的相对 URL 基准，
   导致 reveal.js 的 hash 导航把 ?file=… 查询串丢掉 */
const BODY_URL_ATTRS = ['src', 'href', 'poster', 'data-src', 'data-background-image', 'data-background-video', 'data-background-iframe'];

function mountReference(html, fileName) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  if (!doc.querySelector('.reveal .slides')) {
    throw new Error('文件中没有找到 .reveal .slides 容器');
  }

  const title = (doc.title || '').trim();
  document.title = title ? `只读参考 · ${title}` : `只读参考 · ${fileName}`;
  document.documentElement.lang = doc.documentElement.getAttribute('lang') || 'zh-CN';
  const refBase = new URL(REF_DIR, location.href).href;

  /* 按原顺序注入参考文件样式；外部 reveal.css 已由本地内置版本替代 */
  doc.querySelectorAll('style, link[rel="stylesheet"]').forEach((node) => {
    if (node.tagName === 'STYLE') {
      const clone = document.createElement('style');
      if (node.getAttribute('media')) clone.setAttribute('media', node.getAttribute('media'));
      clone.textContent = rewriteCssUrls(node.textContent || '', refBase);
      document.head.appendChild(clone);
      return;
    }
    const href = node.getAttribute('href') || '';
    if (isRevealCssLink(href)) return;
    const clone = document.createElement('link');
    clone.rel = 'stylesheet';
    clone.href = resolveRefUrl(href, refBase);
    if (node.getAttribute('media')) clone.setAttribute('media', node.getAttribute('media'));
    document.head.appendChild(clone);
  });

  const config = extractConfig(doc);

  /* 参考文件里的脚本全部不执行：reveal.js 用内置本地版本，初始化由本页完成 */
  const bodyClone = doc.body.cloneNode(true);
  bodyClone.querySelectorAll('script, noscript, style, link[rel="stylesheet"]').forEach((n) => n.remove());
  bodyClone.querySelectorAll('*').forEach((el) => {
    BODY_URL_ATTRS.forEach((name) => {
      if (!el.hasAttribute(name)) return;
      const raw = el.getAttribute(name);
      const next = resolveRefUrl(raw, refBase);
      if (next !== raw) el.setAttribute(name, next);
    });
    const styleAttr = el.getAttribute('style');
    if (styleAttr && /url\(/i.test(styleAttr)) el.setAttribute('style', rewriteCssUrls(styleAttr, refBase));
  });
  Array.from(doc.body.attributes).forEach((attr) => {
    try { document.body.setAttribute(attr.name, attr.value); } catch (err) { /* ignore */ }
  });
  document.body.innerHTML = bodyClone.innerHTML;

  if (typeof window.Reveal === 'undefined' || typeof window.Reveal.initialize !== 'function') {
    throw new Error('本地 reveal.js 加载失败');
  }
  window.Reveal.initialize(config);
}

async function boot() {
  const params = new URLSearchParams(location.search);
  const fileName = params.get('file') || '';
  if (!isValidRefName(fileName)) {
    showMessage('只读参考', '无效的参考文件', [
      { text: '仅支持查看 extension/reference/ 目录下的 .html 参考文件' },
    ]);
    return;
  }
  let html = '';
  try {
    const url = new URL(`${REF_DIR}${encodeURIComponent(fileName)}`, location.href).href;
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    html = await res.text();
    if (!html.trim()) throw new Error('文件内容为空');
  } catch (err) {
    showMessage('只读参考', `未找到 ${fileName}`, [
      { text: '请将该文件放入扩展目录下，然后在 edge://extensions 重新加载扩展：' },
      { path: `extension/reference/${fileName}` },
      { text: `读取失败：${err.message}` },
    ]);
    return;
  }
  try {
    mountReference(html, fileName);
  } catch (err) {
    showMessage('只读参考', '参考文件渲染失败', [
      { text: `文件：reference/${fileName}` },
      { text: String((err && err.message) || err) },
    ]);
  }
}

boot();
