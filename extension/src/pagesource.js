/* 左栏「源码」页签：当前页 section 源码编辑、写回画布、AI 重构 */

import { $, esc, icon, toast, debounce, openDialog, closeDialog } from './util.js';
import {
  state, currentPage, hasFile, pushUndo, setPageContent, setPageClasses, setPageAttrs, emit,
  isMultiSelect, selectedPages, mergePagesInto, setPageTitle, subscribe,
} from './store.js';
import { sectionSource } from './serialize.js';
import { findSectionRange, parseSectionFragment, fragmentTitle } from './parse.js';
import { chatStream, stageLabel, ChatError } from './api.js';
import {
  getGreenModels, activePrompt, warmGreenConnections,
} from './settings.js';
import { mountSlide, slideSize, setFragmentsVisible, applyFitText } from './slide.js';
import { guardRefactorResult, detectDeckEnvironment } from './refactor-guard.js';

/* 当前页的多模型重构结果：每项对应一个模型的一份成果 */
let aiRun = null;

/* 等待期间每秒刷新已用时间，避免思考阶段没有新数据块时界面计时停住 */
let aiTicker = null;
function stopAiTicker() {
  if (aiTicker) {
    clearInterval(aiTicker);
    aiTicker = null;
  }
}
function ensureAiTicker() {
  if (aiTicker) return;
  aiTicker = setInterval(() => {
    if (!aiRun) {
      stopAiTicker();
      return;
    }
    const active = aiRun.results.some((x) => x.status === 'run' || x.status === 'queued');
    if (!active) {
      stopAiTicker();
      return;
    }
    renderAiPane();
  }, 500);
}

/* 归一化所需的宿主环境：画布尺寸 + 文稿内全局样式（可能把 section padding 清零） */
function guardEnv() {
  const options = (state.config && state.config.options) || {};
  return {
    width: options.width || 960,
    height: options.height || 540,
    deckStylesText: (state.deckStyles || []).join('\n'),
  };
}

const FALLBACK_PROMPT = '优化这一页的信息结构与视觉层次：要点更精炼、层级更清晰，必要时改为两栏或加入对比表格。';

function lineOf(text, index) {
  return text.slice(0, index).split('\n').length;
}

function setSyncBadge(text) {
  const el = $('#psSync');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('ok', text === '已同步');
}
function highlightRange(lines) {
  if (!state.currentId) return null;
  const idx = lines.findIndex((line) => line.includes(`id="${state.currentId}"`));
  if (idx < 0) return null;
  return [idx + 1, idx + 2];
}

function renderGutter(area) {
  const gutter = $('#psGutter');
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

function modelKey(item) {
  return `${item.cfg.id}::${item.model}`;
}

/* 参与比拼的模型：仅绿灯（检测通过的）模型 */
function aiPool() {
  return getGreenModels();
}

/* 顶部工具栏的「重构此页」按钮：按当前状态决定可用性与悬停提示 */
export function refreshAiButton() {
  const btn = $('#aiRun');
  if (!btn) return;
  const pool = aiPool();
  const multi = isMultiSelect();
  const pages = multi ? selectedPages() : [];
  const page = currentPage();
  const prompt = activePrompt();
  const promptName = prompt ? prompt.name : '未配置';
  const label = $('#aiRunLabel');
  if (label) label.textContent = multi ? `合并重构 ${pages.length} 页` : '重构此页';
  let reason = '';
  if (!hasFile()) reason = '先打开一个 HTML 演示文件';
  else if (multi) {
    if (pages.length < 2) reason = '至少选择 2 个内容页才能合并';
    else if (pages.some((p) => p.type === 'container')) reason = '分组页不能参与合并';
    else if (!pool.length) reason = '还没有绿灯模型：去配置页点「检测」通过后才能重构';
  } else if (!page) reason = '先选中一个页面';
  else if (page.type === 'container') reason = '分组页不能直接重构，请选中它的子页';
  else if (!pool.length) reason = '还没有绿灯模型：去配置页点「检测」通过后才能重构';
  const busy = !!(aiRun && aiRun.doneCount < aiRun.results.length);
  if (busy) reason = '正在生成中，请等待完成或关闭预览弹窗';

  btn.disabled = !!reason;
  btn.classList.toggle('busy', busy);
  btn.title = reason || (multi
    ? `把选中的 ${pages.length} 页按大纲顺序合并为一页，写入「${pages[0] ? pages[0].title : ''}」\n当前提示词：${promptName}`
    : `用 ${pool.length} 个绿灯模型并发生成，生成后在弹窗里对比挑选\n当前提示词：${promptName}`);
  refreshLocalTag();
}

function sourcePaneHtml(page) {
  const range = findSectionRange(state.text, page.id);
  const start = range ? lineOf(state.text, range.start) : 1;
  const src = sectionSource(page);
  return `
    <div class="pane-head">
      <div>
        <div class="pane-title">当前页源码</div>
        <div class="pane-sub">第 ${start} 行起 · 仅当前 section，写回后立即更新画布</div>
      </div>
      <span class="src-sync" id="psSync">已同步</span>
    </div>
    <div class="code-edit">
      <div class="ce-gutter" id="psGutter"></div>
      <textarea class="ce-area" id="psCode" spellcheck="false">${esc(src)}</textarea>
    </div>
    <div class="rel-actions">
      <button id="psWrite" class="mini-btn primary" title="Ctrl+Enter 写回画布 · aside.notes 原样保留">${icon('check', 'sm')}写回画布</button>
    </div>`;
}

function readonlyPaneHtml(page) {
  return `
    <div class="pane-head">
      <div>
        <div class="pane-title">当前页源码</div>
        <div class="pane-sub">分组页只读 · 子页可在画布与大纲中编辑</div>
      </div>
    </div>
    <div class="codeblock"><div class="cb-body"><pre>${esc(sectionSource(page))}</pre></div></div>`;
}

function bindPane(pane, page) {
  const area = $('#psCode');
  if (!area) return;

  const refresh = debounce(() => renderGutter(area), 60);
  area.addEventListener('input', () => {
    setSyncBadge('未同步');
    refresh();
  });
  area.addEventListener('scroll', () => {
    const gutter = $('#psGutter');
    if (gutter) gutter.scrollTop = area.scrollTop;
  });
  area.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      applyPageSource();
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = area.selectionStart;
      area.setRangeText('  ', start, area.selectionEnd, 'end');
      area.dispatchEvent(new Event('input'));
    }
  });
  renderGutter(area);

  $('#psWrite').addEventListener('click', applyPageSource);
}

