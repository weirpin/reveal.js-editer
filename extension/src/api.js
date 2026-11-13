/* 模型 API 适配：检测、模型列表、流式对话 */

const DEFAULT_TIMEOUT = 25000;
// Anthropic 协议强制要求 max_tokens；此处仅作协议兜底，不再作为用户可配置的生成上限
const ANTHROPIC_MAX_TOKENS = 8192;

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

function extractText(line, type) {
  let payload = line.trim();
  if (!payload) return '';
  if (payload.startsWith('data:')) payload = payload.slice(5).trim();
  if (!payload || payload === '[DONE]') return '';
  if (!payload.startsWith('{') && !payload.startsWith('[')) return '';
  let json;
  try { json = JSON.parse(payload); } catch (err) { return ''; }
  if (type === 'ollama') return json.message?.content || json.response || '';
  if (type === 'anthropic') {
    if (json.type === 'content_block_delta') return json.delta?.text || '';
    return '';
  }
  if (type === 'gemini') {
    const parts = json.candidates?.[0]?.content?.parts;
    return Array.isArray(parts) ? parts.map((p) => p.text || '').join('') : '';
  }
  return json.choices?.[0]?.delta?.content || json.choices?.[0]?.message?.content || '';
}

async function* streamLines(res, type) {
  if (!res.body) {
    const text = await res.text();
    try {
      const json = JSON.parse(text);
      const whole = extractText(JSON.stringify(json), type);
      if (whole) yield whole;
    } catch (err) { /* ignore */ }
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      const text = extractText(line, type);
      if (text) yield text;
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    const text = extractText(buffer, type);
    if (text) yield text;
  }
}

async function requestChat(cfg, model, messages, { stream = true, signal } = {}) {
  const type = apiType(cfg);
  const url = type === 'gemini' ? geminiChatUrl(cfg, model) : chatEndpoint(cfg);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT);
  if (signal) signal.addEventListener('abort', () => controller.abort(), { once: true });
  const res = await fetch(url, {
    method: 'POST',
    headers: headersFor(cfg, { stream }),
    body: JSON.stringify(bodyFor(cfg, model, messages, { stream })),
    signal: controller.signal,
  });
  if (!res.ok) {
    clearTimeout(timer);
    throw new Error(`${res.status} ${await errorText(res)}`);
  }
  return { res, timer };
}

export async function chatComplete(cfg, model, messages, options = {}) {
  const { res, timer } = await requestChat(cfg, model, messages, { stream: true, signal: options.signal });
  try {
    let text = '';
    for await (const chunk of streamLines(res, apiType(cfg))) text += chunk;
    if (!text.trim()) {
      try {
        const raw = await res.clone().text();
        const fallback = extractText(raw, apiType(cfg));
        if (fallback) text = fallback;
      } catch (err) { /* 流已被消费，忽略 */ }
    }
    return text.trim();
  } catch (err) {
    throw new Error(friendlyError(err));
  } finally {
    clearTimeout(timer);
  }
}

export async function testModel(cfg, model) {
  const started = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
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
    let ttfb = 0;
    if (res.body) {
      const reader = res.body.getReader();
      const { value } = await reader.read();
      ttfb = performance.now() - started;
      try { await reader.cancel(); } catch (err) { /* ignore */ }
      if (!value) throw new Error('没有收到数据');
    } else {
      await res.text();
      ttfb = performance.now() - started;
    }
    return { ok: true, ttfb: Math.round(ttfb) };
  } catch (err) {
    const message = friendlyError(err);
    return { ok: false, ttfb: 0, error: message };
  } finally {
    clearTimeout(timer);
  }
}

export async function listModels(cfg) {
  const url = modelsEndpoint(cfg);
  const type = apiType(cfg);
  const headers = type === 'anthropic' ? headersFor(cfg, { stream: false }) : (cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {});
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
