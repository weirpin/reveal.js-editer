/* 编辑状态：单文件演示、页面树、历史、保存 */

import { buildIndex, parseDeck } from './parse.js';
import { clone, toast } from './util.js';
import { writeDeckFile } from './fs.js';

export const state = {
  file: null,          // { name, handle }
  text: '',            // 当前 HTML 文本（可含未保存改动）
  original: '',        // 磁盘上的原文
  title: '',
  config: { theme: 'white', options: { width: 960, height: 540 } },
  pages: [],
  indexMeta: null,
  deckStyles: [],      // 文件内 <style>（只读注入预览）
  externalCss: 0,      // 外部样式表数量（仅用于提示）
  currentId: null,
  sideTab: 'outline',
  mode: 'visual',
  zoom: 1,
  showGrid: true,
  showGuides: true,
  selection: null,
  undo: [],
  redo: [],
  dirty: false,
};

const listeners = new Set();
export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit(reason) {
  listeners.forEach((fn) => {
    try { fn(reason); } catch (err) { console.error(err); }
  });
}
export { emit };

export function initFile({ name, handle, text, deck }) {
  state.file = { name, handle: handle || null };
  state.text = text;
  state.original = text;
  state.title = deck.title;
  state.config = deck.config;
  state.pages = deck.pages;
  state.indexMeta = deck.meta;
  state.deckStyles = deck.styles || [];
  state.externalCss = deck.externalCss || 0;
  state.currentId = firstLeafId(state.pages);
  state.undo = [];
  state.redo = [];
  state.selection = null;
  state.mode = 'visual';
  state.sideTab = 'outline';
  state.dirty = false;
  emit('project');
}

export function hasFile() {
  return !!state.file;
}

export function isDirty() {
  return state.dirty;
}

function firstLeafId(pages) {
  for (const p of pages) {
    if (p.type === 'container' && p.children.length) return firstLeafId(p.children);
    if (p.type !== 'container') return p.id;
  }
  return pages[0] ? pages[0].id : null;
}

export function allPages(pages = state.pages, out = []) {
  pages.forEach((p) => {
    out.push(p);
    if (p.children && p.children.length) allPages(p.children, out);
  });
  return out;
}

export function contentPages() {
  return allPages().filter((p) => p.type !== 'container');
}

export function findPage(id, pages = state.pages) {
  for (let i = 0; i < pages.length; i++) {
    if (pages[i].id === id) return pages[i];
    if (pages[i].children && pages[i].children.length) {
      const hit = findPage(id, pages[i].children);
      if (hit) return hit;
    }
  }
  return null;
}

export function locate(id, pages = state.pages, parent = null) {
  for (let i = 0; i < pages.length; i++) {
    if (pages[i].id === id) return { page: pages[i], list: pages, index: i, parent };
    if (pages[i].children && pages[i].children.length) {
      const hit = locate(id, pages[i].children, pages[i]);
      if (hit) return hit;
    }
  }
  return null;
}

export function currentPage() {
  return findPage(state.currentId);
}

function refreshDirty() {
  state.dirty = state.text !== state.original;
  return state.dirty;
}

export function rebuildIndex() {
  if (!state.indexMeta) return;
  state.text = buildIndex(state);
  refreshDirty();
}

export function snapshot() {
  return JSON.stringify({
    title: state.title,
    config: state.config,
    pages: state.pages,
    indexMeta: state.indexMeta,
    text: state.text,
    currentId: state.currentId,
  });
}

export function pushUndo() {
  if (!state.file) return;
  state.undo.push(snapshot());
  if (state.undo.length > 60) state.undo.shift();
  state.redo = [];
  emit('history');
}

function restore(json) {
  const snap = JSON.parse(json);
  state.title = snap.title;
  state.config = snap.config;
  state.pages = snap.pages;
  state.indexMeta = snap.indexMeta;
  state.text = snap.text;
  state.currentId = snap.currentId;
  state.selection = null;
  refreshDirty();
  emit('restore');
}

