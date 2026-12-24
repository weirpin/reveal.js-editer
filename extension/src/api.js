/* 模型 API 适配：检测、模型列表、流式对话 */

/* 分阶段看门狗：只要模型在持续输出，就永远不会被判超时
   connect 发请求→收到响应头；ttfb 响应头→第一个数据块；thinking 思考块阶段；idle 相邻数据块间隔；total 全流程兜底
   推理模型首字前会先思考数秒到数十秒，connect 放宽到 60s，避免网关缓冲响应头时被误杀并重试 */
const CONNECT_TIMEOUT = 60000;
const TTFB_TIMEOUT = 180000;
const IDLE_TIMEOUT = 90000;
const TOTAL_TIMEOUT = 900000;
// Anthropic 协议强制要求 max_tokens；此处仅作协议兜底，不再作为用户可配置的生成上限
const ANTHROPIC_MAX_TOKENS = 8192;

/* 结构化错误：把阶段、状态码、耗时、原始返回一并带出，便于界面展示与排查 */
export class ChatError extends Error {
  constructor(message, info = {}) {
    super(message);
    this.name = 'ChatError';
    this.kind = info.kind || 'error';
    this.stage = info.stage || '';
    this.httpStatus = info.httpStatus || 0;
    this.url = info.url || '';
    this.ttfb = info.ttfb || 0;
    this.duration = info.duration || 0;
    this.raw = info.raw || '';
    this.hint = info.hint || '';
  }
}

const STAGE_LABEL = {
  connect: '发送请求',
  ttfb: '等待响应',
  thinking: '模型思考中',
  stream: '接收输出',
  request: '请求被拒',
  parse: '解析结果',
  canceled: '已取消',
};

export function stageLabel(stage) {
  return STAGE_LABEL[stage] || stage || '未知阶段';
}

function httpHint(status) {
  if (status === 400) return '请求参数不合法：检查模型 ID 是否该服务支持、请求体格式是否匹配接口类型';
  if (status === 401) return '密钥无效或缺失：检查 API Key 是否正确';
  if (status === 403) return '无访问权限：密钥权限不足，或该主机未授权给扩展';
  if (status === 404) return '路径不存在：API URL 写错，或模型 ID 不存在';
  if (status === 413) return '请求体过大：当前页面内容超长，可先精简再重构';
  if (status === 429) return '触发限流或额度用尽：稍后重试或更换模型';
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return '服务端异常：模型服务不可用或正在重启';
  }
  return '';
}

function networkHint() {
  return '可能原因：① 该 API 域名未授权给扩展（去配置页点「授权」）② 本地服务未启动 ③ 跨域被浏览器拦截 ④ 网络不可达';
}

function friendlyError(err) {
  if (!err) return '未知错误';
  if (err.name === 'AbortError') return '请求超时或被取消';
  const msg = String(err.message || err);
  if (/failed to fetch|networkerror|load failed|fetch failed/i.test(msg)) {
    return '网络请求失败：可能是跨域限制（CORS）、域名不可达或未授权';
  }
  return msg;
}

export function apiType(cfg) {
  const declared = (cfg && cfg.type) || 'auto';
  if (declared !== 'auto') return declared;
  const url = String((cfg && cfg.url) || '').toLowerCase();
  if (url.includes('11434') || url.includes('/api/chat') || url.includes('/api/tags')) return 'ollama';
  if (url.includes('anthropic') || url.includes('/v1/messages')) return 'anthropic';
  if (url.includes('generativelanguage') || url.includes(':generatecontent')) return 'gemini';
  return 'openai';
}

export function originPattern(url) {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname) return null;
    // Chrome 的 match pattern 不支持端口，按主机名授权即可覆盖该主机的所有端口
    return `${u.protocol}//${u.hostname}/*`;
  } catch (err) {
    return null;
  }
}

function trimSlash(url) {
  return String(url || '').replace(/\/+$/, '');
}

