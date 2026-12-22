// pd-script.js — problem detail page (core)
// ═══════════════════════════════════════════════════════════════════
// 職責：快速渲染題目。其他功能由 pd-mcq.js / pd-extras.js 補上。
//
// 暴露：window.PD
//   ├─ 常數 / 狀態：S, problemId, mainContainer, PAGE_LOAD_AT
//   ├─ 工具函式：esc, debounce, executeScriptsIn, loadScript,
//   │            loadCssOnce, getTopbarHeight, clampInt
//   ├─ 答案存儲：answersStore, saveAnswerDebounced, saveAnswerNow
//   ├─ 快取：getCachedProblem, setCachedProblem,
//   │        getCachedState, setCachedState, setProblemState
//   ├─ UI 輔助：setWorkbenchStatus, setWorkbenchStatusHtml,
//   │            statusBoxHtml, updateProblemDetailIcon
//   └─ 註冊槽：workbench, extras, mcq
// ═══════════════════════════════════════════════════════════════════

(function () {
  'use strict';

  // ─────────────────────────────────────────────────────────────
  // [1] 常數 & 全局狀態
  // ─────────────────────────────────────────────────────────────
  if (typeof isLoggedIn !== 'function' || !isLoggedIn()) {
    window.location.href = '/index.html';
    return;
  }

  const __pathMatch = location.pathname.match(/^\/problems\/([^/]+)$/);
  if (!__pathMatch) {
    const mc = document.getElementById('mainContent');
    if (mc) mc.innerHTML = '<div class="error-msg">Invalid problem URL.</div>';
    return;
  }

  const problemId     = decodeURIComponent(__pathMatch[1]);
  const PAGE_LOAD_AT  = Date.now();
  const mainContainer = document.getElementById('mainContent');

  const S = {
    problem: null,
    userStates: {},
    imageData: '',
    cooldown: false,
    pollTimer: null,
    currentMode: 'numeric',
    problemName: '',
    favorites: new Set(),
    timer: { seconds: 0, interval: null, running: false },
  };

  // 会话在 HttpOnly Cookie，JS 读不到 JWT；用登录时缓存/服务端回填的非敏感资料判角色。
  function getAuthRole() {
    try {
      var u = (typeof window.getCurrentUser === 'function') ? window.getCurrentUser() : null;
      return u ? String(u.role || 'student') : '';
    } catch (e) { return ''; }
  }
  function isAdminRole() {
    var r = getAuthRole();
    return r === 'admin' || r === 'root';
  }

  // ─────────────────────────────────────────────────────────────
  // [2] 工具函式
  // ─────────────────────────────────────────────────────────────
  const esc = s => String(s ?? '').replace(/[&<>]/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[m]));

  function debounce(fn, ms) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }

  /**
   * 題面淨化：保留排版與數學記號，去掉一切可執行的東西。
   * 有 DOMPurify 就用它；沒有就退回最小化的手工清理，宁可少顯示也不執行。
   */
  function sanitizeStatement(html) {
    var raw = String(html || '');
    if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
      return window.DOMPurify.sanitize(raw, {
        // `script` 必须留在禁用名单里。split() 会先把它们抽走交给管理员面板，
        // 但那是「主路径」；任何一条没走 split 的渲染路径都得靠这里兜底，
        // 而 DOMPurify 的默认白名单本来也不含 script —— 删掉这一项既没有
        // 让脚本变得可执行，也没有让它们显示出来，只是少了一层保护。
        //
        // `style` 只影响库里 4 道题，但它能 @import 外部 CSS：把「谁打开了
        // 这道题」连同 UA 一起送到任意地址，顺便改掉页面别的排版。
        FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'style'],
        // 正则一次盖住所有 on* 事件处理器，比逐一列举少漏
        FORBID_ATTR: [/^on/i, 'srcdoc', 'formaction'],
        ALLOW_DATA_ATTR: true,
      });
    }
    // 沒有 DOMPurify 時：先當純文本，再放行最常見的排版標籤
    var div = document.createElement('div');
    div.textContent = raw;
    return div.innerHTML;
  }

  function executeScriptsIn(el) {
    if (!el) return;
    el.querySelectorAll('script').forEach(old => {
      const s = document.createElement('script');
      for (const a of old.attributes) s.setAttribute(a.name, a.value);
      s.textContent = old.textContent;
      old.replaceWith(s);
    });
  }

  const getTopbarHeight = () => {
    const n = parseInt(getComputedStyle(document.documentElement).getPropertyValue('--topbar-height'), 10);
    return Number.isFinite(n) ? n : 60;
  };

  function clampInt(raw, min, max, fallback) {
    const n = parseInt(raw, 10);
    return (Number.isFinite(n) && n >= min && n <= max) ? n : fallback;
  }

  // 動態載入 script（同一 src 只載一次；失敗不緩存）
  const _scriptCache = new Map();
  function loadScript(src) {
    if (_scriptCache.has(src)) return _scriptCache.get(src);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = () => resolve();
      s.onerror = () => {
        _scriptCache.delete(src);   //  清掉失敗緩存
        reject(new Error(`Failed to load ${src}`));
      };
      document.head.appendChild(s);
    });
    _scriptCache.set(src, p);
    return p;
  }

  // 動態載入 CSS（同一 href 只載一次）
  const _cssCache = new Set();
  function loadCssOnce(href) {
    if (_cssCache.has(href)) return Promise.resolve();
    _cssCache.add(href);
    return new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.onload = () => resolve();
      link.onerror = () => { console.warn('[css] load fail:', href); resolve(); };
      document.head.appendChild(link);
    });
  }

  // ── Tutor：只保留一個 fixed 的輕量入口；點擊時才下載 tutor.css / tutor.js 並探測權限 ──
  let _tutorLoading = false;
  window.__mojTutorReady = function () {
    _tutorLoading = false;
    const f = document.getElementById('mojTutorFab');
    if (f) {
      f.classList.remove('is-loading');
      f.removeAttribute('aria-busy');
      f.disabled = false;
      delete f.dataset.loading;
    }
  };
  window.__mojTutorLoadFailed = function () {
    window.__mojTutorReady();
    window.__mojTutorAutoOpen = false;
    if (window.DSHUI && typeof window.DSHUI.toast === 'function') {
      try { window.DSHUI.toast('Could not load the tutor. Please try again.', 'err'); } catch (e) {}
    }
  };
  window.__mojTutorUnavailable = function () {
    _tutorLoading = false;
    window.__mojTutorAutoOpen = false;
    const f = document.getElementById('mojTutorFab');
    if (f) f.remove();
    if (window.DSHUI && typeof window.DSHUI.toast === 'function') {
      try { window.DSHUI.toast('Tutor is not available for this problem.', 'warn'); } catch (e) {}
    }
  };
  document.addEventListener('click', function (e) {
    const fab = e.target && e.target.closest ? e.target.closest('#mojTutorFab') : null;
    if (!fab || _tutorLoading || fab.dataset.loading === '1' || window.__mojTutorMounted) return;
    _tutorLoading = true;
    fab.dataset.loading = '1';
    fab.classList.add('is-loading');
    fab.setAttribute('aria-busy', 'true');
    window.__mojTutorAutoOpen = true;
    if (typeof window.__mojTutorProbe === 'function') {
      // 模組已載入、之前只是探查失敗：直接重試探測，不重下載。
      window.__mojTutorProbe();
      return;
    }
    // 先讓面板樣式到位再執行 tutor.js：避免探查回來很快時，面板先無樣式彈出再跳成有樣式。
    loadCssOnce('/assets/css/tutor.css' + assetV()).then(function () {
      return loadScript('/assets/js/tutor.js' + assetV());
    }).catch(function (err) {
      console.warn('[tutor] lazy load failed:', err && err.message);
      window.__mojTutorLoadFailed();
    });
  });

  // ─────────────────────────────────────────────────────────────
  // [3] 本地儲存：Answers
  // ─────────────────────────────────────────────────────────────
  const ANSWERS_KEY = 'pd_user_answers';
  const answersStore = {
    _read()   { try { return JSON.parse(localStorage.getItem(ANSWERS_KEY) || '{}'); } catch { return {}; } },
    _write(o) { try { localStorage.setItem(ANSWERS_KEY, JSON.stringify(o)); } catch {} },
    get(pid)  { return this._read()[pid] || ''; },
    set(pid, val) {
      if (!pid) return;
      const t = String(val == null ? '' : val).trim();
      const o = this._read();
      // 空值 = 用户主动清空，也要记住（否则刷新后旧答案又冒出来）
      if (!t) delete o[pid];
      else o[pid] = t;
      this._write(o);
    },
  };
  const saveAnswerDebounced = debounce((pid, val) => answersStore.set(pid, val), 500);
  const saveAnswerNow       = (pid, val) => answersStore.set(pid, val);

  // ─────────────────────────────────────────────────────────────
  // [3.5] Statement 快取（顯示用，先讓用戶看到內容）
  // ─────────────────────────────────────────────────────────────
  const STMT_CACHE_KEY = 'pd_stmt_cache_v1';
  const STMT_CACHE_MAX = 200;         // 最多快取 200 題
  const STMT_CACHE_TTL = 7 * 864e5;   // 7 天

  function _readStmtCache() {
    try {
      const raw = localStorage.getItem(STMT_CACHE_KEY);
      if (!raw) return {};
      const obj = JSON.parse(raw);
      return (obj && typeof obj === 'object') ? obj : {};
    } catch { return {}; }
  }

  function _writeStmtCache(cache) {
    try {
      localStorage.setItem(STMT_CACHE_KEY, JSON.stringify(cache));
    } catch (e) {
      // 可能超額 → 清掉一半舊的再試一次
      try {
        const entries = Object.entries(cache)
          .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
          .slice(0, Math.floor(STMT_CACHE_MAX / 2));
        localStorage.setItem(STMT_CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
      } catch {}
    }
  }

  function getCachedProblem(pid) {
    const cache = _readStmtCache();
    const entry = cache[pid];
    if (!entry) return null;
    // 過期不刪（stale-while-revalidate），但標記
    const stale = (Date.now() - (entry.updatedAt || 0)) > STMT_CACHE_TTL;
    return { ...entry, stale };
  }

  function setCachedProblem(pid, problem) {
    const cache = _readStmtCache();

    cache[pid] = {
      statement: problem.statement || '',
      name: problem.name || '',
      tags: Array.isArray(problem.tags) ? problem.tags : [],
      difficulty: Number(problem.difficulty) || 0,
      FS: problem.FS === true,        //  新增
      postby: problem.postby || problem.pb || '',
      pb: problem.pb || problem.postby || '',
      updatedAt: Date.now(),
    };

    // LRU 修剪
    const ids = Object.keys(cache);
    if (ids.length > STMT_CACHE_MAX) {
      const sorted = ids.sort((a, b) =>
        (cache[a].updatedAt || 0) - (cache[b].updatedAt || 0)
      );
      const toDrop = sorted.slice(0, ids.length - STMT_CACHE_MAX);
      for (const id of toDrop) delete cache[id];
    }

    _writeStmtCache(cache);
  }

  // ─────────────────────────────────────────────────────────────
  // [3.6] 用戶答題狀態快取（同步讀取，避免狀態閃爍）
  // ─────────────────────────────────────────────────────────────
  const USER_STATES_KEY = 'pd_user_states_v1';

  function readUserStatesCache() {
    try {
      const raw = localStorage.getItem(USER_STATES_KEY);
      if (!raw) return {};
      const obj = JSON.parse(raw);
      return (obj && typeof obj === 'object') ? obj : {};
    } catch { return {}; }
  }

  function getCachedState(pid) {
    return readUserStatesCache()[pid] || 'not_started';
  }

  function setCachedState(pid, state) {
    if (!pid || !state) return;
    const cache = readUserStatesCache();
    if (cache[pid] === state) return;
    cache[pid] = state;
    try { localStorage.setItem(USER_STATES_KEY, JSON.stringify(cache)); } catch {}
  }

  //  同時更新 S.userStates 和 localStorage
  function setProblemState(pid, state) {
    if (!pid || !state) return;
    S.userStates[pid] = state;
    setCachedState(pid, state);
    if (pid === problemId) {
      try { syncAccessUi(); } catch (e) {}
    }
  }

  // ─────────────────────────────────────────────────────────────
  // [4] UI 輔助函式（被 mcq / extras 共用）
  // ─────────────────────────────────────────────────────────────
  function setWorkbenchStatus(text, cls = '') {
    const el = document.getElementById('wbStatus');
    if (!el) return;
    el.textContent = text;
    el.className = 'wb-status' + (cls ? ' ' + cls : '');
  }
  function setWorkbenchStatusHtml(html, cls = '') {
    const el = document.getElementById('wbStatus');
    if (!el) return;
    el.innerHTML = html;
    el.className = 'wb-status' + (cls ? ' ' + cls : '');
  }
  function statusBoxHtml(subid, text, cls) {
    if (!subid) return esc(text);
    return `<a href="/submissions/${encodeURIComponent(subid)}/detail" class="feedback-box ${cls}">${esc(text)}</a>`;
  }
  function updateProblemDetailIcon() {
    const state = S.userStates[problemId] || 'not_started';
    const el = document.getElementById('detailStatusIcon');
    if (el) {
      el.innerHTML = state === 'passed' ? '<i class="fa fa-check-circle fa-green"></i>'
                   : state === 'failed' ? '<i class="fa fa-times-circle fa-red"></i>'
                   : '';
    }
  }

  let _statementReady = Promise.resolve();
  let _resolveStatementReady = null;
  let _statementSeq = 0;
  let _hintsSettled = false;
  let _hintsResolve = null;
  const _hintsReadyPromise = new Promise((resolve) => { _hintsResolve = resolve; });

  //  全局註冊表
  window.PD = {
    S, problemId, mainContainer, PAGE_LOAD_AT,
    esc, debounce, executeScriptsIn, loadScript, loadCssOnce,
    getTopbarHeight, clampInt,
    answersStore, saveAnswerDebounced, saveAnswerNow,
    setWorkbenchStatus, setWorkbenchStatusHtml, statusBoxHtml,
    updateProblemDetailIcon,
    //  快取相關
    getCachedState,
    setCachedState,
    setProblemState,
    isAdminRole,
    getAuthRole,
    syncAccessUi,
    enhanceProblemLayout,
    setAnswerExpanded,
    toggleAnswerExpanded,
    whenStatementReady: () => _statementReady,
    whenHintsSettled: () => _hintsReadyPromise,
    notifyHintsSettled: function () {
      if (_hintsSettled) return;
      _hintsSettled = true;
      if (_hintsResolve) { _hintsResolve(); _hintsResolve = null; }
    },
    //  數學渲染（新增）
    waitForKaTeX,
    renderMath,
    renderRichText,
    // 註冊槽
    workbench: null,
    extras: null,
    mcq: null,
  };

  // ─────────────────────────────────────────────────────────────
  // [5] 頁面資料載入
  // ─────────────────────────────────────────────────────────────
  async function loadPageData() {
    const apiData = await apiCall(`/api/problem?action=page&id=${encodeURIComponent(problemId)}`)
      .catch(() => null);
    if (!apiData?.success || !apiData.problem) return null;
    return {
      problem: apiData.problem,
      state: apiData.state || 'not_started',
      favorited: !!apiData.favorited,
    };
  }

  // ── 八维雷达图（同心八边形 + 各维度连线）──
  const DIM_KEYS = ['I','P','K','S','C','E','N','T'];
  const DIM_NAMES = { I:'Insight', P:'Proof', K:'Know', S:'Struct', C:'Compute', E:'Rigour', N:'Novelty', T:'AntiGuess' };

  function drawDimensionRadar(canvas, dims) {
    if (!canvas || !dims) return;
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    const cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 46;
    ctx.clearRect(0, 0, W, H);

    const ang = (i) => (-Math.PI / 2) + (i * 2 * Math.PI / 8);

    // 同心八边形（1/3/5/7/9）
    [1, 3, 5, 7, 9].forEach(function (lv) {
      const r = R * (lv / 9);
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const a = ang(i);
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = lv === 9 ? 'rgba(255,212,94,.55)' : 'rgba(255,255,255,.12)';
      ctx.lineWidth = lv === 9 ? 1.6 : 1;
      ctx.stroke();
    });

    // 轴线 + 标签
    ctx.font = '11px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < 8; i++) {
      const a = ang(i);
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R);
      ctx.strokeStyle = 'rgba(255,255,255,.10)';
      ctx.lineWidth = 1;
      ctx.stroke();
      const lx = cx + Math.cos(a) * (R + 24), ly = cy + Math.sin(a) * (R + 24);
      ctx.fillStyle = '#8a97a8';
      ctx.fillText(DIM_NAMES[DIM_KEYS[i]] || DIM_KEYS[i], lx, ly);
    }

    // 数据多边形
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const v = Math.max(1, Math.min(9, Number(dims[DIM_KEYS[i]]) || 1));
      const r = R * (v / 9);
      const a = ang(i);
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(255,212,94,.18)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,212,94,.95)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 顶点与数值
    for (let i = 0; i < 8; i++) {
      const v = Math.max(1, Math.min(9, Number(dims[DIM_KEYS[i]]) || 1));
      const r = R * (v / 9);
      const a = ang(i);
      const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd43b';
      ctx.fill();
      ctx.fillStyle = '#e8eef7';
      ctx.font = 'bold 10px Consolas, monospace';
      const tx = cx + Math.cos(a) * (R * (v / 9) + 14);
      const ty = cy + Math.sin(a) * (R * (v / 9) + 14);
      ctx.fillText(String(v), tx, ty);
    }
  }

  window.drawDimensionRadar = drawDimensionRadar;

  // ─────────────────────────────────────────────────────────────
  // [6] 骨架 HTML
  // ─────────────────────────────────────────────────────────────
  function buildPageHTML(problem, opts = {}) {
    const diff = problem.difficulty ?? 0;
    const state = opts.state || 'not_started';
    const isFav = !!opts.favorited;

    // 先用本地 token / 已缓存的解答状态把入口画出来；API 返回后 syncAccessUi() 会复核。
    const isAdminNow = isAdminRole();
    const canSeeSolutions = state === 'passed' || isAdminNow;
    const editHtml = isAdminNow
      ? '<a href="/admin/problems/' + encodeURIComponent(problemId) + '" class="back-btn" style="margin-left:0.5rem;">edit</a>'
      : '';
    const validateHtml = isAdminNow
      ? '<div class="pdv-bar" id="pdvBar">'
        + '<button type="button" id="pdValidateBtn" class="pdv-btn"><i class="fas fa-stethoscope"></i> Validate</button>'
        + '<div class="pdv-out" id="pdvOut" hidden></div>'
        + '</div>'
      : '';

    // 命中快取時，用戶狀態未知 → 先按 not_started / 未收藏渲染
    const starClass = isFav ? 'fas fa-star' : 'far fa-star';
    const starColor = isFav ? '#f1c40f' : '#aaa';

    return `
      <div class="problem-detail" id="problemDetailShell">
        <div class="detail-header">
          <button class="back-btn" id="backToListBtn">← Back</button>
          <span class="problem-name-detail">
            <span id="detailProblemName">${esc(problemId)} - ${esc(S.problemName)}</span>
            <span id="detailStatusIcon"></span>
            <span id="detailSpinner" class="spinner" style="display:none"></span>
            <span id="detailStatusText" style="margin-left:.5rem;font-size:.9rem"></span>
            <span id="detailFavorite" style="margin-left:8px;cursor:pointer">
              <i class="${starClass}" style="font-size:1.2rem;color:${starColor}"></i>
            </span>
          </span>
          <span id="detailEditBtn">${editHtml}</span>
          <span style="margin-left:auto;font-size:.8rem">
            ${problem.dimensions
              ? '<button type="button" class="diff-btn" id="detailDifficulty" data-dims="' + JSON.stringify(problem.dimensions).replace(/"/g, '&quot;') + '">Lv.' + (diff === 0 ? '∞' : diff.toFixed(2)) + '</button>'
              : '<span class="diff-plain" id="detailDifficulty">Lv.' + (diff === 0 ? '∞' : diff.toFixed(2)) + '</span>'}
            <div class="diff-radar" id="diffRadar" hidden><canvas id="diffRadarCv" width="360" height="360"></canvas></div>
          </span>
          <span style="font-size:0.8rem" id="detailTags">${(problem.tags || []).join(', ')}</span>
          <span style="display:flex;gap:0.5rem;align-items:center;">
            <span id="navButtons" style="display:flex;gap:0.5rem;"></span>
            <button id="similarBtn" class="back-btn" style="color:var(--accent);">
              <i class="fas fa-layer-group"></i> Similar
            </button>
            <button id="reportBtn" class="back-btn" style="color:var(--danger);">Report</button>
          </span>
        </div>
        ${validateHtml}

        <div class="answer-workbench" id="answerWorkbench">
          ${(() => {
            const fsForced = problem.FS === true;
            return `
              <div class="wb-tabs" role="tablist">
                <button type="button" class="wb-tab" data-mode="text" role="tab" title="Text"
                  ${fsForced ? 'disabled aria-disabled="true" style="opacity:.35;cursor:not-allowed;"' : ''}>
                  <i class="fas fa-keyboard"></i><br>Text
                </button>
                <button type="button" class="wb-tab" data-mode="photo" role="tab" title="Photo">
                  <i class="fas fa-camera"></i><br>Image
                </button>
                <button type="button" class="wb-tab" data-mode="steps" role="tab" title="Steps (AI grading)">
                  <i class="fas fa-wand-magic-sparkles"></i><br>AI
                </button>
                ${canSeeSolutions ? `<button type="button" class="wb-tab" data-mode="solution" role="tab" title="Solutions">
                  <i class="fas fa-book-open"></i><br>Solution
                </button>` : ''}
              </div>
              ${fsForced ? '<div class="wb-hint" style="display:block;"><i class="fas fa-circle-info"></i> This problem contains proof, You should use the third mode to submit</div>' : ''}
            `;
          })()}

          <div class="wb-hint" id="wbHint" style="display:none"></div>

          <div class="wb-panes">
            <div class="wb-pane" data-pane="text">
              <div class="wb-answer-field" id="wbAnswerField">
                <input type="text" id="answerInput" class="wb-input"
                      autocomplete="off" spellcheck="false">
                <span class="wb-fake-caret" id="wbFakeCaret" aria-hidden="true" hidden></span>
              </div>
              <div class="wb-expr-preview" id="wbExprPreview" hidden>
                <i class="fas fa-calculator"></i>
                <span class="expr-label">preview:</span>
                <span class="expr-value" id="wbExprResult"></span>
              </div>
              <div class="wb-numberpad" id="wbNumberpad" role="group" aria-label="Math input keypad"></div>
            </div>
            <div class="wb-pane" data-pane="photo">

              <div class="wb-dropzone" id="wbDropzone">
                <input type="file" id="imageFileInput" accept="image/*" hidden>
                <i class="fas fa-cloud-upload-alt"></i>
              </div>
              <div class="wb-photo-preview" id="wbPhotoPreview" hidden>
                <img id="imagePreview" alt="preview">
                <div class="wb-photo-actions">
                  <button type="button" id="wbRetake"><i class="fas fa-rotate"></i> Replace</button>
                  <button type="button" id="wbRemoveImage"><i class="fas fa-trash"></i> Remove</button>
                </div>
              </div>
            </div>

            <div class="wb-pane" data-pane="steps">

              <textarea id="stepsInput" class="wb-textarea" rows="10"
                maxlength="10000"></textarea>
              <div class="wb-counter"><span id="stepsCount">0</span> / 10000</div>
            </div>

            <div class="wb-pane" data-pane="solution">
              <div id="solutionPane" class="solution-pane">
                <div class="solution-loading"><span class="spinner"></span> Loading solutions…</div>
              </div>
            </div>
          </div>

          <div class="wb-footer">
            <span class="wb-status" id="wbStatus"></span>
            <div class="wb-footer-actions">
              <button type="button" class="wb-btn-secondary" id="scratchpadBtn" title="Open a full-screen scratchpad"><i class="fas fa-tablet-screen-button"></i> Scratchpad</button>
              <button type="button" class="wb-btn-secondary" id="submissionsBtn">Submissions</button>
              <button type="button" class="wb-btn-secondary" id="timerToggleBtn">Timer</button>
              <button type="button" class="wb-btn-secondary" id="drawToggleBtn" title="Draw on page (full-screen overlay)">
                <i class="fas fa-pen-fancy"></i> Draw
              </button>
              <button type="button" class="wb-submit" id="checkAnswerBtn" disabled>
                <i class="fas fa-paper-plane"></i>
                <span id="wbSubmitLabel">Submit</span>
              </button>
            </div>
          </div>
        </div>

        <div class="split-container" id="splitContainer">
          <div class="statement-content" id="statementContent"></div>
          <div class="split-divider" id="splitDivider" style="display:none"></div>
          <div class="drawpad-wrapper" id="drawpadWrapper" style="display:none"></div>
        </div>

        <div id="hintsSection" class="pd-hints" style="display:none;"></div>

        <div id="nekoContainer" style="display:none;margin:1rem 0;text-align:center;">
          <div id="nekoStatus" style="font-size:.9rem;color:var(--text-secondary);padding:.5rem;">Loading...</div>
          <img id="nekoImage" src="" alt="Neko" style="max-width:100%;max-height:300px;border-radius:8px;box-shadow:0 0 20px rgba(0,0,0,.2);display:none;">
        </div>

        <div id="discussionToggleArea" style="margin-top:2rem;border-top:1px solid var(--border-color);padding-top:1rem;display:none">
          <button id="expandDiscussionsBtn">Expand Discussions</button>
          <div id="discussionSection" style="display:none">
            <h3>Discussion</h3>
            <div id="discussionList"></div>
            <div class="new-post">
              <textarea id="discussionContent" rows="3" placeholder="Write a comment... (LaTeX supported)"></textarea>
              <button id="postDiscussionBtn">Post</button>
            </div>
          </div>
        </div>

        <div id="reportModal" class="report-modal-overlay" style="display:none">
          <div class="report-modal">
            <h3>Report Problem</h3>
            <p class="report-modal-hint">Please describe the issue you found. Your username will be recorded.</p>
            <textarea id="reportReason" rows="4" maxlength="1000"
              placeholder="e.g. Typo in statement, wrong answer key, broken image, unclear wording..."></textarea>
            <div class="report-modal-actions">
              <button class="btn-secondary" id="reportCancelBtn">Cancel</button>
              <button class="btn-primary" id="reportSubmitBtn">Submit Report</button>
            </div>
          </div>
        </div>

        <div id="similarModal" class="report-modal-overlay" style="display:none">
          <div class="report-modal" style="max-width:680px;">
            <h3><i class="fas fa-layer-group" style="color:var(--accent);"></i> Similar Problems</h3>
            <p class="report-modal-hint" id="similarHint">Matched by shared skills, then by how close the difficulty is.</p>
            <div id="similarList" style="max-height:60vh;overflow-y:auto;padding-right:4px;"></div>
            <div class="report-modal-actions">
              <button class="btn-secondary" id="similarCloseBtn">Close</button>
            </div>
          </div>
        </div>

        <button type="button" class="moj-tutor-fab" id="mojTutorFab" aria-label="Open the tutor for this problem" aria-expanded="false"><i class="fas fa-graduation-cap"></i><span>Tutor</span></button>
      </div>`;
  }


  // 管理员专属按钮与题解 tab 的最终裁决。首屏先信任 localStorage token / 已缓存的解答状态，
  // 页面 API、extras 初始化完成后统一再跑一次，把不该出现的入口移除。
  function syncAccessUi() {
    const admin = isAdminRole();

    // Validate 只属于管理员
    if (!admin) {
      document.querySelectorAll('.pdv-bar, #pdValidateBtn').forEach((el) => el.remove());
    }

    // Edit 链接只属于管理员
    const editHolder = document.getElementById('detailEditBtn');
    if (editHolder) {
      if (!admin) editHolder.innerHTML = '';
      else if (!editHolder.querySelector('a, button')) {
        editHolder.innerHTML = '<a href="/admin/problems/' + encodeURIComponent(problemId) + '" class="back-btn" style="margin-left:0.5rem;">edit</a>';
      }
    }

    // Solution：本地缓存的 passed 先信任；API 回来后若权威 state 不是 passed 且非管理员 → 移除
    const allowSolution = admin || S.userStates[problemId] === 'passed';
    const tabs = document.querySelector('.wb-tabs');
    if (tabs) {
      let tab = tabs.querySelector('.wb-tab[data-mode="solution"]');
      if (allowSolution && !tab) {
        tab = document.createElement('button');
        tab.type = 'button';
        tab.className = 'wb-tab';
        tab.dataset.mode = 'solution';
        tab.setAttribute('role', 'tab');
        tab.title = 'Solutions';
        tab.innerHTML = '<i class="fas fa-book-open"></i><br>Solution';
        tabs.appendChild(tab);
      } else if (!allowSolution && tab) {
        const wasActive = tab.classList.contains('active');
        tab.remove();
        const wb = window.PD && window.PD.workbench;
        if (wb && typeof wb.setMode === 'function' && (wasActive || wb.mode === 'solution')) {
          try { wb.setMode('none'); } catch (e) {}
        }
      }
    }

    // 讨论区只给 AC 过的人 / 管理员
    if (!allowSolution) {
      const area = document.getElementById('discussionToggleArea');
      if (area) area.style.display = 'none';
    }
  }


  // ─────────────────────────────────────────────────────────────
  // [7] 動態載入器
  // ─────────────────────────────────────────────────────────────
  // 样式表在 /assets/css/ 下。之前写成 /css/ 一直 404，浮窗因此没有
  // position:fixed，直接掉到文档最底下。
  const MCQ_CSS_URL   = '/assets/css/pd-pdf.css';
  function assetV(){ return window.__BUILD_V ? '?v=' + window.__BUILD_V : ''; }
  const MCQ_JS_URL    = '/assets/js/pd-mcq.js' + assetV();
  const EXTRAS_JS_URL = '/assets/js/pd-extras.js' + assetV();

  let _mcqPromise = null;
  let _extrasPromise = null;

  function loadMcq() {
    if (window.PD.mcq) return Promise.resolve(window.PD.mcq);
    if (_mcqPromise) return _mcqPromise;
    _mcqPromise = Promise.all([
      loadCssOnce(MCQ_CSS_URL),
      loadScript(MCQ_JS_URL),
    ]).then(() => {
      window.PD.mcq = window.__PD_MCQ__ || null;
      return window.PD.mcq;
    }).catch((e) => {
      console.error('[loadMcq]', e);
      _mcqPromise = null;
      return null;
    });
    return _mcqPromise;
  }

  /**
   * 题面渲染完之后，如果里面出现了 PDF / 答题卡容器，就把 MCQ 这套装上去。
   * 启动阶段检查过一次，但那时 statement 还没渲染。
   */
  let _mcqMounting = false;
  async function mountPdfQuizIfPresent() {
    if (_mcqMounting) return;
    const hasSplit = !!document.getElementById('pdf-quiz-split');
    const hasQuizMount = !!document.getElementById('mc-quiz-mount');
    if (!hasSplit) return;

    _mcqMounting = true;
    try {
      if (!window.PD.mcq) await loadMcq();
      if (window.PD.mcq && typeof window.PD.mcq.init === 'function') {
        await window.PD.mcq.init();
      }
    } finally {
      _mcqMounting = false;
    }
  }

  function loadExtras() {
    if (window.PD.extras) return Promise.resolve(window.PD.extras);
    if (_extrasPromise) return _extrasPromise;
    _extrasPromise = loadScript(EXTRAS_JS_URL).then(() => {
      window.PD.extras = window.__PD_EXTRAS__ || null;
      return window.PD.extras;
    }).catch((e) => {
      console.error('[loadExtras]', e);
      _extrasPromise = null;
      return null;
    });
    return _extrasPromise;
  }

