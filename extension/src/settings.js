/* 模型配置：扩展存储、选项页、授权、检测、模型列表 */

import { $, $$, esc, icon, toast, openDialog, closeDialog, clone } from './util.js';
import { apiType, originPattern, modelsEndpoint, testModel, listModels, prewarmConfigs } from './api.js';

const STORE_KEY = 'modelConfigs';
const LOCAL_KEY = 'reveal.modelConfigs';
const MAX_MODELS = 15;
const PROMPT_KEY = 'refactorPrompts';
const PROMPT_LOCAL_KEY = 'reveal.refactorPrompts';

const OLD_DEFAULT_PROMPT_TEXT = '优化这一页的信息结构与视觉层次：要点更精炼、层级更清晰，必要时改为两栏或加入对比表格。';
const DEFAULT_ACTIVE_PROMPT_ID = 'pm-builtin-swiss';

/* 模板字符串按最小缩进裁剪，保留条目内部的相对缩进 */
function promptText(raw) {
  const lines = String(raw).replace(/^\n+|\n+$/g, '').split('\n');
  const pads = lines.filter((l) => l.trim()).map((l) => l.match(/^[ \t]*/)[0].length);
  const pad = pads.length ? Math.min(...pads) : 0;
  return lines.map((l) => l.slice(pad)).join('\n');
}