export function chatEndpoint(cfg) {
  const raw = trimSlash(cfg.url);
  const type = apiType(cfg);
  try {
    const u = new URL(raw);
    if (type === 'ollama') {
      if (/\/api\/(chat|generate)$/.test(u.pathname)) return raw;
      if (u.pathname === '' || u.pathname === '/') return `${raw}/api/chat`;
      return raw;
    }
    if (type === 'anthropic') {
      if (u.pathname.endsWith('/messages')) return raw;
      return `${raw}/v1/messages`;
    }
    if (type === 'gemini') {
      return raw;
    }
    if (u.pathname.endsWith('/chat/completions')) return raw;
    return `${raw}/chat/completions`;
  } catch (err) {
    return raw;
  }
}

export function modelsEndpoint(cfg) {
  const type = apiType(cfg);
  const chat = chatEndpoint(cfg);
  try {
    const u = new URL(chat);
    if (type === 'ollama') {
      u.pathname = u.pathname.replace(/\/api\/(chat|generate)$/, '/api/tags');
      return u.toString();
    }
    if (type === 'anthropic') {
      u.pathname = u.pathname.replace(/\/messages$/, '/models');
      return u.toString();
    }
    if (type === 'gemini') {
      const idx = u.pathname.indexOf('/models');
      const base = idx >= 0 ? u.pathname.slice(0, idx) : '/v1beta';
      return `${u.origin}${base}/models?key=${encodeURIComponent(cfg.apiKey || '')}`;
    }
    u.pathname = u.pathname.replace(/\/chat\/completions$/, '/models');
    u.search = '';
    return u.toString();
  } catch (err) {
    return chat;
  }
}

function geminiChatUrl(cfg, model) {
  const base = (() => {
    const chat = chatEndpoint(cfg);
    try {
      const u = new URL(chat);
      const idx = u.pathname.indexOf('/models');
      const p = idx >= 0 ? u.pathname.slice(0, idx) : '/v1beta';
      return `${u.origin}${p}`;
    } catch (err) {
      return 'https://generativelanguage.googleapis.com/v1beta';
    }
  })();
  return `${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(cfg.apiKey || '')}`;
}

function headersFor(cfg, { stream = true } = {}) {
  const type = apiType(cfg);
  const headers = {};
  if (type === 'anthropic') {
    headers['content-type'] = 'application/json';
    headers['x-api-key'] = cfg.apiKey || '';
    headers['anthropic-version'] = '2023-06-01';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
  } else {
    headers['content-type'] = 'application/json';
    if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
    if (stream) headers.accept = 'text/event-stream';
  }
  return headers;
}

function bodyFor(cfg, model, messages, { stream = true } = {}) {
  const type = apiType(cfg);
  if (type === 'ollama') {
    return {
      model,
      messages,
      stream,
    };
  }
  if (type === 'anthropic') {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    return {
      model,
      max_tokens: ANTHROPIC_MAX_TOKENS,
      system: system || undefined,
      messages: messages.filter((m) => m.role !== 'system').map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content })),
      stream,
    };
  }
  if (type === 'gemini') {
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n');
    return {
      systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      contents: messages.filter((m) => m.role !== 'system').map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
    };
  }
  return { model, messages, stream };
}

async function errorText(res) {
  try {
    const text = await res.text();
    const trimmed = text.trim();
    if (!trimmed) return res.statusText;
    try {
      const json = JSON.parse(trimmed);
      return json.error?.message || json.message || json.error || trimmed.slice(0, 300);
    } catch (err) {
      return trimmed.slice(0, 300);
    }
  } catch (err) {
    return res.statusText;
  }
}

/* 流式片段统一成 { kind: 'thinking' | 'content', text }：
   思考类字段只用于展示“已思考 N 字”进度，不混入最终正文 */
function textOf(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    return value.map((v) => {
      if (typeof v === 'string') return v;
      if (v && typeof v.text === 'string') return v.text;
      return '';
    }).join('');
  }
  return '';
}

function pushPart(parts, kind, value) {
  const text = textOf(value);
  if (text) parts.push({ kind, text });
}

