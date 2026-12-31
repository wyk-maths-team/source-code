// assets/js/pages/pk-bet-result.js —— PK 结算报告（永久）
Page.boot({ title: 'PK Result', requireAuth: true });

Page.ready(async (user) => {
  const params = new URLSearchParams(location.search);
  const resultId = params.get('id') || params.get('resultId');
  const root = document.getElementById('pkrRoot');
  const esc = (s) => (window.DSHUI && DSHUI.esc) ? DSHUI.esc(s) : String(s == null ? '' : s);
  const problemLink = (pid) => pid ? '<a class="pkr-link" href="/problems/' + encodeURIComponent(pid) + '">' + esc(pid) + '</a>' : '';
  const userLink = (username, display) => username ? '<a class="pkr-link" href="/users/' + encodeURIComponent(username) + '">' + esc(display || username) + '</a>' : esc(display || '');
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toLocaleString();
  const showError = (msg) => { root.innerHTML = '<div class="pkr-card pkr-msg pkr-error">' + esc(msg) + '</div>'; };

  if (!resultId) { showError('Missing result id.'); return; }
  let res;
  try { res = await apiCall('/api/pk-bet?action=result&resultId=' + encodeURIComponent(resultId)); }
  catch (e) { showError('Network error. Please retry.'); return; }
  if (!res || !res.success || !res.result) { showError((res && res.message) || 'Result not found'); return; }

  const r = res.result;
  const players = r.players || [];
  const isDraw = typeof r.isDraw === 'boolean' ? r.isDraw : (players.length === 2 && Number(players[0].totalScore) === Number(players[1].totalScore));
  const feeRate = Number.isFinite(Number(r.feeRate)) ? Number(r.feeRate) : (Number(r.pool) > 0 ? Number(r.fee) / Number(r.pool) : 0.01);
  const feePct = (feeRate * 100).toLocaleString(undefined, { maximumFractionDigits: 2 });
  const durationSec = Number(r.durationSec) || 1800;
  const verdictLabel = { AC:'Accepted', WA:'Wrong Answer', PS:'Partial', V:'Violation', SE:'System Error' };

  const playerCards = players.map((p) => {
    const isWinner = !isDraw && p.winner === true;
    const prize = Number(p.prize) || 0;
    const stake = Number(p.stake) || 0;
    const net = Number.isFinite(Number(p.net)) ? Number(p.net) : prize - stake;
    const resultLabel = isDraw ? 'Draw' : isWinner ? 'Match winner' : 'Runner-up';
    const role = isDraw ? '' : p.role === 'weak'
      ? '<span class="tag weak"><i class="fas fa-shield-halved"></i> Lower score</span>'
      : '<span class="tag strong"><i class="fas fa-fire"></i> Higher score</span>';
    const rows = (p.attempts || []).length ? p.attempts.map((a) => {
      const verdict = a.verdict || String(a.status || '').replace(/[0-9]+$/, '') || (Number(a.score) >= 100 ? 'AC' : Number(a.score) > 0 ? 'PS' : 'WA');
      return '<div class="pkr-atk"><span class="pkr-verdict v-' + esc(verdict.toLowerCase()) + '">' + esc(verdict) + '</span>' +
        problemLink(a.problemId) + '<span class="val">' + Number(a.score).toLocaleString() + ' / 100</span>' +
        '<span class="tm">@ ' + Number(a.timeSec) + 's · ' + Number(a.weighted).toLocaleString() + ' pts</span></div>';
    }).join('') : '<div class="pkr-atk pkr-muted">No valid submissions</div>';
    const crown = isWinner ? '<i class="fas fa-crown pkr-crown" aria-label="Match winner"></i>' : '';
    const netClass = net > 0 ? 'gain' : net < 0 ? 'loss' : 'flat';
    return '<section class="pkr-p ' + (isWinner ? 'winner' : isDraw ? 'draw' : 'loser') + '" aria-label="' + esc(resultLabel) + '">' +
      '<div class="nm">' + userLink(p.username, p.displayName) + crown + '<span class="pkr-outcome">' + esc(resultLabel) + '</span>' + role + '</div>' +
      '<div class="pkr-sub">Rating ' + esc(p.rating) + ' · stake ' + stake.toLocaleString() + '</div>' +
      '<div class="pkr-score">' + Number(p.totalScore || 0).toLocaleString() + '<span class="pkr-score-unit"> weighted pts</span></div>' +
      '<div class="pkr-detail">' + rows + '</div>' +
      '<div class="pkr-payout"><div class="pkr-prize"><i class="fas fa-coins"></i> Payout ' + prize.toLocaleString() + '</div>' +
      '<div class="pkr-net ' + netClass + '">Net ' + signed(net) + ' tokens</div></div></section>';
  }).join('');

  const scoreTable = (r.problemIds || []).map((pid, i) => {
    const cells = players.map((p) => {
      const a = (p.attempts || []).find((x) => x.problemId === pid);
      if (!a) return '<td class="pkr-muted">—</td>';
      return '<td><span class="pkr-verdict v-' + esc((a.verdict || 'wa').toLowerCase()) + '">' + esc(verdictLabel[a.verdict] || a.status || a.verdict || '—') + '</span> ' +
        '<span class="t-score">' + Number(a.score).toLocaleString() + '</span><span class="t-time"> @ ' + Number(a.timeSec) + 's</span><br>' +
        '<span class="t-weighted">' + Number(a.weighted).toLocaleString() + ' weighted pts</span></td>';
    }).join('');
    return '<tr><td class="t-pid">' + problemLink(pid) + '</td><td class="t-diff">' + esc(r.problemDifficulties?.[i] ?? '—') + '</td>' + cells + '</tr>';
  }).join('');

  root.innerHTML = '<div class="pkr-card">' +
    '<div class="pkr-title">PK Result' + (isDraw ? ' · Draw' : '') + '</div>' +
    '<div class="pkr-sub">' + esc(new Date(r.startAt).toLocaleString()) + ' → ' + esc(new Date(r.endAt).toLocaleString()) + ' · result ' + esc(r.id) + '</div>' +
    '<div class="pkr-row"><span>Pool <b>' + Number(r.pool).toLocaleString() + '</b></span><span>Fee (' + feePct + '%) <b>' + Number(r.fee).toLocaleString() + '</b></span>' +
    '<span>Prize <b>' + Number(r.prize).toLocaleString() + '</b></span><span>Subsidy F <b>' + esc(r.subsidyFactor) + '</b></span>' +
    '<span>Lower-score share <b>' + (Number(r.ratioWeak) * 100).toFixed(1) + '%</b></span></div>' +
    '<div class="pkr-grid">' + playerCards + '</div>' +
    '<div class="pkr-table-wrap"><table class="pkr-table"><thead><tr><th>Problem</th><th>Diff</th>' + players.map((p) => '<th>' + userLink(p.username, p.displayName) + '</th>').join('') + '</tr></thead><tbody>' + scoreTable + '</tbody></table></div>' +
    '<div class="pkr-note"><strong>How this result was calculated</strong><br>' +
    'Each problem uses your last recorded verdict (AC, WA, partial or violation) inside the match window; system errors and pending submissions do not erase a verdict. WA scores 0.<br>' +
    '<code>weighted = round((1.5 + 3 × (1 − T / ' + durationSec + ')^1.5) × difficulty² × score)</code><br>' +
    'T is the submission time in seconds. The lower-score side receives <code>prize × scoreShare × F</code>; the higher-score side receives the remainder. F is based on permanent token balances only. Payout is gross; net = payout − stake.' +
    '</div></div>';
});
