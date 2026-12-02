// assets/js/pages/genpapers.js —— 生成卷的列表与下载

(function () {
  'use strict';

  var user = getCurrentUser();
  if (!isLoggedIn()) { window.location.href = '/index.html'; return; }
  var isAdmin = user.role === 'admin' || user.role === 'root';

  var main = document.getElementById('mainContent');
  var COST = 100000;

  function authHeaders() {
    var t = (typeof getToken === 'function') ? getToken() : (localStorage.getItem('auth_token') || '');
    return t ? { 'Authorization': 'Bearer ' + t } : {};
  }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
  function fmt(n) { return Number(n || 0).toLocaleString(); }

  main.innerHTML = [
    '<div class="gp-wrap">',
    '  <div class="gp-header">',
    '    <h1><i class="fas fa-file-pdf"></i> Generated papers</h1>',
    '    <p class="gp-lead">Each download costs <strong>' + fmt(COST) + '</strong> tokens.</p>',
    (isAdmin ? '    <p class="gp-lead"><a href="/admin/gen-paper.html">Open the generator &rarr;</a></p>' : ''),
    '  </div>',
    '  <div id="gplList" class="gp-list"><div class="gp-empty"><i class="fas fa-spinner fa-spin"></i> Loading…</div></div>',
    '</div>',
  ].join('');

  var listEl = document.getElementById('gplList');

  function rowHtml(p) {
    var d = p.createdAt ? new Date(p.createdAt) : null;
    var dateStr = d ? d.toISOString().slice(0, 10) : '';
    return [
      '<div class="gp-item">',
      '  <div class="gp-item-main">',
      '    <div class="gp-item-name">' + esc(p.name || 'Untitled') + '</div>',
      '    <div class="gp-item-meta">' + p.questionCount + ' questions &middot; ' + esc(dateStr) +
      (p.downloads ? ' &middot; ' + fmt(p.downloads) + ' downloads' : '') +
      (isAdmin && p.createdBy ? ' &middot; ' + esc(p.createdBy) : '') + '</div>',
      '  </div>',
      '  <div class="gp-item-actions">',
      '    <button class="gp-btn gp-btn-sm" data-id="' + esc(p.id) + '" data-name="' + esc(p.name || 'paper') + '">',
      '      <i class="fas fa-download"></i> ' + fmt(COST) + '</button>',
      (isAdmin ? '    <button class="gp-btn gp-btn-sm gp-btn-ghost" data-edit="' + esc(p.id) + '" title="Edit"><i class="fas fa-pen"></i></button>' : ''),
      (isAdmin ? '    <button class="gp-btn gp-btn-sm gp-btn-danger" data-del="' + esc(p.id) + '" data-name="' + esc(p.name || 'paper') + '" title="Delete"><i class="fas fa-trash"></i></button>' : ''),
      '  </div>',
      '</div>',
    ].join('');
  }

  async function load() {
    try {
      var r = await apiCall('/api/gen-papers?action=list');
      if (!r || !r.success) throw new Error((r && r.message) || 'failed');
      if (!r.papers.length) {
        listEl.innerHTML = '<div class="gp-empty">No papers yet.</div>';
        return;
      }
      listEl.innerHTML = r.papers.map(rowHtml).join('');
      listEl.querySelectorAll('button[data-id]').forEach(function (b) {
        b.addEventListener('click', function () { download(b.dataset.id, b.dataset.name, b); });
      });
      listEl.querySelectorAll('button[data-del]').forEach(function (b) {
        b.addEventListener('click', function () { remove(b.dataset.del, b.dataset.name, b); });
      });
      listEl.querySelectorAll('button[data-edit]').forEach(function (b) {
        b.addEventListener('click', function () { openEditor(b.dataset.edit); });
      });
    } catch (e) {
      listEl.innerHTML = '<div class="gp-empty">' + esc(e.message || e) + '</div>';
    }
  }

  async function download(id, name, btn) {
    if (!isAdmin && !confirm('This download costs ' + fmt(COST) + ' tokens. Continue?')) return;
    var old = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
    try {
      var res = await fetch('/api/gen-papers?action=download&id=' + encodeURIComponent(id), {
        method: 'POST',
        headers: authHeaders(),
      });
      if (!res.ok) {
        var j = await res.json().catch(function () { return {}; });
        throw new Error(j.message || ('download failed (' + res.status + ')'));
      }
      var blob = await res.blob();
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = (name || 'paper') + '.pdf';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    } catch (e) {
      alert(e.message || e);
    } finally {
      btn.disabled = false;
      btn.innerHTML = old;
    }
  }

  // ── 编辑基本信息 ──
  // 只动 name / meta 的展示字段 / public，绝不碰 questions，也不会触发任何 AI 调用。
  async function openEditor(id) {
    var r;
    try {
      r = await apiCall('/api/gen-papers?action=one&id=' + encodeURIComponent(id));
    } catch (e) {
      alert(e.message || e);
      return;
    }
    if (!r || !r.success) { alert((r && r.message) || 'load failed'); return; }

    var meta = (r.paper && r.paper.meta) || {};
    var qn = (r.paper && r.paper.questions && r.paper.questions.length) || 0;

    var back = document.createElement('div');
    back.className = 'gp-modal-back';
    back.innerHTML = [
      '<div class="gp-modal" role="dialog" aria-modal="true">',
      '  <div class="gp-modal-head">',
      '    <h3>Edit paper</h3>',
      '    <button type="button" class="gp-modal-x" aria-label="Close">&times;</button>',
      '  </div>',
      '  <div class="gp-modal-body">',
      '    <div class="gp-row"><label for="gpeName">Paper name</label>',
      '      <input type="text" id="gpeName" maxlength="200" value="' + esc(r.name || '') + '"></div>',
      '    <div class="gp-row"><label for="gpeTitle">Cover title</label>',
      '      <input type="text" id="gpeTitle" maxlength="120" value="' + esc(meta.title || '') + '">',
      '      <div class="gp-hint">Printed on the cover page of the PDF.</div></div>',
      '    <div class="gp-grid">',
      '      <div class="gp-row"><label for="gpeCode">Paper code</label>',
      '        <input type="text" id="gpeCode" maxlength="60" value="' + esc(meta.code || '') + '"></div>',
      '      <div class="gp-row"><label for="gpeSet">Set</label>',
      '        <input type="text" id="gpeSet" maxlength="40" value="' + esc(meta.set || '') + '"></div>',
      '      <div class="gp-row"><label for="gpeYear">Year</label>',
      '        <input type="number" id="gpeYear" min="2000" max="2100" value="' + esc(String(meta.year || '')) + '"></div>',
      '    </div>',
      '    <div class="gp-row"><label class="gp-check">',
      '      <input type="checkbox" id="gpePublic"' + (r.public === false ? '' : ' checked') + '> Visible to students</label></div>',
      '    <div class="gp-hint">' + qn + ' questions. Editing never calls the model; the PDF is re-rendered on the next download.</div>',
      '  </div>',
      '  <div class="gp-modal-foot">',
      '    <button type="button" class="gp-btn gp-btn-ghost" data-cancel>Cancel</button>',
      '    <button type="button" class="gp-btn" data-save><i class="fas fa-check"></i> Save</button>',
      '  </div>',
      '</div>',
    ].join('');

    var close = function () { back.remove(); };
    back.querySelector('.gp-modal-x').addEventListener('click', close);
    back.querySelector('[data-cancel]').addEventListener('click', close);
    back.addEventListener('click', function (e) { if (e.target === back) close(); });
    document.addEventListener('keydown', function esc1(e) {
      if (e.key === 'Escape') { close(); document.removeEventListener('keydown', esc1); }
    });

    back.querySelector('[data-save]').addEventListener('click', async function () {
      var btn = this;
      btn.disabled = true;
      btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving';
      try {
        var payload = {
          id: id,
          name: document.getElementById('gpeName').value,
          public: document.getElementById('gpePublic').checked,
          meta: {
            title: document.getElementById('gpeTitle').value,
            code: document.getElementById('gpeCode').value,
            set: document.getElementById('gpeSet').value,
            year: Number(document.getElementById('gpeYear').value) || undefined,
          },
        };
        var out = await apiCall('/api/gen-papers?action=update', 'POST', payload);
        if (!out || !out.success) throw new Error((out && out.message) || 'save failed');
        close();
        load();
      } catch (e) {
        alert(e.message || e);
        btn.disabled = false;
        btn.innerHTML = '<i class="fas fa-check"></i> Save';
      }
    });

    document.body.appendChild(back);
  }

  async function remove(id, name, btn) {
    if (!confirm('Delete "' + name + '"? Students will stop seeing it.')) return;
    btn.disabled = true;
    try {
      var r = await apiCall('/api/gen-papers?action=delete', 'POST', { id: id });
      if (!r || !r.success) throw new Error((r && r.message) || 'delete failed');
      load();
    } catch (e) {
      alert(e.message || e);
      btn.disabled = false;
    }
  }

  load();
})();