function collectParts(json, type, parts) {
  if (Array.isArray(json)) {
    json.forEach((item) => collectParts(item, type, parts));
    return;
  }
  if (!json || typeof json !== 'object') return;
  if (type === 'ollama') {
    const msg = json.message || json;
    pushPart(parts, 'thinking', msg.thinking || json.thinking);
    pushPart(parts, 'content', msg.content || json.response);
    return;
  }
  if (type === 'anthropic') {
    if (json.type === 'content_block_delta') {
      const d = json.delta || {};
      if (d.type === 'thinking_delta') pushPart(parts, 'thinking', d.thinking);
      else pushPart(parts, 'content', d.text);
      return;
    }
    if (json.type === 'content_block_start' && json.content_block) {
      const block = json.content_block;
      if (block.type === 'thinking') pushPart(parts, 'thinking', block.thinking);
      else pushPart(parts, 'content', block.text);
      return;
    }
    if (Array.isArray(json.content)) {
      json.content.forEach((block) => {
        if (!block) return;
        if (block.type === 'thinking') pushPart(parts, 'thinking', block.thinking);
        else if (block.type === 'text' || block.text) pushPart(parts, 'content', block.text);
      });
    }
    return;
  }
  if (type === 'gemini') {
    const list = Array.isArray(json.candidates) ? json.candidates : [];
    list.forEach((cand) => {
      const arr = cand && cand.content && cand.content.parts;
      if (!Array.isArray(arr)) return;
      arr.forEach((p) => {
        if (!p) return;
        pushPart(parts, p.thought ? 'thinking' : 'content', p.text);
      });
    });
    return;
  }
  const choices = Array.isArray(json.choices) ? json.choices : [];
  choices.forEach((choice) => {
    const d = (choice && (choice.delta || choice.message)) || {};
    pushPart(parts, 'thinking', d.reasoning_content);
    pushPart(parts, 'thinking', d.reasoning_text);
    pushPart(parts, 'thinking', d.reasoning);
    pushPart(parts, 'thinking', d.thinking);
    pushPart(parts, 'content', d.content);
  });
}

function extractParts(line, type) {
  let payload = String(line || '').trim();
  if (!payload) return [];
  if (payload.startsWith('data:')) payload = payload.slice(5).trim();
  if (!payload || payload === '[DONE]') return [];
  if (!payload.startsWith('{') && !payload.startsWith('[')) return [];
  let json;
  try { json = JSON.parse(payload); } catch (err) { return []; }
  const parts = [];
  collectParts(json, type, parts);
  return parts;
}

async function* streamParts(res, type) {
  if (!res.body) {
    const text = await res.text();
    let yielded = false;
    for (const line of text.split(/\r?\n/)) {
      for (const part of extractParts(line, type)) {
        yielded = true;
        yield part;
      }
    }
    if (!yielded) {
      for (const part of extractParts(text, type)) yield part;
    }
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finished = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop();
      for (const line of lines) {
        for (const part of extractParts(line, type)) yield part;
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const part of extractParts(buffer, type)) yield part;
    }
  } finally {
    /* 调用方提前 break（如检测只取正文首字）时取消底层流，避免连接悬挂 */
    if (!finished) {
      try { await reader.cancel(); } catch (err) { /* ignore */ }
    }
  }
}