// ─────────────────────────────────────────────────────────────
// [7.5] KaTeX 就緒等待 + statement 渲染
// ─────────────────────────────────────────────────────────────

/**
 * 等 KaTeX 就緒（含 renderMathInElement 與 katex 兩個全域變數）
 * - readyState !== 'complete' → 等 load 事件（同步腳本保證已執行）
 * - readyState === 'complete' 但 KaTeX 尚未掛上 → 短輪詢兜底
 * @returns {Promise<boolean>} 是否就緒
 */
function waitForKaTeX({ timeoutMs = 10_000 } = {}) {
  const ready = () =>
    typeof window.renderMathInElement === 'function'
    && typeof window.katex !== 'undefined';

  if (ready()) return Promise.resolve(true);

  // KaTeX 是 defer 腳本，DOMContentLoaded 時已執行完；不必等外鏈圖片 / 字體的 load 事件。
  return new Promise((resolve) => {
    const start = Date.now();
    let done = false;
    let iv = null;
    const finish = (ok) => {
      if (done) return;
      done = true;
      if (iv) clearInterval(iv);
      document.removeEventListener('DOMContentLoaded', onDcl);
      if (!ok) console.warn('[math] KaTeX not ready after', timeoutMs, 'ms');
      resolve(ok);
    };
    const check = () => { if (ready()) finish(true); };
    const onDcl = () => check();
    document.addEventListener('DOMContentLoaded', onDcl);
    iv = setInterval(() => {
      if (ready()) finish(true);
      else if (Date.now() - start > timeoutMs) finish(false);
    }, 50);
    check();
  });
}

