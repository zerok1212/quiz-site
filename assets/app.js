'use strict';

/* ============================================================
 * 集控题库练习 · 纯静态前端
 * 数据全部来自 bank/ 目录 JSON；记录仅存 localStorage。
 * ============================================================ */

/* ---------- 常量 ---------- */
const STORAGE_KEYS = {
  wrong: 'qsite_wrong',
  favorites: 'qsite_favorites',
  review: 'qsite_review',
  history: 'qsite_history',
  stats: 'qsite_stats',
  examDraft: 'qsite_exam_draft',
  prefs: 'qsite_prefs'
};

const TYPE_LABEL = { single: '单选', judge: '判断', essay: '简答/论述' };
const RATING_LABEL = { master: '已掌握', partial: '部分掌握', weak: '未掌握' };
const RATING_ORDER = ['master', 'partial', 'weak'];

/* ---------- 全局状态 ---------- */
const state = {
  loaded: false,
  loadError: null,
  all: [],                 // 仅 approved 题目
  view: 'practice',
  filters: {
    pageStart: '', pageEnd: '', chapter: '', month: '',
    batch: '', type: '', difficulty: '', order: 'order'
  },
  memorize: false,
  practice: null,          // { list, index, answers:{qid:{...}} , scopeDesc }
  exam: null,              // { list, answers:{qid:{...}}, scopeDesc, count }
  examResult: null
};

/* ---------- 本机存储 ---------- */
function lsGet(key, fallback) {
  try {
    const v = localStorage.getItem(key);
    return v ? JSON.parse(v) : fallback;
  } catch (e) { return fallback; }
}
function lsSet(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
}
const rec = {
  wrong: () => lsGet(STORAGE_KEYS.wrong, {}),
  favorites: () => lsGet(STORAGE_KEYS.favorites, {}),
  review: () => lsGet(STORAGE_KEYS.review, {}),
  history: () => lsGet(STORAGE_KEYS.history, []),
  stats: () => lsGet(STORAGE_KEYS.stats, {})
};

/* ---------- 工具 ---------- */
function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function nowIso() { return new Date().toISOString(); }