async function requestChat(cfg, model, messages, { stream = true, signal, onStage } = {}) {
  const type = apiType(cfg);
  const url = type === 'gemini' ? geminiChatUrl(cfg, model) : chatEndpoint(cfg);
  const controller = new AbortController();
  const started = performance.now();
  let stage = 'connect';
  let canceledByUser = false;
  let timedOutBy = '';

  const fail = (message, info = {}) => new ChatError(message, {
    url,
    duration: Math.round(performance.now() - started),
    stage,
    ...info,
  });

  const notify = (next) => {
    stage = next;
    if (typeof onStage === 'function') onStage(next, Math.round(performance.now() - started));
  };

  /* 用户主动取消与超时分开记，才能给出准确原因 */
  if (signal) {
    if (signal.aborted) throw fail('已取消');
    signal.addEventListener('abort', () => {
      canceledByUser = true;
      controller.abort();
    }, { once: true });
  }

  notify('connect');
  /* 连接阶段：只等响应头，拿到就清，不能让它延续到读取阶段 */
  const connectTimer = setTimeout(() => {
    timedOutBy = 'connect';
    controller.abort();
  }, CONNECT_TIMEOUT);
  /* 总时长兜底：与具体阶段无关，防止无限占用 */
  const totalTimer = setTimeout(() => {
    timedOutBy = 'total';
    controller.abort();
  }, TOTAL_TIMEOUT);

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: headersFor(cfg, { stream }),
      body: JSON.stringify(bodyFor(cfg, model, messages, { stream })),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(connectTimer);
    clearTimeout(totalTimer);
    if (canceledByUser) throw fail('已取消', { kind: 'canceled', stage: 'canceled' });
    if (timedOutBy === 'connect') {
      throw fail(`请求超时（${CONNECT_TIMEOUT / 1000}s 内没收到服务端响应头）`, {
        kind: 'timeout',
        stage: 'connect',
        hint: '服务没响应：确认 API URL 正确、配置页点「检测」能通过；推理模型思考较久时可能超过上限，可稍后重试',
      });
    }
    if (timedOutBy === 'total') {
      throw fail(`总时长超时（${TOTAL_TIMEOUT / 1000}s）`, { kind: 'timeout', stage, hint: '输出过长或模型过慢，可精简该页内容后重试' });
    }
    const rawMsg = String(err.message || err);
    const isNetwork = /failed to fetch|networkerror|load failed|fetch failed/i.test(rawMsg);
    throw fail(
      isNetwork ? '连接失败：请求没能发出去（CORS 拦截、服务未启动或地址不可达）' : `网络请求失败：${rawMsg}`,
      { kind: 'network', stage, raw: rawMsg, hint: networkHint() },
    );
  }

  /* 响应头已到达：连接阶段结束，后续交给首字/思考/空闲看门狗 */
  clearTimeout(connectTimer);
  const headersAt = Math.round(performance.now() - started);

  if (!res.ok) {
    const detail = await errorText(res);
    clearTimeout(totalTimer);
    throw fail(`HTTP ${res.status}：${detail}`, {
      kind: 'http',
      stage: 'request',
      httpStatus: res.status,
      raw: detail,
      hint: httpHint(res.status),
    });
  }

  /* 响应头已回但正文还没到：明确进入「等待响应」阶段，不再停留在发送请求 */
  notify('ttfb');

  /* 首字看门狗：响应头到第一个数据块；read 阶段由 chatStream 负责重置 */
  let phaseTimer = setTimeout(() => {
    timedOutBy = 'ttfb';
    controller.abort();
  }, TTFB_TIMEOUT);
  let phase = 'ttfb';

  const arm = (next) => {
    phase = next;
    clearTimeout(phaseTimer);
    if (next === 'ttfb') {
      phaseTimer = setTimeout(() => {
        timedOutBy = 'ttfb';
        controller.abort();
      }, TTFB_TIMEOUT);
      return;
    }
    if (next === 'idle') {
      phaseTimer = setTimeout(() => {
        timedOutBy = 'idle';
        controller.abort();
      }, IDLE_TIMEOUT);
    }
  };

  return {
    res,
    url,
    started,
    headersAt,
    fail,
    notify,
    arm,
    cleanup: () => {
      clearTimeout(connectTimer);
      clearTimeout(phaseTimer);
      clearTimeout(totalTimer);
    },
    getPhase: () => phase,
    getStage: () => stage,
    isCanceled: () => canceledByUser,
    getTimedOut: () => timedOutBy,
  };
}

/* 流式对话：逐块回调，便于界面显示实时进度
   onThinking(thinkingText, meta) 处理思考块，onChunk(text, ttfb, meta) 处理正文块
   meta = { thinkingChars, contentChars, elapsed } */