/**
 * 宽公式自适应。
 *
 * .katex-display 带 overflow-x:auto，遇到 \dfrac 这类高宽公式会在公式内部
 * 挤出一条横向滚动条 —— 看起来像「题目里嵌了个小窗口」，很难读。
 *
 * 这里按容器可用宽度等比缩小字号。KaTeX 内部尺寸全部用 em，
 * 所以缩字号就是整体缩图，而且布局高度会跟着正确变化（不像 transform
 * 那样需要补偿高度）。
 *
 * 只缩到 45% 为止：再小就看不清了，此时保留原本的横向滚动作为兜底。
 * （实测能塞进容器通常只需 0.5–0.8，原先 0.6 的下限会留下残余滚动条。）
 */
function fitWideFormulas(container) {
  if (!container || !container.isConnected) return;
  if (!container.clientWidth) return;

  const MIN_RATIO = 0.45;   // 再小就看不清了，让横向滚动兜底

  container.querySelectorAll('.katex-display').forEach(el => {
    el.style.fontSize = '';                    // 复位，量到自然宽度
    const baseSize = parseFloat(getComputedStyle(el).fontSize) || 16;

    // 纯迭代收敛。
    //
    // 三个坑：
    //  · 可用宽度要用 el.clientWidth，不能用 container.clientWidth ——
    //    容器的 padding 会算进 clientWidth，导致永远差那几像素。
    //  · scrollWidth = 内容宽 × 缩放比 + 固定偏移（取整、内边距），
    //    所以按比例一次估算收敛不了，得反复用实测值重算。
    //  · 5 轮足够；触到下限就固定成最小字号退出，留给滚动条兜底。
    for (let pass = 0; pass < 5; pass++) {
      const avail = el.clientWidth;
      const natural = el.scrollWidth;
      if (!avail || !natural) break;
      if (natural <= avail + 1) break;            // 已经放得下

      const cur = parseFloat(getComputedStyle(el).fontSize) || baseSize;
      const next = cur * (avail / natural);

      if (next >= cur * 0.999) break;             // 没有实质变化，别再试
      if (next < baseSize * MIN_RATIO) {          // 触底：缩到最小后放弃
        el.style.fontSize = (baseSize * MIN_RATIO).toFixed(2) + 'px';
        break;
      }

      el.style.fontSize = next.toFixed(2) + 'px';
    }
  });
}