export function undo() {
  if (!state.undo.length) return false;
  state.redo.push(snapshot());
  restore(state.undo.pop());
  return true;
}

export function redo() {
  if (!state.redo.length) return false;
  state.undo.push(snapshot());
  restore(state.redo.pop());
  return true;
}

export function setCurrent(id) {
  if (!findPage(id)) return;
  state.currentId = id;
  state.selection = null;
  emit('current');
}

/* ---------------- 页面编辑 ---------------- */

export function markPageDirty(page) {
  if (!page) return;
  page.dirty = true;
  rebuildIndex();
  emit('content');
}

export function setPageContent(id, content) {
  const page = findPage(id);
  if (!page || page.type === 'container') return;
  page.content = content;
  markPageDirty(page);
}

export function setPageNotes(id, notes) {
  const page = findPage(id);
  if (!page) return;
  const next = String(notes == null ? '' : notes).replace(/\r\n?/g, '\n');
  if ((page.notes || '') === next) return;
  page.notes = next;
  markPageDirty(page);
}

export function setPageClasses(id, classes) {
  const page = findPage(id);
  if (!page) return;
  const next = classes.trim();
  if (page.classes === next) return;
  page.classes = next;
  markPageDirty(page);
}

export function setPageAttrs(id, attrs) {
  const page = findPage(id);
  if (!page) return;
  const next = (attrs || [])
    .filter((a) => a && a.name)
    .map((a) => ({ name: String(a.name).toLowerCase(), value: a.value == null ? '' : String(a.value) }));
  if (JSON.stringify(page.attrs || []) === JSON.stringify(next)) return;
  page.attrs = next;
  markPageDirty(page);
}

export function renamePage(id, title) {
  const page = findPage(id);
  if (!page) return;
  page.title = title.trim() || page.title;
  page.titleCustom = true;
  markPageDirty(page);
}

function uniqueId(base) {
  let id = base;
  let n = 1;
  while (findPage(id)) {
    n++;
    id = `${base}-${n}`;
  }
  return id;
}

export function nextPageId() {
  const nums = allPages().map((p) => {
    const m = String(p.id).match(/^page-(\d+)/);
    return m ? Number(m[1]) : 0;
  });
  return `page-${Math.max(0, ...nums) + 1}`;
}

export function addPage(type = 'html', opts = {}) {
  if (!state.file) return null;
  pushUndo();
  const id = uniqueId(opts.id || nextPageId());
  const page = {
    id,
    classes: '',
    attrs: [],
    notes: '',
    type: 'html',
    kind: 'default',
    title: '新页面',
    titleCustom: true,
    content: '<h2 class="slide-title">新页面</h2>\n<p>在这里补充内容。</p>',
    children: [],
    rawText: null,
    dirty: true,
  };

  if (opts.parentId) {
    const parent = findPage(opts.parentId);
    if (parent && parent.type === 'container') {
      parent.children.push(page);
      parent.dirty = true;
    } else {
      state.pages.push(page);
    }
  } else if (opts.afterId) {
    const loc = locate(opts.afterId);
    if (loc) loc.list.splice(loc.index + 1, 0, page);
    else state.pages.push(page);
  } else {
    state.pages.push(page);
  }

  rebuildIndex();
  state.currentId = id;
  state.selection = null;
  emit('structure');
  return page;
}

export function duplicatePage(id) {
  const loc = locate(id);
  if (!loc) return null;
  pushUndo();
  const source = loc.page;
  const copy = clone(source);
  copy.id = uniqueId(`${source.id}-copy`);
  copy.dirty = true;
  copy.rawText = null;
  copy.title = `${source.title} 副本`;
  copy.titleCustom = true;
  if (copy.children && copy.children.length) {
    const reid = (pages, prefix) => {
      pages.forEach((p, i) => {
        p.id = uniqueId(`${prefix}-${i + 1}`);
        p.dirty = true;
        p.rawText = null;
        if (p.children && p.children.length) reid(p.children, `${p.id}-c`);
      });
    };
    reid(copy.children, copy.id);
  }
  loc.list.splice(loc.index + 1, 0, copy);
  rebuildIndex();
  state.currentId = copy.id;
  emit('structure');
  return copy;
}