export async function chatStream(cfg, model, messages, options = {}) {
  const ctx = await requestChat(cfg, model, messages, {
    stream: true,
    signal: options.signal,
    onStage: options.onStage,
  });
  const type = apiType(cfg);
  let text = '';
  let thinking = '';
  let firstTokenAt = 0;
  let firstChunkAt = 0;
  let firstThinkingAt = 0;
  try {
    for await (const part of streamParts(ctx.res, type)) {
      const at = Math.round(performance.now() - ctx.started);
      if (!firstTokenAt) {
        firstTokenAt = at;
        ctx.notify(part.kind === 'thinking' ? 'thinking' : 'stream');
      }
      /* 每收到一块（含思考块）就重置空闲看门狗：只要模型在吐字，就永不超时 */
      ctx.arm('idle');
      if (part.kind === 'thinking') {
        if (!firstThinkingAt) firstThinkingAt = at;
        thinking += part.text;
        if (typeof options.onThinking === 'function') {
          options.onThinking(thinking, {
            thinkingChars: thinking.length,
            contentChars: text.length,
            elapsed: at,
          });
        }
        continue;
      }
      if (!firstChunkAt) {
        firstChunkAt = at;
        if (ctx.getStage() !== 'stream') ctx.notify('stream');
      }
      text += part.text;
      if (typeof options.onChunk === 'function') {
        options.onChunk(text, firstChunkAt, {
          thinkingChars: thinking.length,
          contentChars: text.length,
          elapsed: at,
        });
      }
    }
    if (options.signal && options.signal.aborted) {
      throw new ChatError('已取消', {
        kind: 'canceled', stage: 'canceled', url: ctx.url, duration: Math.round(performance.now() - ctx.started),
      });
    }
    const duration = Math.round(performance.now() - ctx.started);
    return {
      text: text.trim(),
      thinking: thinking.trim(),
      ttfb: firstChunkAt,
      firstTokenMs: firstTokenAt,
      connectMs: ctx.headersAt,
      thinkingChars: thinking.length,
      thinkingMs: firstThinkingAt && firstChunkAt ? Math.max(0, firstChunkAt - firstThinkingAt) : 0,
      duration,
      url: ctx.url,
    };
  } catch (err) {
    if (err instanceof ChatError) throw err;
    if (ctx.isCanceled()) throw ctx.fail('已取消', { kind: 'canceled', stage: 'canceled' });
    const timedOut = ctx.getTimedOut();
    if (timedOut === 'ttfb') {
      throw ctx.fail(`模型迟迟不开口（${TTFB_TIMEOUT / 1000}s 内没有输出第一个字）`, {
        kind: 'timeout',
        stage: 'ttfb',
        hint: `服务已连接，但模型 ${TTFB_TIMEOUT / 1000}s 内没开始输出。常见原因：页面内容过长导致预处理慢、模型推理排队、显存不足。可精简该页后再试，或先换更小的模型验证链路`,
      });
    }
    if (timedOut === 'idle') {
      throw ctx.fail(`输出中断（相邻数据块间隔超过 ${IDLE_TIMEOUT / 1000}s）`, {
        kind: 'timeout',
        stage: ctx.getStage(),
        raw: (text || thinking).slice(-300),
        hint: `模型输出到一半停了，已收到 ${text.length} 字${thinking.length ? `（另有思考 ${thinking.length} 字）` : ''}。可能是模型卡住、显存溢出或连接被代理切断；直接点「重试此模型」通常能恢复`,
      });
    }
    if (timedOut === 'total') {
      throw ctx.fail(`总时长超时（${TOTAL_TIMEOUT / 1000}s）`, {
        kind: 'timeout',
        stage: ctx.getStage(),
        raw: (text || thinking).slice(-300),
        hint: `已收到 ${text.length} 字仍没结束，建议精简该页内容或换更快的模型`,
      });
    }
    throw ctx.fail(`接收输出中断：${friendlyError(err)}`, { kind: 'stream', stage: ctx.getStage(), raw: (text || thinking).slice(-400) });
  } finally {
    ctx.cleanup();
  }
}

export async function chatComplete(cfg, model, messages, options = {}) {
  const res = await chatStream(cfg, model, messages, options);
  return res.text;
}