const BUILTIN_PROMPTS = [
  {
    id: 'pm-builtin-concise',
    name: '精简词',
    text: promptText(`
      遵循原文，对文字内容重构，同时重构当前这一页的信息结构、视觉层次、布局版式、页面内元素排版、分栏、位置、留白；使页面视觉效果更平衡、更可视化。风格为以瑞士国际风（统一为白底），用色不超过3种（白底 + 黑色 + 红色，黑色和红色做为主色）
      1、文字只做排版性改动：不改变原意和事实，允许删减句末句号、加粗关键字词、换行分点、提炼小标题；在遵循原文的前提下可以压缩文字长度
      2、所有字体使用微软雅黑（font-family: "Microsoft YaHei", "微软雅黑", sans-serif）
      3、句末不要使用句号，关键字词加粗，重点加粗
      4、高度可视化（逻辑可视化、数据可视化、信息图形可视化），也可以多使用箭头流，加入必要的图标，提升可阅读性
      5、每页PPT根据页面内容匹配合适版式，丰富视觉层次，避免页面单调。可用版式清单：引文式、留白式、纯色块式、全图蒙版型、左右分割版、上下分割版、中轴居中对称版、多栏栅格并列版、流程版式、时间轴版式、矩阵四象限版、总分辐射版、对比版式、Bento 便当盒版式、斜置版式、环绕式、三角构图版、破框版式、文字主导海报版、表格版式、图表独占版式、组织结构图版式、循环闭环版式、反白版、卡片式
      6、构图与安全边距：控制单一视觉重心，搭建清晰视觉流；所有核心内容收纳在版心内，文字不超出安全边距（在 section 的 style 中写 padding，建议上下约 7%、左右约 5%）；保持构图平衡，善用负空间（留白），统一对齐轴，控制间距
      7、图片与图表：全图蒙版型 / 全图版式仅在原文已有图片时使用，无图时用纯色块、几何图形或渐变替代，禁止新增外链图片；图表用纯 HTML/CSS/内联 SVG 实现，不引入外部图表库
      8、图标使用规范：
         1）图标库：Font Awesome 6，统一【线性（regular）】风格，整套版式保持一致，不混搭填充 / 卡通 / 3D 图标
         2）只选 Font Awesome 6 Free 确实提供 regular 样式的图标；找不到贴切且可用的 regular 图标就不加图标，不得混用 solid
         3）判定原则：只有图标可以降低理解成本、起到分类标识作用时才添加；如果含义模糊、找不到贴切图标、页面是单句结论 / 公式 / 图表大图，一律不加图标
         4）摆放规则：图标放在对应文字条目左侧，图标语义和文字强相关，拒绝牵强、谐音、装饰性图标
         5）排版规则：不要批量给所有列表项都配图标，同组分类可以统一图标，无关条目按需选择
         6）排版规则：不要一页出现超过 6 个不同图标
      9、动画与页面转场克制使用：使用 reveal.js 原生能力（fragment 分步出现、Auto-Animate、页面转场 fade/slide/zoom、背景转场），优先选用 fade 或 slide 等平滑克制的转场，避免花哨冗余动效`),
  },
  {
    id: 'pm-builtin-swiss',
    name: '瑞士国际风',
    text: promptText(`
      要求：
      1、风格为瑞士国际风：减少不必要的修饰元素；配色为黑白灰 + 单点红，网格、对齐、留白，构成可预测的阅读秩序，形式追随功能，装饰让位于可读性
      2、所有字体使用微软雅黑（font-family: "Microsoft YaHei", "微软雅黑", sans-serif）
      3、句末不要使用句号，关键字词加粗，重点加粗
      4、高度可视化（逻辑可视化、数据可视化、信息图形可视化），也可以多使用箭头流,加入必要的图标，提升可阅读性
      5、每页PPT根据页面内容匹配合适版式，丰富视觉层次，避免页面单调。可用版式清单：
         1）引文式、留白式、纯色块式、全图蒙版型、左右分割版、上下分割版、中轴居中对称版
         2）多栏栅格并列版、流程版式、时间轴版式、矩阵四象限版、总分辐射版、对比版式、Bento 便当盒版式
         3）斜置版式、环绕式、三角构图版、破框版式、文字主导海报版、表格版式、图表独占版式
         4）组织结构图版式、循环闭环版式、反白版、卡片式
      6、选好版式后，遵循以下构图规则：
         1）控制单一视觉重心，搭建清晰视觉流；所有核心内容收纳在版心内，文字不超出安全边距
         2）满版底色 / 全图版式预留出血
         3）维持构图平衡
         4）善用负空间（留白）
         5）统一对齐轴排布模块
         6）控制间距，保证页面呼吸感
      7、排版遵循 CRAP 四大设计原则：
         1）对齐、对比、重复、亲密性，梳理清晰信息层级，做好信息降噪
         2）保证视觉权重合理、整体风格统一克制，具备良好叙事逻辑，减少多余视觉干扰
      8、动画与页面转场克制使用
         1）使用 reveal.js 原生能力：fragment 分步出现、Auto-Animate、页面转场（fade/slide/zoom 等）与背景转场，控制动画时序、延迟与持续时长
         2）优先选用 fade 或 slide 等平滑克制的转场，避免花哨冗余动效
      9、图表可视化规范清晰
         1）数据可视化，合理使用图例、坐标轴、刻度、数据标签、环形图、柱状图、折线图、漏斗图、瀑布图、甘特图、阈值、标注注释、对比基准
         2）匹配数据叙事，保证图表信息易读直观
         3）图表用纯 HTML/CSS/内联 SVG 实现，不引入外部图表库
      10、图标使用规范：
         1)图标库：Font Awesome 6，统一【线性（regular）】风格，整套版式保持一致，不混搭填充 / 卡通 / 3D 图标
         2)只选 Font Awesome 6 Free 确实提供 regular 样式的图标；找不到贴切且可用的 regular 图标就不加图标，不得混用 solid
         3)判定原则：只有图标可以降低理解成本、起到分类标识作用时才添加；如果含义模糊、找不到贴切图标、页面是单句结论 / 公式 / 图表大图，一律不加图标
         4)摆放规则：图标放在对应文字条目左侧，图标语义和文字强相关，拒绝牵强、谐音、装饰性图标
         5)排版规则：文字只做排版性改动，不改变原意和事实：允许删减句末句号、加粗关键字词、换行分点、提炼小标题；不修改、删减、润色原本的文字内容
         6)排版规则：不要批量给所有列表项都配图标，同组分类可以统一图标，无关条目按需选择
         7)排版规则：不要一页出现超过 6 个不同图标
      11、图片与全图版式：全图蒙版型 / 全图版式仅在原文已有图片时使用，无图时用纯色块、几何图形或渐变替代，禁止新增外链图片`),
  },
  {
    id: 'pm-builtin-brutal',
    name: '粗野风',
    text: promptText(`
      要求：
      1、风格为粗野风：配色为黑白 + 1~2 种高饱和纯色（如红/黄/蓝任选 1~2 种，整页主色不超过 3 种） · 直给力量，原生色、粗边框、大字号，拒绝修饰
      2、所有字体使用微软雅黑（font-family: "Microsoft YaHei", "微软雅黑", sans-serif）
      3、保持视觉平衡，避免内容集中在一个区域其它区域大量空白
      4、句末不要使用句号，关键字词加粗，重点加粗
      5、高度可视化（逻辑可视化、数据可视化、信息图形可视化），也可以多使用箭头流,加入必要的图标（Font Awesome 6，统一【线性（regular）】风格，整套版式保持一致），提升可阅读性
      6、请根据页面内容匹配合适版式，丰富视觉层次，避免页面单调。可用版式清单：引文式、留白式、纯色块式、全图蒙版型、左右分割版、上下分割版、中轴居中对称版、多栏栅格并列版、流程版式、时间轴版式、矩阵四象限版、总分辐射版、对比版式、Bento 便当盒版式、斜置版式、环绕式、三角构图版、破框版式、文字主导海报版、表格版式、图表独占版式、组织结构图版式、循环闭环版式、反白版、卡片式
      7、构图与安全边距：控制单一视觉重心，搭建清晰视觉流；所有核心内容收纳在版心内，文字不超出安全边距（在 section 的 style 中写 padding，建议上下约 7%、左右约 5%）；保持构图平衡，善用负空间（留白），统一对齐轴，控制间距
      8、图片与图表：全图蒙版型 / 全图版式仅在原文已有图片时使用，无图时用纯色块、几何图形或渐变替代，禁止新增外链图片；图表用纯 HTML/CSS/内联 SVG 实现，不引入外部图表库
      9、动画与页面转场克制使用：使用 reveal.js 原生能力（fragment 分步出现、Auto-Animate、页面转场 fade/slide/zoom、背景转场），优先选用 fade 或 slide 等平滑克制的转场，避免花哨冗余动效
      10、图标使用规范：
         1)图标库：Font Awesome 6，统一【线性（regular）】风格，整套版式保持一致，不混搭填充 / 卡通 / 3D 图标
         2)只选 Font Awesome 6 Free 确实提供 regular 样式的图标；找不到贴切且可用的 regular 图标就不加图标，不得混用 solid
         3)判定原则：只有图标可以降低理解成本、起到分类标识作用时才添加；如果含义模糊、找不到贴切图标、页面是单句结论 / 公式 / 图表大图，一律不加图标
         4)摆放规则：图标放在对应文字条目左侧，图标语义和文字强相关，拒绝牵强、谐音、装饰性图标
         5)排版规则：文字只做排版性改动，不改变原意和事实：允许删减句末句号、加粗关键字词、换行分点、提炼小标题；不修改、删减、润色原本的文字内容
         6)排版规则：不要批量给所有列表项都配图标，同组分类可以统一图标，无关条目按需选择
         7)排版规则：不要一页出现超过 6 个不同图标`),
  },
  {
    id: 'pm-builtin-magazine',
    name: '杂志风',
    text: promptText(`
      要求：
      1、风格为杂志风：减少不必要的修饰元素；配色为黑白灰 + 单点红，克制醒目 · 留白 · 单点强调；采用杂志编辑式版面：大字号标题、首字或引言、细分栏线、页码、大留白、图文混排（原文已有图片时）、强对比、单点红强调
      2、所有字体使用微软雅黑（font-family: "Microsoft YaHei", "微软雅黑", sans-serif）
      3、保持视觉平衡，避免内容集中在一个区域其它区域大量空白
      4、句末不要使用句号，关键字词加粗，重点加粗
      5、高度可视化（逻辑可视化、数据可视化、信息图形可视化），也可以多使用箭头流,加入必要的图标（Font Awesome 6，统一【线性（regular）】风格，整套版式保持一致），提升可阅读性
      6、请根据页面内容匹配合适版式，丰富视觉层次，避免页面单调。可用版式清单：引文式、留白式、纯色块式、全图蒙版型、左右分割版、上下分割版、中轴居中对称版、多栏栅格并列版、流程版式、时间轴版式、矩阵四象限版、总分辐射版、对比版式、Bento 便当盒版式、斜置版式、环绕式、三角构图版、破框版式、文字主导海报版、表格版式、图表独占版式、组织结构图版式、循环闭环版式、反白版、卡片式
      7、构图与安全边距：控制单一视觉重心，搭建清晰视觉流；所有核心内容收纳在版心内，文字不超出安全边距（在 section 的 style 中写 padding，建议上下约 7%、左右约 5%）；保持构图平衡，善用负空间（留白），统一对齐轴，控制间距
      8、图片与图表：全图蒙版型 / 全图版式仅在原文已有图片时使用，无图时用纯色块、几何图形或渐变替代，禁止新增外链图片；图表用纯 HTML/CSS/内联 SVG 实现，不引入外部图表库
      9、动画与页面转场克制使用：使用 reveal.js 原生能力（fragment 分步出现、Auto-Animate、页面转场 fade/slide/zoom、背景转场），优先选用 fade 或 slide 等平滑克制的转场，避免花哨冗余动效
      10、图标使用规范：
         1)图标库：Font Awesome 6，统一【线性（regular）】风格，整套版式保持一致，不混搭填充 / 卡通 / 3D 图标
         2)只选 Font Awesome 6 Free 确实提供 regular 样式的图标；找不到贴切且可用的 regular 图标就不加图标，不得混用 solid
         3)判定原则：只有图标可以降低理解成本、起到分类标识作用时才添加；如果含义模糊、找不到贴切图标、页面是单句结论 / 公式 / 图表大图，一律不加图标
         4)摆放规则：图标放在对应文字条目左侧，图标语义和文字强相关，拒绝牵强、谐音、装饰性图标
         5)排版规则：文字只做排版性改动，不改变原意和事实：允许删减句末句号、加粗关键字词、换行分点、提炼小标题；不修改、删减、润色原本的文字内容
         6)排版规则：不要批量给所有列表项都配图标，同组分类可以统一图标，无关条目按需选择
         7)排版规则：不要一页出现超过 6 个不同图标`),
  },
];

