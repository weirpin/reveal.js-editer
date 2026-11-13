/* 左栏「源码」页签：当前页 section 源码编辑、写回画布、AI 重构 */

import { $, esc, icon, toast, debounce, openDialog, closeDialog } from './util.js';
import {
  state, currentPage, hasFile, pushUndo, setPageContent, setPageClasses, setPageAttrs, emit,
} from './store.js';
import { sectionSource } from './serialize.js';
import { findSectionRange, parseSectionFragment } from './parse.js';
import { chatComplete } from './api.js';
import { getConfigs, getGreenModels } from './settings.js';
import { mountSlide, slideSize, setFragmentsVisible, applyFitText } from './slide.js';

let pendingAi = null;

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

function aiOptions() {
  const greens = getGreenModels();
  if (greens.length) {
    return greens.map((g, i) => `<option value="${i}">${esc(g.cfg.title)} · ${esc(g.model)}</option>`).join('');
  }
  const any = [];
  getConfigs().forEach((cfg) => {
    cfg.models.forEach((m) => {
      const id = (m.id || '').trim();
      if (id) any.push({ cfg, model: id });
    });
  });
  if (any.length) {
    return any.map((g, i) => `<option value="${i}">${esc(g.cfg.title)} · ${esc(g.model)}</option>`).join('');
  }
  return '';
}

function aiPool() {
  const greens = getGreenModels();
  if (greens.length) return greens;
  const pool = [];
  getConfigs().forEach((cfg) => {
    cfg.models.forEach((m) => {
      const id = (m.id || '').trim();
      if (id) pool.push({ cfg, model: id });
    });
  });
  return pool;
}

function aiBoxHtml() {
  const opts = aiOptions();
  if (!opts) {
    return `<div class="ai-box">
      <div class="ai-head">${icon('settings', 'sm')}AI 重构 · 仅当前页</div>
      <p class="ai-note">还没有可用模型：先在「设置」中配置 API 并检测出可用模型</p>
    </div>`;
  }
  return `<div class="ai-box">
    <div class="ai-head">${icon('spark', 'sm')}AI 重构 · 仅当前页</div>
    <div class="ai-row">
      <select id="aiModel" title="模型">${opts}</select>
      <button id="aiRun" class="mini-btn primary">生成重构</button>
    </div>
    <textarea id="aiPrompt" rows="3" placeholder="告诉模型如何重构这一页，例如：两栏布局、要点更精炼、加一个对比表格…"></textarea>
    <p class="ai-note">生成后先预览差异，再应用到画布 · 生成内容不改动 aside.notes</p>
  </div>`;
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
    <div class="src-foot-note">Ctrl+Enter 写回画布 · aside.notes 原样保留</div>
    <div class="rel-actions">
      <button id="psWrite" class="mini-btn primary">${icon('check', 'sm')}写回画布</button>
    </div>
    ${aiBoxHtml()}`;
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

  const runBtn = $('#aiRun');
  if (runBtn) runBtn.addEventListener('click', () => runAi(page));
}

export function renderPageSource() {
  const pane = $('#panePageSource');
  if (!pane) return;
  if (!hasFile()) {
    pane.innerHTML = '<div class="empty-rule">打开文件后，这里显示当前页面的源码。</div>';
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

export function applyPageSource() {
  const page = currentPage();
  const area = $('#psCode');
  if (!page || page.type === 'container' || !area) return;
  const frag = parseSectionFragment(area.value);
  if (!frag) {
    toast('源码必须以 <section> 开头、</section> 结尾', 'err', 3600);
    return;
  }
  pushUndo();
  if (frag.classes && frag.classes !== page.classes) setPageClasses(page.id, frag.classes);
  if (frag.attrs && JSON.stringify(frag.attrs) !== JSON.stringify(page.attrs || [])) {
    setPageAttrs(page.id, frag.attrs);
  }
  if (frag.content !== page.content) setPageContent(page.id, frag.content);
  setSyncBadge('已同步');
  toast('已写回画布');
}

/* ---------------- AI 重构 ---------------- */

function stripFence(text) {
  return String(text)
    .replace(/^\s*```(?:html)?\s*/i, '')
    .replace(/\s*```\s*$/, '')
    .trim();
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
    classes: frag.classes || page.classes || '',
    attrs: frag.attrs || page.attrs || [],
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

function openAiDialog(page, frag, modelLabel) {
  $('#aiSub').textContent = '预览渲染结果 · 应用后写入当前页并可撤销';
  $('#aiModelNote').textContent = modelLabel;
  openDialog('dlgAi');
  renderAiPreview(page, frag);
}

async function runAi(page) {
  const pool = aiPool();
  const sel = $('#aiModel');
  const pick = pool[Number(sel && sel.value) || 0] || pool[0];
  const btn = $('#aiRun');
  const promptEl = $('#aiPrompt');
  if (!pick) {
    toast('没有可用模型：先在「设置」中配置模型并检测', 'err', 3600);
    return;
  }
  const demand = (promptEl && promptEl.value.trim()) || '优化这一页的信息结构与视觉层次';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '生成中…';
  }
  try {
    const src = sectionSource(page);
    const { width, height } = state.config.options || { width: 960, height: 540 };
    const messages = [
      {
        role: 'system',
        content: '你是资深 reveal.js 幻灯片工程师。只输出重构后的 <section>…</section> 完整源码，不要解释，不要 markdown 围栏。保留原有 id；若存在 aside.notes 则原样保留；保留 .fragment 类。所有样式写内联或 section 级 class，不引用外部资源。',
      },
      {
        role: 'user',
        content: `当前页源码（画布 ${width}x${height}）：\n\n${src}\n\n重构要求：${demand}\n\n只输出替换后的完整 <section> 源码。`,
      },
    ];
    const raw = await chatComplete(pick.cfg, pick.model, messages);
    const cleaned = stripFence(raw);
    const frag = parseSectionFragment(cleaned);
    if (!frag) throw new Error('模型没有返回合法的 <section> 源码');
    pendingAi = { pageId: page.id, content: frag.content, classes: frag.classes };
    openAiDialog(page, frag, `${pick.cfg.title} · ${pick.model}`);
  } catch (err) {
    toast(`AI 重构失败：${err.message}`, 'err', 4600);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = '生成重构';
    }
  }
}

export function applyAi() {
  if (!pendingAi) return;
  const page = currentPage();
  if (!page || page.id !== pendingAi.pageId) {
    toast('当前页已切换，重构结果已放弃', 'err', 3600);
    pendingAi = null;
    closeDialog('dlgAi');
    return;
  }
  pushUndo();
  if (pendingAi.classes && pendingAi.classes !== page.classes) setPageClasses(page.id, pendingAi.classes);
  setPageContent(page.id, pendingAi.content);
  pendingAi = null;
  closeDialog('dlgAi');
  emit('apply');
  toast('AI 重构已应用 · 画布已刷新，可撤销');
}

export function discardAi() {
  pendingAi = null;
  closeDialog('dlgAi');
}

export function initPageSource() {
  const apply = $('#aiApply');
  if (apply) apply.addEventListener('click', applyAi);
  const cancel = $('#aiCancel');
  if (cancel) cancel.addEventListener('click', discardAi);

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