/* 检测模型可用性：以「正文首字」为准，避免推理模型思考块让首字节虚低 */
export async function testModel(cfg, model) {
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const type = apiType(cfg);
    const url = type === 'gemini' ? geminiChatUrl(cfg, model) : chatEndpoint(cfg);
    const res = await fetch(url, {
      method: 'POST',
      headers: headersFor(cfg, { stream: true }),
      body: JSON.stringify(bodyFor(cfg, model, [{ role: 'user', content: 'ping' }], { stream: true })),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`${res.status} ${await errorText(res)}`);
    let firstChunk = 0;
    let ttfb = 0;
    if (res.body) {
      for await (const part of streamParts(res, type)) {
        if (!firstChunk) firstChunk = Math.round(performance.now() - started);
        if (part.kind === 'content') {
          ttfb = Math.round(performance.now() - started);
          break;
        }
      }
      if (!ttfb) throw new Error('模型没有返回正文内容');
    } else {
      const raw = await res.text();
      const parts = [];
      for (const line of raw.split(/\r?\n/)) parts.push(...extractParts(line, type));
      if (!parts.length) parts.push(...extractParts(raw, type));
      if (!parts.some((p) => p.kind === 'content')) throw new Error('模型没有返回正文内容');
      ttfb = Math.round(performance.now() - started);
      firstChunk = ttfb;
    }
    return { ok: true, ttfb, firstChunkTtfb: firstChunk };
  } catch (err) {
    const message = friendlyError(err);
    return { ok: false, ttfb: 0, error: message };
  } finally {
    clearTimeout(timer);
  }
}

function modelsHeaders(cfg) {
  const type = apiType(cfg);
  if (type === 'anthropic') return headersFor(cfg, { stream: false });
  return cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {};
}

export async function listModels(cfg) {
  const url = modelsEndpoint(cfg);
  const headers = modelsHeaders(cfg);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, { headers, signal: controller.signal });
    if (!res.ok) throw new Error(`${res.status} ${await errorText(res)}`);
    const json = await res.json();
    let models = [];
    if (Array.isArray(json.data)) models = json.data.map((m) => m.id || m.name);
    else if (Array.isArray(json.models)) models = json.models.map((m) => m.name || m.model || m.id);
    else if (Array.isArray(json)) models = json.map((m) => m.id || m.name || m);
    models = models
      .filter(Boolean)
      .map((m) => String(m).replace(/^models\//, ''))
      .filter((m, i, arr) => arr.indexOf(m) === i)
      .sort();
    return { url, models };
  } catch (err) {
    throw new Error(friendlyError(err));
  } finally {
    clearTimeout(timer);
  }
}

/* 连接预热：打开文件/切页/悬停按钮时对同源发轻量 GET /models
   只提前建立 DNS/TCP/TLS/HTTP2 连接，不发送对话请求、不产生模型 token
   同源去重 + 冷却，失败静默忽略，绝不影响编辑与重构主流程 */
const warmState = new Map();
const WARM_COOLDOWN = 30000;

export function prewarmConfigs(cfgs) {
  const now = Date.now();
  const tasks = [];
  const seen = new Set();
  (Array.isArray(cfgs) ? cfgs : []).forEach((cfg) => {
    if (!cfg || !cfg.url) return;
    const url = modelsEndpoint(cfg);
    let origin = '';
    try { origin = new URL(url).origin; } catch (err) { return; }
    if (!origin || seen.has(origin)) return;
    seen.add(origin);
    const prev = warmState.get(origin);
    if (prev && (prev.task || now - prev.at < WARM_COOLDOWN)) return;
    const task = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: modelsHeaders(cfg),
          signal: controller.signal,
        });
        /* 读完响应体，连接才会回到空闲池供后续 POST 复用 */
        await res.text();
      } catch (err) {
        /* 预热失败静默忽略 */
      } finally {
        clearTimeout(timer);
        warmState.set(origin, { at: Date.now(), task: null });
      }
    })();
    warmState.set(origin, { at: now, task });
    tasks.push(task);
  });
  return Promise.all(tasks);
}
