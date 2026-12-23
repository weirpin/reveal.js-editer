/* 本地单文件访问：File System Access API + IndexedDB 句柄持久化 */

const DB_NAME = 'reveal-editor-fs';
const STORE = 'handles';
const KEY = 'last-file';
const PATH_KEY = 'last-path';
const DRAFT_KEY = 'last-draft';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

async function idbGet(key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => { db.close(); resolve(req.result || null); };
    req.onerror = () => { db.close(); reject(req.error); };
  });
}

export async function saveFileHandle(handle) {
  try { await idbSet(KEY, handle); } catch (err) { /* 隐私模式等场景忽略 */ }
}

export async function loadFileHandle() {
  try { return await idbGet(KEY); } catch (err) { return null; }
}

export async function clearFileHandle() {
  try { await idbSet(KEY, null); } catch (err) { /* ignore */ }
}

export async function saveLastPath(path) {
  try { await idbSet(PATH_KEY, path || ''); } catch (err) { /* ignore */ }
}

export async function loadLastPath() {
  try { return (await idbGet(PATH_KEY)) || ''; } catch (err) { return ''; }
}

/* 未保存草稿：{ name, path, text, savedAt } */
export async function saveDraft(draft) {
  try { await idbSet(DRAFT_KEY, draft || null); } catch (err) { /* ignore */ }
}

export async function loadDraft() {
  try { return await idbGet(DRAFT_KEY); } catch (err) { return null; }
}

export async function clearDraft() {
  try { await idbSet(DRAFT_KEY, null); } catch (err) { /* ignore */ }
}

export async function pickFile() {
  if (typeof window.showOpenFilePicker !== 'function') {
    throw new Error('当前浏览器不支持 File System Access，请使用 Edge / Chrome 114+');
  }
  const handles = await window.showOpenFilePicker({
    id: 'reveal-editor',
    multiple: false,
    types: [{
      description: 'reveal.js 演示（HTML）',
      accept: { 'text/html': ['.html', '.htm'] },
    }],
  });
  return handles && handles.length ? handles[0] : null;
}

export async function pickSaveFile(suggestedName = 'index.html') {
  if (typeof window.showSaveFilePicker !== 'function') {
    throw new Error('当前浏览器不支持 File System Access，请使用 Edge / Chrome 114+');
  }
  return window.showSaveFilePicker({
    id: 'reveal-editor',
    suggestedName,
    types: [{
      description: 'reveal.js 演示（HTML）',
      accept: { 'text/html': ['.html', '.htm'] },
    }],
  });
}

export async function hasPermission(handle, mode = 'readwrite') {
  if (!handle) return false;
  try {
    return (await handle.queryPermission({ mode })) === 'granted';
  } catch (err) {
    return false;
  }
}

export async function ensurePermission(handle, mode = 'readwrite') {
  if (!handle) return false;
  try {
    if ((await handle.queryPermission({ mode })) === 'granted') return true;
    return (await handle.requestPermission({ mode })) === 'granted';
  } catch (err) {
    return false;
  }
}

export async function readDeckFile(handle) {
  const file = await handle.getFile();
  return { text: await file.text(), name: file.name, handle };
}

export async function writeDeckFile(handle, text) {
  const writable = await handle.createWritable();
  await writable.write(text);
  await writable.close();
}

export function isFsaAvailable() {
  return typeof window.showOpenFilePicker === 'function';
}
