// assets/js/pages/admin-recalculate.js
(function () {
  'use strict';
  var user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
  if (typeof isLoggedIn === 'function' && (!isLoggedIn() || !user || (user.role !== 'admin' && user.role !== 'root'))) {
    window.location.href = '/index.html';
    return;
  }
  var btn = document.getElementById('recalcSolvesBtn');
  var statusEl = document.getElementById('recalcStatus');
  if (!btn || !statusEl) return;

  btn.addEventListener('click', async function () {
    if (btn.disabled) return;
    var original = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Syncing solves with submissions…';
    statusEl.className = 'recalc-status';
    statusEl.textContent = 'Recalculating every user from submissions. This may take a few minutes…';
    var started = Date.now();
    try {
      var r = await API.post('/api/admin-recalculate?action=syncSolves', {});
      if (!r || !r.success) throw new Error((r && r.message) || 'Recalculation failed');
      var secs = ((r.durationMs || (Date.now() - started)) / 1000).toFixed(2);
      statusEl.className = 'recalc-status ok';
      statusEl.textContent =
        'Done in ' + secs + 's.\n' +
        r.usersProcessed + ' users processed · ' + r.changedUsers + ' updated · ' + r.submissionsScanned.toLocaleString() + ' submissions scanned.\n' +
        'States: ' + r.statesBefore.passed.toLocaleString() + ' passed / ' + r.statesBefore.failed.toLocaleString() + ' failed → ' +
        r.statesAfter.passed.toLocaleString() + ' passed / ' + r.statesAfter.failed.toLocaleString() + ' failed.\n' +
        'Entries: +' + r.changedEntries.added + ' added, −' + r.changedEntries.removed + ' removed, ' + r.changedEntries.flipped + ' changed.';
    } catch (err) {
      statusEl.className = 'recalc-status err';
      statusEl.textContent = 'Recalculation failed: ' + (err && err.message ? err.message : 'unknown error');
    } finally {
      btn.disabled = false;
      btn.innerHTML = original;
    }
  });
})();