function fmtTime(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return iso;
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function parsePages(pr) {
  // 解析出题目涉及的全部页码（去重升序）。
  // 支持逗号/顿号/分号分隔的多页，以及「起-止」连字符区间，二者可混用；
  // 逗号分隔的离散页码（如 "35,38"）不会被展开为 35-38 连续区间。
  if (!pr || pr === '待校对') return [];
  const pages = [];
  const parts = String(pr).split(/[,，、;；]/);
  for (const part of parts) {
    const seg = part.match(/(\d+)\s*-\s*(\d+)/);
    if (seg) {
      const s = Number(seg[1]), e = Number(seg[2]);
      for (let p = Math.min(s, e); p <= Math.max(s, e); p++) pages.push(p);
    } else {
      const n = Number(part.trim());
      if (!isNaN(n)) pages.push(n);
    }
  }
  return Array.from(new Set(pages)).sort((a, b) => a - b);
}

function getQuestion(id) { return state.all.find(q => q.id === id); }

function optionText(q, key) {
  const o = (q.options || []).find(x => x.key === key);
  return o ? o.text : '';
}

function distinct(values) {
  return Array.from(new Set(values.filter(Boolean))).sort();
}

/* ---------- 题库加载 ---------- */
async function loadBank() {
  let idx;
  try {
    const r = await fetch('bank/index.json');
    if (!r.ok) throw new Error('index.json HTTP ' + r.status);
    idx = await r.json();
  } catch (e) {
    throw new Error('无法读取 bank/index.json：' + e.message + '（请确认通过静态服务访问，而非 file:// 直接打开）');
  }
  const out = [];
  for (const m of (idx.months || [])) {
    try {
      const r = await fetch(m.file);
      if (!r.ok) throw new Error(m.file + ' HTTP ' + r.status);
      const data = await r.json();
      for (const q of (data.questions || [])) {
        if (q.status === 'approved') out.push(q); // draft/deprecated/corrected 不进入做题范围
      }
    } catch (e) {
      console.warn('批次文件加载失败：', m.file, e);
    }
  }
  state.all = out;
}

function readUrlParams() {
  const p = new URLSearchParams(location.search);
  const month = p.get('month') || '';
  const batch = p.get('batch') || '';
  if (month) state.filters.month = month;
  if (batch) state.filters.batch = batch;
}

/* ---------- 筛选 ---------- */
function applyFilters(list) {
  const f = state.filters;
  return list.filter(q => {
    if (f.month && q.archive_month !== f.month) return false;
    if (f.batch && q.batch !== f.batch) return false;
    if (f.chapter && q.chapter !== f.chapter) return false;
    if (f.type && q.type !== f.type) return false;
    if (f.difficulty && q.difficulty !== f.difficulty) return false;
    if (f.pageStart !== '' || f.pageEnd !== '') {
      const pages = parsePages(q.page_range);
      if (!pages.length) return false;
      const s = parseInt(f.pageStart, 10);
      const e = parseInt(f.pageEnd, 10);
      const hit = pages.some(p => (isNaN(s) || p >= s) && (isNaN(e) || p <= e));
      if (!hit) return false;
    }
    return true;
  });
}

function getFiltered() {
  let list = applyFilters(state.all);
  if (state.filters.order === 'random') list = shuffle(list);
  return list;
}

function scopeDesc() {
  const f = state.filters;
  const parts = [];
  if (f.month) parts.push('月份 ' + f.month);
  if (f.batch) parts.push('批次 ' + f.batch);
  if (f.chapter) parts.push('章节 ' + f.chapter);
  if (f.type) parts.push(TYPE_LABEL[f.type]);
  if (f.difficulty) parts.push('难度 ' + f.difficulty);
  if (f.pageStart !== '' || f.pageEnd !== '') {
    parts.push('页码 ' + (f.pageStart || '?') + '-' + (f.pageEnd || '?'));
  }
  return parts.length ? parts.join('、') : '全部题目';
}

/* ---------- 记录写入 ---------- */
function recordStats(q, result) {
  const stats = rec.stats();
  const s = stats[q.id] || { attempts: 0, correct: 0, lastResult: '', lastRating: '' };
  s.attempts += 1;
  if (result === true) s.correct += 1;
  if (result === true || result === false) s.lastResult = result ? 'correct' : 'wrong';
  stats[q.id] = s;
  lsSet(STORAGE_KEYS.stats, stats);
}

function addWrong(q) {
  const w = rec.wrong();
  w[q.id] = { id: q.id, stem: q.stem, added_at: nowIso() };
  lsSet(STORAGE_KEYS.wrong, w);
}
function removeWrong(id) {
  const w = rec.wrong();
  if (w[id]) { delete w[id]; lsSet(STORAGE_KEYS.wrong, w); }
}
function toggleFavorite(q) {
  const fav = rec.favorites();
  if (fav[q.id]) { delete fav[q.id]; lsSet(STORAGE_KEYS.favorites, fav); return false; }
  fav[q.id] = { id: q.id, stem: q.stem, added_at: nowIso() };
  lsSet(STORAGE_KEYS.favorites, fav);
  return true;
}
function setReview(q, rating) {
  const rv = rec.review();
  if (rating === 'master') {
    if (rv[q.id]) { delete rv[q.id]; lsSet(STORAGE_KEYS.review, rv); }
  } else {
    rv[q.id] = { id: q.id, stem: q.stem, rating, added_at: nowIso() };
    lsSet(STORAGE_KEYS.review, rv);
  }
  const stats = rec.stats();
  const s = stats[q.id] || { attempts: 0, correct: 0, lastResult: '', lastRating: '' };
  s.lastRating = rating;
  stats[q.id] = s;
  lsSet(STORAGE_KEYS.stats, stats);
}

function pushHistory(entry) {
  const h = rec.history();
  h.unshift(entry);
  lsSet(STORAGE_KEYS.history, h.slice(0, 200));
}

/* ---------- 渲染骨架 ---------- */
const $view = () => document.getElementById('view');

function render() {
  document.querySelectorAll('.nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.view === state.view);
  });
  if (!state.loaded) {
    $view().innerHTML = state.loadError
      ? `<div class="error-tip">题库加载失败：${escapeHtml(state.loadError)}<br>请确认通过静态服务访问（如 python3 -m http.server），并检查 bank/ 目录下 JSON 文件是否完整。</div>`
      : '<div class="loading-tip">题库加载中…</div>';
    return;
  }
  switch (state.view) {
    case 'practice': renderPractice(); break;
    case 'exam': renderExamSetup(); break;
    case 'wrong': renderWrong(); break;
    case 'review': renderReview(); break;
    case 'favorites': renderFavorites(); break;
    case 'records': renderRecords(); break;
    default: renderPractice();
  }
}

/* ---------- 筛选区 ---------- */
function filterBarHtml() {
  const f = state.filters;
  const months = distinct(state.all.map(q => q.archive_month));
  const batches = distinct(state.all.map(q => q.batch));
  const chapters = distinct(state.all.map(q => q.chapter));
  const difficulties = distinct(state.all.map(q => q.difficulty));

  const opts = (arr, cur) => ['<option value="">全部</option>']
    .concat(arr.map(v => `<option value="${escapeHtml(v)}" ${v === cur ? 'selected' : ''}>${escapeHtml(v)}</option>`))
    .join('');

  return `
  <div class="card">
    <h2>筛选条件</h2>
    <div class="filter-grid">
      <div class="filter-item">
        <label>起页（PDF 页脚页码）</label>
        <input type="number" id="f-pageStart" min="1" placeholder="如 12" value="${escapeHtml(f.pageStart)}">
      </div>
      <div class="filter-item">
        <label>止页</label>
        <input type="number" id="f-pageEnd" min="1" placeholder="如 15" value="${escapeHtml(f.pageEnd)}">
      </div>
      <div class="filter-item">
        <label>章节</label>
        <select id="f-chapter">${opts(chapters, f.chapter)}</select>
      </div>
      <div class="filter-item">
        <label>归档月份</label>
        <select id="f-month">${opts(months, f.month)}</select>
      </div>
      <div class="filter-item">
        <label>批次</label>
        <select id="f-batch">${opts(batches, f.batch)}</select>
      </div>
      <div class="filter-item">
        <label>题型</label>
        <select id="f-type">
          <option value="">全部</option>
          <option value="single" ${f.type === 'single' ? 'selected' : ''}>单选</option>
          <option value="judge" ${f.type === 'judge' ? 'selected' : ''}>判断</option>
          <option value="essay" ${f.type === 'essay' ? 'selected' : ''}>简答/论述</option>
        </select>
      </div>
      <div class="filter-item">
        <label>难度</label>
        <select id="f-difficulty">${opts(difficulties, f.difficulty)}</select>
      </div>
      <div class="filter-item">
        <label>题目顺序</label>
        <select id="f-order">
          <option value="order" ${f.order === 'order' ? 'selected' : ''}>顺序</option>
          <option value="random" ${f.order === 'random' ? 'selected' : ''}>随机顺序</option>
        </select>
      </div>
      <div class="filter-item full check-row">
        <label class="check-row">
          <input type="checkbox" id="f-memorize" ${state.memorize ? 'checked' : ''}>
          背题模式（直接展示答案与解析，不作答）
        </label>
      </div>
    </div>
  </div>`;
}

