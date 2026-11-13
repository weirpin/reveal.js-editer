/* 左侧页面大纲树：层级、拖动排序、重命名、增删 */

import { $, $$, esc, icon } from './util.js';
import {
  state, allPages, findPage,
  setCurrent, renamePage, addPage, duplicatePage, deletePage,
  movePage, appendToRoot,
} from './store.js';
import { flushCanvas } from './canvas.js';

const collapsed = new Set();
let dragId = null;

function rowHtml(page, index, depth) {
  const isContainer = page.type === 'container' && (page.children || []).length > 0;
  const isCollapsed = collapsed.has(page.id);
  const active = state.currentId === page.id ? ' active' : '';
  const childCount = (page.children || []).length;

  return `
  <div class="tree-group" data-group="${esc(page.id)}">
    <div class="page-row${active}" draggable="true" data-id="${esc(page.id)}" data-depth="${depth}">
      ${isContainer
        ? `<button class="row-toggle" data-toggle="${esc(page.id)}" title="展开/折叠">${icon(isCollapsed ? 'chevron-right' : 'chevron', 'sm')}</button>`
        : ''}
      <div class="page-main">
        <div class="page-title" title="${esc(page.title)}"><span class="page-index">${index}</span>${esc(page.title)}</div>
      </div>
      ${childCount ? `<span class="page-count" title="${childCount} 个子页">${childCount}</span>` : ''}
      <div class="row-actions">
        <button data-act="child" title="新增垂直子页">${icon('plus', 'sm')}</button>
        <button data-act="dup" title="复制页面">${icon('copy', 'sm')}</button>
        <button data-act="del" class="del" title="删除页面">${icon('trash', 'sm')}</button>
      </div>
    </div>
    ${isContainer && !isCollapsed
      ? `<div class="children">${page.children.map((c, i) => rowHtml(c, `${index}.${i + 1}`, depth + 1)).join('')}</div>`
      : ''}
  </div>`;
}

export function renderOutline() {
  const tree = $('#tree');
  if (!tree) return;
  if (dragId) return;
  if ($('.title-input')) return;
  const pages = state.pages;
  tree.innerHTML = pages.map((p, i) => rowHtml(p, `${i + 1}`, 0)).join('');
}

/* 仅切换选中高亮，避免整树重建打断双击重命名 */
export function markActivePage() {
  $$('.page-row').forEach((row) => {
    row.classList.toggle('active', row.getAttribute('data-id') === state.currentId);
  });
}

function positionFor(row, event) {
  const rect = row.getBoundingClientRect();
  const y = event.clientY - rect.top;
  const ratio = y / rect.height;
  if (ratio < 0.3) return 'before';
  if (ratio > 0.7) return 'after';
  return 'child';
}

function clearDropMarks() {
  $$('.page-row.drop-before, .page-row.drop-after, .page-row.drop-child').forEach((el) => {
    el.classList.remove('drop-before', 'drop-after', 'drop-child');
  });
}

