// assets/js/pages/backup.js
// 数据库恢复独立页：列出备份 Release、展开 collection、整库/单集合恢复。
(function () {
  const $ = (id) => document.getElementById(id);
  const listEl = $('list'), statusEl = $('status'), logEl = $('log'),
        reloadBtn = $('reloadBtn'), restoreAllBtn = $('restoreAllBtn');

  const token = () => localStorage.getItem('auth_token') || '';
  const api = (qs) => '/api/admin?' + qs;

  let backups = [];
  let selected = null;
  const colCache = new Map();

  function log(text, cls) {
    const p = document.createElement('div');
    p.className = cls || '';
    p.textContent = '[' + new Date().toLocaleTimeString() + '] ' + text;
    logEl.appendChild(p);
    logEl.scrollTop = logEl.scrollHeight;
  }
  const clearLog = () => { logEl.innerHTML = ''; };
  logEl.addEventListener('click', (e) => { if (e.target === logEl) logEl.innerHTML = 'Operations will be logged here.'; });

  async function call(url, opts) {
    const r = await fetch(url, Object.assign({
      headers: { Authorization: 'Bearer ' + token(), 'Content-Type': 'application/json' },
    }, opts || {}));
    const text = await r.text();
    let data = {};
    try { data = JSON.parse(text); } catch (e) { throw new Error('Unexpected non-JSON response (' + r.status + ')'); }
    if (!r.ok || data.success === false) throw new Error(data.message || ('HTTP ' + r.status));
    return data;
  }

  // ── 列表 ──
  async function load() {
    listEl.innerHTML = '<div class="empty"><span class="spinner"></span> Loading…</div>';
    statusEl.textContent = 'Loading…';
    reloadBtn.disabled = true;
    try {
      const d = await call(api('action=listBackups'));
      backups = d.backups || [];
      statusEl.textContent = backups.length + ' backup' + (backups.length === 1 ? '' : 's');
      render();
    } catch (e) {
      statusEl.textContent = 'Failed';
      listEl.innerHTML = '<div class="empty" style="color:#ff8b82">' + e.message + '</div>';
    } finally {
      reloadBtn.disabled = false;
    }
  }

  function render() {
    if (!backups.length) { listEl.innerHTML = '<div class="empty">No backups found.</div>'; return; }
    listEl.innerHTML = backups.map((b) => {
      const when = b.isoDate ? new Date(b.isoDate).toLocaleString() : b.release;
      const kb = ((b.totalSize || 0) / 1024).toFixed(0);
      const full = (b.collectionCount || 0) >= 18;
      return `
        <div class="item" data-id="${b.id}">
          <div class="row">
            <input class="radio" type="radio" name="pick" value="${b.id}">
            <div style="flex:1">
              <div class="when">${when}</div>
              <div class="meta">${b.collectionCount} collections · ${b.fileCount} files · ${kb} KB</div>
            </div>
            <span class="pill ${full ? 'full' : 'snap'}">${full ? 'FULL' : 'SNAPSHOT'}</span>
            <button class="btn" data-cols="${b.id}">Collections ▾</button>
          </div>
          <div class="cols" data-panel="${b.id}"></div>
        </div>`;
    }).join('');

    listEl.querySelectorAll('input[name="pick"]').forEach((r) => {
      r.addEventListener('change', () => {
        selected = r.value;
        listEl.querySelectorAll('.item').forEach((el) =>
          el.classList.toggle('sel', el.dataset.id === selected));
        restoreAllBtn.disabled = false;
      });
    });
    restoreAllBtn.disabled = !selected;
  }

  // ── 展开集合 ──
  listEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-cols]');
    if (!btn) return;
    e.preventDefault();
    const id = btn.dataset.cols;
    const panel = listEl.querySelector('[data-panel="' + id + '"]');
    if (panel.classList.contains('open')) {
      panel.classList.remove('open'); btn.textContent = 'Collections ▾'; return;
    }
    panel.classList.add('open'); btn.textContent = 'Collections ▴';
    if (colCache.has(id)) return;
    panel.innerHTML = '<div class="empty"><span class="spinner"></span> Loading collections…</div>';
    try {
      const d = await call(api('action=listReleaseAssets&releaseId=' + encodeURIComponent(id)));
      colCache.set(id, d.collections || []);
      panel.innerHTML = (d.collections || []).map((c) =>
        '<div class="col-row"><code>' + c.name + '</code>' +
        '<span class="size">' + (c.bytes / 1024).toFixed(0) + ' KB</span>' +
        '<button class="btn btn-danger" data-release="' + id + '" data-col="' + c.name + '">Restore this</button></div>'
      ).join('') || '<div class="empty">No collections in this release.</div>';
    } catch (err) {
      panel.innerHTML = '<div class="empty" style="color:#ff8b82">' + err.message + '</div>';
    }
  });

  // ── 单 collection 恢复 ──
  listEl.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-col]');
    if (!btn) return;
    e.preventDefault();
    const releaseId = btn.dataset.release, col = btn.dataset.col;
    if (!confirm('Restore ONLY "' + col + '" from this backup?\n\nCurrent ' + col + ' will be wiped and replaced.')) return;
    const typed = prompt('Type the collection name to confirm:');
    if (typed !== col) { log('Cancelled — name did not match', 'err'); return; }
    clearLog();
    log('Restoring ' + col + ' …', 'info');
    btn.disabled = true;
    try {
      const d = await call(api('action=restoreDatabase'), {
        method: 'POST',
        body: JSON.stringify({ releaseId, collection: col }),
      });
      const it = (d.results || [])[0] || {};
      log('OK  ' + col + ': ' + (it.count == null ? '?' : it.count) + ' docs restored', 'ok');
      if (d.preRestoreBackup) log('Pre-restore snapshot: ' + d.preRestoreBackup, 'info');
      log('Total documents written: ' + (d.totalDocs || 0), 'info');
    } catch (err) {
      log('FAILED  ' + err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  // ── 整库恢复 ──
  restoreAllBtn.addEventListener('click', async () => {
    if (!selected) return;
    const b = backups.find((x) => String(x.id) === String(selected));
    if (!b) { log('Selected backup is gone — reload', 'err'); return; }
    const when = b.isoDate ? new Date(b.isoDate).toLocaleString() : b.release;
    const kb = ((b.totalSize || 0) / 1024).toFixed(0);
    if ((b.collectionCount || 0) < 18) {
      log('REFUSED — only ' + b.collectionCount + ' collections in this backup', 'err');
      return;
    }
    clearLog();
    log('Whole-database restore from ' + when + ' (' + b.collectionCount + ' collections, ' + kb + ' KB)', 'info');
    if (!confirm('Restore the WHOLE database from ' + when + '?\n\nEvery collection will be wiped and replaced.')) return;
    const typed = prompt('Type RESTORE to proceed:');
    if (typed !== 'RESTORE') { log('Cancelled — confirmation text did not match', 'err'); return; }

    restoreAllBtn.disabled = true;
    try {
      log('Dry run…', 'info');
      const dry = await call(api('action=restoreDatabase'), {
        method: 'POST', body: JSON.stringify({ releaseId: selected, dryRun: true }),
      });
      log('Dry run: ' + (dry.results || []).length + ' collections, ' + (dry.totalDocs || 0) + ' docs', 'info');
      if (!dry.results || !dry.results.length) { log('REFUSED — dry run returned nothing', 'err'); return; }

      log('Restoring…', 'info');
      const d = await call(api('action=restoreDatabase'), {
        method: 'POST', body: JSON.stringify({ releaseId: selected }),
      });
      if (d.preRestoreBackup) log('Pre-restore snapshot: ' + d.preRestoreBackup, 'ok');
      (d.results || []).forEach((r) => {
        if (r.error) log('  ' + r.collection + ': FAILED ' + r.error, 'err');
        else log('  ' + r.collection + ': ' + r.count + ' docs', 'ok');
      });
      log('Done — ' + (d.totalDocs || 0) + ' documents written', 'ok');
    } catch (err) {
      log('FAILED  ' + err.message, 'err');
    } finally {
      restoreAllBtn.disabled = !selected;
    }
  });

  reloadBtn.addEventListener('click', load);

  // 需要登录态
  if (!token()) {
    listEl.innerHTML = '<div class="empty">Not signed in. <a href="/login" style="color:#ffd43b">Sign in</a> first.</div>';
  } else {
    load();
  }
})();