function bindFilterBar() {
  const bind = (id, key, cast) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('change', () => {
      state.filters[key] = cast ? cast(el.value) : el.value;
    });
  };
  bind('f-pageStart', 'pageStart');
  bind('f-pageEnd', 'pageEnd');
  bind('f-chapter', 'chapter');
  bind('f-month', 'month');
  bind('f-batch', 'batch');
  bind('f-type', 'type');
  bind('f-difficulty', 'difficulty');
  bind('f-order', 'order');
  const mem = document.getElementById('f-memorize');
  if (mem) mem.addEventListener('change', () => {
    state.memorize = mem.checked;
    lsSet(STORAGE_KEYS.prefs, { memorize: state.memorize });
  });
}

/* ---------- 题面片段 ---------- */
function qMetaHtml(q) {
  return `<div class="q-meta">
    <span class="tag type-${q.type}">${TYPE_LABEL[q.type]}</span>
    <span class="tag">难度：${escapeHtml(q.difficulty || '—')}</span>
    <span class="tag">页码：${escapeHtml(q.page_range || '—')}</span>
    <span class="tag">章节：${escapeHtml(q.chapter || '—')}</span>
    <span class="tag">${escapeHtml(q.archive_month || '')}${q.batch ? ' / ' + escapeHtml(q.batch) : ''}</span>
  </div>`;
}

function answerBlockHtml(q, ans) {
  let html = '<div class="answer-block">';
  if (q.type !== 'essay') {
    html += `<div><span class="label">正确答案：</span><strong>${escapeHtml(q.type === 'single' ? q.answer : optionText(q, q.answer === '对' ? 'A' : 'B'))}</strong></div>`;
  }
  if (q.reference_answer) {
    html += `<div><span class="label">参考答案：</span><div class="ref">${escapeHtml(q.reference_answer)}</div></div>`;
  }
  if (q.key_points && q.key_points.length) {
    html += `<div><span class="label">得分要点：</span><ul class="key-points">${q.key_points.map(k => `<li>${escapeHtml(k)}</li>`).join('')}</ul></div>`;
  }
  if (q.analysis) {
    html += `<div><span class="label">解析：</span><div class="ref">${escapeHtml(q.analysis)}</div></div>`;
  }
  if (q.source_doc) {
    html += `<div class="muted">出处：${escapeHtml(q.source_doc)}${q.anchor ? '；锚点：' + escapeHtml(q.anchor) : ''}</div>`;
  }
  html += '</div>';
  return html;
}

function favBtnHtml(q) {
  const fav = rec.favorites()[q.id];
  return `<button type="button" class="fav-btn ${fav ? 'active' : ''}" data-act="fav" data-qid="${escapeHtml(q.id)}">${fav ? '★ 已收藏' : '☆ 收藏'}</button>`;
}

/* ============================================================
 * 练习模式
 * ============================================================ */
function startPractice(qids) {
  let list = getFiltered();
  if (qids) list = state.all.filter(q => qids.includes(q.id));
  state.practice = { list, index: 0, answers: {}, scopeDesc: scopeDesc() };
  state.view = 'practice';
  render();
}

