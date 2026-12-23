/* Reveal 可视化编辑器 · 后台脚本
   打开 / 聚焦编辑器页签，记住点击插件时正在浏览的本地文件地址，
   并在副屏创建真正的全屏播放窗口 */

const EDITOR_URL = chrome.runtime.getURL('editor.html');
const TAB_KEY = 'editorTabId';
const FILE_KEY = 'lastLocalFileUrl';

async function focusExistingTab(tabId) {
  if (!tabId) return false;
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || !tab.url || !tab.url.startsWith(EDITOR_URL)) return false;
    await chrome.windows.update(tab.windowId, { focused: true });
    await chrome.tabs.update(tabId, { active: true });
    return true;
  } catch (err) {
    return false;
  }
}

async function openEditor(sourceTab) {
  const store = await chrome.storage.session.get(TAB_KEY);
  const tabId = store[TAB_KEY];
  if (await focusExistingTab(tabId)) {
    chrome.tabs.sendMessage(tabId, { type: 'reveal:captured' }).catch(() => {});
    return;
  }
  const options = { url: EDITOR_URL, active: true };
  if (sourceTab && sourceTab.id) options.openerTabId = sourceTab.id;
  const tab = await chrome.tabs.create(options);
  if (tab && tab.id) await chrome.storage.session.set({ [TAB_KEY]: tab.id });
}

async function rememberLocalFile(tab) {
  const url = tab && tab.url ? tab.url : '';
  if (!/^file:\/\//i.test(url)) return;
  try {
    await chrome.storage.local.set({ [FILE_KEY]: url });
  } catch (err) {
    /* 隐私模式等场景忽略 */
  }
}

/* 在副屏创建窗口后切成 fullscreen 窗口状态（等同 F11，无标题栏/地址栏） */
async function openAudienceWindow(bounds, url, senderWindowId) {
  try {
    const win = await chrome.windows.create({
      url,
      type: 'popup',
      focused: true,
      left: Math.round(bounds.left),
      top: Math.round(bounds.top),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height),
    });
    try {
      await chrome.windows.update(win.id, { state: 'fullscreen' });
    } catch (err) {
      /* 少数平台不支持窗口级全屏，保持窗口化 */
    }
    if (senderWindowId) {
      try { await chrome.windows.update(senderWindowId, { focused: true }); } catch (err) { /* ignore */ }
    }
    return { ok: true, windowId: win.id };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

async function closeAudienceWindow(windowId) {
  if (windowId == null) return { ok: false };
  try {
    await chrome.windows.remove(windowId);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

async function isAudienceWindowAlive(windowId) {
  if (windowId == null) return { ok: false, alive: false };
  try {
    const win = await chrome.windows.get(windowId);
    return { ok: true, alive: !!win };
  } catch (err) {
    return { ok: true, alive: false };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;
  if (msg.type === 'reveal:open-audience') {
    const senderWindowId = sender && sender.tab ? sender.tab.windowId : null;
    openAudienceWindow(msg.bounds, msg.url, senderWindowId).then(sendResponse);
    return true;
  }
  if (msg.type === 'reveal:close-audience') {
    closeAudienceWindow(msg.windowId).then(sendResponse);
    return true;
  }
  if (msg.type === 'reveal:audience-alive') {
    isAudienceWindowAlive(msg.windowId).then(sendResponse);
    return true;
  }
  return false;
});

chrome.action.onClicked.addListener(async (tab) => {
  await rememberLocalFile(tab);
  await openEditor(tab);
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const store = await chrome.storage.session.get(TAB_KEY);
  if (store[TAB_KEY] === tabId) await chrome.storage.session.remove(TAB_KEY);
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    chrome.tabs.create({ url: EDITOR_URL });
  }
});
