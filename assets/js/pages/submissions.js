(function() {
  if (!isLoggedIn()) window.location.href = '/index.html';

  const mainContainer = document.getElementById('mainContent');
  const currentUser = getCurrentUser() || {};
  const currentUsername = currentUser.username || '';
  const mapAnswerLock = window.MojMapAnswerLock || null;
  // Targeted local shield written by map.js for the configured account(s).
  // Missing/corrupt cache means no extra filtering, matching the normal submission list.
  function getMapProtectedProblemIds() {
    try { return mapAnswerLock ? new Set(mapAnswerLock.readProtectedProblemIds(currentUsername, window.localStorage).map(String)) : new Set(); }
    catch (e) { return new Set(); }
  }
  const catalog = window.MojCatalog || null;
  let schoolOptions = [];
  let mySchoolId = currentUser.schoolId || '';

  function getInitialFilters() {
    const params = new URLSearchParams(window.location.search);
    const path = window.location.pathname;
    let view = params.get('view') || '';
    let user = params.get('user') || '';
    let problem = params.get('problem') || '';
    let result = params.get('result') || '';
    let school = params.get('school') || '';
    //  時間區間。這裡保留 datetime-local 的原生格式（YYYY-MM-DDTHH:mm），
    //    因為要直接塞回 <input> 的 value；轉成 ISO 只在請求時做一次。
    let start = params.get('starttime') || '';
    let end = params.get('endtime') || '';
    const userMatch = path.match(/^\/submissions\/user\/(.+)$/);
    const problemMatch = path.match(/^\/submissions\/problem\/(.+)$/);
    const schoolMatch = path.match(/^\/submissions\/school(?:\/([^/]+))?\/?$/);
    if (userMatch) { user = decodeURIComponent(userMatch[1]); view = 'your'; }
    if (problemMatch) problem = decodeURIComponent(problemMatch[1]);
    if (schoolMatch) { view = 'school'; if (schoolMatch[1]) school = decodeURIComponent(schoolMatch[1]); }
    if (!['your', 'school', 'all'].includes(view)) view = 'all';
    if (view === 'your' && !user) user = currentUsername;
    return { view, user, problem, result, school, start, end, page: Math.max(1, parseInt(params.get('page')) || 1) };
  }

  const state = getInitialFilters();
  state.hasMore = null; state.pagesCache = new Map(); state.pagesInflight = new Map(); state.maxPage = null;
  let lastQuerySnapshot = null;

  function escapeHtml(s) { return ((window.DSHUI && window.DSHUI.esc) || function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]; }); })(s); }
  // 后端给的是原始值（AC / PS60 / WA / V60 / SE），文案和颜色统一走 SubStatus
  function statusClass(raw) {
    return (window.SubStatus && window.SubStatus.cls) ? window.SubStatus.cls(raw) : 'status-wrong';
  }
  function statusLabel(raw) {
    return (window.SubStatus && window.SubStatus.label) ? window.SubStatus.label(raw) : String(raw || '');
  }
  function makeSnapshot() { return JSON.stringify({ view: state.view, user: state.user, problem: state.problem, result: state.result, school: state.school, start: state.start, end: state.end, page: state.page }); }
  function formatTime(ts) {
    const d = new Date(ts); const pad = n => String(n).padStart(2, '0');
    const localDate = new Date(d.getTime() + 8 * 3600000);
    return `${localDate.getUTCFullYear()}-${pad(localDate.getUTCMonth() + 1)}-${pad(localDate.getUTCDate())} ` + `${pad(localDate.getUTCHours())}:${pad(localDate.getUTCMinutes())}:${pad(localDate.getUTCSeconds())}`;
  }

  const RESULT_LABELS = { accepted: 'Accepted', wrong: 'Wrong Answer', partial: 'Partial Score', pending: 'Pending', system: 'System Error', violation: 'Violation' };
  function schoolById(id) { return schoolOptions.find((s) => s.id === id) || null; }
  function schoolName(id) { const s = schoolById(id); return s ? (s.name || s.id) : (id || ''); }

  //  自动补全核心逻辑（同 Admin 版本）
  function setupAutocomplete(inputId, dropdownId, actionType, onSelectCallback) {
    const input = document.getElementById(inputId);
    const dropdown = document.getElementById(dropdownId);
    if (!input || !dropdown) return;
    let timer = null; let activeIndex = -1;

    input.addEventListener('input', (e) => {
      const keyword = e.target.value.trim();
      if (timer) clearTimeout(timer);
      if (!keyword) { dropdown.style.display = 'none'; return; }
      timer = setTimeout(async () => {
        try {
          let data;
          if (catalog) {
            data = actionType === 'search_user' ? await catalog.searchUsers(keyword, 6) : await catalog.searchProblems(keyword, 6);
          } else {
            const res = await apiCall(`/api/search?action=${actionType}&keyword=${encodeURIComponent(keyword)}`);
            data = res && res.success ? res.data : [];
          }
          if (input.value.trim() === keyword) renderDropdown(data);
        } catch (err) { console.error('Search failed', err); }
      }, 300);
    });

    function renderDropdown(data) {
      activeIndex = -1;
      if (!data || data.length === 0) { dropdown.innerHTML = '<div style="padding:8px;color:#888;font-size:12px;">No results</div>'; dropdown.style.display = 'block'; return; }
      dropdown.innerHTML = data.map((item, i) => {
        if (actionType === 'search_user') {
          return `<div class="ac-item" data-idx="${i}" data-val="${escapeHtml(item.username)}" style="padding: 6px 10px; cursor: pointer; border-bottom: 1px solid #eee; font-size: 12px;">
            <div style="font-weight:bold;">${escapeHtml(item.username)}</div><div style="color:#666; font-size:11px;">${escapeHtml(item.displayName)} ${item.realName ? `(${escapeHtml(item.realName)})` : ''}</div>
          </div>`;
        } else {
          return `<div class="ac-item" data-idx="${i}" data-val="${escapeHtml(item.id)}" style="padding: 6px 10px; cursor: pointer; border-bottom: 1px solid #eee; font-size: 12px;">
            <div>${escapeHtml(item.id)} - ${escapeHtml(item.name || '')}</div>
          </div>`;
        }
      }).join('');
      dropdown.style.display = 'block';
    }

    input.addEventListener('keydown', (e) => {
      const items = dropdown.querySelectorAll('.ac-item[data-val]');
      if (!items.length || dropdown.style.display === 'none') return;
      if (e.key === 'ArrowDown') { e.preventDefault(); activeIndex = (activeIndex + 1) % items.length; updateActive(items); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); activeIndex = (activeIndex - 1 + items.length) % items.length; updateActive(items); }
      else if (e.key === 'Enter') { e.preventDefault(); if (activeIndex >= 0 && items[activeIndex]) items[activeIndex].click(); }
      else if (e.key === 'Escape') dropdown.style.display = 'none';
    });

    function updateActive(items) {
      items.forEach((item, i) => { item.style.background = i === activeIndex ? 'var(--card-hover, #f0f0f0)' : ''; if (i === activeIndex) item.scrollIntoView({ block: 'nearest' }); });
    }

    dropdown.addEventListener('click', (e) => {
      const item = e.target.closest('.ac-item[data-val]');
      if (!item) return;
      input.value = item.dataset.val; dropdown.style.display = 'none';
      if (onSelectCallback) onSelectCallback(item.dataset.val);
    });

    document.addEventListener('click', (e) => { if (!input.contains(e.target) && !dropdown.contains(e.target)) dropdown.style.display = 'none'; });
  }

  function renderUserFilterCell() {
    if (state.user) return `<div class="filter-current">User: <b>${escapeHtml(state.user)}</b><button type="button" class="btn-remove" data-clear="user"><i class="fas fa-times"></i></button></div>`;
    return `<form class="adv-filter-form" id="formUser" autocomplete="off">
      <div style="position: relative;">
        <input type="text" id="filterUser" placeholder="Username" value="">
        <div id="ac-dropdown-user" style="display:none; position:absolute; top:100%; left:0; right:0; background:var(--card-bg); border:1px solid var(--border-color); z-index:100; box-shadow:0 4px 12px rgba(0,0,0,0.15); max-height:200px; overflow-y:auto;"></div>
      </div>
      <div class="adv-filter-buttons"><button type="submit" class="btn-apply">Apply</button><button type="button" class="btn-self" id="selfBtn">Self</button></div>
    </form>`;
  }

  function renderProblemFilterCell() {
    if (state.problem) return `<div class="filter-current">Problem: <b>${escapeHtml(state.problem)}</b><button type="button" class="btn-remove" data-clear="problem"><i class="fas fa-times"></i></button></div>`;
    return `<form class="adv-filter-form" id="formProblem" autocomplete="off">
      <div style="position: relative;">
        <input type="text" id="filterProblem" placeholder="Problem ID" value="">
        <div id="ac-dropdown-prob" style="display:none; position:absolute; top:100%; left:0; right:0; background:var(--card-bg); border:1px solid var(--border-color); z-index:100; box-shadow:0 4px 12px rgba(0,0,0,0.15); max-height:200px; overflow-y:auto;"></div>
      </div>
      <div class="adv-filter-buttons"><button type="submit" class="btn-apply">Apply</button></div>
    </form>`;
  }

  function renderResultFilterCell() {
    if (state.result) return `<div class="filter-current">Result: <b>${escapeHtml(RESULT_LABELS[state.result] || state.result)}</b><button type="button" class="btn-remove" data-clear="result"><i class="fas fa-times"></i></button></div>`;
    return `<form class="adv-filter-form" id="formResult" autocomplete="off"><select id="filterResult"><option value="">All</option><option value="accepted">Accepted</option><option value="wrong">Wrong Answer</option><option value="partial">Partial Score</option><option value="pending">Pending</option><option value="system">System Error</option><option value="violation">Violation</option></select><div class="adv-filter-buttons"><button type="submit" class="btn-apply">Apply</button></div></form>`;
  }

  function renderSchoolFilterCell() {
    const options = ['<option value="">All schools</option>']
      .concat(schoolOptions.map((s) => '<option value="' + escapeHtml(s.id) + '"' + (state.school === s.id ? ' selected' : '') + '>' + escapeHtml(s.name || s.id) + '</option>'))
      .join('');
    return '<form class="adv-filter-form" id="formSchool" autocomplete="off"><select id="filterSchool" aria-label="Filter by school">' + options + '</select><div class="adv-filter-buttons"><button type="submit" class="btn-apply">Apply</button></div></form>';
  }

  /**
   * 時間區間篩選。
   * 兩個 datetime-local：起點 / 終點，任一個留空即「該端不限」。
   * 已套用後只顯示一行摘要 + 清除鈕，和 User / Problem / Result 三列的行為一致。
   */
  // 把 Date 转成 datetime-local 需要的本地格式（YYYY-MM-DDTHH:mm）
  function toLocalInput(d) {
    const p = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function renderTimeFilterCell() {
    if (state.start || state.end) {
      const short = (v) => v ? v.replace('T', ' ') : '…';
      return `<div class="filter-current">Time: <b>${escapeHtml(short(state.start))} → ${escapeHtml(short(state.end))}</b><button type="button" class="btn-remove" data-clear="time"><i class="fas fa-times"></i></button></div>`;
    }
    // 快捷区间：今天 / 最近一个月。点击后填进下面两个输入框并立即查询，
    // 手填时间的入口还在，两者不冲突。
    return `<form class="adv-filter-form" id="formTime" autocomplete="off">
      <div class="adv-filter-buttons" style="margin-bottom:6px;">
        <button type="button" class="btn-apply" data-range="today">Today</button>
        <button type="button" class="btn-apply" data-range="month">This month</button>
      </div>
      <input type="datetime-local" id="filterStart" title="From (inclusive)">
      <input type="datetime-local" id="filterEnd" title="To (inclusive)">
      <div class="adv-filter-buttons"><button type="submit" class="btn-apply">Apply</button></div>
    </form>`;
  }
  
  function buildFilterHeader(header) {
    let html = ''; const info = header || {};
    if (state.problem) {
      const p = info.problem || {}; const name = p.name || state.problem; const difficulty = p.difficulty ?? 0; const difficultyStr = difficulty === 0 ? '∞' : difficulty.toFixed(2);
      html += `<div class="filter-header"><h2><a href="/problems/${encodeURIComponent(state.problem)}">${escapeHtml(name)}</a></h2><div class="filter-meta"><span class="meta-btn">${escapeHtml(state.problem)}</span><span class="meta-btn">Difficulty: ${difficultyStr}</span><a href="/problems/${encodeURIComponent(state.problem)}" class="meta-btn info">View Problem</a></div></div>`;
    }
    if (state.user) {
      const u = info.user || {}; const realName = u.realName || ''; const displayName = u.displayName || state.user; const title = realName || displayName; const pfp = u.pfp || '';
      const avatarHtml = pfp ? `<img src="${escapeHtml(imgUrl(pfp, 'thumb'))}" class="profile-40" alt="avatar">` : '';
      html += `<div class="filter-header"><h2><a href="/users/${encodeURIComponent(state.user)}">${avatarHtml} ${escapeHtml(title)}</a></h2><div class="filter-meta"><span class="meta-btn">Username: ${escapeHtml(state.user)}</span>${realName && displayName !== realName ? `<span class="meta-btn">Display: ${escapeHtml(displayName)}</span>` : ''}<a href="/submissions/user/${encodeURIComponent(state.user)}" class="meta-btn info">Submissions</a><a href="/users/${encodeURIComponent(state.user)}" class="meta-btn purple">Profile</a></div></div>`;
    }
    return html;
  }

  function renderLayout(headerHtml = '') {
    const viewMeta = {
      your: { title: 'Your Submissions', sub: 'Your own attempts' },
      school: { title: 'School Submissions', sub: state.school ? 'Showing ' + schoolName(state.school) : 'All schools' },
      all: { title: 'All Submissions', sub: 'Browse and filter every attempt' },
    }[state.view] || { title: 'All Submissions', sub: 'Browse and filter every attempt' };
    const filterPanel =
      '<div class="filter-panel" id="submissionFilterPanel" role="search" aria-label="Filter submissions">' +
        '<div class="filter-field filter-field--time"><span class="filter-label"><i class="far fa-clock"></i> Date &amp; time</span>' + renderTimeFilterCell() + '</div>' +
        '<div class="filter-field filter-field--school"><span class="filter-label"><i class="fas fa-school"></i> School</span>' + renderSchoolFilterCell() + '</div>' +
        '<div class="filter-field"><span class="filter-label"><i class="far fa-user"></i> User</span>' + renderUserFilterCell() + '</div>' +
        '<div class="filter-field"><span class="filter-label"><i class="fas fa-hashtag"></i> Problem</span>' + renderProblemFilterCell() + '</div>' +
        '<div class="filter-field"><span class="filter-label"><i class="fas fa-filter"></i> Result</span>' + renderResultFilterCell() + '</div>' +
      '</div>';
    mainContainer.innerHTML = '<div class="submissions-wrapper">' +
      '<div class="header-actions">' +
        '<div class="header-title"><h2>' + escapeHtml(viewMeta.title) + '</h2><span class="header-sub">' + escapeHtml(viewMeta.sub) + '</span></div>' +
        '<div class="header-tools"><button id="refreshSubmissionsBtn" title="Refresh" aria-label="Refresh submissions"><i class="fas fa-sync-alt"></i></button><button class="btn" id="resetFiltersBtn">Reset Filters</button></div>' +
      '</div>' +
      headerHtml +
      filterPanel +
      '<div class="pagination-nav" id="paginationTop"></div>' +
      '<div class="table-responsive">' +
        '<table class="submissions-table"><thead><tr>' +
          '<th class="col-datetime">Date / Time</th>' +
          '<th class="col-user left-align">User</th>' +
          '<th class="col-problem left-align">Problem</th>' +
          '<th class="col-answer">Answer</th>' +
          '<th class="col-status">Result</th>' +
        '</tr></thead><tbody id="submissionsBody"></tbody></table>' +
      '</div>' +
      '<div class="pagination-nav" id="paginationBottom"></div>' +
    '</div>';
    bindFilterEvents();
  }

  function bindFilterEvents() {
    const formSchool = document.getElementById('formSchool');
    if (formSchool) formSchool.addEventListener('submit', (e) => {
      e.preventDefault();
      state.school = document.getElementById('filterSchool').value || '';
      // 在 School Submissions 选择 All schools 等同于离开学校预设 → 回到 All Submissions。
      if (state.view === 'school' && !state.school) state.view = 'all';
      state.page = 1; applyFilters();
    });
    const formUser = document.getElementById('formUser');
    if (formUser) {
      setupAutocomplete('filterUser', 'ac-dropdown-user', 'search_user', (val) => { state.user = val; state.page = 1; applyFilters(); });
      formUser.addEventListener('submit', e => { e.preventDefault(); state.user = document.getElementById('filterUser').value.trim(); state.page = 1; applyFilters(); });
    }
    const formProblem = document.getElementById('formProblem');
    if (formProblem) {
      setupAutocomplete('filterProblem', 'ac-dropdown-prob', 'search_prob', (val) => { state.problem = val; state.page = 1; applyFilters(); });
      formProblem.addEventListener('submit', e => { e.preventDefault(); state.problem = document.getElementById('filterProblem').value.trim(); state.page = 1; applyFilters(); });
    }
    const formResult = document.getElementById('formResult');
    if (formResult) formResult.addEventListener('submit', e => { e.preventDefault(); state.result = document.getElementById('filterResult').value; state.page = 1; applyFilters(); });

    //  時間區間
    const formTime = document.getElementById('formTime');
    if (formTime) formTime.addEventListener('submit', e => {
      e.preventDefault();
      state.start = document.getElementById('filterStart').value || '';
      state.end   = document.getElementById('filterEnd').value || '';
      // 起點晚於終點時，把兩個值對調 —— 比直接報錯更順手
      if (state.start && state.end && state.start > state.end) {
        const t = state.start; state.start = state.end; state.end = t;
      }
      state.page = 1; applyFilters();
    });
    
    const selfBtn = document.getElementById('selfBtn');
    if (selfBtn) selfBtn.addEventListener('click', () => { state.user = currentUsername; state.page = 1; applyFilters(); });

    document.querySelectorAll('.btn-remove[data-clear]').forEach(btn => {
      btn.addEventListener('click', () => {
        const field = btn.dataset.clear;
        if (field === 'user') { state.user = ''; if (state.view === 'your') state.view = 'all'; }
        else if (field === 'problem') state.problem = '';
        else if (field === 'result') state.result = '';
        else if (field === 'time') { state.start = ''; state.end = ''; }
        state.page = 1; applyFilters();
      });
    });

    const refreshBtn = document.getElementById('refreshSubmissionsBtn');
    refreshBtn.addEventListener('click', async () => {
      if (refreshBtn.disabled) return; refreshBtn.disabled = true; refreshBtn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i>';
      try { await loadSubmissions({ force: true }); } finally { refreshBtn.disabled = false; refreshBtn.innerHTML = '<i class="fas fa-sync-alt"></i>'; }
    });

    // 快捷区间：今天 / 最近一个月。填好两个输入框后直接提交查询。
    document.querySelectorAll('#formTime [data-range]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const now = new Date();
        let from;
        if (btn.dataset.range === 'today') {
          from = new Date(now); from.setHours(0, 0, 0, 0);
        } else {
          from = new Date(now); from.setDate(from.getDate() - 30); from.setHours(0, 0, 0, 0);
        }
        state.start = toLocalInput(from);
        state.end = toLocalInput(now);
        state.page = 1;
        applyFilters();
      });
    });

    document.getElementById('resetFiltersBtn').addEventListener('click', resetToDefaults);
  }

  function applyFilters() {
    updateURL(); const snap = makeSnapshot();
    if (snap === lastQuerySnapshot) return;
    renderLayout(); loadSubmissions();
  }

  // resetFilters 按页面预设恢复：Your → 自己；School → 自己的学校；All → 不加滤器。
  function resetToDefaults() {
    state.user = ''; state.problem = ''; state.result = ''; state.start = ''; state.end = ''; state.school = ''; state.page = 1;
    if (state.view === 'your') state.user = currentUsername;
    if (state.view === 'school') state.school = mySchoolId || currentUser.schoolId || '';
    applyFilters();
  }

  function updateURL() {
    const params = new URLSearchParams(); let path = '/submissions';
    const ownSchool = mySchoolId || currentUser.schoolId || '';
    const onlyUser = !state.problem && !state.result && !state.school && !state.start && !state.end && state.page <= 1;
    const onlyOwnSchool = !state.user && !state.problem && !state.result && !state.start && !state.end && state.page <= 1;
    if (state.view === 'your' && state.user && onlyUser) {
      // 兼容原有 Your Submissions 链接
      path = `/submissions/user/${encodeURIComponent(state.user)}`;
    } else if (state.view === 'school' && state.school && state.school === ownSchool && onlyOwnSchool) {
      path = '/submissions/school';
    } else if (state.view === 'your' && !state.user && !state.problem && !state.result && !state.school && !state.start && !state.end && state.page <= 1) {
      // 在 Your 页清空用户筛选 → 回到 All Submissions
      path = '/submissions';
    } else {
      if (state.view !== 'all') params.set('view', state.view);
      if (state.user) params.set('user', state.user);
      if (state.problem) params.set('problem', state.problem);
      if (state.result) params.set('result', state.result);
      if (state.school) params.set('school', state.school);
      if (state.start) params.set('starttime', state.start);
      if (state.end) params.set('endtime', state.end);
      if (state.page > 1) params.set('page', state.page);
    }
    const qs = params.toString(); window.history.replaceState({}, '', qs ? `${path}?${qs}` : path);
  }

  let _lastFilterKey = null;
  function getFilterKey() { return [state.view || 'all', state.user || '', state.problem || '', state.result || '', state.school || '', state.start || '', state.end || ''].join('|'); }
  
  function updateMaxPage(page, data) {
    if (!data || !Array.isArray(data.submissions)) return;
    if (data.submissions.length > 0) {
      if (data.hasMore === false) state.maxPage = page;
      else if (data.hasMore === true) state.maxPage = Math.max(state.maxPage ?? 0, page + 1);
    } else if (page > 1) state.maxPage = Math.min(state.maxPage ?? Infinity, page - 1);
  }

  function updateFilterHeader(header) {
    const headerHtml = buildFilterHeader(header); const wrapper = document.querySelector('.submissions-wrapper');
    if (!wrapper) return;
    wrapper.querySelectorAll('.filter-header').forEach(el => el.remove());
    if (headerHtml) {
      const headerActions = wrapper.querySelector('.header-actions');
      if (headerActions) headerActions.insertAdjacentHTML('afterend', headerHtml);
    }
  }

  function fetchPage(page) {
    if (state.pagesInflight.has(page)) return state.pagesInflight.get(page);
    const params = new URLSearchParams({ all: '1', page, limit: 50, includeHeader: '1' });
    if (state.user) params.set('user', state.user);
    if (state.problem) params.set('problem', state.problem);
    if (state.result) params.set('result', state.result);
    if (state.school) params.set('school', state.school);
    //  datetime-local 给的是本地时间（无时区），必须转成 ISO 再传，
    //    否则服务器在 UTC 时会整体偏 8 小时。
    if (state.start) params.set('starttime', new Date(state.start).toISOString());
    if (state.end)   params.set('endtime',   new Date(state.end).toISOString());
    const promise = apiCall(`/api/submissions?${params.toString()}`).then(data => {
      if (!data.success) throw new Error(data.message || 'Failed'); return data;
    }).finally(() => { state.pagesInflight.delete(page); });
    state.pagesInflight.set(page, promise); return promise;
  }

  function prefetchNearby(currentPage) {
    const targets = [currentPage + 1, currentPage + 2].filter(p => p >= 1);
    for (const p of targets) {
      if (state.pagesCache.has(p) || state.pagesInflight.has(p)) continue;
      fetchPage(p).then(data => { state.pagesCache.set(p, data); updateMaxPage(p, data); }).catch(() => {});
    }
  }

  async function loadSubmissions(opts = {}) {
    const tbody = document.getElementById('submissionsBody'); if (!tbody) return;
    const currentKey = getFilterKey();

    // 手动刷新：丢掉缓存和进行中的请求，一定要重新拉一次
    if (opts.force) {
      state.pagesCache.clear();
      state.pagesInflight.clear();
      state.hasMore = null;
      state.maxPage = null;
    }

    if (_lastFilterKey !== null && _lastFilterKey !== currentKey) {
      state.pagesCache.clear(); state.pagesInflight.clear(); state.hasMore = null; state.maxPage = null;
    }
    const cached = opts.force ? null : state.pagesCache.get(state.page);
    if (cached && _lastFilterKey === currentKey) {
      state.hasMore = cached.hasMore; updateMaxPage(state.page, cached); updateFilterHeader(cached.header);
      renderTable(cached.submissions); renderPagination(cached.page, cached.hasMore); _lastFilterKey = currentKey; return;
    }
    const tableWrap = document.querySelector('.table-responsive'); const hasRows = !!tbody.querySelector('tr');
    if (hasRows) tableWrap.classList.add('loading'); else tbody.innerHTML = renderSkeletonRows(30);
    try {
      const data = await fetchPage(state.page); state.pagesCache.set(state.page, data); state.hasMore = data.hasMore; updateMaxPage(state.page, data);
      updateFilterHeader(data.header); renderTable(data.submissions); renderPagination(data.page, data.hasMore); _lastFilterKey = currentKey; prefetchNearby(state.page);
    } catch (err) {
      console.error(err); if (!hasRows) tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:2rem;color:var(--danger);">Failed to load.</td></tr>';
    } finally { if (tableWrap) tableWrap.classList.remove('loading'); }
  }

  function renderSkeletonRows(count = 30) {
    const widths = [['80%', 'col-datetime'], ['70%', 'col-user left-align'], ['90%', 'col-problem left-align'], ['60%', 'col-answer'], ['50%', 'col-status']];
    let html = '';
    for (let i = 0; i < count; i++) {
      html += '<tr class="skeleton-row">';
      for (const [w, cls] of widths) html += `<td class="${cls}"><span class="skeleton-line" style="width:${w}"></span></td>`;
      html += '</tr>';
    }
    return html;
  }

  const ANSWER_COLLAPSE_THRESHOLD = 20;
  function renderAnswerCell(s) {
    if (s.type === 'image') return '<i>Image</i>';
    if (s.answerHidden) return '<span class="answer-hidden" style="color:var(--text-secondary);font-style:italic;">Hidden</span>';
    const txt = String(s.answer == null ? '-' : s.answer);
    if (txt.length <= ANSWER_COLLAPSE_THRESHOLD) return escapeHtml(txt);
    const preview = txt.slice(0, ANSWER_COLLAPSE_THRESHOLD);
    return `<span class="answer-toggle" data-expanded="false" title="Click to expand"><span class="answer-preview">${escapeHtml(preview)}…</span><span class="answer-full">${escapeHtml(txt)}</span></span>`;
  }

  function renderTable(submissions) {
    const tbody = document.getElementById('submissionsBody');
    // While a map question is currently doable and not yet cleared for this user, hide
    // every submission row for it (all users, all results, including the user's own).
    // Locked map questions and already-cleared map questions stay in the cache-free set.
    const mapProtected = getMapProtectedProblemIds();
    const visibleSubmissions = (submissions || []).filter(s => !mapProtected.has(String(s.problemId)));
    if (visibleSubmissions.length === 0) { tbody.innerHTML = '<tr><td colspan="5" class="loading-msg">No submissions found.</td></tr>'; return; }
    let html = '';
    visibleSubmissions.forEach(s => {
      const time = formatTime(s.timestamp); const rawStatus = s.status || ''; const statusText = statusLabel(rawStatus); const cls = statusClass(rawStatus);
      const subId = s.subid || '-'; const problemDisplay = `${escapeHtml(s.problemId)} - ${escapeHtml(s.problemName || '')}`;
      const isMine = currentUsername && s.username === currentUsername; const answerHtml = renderAnswerCell(s);
      // AI 批改过的行整行加框，和人工批改区分开
      const rowCls = [isMine ? 'mine' : '', s.aiGraded ? 'ai-graded' : ''].filter(Boolean).join(' ');
      // 行框已经能区分 AI 批改，不再额外放一个小机器人图标
      html += `<tr${rowCls ? ' class="' + rowCls + '"' : ''}>
        <td class="col-datetime"><a href="/submissions/${encodeURIComponent(subId)}/detail">${time}</a></td>
        <td class="col-user left-align"><a href="/users/${encodeURIComponent(s.username)}">${escapeHtml(s.username)} - ${escapeHtml(s.displayName || s.username)}</a></td>
        <td class="col-problem left-align"><a href="/problems/${encodeURIComponent(s.problemId)}">${problemDisplay}</a></td>
        <td class="col-answer">${answerHtml}</td>
        <td class="col-status">
          <span class="status-badge ${cls}">${escapeHtml(statusText)}</span>
          ${subId && subId !== '-'
            ? '<button class="copy-subid" data-subid="' + escapeHtml(subId) + '" title="Copy submission ID for messages">'
              + '<i class="fas fa-copy"></i></button>'
            : ''}
        </td>
      </tr>`;
    });
    tbody.innerHTML = html;

    // 一键复制 submission id（发消息时要用）
    tbody.querySelectorAll('.copy-subid').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const id = btn.dataset.subid;
        try {
          await navigator.clipboard.writeText(id);
          btn.innerHTML = '<i class="fas fa-check"></i>';
          setTimeout(() => { btn.innerHTML = '<i class="fas fa-copy"></i>'; }, 1200);
          if (window.DSHUI && DSHUI.toast) DSHUI.toast('Copied ' + id, 'ok');
        } catch (err) {
          // 剪贴板被拒时退回到选中文本
          if (window.DSHUI && DSHUI.toast) DSHUI.toast('Copy failed — id is ' + id, 'err');
        }
      });
    });
  }

  function getMaxVisiblePages() { const w = window.innerWidth; if (w < 400) return 5; if (w < 600) return 7; return 9; }
  function renderPagination(page, hasMore) {
    window.__lastPagination = { page, hasMore };
    const render = (container) => {
      if (!container) return;
      const maxVisible = getMaxVisiblePages(); const half = Math.max(1, Math.floor(maxVisible / 2) - 1); const start = Math.max(1, page - half);
      let end = page + half; if (state.maxPage != null) end = Math.min(end, state.maxPage); if (hasMore === false) end = Math.min(end, page); end = Math.max(end, page);
      const items = []; if (start > 1) { items.push(1); if (start > 2) items.push('…'); }
      for (let p = start; p <= end; p++) items.push(p);
      const hasMoreBeyond = (state.maxPage != null) ? state.maxPage > end : hasMore === true; if (hasMoreBeyond) items.push('…');
      let html = '<ul class="pagination-list">';
      html += `<li class="page-item ${page <= 1 ? 'disabled' : ''}"><span class="page-link arrow" ${page > 1 ? `onclick="goToPage(${page - 1})"` : ''}>‹</span></li>`;
      for (const it of items) {
        if (it === '…') html += `<li class="page-item ellipsis"><span class="page-link">…</span></li>`;
        else if (it === page) html += `<li class="page-item active"><span class="page-link">${it}</span></li>`;
        else html += `<li class="page-item"><span class="page-link" onclick="goToPage(${it})">${it}</span></li>`;
      }
      const nextDisabled = hasMore === false || (state.maxPage != null && page >= state.maxPage);
      html += `<li class="page-item ${nextDisabled ? 'disabled' : ''}"><span class="page-link arrow" ${!nextDisabled ? `onclick="goToPage(${page + 1})"` : ''}>›</span></li>`;
      html += '</ul>'; container.innerHTML = html;
    };
    render(document.getElementById('paginationTop')); render(document.getElementById('paginationBottom'));
  }

  window.goToPage = function(newPage) {
    if (newPage === state.page) return; state.page = newPage; updateURL(); loadSubmissions(); window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  let _paginationResizeTimer = null;
  window.addEventListener('resize', () => {
    if (_paginationResizeTimer) clearTimeout(_paginationResizeTimer);
    _paginationResizeTimer = setTimeout(() => {
      const last = window.__lastPagination;
      if (last && document.getElementById('paginationTop')) renderPagination(last.page, last.hasMore);
    }, 200);
  });

  document.addEventListener('click', (e) => {
    const toggle = e.target.closest('.answer-toggle');
    if (!toggle || e.target.closest('a')) return;
    const expanded = toggle.dataset.expanded === 'true';
    toggle.dataset.expanded = expanded ? 'false' : 'true';
  });

  (async function init() {
    try {
      const orgs = await apiCall('/api/organizations?action=options');
      if (orgs && orgs.success) {
        schoolOptions = orgs.schools || [];
        mySchoolId = orgs.mySchoolId || mySchoolId;
      }
    } catch (e) { console.error('Failed to load schools', e); }
    if (state.view === 'school' && !state.school) state.school = mySchoolId || currentUser.schoolId || '';
    renderLayout(); loadSubmissions();
  })();
})();