function renderPractice() {
  if (!state.practice) {
    $view().innerHTML = filterBarHtml() + `
      <div class="btn-row">
        <button type="button" class="btn primary" id="btn-start-practice">开始练习</button>
      </div>
      <div class="muted" style="margin-top:10px">符合条件的题目将按上方条件筛选后逐题作答。</div>`;
    bindFilterBar();
    document.getElementById('btn-start-practice').addEventListener('click', () => startPractice());
    return;
  }

  const ps = state.practice;
  if (!ps.list.length) {
    $view().innerHTML = filterBarHtml() + `<div class="empty-tip">当前筛选条件下没有可练习的题目，请调整条件后重试。</div>`;
    bindFilterBar();
    return;
  }

  const q = ps.list[ps.index];
  const ans = ps.answers[q.id] || (ps.answers[q.id] = { selected: '', text: '', submitted: false, correct: false, rating: '' });
  const fav = rec.favorites()[q.id];

  const total = ps.list.length;
  const pct = Math.round(((ps.index) / total) * 100);

  let body = '';
  body += filterBarHtml();
  body += `<div class="card">
    <div class="progress">
      <span>第 ${ps.index + 1} / ${total} 题</span>
      <span>${scopeDesc()}</span>
    </div>
    <div class="progress-bar"><i style="width:${pct}%"></i></div>
    ${qMetaHtml(q)}
    <div class="stem">${escapeHtml(q.stem)}</div>`;

  if (state.memorize) {
    // 背题模式：直接展示答案
    body += answerBlockHtml(q, ans);
  } else if (q.type === 'essay') {
    body += `<label class="muted">我的作答（选填，可先写思路再对照参考答案）：</label>
      <textarea id="essay-text" placeholder="在此输入自己的作答内容（可不填）">${escapeHtml(ans.text)}</textarea>`;
    if (!ans.submitted) {
      body += `<div class="btn-row"><button type="button" class="btn primary" data-act="essay-submit">对照参考答案</button></div>`;
    } else {
      body += answerBlockHtml(q, ans);
      body += `<div class="label" style="margin-top:10px">自评掌握情况：</div>
        <div class="rating-row">
          ${RATING_ORDER.map(r => `<button type="button" class="rating-btn r-${r === 'master' ? 'master' : r === 'partial' ? 'partial' : 'weak'} ${ans.rating === r ? 'active' : ''}" data-act="rating" data-rating="${r}">${RATING_LABEL[r]}</button>`).join('')}
        </div>`;
    }
  } else {
    // 单选 / 判断
    const options = q.options || [];
    body += `<div class="option-list">` + options.map(o => {
      let cls = 'option';
      if (ans.selected === o.key) cls += ' selected';
      if (ans.submitted) {
        if (o.key === q.answer || (q.type === 'judge' && o.text === q.answer)) cls += ' correct';
        else if (ans.selected === o.key) cls += ' wrong';
      }
      return `<div class="${cls}" data-act="select" data-key="${escapeHtml(o.key)}">
        <span class="opt-key">${escapeHtml(o.key)}</span>
        <span class="opt-text">${escapeHtml(o.text)}</span>
      </div>`;
    }).join('') + `</div>`;

    if (!ans.submitted) {
      body += `<div class="btn-row"><button type="button" class="btn primary" data-act="obj-submit" ${ans.selected ? '' : 'disabled'}>提交判分</button></div>`;
    } else {
      body += `<div class="judge-tip ${ans.correct ? 'ok' : 'bad'}">${ans.correct ? '✓ 回答正确' : '✗ 回答错误'}</div>`;
      body += answerBlockHtml(q, ans);
    }
  }

  body += `<div class="q-actions">
    ${favBtnHtml(q)}
    <span style="flex:1"></span>
    <button type="button" class="btn ghost small" data-act="prev" ${ps.index === 0 ? 'disabled' : ''}>上一题</button>
    <button type="button" class="btn ghost small" data-act="next" ${ps.index === total - 1 ? 'disabled' : ''}>下一题</button>
  </div>
  <div class="btn-row">
    <button type="button" class="btn ghost" data-act="finish-practice">结束并记录本组练习</button>
    <button type="button" class="btn ghost" data-act="exit-practice">退出本组</button>
  </div>
</div>`;

  $view().innerHTML = body;
  bindFilterBar();
  bindPracticeEvents(q, ans);
}

function bindPracticeEvents(q, ans) {
  const ps = state.practice;

  document.querySelectorAll('[data-act]').forEach(el => {
    el.addEventListener('click', () => {
      const act = el.dataset.act;
      if (act === 'select') {
        if (ans.submitted) return;
        ans.selected = el.dataset.key;
        render();
      } else if (act === 'obj-submit') {
        const correct = q.type === 'single'
          ? ans.selected === q.answer
          : optionText(q, ans.selected) === q.answer;
        ans.submitted = true;
        ans.correct = correct;
        recordStats(q, correct);
        if (correct) removeWrong(q.id); else addWrong(q);
        render();
      } else if (act === 'essay-submit') {
        const ta = document.getElementById('essay-text');
        ans.text = ta ? ta.value : '';
        ans.submitted = true;
        recordStats(q, 'essay');
        render();
      } else if (act === 'rating') {
        ans.rating = el.dataset.rating;
        setReview(q, ans.rating);
        render();
      } else if (act === 'fav') {
        toggleFavorite(q);
        render();
      } else if (act === 'prev') {
        if (ps.index > 0) { ps.index--; render(); }
      } else if (act === 'next') {
        if (ps.index < ps.list.length - 1) { ps.index++; render(); }
      } else if (act === 'finish-practice') {
        finishPractice();
      } else if (act === 'exit-practice') {
        state.practice = null;
        render();
      }
    });
  });

  const ta = document.getElementById('essay-text');
  if (ta) ta.addEventListener('input', () => { ans.text = ta.value; });
}

function finishPractice() {
  const ps = state.practice;
  if (!ps) return;
  const answers = Object.values(ps.answers);
  const objAns = answers.filter(a => a.submitted && (a.correct === true || a.correct === false));
  const objCorrect = objAns.filter(a => a.correct).length;
  const ratings = { master: 0, partial: 0, weak: 0 };
  answers.forEach(a => { if (a.rating) ratings[a.rating]++; });
  pushHistory({
    ts: nowIso(),
    mode: 'practice',
    scope: ps.scopeDesc,
    total: ps.list.length,
    objTotal: objAns.length,
    objCorrect,
    ratings
  });
  state.practice = null;
  state.view = 'records';
  render();
}