/**
 * 监听 statement 宽度变化（拖动 split divider、窗口缩放、旋转屏幕）。
 * 宽度一变就重新算一次，否则缩放过一次之后就僵住了。
 */
let _fitObserver = null;
function observeStatementWidth(stmt) {
  if (_fitObserver) { try { _fitObserver.disconnect(); } catch {} _fitObserver = null; }
  if (typeof ResizeObserver !== 'function') return;

  let raf = 0;
  _fitObserver = new ResizeObserver(() => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => fitWideFormulas(stmt));
  });
  _fitObserver.observe(stmt);
}

/**
 * 连锁题的前置提示。
 *
 * HKMO 决赛个人赛是「一大题四小问」：I1.1 → I1.2 → I1.3 → I1.4，
 * 后一问的题干里直接引用前一问的答案（I3.2 会写「若 B 是…」而 B 来自 I3.1）。
 * 学生从搜索结果或分享链接直接跳到第 3 问时，看到的是一道缺了条件的题。
 *
 * 所以在题面上方挡一条：如果这不是本组第一问，而且上一问没做对，
 * 就提示先完成它，并给一个直接过去的按钮。
 *
 * id 规则：MO + 两位年份 + FI + 两位序号，序号 4n+1 是本组第一问。
 */
/**
 * 连锁题（MO{年}FI{序}）：1-2-3-4 一段、5-6-7-8 一段，段首 4n+1 不设前置。
 *
 * 是否「上一问已通过」一律以服务端 userstats 为准（GET /api/chain-prev）。
 * localStorage 里的记录只用来先把答案画出来，不能作为解锁依据。
 */
