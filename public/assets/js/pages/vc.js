// assets/js/pages/vc.js — Virtual Participation 页面（/vc 与 /vc/:contestId）
// 内嵌题面 + 每题输入框/提交按钮 + 服务器计时 + 独立排行榜。
// 所有 active 期间的提交结果只显示 PD；真实成绩只在结算后由服务端返回。
(function () {
  'use strict';
  var root = document.getElementById('vcRoot');
  if (!root) return;

  var state = {
    contestId: null,
    data: null,
    mode: 'loading',       // list | idle | active
    submissions: [],
    serverOffset: 0,
    timer: null,
    deadlineTimer: null,
    poll: null,
    finishing: false,
    timeoutTriggered: false,
    submitting: {},
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
    });
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtClock(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h > 0 ? pad(h) + ':' : '') + pad(m) + ':' + pad(sec);
  }
  function fmtPenalty(ms) {
    var n = Number(ms) || 0;
    if (n < 60000) return (n / 1000).toFixed(1) + 's';
    var s = Math.floor(n / 1000);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h > 0 ? h + 'h ' : '') + m + 'm ' + pad(sec) + 's';
  }
  function fmtTime(iso) {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleString([], { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
    } catch (e) { return String(iso); }
  }
  function statusLabel(st) {
    if (st === null || st === undefined || st === '') return 'No submission';
    if (st === 'PD') return 'Pending';
    if (window.SubStatus) return window.SubStatus.label(st);
    return String(st);
  }
  function statusClass(st) {
    if (!st) return 'vc-muted';
    if (st === 'AC') return 'ac';
    if (st === 'PD') return 'pd';
    return 'bad';
  }

  async function api(url, opts) {
    opts = opts || {};
    var init = {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      cache: 'no-store',
    };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
    var res = await fetch(url, init);
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      var err = new Error((data && data.message) || ('HTTP ' + res.status));
      err.status = res.status;
      err.data = data || {};
      throw err;
    }
    return data || {};
  }

  // ── KaTeX / 题面 ──
  function waitKatex() {
    return new Promise(function (resolve) {
      function ready() { return typeof window.renderMathInElement === 'function' && typeof window.katex !== 'undefined'; }
      if (ready()) return resolve(true);
      var tries = 0;
      var iv = setInterval(function () {
        if (ready()) { clearInterval(iv); resolve(true); }
        else if (++tries > 100) { clearInterval(iv); resolve(false); }
      }, 100);
    });
  }
  function sanitizeStatement(html) {
    var raw = String(html || '');
    if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
      return window.DOMPurify.sanitize(raw, {
        FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'style'],
        FORBID_ATTR: [/^on/i, 'srcdoc', 'formaction'],
        ALLOW_DATA_ATTR: true,
      });
    }
    var div = document.createElement('div');
    div.textContent = raw;
    return div.innerHTML;
  }
  function renderMathIn(el) {
    if (!el || typeof window.renderMathInElement !== 'function') return;
    try {
      window.renderMathInElement(el, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '\\[', right: '\\]', display: true },
          { left: '\\(', right: '\\)', display: false },
          { left: '$', right: '$', display: false },
        ],
        throwOnError: false,
        errorColor: '#cc0000',
        ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option'],
      });
    } catch (e) { /* ignore */ }
  }
  function kickMath() {
    waitKatex().then(function (ok) {
      if (!ok) return;
      var nodes = root.querySelectorAll('.vc-statement');
      for (var i = 0; i < nodes.length; i++) {
        if (!nodes[i].getAttribute('data-math-done')) {
          nodes[i].setAttribute('data-math-done', '1');
          renderMathIn(nodes[i]);
        }
      }
    });
  }

  // ── 计时（服务器时钟校正） ──
  function stopTimer() {
    if (state.timer) { clearInterval(state.timer); state.timer = null; }
  }
  function startTimer(deadlineAt, serverNow) {
    stopTimer();
    state.serverOffset = new Date(serverNow).getTime() - Date.now();
    var deadline = new Date(deadlineAt).getTime();
    // Shared cross-page timer: any page/tab reaches the deadline, reloads once, and lets the
    // server finalize the attempt lazily. Server accepts submissions for a 2s deadline grace.
    if (window.MojVirtualTimer && state.data && state.data.attempt) {
      window.MojVirtualTimer.armTimer({
        attemptId: state.data.attempt.attemptId,
        contestId: state.data.attempt.contestId,
        deadlineAt: deadlineAt,
        serverNow: serverNow,
      });
    }
    function tick() {
      var timerEl = document.getElementById('vcTimer');
      var barEl = document.getElementById('vcProgress');
      if (!timerEl) return;
      var left = deadline - (Date.now() + state.serverOffset);
      timerEl.textContent = left > 0 ? fmtClock(left) : '00:00';
      if (left <= 0) timerEl.classList.add('urgent');
      if (barEl) {
        var total = new Date(state.data.attempt.deadlineAt).getTime() - new Date(state.data.attempt.startedAt).getTime();
        var remainPct = total > 0 ? Math.max(0, Math.min(100, (left / total) * 100)) : 0;
        barEl.style.width = remainPct + '%';
      }
      if (left <= 0 && !state.timeoutTriggered) {
        state.timeoutTriggered = true;
        var aid = state.data && state.data.attempt && state.data.attempt.attemptId;
        // When the localStorage global timer is armed, it owns the reload (at deadline + grace).
        // Keep refreshAfterDeadline only as a fallback when localStorage/timers are unavailable.
        if (window.MojVirtualTimer && aid && window.MojVirtualTimer.isArmedFor(aid)) return;
        refreshAfterDeadline();
      }
    }
    tick();
    state.timer = setInterval(tick, 500);
  }
  async function refreshAfterDeadline() {
    try {
      var attemptId = state.data && state.data.attempt && state.data.attempt.attemptId;
      if (!attemptId) return;
      var d = await api('/api/virtual-contest?action=attempt&attemptId=' + encodeURIComponent(attemptId));
      if (d.attempt && (d.attempt.status === 'finished' || d.attempt.status === 'expired')) {
        if (window.MojVirtualTimer) window.MojVirtualTimer.clear(attemptId);
        await loadPage();
      } else if (d.attempt && d.attempt.status === 'finishing') {
        setTimeout(refreshAfterDeadline, 1500);
      } else {
        state.timeoutTriggered = false; // 服务器时钟与本地有偏差时再来一次
      }
    } catch (e) { /* 忽略，下次轮询再试 */ }
  }

  // ── 排行榜 ──
  function fmtElapsedCell(ms) {
    return (ms === null || ms === undefined) ? '—' : fmtPenalty(ms);
  }
  function boardDetailHtml(r, finalized) {
    if (!finalized) {
      var lprobs = r.problems || [];
      if (!lprobs.length) return '<div class="vc-muted">No problem details.</div>';
      var totalSubs = Number(r.submissionCount) || 0;
      var lout = '<div class="vc-muted" style="margin-bottom:6px;">' + totalSubs + ' submission' + (totalSubs === 1 ? '' : 's') + ' · last submission ' + (r.lastSubmitAt ? esc(fmtTime(r.lastSubmitAt)) : '—') + '</div><ul class="vc-detail-list">';
      for (var j = 0; j < lprobs.length; j++) {
        var lp = lprobs[j];
        var n = Number(lp.submissions) || 0;
        lout += '<li><span class="vc-detail-idx">#' + esc(lp.index) + '</span>' +
          '<span class="vc-detail-name">' + esc(lp.name || lp.problemId) + '</span>' +
          '<span class="vc-pill">' + n + ' submission' + (n === 1 ? '' : 's') + '</span>' +
          '<span class="vc-muted">time ' + (lp.lastSubmitAt ? esc(fmtTime(lp.lastSubmitAt)) : '—') + '</span></li>';
      }
      return lout + '</ul>';
    }
    var probs = r.problems || [];
    if (!probs.length) return '<div class="vc-muted">No problem details.</div>';
    var out = '<ul class="vc-detail-list">';
    for (var k = 0; k < probs.length; k++) {
      var p = probs[k];
      out += '<li><span class="vc-detail-idx">#' + esc(p.index) + '</span>' +
        '<span class="vc-detail-name">' + esc(p.name || p.problemId) + '</span>' +
        '<span class="vc-pill ' + statusClass(p.status) + '">' + esc(statusLabel(p.status)) + '</span>' +
        '<span class="vc-muted">time ' + esc(fmtElapsedCell(p.elapsedMs)) + '</span></li>';
    }
    return out + '</ul>';
  }
  function boardRows(rows, finalized) {
    var html = '';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var avatar = r.pfp ? '<img class="vc-avatar" src="' + esc(r.pfp) + '" alt="">' : '';
      var name = '<span class="vc-caret" aria-hidden="true">▾</span>' + avatar + esc(r.displayName || r.username) + (r.username && r.displayName && r.displayName !== r.username ? ' <span class="vc-muted">@' + esc(r.username) + '</span>' : '');
      var pb = r.isPersonalBest ? '<span class="vc-badge-pb">PB</span>' : '';
      var rid = String(r.attemptId || ((finalized ? 'f' : 'p') + i));
      var rowClass = finalized ? ('vc-board-row' + (r.isPersonalBest ? ' pb' : '')) : 'vc-board-row pending';
      html += '<tr class="' + rowClass + '" data-vc-toggle="' + esc(rid) + '" tabindex="0" role="button" aria-expanded="false">';
      if (finalized) {
        html += '<td>' + (i + 1) + '</td>' +
          '<td>' + name + pb + '</td>' +
          '<td title="' + esc(r.startedAt) + '">' + fmtTime(r.startedAt) + '</td>' +
          '<td title="' + esc(r.finishedAt) + '">' + fmtTime(r.finishedAt) + '</td>' +
          '<td>' + (r.status === 'expired' ? 'Expired (timeout)' : 'Finished') + '</td>' +
          '<td>' + (Number(r.score) || 0) + '</td>' +
          '<td>' + fmtPenalty(r.penaltyMs) + '</td>' +
          '<td>' + (Number(r.solvedCount) || 0) + '/' + (r.totalProblems || 0) + '</td>';
      } else {
        html += '<td>—</td>' +
          '<td>' + name + '</td>' +
          '<td title="' + esc(r.startedAt) + '">' + fmtTime(r.startedAt) + '</td>' +
          '<td>—</td>' +
          '<td><span class="vc-pill pd">In Progress · PD</span></td>' +
          '<td>—</td><td>—</td><td>—</td>';
      }
      html += '</tr>';
      html += '<tr class="vc-board-detail" data-detail-for="' + esc(rid) + '" hidden><td colspan="8">' +
        boardDetailHtml(r, finalized) + '</td></tr>';
    }
    return html;
  }
  function boardHtml(lb) {
    if (!lb || ((lb.finalized || []).length === 0 && (lb.inProgress || []).length === 0)) {
      return '<div class="vc-muted">No attempts yet. Every attempt is kept here, including empty ones.</div>';
    }
    var html = '<div class="vc-table-wrap"><table class="vc-board"><thead><tr>' +
      '<th>#</th><th>User</th><th>Started</th><th>Finished</th><th>Status</th><th>Score</th><th>Penalty</th><th>Solved</th>' +
      '</tr></thead><tbody>';
    if ((lb.finalized || []).length) html += boardRows(lb.finalized, true);
    if ((lb.inProgress || []).length) {
      html += '<tr><td colspan="8" class="vc-muted" style="padding-top:12px;">In progress (not yet finalized — no score is shown)</td></tr>';
      html += boardRows(lb.inProgress, false);
    }
    html += '</tbody></table></div>';
    html += '<div class="vc-muted" style="margin-top:8px;">Ranking: score DESC, penalty ASC (only AC problems count; last submission per problem), then finish time ASC, then username ASC. <strong>PB</strong> marks your personal best. Empty attempts stay on the board.</div>';
    return html;
  }
  function renderBoardInto(id, lb) {
    var el = document.getElementById(id);
    if (el) el.innerHTML = boardHtml(lb);
  }

  function toggleBoardRow(tr) {
    var id = tr.getAttribute('data-vc-toggle');
    var table = tr.closest('table');
    if (!table) return;
    var rows = table.querySelectorAll('tr[data-detail-for]');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].getAttribute('data-detail-for') !== id) continue;
      var open = rows[i].hidden;
      rows[i].hidden = !open;
      tr.classList.toggle('open', open);
      tr.setAttribute('aria-expanded', open ? 'true' : 'false');
      break;
    }
  }
  function installBoardToggles() {
    root.addEventListener('click', function (ev) {
      var tr = ev.target && ev.target.closest ? ev.target.closest('tr[data-vc-toggle]') : null;
      if (tr) toggleBoardRow(tr);
    });
    root.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      var tr = ev.target && ev.target.closest ? ev.target.closest('tr[data-vc-toggle]') : null;
      if (!tr) return;
      ev.preventDefault();
      toggleBoardRow(tr);
    });
  }

  // ── 渲染 ──
  function renderHeader(contest) {
    var html = '<div class="vc-card">' +
      '<div class="vc-title">⏱ ' + esc(contest.name) + ' <span class="vc-pill">Virtual</span></div>' +
      '<div class="vc-sub">' + Number(contest.duration) + ' min · ' + Number(contest.problemCount) + ' problems · 100 points each · no partial score</div>';
    if (contest.description) {
      html += '<div style="margin-top:8px;white-space:pre-wrap;">' + esc(contest.description) + '</div>';
    }
    html += '<div class="vc-muted" style="margin-top:8px;">Rules: you can start at any time, finish early at any time, and retry as many times as you like. While active, all submissions are Pending (PD) and nothing else on the site can be opened. Your certified score counts the <strong>last</strong> submission of each problem (AC = 100, anything else = 0); penalty only counts certified AC problems (time of that last submission − your start time). Attempts are kept forever, including empty ones.</div>';
    html += '</div>';
    return html;
  }

  function subsListHtml(pid) {
    var list = (state.submissions || []).filter(function (s) { return String(s.problemId) === String(pid); });
    list.sort(function (a, b) { return new Date(a.timestamp) - new Date(b.timestamp); });
    if (!list.length) return '<li class="vc-muted" style="background:none;">No submissions yet for this problem.</li>';
    return list.map(function (s) {
      return '<li><span class="vc-pill ' + statusClass(s.status) + '">' + esc(statusLabel(s.status)) + '</span>' +
        '<span class="vc-muted" title="' + esc(s.timestamp) + '">' + fmtTime(s.timestamp) + '</span>' +
        '<span>answer: <code>' + esc(s.answer) + '</code></span>' +
        '<span class="vc-muted">' + esc(s.subid) + '</span></li>';
    }).join('');
  }
  function refreshSubsLists() {
    var lists = root.querySelectorAll('.vc-subs');
    for (var i = 0; i < lists.length; i++) {
      var pid = lists[i].getAttribute('data-pid');
      lists[i].innerHTML = subsListHtml(pid);
    }
  }

  function renderActive() {
    var a = state.data.attempt;
    state.submissions = state.submissions || [];
    var html = renderHeader(state.data.contest);
    html += '<div class="vc-card" id="vcTimerCard">' +
      '<div class="vc-row" style="justify-content:space-between;">' +
      '<div><div class="vc-muted">Time remaining (server clock)</div><div class="vc-timer" id="vcTimer">--:--</div></div>' +
      '<div class="vc-row"><span class="vc-pill pd">VIRTUAL · IN PROGRESS</span>' +
      '<button class="vc-btn danger" id="vcFinishBtn" type="button">Finish Attempt</button></div>' +
      '</div>' +
      '<div class="vc-progress" style="margin-top:8px;"><div id="vcProgress"></div></div>' +
      '<div class="vc-muted" style="margin-top:8px;">Started ' + esc(fmtTime(a.startedAt)) + ' · Deadline ' + esc(fmtTime(a.deadlineAt)) + ' · All submissions stay PD until you finish or time runs out.</div>' +
      '</div>';
    var problems = a.problems || [];
    for (var i = 0; i < problems.length; i++) {
      var p = problems[i];
      html += '<div class="vc-card vc-problem" data-pid="' + esc(p.problemId) + '">' +
        '<div class="vc-problem-head"><span class="vc-pill">#' + esc(p.index) + '</span>' +
        '<span class="vc-problem-title">' + esc(p.name || p.problemId) + '</span>' +
        '<span class="vc-muted">' + esc(p.problemId) + '</span></div>' +
        '<div class="vc-statement">' + sanitizeStatement(p.statement) + '</div>' +
        '<div class="vc-answer-row">' +
        '<input type="text" class="vc-answer" data-pid="' + esc(p.problemId) + '" placeholder="Answer (numerical or characters unless otherwise mentioned)" autocomplete="off" spellcheck="false" maxlength="500">' +
        '<button class="vc-btn primary vc-submit" type="button" data-pid="' + esc(p.problemId) + '">Submit</button>' +
        '</div>' +
        '<div class="vc-muted">Answer format: numerical or characters unless otherwise mentioned. Submitting returns only <strong>PD</strong> (Pending) — no feedback. The last submission of each problem is the one certified.</div>' +
        '<ul class="vc-subs" data-pid="' + esc(p.problemId) + '">' + subsListHtml(p.problemId) + '</ul>' +
        '</div>';
    }
    html += '<div class="vc-card"><div class="vc-title" style="font-size:1.15rem;">Leaderboard</div><div id="vcBoard">' + boardHtml(state.data.leaderboard) + '</div></div>';
    root.innerHTML = html;

    document.getElementById('vcFinishBtn').addEventListener('click', finishAttempt);
    var buttons = root.querySelectorAll('.vc-submit');
    for (var b = 0; b < buttons.length; b++) {
      buttons[b].addEventListener('click', function (ev) { submitAnswer(ev.currentTarget.getAttribute('data-pid')); });
    }
    var inputs = root.querySelectorAll('.vc-answer');
    for (var k = 0; k < inputs.length; k++) {
      inputs[k].addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); submitAnswer(ev.currentTarget.getAttribute('data-pid')); }
      });
    }
    startTimer(a.deadlineAt, state.data.serverNow);
    kickMath();
  }

  function renderIdle() {
    var data = state.data;
    stopTimer();
    // Finished/expired/no active attempt for this contest: drop a stale timer for this contest only.
    if (window.MojVirtualTimer) {
      var pendingTimer = window.MojVirtualTimer.read && window.MojVirtualTimer.read();
      if (pendingTimer && String(pendingTimer.contestId) === String(state.contestId)) window.MojVirtualTimer.clear();
    }
    var html = renderHeader(data.contest);
    html += '<div class="vc-card">' +
      '<div class="vc-row" style="justify-content:space-between;">' +
      '<div><div class="vc-problem-title">Ready when you are</div>' +
      '<div class="vc-muted">The timer starts only when you click Start (server time). Refresh, closing the tab or switching devices does not pause it.</div></div>' +
      (data.contest.published
        ? '<button class="vc-btn primary" id="vcStartBtn" type="button"><i class="fas fa-play"></i> Start Virtual Contest</button>'
        : '<span class="vc-pill pd">Draft — not published</span>') +
      '</div></div>';

    var attempts = data.myAttempts || [];
    if (attempts.length) {
      var latest = attempts[0];
      if (latest.status === 'finished' || latest.status === 'expired') {
        html += '<div class="vc-card"><div class="vc-problem-title">Your latest result</div>' +
          '<div class="vc-row" style="margin-top:6px;"><span class="vc-pill ac">Score ' + (Number(latest.score) || 0) + ' / ' + (100 * (latest.totalProblems || 0)) + '</span>' +
          '<span class="vc-pill">Penalty ' + fmtPenalty(latest.penaltyMs) + '</span>' +
          '<span class="vc-pill">Solved ' + (Number(latest.solvedCount) || 0) + '/' + (latest.totalProblems || 0) + '</span>' +
          '<span class="vc-pill">' + (latest.status === 'expired' ? 'Expired (timeout)' : 'Finished by you') + '</span></div>';
        var cert = latest.certified || [];
        if (cert.length) {
          html += '<ul class="vc-subs" style="margin-top:10px;">';
          for (var i = 0; i < cert.length; i++) {
            var c = cert[i];
            html += '<li><span class="vc-muted">#' + (i + 1) + '</span><span>' + esc(c.problemId) + '</span>' +
              '<span class="vc-pill ' + statusClass(c.status) + '">' + esc(statusLabel(c.status)) + '</span>' +
              '<span>score ' + (Number(c.score) || 0) + '</span>' +
              (c.elapsedMs !== null && c.elapsedMs !== undefined ? '<span class="vc-muted">elapsed ' + fmtPenalty(c.elapsedMs) + '</span>' : '') +
              '</li>';
          }
          html += '</ul>';
        }
        html += '<div class="vc-muted" style="margin-top:8px;">Started ' + esc(fmtTime(latest.startedAt)) + ' · Finished ' + esc(fmtTime(latest.finishedAt)) + '</div></div>';
      }
    }

    var history = attempts.map(function (a) {
      return '<tr><td>' + esc(fmtTime(a.startedAt)) + '</td><td>' + (a.status === 'expired' ? 'Expired' : 'Finished') + '</td>' +
        '<td>' + (Number(a.score) || 0) + '</td><td>' + fmtPenalty(a.penaltyMs) + '</td><td>' + (Number(a.solvedCount) || 0) + '/' + (a.totalProblems || 0) + '</td></tr>';
    }).join('');
    if (history) {
      html += '<div class="vc-card"><div class="vc-problem-title">Your attempts in this contest (' + attempts.length + ')</div>' +
        '<div class="vc-table-wrap"><table class="vc-board"><thead><tr><th>Started</th><th>Status</th><th>Score</th><th>Penalty</th><th>Solved</th></tr></thead><tbody>' + history + '</tbody></table></div></div>';
    }

    html += '<div class="vc-card"><div class="vc-title" style="font-size:1.15rem;">Leaderboard</div><div id="vcBoard">' + boardHtml(data.leaderboard) + '</div></div>';
    root.innerHTML = html;
    var btn = document.getElementById('vcStartBtn');
    if (btn) btn.addEventListener('click', startAttempt);
    kickMath();
  }

  // ── 动作 ──
  async function startAttempt() {
    var btn = document.getElementById('vcStartBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Starting…'; }
    try {
      var r = await api('/api/virtual-contest?action=start', { method: 'POST', body: { contestId: state.contestId } });
      if (r && r.success) { await loadPage(); return; }
    } catch (e) {
      if (e.status === 409 && e.data && e.data.activeContestId != null) {
        location.replace('/vc/' + encodeURIComponent(e.data.activeContestId));
        return;
      }
      alert((e && e.message) || 'Could not start');
    }
    if (btn) { btn.disabled = false; btn.textContent = 'Start Virtual Contest'; }
  }

  async function submitAnswer(pid) {
    if (state.submitting[pid]) return;
    var input = root.querySelector('.vc-answer[data-pid="' + String(pid).replace(/"/g, '\\"') + '"]');
    var btn = root.querySelector('.vc-submit[data-pid="' + String(pid).replace(/"/g, '\\"') + '"]');
    var answer = input ? input.value : '';
    if (!answer.trim()) { if (input) input.focus(); return; }
    state.submitting[pid] = true;
    if (btn) { btn.disabled = true; btn.textContent = 'Submitting…'; }
    var key = '';
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') key = window.crypto.randomUUID();
      else key = 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    } catch (e) { key = 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
    try {
      var attemptId = state.data.attempt.attemptId;
      var r = await api('/api/virtual-contest?action=submit', {
        method: 'POST', body: { attemptId: attemptId, problemId: String(pid), answer: answer, clientKey: key },
      });
      state.submissions.push({
        subid: r.subid, problemId: String(pid), answer: answer, timestamp: r.receivedAt,
        status: 'PD', pending: true, elapsedMs: null,
      });
      if (input) input.value = '';
      refreshSubsLists();
    } catch (e) {
      if (e.status === 409) {
        // 已过期/已结束/结算中：刷新页面状态
        await loadPage();
      } else {
        alert((e && e.message) || 'Submission failed');
      }
    } finally {
      state.submitting[pid] = false;
      if (btn) { btn.disabled = false; btn.textContent = 'Submit'; }
    }
  }

  // ── 本轮收获卡片（Finish Attempt 后显示）──
  function showRewardCard(attempt) {
    if (!attempt) return;
    var old = document.getElementById('vcRewardOverlay');
    if (old && old.parentNode) old.parentNode.removeChild(old);
    var base = Number(attempt.acRewardTokens) || 0;
    var extra = Number(attempt.rewardTokens) || 0;
    var total = base + extra;
    var solved = Number(attempt.solvedCount) || 0;
    var totalP = Number(attempt.totalProblems) || 0;
    var score = Number(attempt.score) || 0;
    var cert = attempt.certified || [];
    var probs = attempt.problems || [];
    var nameById = {};
    for (var i = 0; i < probs.length; i++) nameById[String(probs[i].problemId)] = probs[i].name || '';
    var rows = '';
    for (var k = 0; k < cert.length; k++) {
      var c = cert[k];
      var t = (c.elapsedMs !== null && c.elapsedMs !== undefined) ? fmtPenalty(c.elapsedMs) : '—';
      rows += '<li><span class="vc-detail-idx">#' + (k + 1) + '</span>' +
        '<span class="vc-detail-name">' + esc(nameById[String(c.problemId)] || c.problemId) + '</span>' +
        '<span class="vc-pill ' + statusClass(c.status) + '">' + esc(statusLabel(c.status)) + '</span>' +
        '<span class="vc-muted">' + esc(t) + '</span></li>';
    }
    var overlay = document.createElement('div');
    overlay.id = 'vcRewardOverlay';
    overlay.className = 'vc-reward-overlay';
    overlay.innerHTML = '<div class="vc-reward-card" role="dialog" aria-modal="true" aria-labelledby="vcRewardTitle">' +
      '<div class="vc-reward-head"><div class="vc-reward-title" id="vcRewardTitle">Attempt Complete</div>' +
        '<div class="vc-muted">' + (attempt.status === 'expired' ? 'Expired (timeout)' : 'Finished by you') + '</div></div>' +
      '<div class="vc-reward-stats">' +
        '<div class="vc-reward-stat"><div class="vc-muted">Score</div><div class="vc-reward-num">' + score + ' / ' + (100 * totalP) + '</div></div>' +
        '<div class="vc-reward-stat"><div class="vc-muted">Solved</div><div class="vc-reward-num">' + solved + ' / ' + totalP + '</div></div>' +
        '<div class="vc-reward-stat"><div class="vc-muted">Penalty</div><div class="vc-reward-num">' + fmtPenalty(attempt.penaltyMs) + '</div></div>' +
      '</div>' +
      '<div class="vc-reward-section"><div class="vc-reward-sub">This round\'s rewards</div>' +
        '<ul class="vc-reward-lines">' +
          '<li><span>Problem rewards (first AC)</span><b>+' + base.toLocaleString() + '</b></li>' +
          '<li><span>First-participation bonus</span><b>+' + extra.toLocaleString() + '</b></li>' +
          '<li class="vc-reward-total"><span>Total</span><b>+' + total.toLocaleString() + ' tokens</b></li>' +
        '</ul>' +
      '</div>' +
      '<div class="vc-reward-section"><div class="vc-reward-sub">Problem results</div>' +
        '<ul class="vc-detail-list">' + (rows || '<li class="vc-muted">No problems</li>') + '</ul></div>' +
      '<button type="button" class="vc-btn primary vc-reward-close">Continue</button>' +
    '</div>';
    document.body.appendChild(overlay);
    function close() {
      if (overlay.parentNode) overlay.parentNode.removeChild(overlay);
      document.removeEventListener('keydown', onKey);
    }
    function onKey(ev) { if (ev.key === 'Escape') close(); }
    overlay.querySelector('.vc-reward-close').addEventListener('click', close);
    overlay.addEventListener('click', function (ev) { if (ev.target === overlay) close(); });
    document.addEventListener('keydown', onKey);
    var btn = overlay.querySelector('.vc-reward-close');
    if (btn) btn.focus();
  }
  async function finishAttempt() {
    if (state.finishing) return;
    if (!confirm('Finish and submit your attempt for final judging? This cannot be undone.')) return;
    state.finishing = true;
    var btn = document.getElementById('vcFinishBtn');
    if (btn) { btn.disabled = true; btn.textContent = 'Finalizing…'; }
    var attemptId = state.data.attempt.attemptId;
    stopTimer();
    if (window.MojVirtualTimer) window.MojVirtualTimer.clear(attemptId);
    try {
      var r = await api('/api/virtual-contest?action=finish', { method: 'POST', body: { attemptId: attemptId } });
      if (r && r.pending) {
        await pollUntilFinal(attemptId);
        return;
      }
      state.finishing = false;
      await loadPage();
      showRewardCard(r.attempt);
    } catch (e) {
      state.finishing = false;
      alert((e && e.message) || 'Finish failed');
      await loadPage();
    }
  }
  async function pollUntilFinal(attemptId) {
    for (var i = 0; i < 40; i++) {
      await new Promise(function (r) { setTimeout(r, 1500); });
      try {
        var d = await api('/api/virtual-contest?action=attempt&attemptId=' + encodeURIComponent(attemptId));
        if (d.attempt && (d.attempt.status === 'finished' || d.attempt.status === 'expired')) {
          state.finishing = false;
          await loadPage();
          showRewardCard(d.attempt);
          return;
        }
      } catch (e) { /* retry */ }
    }
    state.finishing = false;
    await loadPage();
  }

  // ── 数据加载 ──
  async function loadPage() {
    try {
      var d = await api('/api/virtual-contest?action=page&contestId=' + encodeURIComponent(state.contestId));
      state.data = d;
      state.timeoutTriggered = false;
      state.finishing = false;
      if (d.attempt) {
        state.mode = 'active';
        // 取回本次 active attempt 的 PD 提交（不泄露真实状态）
        var att = await api('/api/virtual-contest?action=attempt&attemptId=' + encodeURIComponent(d.attempt.attemptId));
        state.submissions = att.submissions || [];
        state.data.attempt = d.attempt;
        renderActive();
      } else {
        state.mode = 'idle';
        renderIdle();
      }
    } catch (e) {
      if (e.status === 403 && e.data && e.data.activeContestId != null) {
        location.replace('/vc/' + encodeURIComponent(e.data.activeContestId));
        return;
      }
      if (e.status === 401) { location.replace('/login'); return; }
      root.innerHTML = '<div class="vc-card"><div class="vc-title">Virtual Contest</div><div>' + esc(e.message || 'Failed to load') + '</div></div>';
    }
  }

  async function loadList() {
    state.mode = 'list';
    try {
      var d = await api('/api/virtual-contest?action=list');
      if (d.active && d.active.contestId != null) {
        location.replace('/vc/' + encodeURIComponent(d.active.contestId));
        return;
      }
      var html = '<div class="vc-card"><div class="vc-title">⏱ Virtual Contests</div>' +
        '<div class="vc-muted">Self-paced contests. Start whenever you like; all attempts are kept on the leaderboard.</div></div>';
      var list = d.contests || [];
      if (!list.length) {
        html += '<div class="vc-card vc-muted">No virtual contests have been published yet.</div>';
      } else {
        html += '<div class="vc-card">';
        for (var i = 0; i < list.length; i++) {
          var c = list[i];
          html += '<div class="vc-contest-item"><div><div class="vc-problem-title">' + esc(c.name) + '</div>' +
            '<div class="vc-muted">' + Number(c.duration) + ' min · ' + Number(c.problemCount) + ' problems' + (c.description ? ' · ' + esc(c.description).slice(0, 160) : '') + '</div></div>' +
            '<a class="vc-btn primary" href="/vc/' + encodeURIComponent(c.id) + '">Open</a></div>';
        }
        html += '</div>';
      }
      root.innerHTML = html;
    } catch (e) {
      root.innerHTML = '<div class="vc-card">' + esc(e.message || 'Failed to load') + '</div>';
    }
  }

  // 后台轮询：每 20 秒确认一次（超时后服务端惰性结算）
  state.poll = setInterval(function () {
    if (state.mode !== 'active' || state.finishing) return;
    var attemptId = state.data && state.data.attempt && state.data.attempt.attemptId;
    if (!attemptId) return;
    api('/api/virtual-contest?action=attempt&attemptId=' + encodeURIComponent(attemptId)).then(function (d) {
      if (d.attempt && (d.attempt.status === 'finished' || d.attempt.status === 'expired')) {
        loadPage();
      } else if (d.submissions && state.mode === 'active') {
        // 只更新 PD 列表；不覆盖用户正在输入的题面
        var changed = false;
        if ((d.submissions || []).length !== (state.submissions || []).length) changed = true;
        if (changed) { state.submissions = d.submissions; refreshSubsLists(); }
      }
    }).catch(function () {});
  }, 20000);

  installBoardToggles();

  // ── 入口 ──
  var m = /^\/vc\/([^/]+)\/?$/.exec(location.pathname);
  if (m) {
    try { state.contestId = decodeURIComponent(m[1]); } catch (e) { state.contestId = m[1]; }
    loadPage();
  } else {
    loadList();
  }
})();
