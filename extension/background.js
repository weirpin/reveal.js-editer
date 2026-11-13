/* Reveal 可视化编辑器 · 后台脚本
   打开 / 聚焦编辑器页签，并记住点击插件时正在浏览的本地文件地址 */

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