/* ============================================================
 * 模拟考试模式
 * ========================================================= */
function renderExamSetup() {
  const draft = lsGet(STORAGE_KEYS.examDraft, null);
  const count = getFiltered().length;

  $view().innerHTML = filterBarHtml() + `
    <div class="card">
      <h2>组卷设置</h2>
      <div class="filter-item" style="max-width:220px">
        <label>抽题数量（当前条件下共 ${count} 题）</label>
        <input type="number" id="exam-count" min="1" max="${count}" value="${Math.min(10, count) || 1}">
      </div>
      <div class="btn-row">
        <button type="button" class="btn primary" id="btn-start-exam" ${count ? '' : 'disabled'}>随机组卷并开始</button>
      </div>
      ${draft ? `<div class="btn-row"><button type="button" class="btn ghost" id="btn-resume-exam">继续上次未完成的测验（${draft.list.length} 题）</button></div>` : ''}
      <div class="muted" style="margin-top:10px">测验过程中进度自动保存在本机，交卷后再出成绩与逐题回看。</div>
    </div>`;
  bindFilterBar();
  document.getElementById('btn-start-exam').addEventListener('click', () => {
    const n = Math.max(1, Math.min(count, parseInt(document.getElementById('exam-count').value, 10) || count));
    startExam(n);
  });
  const resume = document.getElementById('btn-resume-exam');
  if (resume) resume.addEventListener('click', () => {
    state.exam = draft;
    renderExam();
  });
}

function startExam(n) {
  const list = shuffle(getFiltered()).slice(0, n);
  state.exam = { list, answers: {}, scopeDesc: scopeDesc() };
  saveExamDraft();
  renderExam();
}

function saveExamDraft() {
  if (!state.exam) return;
  lsSet(STORAGE_KEYS.examDraft, state.exam);
}

function refreshExamSheetCell(qid) {
  // 作答写入后立即刷新答题卡对应题号的「已答」状态，不必等跳题重渲染
  const ex = state.exam;
  if (!ex) return;
  const i = ex.list.findIndex(item => item.id === qid);
  if (i < 0) return;
  const a = ex.answers[qid];
  const answered = !!(a && (a.selected || a.text.trim() || a.rating));
  const cell = document.querySelector(`.sheet-cell[data-i="${i}"]`);
  if (cell) cell.classList.toggle('answered', answered);
}

function renderExam() {
  const ex = state.exam;
  if (!ex) { renderExamSetup(); return; }
  if (!ex.list.length) {
    lsSet(STORAGE_KEYS.examDraft, null);
    $view().innerHTML = `<div class="empty-tip">当前筛选条件下没有可组卷的题目。</div>`;
    return;
  }

  const idx = ex.index || 0;
  ex.index = idx;
  const q = ex.list[idx];
  const ans = ex.answers[q.id] || (ex.answers[q.id] = { selected: '', text: '', rating: '' });

  const sheetCells = ex.list.map((item, i) => {
    const a = ex.answers[item.id];
    const answered = a && (a.selected || a.text.trim() || a.rating);
    return `<button type="button" class="sheet-cell ${answered ? 'answered' : ''} ${i === idx ? 'current' : ''}" data-act="goto" data-i="${i}">${i + 1}</button>`;
  }).join('');

  let body = `<div class="card">
    <div class="progress">
      <span>测验中 · 第 ${idx + 1} / ${ex.list.length} 题</span>
      <span>${escapeHtml(ex.scopeDesc)}</span>
    </div>
    <div class="sheet-grid">${sheetCells}</div>
  </div>
  <div class="card">
    ${qMetaHtml(q)}
    <div class="stem">${escapeHtml(q.stem)}</div>`;

  if (q.type === 'essay') {
    body += `<label class="muted">我的作答（选填）：</label>
      <textarea id="exam-essay" placeholder="在此输入自己的作答内容">${escapeHtml(ans.text)}</textarea>
      <div class="label" style="margin-top:10px">自评掌握情况（交卷回看时可对照参考答案调整）：</div>
      <div class="rating-row">
        ${RATING_ORDER.map(r => `<button type="button" class="rating-btn r-${r === 'master' ? 'master' : r === 'partial' ? 'partial' : 'weak'} ${ans.rating === r ? 'active' : ''}" data-act="exam-rating" data-rating="${r}">${RATING_LABEL[r]}</button>`).join('')}
      </div>`;
  } else {
    body += `<div class="option-list">` + (q.options || []).map(o => `
      <div class="option ${ans.selected === o.key ? 'selected' : ''}" data-act="select" data-key="${escapeHtml(o.key)}">
        <span class="opt-key">${escapeHtml(o.key)}</span>
        <span class="opt-text">${escapeHtml(o.text)}</span>
      </div>`).join('') + `</div>`;
  }

  body += `<div class="q-actions">
    <span style="flex:1"></span>
    <button type="button" class="btn ghost small" data-act="prev" ${idx === 0 ? 'disabled' : ''}>上一题</button>
    <button type="button" class="btn ghost small" data-act="next" ${idx === ex.list.length - 1 ? 'disabled' : ''}>下一题</button>
  </div>
  <div class="btn-row">
    <button type="button" class="btn danger" id="btn-submit-exam">交卷并查看成绩</button>
    <button type="button" class="btn ghost" id="btn-exam-exit">暂存并退出</button>
  </div>
</div>`;

  $view().innerHTML = body;

  document.querySelectorAll('[data-act]').forEach(el => {
    el.addEventListener('click', () => {
      const act = el.dataset.act;
      if (act === 'select') {
        ans.selected = el.dataset.key;
        saveExamDraft(); refreshExamSheetCell(q.id);
        document.querySelectorAll('[data-act="select"]')
          .forEach(o => o.classList.toggle('selected', o.dataset.key === ans.selected));
      } else if (act === 'exam-rating') {
        ans.rating = el.dataset.rating;
        setReview(q, ans.rating);
        saveExamDraft();
        refreshExamSheetCell(q.id);
        document.querySelectorAll('[data-act="exam-rating"]')
          .forEach(b => b.classList.toggle('active', b.dataset.rating === ans.rating));
      } else if (act === 'goto') {
        ex.index = parseInt(el.dataset.i, 10);
        renderExam();
      } else if (act === 'prev') {
        ex.index = Math.max(0, idx - 1); renderExam();
      } else if (act === 'next') {
        ex.index = Math.min(ex.list.length - 1, idx + 1); renderExam();
      }
    });
  });

  const ta = document.getElementById('exam-essay');
  if (ta) ta.addEventListener('input', () => {
    ans.text = ta.value;
    saveExamDraft();
    refreshExamSheetCell(q.id);
  });

  document.getElementById('btn-submit-exam').addEventListener('click', () => {
    if (confirm('确认交卷？交卷后将不能再修改作答。')) submitExam();
  });
  document.getElementById('btn-exam-exit').addEventListener('click', () => {
    saveExamDraft();
    state.exam = null;
    state.view = 'exam';
    render();
  });
}