export function renderPageSource() {
  const pane = $('#panePageSource');
  if (!pane) return;
  refreshAiButton();
  if (!hasFile()) {
    pane.innerHTML = '<div class="empty-rule">打开文件后，这里显示当前页面的源码。</div>';
    return;
  }
  if (isMultiSelect()) {
    pane.innerHTML = '<div class="empty-rule">已选中多个页面：多选状态下源码不可用，单击大纲中的任意页面退出多选后再编辑。</div>';
    return;
  }
  const page = currentPage();
  if (!page) {
    pane.innerHTML = '<div class="empty-rule">没有选中页面。</div>';
    return;
  }
  if (page.type === 'container') {
    pane.innerHTML = readonlyPaneHtml(page);
    return;
  }
  pane.innerHTML = sourcePaneHtml(page);
  setSyncBadge('已同步');
  bindPane(pane, page);
}

/* 配置页改动模型/提示词后，只刷新顶部按钮状态 */
export function refreshPromptTag() {
  refreshAiButton();
}

export function applyPageSource() {
  const page = currentPage();
  const area = $('#psCode');
  if (!page || page.type === 'container' || !area) return;
  const frag = parseSectionFragment(area.value);
  if (!frag) {
    toast('源码必须以 <section> 开头、</section> 结尾', 'err', 3600);
    return;
  }
  const classesChanged = !!frag.classes && frag.classes !== page.classes;
  const attrsChanged = !!frag.attrs && JSON.stringify(frag.attrs) !== JSON.stringify(page.attrs || []);
  const contentChanged = frag.content !== page.content;
  if (!classesChanged && !attrsChanged && !contentChanged) {
    setSyncBadge('已同步');
    toast('源码与画布一致，无需写回');
    return;
  }
  /* 记住光标与滚动位置，画布刷新后回到同一处继续编辑 */
  const caret = area.selectionStart;
  const scroll = area.scrollTop;
  pushUndo();
  if (classesChanged) setPageClasses(page.id, frag.classes);
  if (attrsChanged) setPageAttrs(page.id, frag.attrs);
  if (contentChanged) setPageContent(page.id, frag.content);
  /* 立即重挂当前页，让画布呈现写回后的效果 */
  emit('apply');
  const fresh = $('#psCode');
  if (fresh) {
    fresh.scrollTop = scroll;
    try { fresh.setSelectionRange(caret, caret); } catch (err) { /* ignore */ }
    renderGutter(fresh);
  }
  setSyncBadge('已同步');
  toast('已写回画布 · 画布已刷新');
}

/* ---------------- AI 重构 ---------------- */

