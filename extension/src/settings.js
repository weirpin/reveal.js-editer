/* 模型配置：扩展存储、选项页、授权、检测、模型列表 */

import { $, $$, esc, icon, toast, openDialog, closeDialog, clone } from './util.js';
import { apiType, originPattern, modelsEndpoint, testModel, listModels } from './api.js';

const STORE_KEY = 'modelConfigs';
const LOCAL_KEY = 'reveal.modelConfigs';
const MAX_MODELS = 15;
const PROMPT_KEY = 'refactorPrompts';
const PROMPT_LOCAL_KEY = 'reveal.refactorPrompts';

const DEFAULT_PROMPT_TEXT = '优化这一页的信息结构与视觉层次：要点更精炼、层级更清晰，必要时改为两栏或加入对比表格。';

const DEFAULT_PROMPTS = [
  { id: 'pm-default', name: '标准重构', text: DEFAULT_PROMPT_TEXT },
];

const TYPES = [
  ['auto', '自动识别'],
  ['openai', 'OpenAI 兼容'],
  ['anthropic', 'Anthropic'],
  ['ollama', 'Ollama'],
  ['gemini', 'Gemini'],
];

const DEFAULT_CONFIGS = [
  {
    id: 'cfg-local',
    title: '本地 Ollama',
    url: 'http://127.0.0.1:11434/api/chat',
    type: 'auto',
    apiKey: '',
    authorized: false,
    testedAt: null,
    models: [{ id: 'qwen3:14b', light: 'gray', ttfb: null }],
  },
  {
    id: 'cfg-openai',
    title: 'OpenAI 兼容',
    url: 'https://api.openai.com/v1/chat/completions',
    type: 'auto',
    apiKey: '',
    authorized: false,
    testedAt: null,
    models: [{ id: 'gpt-4.1-mini', light: 'gray', ttfb: null }],
  },
];

let configs = [];
let prompts = [];
let editingId = null;
let modelsDlgCfgId = null;
let loaded = false;
let writing = false;
let promptWriting = false;

/* ---------------- 存储 ---------------- */

function hasStorage() {
  return typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.local);
}

function hasPermissionsApi() {
  return typeof chrome !== 'undefined' && !!(chrome.permissions && chrome.permissions.request);
}

function hasLocalStorage() {
  try {
    localStorage.setItem('__reveal_probe__', '1');
    localStorage.removeItem('__reveal_probe__');
    return true;
  } catch (err) {
    return false;
  }
}

function readLocalStore() {
  if (!hasLocalStorage()) return null;
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    const data = raw ? JSON.parse(raw) : null;
    return Array.isArray(data) && data.length ? data : null;
  } catch (err) {
    return null;
  }
}

function writeLocalStore() {
  if (!hasLocalStorage()) return;
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(configs));
  } catch (err) {
    /* 配额或隐私模式，忽略 */
  }
}

async function readStore() {
  if (!hasStorage()) return readLocalStore();
  try {
    const data = await chrome.storage.local.get(STORE_KEY);
    return data && data[STORE_KEY] ? data[STORE_KEY] : null;
  } catch (err) {
    return null;
  }
}

async function writeStore() {
  if (!hasStorage()) {
    writeLocalStore();
    return;
  }
  writing = true;
  try {
    await chrome.storage.local.set({ [STORE_KEY]: configs });
  } catch (err) {
    console.error(err);
  } finally {
    setTimeout(() => { writing = false; }, 0);
  }
}

function normalizeModel(m) {
  const light = ['gray', 'green', 'red', 'testing'].includes(m && m.light) ? m.light : 'gray';
  return {
    id: String((m && m.id) || '').trim(),
    light: light === 'testing' ? 'gray' : light,
    ttfb: Number.isFinite(m && m.ttfb) ? m.ttfb : null,
    error: '',
  };
}