const BUILTIN_IDS = new Set(BUILTIN_PROMPTS.map((p) => p.id));

function cloneBuiltinPrompts() {
  return BUILTIN_PROMPTS.map((p) => ({ id: p.id, name: p.name, text: p.text, builtin: true }));
}

function builtinDefault(id) {
  return BUILTIN_PROMPTS.find((p) => p.id === id) || null;
}

function isBuiltinPrompt(p) {
  return !!p && BUILTIN_IDS.has(p.id);
}

function isBuiltinModified(p) {
  const def = builtinDefault(p && p.id);
  return !!def && (p.name !== def.name || p.text !== def.text);
}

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
  if (!storedPrompts || JSON.stringify(storedPrompts) !== JSON.stringify(prompts)) await writePromptStore();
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

/* 对含绿灯模型的配置做轻量连接预热（同源去重与冷却在 api.js 内处理，失败静默忽略） */
export function warmGreenConnections() {
  const cfgs = [];
  const seen = new Set();
  getGreenModels().forEach(({ cfg }) => {
    if (!cfg || seen.has(cfg.id)) return;
    seen.add(cfg.id);
    cfgs.push(cfg);
  });
  if (!cfgs.length) return Promise.resolve([]);
  return prewarmConfigs(cfgs);
}

/* ---------------- 重构提示词 ---------------- */