function submitExam() {
  const ex = state.exam;
  const objList = ex.list.filter(q => q.type !== 'essay');
  let objCorrect = 0;
  const detail = ex.list.map(q => {
    const a = ex.answers[q.id] || { selected: '', text: '', rating: '' };
    let correct = null;
    if (q.type !== 'essay') {
      const answered = !!a.selected;
      if (answered) {
        correct = q.type === 'single' ? a.selected === q.answer : optionText(q, a.selected) === q.answer;
        if (correct) objCorrect++;
        recordStats(q, correct);
        if (correct) removeWrong(q.id); else addWrong(q);
      }
      // 未作答：correct 保持 null，回看页展示中性「未作答」，不计入错题
    } else {
      if (a.rating) setReview(q, a.rating);
    }
    return { q, a, correct };
  });

  const ratings = { master: 0, partial: 0, weak: 0 };
  detail.forEach(({ q, a }) => {
    if (q.type === 'essay' && a.rating) ratings[a.rating]++;
  });

  pushHistory({
    ts: nowIso(),
    mode: 'exam',
    scope: ex.scopeDesc,
    total: ex.list.length,
    objTotal: objList.length,
    objCorrect,
    ratings
  });

  lsSet(STORAGE_KEYS.examDraft, null);
  state.examResult = { detail, objCorrect, objTotal: objList.length, scopeDesc: ex.scopeDesc };
  state.exam = null;
  renderExamResult();
}

function renderExamResult() {
  const r = state.examResult;
  if (!r) { renderExamSetup(); return; }

  const rate = r.objTotal ? Math.round((r.objCorrect / r.objTotal) * 100) : 0;
  const ratingSummary = RATING_ORDER.map(k => `${RATING_LABEL[k]} ${r.detail.filter(d => d.q.type === 'essay' && d.a.rating === k).length}`).join('，');

  let body = `<div class="card score-hero">
    <div class="score-num">${r.objCorrect} / ${r.objTotal}</div>
    <div class="muted">客观题答对题数 · 正确率 ${rate}%</div>
    <div class="muted" style="margin-top:6px">${escapeHtml(r.scopeDesc)}</div>
    ${ratingSummary ? `<div class="muted" style="margin-top:6px">简答/论述自评：${ratingSummary}</div>` : ''}
  </div>`;

  body += '<div class="card"><h2>逐题回看</h2>';
  r.detail.forEach((d, i) => {
    const { q, a, correct } = d;
    body += `<div class="list-item">
      ${qMetaHtml(q)}
      <div class="stem-line">${i + 1}. ${escapeHtml(q.stem)}</div>`;
    if (q.type !== 'essay') {
      const userText = a.selected ? optionText(q, a.selected) : '未作答';
      body += `<div class="muted">你的答案：${escapeHtml(userText)}</div>`;
      if (correct === null) {
        body += `<div class="judge-tip neutral">未作答</div>`;
      } else {
        body += `<div class="judge-tip ${correct ? 'ok' : 'bad'}">${correct ? '✓ 正确' : '✗ 错误'}</div>`;
      }
    } else {
      if (a.text) body += `<div class="muted">我的作答：${escapeHtml(a.text)}</div>`;
      body += `<div class="label" style="margin-top:8px">自评掌握情况：</div>
        <div class="rating-row">
          ${RATING_ORDER.map(r => `<button type="button" class="rating-btn r-${r === 'master' ? 'master' : r === 'partial' ? 'partial' : 'weak'} ${a.rating === r ? 'active' : ''}" data-act="result-rating" data-qid="${escapeHtml(q.id)}" data-rating="${r}">${RATING_LABEL[r]}</button>`).join('')}
        </div>`;
    }
    body += answerBlockHtml(q, a);
    body += '</div>';
  });
  body += `</div>
  <div class="btn-row">
    <button type="button" class="btn primary" id="btn-back-exam">返回组卷</button>
    <button type="button" class="btn ghost" id="btn-back-home">去练习</button>
  </div>`;

  $view().innerHTML = body;

  document.querySelectorAll('[data-act="result-rating"]').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = r.detail.find(d => d.q.id === btn.dataset.qid);
      if (!item) return;
      item.a.rating = btn.dataset.rating;
      setReview(item.q, item.a.rating);
      syncLastHistoryRatings(r.detail);
      renderExamResult();
    });
  });

  document.getElementById('btn-back-exam').addEventListener('click', () => { state.examResult = null; state.view = 'exam'; render(); });
  document.getElementById('btn-back-home').addEventListener('click', () => { state.examResult = null; state.view = 'practice'; render(); });
}

