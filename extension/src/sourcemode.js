/* 源码模式：整份文件编辑、行号、重新解析 */

import { $, toast } from './util.js';
import { state, setDeckText, reparseDeck, emit } from './store.js';
import { readDeckFile } from './fs.js';

function highlightRange(lines) {
  if (!state.currentId) return null;
  const idx = lines.findIndex((line) => line.includes(`id="${state.currentId}"`));
  if (idx < 0) return null;
  return [idx + 1, idx + 2];
}

function renderGutter() {
  const gutter = $('#srcGutter');
  const area = $('#srcArea');
  if (!gutter || !area) return;
  const lines = area.value.split('\n');
  const hl = highlightRange(lines);
  gutter.innerHTML = lines.map((_, i) => {
    const n = i + 1;
    const on = hl && n >= hl[0] && n <= hl[1];
    return `<div class="${on ? 'hl' : ''}">${n}</div>`;
  }).join('');
  gutter.scrollTop = area.scrollTop;
}

function updateCursor() {
  const area = $('#srcArea');
  const el = $('#srcCursor');
  if (!area || !el) return;
  const upto = area.value.slice(0, area.selectionStart);
  const line = upto.split('\n').length;
  const col = area.selectionStart - upto.lastIndexOf('\n');
  el.textContent = `行 ${line}, 列 ${col}`;
}

function updateMeta() {
  const fileEl = $('#srcFile');
  if (fileEl) fileEl.textContent = state.file ? state.file.name : '未打开文件';
  const meta = $('#srcMeta');
  if (meta) meta.textContent = 'UTF-8 · LF · 2 空格';
}

function loadArea() {
  const area = $('#srcArea');
  if (!area) return;
  area.value = state.text;
  area.scrollTop = 0;
  updateMeta();
  renderGutter();
  updateCursor();
}

export function enterSourceMode() {
  loadArea();
  requestAnimationFrame(() => {
    const area = $('#srcArea');
    if (area) area.focus();
    updateCursor();
  });
}

/* 离开时写回文本并重新解析页面树 */
export function leaveSourceMode() {
  const area = $('#srcArea');
  if (!area) return;
  if (area.value !== state.text) {
    setDeckText(area.value);
    reparseDeck(area.value, { keepCurrent: true });
  }
  emit('files');
}

/* 结构变化后（可视化编辑）同步源码区，保持光标位置 */
export function syncSourceArea() {
  if (state.mode !== 'source') return;
  const area = $('#srcArea');
  if (!area) return;
  if (area.value === state.text) return;
  const pos = area.selectionStart;
  area.value = state.text;
  try { area.setSelectionRange(pos, pos); } catch (err) { /* ignore */ }
  renderGutter();
}

async function reloadDeck() {
  if (!state.file || !state.file.handle) {
    toast('当前文件没有句柄，无法重新读取', 'err', 3600);
    return;
  }
  try {
    const res = await readDeckFile(state.file.handle);
    setDeckText(res.text);
    state.original = res.text;
    emit('files');
    reparseDeck(res.text, { keepCurrent: true });
    loadArea();
    toast('已重新读取磁盘文件');
  } catch (err) {
    toast(`重新读取失败：${err.message}`, 'err', 4200);
  }
}

function onInput() {
  const area = $('#srcArea');
  setDeckText(area.value);
  renderGutter();
  updateCursor();
  emit('files');
}

export function initSourceMode() {
  const area = $('#srcArea');
  if (area) {
    area.addEventListener('input', onInput);
    area.addEventListener('scroll', () => {
      const gutter = $('#srcGutter');
      if (gutter) gutter.scrollTop = area.scrollTop;
    });
    area.addEventListener('keyup', updateCursor);
    area.addEventListener('click', updateCursor);
    area.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const start = area.selectionStart;
        area.setRangeText('  ', start, area.selectionEnd, 'end');
        onInput();
        updateCursor();
      }
    });
  }

  const reload = $('#srcReload');
  if (reload) reload.addEventListener('click', reloadDeck);
}