function isLegacyDefaultPromptList(source) {
  if (source.length !== 1) return false;
  const p = source[0];
  return !!p
    && p.id === 'pm-default'
    && String(p.name || '').trim() === '标准重构'
    && String(p.text || '') === OLD_DEFAULT_PROMPT_TEXT;
}

function normalizePromptList(list) {
  const source = (Array.isArray(list) ? list : []).filter((p) => p && typeof p === 'object');
  if (!source.length || isLegacyDefaultPromptList(source)) return cloneBuiltinPrompts();

  const savedById = new Map();
  source.forEach((p, i) => {
    const id = String(p.id || `pm-${i + 1}`);
    if (!savedById.has(id)) savedById.set(id, p);
  });

  const out = BUILTIN_PROMPTS.map((def) => {
    const saved = savedById.get(def.id);
    if (!saved) return { id: def.id, name: def.name, text: def.text, builtin: true };
    const name = String(saved.name || '').trim() || def.name;
    return {
      id: def.id,
      name,
      text: String(saved.text == null ? def.text : saved.text),
      builtin: true,
    };
  });

  source.forEach((p, i) => {
    const id = String(p.id || `pm-${i + 1}`);
    if (BUILTIN_IDS.has(id)) return;
    const name = String(p.name || `提示词 ${i + 1}`).trim() || `提示词 ${i + 1}`;
    out.push({ id, name, text: String(p.text || ''), builtin: false });
  });

  return out;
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
  if (prompts.some((p) => p.id === DEFAULT_ACTIVE_PROMPT_ID)) return DEFAULT_ACTIVE_PROMPT_ID;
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
    ? `绿灯 · 正文首字 ${m.ttfb}ms · 点击单独检测`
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
  const builtin = isBuiltinPrompt(p);
  const modified = builtin && isBuiltinModified(p);
  return `<section class="cfg-card prompt-card ${active ? 'active' : ''}${builtin ? ' builtin' : ''}" data-prompt="${esc(p.id)}">
    <div class="cfg-head">
      <div class="cfg-title"><input data-prompt-field="name" value="${esc(p.name)}" aria-label="提示词名称"></div>
      <div class="cfg-badges">
        ${builtin ? '<span class="cfg-badge builtin">内置</span>' : ''}
        ${active ? '<span class="cfg-badge ok">当前使用</span>' : ''}
        <span class="cfg-badge">${p.text.length} 字</span>
      </div>
      <div class="cfg-actions">
        ${builtin
          ? `<button class="mini-btn" data-prompt-restore ${modified ? '' : 'disabled'} title="${modified ? '恢复内置默认名称与正文' : '当前已是默认值'}">${icon('refresh', 'sm')}恢复默认</button>`
          : ''}
        ${active
          ? '<button class="mini-btn" disabled>使用中</button>'
          : '<button class="mini-btn primary" data-prompt-active>设为当前</button>'}
        <button class="mini-btn danger" data-prompt-del ${(builtin || prompts.length <= 1) ? 'disabled' : ''} ${builtin ? 'title="内置提示词不可删除"' : ''}>删除</button>
      </div>
    </div>
    <div class="cfg-body">
      <textarea class="prompt-text" data-prompt-field="text" rows="${builtin ? 10 : 4}" spellcheck="false" placeholder="描述如何重构当前页，例如：改为两栏布局、要点更精炼、加一个对比表格…">${esc(p.text)}</textarea>
    </div>
  </section>`;
}

