// assets/js/pages/admin-homework.js —— 管理员布置功课
//
// 一次布置 = 替每个学生预付一份押金。页面上必须把这个总额写得很显眼，
// 因为点下去就真的扣了，撤不回来（只有学生 Waive 才退回）。

(function () {
  'use strict';

  var user = getCurrentUser();
  if (!isLoggedIn() || (user.role !== 'admin' && user.role !== 'root')) {
    window.location.href = '/index.html';
    return;
  }

  var main = document.getElementById('mainContent');
  var picked = new Set();
  var items = [];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function fmt(n) { return Number(n || 0).toLocaleString(); }

  main.innerHTML = [
    '<div class="hw-wrap">',
    '  <div class="page-header">',
    '    <h1><i class="fas fa-clipboard-list"></i> Homework</h1>',
    '    <p class="hw-intro">指定一批学生和一批题目，替他们每人预付一份押金。做完就把押金拿走；',
    '    放弃则自己付等额的 token 抵消，那笔钱会被销毁。</p>',
    '  </div>',
    '',
    '  <section class="hw-form">',
    '    <div class="hw-field">',
    '      <label for="hwTitle">Title</label>',
    '      <input type="text" id="hwTitle" maxlength="80" placeholder="Week 12 · 数论专题">',
    '    </div>',
    '    <div class="hw-field">',
    '      <label for="hwDue">Due</label>',
    '      <input type="datetime-local" id="hwDue">',
    '    </div>',
    '    <div class="hw-field">',
    '      <label for="hwDeposit">Deposit per student</label>',
    '      <input type="number" id="hwDeposit" min="1" step="1000" value="100000">',
    '    </div>',
    '    <div class="hw-field">',
    '      <label for="hwMultiplier">AC reward ×</label>',
    '      <input type="number" id="hwMultiplier" min="1" max="10" step="0.5" value="1">',
    '    </div>',
    '    <div class="hw-field hw-field-wide">',
    '      <label for="hwProblems">Problems · one id per line</label>',
    '      <textarea id="hwProblems" rows="6" placeholder="MO22FG01&#10;MO22FG02"></textarea>',
    '    </div>',
    '    <div class="hw-field hw-field-wide">',
    '      <label for="hwNote">Note (optional)</label>',
    '      <input type="text" id="hwNote" maxlength="300">',
    '    </div>',
    '    <div class="hw-field hw-field-wide hw-check-row">',
    '      <label class="hw-check">',
    '        <input type="checkbox" id="hwMustDo">',
    '        <span><b>Must do</b> — while this is open they can only submit the problems above.</span>',
    '      </label>',
    '    </div>',
    '  </section>',
    '',
    '  <section class="hw-students">',
    '    <div class="hw-students-head">',
    '      <h2>Students</h2>',
    '      <input type="search" id="hwSearch" placeholder="filter by username or name…">',
    '      <span class="hw-picked" id="hwPicked">0 selected</span>',
    '    </div>',
    '    <div class="hw-student-list" id="hwStudentList"><div class="hw-empty">Loading…</div></div>',
    '  </section>',
    '',
    '  <div class="hw-total">',
    '    <div>',
    '      <span class="hw-total-label">You will pay</span>',
    '      <span class="hw-total-value" id="hwTotal">0</span>',
    '    </div>',
    '    <button type="button" class="hw-submit" id="hwSubmit" disabled>Publish assignment</button>',
    '  </div>',
    '',
    '  <section class="hw-list">',
    '    <h2>Published</h2>',
    '    <div id="hwPublished"><div class="hw-empty">None yet.</div></div>',
    '  </section>',
    '</div>',
  ].join('\n');

  var titleEl = document.getElementById('hwTitle');
  var dueEl = document.getElementById('hwDue');
  var depositEl = document.getElementById('hwDeposit');
  var problemsEl = document.getElementById('hwProblems');
  var noteEl = document.getElementById('hwNote');
  var mustDoEl = document.getElementById('hwMustDo');
  var multiplierEl = document.getElementById('hwMultiplier');
  var searchEl = document.getElementById('hwSearch');
  var listEl = document.getElementById('hwStudentList');
  var pickedEl = document.getElementById('hwPicked');
  var totalEl = document.getElementById('hwTotal');
  var submitEl = document.getElementById('hwSubmit');

  // 默认截止时间：明天这个时候
  (function () {
    var d = new Date(Date.now() + 86400000);
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    dueEl.value = d.toISOString().slice(0, 16);
  })();

  function selectedNames() {
    return Array.from(picked);
  }

  function recount() {
    var n = picked.size;
    var dep = Math.max(0, Number(depositEl.value) || 0);
    pickedEl.textContent = n + ' selected';
    totalEl.textContent = fmt(n * dep);
    totalEl.classList.toggle('hw-total-heavy', n * dep > 0);
    submitEl.disabled = !(n > 0 && dep > 0 && titleEl.value.trim()
      && problemsEl.value.trim() && dueEl.value);
  }

  // 全部学生一次性加载，搜索在本地过滤 —— 名单最多三百个，
  // 每敲一个字发一次请求既慢又浪费。allStudents 是唯一数据源，
  // picked 独立保存勾选状态，所以过滤来过滤去不会丢选择。
  var allStudents = [];

  function visibleStudents() {
    var q = searchEl.value.trim().toLowerCase();
    if (!q) return allStudents;
    return allStudents.filter(function (s) {
      return String(s.username || '').toLowerCase().indexOf(q) >= 0
        || String(s.displayName || '').toLowerCase().indexOf(q) >= 0;
    });
  }

  function paintStudents(students) {
    if (!students.length) {
      listEl.innerHTML = '<div class="hw-empty">'
        + (allStudents.length ? 'No match.' : 'No students loaded.')
        + '</div>';
      return;
    }
    listEl.innerHTML = students.map(function (s) {
      var on = picked.has(s.username) ? ' checked' : '';
      return '<label class="hw-student' + on + '">'
        + '<input type="checkbox" value="' + esc(s.username) + '"' + (on ? ' checked' : '') + '>'
        + '<span class="hw-student-name">' + esc(s.displayName || s.username) + '</span>'
        + '<span class="hw-student-id">' + esc(s.username) + '</span>'
        + '<span class="hw-student-token">' + fmt(s.tokens) + '</span>'
        + '</label>';
    }).join('');

    listEl.querySelectorAll('input[type=checkbox]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        if (cb.checked) picked.add(cb.value); else picked.delete(cb.value);
        cb.closest('.hw-student').classList.toggle('checked', cb.checked);
        recount();
      });
    });
  }

  async function loadStudents() {
    try {
      var r = await fetch('/api/homework?action=students', {
        headers: { Authorization: 'Bearer ' + getToken() },
      });
      var d = await r.json();
      if (!d || !d.success) throw new Error((d && d.message) || 'failed');
      allStudents = d.students || [];
      paintStudents(visibleStudents());
    } catch (e) {
      listEl.innerHTML = '<div class="hw-empty">Failed: ' + esc(e.message) + '</div>';
    }
  }

  [titleEl, dueEl, depositEl, problemsEl].forEach(function (el) {
    el.addEventListener('input', recount);
  });

  searchEl.addEventListener('input', function () {
    paintStudents(visibleStudents());
  });

  function problemList() {
    return problemsEl.value.split(/\r?\n|,/).map(function (s) { return s.trim(); }).filter(Boolean);
  }

  submitEl.addEventListener('click', async function () {
    var names = selectedNames();
    var problems = problemList();
    var deposit = Number(depositEl.value) || 0;
    var total = names.length * deposit;

    if (!confirm('Publish to ' + names.length + ' students?\n\n'
      + 'You will pay ' + fmt(total) + ' tokens now as deposit.\n'
      + 'Each student who completes the list gets ' + fmt(deposit) + ' back from it.')) return;

    submitEl.disabled = true;
    submitEl.textContent = 'Publishing…';
    try {
      var r = await fetch('/api/homework', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() },
        body: JSON.stringify({
          action: 'create',
          title: titleEl.value.trim(),
          problemIds: problems,
          usernames: names,
          deposit: deposit,
          dueAt: dueEl.value,
          note: noteEl.value.trim(),
          mustDo: mustDoEl.checked,
          multiplier: Number(multiplierEl.value) || 1,
        }),
      });
      var d = await r.json();
      if (!d || !d.success) throw new Error((d && d.message) || 'failed');
      picked.clear();
      problemsEl.value = '';
      titleEl.value = '';
      mustDoEl.checked = false;
      multiplierEl.value = '1';
      searchEl.value = '';
      // 学生名单没变，不用重拉；只要重画一遍把勾去掉
      paintStudents(allStudents);
      await loadPublished();
      recount();
    } catch (e) {
      alert('Failed: ' + (e.message || e));
    } finally {
      submitEl.disabled = false;
      submitEl.textContent = 'Publish assignment';
    }
  });

  async function loadPublished() {
    try {
      var r = await fetch('/api/homework?action=admin', {
        headers: { Authorization: 'Bearer ' + getToken() },
      });
      var d = await r.json();
      if (!d || !d.success) throw new Error((d && d.message) || 'failed');
      items = d.items || [];
      paintPublished();
    } catch (e) {
      document.getElementById('hwPublished').innerHTML = '<div class="hw-empty">Failed: ' + esc(e.message) + '</div>';
    }
  }

  function paintPublished() {
    var host = document.getElementById('hwPublished');
    if (!items.length) {
      host.innerHTML = '<div class="hw-empty">None yet.</div>';
      return;
    }
    host.innerHTML = items.map(function (hw) {
      var targets = hw.targets || [];
      var done = targets.filter(function (t) { return t.status === 'done'; }).length;
      var waived = targets.filter(function (t) { return t.status === 'waived' || t.status === 'overdue'; }).length;
      var pending = targets.filter(function (t) { return t.status === 'pending'; }).length;
      return '<div class="hw-pub">'
        + '<div class="hw-pub-head">'
        + '  <b>' + esc(hw.title) + '</b>'
        + (hw.mustDo ? '  <span class="hw-must" title="Students can only submit these problems">MUST DO</span>' : '')
        + '  <span class="hw-pub-id">' + esc(hw.hwid) + '</span>'
        + '  <span class="hw-pub-state hw-' + esc(hw.status) + '">' + esc(hw.status) + '</span>'
        + (hw.status === 'open'
            ? '  <button type="button" class="hw-edit" data-hwid="' + esc(hw.hwid) + '">Edit</button>'
            : '')
        + '</div>'
        + '<div class="hw-meta">'
        + '  <span>' + targets.length + ' students</span>'
        + '  <span class="ok">' + done + ' done</span>'
        + '  <span class="bad">' + waived + ' waived</span>'
        + '  <span>' + pending + ' pending</span>'
        + '  <span>pool ' + fmt(hw.pooled) + '</span>'
        + ((Number(hw.multiplier) || 1) > 1 ? '  <span class="hw-mult-inline">AC ×' + hw.multiplier + '</span>' : '')
        + '  <span>due ' + new Date(hw.dueAt).toLocaleString() + '</span>'
        + '</div>'
        + '</div>';
    }).join('');

    host.querySelectorAll('.hw-edit').forEach(function (btn) {
      btn.addEventListener('click', function () { openEdit(btn.dataset.hwid); });
    });
  }

  /**
   * 热编辑对话框。只放能改的字段 —— deposit 和已有学生不能动，
   * 那两样一旦改过，已经结算的押金就对不上账了。
   */
  function openEdit(hwid) {
    var hw = items.find(function (x) { return x.hwid === hwid; });
    if (!hw) return;

    var local = new Date(hw.dueAt);
    local.setMinutes(local.getMinutes() - local.getTimezoneOffset());

    var html = [
      '<div class="hw-modal">',
      '  <div class="hw-modal-box">',
      '    <h3>Edit ' + esc(hw.hwid) + '</h3>',
      '    <div class="hw-field"><label>Title</label><input id="edTitle" value="' + esc(hw.title) + '"></div>',
      '    <div class="hw-field"><label>Due</label><input type="datetime-local" id="edDue" value="' + local.toISOString().slice(0, 16) + '"></div>',
      '    <div class="hw-field"><label>Problems</label><textarea id="edProblems" rows="5">' + esc((hw.problemIds || []).join('\n')) + '</textarea></div>',
      '    <div class="hw-field"><label>Note</label><input id="edNote" value="' + esc(hw.note || '') + '"></div>',
      '    <div class="hw-field"><label>AC reward ×</label>',
      '      <input type="number" id="edMultiplier" min="1" max="10" step="0.5" value="' + (Number(hw.multiplier) || 1) + '">',
      '    </div>',
      '    <label class="hw-check"><input type="checkbox" id="edMustDo"' + (hw.mustDo ? ' checked' : '') + '>',
      '      <span><b>Must do</b> — only these problems can be submitted</span></label>',
      '    <p class="hw-modal-hint">Deposit and enrolled students cannot be changed here — ',
      '    past payouts are already settled against them.</p>',
      '    <div class="hw-modal-actions">',
      '      <button type="button" class="hw-btn-ghost" id="edCancel">Cancel</button>',
      '      <button type="button" class="hw-btn" id="edSave">Save</button>',
      '    </div>',
      '  </div>',
      '</div>',
    ].join('\n');

    var host = document.createElement('div');
    host.innerHTML = html;
    var modal = host.firstChild;
    document.body.appendChild(modal);

    function close() { modal.remove(); }
    modal.querySelector('#edCancel').addEventListener('click', close);
    modal.addEventListener('click', function (e) { if (e.target === modal) close(); });

    modal.querySelector('#edSave').addEventListener('click', async function () {
      var btn = this;
      btn.disabled = true;
      btn.textContent = 'Saving…';
      try {
        var r = await fetch('/api/homework', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() },
          body: JSON.stringify({
            action: 'update',
            hwid: hwid,
            title: modal.querySelector('#edTitle').value.trim(),
            dueAt: modal.querySelector('#edDue').value,
            problemIds: modal.querySelector('#edProblems').value.split(/\r?\n|,/).map(function (s) { return s.trim(); }).filter(Boolean),
            note: modal.querySelector('#edNote').value.trim(),
            mustDo: modal.querySelector('#edMustDo').checked,
            multiplier: Number(modal.querySelector('#edMultiplier').value) || 1,
          }),
        });
        var d = await r.json();
        if (!d || !d.success) throw new Error((d && d.message) || 'failed');
        close();
        await loadPublished();
      } catch (e) {
        alert('Save failed: ' + (e.message || e));
        btn.disabled = false;
        btn.textContent = 'Save';
      }
    });
  }

  loadStudents();
  loadPublished();
  recount();
})();
