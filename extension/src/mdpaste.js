/* 粘贴专用：纯文本 / Markdown → reveal 幻灯片内部 HTML
 * 安全原则：所有原文先 HTML 转义，标签仅由 Markdown 语法生成；不直通原始 HTML */

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/* 仅放行安全协议、相对路径与锚点，拦截 javascript: / data: 等危险地址 */
function safeUrl(url) {
  const u = String(url || '').trim();
  if (!u) return '';
  if (/^(https?:|mailto:|tel:|#|\/|\.\/|\.\.\/)/i.test(u)) return u;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) return u; /* 无协议：相对路径 */
  return '';
}

/* 行内：代码、图片、链接、加粗、删除线、斜体（每次调用使用独立正则，避免递归共享 lastIndex） */
const INLINE_SOURCE = /`[^`\n]+`|!\[[^\]\n]*\]\([^)\s]+\)|\[[^\]\n]+\]\([^)\s]+\)|\*\*[\s\S]+?\*\*|__[\s\S]+?__|~~[\s\S]+?~~|\*[^*\n]+?\*|_[^_\n]+?_/g;

function renderInline(raw) {
  const text = String(raw == null ? '' : raw);
  const re = new RegExp(INLINE_SOURCE.source, 'g');
  const out = [];
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    /* 普通文本中的单个换行按 <br> 处理，符合中文粘贴习惯 */
    out.push(escapeHtml(text.slice(last, m.index)).replace(/\n/g, '<br>'));
    const tok = m[0];
    let html = '';
    if (tok[0] === '`') {
      html = `<code>${escapeHtml(tok.slice(1, -1))}</code>`;
    } else if (tok.startsWith('![')) {
      const mm = /^!\[([^\]\n]*)\]\(([^)\s]+)\)/.exec(tok);
      const url = safeUrl(mm[2]);
      html = url
        ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(mm[1])}">`
        : escapeHtml(tok);
    } else if (tok[0] === '[') {
      const mm = /^\[([^\]\n]+)\]\(([^)\s]+)\)/.exec(tok);
      const url = safeUrl(mm[2]);
      html = url
        ? `<a href="${escapeHtml(url)}">${renderInline(mm[1])}</a>`
        : escapeHtml(tok);
    } else if (tok.startsWith('**') || tok.startsWith('__')) {
      html = `<strong>${renderInline(tok.slice(2, -2))}</strong>`;
    } else if (tok.startsWith('~~')) {
      html = `<del>${renderInline(tok.slice(2, -2))}</del>`;
    } else if (tok[0] === '*' || tok[0] === '_') {
      html = `<em>${renderInline(tok.slice(1, -1))}</em>`;
    }
    out.push(html);
    last = re.lastIndex;
  }
  out.push(escapeHtml(text.slice(last)).replace(/\n/g, '<br>'));
  return out.join('');
}