function chainPrevCacheKey(id) { return 'pd_prev_ans:' + id; }

function readChainCache(id) {
  try { return localStorage.getItem(chainPrevCacheKey(id)) || ''; } catch (e) { return ''; }
}

function writeChainCache(id, ans) {
  try {
    if (ans === null || ans === undefined || String(ans) === '') localStorage.removeItem(chainPrevCacheKey(id));
    else localStorage.setItem(chainPrevCacheKey(id), String(ans));
  } catch (e) { /* 隐私模式下写不了，忽略 */ }
}

function removeChainAnswer() {
  var old = document.getElementById('chainAnswer');
  if (old) old.remove();
}

function injectChainAnswer(ans, dim) {
  var host = document.getElementById('statementContent');
  if (!host) return;
  removeChainAnswer();
  var el = document.createElement('div');
  el.id = 'chainAnswer';
  el.className = 'chain-answer' + (dim ? ' is-hint' : '');
  el.textContent = 'The previous answer: ' + ans + ', you may use it as a reference in this question';
  host.prepend(el);
}

function renderChainLock(prevId) {
  var host = document.getElementById('statementContent');
  if (!host) return;
  var old = document.getElementById('chainPrereq');
  if (old) old.remove();
  var el = document.createElement('div');
  el.id = 'chainPrereq';
  el.className = 'chain-prereq';
  el.innerHTML =
    '<i class="fas fa-link chain-prereq-icon"></i>' +
    '<div class="chain-prereq-body">' +
      '<strong>Please complete the previous problem!</strong>' +
      '<span>This question continues from ' + esc(prevId) + ' — solve that part first.</span>' +
    '</div>' +
    '<a class="chain-prereq-btn" href="/problems/' + encodeURIComponent(prevId) + '">Go to ' + esc(prevId) + '</a>';
  host.prepend(el);
}

function setChainLocked(locked, prevId) {
  S.chainLocked = !!locked;
  window.__chainLocked = !!locked;          // pd-extras 的提交按钮读这个
  window.__chainPrevId = locked ? (prevId || null) : null;
  var btn = document.getElementById('checkAnswerBtn');
  if (btn) {
    btn.disabled = !!locked;
    btn.classList.toggle('is-chain-locked', !!locked);
    btn.title = locked ? 'Finish ' + (prevId || 'the previous part') + ' first' : '';
  }
  ['answerInput', 'stepsInput'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.disabled = !!locked;
  });
}

async function applyChainGate() {
  var id = String(problemId || '');
  var host = document.getElementById('statementContent');
  if (!host) return;
  removeChainAnswer();

  var m = /^MO(\d{2})FI(\d{2})$/.exec(id);
  if (!m) { setChainLocked(false); return; }
  var n = Number(m[2]);
  if (n % 4 === 1) { setChainLocked(false); return; }   // 段首，无前置

  var prevId = 'MO' + m[1] + 'FI' + String(n - 1).padStart(2, '0');

  // 缓存先显示（淡色），随后被服务端结论覆盖
  var cached = readChainCache(id);
  if (cached) injectChainAnswer(cached, true);

  var tk = (window.getToken && window.getToken()) || localStorage.getItem('auth_token') || '';
  if (!tk) return;

  var d = null;
  try {
    var r = await fetch('/api/chain-prev?id=' + encodeURIComponent(id), {
      headers: { Authorization: 'Bearer ' + tk }, credentials: 'include',
    });
    if (r.ok) d = await r.json();
  } catch (e) {
    return;   // 接口不可用时放行；服务端 /api/submit 仍会拦
  }

  if (!d || d.success !== true || !d.hasPrev) { setChainLocked(false); return; }

  if (!d.solved) {
    writeChainCache(id, null);
    removeChainAnswer();
    renderChainLock(d.prevId);
    setChainLocked(true, d.prevId);
    return;
  }

  setChainLocked(false);
  var banner = document.getElementById('chainPrereq');
  if (banner) banner.remove();
  if (d.answer === null || d.answer === undefined || String(d.answer) === '') {
    writeChainCache(id, null);
  } else {
    writeChainCache(id, d.answer);
    injectChainAnswer(d.answer, false);
  }
}


window.__chainGate = { apply: applyChainGate, lock: setChainLocked, prevOf: function (id) { var m = /^MO(\d{2})FI(\d{2})$/.exec(String(id || '')); if (!m) return null; var n = Number(m[2]); if (n % 4 === 1) return null; return 'MO' + m[1] + 'FI' + String(n - 1).padStart(2, '0'); } };

async function renderStatement(statement, allowScript) {
  const stmt = document.getElementById('statementContent');
  if (!stmt) return false;
  const seq = ++_statementSeq;
  _statementReady = new Promise((resolve) => { _resolveStatementReady = resolve; });

  // 題面在排版、字體、圖片都就緒前先保持骨架佔位：原始 $...$ 與稍後到來的 KaTeX 字體不會把
  // 已顯示的文字推來推去（CLS）。題面下方的 Hints / 討論區由 whenStatementReady 一起把關。
  stmt.classList.add('pd-statement-pending');
  stmt.setAttribute('aria-busy', 'true');

  // 重新渲染时清除上一次图片化的状态，并允许重新生成作者栏。
  stmt.classList.remove('is-image');
  delete stmt.dataset.imaged;
  delete stmt.dataset.imaging;

  // 題目 HTML 是管理員寫的富文本，但它同時也是一個使用者可見的渲染點，必須先淨化。
  var split = (window.ScriptPanel && window.ScriptPanel.split)
    ? window.ScriptPanel.split(statement)
    : { clean: statement, scripts: [] };

  stmt.innerHTML = sanitizeStatement(split.clean);
  attachPostby(stmt);

  // 连鎖题的前置提示（放在题面上方）
  var gateReady = Promise.resolve();
  try { gateReady = applyChainGate(); } catch (e) { console.warn('[chain]', e && e.message); }

  // 题面里如果写了 PDF + 答题卡的容器，这时候才刚出现在 DOM 里，需要再挂一次。
  try { mountPdfQuizIfPresent(); } catch (e) { console.warn('[mcq] mount failed:', e && e.message); }

  if (split.scripts.length && window.ScriptPanel && window.ScriptPanel.isAdmin()) {
    window.ScriptPanel.render(stmt, split.scripts, { autoForStudents: allowScript === true });
  }

  const finish = (ok) => {
    if (seq === _statementSeq) {
      stmt.classList.remove('pd-statement-pending');
      stmt.removeAttribute('aria-busy');
      try { fitWideFormulas(stmt); observeStatementWidth(stmt); } catch (e) {}
      requestAnimationFrame(() => { if (seq === _statementSeq) { try { fitWideFormulas(stmt); } catch (e) {} } });
      if (_resolveStatementReady) { const done = _resolveStatementReady; _resolveStatementReady = null; done(true); }
    }
    return ok;
  };

  try {
    const gateWait = Promise.race([
      Promise.resolve(gateReady).catch(function () {}),
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ]);
    const ok = await waitForKaTeX();
    if (seq !== _statementSeq) return false;
    if (!stmt.isConnected) return finish(false);
    if (!ok) return finish(false);

    window.renderMathInElement(stmt, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '$',  right: '$',  display: false },
        { left: '\\[', right: '\\]', display: true  },
        { left: '\\(', right: '\\)', display: false },
      ],
      throwOnError: false,
      errorColor: '#cc0000',
      ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option'],
    });

    // 先量一次會觸發字體載入；等連鎖提示、題面圖片、KaTeX 字體全部到位後才揭曉。
    fitWideFormulas(stmt);
    await Promise.all([
      gateWait,
      waitForImages(stmt, 5000),
      waitForDocumentFonts(7000),
    ]);
    if (seq !== _statementSeq) return false;
    if (!stmt.isConnected) return finish(false);

    if (allowScript && split.scripts.length && window.ScriptPanel && window.ScriptPanel.run
        && !window.ScriptPanel.isAdmin()) {
      try {
        window.ScriptPanel.run(split.scripts);
      } catch (e) {
        console.warn('[stmt-script]', e && e.message);
      }
    }

    // 作者栏始终放在题面渲染的最尾部。
    var byline = stmt.querySelector('.pd-postby');
    if (byline) stmt.appendChild(byline);

    const done = finish(true);
    if (done) imageifyStatement(stmt).catch((e) => console.warn('[stmt-image]', e));
    return done;
  } catch (e) {
    console.error('[math] renderMathInElement failed:', e);
    return finish(false);
  }
}