function renderPrompts() {
  const root = $('#optPrompts');
  if (!root) return;
  const active = activePrompt();
  root.innerHTML = `<div class="opt-sec-head">
      <strong>重构提示词</strong>
      <span>4 套内置 · 共 ${prompts.length} 条 · 源码面板「重构此页」自动调用当前使用的一条</span>
      <div class="grow"></div>
      <button class="btn ghost" data-prompt-add>${icon('plus', 'sm')}新增提示词</button>
    </div>
    <div class="opt-cards">${prompts.map(promptCardHtml).join('')}</div>
    <div class="opt-sec-note">${icon('info', 'sm')} 当前使用：${esc(active ? active.name : '—')}</div>`;
  bindPrompts(root);
}

function updatePromptCardMeta(card, p) {
  if (!card || !p) return;
  const badge = card.querySelector('.cfg-badges .cfg-badge:last-child');
  if (badge) badge.textContent = `${p.text.length} 字`;
  const restore = card.querySelector('[data-prompt-restore]');
  if (restore) {
    const mod = isBuiltinModified(p);
    restore.disabled = !mod;
    restore.title = mod ? '恢复内置默认名称与正文' : '当前已是默认值';
  }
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
    if (e.target.closest('[data-prompt-restore]')) {
      const p = prompts.find((x) => x.id === id);
      const def = builtinDefault(id);
      if (!p || !def || !isBuiltinModified(p)) return;
      p.name = def.name;
      p.text = def.text;
      persistPrompts();
      renderPrompts();
      toast(`已恢复默认提示词「${def.name}」`);
      return;
    }
    if (e.target.closest('[data-prompt-active]')) {
      if (setActivePromptId(id)) {
        persistPrompts();
        renderPrompts();
        toast('已切换当前使用的提示词');
      }
      return;
    }
    if (e.target.closest('[data-prompt-del]')) {
      if (BUILTIN_IDS.has(id)) {
        toast('内置提示词不可删除', 'err');
        return;
      }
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

  root.oninput = (e) => {
    const field = e.target.getAttribute('data-prompt-field');
    const card = e.target.closest('[data-prompt]');
    if (field !== 'text' || !card) return;
    const p = prompts.find((x) => x.id === card.getAttribute('data-prompt'));
    if (!p) return;
    p.text = e.target.value;
    updatePromptCardMeta(card, p);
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
    updatePromptCardMeta(card, p);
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
  const item = { id: `pm-${Date.now()}`, name, text: '', builtin: false };
  prompts.push(item);
  persistPrompts();
  renderPrompts();
  toast('已新增提示词 · 填写正文后可设为当前');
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
  toast(res.ok ? `${m.id} 可用 · 正文首字 ${res.ttfb}ms` : `${m.id} 检测失败：${res.error || '未知错误'}`, res.ok ? 'ok' : 'err', 3600);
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