function syncLastHistoryRatings(detail) {
  const h = rec.history();
  if (!h.length) return;
  const ratings = { master: 0, partial: 0, weak: 0 };
  detail.forEach(({ q, a }) => { if (q.type === 'essay' && a.rating) ratings[a.rating]++; });
  h[0].ratings = ratings;
  lsSet(STORAGE_KEYS.history, h);
}

/* ============================================================
 * 错题本 / 待复习 / 收藏
 * ============================================================ */
function recordListHtml(book, emptyText, actionLabel) {
  const ids = Object.keys(book);
  if (!ids.length) return `<div class="empty-tip">${emptyText}</div>`;
  let body = `<div class="btn-row"><button type="button" class="btn primary" id="btn-relearn">${actionLabel}（${ids.length} 题）</button></div>`;
  body += '<div style="margin-top:12px">';
  ids.forEach(id => {
    const recItem = book[id];
    const q = getQuestion(id);
    const stem = q ? q.stem : recItem.stem || id;
    const meta = q ? qMetaHtml(q) : `<div class="q-meta"><span class="tag">已不在题库：${escapeHtml(id)}</span></div>`;
    body += `<div class="list-item">${meta}<div class="stem-line">${escapeHtml(stem)}</div></div>`;
  });
  body += '</div>';
  return body;
}

function renderWrong() {
  const w = rec.wrong();
  $view().innerHTML = `<div class="card"><h2>错题本</h2><div class="muted">客观题答错后自动归入；答对后自动移出。</div>` +
    recordListHtml(w, '暂无错题，继续保持。', '再练错题') + '</div>';
  const btn = document.getElementById('btn-relearn');
  if (btn) btn.addEventListener('click', () => startPractice(Object.keys(w)));
}

function renderReview() {
  const rv = rec.review();
  const entries = Object.values(rv);
  $view().innerHTML = `<div class="card"><h2>待复习（简答/论述自评）</h2><div class="muted">简答/论述自评「部分掌握」「未掌握」后归入；自评「已掌握」自动移出。</div>`;
  if (!entries.length) {
    $view().innerHTML += '<div class="empty-tip">暂无待复习题目。</div>';
    return;
  }
  let body = `<div class="btn-row"><button type="button" class="btn primary" id="btn-relearn">再练待复习（${entries.length} 题）</button></div><div style="margin-top:12px">`;
  entries.forEach(item => {
    const q = getQuestion(item.id);
    const stem = q ? q.stem : item.stem || item.id;
    body += `<div class="list-item">
      <div class="q-meta"><span class="tag">自评：${RATING_LABEL[item.rating] || '—'}</span></div>
      <div class="stem-line">${escapeHtml(stem)}</div>
    </div>`;
  });
  body += '</div></div>';
  $view().innerHTML += body;
  document.getElementById('btn-relearn').addEventListener('click', () => startPractice(Object.keys(rv)));
}

function renderFavorites() {
  const fav = rec.favorites();
  $view().innerHTML = `<div class="card"><h2>收藏题</h2>`;
  const ids = Object.keys(fav);
  if (!ids.length) {
    $view().innerHTML += '<div class="empty-tip">暂无收藏题目，做题时可点击「☆ 收藏」。</div></div>';
    return;
  }
  ids.forEach(id => {
    const item = fav[id];
    const q = getQuestion(id);
    const stem = q ? q.stem : item.stem || id;
    $view().innerHTML += `<div class="list-item">
      <div class="stem-line">${escapeHtml(stem)}</div>
      <div class="btn-row"><button type="button" class="btn ghost small" data-unfav="${escapeHtml(id)}">取消收藏</button></div>
    </div>`;
  });
  $view().innerHTML += '</div>';
  document.querySelectorAll('[data-unfav]').forEach(btn => {
    btn.addEventListener('click', () => {
      const f = rec.favorites();
      delete f[btn.dataset.unfav];
      lsSet(STORAGE_KEYS.favorites, f);
      render();
    });
  });
}