export function deletePage(id) {
  const loc = locate(id);
  if (!loc) return;
  pushUndo();
  const [removed] = loc.list.splice(loc.index, 1);
  if (state.currentId === id || (removed.children || []).some((c) => c.id === state.currentId)) {
    const flat = contentPages();
    state.currentId = flat.length ? flat[Math.min(loc.index, flat.length - 1)].id : null;
  }
  rebuildIndex();
  emit('structure');
}

export function movePage(dragId, targetId, position) {
  if (!dragId || !targetId || dragId === targetId) return false;
  const from = locate(dragId);
  if (!from) return false;
  const target = findPage(targetId);
  if (!target) return false;
  if (allPages([from.page]).some((p) => p.id === targetId)) return false;

  pushUndo();
  const [moved] = from.list.splice(from.index, 1);

  if (position === 'child') {
    if (target.type !== 'container') {
      const child = {
        id: uniqueId(`${target.id}-1`),
        classes: target.classes,
        attrs: (target.attrs || []).slice(),
        notes: target.notes,
        type: 'html',
        kind: target.kind,
        title: target.title,
        titleCustom: target.titleCustom,
        content: target.content,
        children: [],
        rawText: null,
        dirty: true,
      };
      target.type = 'container';
      target.kind = 'container';
      target.content = '';
      target.children = [child];
      target.dirty = true;
      target.rawText = null;
      if (!target.titleCustom) target.title = '垂直分组';
    }
    target.dirty = true;
    target.children.push(moved);
  } else {
    const to = locate(targetId);
    if (!to) return false;
    const index = position === 'before' ? to.index : to.index + 1;
    to.list.splice(index, 0, moved);
  }

  rebuildIndex();
  emit('structure');
  return true;
}

export function appendToRoot(dragId) {
  if (!dragId) return;
  const from = locate(dragId);
  if (!from) return;
  if (from.list === state.pages && from.index === state.pages.length - 1) return;
  pushUndo();
  const [moved] = from.list.splice(from.index, 1);
  state.pages.push(moved);
  rebuildIndex();
  emit('structure');
}

export function setDeckTitle(title) {
  if (!state.file) return;
  state.title = title;
  state.text = state.text.replace(/<title>[\s\S]*?<\/title>/i, `<title>${title.replace(/[<>&]/g, '')}</title>`);
  refreshDirty();
  emit('meta');
}

/* ---------------- 文本 / 保存 ---------------- */

export function setDeckText(text) {
  state.text = text;
  refreshDirty();
}

export async function saveDeck() {
  if (!state.file) throw new Error('尚未打开文件');
  const handle = state.file.handle;
  if (!handle) throw new Error('没有文件句柄');
  await writeDeckFile(handle, state.text);
  state.original = state.text;
  refreshDirty();
  emit('saved');
}

/* ---------------- 源码模式 / 重新解析 ---------------- */

export function reparseDeck(text, { keepCurrent = true } = {}) {
  const deck = parseDeck(text, state.title || '未命名演示');
  const current = state.currentId;
  state.pages = deck.pages;
  state.indexMeta = deck.meta;
  state.config = deck.config;
  state.title = deck.title;
  state.deckStyles = deck.styles || [];
  state.externalCss = deck.externalCss || 0;
  state.text = text;
  refreshDirty();
  if (keepCurrent && current && findPage(current)) state.currentId = current;
  else state.currentId = firstLeafId(state.pages);
  state.selection = null;
  emit('reparse');
}

export function notify(msg, kind = 'ok', ms) {
  toast(msg, kind, ms);
}
