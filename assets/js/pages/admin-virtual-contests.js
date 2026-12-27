// assets/js/pages/admin-virtual-contests.js — 管理员 Virtual Contest 管理页
(function () {
  'use strict';
  var root = document.getElementById('vcwRoot');
  if (!root) return;
  var user = (typeof getCurrentUser === 'function') ? getCurrentUser() : null;
  if (!user || (user.role !== 'admin' && user.role !== 'root')) {
    location.replace('/index.html');
    return;
  }

  var state = { contests: [], editing: null, attempts: null, lastValidation: null };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
    });
  }
  function fmtTime(iso) {
    if (!iso) return '—';
    try { return new Date(iso).toLocaleString(); } catch (e) { return String(iso); }
  }
  async function api(url, opts) {
    opts = opts || {};
    var init = {
      method: opts.method || 'GET', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }, cache: 'no-store',
    };
    if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
    var res = await fetch(url, init);
    var data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      var err = new Error((data && data.message) || ('HTTP ' + res.status));
      err.status = res.status; err.data = data || {};
      throw err;
    }
    return data || {};
  }

  function skeleton() {
    root.innerHTML = '' +
      '<div class="vcw-card"><div class="vcw-row" style="justify-content:space-between;"><div class="vcw-h" style="margin:0;">Virtual Contests (Admin)</div>' +
      '<button id="vcwNew" class="primary" type="button"><i class="fas fa-plus"></i> New Virtual Contest</button></div>' +
      '<div id="vcwList" class="vcw-list" style="margin-top:10px;"></div></div>' +
      '<div class="vcw-card"><div class="vcw-h">Editor</div><div id="vcwEditor"><div class="vcw-muted">Select a contest or create a new one.</div></div></div>' +
      '<div class="vcw-card" id="vcwAttemptsCard" style="display:none;"><div class="vcw-h">Attempts</div><div id="vcwAttempts"></div></div>';
    document.getElementById('vcwNew').addEventListener('click', function () { openEditor(null); });
  }

  function renderList() {
    var el = document.getElementById('vcwList');
    if (!state.contests.length) { el.innerHTML = '<div class="vcw-muted">No virtual contests yet.</div>'; return; }
    el.innerHTML = state.contests.map(function (c) {
      return '<div class="vcw-item">' +
        '<div class="grow"><strong>#' + esc(c.id) + ' ' + esc(c.name) + '</strong> ' +
        (c.published ? '<span class="vcw-pill ok">published</span>' : '<span class="vcw-pill muted">draft</span>') +
        '<div class="vcw-muted">' + Number(c.duration) + ' min · ' + (c.problems ? c.problems.length : 0) + ' problems · ' +
        (c.attemptCount || 0) + ' attempts (' + (c.activeCount || 0) + ' live)</div></div>' +
        '<button type="button" data-act="edit" data-id="' + esc(c.id) + '">Edit</button>' +
        '<button type="button" data-act="attempts" data-id="' + esc(c.id) + '">Attempts</button>' +
        '<button type="button" data-act="toggle" data-id="' + esc(c.id) + '">' + (c.published ? 'Unpublish' : 'Publish') + '</button>' +
        '<button type="button" class="danger" data-act="delete" data-id="' + esc(c.id) + '">Delete</button>' +
        '</div>';
    }).join('');
    el.querySelectorAll('button[data-act]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var id = Number(btn.getAttribute('data-id'));
        var act = btn.getAttribute('data-act');
        try {
          if (act === 'edit') {
            var d = await api('/api/virtual-contest-admin?action=get&id=' + id);
            openEditor(d.contest);
            if (d.validation) showValidation(d.validation);
          } else if (act === 'attempts') {
            await loadAttempts(id);
          } else if (act === 'toggle') {
            var c = state.contests.find(function (x) { return x.id === id; });
            await api('/api/virtual-contest-admin?action=' + (c && c.published ? 'unpublish' : 'publish'), { method: 'POST', body: { id: id } });
            await reload();
          } else if (act === 'delete') {
            if (!confirm('Delete virtual contest #' + id + '? Historical attempts are kept; active attempts must finish first.')) return;
            await api('/api/virtual-contest-admin?action=delete', { method: 'POST', body: { id: id } });
            if (state.editing && state.editing.id === id) openEditor(null);
            await reload();
          }
        } catch (e) {
          alert(e.message || 'Action failed');
          if (e.data && e.data.validation) showValidation({ ok: false, results: e.data.validation.results || [], errors: e.data.validation.errors || [] });
        }
      });
    });
  }

  async function reload() {
    var d = await api('/api/virtual-contest-admin?action=list');
    state.contests = d.contests || [];
    renderList();
  }

  function openEditor(contest) {
    var c = contest ? JSON.parse(JSON.stringify(contest)) : {
      id: null, name: '', description: '', duration: 60, problems: [], published: false,
    };
    c.problems = (c.problems || []).map(function (p) {
      return typeof p === 'string' ? { problemId: p, evalType: 'numeric' } : { problemId: String(p.problemId), evalType: p.evalType || 'numeric' };
    });
    state.editing = c;
    state.lastValidation = null;
    var el = document.getElementById('vcwEditor');
    el.innerHTML = '' +
      '<div class="vcw-row"><label>Name</label><input type="text" id="vcwName" maxlength="120" value="' + esc(c.name) + '"></div>' +
      '<div class="vcw-row"><label>Duration (min)</label><input type="number" id="vcwDuration" min="1" step="1" value="' + esc(c.duration) + '"></div>' +
      '<div class="vcw-row"><label>Description</label></div><textarea id="vcwDesc" maxlength="4000">' + esc(c.description || '') + '</textarea>' +
      '<div class="vcw-row"><label>Problems</label><span class="vcw-muted">Only pure-text numeric auto-judged problems whose <code>ans</code> is numeric are allowed (image / steps / custom logic are rejected). Start freezes a snapshot; later edits do not affect active attempts.</span></div>' +
      '<div class="vcw-row"><input type="text" id="vcwSearch" placeholder="Search problems by id or name…"><button type="button" id="vcwSearchBtn">Search</button></div>' +
      '<div id="vcwSearchResults" class="vcw-list"></div>' +
      '<div class="vcw-row" style="margin-top:10px;"><label>Selected</label><span class="vcw-muted" id="vcwSelectedCount"></span></div>' +
      '<div id="vcwSelected" class="vcw-list"></div>' +
      '<div class="vcw-row" style="margin-top:10px;">' +
      '<button type="button" id="vcwValidate">Validate Answers</button>' +
      '<button type="button" id="vcwSave" class="primary">' + (c.id ? 'Save Changes' : 'Create Virtual Contest') + '</button>' +
      (c.id ? '<button type="button" id="vcwPublish">' + (c.published ? 'Unpublish' : 'Publish') + '</button><button type="button" id="vcwDelete" class="danger">Delete</button>' : '') +
      '</div>' +
      '<div class="vcw-msg" id="vcwMsg"></div>' +
      '<div id="vcwValidation"></div>';

    document.getElementById('vcwSearchBtn').addEventListener('click', searchProblems);
    document.getElementById('vcwSearch').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); searchProblems(); } });
    document.getElementById('vcwValidate').addEventListener('click', validateNow);
    document.getElementById('vcwSave').addEventListener('click', saveEditor);
    var pub = document.getElementById('vcwPublish');
    if (pub) pub.addEventListener('click', async function () {
      try {
        var d = await api('/api/virtual-contest-admin?action=' + (state.editing.published ? 'unpublish' : 'publish'), { method: 'POST', body: { id: state.editing.id } });
        state.editing.published = !!d.published;
        await reload();
        openEditor(state.editing);
        msg('Saved: ' + (d.published ? 'published' : 'unpublished'), 'ok');
      } catch (e) {
        msg(e.message || 'Publish failed', 'err');
        if (e.data && e.data.validation) showValidation({ ok: false, results: e.data.validation.results || [], errors: e.data.validation.errors || [] });
      }
    });
    var del = document.getElementById('vcwDelete');
    if (del) del.addEventListener('click', async function () {
      if (!confirm('Delete virtual contest #' + state.editing.id + '?')) return;
      try {
        await api('/api/virtual-contest-admin?action=delete', { method: 'POST', body: { id: state.editing.id } });
        openEditor(null);
        await reload();
      } catch (e) { msg(e.message || 'Delete failed', 'err'); }
    });
    renderSelected();
    if (contest && contest.published !== undefined) {
      // published 状态以列表为准（get 也会返回）
    }
  }

  function msg(text, kind) {
    var el = document.getElementById('vcwMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'vcw-msg' + (kind ? ' ' + kind : '');
  }

  function currentForm() {
    var name = document.getElementById('vcwName').value.trim();
    var duration = Number(document.getElementById('vcwDuration').value);
    var description = document.getElementById('vcwDesc').value.trim();
    return { name: name, duration: duration, description: description };
  }

  function readSelected() {
    var el = document.getElementById('vcwSelected');
    return Array.prototype.slice.call(el.querySelectorAll('[data-pid]')).map(function (x) {
      return { problemId: x.getAttribute('data-pid'), evalType: x.getAttribute('data-eval') || 'numeric' };
    });
  }

  function renderSelected() {
    var el = document.getElementById('vcwSelected');
    var probs = state.editing.problems || [];
    document.getElementById('vcwSelectedCount').textContent = probs.length + ' selected';
    if (!probs.length) { el.innerHTML = '<div class="vcw-muted">No problems selected.</div>'; return; }
    el.innerHTML = probs.map(function (p, i) {
      return '<div class="vcw-item" data-pid="' + esc(p.problemId) + '" data-eval="' + esc(p.evalType || 'numeric') + '">' +
        '<span>#' + (i + 1) + '</span><span class="grow"><strong>' + esc(p.problemId) + '</strong>' + (p.name ? ' ' + esc(p.name) : '') + '</span>' +
        '<span class="vcw-pill ' + ((p.evalType || 'numeric') === 'numeric' ? 'ok' : 'bad') + '">' + esc(p.evalType || 'numeric') + '</span>' +
        '<button type="button" data-move="-1" ' + (i === 0 ? 'disabled' : '') + '>↑</button>' +
        '<button type="button" data-move="1" ' + (i === probs.length - 1 ? 'disabled' : '') + '>↓</button>' +
        '<button type="button" class="danger" data-remove="1">Remove</button></div>';
    }).join('');
    el.querySelectorAll('button[data-move]').forEach(function (b) {
      b.addEventListener('click', function () {
        var item = b.closest('[data-pid]');
        var pid = item.getAttribute('data-pid');
        var idx = state.editing.problems.findIndex(function (x) { return String(x.problemId) === pid; });
        var dir = Number(b.getAttribute('data-move'));
        var ni = idx + dir;
        if (idx < 0 || ni < 0 || ni >= state.editing.problems.length) return;
        var tmp = state.editing.problems[idx];
        state.editing.problems[idx] = state.editing.problems[ni];
        state.editing.problems[ni] = tmp;
        renderSelected();
      });
    });
    el.querySelectorAll('button[data-remove]').forEach(function (b) {
      b.addEventListener('click', function () {
        var pid = b.closest('[data-pid]').getAttribute('data-pid');
        state.editing.problems = state.editing.problems.filter(function (x) { return String(x.problemId) !== pid; });
        renderSelected();
      });
    });
  }

  async function searchProblems() {
    var q = document.getElementById('vcwSearch').value.trim();
    var box = document.getElementById('vcwSearchResults');
    try {
      var d = await api('/api/virtual-contest-admin?action=searchProblems&q=' + encodeURIComponent(q));
      var list = d.problems || [];
      if (!list.length) { box.innerHTML = '<div class="vcw-muted">No matching problems.</div>'; return; }
      box.innerHTML = list.map(function (p) {
        return '<div class="vcw-item"><span class="grow"><strong>' + esc(p.problemId) + '</strong> ' + esc(p.name) +
          '</span><span class="vcw-pill ' + (p.evalOk ? 'ok' : 'bad') + '">' + (p.evalOk ? 'numeric ans ✓' : 'not usable') + '</span>' +
          (p.reason ? '<span class="vcw-muted">' + esc(p.reason) + '</span>' : '') +
          '<button type="button" data-add="' + esc(p.problemId) + '" data-name="' + esc(p.name) + '">Add</button></div>';
      }).join('');
      box.querySelectorAll('button[data-add]').forEach(function (b) {
        b.addEventListener('click', function () {
          var pid = b.getAttribute('data-add');
          if (state.editing.problems.some(function (x) { return String(x.problemId) === pid; })) { msg('Already selected: ' + pid, 'err'); return; }
          state.editing.problems.push({ problemId: pid, evalType: 'numeric', name: b.getAttribute('data-name') || '' });
          renderSelected();
          msg('Added ' + pid, 'ok');
        });
      });
    } catch (e) { box.innerHTML = '<div class="vcw-msg err">' + esc(e.message) + '</div>'; }
  }

  function showValidation(v) {
    state.lastValidation = v;
    var el = document.getElementById('vcwValidation');
    if (!el) return;
    var results = (v && v.results) || [];
    var errors = (v && v.errors) || [];
    var html = '<div class="vcw-card" style="margin-top:10px;"><div class="vcw-row"><strong>Validation: ' +
      (v && v.ok ? '<span class="vcw-pill ok">ALL OK</span>' : '<span class="vcw-pill bad">FAILED</span>') + '</strong></div>';
    if (errors.length) html += '<div class="vcw-msg err">' + errors.map(esc).join('<br>') + '</div>';
    if (results.length) {
      html += '<div class="vcw-scroll"><table class="vcw-table"><thead><tr><th>#</th><th>Problem</th><th>evalType</th><th>ans</th><th>Result</th></tr></thead><tbody>' +
        results.map(function (r) {
          return '<tr><td>' + esc(r.index) + '</td><td>' + esc(r.problemId) + (r.name ? ' · ' + esc(r.name) : '') + '</td>' +
            '<td>' + esc(r.evalType) + '</td><td><code>' + esc(r.ans == null ? '' : r.ans) + '</code></td>' +
            '<td>' + (r.ok ? '<span class="vcw-pill ok">OK</span>' : '<span class="vcw-pill bad">' + esc(r.reason || 'invalid') + '</span>') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }
    html += '</div>';
    el.innerHTML = html;
  }

  async function validateNow() {
    var problems = readSelected();
    msg('Checking answers…');
    try {
      var d = await api('/api/virtual-contest-admin?action=validate', { method: 'POST', body: { problems: problems } });
      showValidation(d.result || d.validation);
      msg(d.ok ? 'All problems passed validation.' : 'Some problems failed validation.', d.ok ? 'ok' : 'err');
    } catch (e) {
      if (e.data && e.data.validation) showValidation(e.data.validation);
      msg(e.message || 'Validation failed', 'err');
    }
  }

  async function saveEditor() {
    var f = currentForm();
    var problems = readSelected();
    var body = { name: f.name, duration: f.duration, description: f.description, problems: problems };
    try {
      var d;
      if (state.editing.id) {
        body.id = state.editing.id;
        d = await api('/api/virtual-contest-admin?action=update', { method: 'POST', body: body });
        state.editing = JSON.parse(JSON.stringify(d.contest));
      } else {
        d = await api('/api/virtual-contest-admin?action=create', { method: 'POST', body: body });
        state.editing = JSON.parse(JSON.stringify(d.contest));
      }
      await reload();
      openEditor(state.editing);
      msg('Saved virtual contest #' + state.editing.id + (state.editing.published ? ' (published)' : ' (draft)'), 'ok');
    } catch (e) {
      msg(e.message || 'Save failed', 'err');
      if (e.data && e.data.validation) showValidation(e.data.validation);
    }
  }

  async function loadAttempts(contestId) {
    var card = document.getElementById('vcwAttemptsCard');
    var el = document.getElementById('vcwAttempts');
    card.style.display = '';
    el.innerHTML = '<div class="vcw-muted">Loading…</div>';
    try {
      var d = await api('/api/virtual-contest-admin?action=attempts&contestId=' + encodeURIComponent(contestId));
      var rows = d.attempts || [];
      if (!rows.length) { el.innerHTML = '<div class="vcw-muted">No attempts yet.</div>'; return; }
      el.innerHTML = '<div class="vcw-scroll"><table class="vcw-table"><thead><tr><th>User</th><th>Started</th><th>Finished</th><th>Status</th><th>Score</th><th>Penalty</th><th>Solved</th><th>Subs</th><th>Attempt</th><th></th></tr></thead><tbody>' +
        rows.map(function (a) {
          var finalized = a.status === 'finished' || a.status === 'expired';
          return '<tr><td>' + esc(a.username) + '</td><td>' + esc(fmtTime(a.startedAt)) + '</td><td>' + esc(finalized ? fmtTime(a.finishedAt) : '—') + '</td>' +
            '<td>' + esc(a.status) + (a.endReason ? ' / ' + esc(a.endReason) : '') + '</td>' +
            '<td>' + (finalized ? esc(a.score) : '—') + '</td><td>' + (finalized ? esc(a.penaltyMs) : '—') + '</td>' +
            '<td>' + (finalized ? esc(a.solvedCount) : '—') + '/' + esc(a.totalProblems) + '</td>' +
            '<td>' + esc(a.submissionCount || 0) + '</td><td><code>' + esc(a.attemptId) + '</code></td>' +
            '<td>' + (finalized && !(a.submissionCount > 0) ? '<button type="button" class="danger" data-del-attempt="' + esc(a.attemptId) + '">Delete empty</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<div class="vcw-muted" style="margin-top:6px;">Only empty finalized attempts can be deleted here (deleting attempts with submissions would desync global stats/rewards).</div>';
      el.querySelectorAll('button[data-del-attempt]').forEach(function (b) {
        b.addEventListener('click', async function () {
          if (!confirm('Delete this empty attempt?')) return;
          try {
            await api('/api/virtual-contest-admin?action=deleteAttempt', { method: 'POST', body: { attemptId: b.getAttribute('data-del-attempt') } });
            await loadAttempts(contestId);
            await reload();
          } catch (e) { alert(e.message || 'Delete failed'); }
        });
      });
    } catch (e) {
      el.innerHTML = '<div class="vcw-msg err">' + esc(e.message) + '</div>';
    }
  }

  skeleton();
  (async function init() {
    try { await reload(); } catch (e) { msg && msg(e.message, 'err'); }
    var params = new URLSearchParams(location.search);
    var id = Number(params.get('id'));
    if (Number.isFinite(id) && id > 0) {
      try {
        var d = await api('/api/virtual-contest-admin?action=get&id=' + id);
        openEditor(d.contest);
        showValidation(d.validation);
      } catch (e) { alert(e.message || 'Failed to load contest'); }
    }
  })();
})();