// 等瀏覽器把這題排版實際用到的字體載完；最多等 maxMs，失敗或超時就先用回退字體顯示。
function waitForDocumentFonts(maxMs = 7000) {
  try {
    if (!document.fonts || !document.fonts.ready) return Promise.resolve(true);
    return Promise.race([
      document.fonts.ready.then(() => true),
      new Promise((resolve) => setTimeout(() => resolve(false), maxMs)),
    ]);
  } catch (e) { return Promise.resolve(true); }
}

// 在题面末尾渲染 Posted by <username>；旧题目没有 postby/pb 时不显示。
function attachPostby(stmt) {
  if (!stmt) return;
  var old = stmt.querySelector('.pd-postby');
  if (old) old.remove();
  var problem = S.problem || {};
  var raw = problem.postby || problem.pb || '';
  var author = typeof raw === 'string' ? raw.trim() : '';
  if (!author) return;
  var footer = document.createElement('div');
  footer.className = 'pd-postby';
  footer.appendChild(document.createTextNode('Posted by '));
  var link = document.createElement('a');
  link.className = 'pd-postby-link';
  link.href = '/users/' + encodeURIComponent(author);
  link.textContent = author;
  footer.appendChild(link);
  stmt.appendChild(footer);
}

// ═══════════════ 題面圖片化 ═══════════════
// 把渲染好的 statement 用 html2canvas 拍成圖片取代 DOM，達到「不可選取」。
// 失敗（跨域圖片、庫沒載到、題面含 iframe/PDF 閱讀器）時靜默保留原本的 DOM。

function waitForImages(el, timeout = 8000) {
  const imgs = [...el.querySelectorAll('img')];
  return Promise.all(imgs.map((img) => {
    if (img.complete && img.naturalWidth > 0) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => { if (done) return; done = true; resolve(); };
      img.addEventListener('load', finish, { once: true });
      img.addEventListener('error', finish, { once: true });
      setTimeout(finish, timeout);
    });
  }));
}

function waitForHtml2Canvas(timeout = 6000) {
  if (typeof window.html2canvas === 'function') return Promise.resolve(true);
  // 只有开启「题面图片化」才按需下载，不再在每次打开题目时阻塞解析。
  return Promise.race([
    loadScript('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js')
      .then(() => typeof window.html2canvas === 'function')
      .catch(() => false),
    new Promise((resolve) => setTimeout(() => resolve(typeof window.html2canvas === 'function'), timeout)),
  ]);
}

async function imageifyStatement(el) {
  // 預設關閉：題面用文字渲染；想要圖片的使用者在設定裡自行打開
  let enabled = false;
  try { enabled = localStorage.getItem('stmtAsImage') === '1'; } catch (e) { /* ignore */ }
  if (!enabled) return;

  if (!el || el.dataset.imaged === '1' || el.dataset.imaging === '1') return;

  // 這些內容截圖會失真或截不到（PDF 閱讀器、iframe、canvas、video），乾脆不處理
  if (el.querySelector('iframe, canvas, video, .paper-mount, [data-pdf]')) return;

  el.dataset.imaging = '1';
  var byline = null;
  try {
    if (!(await waitForHtml2Canvas())) return;

    // 截图只拍题面本体；作者栏是真实的链接，图片化后仍保留在尾部可点击。
    byline = el.querySelector('.pd-postby');
    if (byline) byline.style.display = 'none';
    await waitForImages(el);
    // 等兩幀，讓 KaTeX 的佈局與字體都穩定下來
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (rect.height > 12000) return;   // 太高的題面不拍，避免 canvas 超限

    const bodyBg = getComputedStyle(document.body).backgroundColor;
    const bg = (!bodyBg || bodyBg === 'rgba(0, 0, 0, 0)')
      ? (document.documentElement.getAttribute('data-theme') ? '#0d1117' : '#ffffff')
      : bodyBg;

    const scale = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);

    const canvas = await window.html2canvas(el, {
      useCORS: true,
      allowTaint: false,
      backgroundColor: bg,
      logging: false,
      scale,
      windowWidth: document.documentElement.clientWidth,
    });

    const dataUrl = canvas.toDataURL('image/png');
    const img = document.createElement('img');
    img.className = 'stmt-shot';
    img.src = dataUrl;
    img.alt = 'Problem statement';
    img.draggable = false;

    el.innerHTML = '';
    el.appendChild(img);
    if (byline) { byline.style.display = ''; el.appendChild(byline); }
    el.classList.add('is-image');
    el.dataset.imaged = '1';
  } catch (e) {
    console.warn('[stmt-image] capture failed, keeping DOM:', e);
  } finally {
    if (byline) byline.style.display = '';
    el.dataset.imaging = '0';
  }
}

/**
 * 對「已經在 DOM 中」的元素做 KaTeX 渲染
 * 適用：任何已經 innerHTML 完成、需要遍歷 $...$ 的容器
 * @param {HTMLElement} el
 * @returns {Promise<boolean>}
 */
async function renderMath(el) {
  if (!el) return false;

  const ok = await waitForKaTeX();
  if (!ok) return false;

  if (!document.body.contains(el)) {
    console.warn('[math] element detached before render');
    return false;
  }

  try {
    window.renderMathInElement(el, {
      delimiters: [
        { left: '$$',  right: '$$',  display: true  },
        { left: '\\[', right: '\\]', display: true  },
        { left: '\\(', right: '\\)', display: false },
        { left: '$',   right: '$',   display: false },
      ],
      throwOnError: false,
      errorColor: '#cc0000',
      ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option'],
    });
    return true;
  } catch (e) {
    console.error('[math] renderMathInElement failed:', e);
    return false;
  }
}

/**
 * 把含 LaTeX 的字串安全渲染到目標元素
 * - 自動 HTML escape（防 XSS）
 * - 自動 \n → <br>
 * - 自動呼叫 KaTeX 渲染 $...$ / $$...$$
 *
 * @param {HTMLElement|string} target  元素或元素 ID
 * @param {string} text                含 LaTeX 的原始字串
 * @returns {Promise<boolean>}
 */