/* ============================================================
 * 记录统计 / 导出导入
 * ============================================================ */
function renderRecords() {
  const stats = rec.stats();
  const wrong = rec.wrong();
  const fav = rec.favorites();
  const rv = rec.review();
  const history = rec.history();

  let attempts = 0, correct = 0;
  Object.values(stats).forEach(s => {
    attempts += s.attempts || 0;
    correct += s.correct || 0;
  });
  const objAttempts = Object.values(stats).filter(s => s.lastResult).length;
  const accuracy = attempts ? Math.round((correct / attempts) * 100) : 0;

  let body = `<div class="card">
    <h2>本机统计</h2>
    <div class="stat-grid">
      <div class="stat-box"><div class="num">${Object.keys(wrong).length}</div><div class="label">错题</div></div>
      <div class="stat-box"><div class="num">${Object.keys(rv).length}</div><div class="label">待复习</div></div>
      <div class="stat-box"><div class="num">${Object.keys(fav).length}</div><div class="label">收藏</div></div>
      <div class="stat-box"><div class="num">${accuracy}%</div><div class="label">客观题正确率（${correct}/${attempts}）</div></div>
    </div>
  </div>`;

  body += `<div class="card">
    <h2>记录备份</h2>
    <div class="io-row">
      <button type="button" class="btn primary" id="btn-export">导出本机记录为 JSON</button>
      <div class="io-mode">
        <label><input type="radio" name="import-mode" value="merge" checked> 合并导入（同题保留较新记录，历史追加）</label>
        <label><input type="radio" name="import-mode" value="overwrite"> 覆盖导入（清空现有记录后恢复）</label>
      </div>
      <input type="file" id="import-file" accept="application/json,.json">
      <div class="muted">记录仅保存在本机浏览器，不联网、不设账号；清除浏览器数据前请先导出备份。</div>
    </div>
  </div>`;

  body += `<div class="card"><h2>练习 / 考试历史</h2>`;
  if (!history.length) {
    body += '<div class="empty-tip">暂无历史记录。</div>';
  } else {
    history.forEach(h => {
      const ratingText = h.ratings ? RATING_ORDER.filter(k => h.ratings[k])
        .map(k => `${RATING_LABEL[k]} ${h.ratings[k]}`).join('，') : '';
      body += `<div class="history-item">
        <div class="muted">${fmtTime(h.ts)} · ${h.mode === 'exam' ? '模拟考试' : '练习'} · ${escapeHtml(h.scope || '')}</div>
        <div>题量 ${h.total} · 客观题 ${h.objCorrect}/${h.objTotal}${ratingText ? ' · ' + ratingText : ''}</div>
      </div>`;
    });
  }
  body += '</div>';

  $view().innerHTML = body;

  document.getElementById('btn-export').addEventListener('click', exportRecords);
  document.getElementById('import-file').addEventListener('change', importRecords);
}

function exportRecords() {
  const data = {
    app: 'qsite-records',
    version: 1,
    exported_at: nowIso(),
    wrong: rec.wrong(),
    favorites: rec.favorites(),
    review: rec.review(),
    history: rec.history(),
    stats: rec.stats()
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  a.href = url;
  a.download = `qsite-records-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function importRecords(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  const mode = document.querySelector('input[name="import-mode"]:checked').value;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!data || typeof data !== 'object') throw new Error('文件格式不正确');
      if (mode === 'overwrite') {
        lsSet(STORAGE_KEYS.wrong, data.wrong || {});
        lsSet(STORAGE_KEYS.favorites, data.favorites || {});
        lsSet(STORAGE_KEYS.review, data.review || {});
        lsSet(STORAGE_KEYS.history, data.history || []);
        lsSet(STORAGE_KEYS.stats, data.stats || {});
      } else {
        mergeBook(STORAGE_KEYS.wrong, data.wrong);
        mergeBook(STORAGE_KEYS.favorites, data.favorites);
        mergeBook(STORAGE_KEYS.review, data.review);
        mergeBook(STORAGE_KEYS.stats, data.stats);
        const h = rec.history().concat(data.history || []);
        h.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
        lsSet(STORAGE_KEYS.history, h.slice(0, 200));
      }
      alert('记录导入完成。');
      render();
    } catch (err) {
      alert('导入失败：' + err.message);
    }
    e.target.value = '';
  };
  reader.readAsText(file, 'utf-8');
}

function mergeBook(key, incoming) {
  if (!incoming || typeof incoming !== 'object') return;
  const cur = lsGet(key, {});
  Object.keys(incoming).forEach(id => {
    const old = cur[id];
    const nw = incoming[id];
    if (!old || String(nw.added_at || '') > String(old.added_at || '')) cur[id] = nw;
  });
  lsSet(key, cur);
}

/* ============================================================
 * 启动
 * ============================================================ */
async function boot() {
  const prefs = lsGet(STORAGE_KEYS.prefs, {});
  state.memorize = !!prefs.memorize;
  readUrlParams();

  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.view = btn.dataset.view;
      state.practice = null;
      render();
    });
  });

  try {
    await loadBank();
    state.loaded = true;
  } catch (e) {
    state.loadError = e.message || String(e);
  }
  render();
}

document.addEventListener('DOMContentLoaded', boot);