const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const HR_RE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE_RE = /^(\s*)(`{3,}|~{3,})([\w+-]*)\s*$/;
const TABLE_DELIM_RE = /^\s*\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)*\|?\s*$/;

function indentWidth(ws) {
  return String(ws || '').replace(/\t/g, '  ').length;
}

function leadingIndent(line) {
  return indentWidth((String(line).match(/^\s*/) || [''])[0]);
}

function splitTableRow(line) {
  let s = String(line).trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
}

/* 递归解析列表：同层标记组成一个 <ul>/<ol>，更深缩进的行作为本项内容递归 */
function parseList(lines, start) {
  const first = lines[start].match(LIST_RE);
  const baseIndent = indentWidth(first[1]);
  const ordered = /\d/.test(first[2]);
  const tag = ordered ? 'ol' : 'ul';
  const items = [];
  let i = start;

  while (i < lines.length) {
    const m = lines[i].match(LIST_RE);
    if (!m || indentWidth(m[1]) !== baseIndent || /\d/.test(m[2]) !== ordered) break;

    const itemLines = [m[3]];
    let taskChecked = null;
    const task = m[3].match(/^\[([ xX])\]\s+(.*)$/);
    if (task) {
      taskChecked = task[1].trim().toLowerCase() === 'x';
      itemLines[0] = task[2];
    }
    i += 1;

    while (i < lines.length) {
      const l = lines[i];
      if (!l.trim()) {
        /* 空行后若仍是更深缩进的内容，保留给递归解析；否则结束本项 */
        let k = i + 1;
        while (k < lines.length && !lines[k].trim()) k += 1;
        if (k < lines.length && leadingIndent(lines[k]) > baseIndent) {
          itemLines.push('');
          i += 1;
          continue;
        }
        break;
      }
      const nm = l.match(LIST_RE);
      const nInd = nm ? indentWidth(nm[1]) : leadingIndent(l);
      if (nm && nInd === baseIndent) break; /* 下一个同级项 */
      if (nInd > baseIndent) {
        itemLines.push(l);
        i += 1;
        continue;
      }
      break; /* 缩进回退到列表之外 */
    }

    const prefix = taskChecked === null
      ? ''
      : `<input type="checkbox" disabled${taskChecked ? ' checked' : ''}> `;
    const liClass = taskChecked === null ? '' : ' class="task-list-item"';
    let inner = parseBlocks(itemLines.join('\n'));
    /* 紧凑列表：仅有一段、或「一段文字 + 嵌套列表」时去掉多余的 <p> 包裹，避免幻灯片列表间距过大 */
    if (!itemLines.includes('')) {
      inner = inner.replace(/^<p>([\s\S]*?)<\/p>\s*((?:<(?:ul|ol)>[\s\S]*)?)$/, '$1$2');
    }
    items.push(`<li${liClass}>${prefix}${inner}</li>`);
  }

  return { html: `<${tag}>${items.join('')}</${tag}>`, next: i };
}

function parseBlocks(src) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    /* 围栏代码块 */
    const fence = line.match(FENCE_RE);
    if (fence) {
      const mark = fence[2][0];
      const len = fence[2].length;
      const lang = fence[3] || '';
      const closeRe = new RegExp(`^\\s*${mark === '`' ? '`' : '~'}{${len},}\\s*$`);
      const buf = [];
      i += 1;
      while (i < lines.length && !closeRe.test(lines[i])) {
        buf.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1; /* 跳过闭合围栏 */
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : '';
      out.push(`<pre><code${cls}>${escapeHtml(buf.join('\n'))}</code></pre>`);
      continue;
    }

    /* 标题 */
    const h = line.match(HEADING_RE);
    if (h) {
      const level = h[1].length;
      out.push(`<h${level}>${renderInline(h[2])}</h${level}>`);
      i += 1;
      continue;
    }

    /* 分割线 */
    if (HR_RE.test(line)) {
      out.push('<hr>');
      i += 1;
      continue;
    }

    /* 引用块（内部递归，可含列表/标题等） */
    if (/^\s*>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ''));
        i += 1;
      }
      out.push(`<blockquote>${parseBlocks(buf.join('\n'))}</blockquote>`);
      continue;
    }

    /* GFM 表格 */
    if (line.includes('|') && i + 1 < lines.length && TABLE_DELIM_RE.test(lines[i + 1])) {
      const header = splitTableRow(line);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      const thead = `<thead><tr>${header.map((c) => `<th>${renderInline(c)}</th>`).join('')}</tr></thead>`;
      const tbody = rows.length
        ? `<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${renderInline(c)}</td>`).join('')}</tr>`).join('')}</tbody>`
        : '';
      out.push(`<table>${thead}${tbody}</table>`);
      continue;
    }

    /* 列表 */
    if (LIST_RE.test(line)) {
      const r = parseList(lines, i);
      out.push(r.html);
      i = r.next;
      continue;
    }

    /* 普通段落：聚合到空行或下一个块级语法之前，段内换行转 <br> */
    const buf = [line];
    i += 1;
    while (i < lines.length) {
      const l = lines[i];
      if (!l.trim()) break;
      if (HEADING_RE.test(l) || HR_RE.test(l) || FENCE_RE.test(l) || LIST_RE.test(l) || /^\s*>\s?/.test(l)) break;
      if (l.includes('|') && i + 1 < lines.length && TABLE_DELIM_RE.test(lines[i + 1])) break;
      buf.push(l);
      i += 1;
    }
    out.push(`<p>${renderInline(buf.join('\n'))}</p>`);
  }

  return out.join('\n');
}

/* 主入口：粘贴文本 → HTML 字符串（可能含多个顶层标签） */
export function markdownToHtml(src) {
  let text = String(src == null ? '' : src)
    .replace(/\r\n?/g, '\n')
    .replace(/^\uFEFF/, '');
  /* AI 回复常把整段 Markdown 包在 ```markdown 围栏里复制出来，拆包后再解析 */
  const wrapped = text.match(/^\s*```(?:markdown|md)\s*\n([\s\S]*?)\n```\s*$/i);
  if (wrapped) text = wrapped[1];
  return parseBlocks(text).trim();
}