async function renderRichText(target, text) {
  const el = typeof target === 'string'
    ? document.getElementById(target)
    : target;
  if (!el) return false;

  const safe = String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  el.innerHTML = safe.replace(/\n/g, '<br>');
  return renderMath(el);
}
  // ─────────────────────────────────────────────────────────────
  // [8] 主流程
  // ─────────────────────────────────────────────────────────────
  // ─────────────────────────────────────────────────────────────
  // [6b] 作答手风琴：题面 → Hints → 作答区（默认收起）
  // ─────────────────────────────────────────────────────────────
  // 默认只露出题面；Hints 放在题面和作答区之间。作答区的 tabs/输入框/底部按钮全部包在
  // #answerAccordionBody 里，收起时用 0fr 网格 + inert + visibility 隐藏（不可聚焦也不可误触）。
  function setAnswerExpanded(open, opts) {
    opts = opts || {};
    const acc = document.getElementById('answerAccordion');
    const body = document.getElementById('answerAccordionBody');
    const btn = document.getElementById('answerToggleBtn');
    if (!acc || !body) return false;
    const isOpen = !!open;
    acc.classList.toggle('is-open', isOpen);
    acc.classList.toggle('is-collapsed', !isOpen);
    acc.dataset.open = isOpen ? '1' : '0';
    if (isOpen) body.removeAttribute('inert'); else body.setAttribute('inert', '');
    body.setAttribute('aria-hidden', isOpen ? 'false' : 'true');
    if (btn) {
      btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      btn.setAttribute('aria-label', isOpen ? 'Collapse answer area' : 'Start answering — expand answer area');
      btn.title = isOpen ? 'Collapse answer area' : 'Start answering';
    }
    if (isOpen && opts.scroll !== false) {
      setTimeout(function () {
        try {
          if (!acc.classList.contains('is-open')) return;
          const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
          acc.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
        } catch (e) {}
      }, 300);
    }
    return isOpen;
  }

  function toggleAnswerExpanded(force) {
    const acc = document.getElementById('answerAccordion');
    if (!acc) return false;
    const next = (typeof force === 'boolean') ? force : !acc.classList.contains('is-open');
    return setAnswerExpanded(next, { scroll: next });
  }

  // buildPageHTML 保持原有模板不变；DOM 就绪后用真实节点重排，避免大段字符串搬家出错。
  function enhanceProblemLayout() {
    const shell = document.getElementById('problemDetailShell');
    if (!shell || document.getElementById('answerAccordion')) return;
    const wb = document.getElementById('answerWorkbench');
    const split = document.getElementById('splitContainer');
    const hints = document.getElementById('hintsSection');
    if (!wb || !split || !hints) return;

    // 1) 题面挪到 header 正下方，Hints 紧跟题面，作答区最后。
    const header = shell.querySelector(':scope > .detail-header');
    if (header && header.nextElementSibling !== split) header.after(split);
    else if (!header && shell.firstElementChild !== split) shell.prepend(split);
    shell.insertBefore(hints, split.nextSibling);

    // 2) 作答区 + 管理员的 Validate 条一起包进手风琴内容体。
    const acc = document.createElement('div');
    acc.id = 'answerAccordion';
    acc.className = 'pd-answer-accordion is-collapsed';
    acc.dataset.open = '0';
    const body = document.createElement('div');
    body.id = 'answerAccordionBody';
    body.className = 'pd-answer-accordion__body';
    wb.replaceWith(acc);
    acc.appendChild(body);
    body.appendChild(wb);
    const validate = shell.querySelector(':scope > .pdv-bar');
    if (validate) body.insertBefore(validate, body.firstChild);

    // 3) 题面最右边的绿色播放三角。
    if (!document.getElementById('answerToggleBtn')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'answerToggleBtn';
      btn.className = 'pd-answer-toggle';
      btn.setAttribute('aria-controls', 'answerAccordionBody');
      btn.innerHTML = '<span class="pd-answer-toggle__tri" aria-hidden="true"></span>';
      btn.addEventListener('click', function () { toggleAnswerExpanded(); });
      split.appendChild(btn);
    }
    setAnswerExpanded(false);
  }

  function buildSkeletonHTML() {
    return [
      '<div class="problem-detail pd-skeleton" id="problemSkeleton" aria-busy="true" aria-label="Loading problem">',
      '  <div class="detail-header pd-skeleton-header">',
      '    <span class="back-btn pd-sk-back">← Back</span>',
      '    <span class="pd-sk pd-sk-title"></span>',
      '    <span class="pd-sk pd-sk-pill"></span>',
      '  </div>',
      '  <div class="pd-sk pd-sk-tabs"></div>',
      '  <div class="pd-sk pd-sk-pane"></div>',
      '  <div class="pd-sk pd-sk-footer"></div>',
      '  <div class="pd-sk-statement"><span></span><span></span><span></span><span></span><span></span></div>',
      '</div>',
    ].join('');
  }

  async function initPage() {
    try {
      mainContainer.innerHTML = '';

      // ═══════════════════════════════════════════════════
      // 階段 1：命中快取 → 立即渲染
      // ═══════════════════════════════════════════════════
      const cached = getCachedProblem(problemId);

      if (cached) {
        //  從 localStorage 同步讀 state
        const cachedState = getCachedState(problemId);

        S.problem = {
          statement: cached.statement,
          name: cached.name,
          tags: cached.tags,
          difficulty: cached.difficulty,
          FS: cached.FS === true,
          postby: cached.postby || cached.pb || '',
          pb: cached.pb || cached.postby || '',
        };
        S.problemName = cached.name || problemId;

        //  用快取 state 渲染
        S.userStates = cachedState !== 'not_started'
          ? { [problemId]: cachedState }
          : {};

        mainContainer.innerHTML = buildPageHTML(S.problem, {
          state: cachedState,
          favorited: false,
        });
        enhanceProblemLayout();
        renderStatement(cached.statement, cached.allowScript === true);
        try { syncAccessUi(); } catch (e) {}
        document.dispatchEvent(new CustomEvent('pd:page-rendered'));

        updateProblemDetailIcon();
        document.title = S.problemName + ' - WYK Maths Team';

        // ✅ 用戶已經看到題目了（從快取）
      } else {
        // 沒快取 → 先給與最終版面相近的骨架，API 回來後一次性渲染
        mainContainer.innerHTML = buildSkeletonHTML();
      }

      // ═══════════════════════════════════════════════════
      // 階段 2：拉 API（背景）
      // ═══════════════════════════════════════════════════
      const pageData = await loadPageData();

      if (!pageData?.problem) {
        // 快取也沒有 → 顯示錯誤
        mainContainer.innerHTML = '<div class="error-msg">Problem not found. Please try again later.</div>';
        return;
      }

      const problem = pageData.problem;
      S.problem = problem;
      S.problemName = problem.name || problemId;
      S.userStates = (pageData.state && pageData.state !== 'not_started')
        ? { [problemId]: pageData.state }
        : {};
      //  同步到 localStorage（權威來源）
      setCachedState(problemId, pageData.state || 'not_started');
      S.favorites = new Set(pageData.favorited ? [problemId] : []);
      
      // ═══════════════════════════════════════════════════
      // 階段 3：更新畫面
      // ═══════════════════════════════════════════════════
      
      if (!cached) {
        // 沒快取 → 首次渲染完整頁面
        mainContainer.innerHTML = buildPageHTML(problem, {
          state: pageData.state,
          favorited: pageData.favorited,
        });
        enhanceProblemLayout();
        renderStatement(problem.statement, problem.allowScript === true);
        try { syncAccessUi(); } catch (e) {}
        document.dispatchEvent(new CustomEvent('pd:page-rendered'));
        updateProblemDetailIcon();
        document.title = S.problemName + ' - WYK Maths Team';
      } else {
        //  有快取 → 只更新變化部分，不重渲染骨架
        const stmtChanged = (cached.statement || '') !== (problem.statement || '');
        const oldAuthor = cached.postby || cached.pb || '';
        const newAuthor = problem.postby || problem.pb || '';

        if (stmtChanged || oldAuthor !== newAuthor) {
          // statement 或作者变了 → 重渲染那部分（可能是老師改了題目）
          renderStatement(problem.statement, problem.allowScript === true);
        }
        // 否則完全不動 DOM，用戶看到的內容無縫

        // 更新細節（title、difficulty、tags）
        document.title = S.problemName + ' - WYK Maths Team';
        const tagsEl = document.getElementById('detailTags');
        if (tagsEl) tagsEl.textContent = (problem.tags || []).join(', ');
        const diffEl = document.getElementById('detailDifficulty');
        if (diffEl) {
          const d = problem.difficulty ?? 0;
          diffEl.textContent = 'Lv.' + (d === 0 ? '∞' : d.toFixed(2));
          const dims0 = problem.dimensions || null;
          diffEl.dataset.dims = JSON.stringify(dims0);
          if (!dims0) {
            if (diffEl.tagName === 'BUTTON') diffEl.className = 'diff-plain';
            diffEl.disabled = true;
            diffEl.removeAttribute('data-dims');
            diffEl.title = 'No dimension breakdown for this problem yet';
            diffEl.style.opacity = '';
            diffEl.style.cursor = 'default';
            const rb = document.getElementById('diffRadar');
            if (rb) rb.hidden = true;
          } else {
            diffEl.disabled = false;
            diffEl.title = 'Click for the eight-dimension breakdown';
            diffEl.style.opacity = '';
            diffEl.style.cursor = 'pointer';
          }
        }

        // 更新狀態 icon（可能從 not_started 變成 passed）
        updateProblemDetailIcon();

        // 更新收藏星
        const starIcon = document.querySelector('#detailFavorite i');
        if (starIcon) {
          const isFav = S.favorites.has(problemId);
          starIcon.className = isFav ? 'fas fa-star' : 'far fa-star';
          starIcon.style.color = isFav ? '#f1c40f' : '#aaa';
        }
      }
      // 伺服器 state 已回來：把本地先渲染的入口按權威結果校一次
      try { syncAccessUi(); } catch (e) {}
      //  FS 檢查：若強制 steps，禁用 text tab
      if (S.problem && S.problem.FS === true) {
        const textTab = document.querySelector('.wb-tab[data-mode="text"]');
        if (textTab && !textTab.disabled) {
          textTab.disabled = true;
          textTab.setAttribute('aria-disabled', 'true');
          textTab.style.opacity = '.35';
          textTab.style.cursor = 'not-allowed';
        }
      }

      // 比賽期間的圖片題（admin/newcontest 裡 id 末尾加 ;）：只留 Image
      if (S.problem && S.problem.contestEvalType === 'image_model') {
        document.querySelectorAll('.wb-tab[data-mode="text"], .wb-tab[data-mode="steps"]').forEach((tab) => {
          tab.disabled = true;
          tab.setAttribute('aria-disabled', 'true');
          tab.style.opacity = '.35';
          tab.style.cursor = 'not-allowed';
        });
        const photoTab = document.querySelector('.wb-tab[data-mode="photo"]');
        if (photoTab && typeof photoTab.click === 'function') photoTab.click();
      }

      // 寫回快取
      setCachedProblem(problemId, problem);

      // ═══════════════════════════════════════════════════
      // 階段 4：並行載入 mcq + extras
      // ═══════════════════════════════════════════════════
      const needMcq = !!(document.getElementById('pdf-quiz-split')
                      || document.getElementById('mc-quiz-mount'));

      await Promise.allSettled([
        needMcq ? loadMcq() : Promise.resolve(null),
        loadExtras(),
      ]);

      // ═══════════════════════════════════════════════════
      // 階段 5：依序初始化
      // ═══════════════════════════════════════════════════
      if (needMcq && window.PD.mcq) {
        try { await window.PD.mcq.init(); }
        catch (e) { console.error('[mcq init]', e); }
      }
      if (window.PD.extras) {
        try { await window.PD.extras.init(); }
        catch (e) { console.error('[extras init]', e); }
      }
      // 所有初始 API / extras 完成後最後一次檢查：不該看到的按鈕與 tab 一律移除。
      try { syncAccessUi(); } catch (e) {}

    } catch (err) {
      console.error('initPage error:', err);
      mainContainer.innerHTML = `<div class="error-msg">Failed to load problem: ${esc(err.message)}</div>`;
    }
  }
  // ─────────────────────────────────────────────────────────────
  // [10] 提交冷卻（防刷）
  // ─────────────────────────────────────────────────────────────
  const COOLDOWN_MS = {
    text:  10_000,    // 10 秒
    photo: 60_000,    // 1 分鐘
    steps: 60_000,    // 1 分鐘
  };

  const cooldown = {
    _raf: null,

    _key(mode) { return `cd_${problemId}_${mode}`; },

    _until(mode) {
      try {
        const v = Number(localStorage.getItem(this._key(mode)));
        return (Number.isFinite(v) && v > Date.now()) ? v : 0;
      } catch { return 0; }
    },

    isOn(mode) { return this._until(mode) > 0; },

    remaining(mode) {
      const until = this._until(mode);
      return until > 0 ? until - Date.now() : 0;
    },

    start(mode) {
      const dur = COOLDOWN_MS[mode];
      if (!dur) return;
      try {
        localStorage.setItem(this._key(mode), String(Date.now() + dur));
      } catch {}
      this.refresh();
    },

    _currentMode() {
      const wb = window.PD && window.PD.workbench;
      const m = wb && wb.mode;
      // solution 不是提交模式，不要讓冷卻邏輯把 Submit 按鈕重新啟用
      return (m && m !== 'none' && m !== 'solution') ? m : null;
    },

    /**
     * 刷新按鈕的冷卻顯示
     * - 有冷卻 → 加 cooling 類 + disabled + RAF 更新 --cool-deg / --cool-pct
     * - 沒冷卻 → 移除 cooling 類，按鈕啟用（若當前模式有效）
     */
    refresh() {
      const btn = document.getElementById('checkAnswerBtn');
      if (!btn) return;
      if (this._raf) { cancelAnimationFrame(this._raf); this._raf = null; }

      const mode = this._currentMode();
      const until = mode ? this._until(mode) : 0;

      if (!until) {
        btn.classList.remove('cooling');
        btn.style.removeProperty('--cool-deg');
        btn.style.removeProperty('--cool-pct');
        btn.disabled = !mode;      // 沒模式 → 禁用；有模式 → 啟用
        if (window.PD.S) window.PD.S.cooldown = false;
        return;
      }

      const dur = COOLDOWN_MS[mode];
      const startedAt = until - dur;
      btn.classList.add('cooling');
      btn.disabled = true;
      if (window.PD.S) window.PD.S.cooldown = true;

      const tick = () => {
        const pct = Math.min(1, (Date.now() - startedAt) / dur);
        btn.style.setProperty('--cool-deg', (pct * 360) + 'deg');
        btn.style.setProperty('--cool-pct', String(pct));

        if (pct >= 1) {
          btn.classList.remove('cooling');
          btn.style.removeProperty('--cool-deg');
          btn.style.removeProperty('--cool-pct');
          btn.disabled = !this._currentMode();
          if (window.PD.S) window.PD.S.cooldown = false;
          try { localStorage.removeItem(this._key(mode)); } catch {}
          this._raf = null;
          return;
        }
        this._raf = requestAnimationFrame(tick);
      };
      tick();
    },
  };

  // 暴露到 window.PD
  window.PD.cooldown = cooldown;
  // ─────────────────────────────────────────────────────────────
  // [9] 生命週期（僅答案存儲，其餘由 extras 處理）
  // ─────────────────────────────────────────────────────────────
  window.addEventListener('pagehide', () => {
    const ansEl = document.getElementById('answerInput');
    if (ansEl?.value) saveAnswerNow(problemId, ansEl.value);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'hidden') return;
    const ansEl = document.getElementById('answerInput');
    if (ansEl?.value) saveAnswerNow(problemId, ansEl.value);
  });

  // 啟動
  initPage();
})();

