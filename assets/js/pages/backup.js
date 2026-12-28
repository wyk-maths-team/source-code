// assets/js/pages/backup.js
// /backup — database recovery console: release list, manual backup, and a small
// command terminal (qb make / qb list / qb restore …).
(function () {
  const $ = (id) => document.getElementById(id);
  const listEl = $('list');
  const statusEl = $('status');
  const termOut = $('termOut');
  const termBody = $('termBody');
  const termForm = $('termForm');
  const termInput = $('termInput');
  const reloadBtn = $('reloadBtn');
  const restoreAllBtn = $('restoreAllBtn');
  const backupNowBtn = $('backupNowBtn');
  const statCount = $('statCount');
  const statLatest = $('statLatest');
  const statSize = $('statSize');
  const statSelected = $('statSelected');

  const token = () => localStorage.getItem('auth_token') || '';
  const api = (qs) => '/api/admin?' + qs;

  let backups = [];
  let selected = null;
  const colCache = new Map();
  const history = [];
  let histIndex = 0;
  let backupBusy = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (m) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]);
  }

  // ── terminal output helpers ──
  function out(text, cls) {
    const ln = document.createElement('div');
    ln.className = 'ln' + (cls ? ' ' + cls : '');
    ln.textContent = text;
    termOut.appendChild(ln);
    termOut.scrollTop = termOut.scrollHeight;
  }
  function echoCmd(text) {
    const ln = document.createElement('div');
    ln.className = 'ln cmd';
    const ps = document.createElement('span');
    ps.className = 'ps1';
    ps.textContent = 'root@wyk:~$ ';
    ln.appendChild(ps);
    ln.appendChild(document.createTextNode(text));
    termOut.appendChild(ln);
    termOut.scrollTop = termOut.scrollHeight;
  }
  function clearTerm() { termOut.innerHTML = ''; }

  // ── formatting ──
  function fmtSize(bytes) {
    const n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return (n / 1048576).toFixed(1) + ' MB';
    return Math.round(n / 1024) + ' KB';
  }
  function fmtWhen(b) {
    if (!b) return '—';
    return b.isoDate ? new Date(b.isoDate).toLocaleString() : (b.release || '—');
  }
  function isFull(b) { return (b.collectionCount || 0) >= 18; }

  // ── API ──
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

  // ── stats ──
  function updateStats() {
    const total = backups.reduce((s, b) => s + (Number(b.totalSize) || 0), 0);
    statCount.textContent = String(backups.length);
    statLatest.textContent = backups.length ? fmtWhen(backups[0]) : '—';
    statSize.textContent = fmtSize(total);
    statSelected.textContent = selectedBackup() ? fmtWhen(selectedBackup()) : 'none';
  }

  // ── list ──
  async function load() {
    listEl.innerHTML = '<div class="empty"><span class="spinner"></span> Loading…</div>';
    statusEl.textContent = 'Loading…';
    reloadBtn.disabled = true;
    try {
      const d = await call(api('action=listBackups'));
      backups = d.backups || [];
      if (selected && !backups.some((b) => String(b.id) === String(selected))) selected = null;
      render();
      updateStats();
      statusEl.textContent = backups.length + ' backup' + (backups.length === 1 ? '' : 's');
    } catch (e) {
      statusEl.textContent = 'Failed';
      listEl.innerHTML = '<div class="empty error">' + esc(e.message) + '</div>';
      out('Failed to load backups: ' + e.message, 'err');
    } finally {
      reloadBtn.disabled = false;
    }
  }

  function selectedBackup() {
    if (!selected) return null;
    return backups.find((b) => String(b.id) === String(selected)) || null;
  }

  function selectBackup(id, opts) {
    selected = id == null ? null : String(id);
    const item = selected ? Array.from(listEl.querySelectorAll('.item')).find((el) => el.dataset.id === selected) : null;
    listEl.querySelectorAll('.item').forEach((el) => el.classList.toggle('sel', el.dataset.id === selected));
    listEl.querySelectorAll('input[name="pick"]').forEach((r) => { r.checked = (r.value === selected); });
    restoreAllBtn.disabled = !selected;
    updateStats();
    if (item && opts && opts.scroll) item.scrollIntoView({ block: 'nearest' });
  }

  function render() {
    if (!backups.length) {
      listEl.innerHTML = '<div class="empty"><i class="fa-solid fa-inbox"></i> No backups found.</div>';
      selected = null;
      restoreAllBtn.disabled = true;
      return;
    }
    listEl.innerHTML = backups.map((b, i) => {
      const when = fmtWhen(b);
      const full = isFull(b);
      return '' +
        '<div class="item' + (String(b.id) === String(selected) ? ' sel' : '') + '" data-id="' + esc(b.id) + '">' +
          '<div class="row">' +
            '<input class="radio" type="radio" name="pick" value="' + esc(b.id) + '"' + (String(b.id) === String(selected) ? ' checked' : '') + ' aria-label="Select backup">' +
            '<div class="row-main">' +
              '<div class="when"><span class="idx">#' + (i + 1) + '</span> ' + esc(when) + '</div>' +
              '<div class="meta">' + (b.collectionCount || 0) + ' collections · ' + (b.fileCount || 0) + ' files · ' + fmtSize(b.totalSize) + '</div>' +
            '</div>' +
            '<span class="pill ' + (full ? 'full' : 'snap') + '">' + (full ? 'FULL' : 'SNAPSHOT') + '</span>' +
            '<button class="btn small" data-cols="' + esc(b.id) + '">Collections ▾</button>' +
          '</div>' +
          '<div class="cols" data-panel="' + esc(b.id) + '"></div>' +
        '</div>';
    }).join('');
    restoreAllBtn.disabled = !selected;
  }

  // ── collections ──
  async function loadCollections(id) {
    if (colCache.has(id)) return colCache.get(id);
    const d = await call(api('action=listReleaseAssets&releaseId=' + encodeURIComponent(id)));
    const cols = d.collections || [];
    colCache.set(id, cols);
    return cols;
  }

  async function toggleCollections(btn) {
    const id = btn.dataset.cols;
    const panel = Array.from(listEl.querySelectorAll('[data-panel]')).find((p) => p.dataset.panel === id);
    if (!panel) return;
    if (panel.classList.contains('open')) {
      panel.classList.remove('open');
      btn.textContent = 'Collections ▾';
      return;
    }
    panel.classList.add('open');
    btn.textContent = 'Collections ▴';
    if (colCache.has(id)) {
      renderCollections(panel, id, colCache.get(id));
      return;
    }
    panel.innerHTML = '<div class="empty"><span class="spinner"></span> Loading collections…</div>';
    try {
      const cols = await loadCollections(id);
      renderCollections(panel, id, cols);
    } catch (err) {
      panel.innerHTML = '<div class="empty error">' + esc(err.message) + '</div>';
    }
  }

  function renderCollections(panel, id, cols) {
    if (!cols.length) {
      panel.innerHTML = '<div class="empty">No collections in this release.</div>';
      return;
    }
    panel.innerHTML = cols.map((c) =>
      '<div class="col-row"><code>' + esc(c.name) + '</code>' +
      '<span class="size">' + fmtSize(c.bytes) + '</span>' +
      '<button class="btn small danger" data-release="' + esc(id) + '" data-col="' + esc(c.name) + '">Restore this</button></div>'
    ).join('');
  }

  // ── restore actions ──
  async function restoreCollection(releaseId, col, btn) {
    const b = backups.find((x) => String(x.id) === String(releaseId));
    if (!confirm('Restore ONLY "' + col + '" from this backup?' + (b ? '\n\n' + fmtWhen(b) : '') + '\n\nCurrent ' + col + ' will be wiped and replaced.')) return;
    const typed = prompt('Type the collection name to confirm:');
    if (typed !== col) { out('Cancelled — name did not match.', 'err'); return; }
    out('Restoring ' + col + ' …', 'info');
    if (btn) btn.disabled = true;
    try {
      const d = await call(api('action=restoreDatabase'), {
        method: 'POST',
        body: JSON.stringify({ releaseId, collection: col }),
      });
      const it = (d.results || [])[0] || {};
      out('OK  ' + col + ': ' + (it.count == null ? '?' : it.count) + ' docs restored', 'ok');
      if (d.preRestoreBackup) out('Pre-restore snapshot: ' + d.preRestoreBackup, 'info');
      out('Total documents written: ' + (d.totalDocs || 0), 'info');
    } catch (err) {
      out('FAILED  ' + err.message, 'err');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function restoreWhole() {
    const b = selectedBackup();
    if (!b) { out('No backup selected. Use `qb select <n>` or pick one from the list.', 'err'); return; }
    const when = fmtWhen(b);
    if (!isFull(b)) {
      out('REFUSED — only ' + (b.collectionCount || 0) + ' collections in this backup; not a full backup.', 'err');
      return;
    }
    out('Whole-database restore from ' + when + ' (' + (b.collectionCount || 0) + ' collections, ' + fmtSize(b.totalSize) + ')', 'info');
    if (!confirm('Restore the WHOLE database from ' + when + '?\n\nEvery collection will be wiped and replaced.')) return;
    const typed = prompt('Type RESTORE to proceed:');
    if (typed !== 'RESTORE') { out('Cancelled — confirmation text did not match.', 'err'); return; }

    restoreAllBtn.disabled = true;
    try {
      out('Dry run…', 'info');
      const dry = await call(api('action=restoreDatabase'), {
        method: 'POST', body: JSON.stringify({ releaseId: b.id, dryRun: true }),
      });
      out('Dry run: ' + (dry.results || []).length + ' collections, ' + (dry.totalDocs || 0) + ' docs', 'info');
      if (!dry.results || !dry.results.length) { out('REFUSED — dry run returned nothing.', 'err'); return; }

      out('Restoring…', 'info');
      const d = await call(api('action=restoreDatabase'), {
        method: 'POST', body: JSON.stringify({ releaseId: b.id }),
      });
      if (d.preRestoreBackup) out('Pre-restore snapshot: ' + d.preRestoreBackup, 'ok');
      (d.results || []).forEach((r) => {
        if (r.error) out('  ' + r.collection + ': FAILED ' + r.error, 'err');
        else out('  ' + r.collection + ': ' + r.count + ' docs', 'ok');
      });
      out('Done — ' + (d.totalDocs || 0) + ' documents written', 'ok');
      await load();
    } catch (err) {
      out('FAILED  ' + err.message, 'err');
    } finally {
      restoreAllBtn.disabled = !selected;
    }
  }

  async function dryRunWhole(b) {
    out('Dry run for backup #' + (backups.indexOf(b) + 1) + ' — ' + fmtWhen(b), 'info');
    if (!isFull(b)) out('Note: only ' + (b.collectionCount || 0) + ' collections; not a full backup.', 'warn');
    const d = await call(api('action=restoreDatabase'), {
      method: 'POST', body: JSON.stringify({ releaseId: b.id, dryRun: true }),
    });
    out('Collections: ' + (d.results || []).length + '   Documents: ' + (d.totalDocs || 0), 'ok');
    out('Nothing was changed (dry run).', 'dim');
  }

  // ── manual backup ──
  async function runBackup() {
    if (backupBusy) { out('A backup is already running — wait for it to finish.', 'warn'); return; }
    backupBusy = true;
    const label = backupNowBtn.innerHTML;
    backupNowBtn.disabled = true;
    backupNowBtn.innerHTML = '<span class="spinner"></span> Backing up…';
    out('Creating a backup release — this can take a while…', 'info');
    try {
      const d = await call(api('action=backupDatabase'), { method: 'POST', body: JSON.stringify({}) });
      const results = d.results || [];
      const failed = results.filter((r) => r.error);
      results.forEach((r) => { if (r.error) out('  ' + r.collection + ': FAILED ' + r.error, 'err'); });
      out('Backup created: ' + d.release + ' — ' + (results.length - failed.length) + '/' + results.length + ' collections', failed.length ? 'warn' : 'ok');
      if (failed.length) out(failed.length + ' collection(s) failed — check the lines above.', 'err');
      await load();
    } catch (e) {
      out('Backup failed: ' + e.message, 'err');
      statusEl.textContent = 'Failed';
    } finally {
      backupBusy = false;
      backupNowBtn.disabled = false;
      backupNowBtn.innerHTML = label;
    }
  }

  // ── terminal commands ──
  function refToBackup(ref) {
    if (!ref) return null;
    if (/^\d+$/.test(ref)) {
      const i = parseInt(ref, 10);
      if (i >= 1 && i <= backups.length) return backups[i - 1];
      return null;
    }
    return backups.find((b) => String(b.id) === ref || b.release === ref) || null;
  }
  function notFound(ref) {
    return 'Backup not found: ' + (ref || '(missing)') + '. Run `qb list` to see available backups.';
  }

  function cmdList() {
    if (!backups.length) { out('No backups found.', 'dim'); return; }
    backups.forEach((b, i) => {
      const tag = isFull(b) ? 'FULL' : 'SNAP';
      out('#' + String(i + 1).padStart(2) + '  ' + fmtWhen(b) + '  [' + tag + ']  ' +
        String(b.collectionCount || 0).padStart(2) + ' cols  ' + fmtSize(b.totalSize).padStart(9) + '  ' + b.release);
    });
  }

  function cmdStatus() {
    const total = backups.reduce((s, b) => s + (Number(b.totalSize) || 0), 0);
    out('Backups: ' + backups.length + '   Latest: ' + (backups[0] ? fmtWhen(backups[0]) : '—') + '   Total size: ' + fmtSize(total));
    const b = selectedBackup();
    out('Selected: ' + (b ? '#' + (backups.indexOf(b) + 1) + ' ' + fmtWhen(b) : 'none'));
  }

  function printHelp() {
    out('Available commands:', 'info');
    out('  help                         Show this help');
    out('  clear                        Clear the terminal');
    out('  qb make                      Create a new backup release now');
    out('  qb list                      List backups (alias: ls, backups)');
    out('  qb status                    Summary of backups and selection');
    out('  qb select <n>                Select backup #n');
    out('  qb show <n>                  List collections inside backup #n');
    out('  qb dryrun <n>                Validate a whole-database restore (no changes)');
    out('  qb restore <n>               Restore the whole database from backup #n');
    out('  qb restore <n> <collection>  Restore one collection from backup #n');
    out('  <n> is the index from `qb list` or a release tag.', 'dim');
    out('  Up/Down arrows recall previous commands.', 'dim');
  }

  function printQbHelp() {
    out('qb — backup commands:', 'info');
    out('  qb make', '');
    out('  qb list | ls', '');
    out('  qb status', '');
    out('  qb select <n>', '');
    out('  qb show <n>', '');
    out('  qb dryrun <n>', '');
    out('  qb restore <n> [collection]', '');
  }

  async function handleQb(args) {
    const sub = (args[0] || '').toLowerCase();
    const rest = args.slice(1);
    if (!sub || sub === 'help') { printQbHelp(); return; }
    if (sub === 'make') { await runBackup(); return; }
    if (sub === 'list' || sub === 'ls') { cmdList(); return; }
    if (sub === 'status') { cmdStatus(); return; }
    if (sub === 'select') {
      const b = refToBackup(rest[0]);
      if (!b) { out(notFound(rest[0]), 'err'); return; }
      selectBackup(b.id, { scroll: true });
      out('Selected backup #' + (backups.indexOf(b) + 1) + ' — ' + fmtWhen(b), 'ok');
      return;
    }
    if (sub === 'show') {
      const b = refToBackup(rest[0]);
      if (!b) { out(notFound(rest[0]), 'err'); return; }
      out('Backup #' + (backups.indexOf(b) + 1) + ' — ' + fmtWhen(b), 'info');
      try {
        const cols = await loadCollections(b.id);
        if (!cols.length) { out('  (no collections)', 'dim'); return; }
        cols.forEach((c) => out('  ' + String(c.name).padEnd(28) + fmtSize(c.bytes).padStart(10)));
      } catch (e) { out('Failed to list assets: ' + e.message, 'err'); }
      return;
    }
    if (sub === 'dryrun' || sub === 'dry-run') {
      const b = refToBackup(rest[0]);
      if (!b) { out(notFound(rest[0]), 'err'); return; }
      try { await dryRunWhole(b); } catch (e) { out('Dry run failed: ' + e.message, 'err'); }
      return;
    }
    if (sub === 'restore') {
      const b = refToBackup(rest[0]);
      if (!b) { out(notFound(rest[0]), 'err'); return; }
      if (rest[1]) { await restoreCollection(String(b.id), rest[1]); return; }
      selectBackup(b.id, { scroll: true });
      await restoreWhole();
      return;
    }
    out('Unknown qb subcommand: ' + sub + ' — try `qb help`.', 'err');
  }

  async function handleCommand(raw) {
    echoCmd(raw);
    const parts = raw.trim().split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const args = parts.slice(1);
    try {
      if (cmd === 'help' || cmd === '?') { printHelp(); return; }
      if (cmd === 'clear' || cmd === 'cls') { clearTerm(); return; }
      if (cmd === 'ls' || cmd === 'list' || cmd === 'backups') { cmdList(); return; }
      if (cmd === 'make' || cmd === 'backup') { await runBackup(); return; }
      if (cmd === 'echo') { out(args.join(' ')); return; }
      if (cmd === 'qb') { await handleQb(args); return; }
      out('Unknown command: ' + parts[0] + ' — type `help` for a list of commands.', 'err');
    } catch (e) {
      out('Error: ' + e.message, 'err');
    }
  }

  // ── wiring ──
  listEl.addEventListener('change', (e) => {
    if (e.target && e.target.matches && e.target.matches('input[name="pick"]')) selectBackup(e.target.value);
  });
  listEl.addEventListener('click', (e) => {
    const colBtn = e.target.closest('[data-cols]');
    if (colBtn) { toggleCollections(colBtn); return; }
    const colRestore = e.target.closest('[data-col]');
    if (colRestore) { restoreCollection(colRestore.dataset.release, colRestore.dataset.col, colRestore); return; }
    if (e.target.closest('button, input, a')) return;
    const item = e.target.closest('.item');
    if (item) selectBackup(item.dataset.id);
  });

  reloadBtn.addEventListener('click', load);
  restoreAllBtn.addEventListener('click', restoreWhole);
  backupNowBtn.addEventListener('click', runBackup);

  termForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = termInput.value.trim();
    if (!raw) return;
    termInput.value = '';
    if (!history.length || history[history.length - 1] !== raw) history.push(raw);
    histIndex = history.length;
    handleCommand(raw);
  });
  termInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp') {
      if (histIndex > 0) { histIndex -= 1; termInput.value = history[histIndex] || ''; }
      e.preventDefault();
    } else if (e.key === 'ArrowDown') {
      if (histIndex < history.length - 1) { histIndex += 1; termInput.value = history[histIndex] || ''; }
      else { histIndex = history.length; termInput.value = ''; }
      e.preventDefault();
    } else if (e.key === 'l' && e.ctrlKey) {
      e.preventDefault();
      clearTerm();
    }
  });
  termBody.addEventListener('click', () => {
    if (window.getSelection && String(window.getSelection()).length) return;
    termInput.focus();
  });

  // ── boot ──
  out('WYK Maths Team — database recovery console', 'info');
  out('Type `help` for commands. Try `qb make` to snapshot the database now.', 'dim');
  if (!token()) {
    listEl.innerHTML = '<div class="empty">Not signed in. <a href="/login" style="color:#60a5fa">Sign in</a> first.</div>';
    out('Not signed in — no token found in this browser.', 'err');
  } else {
    load();
  }
})();
