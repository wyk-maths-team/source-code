// assets/js/pages/admin-submissions.js
// /admin/submissions — same layout as the student list, plus admin-only actions.
(function () {
  const currentUser = getCurrentUser() || {};
  const isAdmin = currentUser.role === 'admin' || currentUser.role === 'root';
  if (!isLoggedIn() || !isAdmin) {
    window.location.href = '/index.html';
    return;
  }

  const mainContainer = document.getElementById('mainContent');
  const currentUsername = currentUser.username || '';
  const catalog = window.MojCatalog || null;

  const state = { user: '', problem: '', result: '', start: '', end: '', page: 1, maxPage: null };

  (function initFromURL() {
    const p = new URLSearchParams(location.search);
    state.user = p.get('user') || '';
    state.problem = p.get('problem') || '';
    state.result = p.get('result') || '';
    state.start = p.get('starttime') || '';
    state.end = p.get('endtime') || '';
    state.page = Math.max(1, parseInt(p.get('page'), 10) || 1);
  })();

  let lastQuerySnapshot = null;

  function escapeHtml(s) {
    return ((window.DSHUI && window.DSHUI.esc) || function (s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
      });
    })(s);
  }

  function statusClass(raw) {
    return (window.SubStatus && window.SubStatus.cls) ? window.SubStatus.cls(raw) : 'status-wrong';
  }
  function statusLabel(raw) {
    return (window.SubStatus && window.SubStatus.label) ? window.SubStatus.label(raw) : String(raw || '');
  }
  function formatTime(ts) {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '—';
    const pad = n => String(n).padStart(2, '0');
    const local = new Date(d.getTime() + 8 * 3600000);
    return local.getUTCFullYear() + '-' + pad(local.getUTCMonth() + 1) + '-' + pad(local.getUTCDate()) + ' ' +
           pad(local.getUTCHours()) + ':' + pad(local.getUTCMinutes()) + ':' + pad(local.getUTCSeconds());
  }
  function makeSnapshot() {
    return JSON.stringify({ user: state.user, problem: state.problem, result: state.result, start: state.start, end: state.end, page: state.page });
  }
  function toLocalInput(d) {
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + 'T' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  const RESULT_LABELS = {
    accepted: 'Accepted', wrong: 'Wrong Answer', partial: 'Partial Score',
    pending: 'Pending', system: 'System Error', violation: 'Violation'
  };

  function setupAutocomplete(inputId, dropdownId, actionType, onSelectCallback) {
    const input = document.getElementById(inputId);
    const dropdown = document.getElementById(dropdownId);
    if (!input || !dropdown) return;
    let timer = null;
    let activeIndex = -1;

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
            const res = await apiCall('/api/search?action=' + actionType + '&keyword=' + encodeURIComponent(keyword));
            data = res && res.success ? res.data : [];
          }
          if (input.value.trim() === keyword) renderDropdown(data);
        } catch (err) { console.error('Search failed', err); }
      }, 300);
    });

    function renderDropdown(data) {
      activeIndex = -1;
      if (!data || data.length === 0) {
        dropdown.innerHTML = '<div style="padding:8px;color:var(--text-secondary);font-size:12px;">No results</div>';
        dropdown.style.display = 'block'; return;
      }
      dropdown.innerHTML = data.map(function (item, i) {
        if (actionType === 'search_user') {
          return '<div class="ac-item" data-idx="' + i + '" data-val="' + escapeHtml(item.username) + '" style="padding:6px 10px;cursor:pointer;border-bottom:1px solid var(--border-color);font-size:12px;">' +
            '<div style="font-weight:bold;">' + escapeHtml(item.username) + '</div>' +
            '<div style="color:var(--text-secondary);font-size:11px;">' + escapeHtml(item.displayName) + (item.realName ? ' (' + escapeHtml(item.realName) + ')' : '') + '</div></div>';
        }
        return '<div class="ac-item" data-idx="' + i + '" data-val="' + escapeHtml(item.id) + '" style="padding:6px 10px;cursor:pointer;border-bottom:1px solid var(--border-color);font-size:12px;">' +
          '<div>' + escapeHtml(item.id) + ' - ' + escapeHtml(item.name || '') + '</div></div>';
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
      items.forEach(function (item, i) {
        item.style.background = i === activeIndex ? 'var(--card-hover, var(--color-surface-muted))' : '';
        if (i === activeIndex) item.scrollIntoView({ block: 'nearest' });
      });
    }

    dropdown.addEventListener('click', (e) => {
      const item = e.target.closest('.ac-item[data-val]');
      if (!item) return;
      input.value = item.dataset.val;
      dropdown.style.display = 'none';
      if (onSelectCallback) onSelectCallback(item.dataset.val);
    });

    document.addEventListener('click', (e) => {
      if (!input.contains(e.target) && !dropdown.contains(e.target)) dropdown.style.display = 'none';
    });
  }

  const AC_DROPDOWN_STYLE = 'display:none;position:absolute;top:100%;left:0;right:0;background:var(--card-bg);border:1px solid var(--border-color);border-radius:9px;z-index:100;box-shadow:0 4px 12px rgba(0,0,0,0.15);max-height:200px;overflow-y:auto;';

  function renderUserFilterCell() {
    if (state.user) {
      return '<div class="filter-current">User: <b>' + escapeHtml(state.user) + '</b><button type="button" class="btn-remove" data-clear="user"><i class="fas fa-times"></i></button></div>';
    }
    return '<form class="adv-filter-form" id="formUser" autocomplete="off">' +
      '<div style="position:relative;">' +
        '<input type="text" id="filterUser" placeholder="Username" value="">' +
        '<div id="ac-dropdown-user" style="' + AC_DROPDOWN_STYLE + '"></div>' +
      '</div>' +
      '<div class="adv-filter-buttons"><button type="submit" class="btn-apply">Apply</button><button type="button" class="btn-self" id="selfBtn">Self</button></div>' +
    '</form>';
  }

  function renderProblemFilterCell() {
    if (state.problem) {
      return '<div class="filter-current">Problem: <b>' + escapeHtml(state.problem) + '</b><button type="button" class="btn-remove" data-clear="problem"><i class="fas fa-times"></i></button></div>';
    }
    return '<form class="adv-filter-form" id="formProblem" autocomplete="off">' +
      '<div style="position:relative;">' +
        '<input type="text" id="filterProblem" placeholder="Problem ID" value="">' +
        '<div id="ac-dropdown-prob" style="' + AC_DROPDOWN_STYLE + '"></div>' +
      '</div>' +
      '<div class="adv-filter-buttons"><button type="submit" class="btn-apply">Apply</button></div>' +
    '</form>';
  }

  function renderResultFilterCell() {
    if (state.result) {
      return '<div class="filter-current">Result: <b>' + escapeHtml(RESULT_LABELS[state.result] || state.result) + '</b><button type="button" class="btn-remove" data-clear="result"><i class="fas fa-times"></i></button></div>';
    }
    return '<form class="adv-filter-form" id="formResult" autocomplete="off">' +
      '<select id="filterResult"><option value="">All</option><option value="accepted">Accepted</option><option value="wrong">Wrong Answer</option><option value="partial">Partial Score</option><option value="pending">Pending</option><option value="system">System Error</option><option value="violation">Violation</option></select>' +
      '<div class="adv-filter-buttons"><button type="submit" class="btn-apply">Apply</button></div>' +
    '</form>';
  }

  function renderTimeFilterCell() {
    if (state.start || state.end) {
      const short = (v) => v ? v.replace('T', ' ') : '…';
      return '<div class="filter-current">Time: <b>' + escapeHtml(short(state.start)) + ' → ' + escapeHtml(short(state.end)) + '</b><button type="button" class="btn-remove" data-clear="time"><i class="fas fa-times"></i></button></div>';
    }
    return '<form class="adv-filter-form" id="formTime" autocomplete="off">' +
      '<div class="adv-filter-buttons" style="margin-bottom:6px;">' +
        '<button type="button" class="btn-apply" data-range="today">Today</button>' +
        '<button type="button" class="btn-apply" data-range="month">This month</button>' +
      '</div>' +
      '<input type="datetime-local" id="filterStart" title="From (inclusive)">' +
      '<input type="datetime-local" id="filterEnd" title="To (inclusive)">' +
      '<div class="adv-filter-buttons"><button type="submit" class="btn-apply">Apply</button></div>' +
    '</form>';
  }

  async function fetchHeaderInfo() {
    const info = {};
    if (state.problem) {
      try {
        const res = await apiCall('/api/problem?action=page&id=' + encodeURIComponent(state.problem));
        if (res.success && res.problem) info.problem = res.problem;
      } catch (e) {}
    }
    if (state.user) {
      try {
        const res = await apiCall('/api/users?action=pfp&username=' + encodeURIComponent(state.user));
        if (res.success) info.pfp = res.pfp || '';
      } catch (e) {}
    }
    return info;
  }

  function buildFilterHeader(info, submissions) {
    const data = info || {};
    let html = '';
    if (state.problem) {
      const p = data.problem || {};
      const name = p.name || state.problem;
      const difficulty = p.difficulty ?? 0;
      const difficultyStr = difficulty === 0 ? '∞' : Number(difficulty).toFixed(2);
      html += '<div class="filter-header"><h2><a href="/problems/' + encodeURIComponent(state.problem) + '">' + escapeHtml(name) + '</a></h2>' +
        '<div class="filter-meta"><span class="meta-btn">' + escapeHtml(state.problem) + '</span><span class="meta-btn">Difficulty: ' + difficultyStr + '</span>' +
        '<a href="/problems/' + encodeURIComponent(state.problem) + '" class="meta-btn info">View Problem</a></div></div>';
    }
    if (state.user) {
      let displayName = state.user;
      if (submissions && submissions.length > 0) {
        const match = submissions.find(s => s.username === state.user);
        if (match && match.displayName) displayName = match.displayName;
      }
      const rawPfp = data.pfp || '';
      const pfp = rawPfp && typeof imgUrl === 'function' ? imgUrl(rawPfp, 'thumb') : rawPfp;
      const avatarHtml = pfp ? '<img src="' + escapeHtml(pfp) + '" class="profile-40" alt="avatar">' : '';
      html += '<div class="filter-header"><h2><a href="/users/' + encodeURIComponent(state.user) + '">' + avatarHtml + ' ' + escapeHtml(displayName) + '</a></h2>' +
        '<div class="filter-meta"><span class="meta-btn">Username: ' + escapeHtml(state.user) + '</span>' +
        '<a href="/submissions/user/' + encodeURIComponent(state.user) + '" class="meta-btn info">Submissions</a>' +
        '<a href="/users/' + encodeURIComponent(state.user) + '" class="meta-btn purple">Profile</a></div></div>';
    }
    return html;
  }

  function renderLayout() {
    const filterPanel =
      '<div class="filter-panel filter-panel--admin" id="submissionFilterPanel" role="search" aria-label="Filter submissions">' +
        '<div class="filter-field filter-field--time"><span class="filter-label"><i class="far fa-clock"></i> Date &amp; time</span>' + renderTimeFilterCell() + '</div>' +
        '<div class="filter-field"><span class="filter-label"><i class="far fa-user"></i> User</span>' + renderUserFilterCell() + '</div>' +
        '<div class="filter-field"><span class="filter-label"><i class="fas fa-hashtag"></i> Problem</span>' + renderProblemFilterCell() + '</div>' +
        '<div class="filter-field"><span class="filter-label"><i class="fas fa-filter"></i> Result</span>' + renderResultFilterCell() + '</div>' +
      '</div>';

    mainContainer.innerHTML =
      '<div class="submissions-wrapper">' +
        '<div class="header-actions">' +
          '<div class="header-title"><h2>All Submissions</h2><span class="header-sub">Admin view · rejudge and remove any attempt</span></div>' +
          '<div class="header-tools">' +
            '<a class="to-mark-chip" href="/admin/marker"><i class="fas fa-clipboard-list"></i> To mark: <b id="toMarkCount">…</b></a>' +
            '<button id="refreshSubmissionsBtn" title="Refresh" aria-label="Refresh submissions"><i class="fas fa-sync-alt"></i></button>' +
            '<button class="btn" id="resetFiltersBtn">Reset Filters</button>' +
          '</div>' +
        '</div>' +
        '<div id="filterHeaderContainer"></div>' +
        filterPanel +
        '<div class="pagination-nav" id="paginationTop"></div>' +
        '<div class="table-responsive">' +
          '<table class="submissions-table"><thead><tr>' +
            '<th class="col-datetime">Date / Time</th>' +
            '<th class="col-user left-align">User</th>' +
            '<th class="col-problem left-align">Problem</th>' +
            '<th class="col-answer">Answer</th>' +
            '<th class="col-status">Result</th>' +
            '<th class="col-actions">Actions</th>' +
          '</tr></thead><tbody id="submissionsBody"></tbody></table>' +
        '</div>' +
        '<div class="pagination-nav" id="paginationBottom"></div>' +
      '</div>';
    bindFilterEvents();
  }

  function bindFilterEvents() {
    const formUser = document.getElementById('formUser');
    if (formUser) {
      setupAutocomplete('filterUser', 'ac-dropdown-user', 'search_user', (val) => {
        state.user = val; state.page = 1; applyFilters();
      });
      formUser.addEventListener('submit', e => {
        e.preventDefault();
        state.user = document.getElementById('filterUser').value.trim();
        state.page = 1; applyFilters();
      });
    }
    const formProblem = document.getElementById('formProblem');
    if (formProblem) {
      setupAutocomplete('filterProblem', 'ac-dropdown-prob', 'search_prob', (val) => {
        state.problem = val; state.page = 1; applyFilters();
      });
      formProblem.addEventListener('submit', e => {
        e.preventDefault();
        state.problem = document.getElementById('filterProblem').value.trim();
        state.page = 1; applyFilters();
      });
    }
    const formResult = document.getElementById('formResult');
    if (formResult) {
      formResult.addEventListener('submit', e => {
        e.preventDefault();
        state.result = document.getElementById('filterResult').value;
        state.page = 1; applyFilters();
      });
      document.getElementById('filterResult').addEventListener('change', () => {
        state.result = document.getElementById('filterResult').value;
        state.page = 1; applyFilters();
      });
    }
    const selfBtn = document.getElementById('selfBtn');
    if (selfBtn) selfBtn.addEventListener('click', () => { state.user = currentUsername; state.page = 1; applyFilters(); });

    const formTime = document.getElementById('formTime');
    if (formTime) {
      formTime.addEventListener('submit', e => {
        e.preventDefault();
        state.start = document.getElementById('filterStart').value || '';
        state.end = document.getElementById('filterEnd').value || '';
        if (state.start && state.end && state.start > state.end) {
          const t = state.start; state.start = state.end; state.end = t;
        }
        state.page = 1; applyFilters();
      });
    }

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

    document.querySelectorAll('.btn-remove[data-clear]').forEach(btn => {
      btn.addEventListener('click', () => {
        const field = btn.dataset.clear;
        if (field === 'user') state.user = '';
        else if (field === 'problem') state.problem = '';
        else if (field === 'result') state.result = '';
        else if (field === 'time') { state.start = ''; state.end = ''; }
        state.page = 1; applyFilters();
      });
    });

    const refreshBtn = document.getElementById('refreshSubmissionsBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        if (refreshBtn.disabled) return;
        refreshBtn.disabled = true;
        refreshBtn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i>';
        try { lastQuerySnapshot = null; updateURL(); await loadSubmissions(); }
        finally { refreshBtn.disabled = false; refreshBtn.innerHTML = '<i class="fas fa-sync-alt"></i>'; }
      });
    }

    const resetBtn = document.getElementById('resetFiltersBtn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        state.user = ''; state.problem = ''; state.result = '';
        state.start = ''; state.end = '';
        state.page = 1; applyFilters();
      });
    }
  }

  function applyFilters() {
    updateURL();
    const snap = makeSnapshot();
    if (snap === lastQuerySnapshot) return;
    renderLayout();
    loadSubmissions();
  }

  function updateURL() {
    const params = new URLSearchParams();
    if (state.user) params.set('user', state.user);
    if (state.problem) params.set('problem', state.problem);
    if (state.result) params.set('result', state.result);
    if (state.start) params.set('starttime', state.start);
    if (state.end) params.set('endtime', state.end);
    if (state.page > 1) params.set('page', state.page);
    const qs = params.toString();
    window.history.replaceState({}, '', qs ? '/admin/submissions?' + qs : '/admin/submissions');
  }

  const ANSWER_COLLAPSE_THRESHOLD = 20;
  function renderAnswerCell(s) {
    if (s.type === 'image') return '<i>Image</i>';
    if (s.answerHidden) return '<span style="color:var(--text-secondary);font-style:italic;">Hidden</span>';
    const txt = String(s.answer == null ? '-' : s.answer);
    if (txt.length <= ANSWER_COLLAPSE_THRESHOLD) return escapeHtml(txt);
    const preview = txt.slice(0, ANSWER_COLLAPSE_THRESHOLD);
    return '<span class="answer-toggle" data-expanded="false" title="Click to expand"><span class="answer-preview">' + escapeHtml(preview) + '…</span><span class="answer-full">' + escapeHtml(txt) + '</span></span>';
  }

  function renderSkeletonRows(count) {
    const widths = [['80%', 'col-datetime'], ['70%', 'col-user left-align'], ['90%', 'col-problem left-align'], ['60%', 'col-answer'], ['50%', 'col-status'], ['40%', 'col-actions']];
    let html = '';
    for (let i = 0; i < count; i++) {
      html += '<tr class="skeleton-row">';
      for (const pair of widths) {
        html += '<td class="' + pair[1] + '"><span class="skeleton-line" style="width:' + pair[0] + '"></span></td>';
      }
      html += '</tr>';
    }
    return html;
  }

  async function loadSubmissions() {
    const tbody = document.getElementById('submissionsBody');
    if (!tbody) return;
    const tableWrap = document.querySelector('.table-responsive');
    const hasRows = !!tbody.querySelector('tr');
    if (hasRows) { if (tableWrap) tableWrap.classList.add('loading'); }
    else tbody.innerHTML = renderSkeletonRows(12);

    const params = new URLSearchParams({ admin: '1', page: state.page, limit: 50 });
    if (state.user) params.set('user', state.user);
    if (state.problem) params.set('problem_id', state.problem);
    if (state.result) params.set('status', state.result);
    if (state.start) params.set('starttime', new Date(state.start).toISOString());
    if (state.end) params.set('endtime', new Date(state.end).toISOString());

    try {
      const results = await Promise.all([fetchHeaderInfo(), apiCall('/api/submissions?' + params.toString())]);
      const headerInfo = results[0];
      const data = results[1];
      if (!data.success) throw new Error(data.message || 'Failed');
      state.maxPage = data.totalPages || 1;
      const headerContainer = document.getElementById('filterHeaderContainer');
      if (headerContainer) headerContainer.innerHTML = buildFilterHeader(headerInfo, data.submissions);
      const toMarkEl = document.getElementById('toMarkCount');
      if (toMarkEl) toMarkEl.textContent = data.toMark == null ? '0' : String(data.toMark);
      renderTable(data.submissions);
      renderPagination(data.page, data.totalPages, data.total);
      lastQuerySnapshot = makeSnapshot();
    } catch (err) {
      console.error(err);
      if (!hasRows) tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--color-danger);">Failed to load submissions.</td></tr>';
    } finally {
      if (tableWrap) tableWrap.classList.remove('loading');
    }
  }

  function renderTable(submissions) {
    const tbody = document.getElementById('submissionsBody');
    if (!tbody) return;
    if (!submissions || submissions.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--text-secondary);">No submissions found.</td></tr>';
      return;
    }
    let html = '';
    submissions.forEach(s => {
      const time = formatTime(s.timestamp);
      const rawStatus = s.status || '';
      const statusText = statusLabel(rawStatus);
      const cls = statusClass(rawStatus);
      const subId = s.subid || s._id || '-';
      const problemDisplay = escapeHtml(s.problemId) + ' - ' + escapeHtml(s.problemName || '');
      const userDisplay = escapeHtml(s.username) + (s.displayName && s.displayName !== s.username ? ' - ' + escapeHtml(s.displayName) : '');
      const answerHtml = renderAnswerCell(s);
      html += '<tr>' +
        '<td class="col-datetime"><a href="/submissions/' + encodeURIComponent(subId) + '/detail">' + time + '</a></td>' +
        '<td class="col-user left-align"><a href="/users/' + encodeURIComponent(s.username) + '">' + userDisplay + '</a></td>' +
        '<td class="col-problem left-align"><a href="/problems/' + encodeURIComponent(s.problemId) + '">' + problemDisplay + '</a></td>' +
        '<td class="col-answer">' + answerHtml + '</td>' +
        '<td class="col-status"><span class="status-badge ' + cls + '">' + escapeHtml(statusText) + '</span>' +
          (subId && subId !== '-' ? '<button class="copy-subid" data-subid="' + escapeHtml(subId) + '" title="Copy submission ID for messages"><i class="fas fa-copy"></i></button>' : '') +
        '</td>' +
        '<td class="col-actions"><span class="row-actions">' +
          '<button class="btn-sm btn-rejudge" data-rejudge="' + escapeHtml(s._id) + '" title="Rejudge"><i class="fas fa-rotate"></i></button>' +
          '<button class="btn-sm btn-delete" data-delete="' + escapeHtml(s._id) + '" title="Delete"><i class="fas fa-trash"></i></button>' +
        '</span></td>' +
      '</tr>';
    });
    tbody.innerHTML = html;
    tbody.querySelectorAll('[data-rejudge]').forEach(btn => btn.addEventListener('click', () => rejudgeSubmission(btn.dataset.rejudge, btn)));
    tbody.querySelectorAll('[data-delete]').forEach(btn => btn.addEventListener('click', () => deleteSubmission(btn.dataset.delete, btn)));
    tbody.querySelectorAll('.copy-subid').forEach(btn => {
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
          if (window.DSHUI && DSHUI.toast) DSHUI.toast('Copy failed — id is ' + id, 'err');
        }
      });
    });
  }

  function getMaxVisiblePages() {
    const w = window.innerWidth;
    if (w < 400) return 5;
    if (w < 600) return 7;
    if (w < 900) return 9;
    return 10;
  }
  function computePageItems(current, total, maxVisible) {
    if (total <= maxVisible) return Array.from({ length: total }, (_, i) => i + 1);
    const inner = maxVisible - 2;
    const half = Math.floor(inner / 2);
    let start = Math.max(2, current - half);
    let end = Math.min(total - 1, start + inner - 1);
    start = Math.max(2, end - inner + 1);
    const items = [1];
    if (start > 2) items.push('…');
    for (let p = start; p <= end; p++) items.push(p);
    if (end < total - 1) items.push('…');
    items.push(total);
    return items;
  }

  function renderPagination(page, totalPages, total) {
    window.__lastPagination = { page, totalPages, total };
    const render = (container) => {
      if (!container) return;
      if (!totalPages || totalPages <= 1) {
        container.innerHTML = '<span class="page-info">' + total + ' submission' + (total !== 1 ? 's' : '') + '</span>';
        return;
      }
      const items = computePageItems(page, totalPages, getMaxVisiblePages());
      let html = '<ul class="pagination-list">';
      html += '<li class="page-item ' + (page <= 1 ? 'disabled' : '') + '"><span class="page-link arrow" ' + (page > 1 ? 'onclick="goToPage(' + (page - 1) + ')"' : '') + '>‹</span></li>';
      for (const it of items) {
        if (it === '…') html += '<li class="page-item ellipsis"><span class="page-link">…</span></li>';
        else if (it === page) html += '<li class="page-item active"><span class="page-link">' + it + '</span></li>';
        else html += '<li class="page-item"><span class="page-link" onclick="goToPage(' + it + ')">' + it + '</span></li>';
      }
      html += '<li class="page-item ' + (page >= totalPages ? 'disabled' : '') + '"><span class="page-link arrow" ' + (page < totalPages ? 'onclick="goToPage(' + (page + 1) + ')"' : '') + '>›</span></li>';
      html += '</ul><span class="page-info" style="margin-left:0.5rem;">' + total + ' submissions</span>';
      container.innerHTML = html;
    };
    render(document.getElementById('paginationTop'));
    render(document.getElementById('paginationBottom'));
  }

  window.goToPage = function (newPage) {
    if (newPage === state.page) return;
    state.page = newPage;
    updateURL();
    loadSubmissions();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  let _paginationResizeTimer = null;
  window.addEventListener('resize', () => {
    if (_paginationResizeTimer) clearTimeout(_paginationResizeTimer);
    _paginationResizeTimer = setTimeout(() => {
      const last = window.__lastPagination;
      if (last && document.getElementById('paginationTop')) renderPagination(last.page, last.totalPages, last.total);
    }, 200);
  });

  document.addEventListener('click', (e) => {
    const toggle = e.target.closest('.answer-toggle');
    if (!toggle || e.target.closest('a')) return;
    const expanded = toggle.dataset.expanded === 'true';
    toggle.dataset.expanded = expanded ? 'false' : 'true';
  });

  async function deleteSubmission(id, btn) {
    if (!confirm('Delete this submission? This cannot be undone.')) return;
    if (btn) btn.disabled = true;
    try {
      const result = await apiCall('/api/submissions?admin=1', 'DELETE', { submissionId: id });
      if (result.success) { showMessage('Deleted', 'success'); await loadSubmissions(); }
      else { showMessage(result.message || 'Delete failed', 'error'); if (btn) btn.disabled = false; }
    } catch (err) { showMessage('Error deleting', 'error'); if (btn) btn.disabled = false; }
  }

  async function rejudgeSubmission(id, btn) {
    if (btn) btn.disabled = true;
    try {
      const result = await apiCall('/api/submissions?admin=1', 'PUT', { submissionId: id });
      if (result.success) {
        let msg;
        if (result.systemError) msg = 'System Error';
        else if (result.score === 100) msg = 'Accepted';
        else if (result.score === 0) msg = 'Wrong Answer';
        else if (result.score !== undefined) msg = 'Partial Score (' + result.score + '%)';
        else msg = result.correct ? 'Accepted' : 'Wrong Answer';
        showMessage('Rejudged: ' + msg, 'success');
        await loadSubmissions();
      } else { showMessage(result.message || 'Error rejudging', 'error'); if (btn) btn.disabled = false; }
    } catch (err) { showMessage('Error rejudging', 'error'); if (btn) btn.disabled = false; }
  }

  function showMessage(msg, type) {
    const wrapper = mainContainer.querySelector('.submissions-wrapper') || mainContainer;
    const existing = wrapper.querySelector('.message');
    if (existing) existing.remove();
    const msgDiv = document.createElement('div');
    msgDiv.className = 'message';
    msgDiv.textContent = msg;
    msgDiv.style.color = type === 'error' ? 'var(--color-danger)' : 'var(--color-success)';
    wrapper.prepend(msgDiv);
    setTimeout(() => msgDiv.remove(), 3000);
  }

  renderLayout();
  loadSubmissions();
})();