/* 粘贴内容自带的排版样式：随 <section> 源码一起保存，真实 reveal 与编辑器画布同时生效
   全部选择器加前缀，避免污染演示稿其他页面；CSS 中不含 < 与 </style>，可安全原样序列化 */
const MD_BOX_CSS = `
.reveal .slides section .md-center-box{font-size:18px;line-height:1.65;color:#1f2329;text-align:left;}
.reveal .slides section .md-center-box>:first-child{margin-top:0;}
.reveal .slides section .md-center-box>:last-child{margin-bottom:0;}
.reveal .slides section .md-center-box h1{font-size:1.9em;font-weight:800;line-height:1.25;letter-spacing:-.01em;margin:.25em 0 .55em;color:#111418;text-transform:none;}
.reveal .slides section .md-center-box h2{font-size:1.5em;font-weight:800;line-height:1.3;margin:.7em 0 .45em;color:#111418;text-transform:none;}
.reveal .slides section .md-center-box h3{font-size:1.24em;font-weight:700;margin:.7em 0 .4em;color:#111418;}
.reveal .slides section .md-center-box h4,.reveal .slides section .md-center-box h5,.reveal .slides section .md-center-box h6{font-size:1.06em;font-weight:700;margin:.7em 0 .35em;color:#2b3240;}
.reveal .slides section .md-center-box p{margin:.45em 0;}
.reveal .slides section .md-center-box ul,.reveal .slides section .md-center-box ol{margin:.5em 0;padding-left:1.5em;}
.reveal .slides section .md-center-box li{margin:.28em 0;}
.reveal .slides section .md-center-box li>ul,.reveal .slides section .md-center-box li>ol{margin:.2em 0;}
.reveal .slides section .md-center-box li::marker{color:#5b6678;}
.reveal .slides section .md-center-box blockquote{margin:.75em 0;padding:.55em 1.05em;border-left:4px solid #1f6feb;background:#f2f6ff;color:#33415c;border-radius:0 8px 8px 0;}
.reveal .slides section .md-center-box blockquote p{margin:.3em 0;}
.reveal .slides section .md-center-box code{font-family:"Cascadia Code",Consolas,"Courier New",monospace;font-size:.88em;background:#eef1f5;color:#c7254e;padding:.15em .42em;border-radius:5px;}
.reveal .slides section .md-center-box pre{margin:.75em 0;padding:.85em 1.15em;background:#0d1117;border-radius:10px;overflow:auto;line-height:1.6;}
.reveal .slides section .md-center-box pre code{background:none;color:#e6edf3;padding:0;font-size:.86em;border-radius:0;white-space:pre;}
.reveal .slides section .md-center-box a{color:#1f6feb;text-decoration:none;border-bottom:1px solid rgba(31,111,235,.35);}
.reveal .slides section .md-center-box img{max-width:100%;border-radius:8px;}
.reveal .slides section .md-center-box hr{border:0;border-top:1px solid #e2e6ee;margin:1em 0;}
.reveal .slides section .md-center-box table{border-collapse:collapse;margin:.75em 0;font-size:.92em;max-width:100%;}
.reveal .slides section .md-center-box th,.reveal .slides section .md-center-box td{border:1px solid #d0d7de;padding:.42em .9em;text-align:left;}
.reveal .slides section .md-center-box th{background:#f6f8fa;font-weight:700;color:#1f2329;}
.reveal .slides section .md-center-box tbody tr:nth-child(even) td{background:#fafbfd;}
.reveal .slides section .md-center-box input[type="checkbox"]{margin-right:.45em;accent-color:#1f6feb;}
`;

export const MD_BOX_STYLE_TAG = `<style>${MD_BOX_CSS}</style>`;