function normalize(list) {
  const source = Array.isArray(list) && list.length ? list : clone(DEFAULT_CONFIGS);
  const out = source
    .filter((cfg) => cfg && typeof cfg === 'object')
    .map((cfg, index) => ({
      id: String(cfg.id || `cfg-${index + 1}`),
      title: String(cfg.title || `配置 ${index + 1}`),
      url: String(cfg.url || ''),
      type: TYPES.some(([v]) => v === cfg.type) ? cfg.type : 'auto',
      apiKey: String(cfg.apiKey || ''),
      authorized: !!cfg.authorized,
      testedAt: cfg.testedAt || null,
      detecting: false,
      authorizing: false,
      models: (Array.isArray(cfg.models) && cfg.models.length ? cfg.models : [{ id: '' }])
        .slice(0, MAX_MODELS)
        .map(normalizeModel),
    }));
  return out.length ? out : clone(DEFAULT_CONFIGS).map((cfg, i) => ({
    ...cfg,
    id: `cfg-${i + 1}`,
    detecting: false,
    authorizing: false,
    models: cfg.models.map(normalizeModel),
  }));
}

export async function loadConfigs() {
  if (loaded) return configs;
  const stored = await readStore();
  configs = normalize(stored);
  const storedPrompts = await readPromptStore();
  prompts = normalizePromptList(storedPrompts);
  loaded = true;
  await syncAuthorization();
  if (!stored) await writeStore();
  if (!storedPrompts) await writePromptStore();
  return configs;
}

async function syncAuthorization() {
  if (!hasPermissionsApi() || !chrome.permissions.contains) return;
  await Promise.all(configs.map(async (cfg) => {
    const pattern = originPattern(cfg.url);
    if (!pattern) {
      cfg.authorized = false;
      return;
    }
    try {
      cfg.authorized = await chrome.permissions.contains({ origins: [pattern] });
    } catch (err) {
      cfg.authorized = false;
    }
  }));
}

export function getConfigs() {
  return configs;
}

export function getGreenModels() {
  const out = [];
  sortedConfigs().forEach((cfg, cfgIndex) => {
    cfg.models.forEach((m) => {
      const id = (m.id || '').trim();
      if (id && m.light === 'green') out.push({ cfg, cfgIndex, model: id });
    });
  });
  return out;
}

/* ---------------- 重构提示词 ---------------- */

function normalizePromptList(list) {
  const source = Array.isArray(list) ? list : [];
  const out = source
    .filter((p) => p && typeof p === 'object')
    .map((p, i) => ({
      id: String(p.id || `pm-${i + 1}`),
      name: String(p.name || `提示词 ${i + 1}`).trim() || `提示词 ${i + 1}`,
      text: String(p.text || ''),
    }));
  return out.length ? out : clone(DEFAULT_PROMPTS);
}

function promptLocalKeyForWrite() {
  return hasLocalStorage();
}