// ── 八维雷达：点击「綜合難度」展开 / 收起 ──
(function __diffRadarWired() {
  if (window.__diffRadarWired) return;
  window.__diffRadarWired = true;

  const st = document.createElement('style');
  st.textContent = [
    '.diff-btn{position:relative;background:transparent;border:1px solid rgba(255,212,94,.5);color:#ffd43b;',
    'border-radius:999px;padding:2px 10px;font:inherit;font-size:.78rem;cursor:pointer;letter-spacing:.02em;',
    'transition:background .2s,transform .2s}',
    '.diff-btn:hover{background:rgba(255,212,94,.14);transform:translateY(-1px)}',
    // 一圈扩散光环：提示"这里可以点"
    '.diff-btn::after{content:"";position:absolute;inset:-1px;border-radius:999px;',
    'border:1px solid rgba(255,212,94,.85);pointer-events:none;animation:diffRing 2s ease-out infinite}',
    '@keyframes diffRing{0%{transform:scale(1);opacity:.7}70%{opacity:0}100%{transform:scale(1.45);opacity:0}}',
    '@media (prefers-reduced-motion: reduce){.diff-btn::after{animation:none}}',
    '.diff-radar{position:fixed;z-index:9999;padding:8px;border:1px solid rgba(255,212,94,.28);border-radius:10px;',
    'background:rgba(6,10,18,.97);box-shadow:0 14px 44px rgba(0,0,0,.55);display:flex;justify-content:center;pointer-events:auto}',
    '.diff-plain{color:#8a97a8}',
    '.diff-radar[hidden]{display:none !important}',
    '.diff-radar canvas{max-width:100%;height:auto;display:block}',
  ].join('');
  document.head.appendChild(st);

  document.addEventListener('click', function (e) {
    const btn = e.target && e.target.closest ? e.target.closest('#detailDifficulty') : null;
    if (!btn) return;
    const box = document.getElementById('diffRadar');
    if (!box) return;
    let dims = null;
    try { dims = JSON.parse(btn.getAttribute('data-dims') || 'null'); } catch (err) { dims = null; }
    if (!dims) return;
    if (btn.disabled) return;
    box.hidden = !box.hidden;
    if (!box.hidden) {
      const r = btn.getBoundingClientRect();
      box.style.left = Math.max(8, Math.min(window.innerWidth - 380, r.left - 120)) + 'px';
      box.style.top = (r.bottom + 8) + 'px';
      if (typeof window.drawDimensionRadar === 'function') window.drawDimensionRadar(document.getElementById('diffRadarCv'), dims);
    }
  });
})();

// 点击浮层以外的地方关闭雷达
(function __diffRadarClose() {
  document.addEventListener('click', function (e) {
    const box = document.getElementById('diffRadar');
    if (!box || box.hidden) return;
    const t = e.target;
    if (t && (t.id === 'detailDifficulty' || box.contains(t))) return;
    box.hidden = true;
  }, true);
})();
