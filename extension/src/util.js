export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

export const icon = (name, cls = '') => `<svg class="icon ${cls}"><use href="#i-${name}"/></svg>`;

let toastTimer = 0;
export function toast(msg, kind = 'ok', ms = 2400) {
  const el = $('#toast');
  if (!el) return;
  el.className = `toast show${kind === 'err' ? ' err' : ''}`;
  el.innerHTML = `${icon(kind === 'err' ? 'warning' : 'check')}<span>${esc(msg)}</span>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

export function openDialog(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('show');
}
export function closeDialog(id) {
  const el = document.getElementById(id);
  if (el) el.classList.remove('show');
}
export function closeAllDialogs() {
  $$('.overlay.show').forEach((el) => el.classList.remove('show'));
}

export function debounce(fn, ms = 120) {
  let t = 0;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export function uid(prefix = 'p') {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

export function pad(n, len = 2) {
  return String(n).padStart(len, '0');
}

export function fmtClock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  return `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:-1000px;left:-1000px;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) {
      return false;
    }
  }
}

export function fileUrlToPath(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'file:') return '';
    let path = decodeURIComponent(parsed.pathname);
    if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1);
    return path.replace(/\//g, '\\');
  } catch (err) {
    return '';
  }
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function lineOf(text, offset) {
  let line = 1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) line++;
  }
  return line;
}

export function indentLines(text, indent) {
  return String(text).split('\n').map((l) => (l.trim() ? indent + l : '')).join('\n');
}

export function dedent(text, indent) {
  if (!indent) return text;
  return String(text).split('\n').map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l)).join('\n');
}

export function isWhitespace(s) {
  return /^[ \t]*$/.test(s);
}