async function readPromptStore() {
  if (!hasStorage()) {
    try {
      const raw = localStorage.getItem(PROMPT_LOCAL_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (err) {
      return null;
    }
  }
  try {
    const data = await chrome.storage.local.get(PROMPT_KEY);
    return data && data[PROMPT_KEY] ? data[PROMPT_KEY] : null;
  } catch (err) {
    return null;
  }
}

async function writePromptStore() {
  if (!hasStorage()) {
    if (promptLocalKeyForWrite()) {
      try { localStorage.setItem(PROMPT_LOCAL_KEY, JSON.stringify(prompts)); } catch (err) { /* ignore */ }
    }
    return;
  }
  promptWriting = true;
  try {
    await chrome.storage.local.set({ [PROMPT_KEY]: prompts });
  } catch (err) {
    console.error(err);
  } finally {
    setTimeout(() => { promptWriting = false; }, 0);
  }
}

const ACTIVE_PROMPT_KEY = 'reveal.activePromptId';

export function getActivePromptId() {
  let saved = '';
  try { saved = localStorage.getItem(ACTIVE_PROMPT_KEY) || ''; } catch (err) { saved = ''; }
  if (prompts.some((p) => p.id === saved)) return saved;
  return prompts[0] ? prompts[0].id : '';
}

export function setActivePromptId(id) {
  if (!prompts.some((p) => p.id === id)) return false;
  try { localStorage.setItem(ACTIVE_PROMPT_KEY, id); } catch (err) { /* ignore */ }
  return true;
}

export function activePrompt() {
  const id = getActivePromptId();
  return prompts.find((p) => p.id === id) || prompts[0] || null;
}

function sortedConfigs() {
  return [...configs].sort((a, b) => a.title.localeCompare(b.title, 'zh-CN'));
}

async function persist() {
  await writeStore();
}

function nowLabel() {
  return new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

function apiTypeLabel(type) {
  const hit = TYPES.find(([v]) => v === type);
  return hit ? hit[1] : 'OpenAI 兼容';
}

function maskKey(key) {
  if (!key) return '未设置';
  if (key.length <= 10) return key;
  return `${key.slice(0, 6)}…${key.slice(-3)}`;
}

/* ---------------- 选项页渲染 ---------------- */

function modelRowHtml(cfg, m, i, edit) {
  const lightTitle = m.light === 'green'
    ? `绿灯 · 首字节 ${m.ttfb}ms · 点击单独检测`
    : m.light === 'red' ? `检测失败${m.error ? `：${m.error}` : ''} · 点击重试`
      : m.light === 'testing' ? '检测中…' : '点击单独检测此模型 ID';
  const ttfbText = m.light === 'testing' ? '检测中'
    : m.light === 'green' ? `${m.ttfb}ms`
      : m.light === 'red' ? '失败' : '未检测';
  return `<div class="model-row ${i === 0 ? 'first' : ''}" data-mi="${i}">
    <button class="m-light ${m.light}" data-test="${i}" title="${esc(lightTitle)}" aria-label="${esc(lightTitle)}"></button>
    ${edit
      ? `<input class="m-id" data-model="${i}" value="${esc(m.id)}" placeholder="模型 ID" spellcheck="false">`
      : `<span class="m-id">${esc(m.id) || '（未填写）'}</span>`}
    <span class="m-ttfb ${m.light}" title="${esc(lightTitle)}">${ttfbText}</span>
    ${edit ? `<button class="m-del" data-del-model="${i}" title="删除模型" ${cfg.models.length <= 1 ? 'disabled' : ''}>${icon('x', 'sm')}</button>` : ''}
  </div>`;
}

function cfgCardHtml(cfg) {
  const edit = editingId === cfg.id;
  const type = apiType(cfg);
  const canAuth = hasPermissionsApi();
  const greens = cfg.models.filter((m) => m.light === 'green').length;
  const typeOptions = TYPES.map(([v, l]) => `<option value="${v}" ${cfg.type === v ? 'selected' : ''}>${l}</option>`).join('');

  return `<section class="cfg-card" data-cfg="${esc(cfg.id)}">
    <div class="cfg-head">
      ${edit
        ? `<div class="cfg-title"><input data-field="title" value="${esc(cfg.title)}" aria-label="配置标题"></div>`
        : `<span class="cfg-title">${esc(cfg.title)}</span>`}
      <div class="cfg-badges">
        <span class="cfg-badge">${cfg.type === 'auto' ? '自动识别 · ' : ''}${esc(apiTypeLabel(type))}</span>
        ${canAuth
          ? `<span class="cfg-badge ${cfg.authorized ? 'ok' : 'warn'}">${cfg.authorized ? '已授权' : '未授权'}</span>`
          : '<span class="cfg-badge">直连模式</span>'}
      </div>
      <div class="cfg-actions">
        ${edit ? `<button class="mini-btn" data-cfg-get>${icon('layers', 'sm')}获取模型列表</button>` : ''}
        <button class="mini-btn" data-cfg-detect ${cfg.detecting ? 'disabled' : ''}>${cfg.detecting ? '检测中…' : '检测'}</button>
        ${edit
          ? `<button class="mini-btn primary" data-cfg-done>完成</button>`
          : `<button class="mini-btn" data-cfg-edit>${icon('settings', 'sm')}编辑</button>`}
        <button class="mini-btn danger" data-cfg-del ${configs.length <= 1 ? 'disabled' : ''}>删除</button>
      </div>
    </div>
    <div class="cfg-body">
      <div class="cfg-params">
        <div class="cfg-param"><label>API URL</label>${edit
          ? `<input data-field="url" value="${esc(cfg.url)}" placeholder="https://…/v1/chat/completions" spellcheck="false">`
          : `<div class="val">${esc(cfg.url) || '—'}</div>`}</div>
        <div class="cfg-param"><label>接口类型</label>${edit
          ? `<select data-field="type">${typeOptions}</select>`
          : `<div class="val">${esc(apiTypeLabel(type))}</div>`}</div>
        <div class="cfg-param"><label>API Key</label>${edit
          ? `<input data-field="apiKey" value="${esc(cfg.apiKey)}" placeholder="sk-…" spellcheck="false">`
          : `<div class="val">${esc(maskKey(cfg.apiKey))}</div>`}</div>
      </div>
      <div class="cfg-model-head">
        <span>模型 ID</span>
        <span class="cfg-model-count">${cfg.models.length}/${MAX_MODELS} · 绿灯 ${greens}</span>
        ${edit ? `<button class="mini-btn" data-cfg-add-model ${cfg.models.length >= MAX_MODELS ? 'disabled' : ''}>${icon('plus', 'sm')}添加模型</button>` : ''}
      </div>
      ${cfg.models.map((m, i) => modelRowHtml(cfg, m, i, edit)).join('')}
    </div>
    <div class="cfg-foot">
      ${canAuth
        ? (cfg.authorized
          ? `${icon('check', 'sm')} 此配置已独立授权`
          : `<span class="unauth">${icon('lock', 'sm')} 未授权：检测与重构可能被浏览器拦截</span>`)
        : `<span class="models-note">${icon('info', 'sm')} 当前环境不支持扩展授权，检测与重构走直连请求</span>`}
      <span class="grow"></span>
      <span>${cfg.detecting ? '串行检测中…' : cfg.testedAt ? `最近检测 ${cfg.testedAt}` : '尚未检测'}</span>
      ${canAuth ? `<button class="mini-btn" data-cfg-auth ${cfg.authorizing ? 'disabled' : ''}>${cfg.authorizing ? '授权中…' : cfg.authorized ? '重新授权' : '授权'}</button>` : ''}
    </div>
  </section>`;
}

function promptCardHtml(p) {
  const active = getActivePromptId() === p.id;
  return `<section class="cfg-card prompt-card ${active ? 'active' : ''}" data-prompt="${esc(p.id)}">
    <div class="cfg-head">
      <div class="cfg-title"><input data-prompt-field="name" value="${esc(p.name)}" aria-label="提示词名称"></div>
      <div class="cfg-badges">
        ${active ? '<span class="cfg-badge ok">当前使用</span>' : ''}
        <span class="cfg-badge">${p.text.length} 字</span>
      </div>
      <div class="cfg-actions">
        ${active
          ? '<button class="mini-btn" disabled>使用中</button>'
          : '<button class="mini-btn primary" data-prompt-active>设为当前</button>'}
        <button class="mini-btn danger" data-prompt-del ${prompts.length <= 1 ? 'disabled' : ''}>删除</button>
      </div>
    </div>
    <div class="cfg-body">
      <textarea class="prompt-text" data-prompt-field="text" rows="4" spellcheck="false" placeholder="描述如何重构当前页，例如：改为两栏布局、要点更精炼、加一个对比表格…">${esc(p.text)}</textarea>
    </div>
  </section>`;
}

function renderPrompts() {
  const root = $('#optPrompts');
  if (!root) return;
  const active = activePrompt();
  root.innerHTML = `<div class="opt-sec-head">
      <strong>重构提示词</strong>
      <span>${prompts.length} 条 · 源码面板「重构此页」自动调用当前使用的一条</span>
      <div class="grow"></div>
      <button class="btn ghost" data-prompt-add>${icon('plus', 'sm')}新增提示词</button>
    </div>
    <div class="opt-cards">${prompts.map(promptCardHtml).join('')}</div>
    <div class="opt-sec-note">${icon('info', 'sm')} 当前使用：${esc(active ? active.name : '—')}</div>`;
  bindPrompts(root);
}

function bindPrompts(root) {
  root.onclick = (e) => {
    if (e.target.closest('[data-prompt-add]')) {
      addPrompt();
      return;
    }
    const card = e.target.closest('[data-prompt]');
    if (!card) return;
    const id = card.getAttribute('data-prompt');
    if (e.target.closest('[data-prompt-active]')) {
      if (setActivePromptId(id)) {
        persistPrompts();
        renderPrompts();
        toast('已切换当前使用的提示词');
      }
      return;
    }
    if (e.target.closest('[data-prompt-del]')) {
      if (prompts.length <= 1) {
        toast('至少保留一条提示词', 'err');
        return;
      }
      const target = prompts.find((p) => p.id === id);
      if (!confirm(`删除提示词「${target ? target.name : id}」？`)) return;
      prompts = prompts.filter((p) => p.id !== id);
      if (getActivePromptId() === id) setActivePromptId(prompts[0].id);
      persistPrompts();
      renderPrompts();
      toast('提示词已删除');
    }
  };

  root.onchange = (e) => {
    const field = e.target.getAttribute('data-prompt-field');
    const card = e.target.closest('[data-prompt]');
    if (!field || !card) return;
    const p = prompts.find((x) => x.id === card.getAttribute('data-prompt'));
    if (!p) return;
    if (field === 'name') {
      const v = e.target.value.trim();
      if (!v) {
        toast('提示词名称不能为空', 'err');
        renderPrompts();
        return;
      }
      p.name = v;
      persistPrompts();
      renderPrompts();
      return;
    }
    p.text = e.target.value;
    /* 正文只落盘不重绘，避免打断连续输入 */
    persistPrompts();
    const badge = card.querySelector('.cfg-badges .cfg-badge:last-child');
    if (badge) badge.textContent = `${p.text.length} 字`;
  };
}

async function persistPrompts() {
  await writePromptStore();
  window.dispatchEvent(new CustomEvent('reveal:prompts'));
}

function addPrompt() {
  let seq = prompts.length + 1;
  let name = `提示词 ${seq}`;
  while (prompts.some((p) => p.name === name)) name = `提示词 ${++seq}`;
  const item = { id: `pm-${Date.now()}`, name, text: DEFAULT_PROMPT_TEXT };
  prompts.push(item);
  setActivePromptId(item.id);
  persistPrompts();
  renderPrompts();
  toast('已新增提示词');
}

export function renderOptions() {
  const root = $('#optCards');
  if (!root) return;
  const list = sortedConfigs();
  const modelCount = list.reduce((n, c) => n + c.models.length, 0);
  const summary = $('#optSummary');
  if (summary) summary.textContent = `${list.length} 个配置 · ${modelCount} 个模型 ID`;
  root.innerHTML = list.map(cfgCardHtml).join('');
  renderPrompts();
  bindOptions();
}

/* ---------------- 选项页事件 ---------------- */

function cfgOfCard(el) {
  const card = el && el.closest ? el.closest('.cfg-card') : null;
  if (!card) return null;
  return configs.find((c) => c.id === card.getAttribute('data-cfg')) || null;
}

function bindOptions() {
  const root = $('#optCards');
  if (!root) return;

  root.onclick = (e) => {
    const cfg = cfgOfCard(e.target);
    if (!cfg) return;

    const light = e.target.closest('[data-test]');
    if (light) {
      testOne(cfg, Number(light.getAttribute('data-test')));
      return;
    }
    if (e.target.closest('[data-cfg-edit]')) {
      editingId = cfg.id;
      renderOptions();
      return;
    }
    if (e.target.closest('[data-cfg-done]')) {
      editingId = null;
      persist();
      renderOptions();
      toast('配置已自动保存到扩展存储');
      return;
    }
    if (e.target.closest('[data-cfg-detect]')) {
      detectConfig(cfg);
      return;
    }
    if (e.target.closest('[data-cfg-auth]')) {
      authorizeConfig(cfg);
      return;
    }
    if (e.target.closest('[data-cfg-get]')) {
      openModelsDialog(cfg);
      return;
    }
    if (e.target.closest('[data-cfg-add-model]')) {
      if (cfg.models.length >= MAX_MODELS) {
        toast(`每个配置最多 ${MAX_MODELS} 条模型 ID`, 'err');
        return;
      }
      cfg.models.push({ id: '', light: 'gray', ttfb: null, error: '' });
      persist();
      renderOptions();
      const rows = $$(`.cfg-card[data-cfg="${CSS.escape(cfg.id)}"] .model-row input.m-id`);
      if (rows.length) rows[rows.length - 1].focus();
      return;
    }
    if (e.target.closest('[data-cfg-del]')) {
      if (configs.length <= 1) {
        toast('至少保留一个配置', 'err');
        return;
      }
      if (!confirm(`删除配置「${cfg.title}」及其 ${cfg.models.length} 条模型 ID？`)) return;
      configs = configs.filter((c) => c.id !== cfg.id);
      if (editingId === cfg.id) editingId = null;
      persist();
      renderOptions();
      toast('配置已删除');
      return;
    }
    const delRow = e.target.closest('[data-del-model]');
    if (delRow) {
      if (cfg.models.length <= 1) {
        toast('至少保留一条模型 ID', 'err');
        return;
      }
      cfg.models.splice(Number(delRow.getAttribute('data-del-model')), 1);
      persist();
      renderOptions();
    }
  };

  root.onchange = (e) => {
    const cfg = cfgOfCard(e.target);
    if (!cfg) return;
    const field = e.target.getAttribute('data-field');

    if (field === 'title') {
      const v = e.target.value.trim();
      if (!v) {
        toast('配置标题不能为空', 'err');
        renderOptions();
        return;
      }
      if (configs.some((c) => c !== cfg && c.title === v)) {
        toast('配置标题不可重复', 'err');
        renderOptions();
        return;
      }
      cfg.title = v;
      persist();
      renderOptions();
      toast('标题已保存 · 卡片按标题升序');
      return;
    }
    if (field === 'url') {
      const next = e.target.value.trim();
      const before = originPattern(cfg.url);
      cfg.url = next;
      if (originPattern(next) !== before) cfg.authorized = false;
      persist();
      renderOptions();
      return;
    }
    if (field === 'type') {
      cfg.type = e.target.value;
      persist();
      renderOptions();
      return;
    }
    if (field === 'apiKey') {
      cfg.apiKey = e.target.value.trim();
      persist();
      renderOptions();
      return;
    }
    const modelIndex = e.target.getAttribute('data-model');
    if (modelIndex !== null) {
      const m = cfg.models[Number(modelIndex)];
      if (!m) return;
      m.id = e.target.value.trim();
      m.light = 'gray';
      m.ttfb = null;
      m.error = '';
      persist();
      renderOptions();
    }
  };
}

/* ---------------- 授权 / 检测 ---------------- */

async function authorizeConfig(cfg) {
  const pattern = originPattern(cfg.url);
  if (!pattern) {
    toast('API URL 需要是以 http:// 或 https:// 开头的地址', 'err');
    return;
  }
  if (!hasPermissionsApi()) {
    toast('当前环境不支持扩展授权：已按直连模式运行，可直接点「检测」', 'ok', 4200);
    return;
  }
  cfg.authorizing = true;
  renderOptions();
  try {
    const granted = await chrome.permissions.request({ origins: [pattern] });
    cfg.authorized = !!granted;
    if (granted) toast(`已授权 ${pattern}`);
    else toast('授权被取消', 'err');
  } catch (err) {
    toast(`授权失败：${err.message}`, 'err');
  } finally {
    cfg.authorizing = false;
    await persist();
    renderOptions();
  }
}

async function testOne(cfg, index) {
  const m = cfg.models[index];
  if (!m || !m.id.trim()) {
    toast('先填写模型 ID', 'err');
    return;
  }
  if (cfg.models.some((x) => x.light === 'testing')) {
    toast('正在检测中，请稍候', 'err');
    return;
  }
  m.light = 'testing';
  m.ttfb = null;
  m.error = '';
  renderOptions();
  const res = await testModel(cfg, m.id.trim());
  m.light = res.ok ? 'green' : 'red';
  m.ttfb = res.ok ? res.ttfb : null;
  m.error = res.ok ? '' : res.error || '';
  cfg.testedAt = nowLabel();
  await persist();
  renderOptions();
  toast(res.ok ? `${m.id} 可用 · 首字节 ${res.ttfb}ms` : `${m.id} 检测失败：${res.error || '未知错误'}`, res.ok ? 'ok' : 'err', 3600);
}

async function detectConfig(cfg) {
  if (cfg.detecting) return;
  if (cfg.models.every((m) => !m.id.trim())) {
    toast('先填写至少一个模型 ID', 'err');
    return;
  }
  cfg.detecting = true;
  cfg.models.forEach((m) => {
    m.light = 'testing';
    m.ttfb = null;
    m.error = '';
  });
  renderOptions();
  let ok = 0;
  for (const m of cfg.models) {
    if (!m.id.trim()) {
      m.light = 'red';
      m.ttfb = null;
      m.error = '模型 ID 为空';
      renderOptions();
      continue;
    }
    const res = await testModel(cfg, m.id.trim());
    m.light = res.ok ? 'green' : 'red';
    m.ttfb = res.ok ? res.ttfb : null;
    m.error = res.ok ? '' : res.error || '';
    if (res.ok) ok++;
    renderOptions();
  }
  cfg.detecting = false;
  cfg.testedAt = nowLabel();
  await persist();
  renderOptions();
  toast(`串行检测完成 · ${ok}/${cfg.models.length} 个模型可用`);
}

/* ---------------- 获取模型列表 ---------------- */

async function openModelsDialog(cfg) {
  modelsDlgCfgId = cfg.id;
  const dialog = $('#dlgModels');
  if (!dialog) return;
  $('#modelsSub').textContent = `按 API URL 推导 · ${cfg.title} · ${apiTypeLabel(apiType(cfg))}`;
  $('#modelsUrl').textContent = `GET ${modelsEndpoint(cfg)}`;
  $('#modelPicks').innerHTML = '<div class="models-note">正在读取模型列表…</div>';
  openDialog('dlgModels');

  try {
    const { url, models } = await listModels(cfg);
    $('#modelsUrl').textContent = `GET ${url}`;
    if (!models.length) {
      $('#modelPicks').innerHTML = '<div class="models-note">接口没有返回模型，可关闭后手动添加模型 ID。</div>';
      return;
    }
    const existing = cfg.models.map((m) => m.id.trim()).filter(Boolean);
    $('#modelPicks').innerHTML = models.map((id) => {
      const keep = existing.includes(id);
      return `<label class="model-pick">
        <input type="checkbox" value="${esc(id)}" ${keep ? 'checked disabled' : ''}>
        <span>${esc(id)}</span>${keep ? '<span class="keep">已存在 · 保留原灯</span>' : ''}
      </label>`;
    }).join('');
  } catch (err) {
    $('#modelPicks').innerHTML = `<div class="models-note">读取失败：${esc(err.message)}<br>可关闭后手动添加模型 ID。</div>`;
  }
}

async function confirmModels() {
  const cfg = configs.find((c) => c.id === modelsDlgCfgId);
  if (!cfg) return;
  const picked = $$('#modelPicks input')
    .filter((i) => i.checked && !i.disabled)
    .map((i) => i.value);
  if (!picked.length) {
    toast('没有勾选新增模型 ID', 'err');
    closeDialog('dlgModels');
    return;
  }
  const room = Math.max(0, MAX_MODELS - cfg.models.length);
  const added = picked.slice(0, room).map((id) => ({ id, light: 'gray', ttfb: null, error: '' }));
  cfg.models.push(...added);
  closeDialog('dlgModels');
  await persist();
  renderOptions();
  if (picked.length > room) toast(`超出 ${MAX_MODELS} 条上限，已截断 ${picked.length - room} 条`, 'err', 3600);
  if (!added.length) return;

  for (const m of added) {
    if (cfg.models.some((x) => x.light === 'testing')) break;
    m.light = 'testing';
    renderOptions();
    const res = await testModel(cfg, m.id);
    m.light = res.ok ? 'green' : 'red';
    m.ttfb = res.ok ? res.ttfb : null;
    m.error = res.ok ? '' : res.error || '';
    renderOptions();
  }
  cfg.testedAt = nowLabel();
  await persist();
  renderOptions();
  const greens = added.filter((m) => m.light === 'green').length;
  toast(`新增 ${added.length} 条 · ${greens} 个可用 · 旧条目保留原灯`);
}

function addConfig() {
  let seq = configs.length + 1;
  let title = `新配置 ${seq}`;
  while (configs.some((c) => c.title === title)) title = `新配置 ${++seq}`;
  const cfg = {
    id: `cfg-${Date.now()}`,
    title,
    url: 'https://api.openai.com/v1/chat/completions',
    type: 'auto',
    apiKey: '',
    authorized: false,
    testedAt: null,
    detecting: false,
    authorizing: false,
    models: [{ id: '', light: 'gray', ttfb: null, error: '' }],
  };
  configs.push(cfg);
  editingId = cfg.id;
  persist();
  renderOptions();
  toast('已新增配置 · 填写参数后点检测');
}

/* ---------------- 初始化 ---------------- */

export function initSettings() {
  const addBtn = $('#optAddCfg');
  if (addBtn) addBtn.addEventListener('click', addConfig);
  const confirmBtn = $('#modelsConfirm');
  if (confirmBtn) confirmBtn.addEventListener('click', confirmModels);

  if (hasStorage() && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      if (!promptWriting && changes[PROMPT_KEY]) {
        prompts = normalizePromptList(changes[PROMPT_KEY].newValue);
        renderPrompts();
        window.dispatchEvent(new CustomEvent('reveal:prompts'));
      }
      if (writing || !changes[STORE_KEY]) return;
      configs = normalize(changes[STORE_KEY].newValue);
      renderOptions();
      window.dispatchEvent(new CustomEvent('reveal:configs'));
    });
  }
}