export function initOutline() {
  const tree = $('#tree');
  if (!tree) return;

  tree.addEventListener('click', (e) => {
    flushCanvas();
    const toggle = e.target.closest('[data-toggle]');
    if (toggle) {
      const id = toggle.getAttribute('data-toggle');
      if (collapsed.has(id)) collapsed.delete(id);
      else collapsed.add(id);
      renderOutline();
      return;
    }

    const actionBtn = e.target.closest('[data-act]');
    if (actionBtn) {
      const row = actionBtn.closest('.page-row');
      const id = row.getAttribute('data-id');
      const act = actionBtn.getAttribute('data-act');
      if (act === 'child') addPage('html', { parentId: id });
      else if (act === 'dup') duplicatePage(id);
      else if (act === 'del') {
        const page = findPage(id);
        if (page && confirm(`删除「${page.title}」及其子页？该操作可在保存前撤销。`)) deletePage(id);
      }
      return;
    }

    const row = e.target.closest('.page-row');
    if (row) setCurrent(row.getAttribute('data-id'));
  });

  tree.addEventListener('dblclick', (e) => {
    const titleEl = e.target.closest('.page-title');
    if (!titleEl) return;
    const row = titleEl.closest('.page-row');
    const page = findPage(row.getAttribute('data-id'));
    if (!page) return;
    const input = document.createElement('input');
    input.className = 'title-input';
    input.value = page.title;
    titleEl.replaceWith(input);
    input.focus();
    input.select();
    const indexText = titleEl.querySelector('.page-index')?.textContent || '';
    const commit = (save) => {
      if (!input.isConnected) return;
      const next = input.value.trim();
      if (save && next && next !== page.title) renamePage(page.id, next);
      const fresh = document.createElement('div');
      fresh.className = 'page-title';
      fresh.title = page.title;
      fresh.innerHTML = `<span class="page-index">${esc(indexText)}</span>${esc(page.title)}`;
      input.replaceWith(fresh);
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); commit(true); }
      if (ev.key === 'Escape') { ev.preventDefault(); commit(false); }
    });
    input.addEventListener('blur', () => commit(true));
  });

  tree.addEventListener('dragstart', (e) => {
    const row = e.target.closest('.page-row');
    if (!row) return;
    dragId = row.getAttribute('data-id');
    row.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
  });

  tree.addEventListener('dragend', () => {
    dragId = null;
    $$('.page-row.dragging').forEach((el) => el.classList.remove('dragging'));
    clearDropMarks();
    $('#tree').classList.remove('drop-active');
    $('#treeDrop').classList.remove('over');
  });

  tree.addEventListener('dragover', (e) => {
    const row = e.target.closest('.page-row');
    if (!row || !dragId || row.getAttribute('data-id') === dragId) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    clearDropMarks();
    const pos = positionFor(row, e);
    row.classList.add(`drop-${pos}`);
  });

  tree.addEventListener('dragleave', (e) => {
    const row = e.target.closest('.page-row');
    if (row && !row.contains(e.relatedTarget)) row.classList.remove('drop-before', 'drop-after', 'drop-child');
  });

  tree.addEventListener('drop', (e) => {
    const row = e.target.closest('.page-row');
    if (!row) return;
    e.preventDefault();
    const targetId = row.getAttribute('data-id');
    const pos = row.classList.contains('drop-child') ? 'child' : row.classList.contains('drop-before') ? 'before' : 'after';
    clearDropMarks();
    flushCanvas();
    const movingId = dragId;
    dragId = null;
    if (movingId && movingId !== targetId) movePage(movingId, targetId, pos);
  });

  const treeDrop = $('#treeDrop');
  if (treeDrop) {
    treeDrop.addEventListener('dragover', (e) => {
      if (!dragId) return;
      e.preventDefault();
      treeDrop.classList.add('over');
    });
    treeDrop.addEventListener('dragleave', () => treeDrop.classList.remove('over'));
    treeDrop.addEventListener('drop', (e) => {
      e.preventDefault();
      treeDrop.classList.remove('over');
      flushCanvas();
      const movingId = dragId;
      dragId = null;
      if (movingId) appendToRoot(movingId);
    });
  }

  const collapseBtn = $('#collapseBtn');
  if (collapseBtn) {
    collapseBtn.addEventListener('click', () => {
      const containers = allPages().filter((p) => p.type === 'container' && (p.children || []).length);
      const allCollapsed = containers.every((p) => collapsed.has(p.id));
      containers.forEach((p) => {
        if (allCollapsed) collapsed.delete(p.id);
        else collapsed.add(p.id);
      });
      renderOutline();
    });
  }
}

export function ensureCurrentVisible() {
  if (!state.currentId) return;
  const row = document.querySelector(`.page-row[data-id="${CSS.escape(state.currentId)}"]`);
  if (row) row.scrollIntoView({ block: 'nearest' });
}