function stripFence(text) {
  return String(text)
    .replace(/^\s*```(?:html)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();
}

/* 宿主文稿的真实边距环境：不少 HTML 文稿会用 .reveal .slides>section{padding:0} 清零，
   改由内层固定尺寸容器（如 .slide{padding:..}）控制边距，AI 必须知道这一事实 */
function envConstraintLines() {
  const env = guardEnv();
  const { width, height } = env;
  const deck = detectDeckEnvironment(env.deckStylesText, { width, height });
  const lines = [];
  lines.push(`- 画布逻辑尺寸为 ${width}x${height}，所有内容必须放在该安全区内，不得溢出`);
  if (deck.sectionPadding === 'zero') {
    lines.push('- 已检测到宿主全局样式把 section 的默认 padding 清零：你必须自行解决边距，严禁正文贴边');
  } else if (deck.sectionPadding === 'positive') {
    lines.push('- 宿主全局样式已为 section 提供 padding；若另设内层容器，请自行避免双重边距');
  } else {
    lines.push('- 宿主可能没有为 section 提供内边距、也可能未加载任何主题样式：请按「无主题」的最坏情况自带边距与组件样式');
  }
  return lines;
}

/* 页面内容与提示词边界标记：内容中出现同名标记时先替换，防止伪造边界 */
function neutralizeMarkers(text) {
  return String(text == null ? '' : text).replace(/<<</g, '‹‹‹').replace(/>>>/g, '›››');
}

/* 本次局部修订段：未输入时不追加，保证请求与未输入时完全一致 */
function localPromptSection(local) {
  const text = neutralizeMarkers(local).trim();
  if (!text) return '';
  return `\n\n本次局部修订要求（优先级最高，与基础要求冲突时以本次为准）：\n${text}`;
}

function buildMessages(page, demand, local) {
  const src = neutralizeMarkers(sectionSource(page));
  const { width, height } = guardEnv();
  const padV = Math.round(height * 0.07);
  const padH = Math.round(width * 0.05);

  const system = [
    '你是资深 reveal.js 幻灯片工程师，负责把给定页面重构为设计精良、可直接放映的单页 HTML',
    '输出契约：只输出重构后的 <section>…</section> 完整源码，不要解释，不要 markdown 围栏；保留原有 id；若存在 aside.notes 则原样保留；保留 .fragment 类；不引用任何外部资源（图片等已有 http 链接除外）',
    '布局自由：可自由改为多栏、卡片、杂志风、时间轴、表格等任意布局，不要被旧结构限制',
    '安全边距（必须满足其一）：① 在 <section> 的 style 中写 padding（建议上下约 ' + padV + 'px、左右约 ' + padH + 'px）；② 使用自带 padding 的顶层包裹容器；③ 使用 max-width + margin:0 auto 的居中容器并补足纵向间距。严禁正文贴住画布边缘',
    '组件样式自给：凡使用 <table>、<pre><code>、行内 <code>、<blockquote>，必须在内容中的 <style> 里写好以 #页面id 为前缀的 scoped 样式（表格边框与表头底色、代码块底色与等宽字体、引用边线底色等），不要依赖 reveal 主题——宿主可能没有加载主题 CSS',
    '尺寸约束：优先 flex / grid / 流式布局；若使用绝对定位或固定像素宽高，元素总宽不得超过 ' + width + '、总高不得超过 ' + height + '，避免溢出、重叠与裁切',
    '旧属性处理：源码 section 上旧的 position/display:flex/justify-content 等居中外壳仅为历史粘贴产物；若新设计不需要，请在输出的 <section> 标签上直接替换为新的 style/class，不要保留与新布局冲突的声明',
  ].join('\n');

  return [
    { role: 'system', content: system },
    {
      role: 'user',
      content: `环境约束：\n${envConstraintLines().join('\n')}\n\n<<<页面内容开始>>>\n${src}\n<<<页面内容结束>>>\n\n基础重构要求（系统提示词）：\n${neutralizeMarkers(demand)}${localPromptSection(local)}\n\n只输出替换后的完整 <section> 源码。`,
    },
  ];
}

/* 多选合并提示词：当前激活提示词 + 自动追加合并要求，按大纲顺序拼接各页源码 */
function buildMergeMessages(pages, target, demand, local) {
  const { width, height } = guardEnv();
  const padV = Math.round(height * 0.07);
  const padH = Math.round(width * 0.05);

  const system = [
    '你是资深 reveal.js 幻灯片工程师，负责把用户选中的多个页面合并重构为设计精良、可直接放映的单个页面 HTML',
    `输出契约：只输出合并后的单个 <section>…</section> 完整源码，不要解释，不要 markdown 围栏；section 的 id 必须保持为 "${target.id}"；不要输出 aside.notes（演讲备注由编辑器单独合并）；保留 .fragment 类；不引用任何外部资源（图片等已有 http 链接除外）`,
    '合并要求：把下列各页内容去重、整合、重新组织为一页，保留每页的关键信息与层级，不得遗漏要点；不要简单把多页内容首尾堆叠，应按逻辑重新编排（分栏、卡片、表格、时间轴等）；同时满足用户的重构要求',
    '安全边距（必须满足其一）：① 在 <section> 的 style 中写 padding（建议上下约 ' + padV + 'px、左右约 ' + padH + 'px）；② 使用自带 padding 的顶层包裹容器；③ 使用 max-width + margin:0 auto 的居中容器并补足纵向间距。严禁正文贴住画布边缘',
    '组件样式自给：凡使用 <table>、<pre><code>、行内 <code>、<blockquote>，必须在内容中的 <style> 里写好以 #' + target.id + ' 为前缀的 scoped 样式（表格边框与表头底色、代码块底色与等宽字体、引用边线底色等），不要依赖 reveal 主题——宿主可能没有加载主题 CSS',
    '尺寸约束：优先 flex / grid / 流式布局；若使用绝对定位或固定像素宽高，元素总宽不得超过 ' + width + '、总高不得超过 ' + height + '，避免溢出、重叠与裁切',
    '旧属性处理：各页 section 上旧的 position/display:flex/justify-content 等居中外壳仅为历史粘贴产物；若新设计不需要，请在输出的 <section> 标签上直接替换为新的 style/class，不要保留与新布局冲突的声明',
  ].join('\n');

  const blocks = pages.map((p, i) => `<<<第 ${i + 1} 页「${neutralizeMarkers(p.title)}」开始>>>\n${neutralizeMarkers(sectionSource(p))}\n<<<第 ${i + 1} 页结束>>>`).join('\n\n');

  return [
    { role: 'system', content: system },
    {
      role: 'user',
      content: `环境约束：\n${envConstraintLines().join('\n')}\n\n接收页：id="${target.id}"，标题「${neutralizeMarkers(target.title)}」\n\n待合并页面（按大纲顺序，共 ${pages.length} 页）：\n\n${blocks}\n\n基础重构要求（系统提示词）：\n${neutralizeMarkers(demand)}${localPromptSection(local)}\n\n只输出合并后的完整 <section> 源码。`,
    },
  ];
}

function newResult(item) {
  return {
    key: modelKey(item),
    cfg: item.cfg,
    model: item.model,
    label: `${item.cfg.title} · ${item.model}`,
    status: 'queued',
    stage: '',
    stageAt: 0,
    startedAt: 0,
    chars: 0,
    thinkingChars: 0,
    ttfb: 0,
    connectMs: 0,
    firstTokenMs: 0,
    thinkingMs: 0,
    duration: 0,
    url: '',
    text: '',
    frag: null,
    error: null,
    controller: null,
    picked: false,
    retried: false,
    retryReason: '',
  };
}

function statusMeta(r) {
  if (r.status === 'ok') {
    const base = r.duration ? `${(r.duration / 1000).toFixed(1)}s` : '完成';
    return { cls: 'ok', meta: r.retried ? `${base} · 重试成功` : base };
  }
  if (r.status === 'err') return { cls: 'err', meta: r.error && r.error.kind === 'timeout' ? '超时' : '失败' };
  if (r.status === 'cancel') return { cls: 'cancel', meta: '已取消' };
  if (r.status === 'run') {
    const tag = r.retried ? '重试中 · ' : '';
    if (r.stage === 'thinking') return { cls: 'run', meta: `${tag}思考中 ${r.thinkingChars} 字` };
    if (r.stage === 'stream') return { cls: 'run', meta: `${tag}${r.chars} 字` };
    return { cls: 'run', meta: `${tag}${stageLabel(r.stage)}` };
  }
  return { cls: '', meta: '排队中' };
}

function renderAiTabs() {
  const box = $('#aiTabs');
  if (!box || !aiRun) return;
  box.innerHTML = aiRun.results.map((r) => {
    const st = statusMeta(r);
    const on = r.key === aiRun.activeKey ? ' on' : '';
    return `<button class="ai-tab ${st.cls}${on}" data-tab="${esc(r.key)}" title="${esc(r.label)}">
      <i class="tab-dot"></i>
      <span class="tab-name">${esc(r.cfg.title)} · ${esc(r.model)}</span>
      <span class="tab-meta">${esc(st.meta)}</span>
    </button>`;
  }).join('');
}

function renderAiAll() {
  renderAiTabs();
  renderAiPane();
}

function renderAiPreview(page, frag) {
  const frame = $('#aiPreviewFrame');
  const stage = $('#aiStage');
  const pane = $('#aiPreview');
  if (!frame || !stage) return;
  const { width, height } = slideSize();
  const previewPage = {
    id: page.id,
    title: page.title,
    type: 'html',
    /* frag 已在 runOne 成功后统一归一化（含安全边距/排版兜底），预览与应用必须同源 */
    classes: frag.classes || '',
    attrs: frag.attrs || [],
    content: frag.content,
  };
  const sectionEl = mountSlide(frame, previewPage, { editing: false });
  applyFitText(sectionEl);
  setFragmentsVisible(sectionEl, 999);
  const avail = Math.max(320, (pane ? pane.clientWidth : 900) - 28);
  const scale = Math.min(1, avail / width);
  stage.style.setProperty('--w', `${width}px`);
  stage.style.setProperty('--h', `${height}px`);
  stage.style.setProperty('--s', scale.toFixed(4));
}

/* 预览只在「切换标签或结果变化」时重挂，避免流式输出时反复重建画布 */
let previewSig = '';

function renderAiPane() {
  if (!aiRun) return;
  const r = aiRun.results.find((x) => x.key === aiRun.activeKey) || aiRun.results[0];
  const stateEl = $('#aiState');
  const stage = $('#aiStage');
  const note = $('#aiModelNote');
  const retryBtn = $('#aiRetry');
  const applyBtn = $('#aiApply');
  if (!r || !stateEl || !stage) return;

  if (note) {
    if (r.status === 'ok') {
      const bits = [r.label];
      if (r.connectMs) bits.push(`连接 ${(r.connectMs / 1000).toFixed(1)}s`);
      if (r.ttfb) bits.push(`首字 ${(r.ttfb / 1000).toFixed(1)}s`);
      if (r.thinkingChars) bits.push(`思考 ${r.thinkingChars} 字${r.thinkingMs ? ` ${(r.thinkingMs / 1000).toFixed(1)}s` : ''}`);
      bits.push(`总耗时 ${(r.duration / 1000).toFixed(1)}s`);
      bits.push(`${r.chars} 字`);
      note.textContent = bits.join(' · ');
    } else {
      note.textContent = `${r.label} · ${r.status === 'run' ? stageLabel(r.stage) : ''}`;
    }
  }
  if (retryBtn) retryBtn.hidden = !(r.status === 'err' || r.status === 'cancel');
  if (applyBtn) applyBtn.disabled = r.status !== 'ok';

  if (r.status === 'ok' && r.frag) {
    stateEl.classList.remove('show');
    stage.style.display = '';
    const sig = `${r.key}|${r.duration}|ok`;
    if (sig !== previewSig) {
      previewSig = sig;
      renderAiPreview(aiRun.page, r.frag);
    }
    return;
  }
  previewSig = '';

  /* 非成功态：隐藏画布，展示进度或失败详情 */
  stage.style.display = 'none';
  stateEl.className = `ai-state show ${r.status === 'err' ? 'err' : r.status === 'cancel' ? 'cancel' : 'run'}`;

  if (r.status === 'queued' || r.status === 'run') {
    const elapsed = r.startedAt ? ((Date.now() - r.startedAt) / 1000).toFixed(1) : '0.0';
    let title = '排队等待中';
    let msg = '等待空闲模型开始生成';
    let pct = 4;
    if (r.status === 'run') {
      if (r.stage === 'thinking') {
        title = `模型思考中 · 已思考 ${r.thinkingChars} 字`;
        msg = '模型正在深度思考，思考完成后会自动开始输出正文';
        pct = Math.min(30, 12 + r.thinkingChars / 40);
      } else if (r.stage === 'stream') {
        title = `接收输出 · 已收 ${r.chars} 字`;
        msg = '模型正在输出，完成后预览会自动出现';
        pct = Math.min(96, 30 + r.chars / 12);
      } else if (r.stage === 'ttfb') {
        title = '已连接 · 等待模型响应';
        msg = '连接已建立，等待模型开始输出；若模型先思考，会实时显示已思考字数';
        pct = 8;
      } else {
        title = '已发出请求 · 等待模型响应';
        msg = '请求已发送，正在等待模型服务返回响应；若模型先思考，会实时显示已思考字数';
        pct = 4;
      }
    }
    const retryLine = r.retried && r.retryReason
      ? `上次失败：${esc(r.retryReason)}，已自动重试<br>`
      : '';
    stateEl.innerHTML = `
      <div class="ai-state-head">${icon('refresh', 'sm')}
        <span>${title}${r.retried ? '（第 2 次尝试）' : ''}</span>
      </div>
      <div class="ai-progress">
        <div class="ai-progress-bar"><i style="width:${pct.toFixed(0)}%"></i></div>
        <span>${elapsed}s</span>
      </div>
      <div class="ai-state-msg">${retryLine}${msg}</div>`;
    return;
  }

  if (r.status === 'cancel') {
    stateEl.innerHTML = `
      <div class="ai-state-head">${icon('x', 'sm')}<span>已取消</span></div>
      <div class="ai-state-msg">本次调用被主动取消，可点下方「重试此模型」重新生成</div>`;
    return;
  }

  /* 失败：完整暴露原因，便于优化提示词或排查配置 */
  const e = r.error || {};
  const facts = [];
  if (e.stage) facts.push(['失败阶段', stageLabel(e.stage)]);
  if (e.httpStatus) facts.push(['HTTP 状态', String(e.httpStatus)]);
  if (e.duration) facts.push(['已耗时', `${(e.duration / 1000).toFixed(1)}s`]);
  if (r.connectMs) facts.push(['连接耗时', `${(r.connectMs / 1000).toFixed(1)}s`]);
  if (e.ttfb) facts.push(['首字', `${(e.ttfb / 1000).toFixed(1)}s`]);
  if (e.url) facts.push(['请求地址', e.url]);
  facts.push(['模型', r.model]);
  facts.push(['配置', r.cfg.title]);
  if (r.chars) facts.push(['已收到', `${r.chars} 字`]);
  if (r.thinkingChars) facts.push(['已思考', `${r.thinkingChars} 字`]);
  if (e.retried) facts.push(['自动重试', '已重试 1 次仍失败']);

  stateEl.innerHTML = `
    <div class="ai-state-head">${icon('warning', 'sm')}<span>失败：${esc(e.message || '未知错误')}</span></div>
    ${e.hint ? `<div class="ai-state-hint">${esc(e.hint)}</div>` : ''}
    <div class="ai-state-facts">${facts.map(([k, v]) => `<b>${esc(k)}</b><span>${esc(v)}</span>`).join('')}</div>
    ${e.raw ? `<div class="ai-state-msg">模型返回片段：</div><pre class="ai-state-raw">${esc(e.raw)}</pre>` : ''}`;
}

/* 单个模型生成：独立 AbortController，互不影响；超时类失败自动重试 1 次 */
async function runOne(run, r, messages) {
  r.status = 'run';
  r.stage = 'connect';
  r.stageAt = Date.now();
  r.startedAt = Date.now();
  r.chars = 0;
  r.thinkingChars = 0;
  r.connectMs = 0;
  r.firstTokenMs = 0;
  r.thinkingMs = 0;
  r.ttfb = 0;
  r.duration = 0;
  r.retryReason = '';
  r.lastPaint = 0;
  r.text = '';
  r.frag = null;
  r.error = null;
  r.picked = false;
  r.retried = false;
  r.controller = new AbortController();
  const stale = () => aiRun !== run;
  ensureAiTicker();
  renderAiAll();

  const attempt = async () => {
    const res = await chatStream(r.cfg, r.model, messages, {
      signal: r.controller.signal,
      onStage: (st) => {
        if (stale()) return;
        r.stage = st;
        r.stageAt = Date.now();
        renderAiAll();
      },
      onThinking: (text, meta) => {
        if (stale()) return;
        r.thinkingChars = meta && meta.thinkingChars != null ? meta.thinkingChars : text.length;
        r.stage = 'thinking';
        /* 限频刷新，避免高频重绘拖慢页面 */
        const now = Date.now();
        if (!r.lastPaint || now - r.lastPaint > 200) {
          r.lastPaint = now;
          renderAiAll();
        }
      },
      onChunk: (text, firstChunkAt, meta) => {
        if (stale()) return;
        r.text = text;
        r.chars = text.length;
        if (meta && meta.thinkingChars != null) r.thinkingChars = meta.thinkingChars;
        const now = Date.now();
        if (!r.lastPaint || now - r.lastPaint > 200) {
          r.lastPaint = now;
          renderAiAll();
        }
      },
    });
    if (stale()) return null;
    r.ttfb = res.ttfb;
    r.duration = res.duration;
    r.url = res.url;
    r.connectMs = res.connectMs || 0;
    r.firstTokenMs = res.firstTokenMs || 0;
    r.thinkingMs = res.thinkingMs || 0;
    if (res.thinkingChars) r.thinkingChars = res.thinkingChars;
    r.text = res.text;
    r.chars = res.text.length;
    if (!res.text) {
      const onlyThinking = !!res.thinkingChars;
      throw new ChatError(onlyThinking ? '模型只返回了思考内容，没有正文' : '模型返回内容为空', {
        kind: 'empty',
        stage: 'parse',
        url: res.url,
        duration: res.duration,
        ttfb: res.ttfb,
        hint: onlyThinking
          ? '模型思考后没有给出正文，可能被内容过滤或达到长度限制；可直接点「重试此模型」'
          : '可能被内容过滤拦截，或返回格式与接口类型不匹配；可降低要求后重试',
      });
    }
    const frag = parseSectionFragment(stripFence(res.text));
    if (!frag) {
      throw new ChatError('返回内容不是合法的 <section> 源码', {
        kind: 'parse',
        stage: 'parse',
        url: res.url,
        duration: res.duration,
        ttfb: res.ttfb,
        raw: res.text.slice(0, 1200),
        hint: '模型未按格式输出。可在提示词里强调「只输出 <section> 源码」，或换更强的模型',
      });
    }
    /* 成功解析后立即归一化：预览渲染与最终应用消费同一个 r.frag，杜绝两张皮 */
    return guardRefactorResult(frag, run.page, guardEnv());
  };

  try {
    try {
      r.frag = await attempt();
    } catch (err) {
      /* 仅网络异常与服务端 5xx 自动重试一次；推理思考导致的超时不盲目重发，避免等待翻倍 */
      const retryable = err && !stale() && !r.retried && (
        err.kind === 'network'
        || (err.kind === 'http' && [502, 503, 504].includes(err.httpStatus))
      );
      if (!retryable) throw err;
      r.retried = true;
      r.retryReason = String(err.message || '网络异常').slice(0, 120);
      r.status = 'run';
      r.stage = 'connect';
      r.stageAt = Date.now();
      r.chars = 0;
      r.thinkingChars = 0;
      r.connectMs = 0;
      r.firstTokenMs = 0;
      r.thinkingMs = 0;
      r.text = '';
      r.error = null;
      r.lastPaint = 0;
      r.controller = new AbortController();
      renderAiAll();
      r.frag = await attempt();
    }
    if (stale()) return;
    r.status = 'ok';
  } catch (err) {
    if (stale()) return;
    r.duration = err.duration || r.duration;
    r.error = {
      message: err.message || String(err),
      kind: err.kind || 'error',
      stage: err.stage || r.stage,
      httpStatus: err.httpStatus || 0,
      url: err.url || r.url,
      duration: err.duration || 0,
      ttfb: err.ttfb || 0,
      raw: err.raw || '',
      hint: err.hint || '',
      retried: !!r.retried,
    };
    r.status = err.kind === 'canceled' ? 'cancel' : 'err';
  } finally {
    r.controller = null;
    /* 批次已被替换或关闭，丢弃本次结果，不再影响新批次 */
    if (stale()) return;
    /* 首个成功结果自动切到该标签，省去手点 */
    if (r.status === 'ok' && !run.results.some((x) => x.status === 'ok' && x.picked)) {
      r.picked = true;
      run.activeKey = r.key;
    }
    run.doneCount += 1;
    renderAiAll();
    if (run.doneCount >= run.results.length) finishAiRun(run);
  }
}

function finishAiRun(run) {
  stopAiTicker();
  const ok = run.results.filter((r) => r.status === 'ok').length;
  const fail = run.results.filter((r) => r.status === 'err').length;
  const cancel = run.results.filter((r) => r.status === 'cancel').length;
  const sub = $('#aiSub');
  if (sub) {
    sub.textContent = `共 ${run.results.length} 个模型 · 成功 ${ok} · 失败 ${fail}${cancel ? ` · 取消 ${cancel}` : ''} · 切换标签对比后应用`;
  }
  if (!ok) toast('所有模型均未生成成功，请查看各标签的失败原因', 'err', 5200);
}

function abortActiveRun() {
  if (!aiRun) return;
  aiRun.results.forEach((r) => {
    if (r.controller) {
      try { r.controller.abort(); } catch (err) { /* ignore */ }
    }
  });
}

/* 单页重构与多选合并共用的批次启动器 */
async function startAiRun({ mode, pool, pages, target, messages, prompt, local }) {
  const btn = $('#aiRun');
  /* 已有进行中的批次时先取消，避免重复请求打满服务 */
  if (aiRun && aiRun.doneCount < aiRun.results.length) {
    toast('上一批仍在生成，已取消并重新开始', 'ok', 2600);
  }
  abortActiveRun();

  aiRun = {
    mode,
    pageId: target.id,
    page: target,
    pages,
    messages,
    results: pool.map(newResult),
    activeKey: '',
    doneCount: 0,
  };
  aiRun.activeKey = aiRun.results[0].key;

  if (btn) {
    btn.disabled = true;
    btn.classList.add('busy');
    btn.title = '正在生成中，请等待完成或关闭预览弹窗';
  }
  const sub = $('#aiSub');
  if (sub) {
    const localTag = local ? ' + 局部修订' : '';
    sub.textContent = mode === 'merge'
      ? `合并 ${pages.length} 页 → 「${target.title}」 · ${pool.length} 个模型并发生成中 · 提示词 ${prompt ? prompt.name : '默认'}${localTag}`
      : `${pool.length} 个模型并发生成中 · 提示词 ${prompt ? prompt.name : '默认'}${localTag}`;
  }
  openDialog('dlgAi');
  renderAiAll();

  const run = aiRun;
  try {
    /* 全量同时发：每个模型互不影响，任一成功即可应用 */
    await Promise.all(run.results.map((r) => runOne(run, r, messages)));
  } finally {
    /* 仅当没有新批次接管时才恢复按钮，避免旧批次解锁新批次 */
    if (aiRun === run) refreshAiButton();
  }
}

async function runAi(page) {
  const pool = aiPool();
  if (!pool.length) {
    toast('没有绿灯模型：先在配置页检测出可用模型', 'err', 3600);
    return;
  }
  const prompt = activePrompt();
  const demand = (prompt && prompt.text.trim()) || FALLBACK_PROMPT;
  const local = getLocalPrompt();
  const messages = buildMessages(page, demand, local);
  await startAiRun({ mode: 'single', pool, pages: [page], target: page, messages, prompt, local });
}

/* 多选合并：按大纲顺序拼接各页源码，合并到最靠前的接收页 */
async function runMergeAi() {
  const pool = aiPool();
  if (!pool.length) {
    toast('没有绿灯模型：先在配置页检测出可用模型', 'err', 3600);
    return;
  }
  const pages = selectedPages();
  if (pages.length < 2) {
    toast('请先按住 Ctrl 选择至少 2 个页面', 'err', 3200);
    return;
  }
  if (pages.some((p) => p.type === 'container')) {
    toast('分组页不能参与合并', 'err', 3200);
    return;
  }
  const target = pages[0];
  const prompt = activePrompt();
  const base = (prompt && prompt.text.trim()) || FALLBACK_PROMPT;
  const demand = `${base}\n\n【多页合并要求】把上述 ${pages.length} 页内容去重、整合、重新组织为一页：保留各页关键信息与层级，不要简单堆叠；section 的 id 必须为 "${target.id}"；不要输出 aside.notes`;
  const local = getLocalPrompt();
  const messages = buildMergeMessages(pages, target, demand, local);
  await startAiRun({ mode: 'merge', pool, pages, target, messages, prompt, local });
}

function guardExtras(guardMeta) {
  const extras = [];
  if (guardMeta && guardMeta.paddingInjected) extras.push('已补安全边距');
  if (guardMeta && guardMeta.typography && guardMeta.typography.length) extras.push('已补表格/代码等基础样式');
  return extras;
}

/* 多选合并应用：写入接收页、拼接备注、删除其余选中页，整体一步撤销 */
function applyMergeAi(r) {
  const run = aiRun;
  const pages = selectedPages();
  const expect = (run.pages || []).map((p) => p.id);
  const ids = pages.map((p) => p.id);
  const same = isMultiSelect() && ids.length === expect.length && ids.every((id, i) => id === expect[i]);
  if (!same) {
    toast('当前多选已变化，合并结果已放弃', 'err', 3600);
    discardAi();
    return;
  }
  const target = pages[0];
  const notes = pages.map((p) => String(p.notes || '').trim()).filter(Boolean).join('\n\n');
  const nextTitle = fragmentTitle(r.frag);
  pushUndo();
  const info = mergePagesInto({
    targetId: target.id,
    removeIds: pages.slice(1).map((p) => p.id),
    classes: r.frag.classes || '',
    attrs: r.frag.attrs || [],
    content: r.frag.content,
    notes,
    title: nextTitle,
  });
  const guardMeta = r.frag.guard || null;
  discardAi();
  emit('structure');
  if (!info) {
    toast('合并失败：页面状态已变化', 'err', 3600);
    return;
  }
  const extras = guardExtras(guardMeta);
  if (info.titleChanged) extras.push('已同步大纲标题');
  toast(`已合并 ${pages.length} 页 → 「${info.target.title}」 · 可撤销${extras.length ? ` · ${extras.join('，')}` : ''}`, 'ok', 4600);
}

export function applyAi() {
  if (!aiRun) return;
  const r = aiRun.results.find((x) => x.key === aiRun.activeKey);
  if (!r || r.status !== 'ok' || !r.frag) {
    toast('当前标签没有可应用的结果', 'err', 3600);
    return;
  }
  if (aiRun.mode === 'merge') {
    applyMergeAi(r);
    return;
  }
  const page = currentPage();
  if (!page || page.id !== aiRun.pageId) {
    toast('当前页已切换，重构结果已放弃', 'err', 3600);
    discardAi();
    return;
  }
  /* frag 与弹窗预览同源（已归一化）；classes/attrs/content 三项都要忠实写回，
     此前漏掉 setPageAttrs 是「预览有边距、应用后无边距」的直接原因 */
  const nextClasses = r.frag.classes || '';
  const nextAttrs = r.frag.attrs || [];
  const nextTitle = fragmentTitle(r.frag);
  const classesChanged = nextClasses !== (page.classes || '');
  const attrsChanged = JSON.stringify(nextAttrs) !== JSON.stringify(page.attrs || []);
  const contentChanged = r.frag.content !== page.content;
  const titleChanged = !!nextTitle && nextTitle !== (page.title || '');
  if (!classesChanged && !attrsChanged && !contentChanged && !titleChanged) {
    discardAi();
    toast('生成结果与当前页面一致，无需应用');
    return;
  }
  pushUndo();
  if (classesChanged) setPageClasses(page.id, nextClasses);
  if (attrsChanged) setPageAttrs(page.id, nextAttrs);
  if (contentChanged) setPageContent(page.id, r.frag.content);
  if (titleChanged) setPageTitle(page.id, nextTitle);
  const label = r.label;
  const guardMeta = r.frag.guard || null;
  discardAi();
  emit('apply');
  const extras = guardExtras(guardMeta);
  if (titleChanged) extras.push('已同步大纲标题');
  toast(`已应用 ${label} 的结果 · 其余已丢弃 · 可撤销${extras.length ? ` · ${extras.join('，')}` : ''}`, 'ok', 4600);
}

export function discardAi() {
  stopAiTicker();
  if (aiRun) {
    aiRun.results.forEach((r) => {
      if (r.controller) {
        try { r.controller.abort(); } catch (err) { /* ignore */ }
      }
    });
  }
  aiRun = null;
  previewSig = '';
  closeDialog('dlgAi');
  const tabs = $('#aiTabs');
  if (tabs) tabs.innerHTML = '';
  const stateEl = $('#aiState');
  if (stateEl) stateEl.className = 'ai-state';
  const stage = $('#aiStage');
  if (stage) stage.style.display = '';
  const frame = $('#aiPreviewFrame');
  if (frame) frame.innerHTML = '';
  /* 中途关闭也要恢复按钮，否则会一直停在「生成中」的禁用态 */
  refreshAiButton();
}

/* 重试单个模型 */
function retryActive() {
  if (!aiRun) return;
  const run = aiRun;
  const r = run.results.find((x) => x.key === run.activeKey);
  if (!r) return;
  run.doneCount = Math.max(0, run.doneCount - 1);
  runOne(run, r, run.messages);
}

/* ---------------- 画布上方：局部修订提示词栏 ---------------- */

const LOCAL_PROMPT_LIMIT = 2000;
let localLimitWarned = false;

function localInputEl() {
  return $('#lpInput');
}

/* 当前输入的局部修订要求（去首尾空白；未输入返回空串） */
export function getLocalPrompt() {
  const el = localInputEl();
  return el ? el.value.trim() : '';
}

function refreshLocalTag() {
  const tag = $('#lpTag');
  if (!tag) return;
  const prompt = activePrompt();
  tag.textContent = `叠加：${prompt ? prompt.name : '未配置'}`;
  tag.title = prompt
    ? `将追加在系统提示词「${prompt.name}」之后`
    : '尚未配置系统提示词，将使用默认重构要求';
}

function refreshLocalUi() {
  const bar = $('#lpBar');
  const el = localInputEl();
  if (!bar || !el) return;
  const value = el.value;
  const trimmed = value.trim();
  bar.classList.toggle('has-value', !!trimmed);
  const text = $('#lpText');
  if (text) {
    text.textContent = trimmed ? trimmed.replace(/\s+/g, ' ') : '点击输入本次局部修订要求（可选）';
    text.classList.toggle('has-value', !!trimmed);
  }
  const clear = $('#lpClear');
  if (clear) clear.hidden = !trimmed;
  const count = $('#lpCount');
  if (count) {
    count.textContent = `${value.length} / ${LOCAL_PROMPT_LIMIT}`;
    count.classList.toggle('full', value.length >= LOCAL_PROMPT_LIMIT);
  }
}

function collapseLocalPrompt() {
  const bar = $('#lpBar');
  if (!bar) return;
  const el = localInputEl();
  if (el && document.activeElement === el) el.blur();
  bar.classList.remove('open');
  refreshLocalUi();
}

export function clearLocalPrompt() {
  const el = localInputEl();
  if (el) {
    if (document.activeElement === el) el.blur();
    el.value = '';
  }
  localLimitWarned = false;
  const bar = $('#lpBar');
  if (bar) bar.classList.remove('open');
  refreshLocalUi();
}

function openLocalPrompt() {
  const bar = $('#lpBar');
  const el = localInputEl();
  if (!bar || !el) return;
  bar.classList.add('open');
  el.focus();
  try { el.setSelectionRange(el.value.length, el.value.length); } catch (err) { /* ignore */ }
}

/* 切页清空：单页切到另一页或切换文件时清空；进入/退出多选保留 */
function watchPageSwitch() {
  let lastId = state.currentId;
  let multiIds = new Set(state.selectedIds);
  subscribe((reason) => {
    if (reason === 'project') {
      lastId = state.currentId;
      multiIds = new Set(state.selectedIds);
      clearLocalPrompt();
      return;
    }
    if (reason === 'multi') {
      lastId = state.currentId;
      multiIds = new Set(state.selectedIds);
      return;
    }
    if (reason === 'current') {
      const fromMulti = multiIds.size >= 2;
      const stayedInMulti = fromMulti && multiIds.has(state.currentId);
      const changed = state.currentId !== lastId;
      lastId = state.currentId;
      multiIds = new Set(state.selectedIds);
      if (changed && !stayedInMulti) clearLocalPrompt();
      return;
    }
    if (reason === 'structure' || reason === 'restore' || reason === 'reparse' || reason === 'apply') {
      lastId = state.currentId;
      multiIds = new Set(state.selectedIds);
    }
  });
}

function initLocalPrompt() {
  const bar = $('#lpBar');
  const head = $('#lpHead');
  const el = localInputEl();
  if (!bar || !head || !el) return;
  refreshLocalTag();
  refreshLocalUi();

  head.addEventListener('click', (e) => {
    if (e.target.closest('#lpClear')) return;
    if (bar.classList.contains('open')) return;
    openLocalPrompt();
  });
  head.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openLocalPrompt();
    }
  });

  el.addEventListener('input', () => {
    if (el.value.length > LOCAL_PROMPT_LIMIT) {
      el.value = el.value.slice(0, LOCAL_PROMPT_LIMIT);
      if (!localLimitWarned) {
        localLimitWarned = true;
        toast(`局部提示词最多 ${LOCAL_PROMPT_LIMIT} 字，超出部分已截断`, 'err', 3400);
      }
    } else {
      localLimitWarned = false;
    }
    refreshLocalUi();
  });

  el.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      collapseLocalPrompt();
    }
  });

  const clear = $('#lpClear');
  if (clear) {
    clear.addEventListener('mousedown', (e) => e.preventDefault());
    clear.addEventListener('click', (e) => {
      e.stopPropagation();
      clearLocalPrompt();
      toast('已清空局部提示词');
    });
  }

  bar.addEventListener('focusout', () => {
    setTimeout(() => {
      if (bar.contains(document.activeElement)) return;
      bar.classList.remove('open');
      refreshLocalUi();
    }, 0);
  });

  watchPageSwitch();
}

export function initPageSource() {
  initLocalPrompt();
  const runBtn = $('#aiRun');
  if (runBtn) {
    /* 悬停即预热连接：点击时可直接复用已建立的连接 */
    runBtn.addEventListener('pointerenter', () => { warmGreenConnections(); });
    runBtn.addEventListener('click', () => {
      if (isMultiSelect()) {
        runMergeAi();
        return;
      }
      const page = currentPage();
      if (!page || page.type === 'container') {
        toast('请先选中一个非分组的页面', 'err', 3200);
        return;
      }
      runAi(page);
    });
  }

  const apply = $('#aiApply');
  if (apply) apply.addEventListener('click', applyAi);
  const cancel = $('#aiCancel');
  if (cancel) cancel.addEventListener('click', discardAi);
  const retry = $('#aiRetry');
  if (retry) retry.addEventListener('click', retryActive);

  const tabs = $('#aiTabs');
  if (tabs) {
    tabs.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-tab]');
      if (!tab || !aiRun) return;
      aiRun.activeKey = tab.getAttribute('data-tab');
      renderAiAll();
    });
  }

  const dialog = $('#dlgAi');
  if (dialog) {
    dialog.querySelectorAll('[data-close="dlgAi"]').forEach((btn) => {
      btn.addEventListener('click', discardAi);
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) discardAi();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && dialog.classList.contains('show')) discardAi();
    });
  }
}
