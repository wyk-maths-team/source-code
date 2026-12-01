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