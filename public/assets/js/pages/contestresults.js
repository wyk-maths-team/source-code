
    if (!isLoggedIn()) window.location.href = '/index.html';

    const pathMatch = window.location.pathname.match(/^\/contest\/(\d+)\/results$/);
    const queryId = new URLSearchParams(location.search).get('id');
    const contestId = pathMatch ? parseInt(pathMatch[1], 10) : (queryId ? parseInt(queryId, 10) : null);

    if (!contestId) {
      document.getElementById('mainContent').innerHTML =
        '<div class="rs-empty"><i class="fas fa-triangle-exclamation"></i>Invalid URL.</div>';
      throw new Error('No ID');
    }
    document.title = `Results for Contest #${contestId} - WYK Maths Team`;

    const mainContainer = document.getElementById('mainContent');
    const currentUsername = (typeof getCurrentUser === 'function' && getCurrentUser()?.username) || '';

    async function loadResults() {
      try {
        const data = await apiCall(`/api/contests?action=results&id=${contestId}`);
        if (data.success) return data.stats;
      } catch (err) { console.error(err); }
      return null;
    }

    function escapeHtml(s) { return ((window.DSHUI && window.DSHUI.esc) || function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]; }); })(s); }

    function rankClass(rank) {
      if (rank === 1) return 'gold';
      if (rank === 2) return 'silver';
      if (rank === 3) return 'bronze';
      return '';
    }

    function fmtScore(n) {
      const v = Number(n);
      if (!Number.isFinite(v)) return '0';
      return v.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
    }

    function fmtContestDate(value) {
      const d = new Date(value);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleString('zh-HK', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
    }

    async function loadContest() {
      try {
        const data = await apiCall('/api/contests?action=page&id=' + contestId);
        if (data.success) return data.contest || null;
      } catch (err) { console.error(err); }
      return null;
    }

    //  判断是否 team（username 纯数字 = team）
    function isTeamUser(username, meta) {
      if (meta && meta.isTeam) return true;
      return /^\d+$/.test(String(username));
    }

    // ═══════════ Tooltip ═══════════
    const tooltip = document.createElement('div');
    tooltip.id = 'userTooltip';
    document.body.appendChild(tooltip);

    let tooltipTargetEl = null;

    function showTooltip(user) {
      const avatar = user.pfp
        ? `<img class="tip-avatar" src="${escapeHtml(user.pfp)}" alt="">`
        : `<div class="tip-avatar placeholder">${user.isTeam ? '👥' : '👤'}</div>`;

      tooltip.innerHTML = `
        ${avatar}
        <div class="tip-info">
          <div class="tip-display">${escapeHtml(user.displayName || user.username)}</div>
          <div class="tip-username">${user.isTeam ? 'Team #' : '@'}${escapeHtml(user.username)}</div>
          ${user.realName && !user.isTeam ? `<div class="tip-realname">${escapeHtml(user.realName)}</div>` : ''}
          ${user.isTeam && user.captain ? `<div class="tip-realname">Captain: ${escapeHtml(user.captain)}</div>` : ''}
          ${user.isTeam && user.memberCount ? `<div class="tip-realname">${user.memberCount} member${user.memberCount > 1 ? 's' : ''}</div>` : ''}
        </div>
      `;
      tooltip.style.display = 'flex';
      void tooltip.offsetWidth;
      tooltip.classList.add('visible');
    }

    function hideTooltip() {
      tooltipTargetEl = null;
      tooltip.classList.remove('visible');
      setTimeout(() => {
        if (!tooltipTargetEl) tooltip.style.display = 'none';
      }, 120);
    }

    function moveTooltip(e) {
      if (!tooltipTargetEl) return;
      const pad = 14;
      const w = tooltip.offsetWidth;
      const h = tooltip.offsetHeight;
      let x = e.clientX + pad;
      let y = e.clientY + pad;
      if (x + w > window.innerWidth - 8) x = e.clientX - w - pad;
      if (y + h > window.innerHeight - 8) y = e.clientY - h - pad;
      tooltip.style.left = Math.max(8, x) + 'px';
      tooltip.style.top  = Math.max(8, y) + 'px';
    }

    // ═══════════ Render ═══════════
    function renderResults(stats, contest) {
      const contestName = (contest && contest.name) || ('Contest #' + contestId);
      const status = (contest && contest.status) || '';
      const statusLabel = { upcoming: 'Upcoming', ongoing: 'Live', ended: 'Ended' }[status] || '';
      const statusBadge = statusLabel
        ? '<span class="cs-badge cs-badge--' + status + '"><span class="dot"></span>' + statusLabel + '</span>'
        : '';
      const startStr = contest && contest.startTime ? fmtContestDate(contest.startTime) : '';
      const durMin = contest ? (Number(contest.duration) || 0) : 0;
      const durStr = durMin >= 60 ? Math.floor(durMin / 60) + 'h ' + (durMin % 60) + 'm' : durMin + 'm';
      const participantCount = contest && contest.participantCount != null ? contest.participantCount : 0;

      const navTabs = ''
        + '<nav class="cs-tabs cs-contest-tabs" aria-label="Contest sections">'
        + '<a class="cs-tab" href="/contest/' + contestId + '"><i class="fa-solid fa-list-check"></i> Problems</a>'
        + '<a class="cs-tab active" href="/contest/' + contestId + '/results"><i class="fa-solid fa-ranking-star"></i> Results</a>'
        + '</nav>';

      const heroMeta = []
        .concat(startStr ? ['<span class="cs-meta-pill"><i class="fa-regular fa-calendar"></i>' + escapeHtml(startStr) + '</span>'] : [])
        .concat(durMin ? ['<span class="cs-meta-pill"><i class="fa-regular fa-clock"></i>' + escapeHtml(durStr) + '</span>'] : [])
        .concat(participantCount ? ['<span class="cs-meta-pill"><i class="fa-solid fa-users"></i>' + participantCount + ' participating</span>'] : [])
        .concat(contest && contest.noFeedback === true ? ['<span class="cs-meta-pill is-nofeedback"><i class="fa-solid fa-eye-slash"></i>No feedback</span>'] : [])
        .join('');

      const noFeedbackNotice = (contest && contest.noFeedback === true)
        ? '<div class="cs-notice" role="status"><i class="fas fa-eye-slash"></i><div><strong>No-feedback contest</strong><span>Verdicts and scores were hidden during the contest and published when it ended.</span></div></div>'
        : '';

      function heroHtml(eyebrow, title) {
        return '<header class="cs-hero cs-results-hero"><div class="cs-hero-grid"><div class="cs-hero-main">'
          + '<div class="cs-eyebrow"><i class="fa-solid fa-trophy"></i> ' + eyebrow + '</div>'
          + '<div class="cs-title-row"><h1>' + escapeHtml(title) + '</h1>' + statusBadge + '</div>'
          + (heroMeta ? '<div class="cs-hero-meta">' + heroMeta + '</div>' : '')
          + '</div></div></header>';
      }

      if (!stats || !stats.participants || stats.participants.length === 0) {
        mainContainer.innerHTML = '<div class="cs-page cs-results-page">'
          + heroHtml('Contest results', contestName)
          + navTabs
          + noFeedbackNotice
          + '<div class="cs-card cs-empty-card"><span class="cs-empty-icon"><i class="fa-solid fa-chart-simple"></i></span><h2>No results yet</h2><p>Standings will appear here once the contest has started and submissions have been scored.</p><a href="/contest/' + contestId + '" class="cs-btn cs-btn--primary"><i class="fa-solid fa-arrow-left"></i> Back to contest</a></div>'
          + '</div>';
        return;
      }

      const problemIds = stats.problems || [];
      const participants = stats.participants;
      const maxTotal = problemIds.length * 100;
      const problemNames = {};
      if (contest && Array.isArray(contest.problems)) {
        contest.problems.forEach(function (p) { if (p && typeof p === 'object' && p.id) problemNames[p.id] = p.name || ''; });
      }

      const totalParticipants = participants.length;
      const topScore = participants[0]?.total ?? 0;
      const totalAC = participants.reduce(function (sum, p) {
        const probs = p.problems || {};
        return sum + problemIds.filter(function (pid) {
          const info = probs[pid];
          return info && Number(info.score) >= 100;
        }).length;
      }, 0);
      const myIndex = participants.findIndex(function (p) { return p.username === currentUsername; });
      const myRank = myIndex >= 0 ? myIndex + 1 : null;

      let html = '<div class="cs-page cs-results-page">';
      html += heroHtml('Contest standings', contestName);
      html += navTabs;
      html += noFeedbackNotice;

      html += '<div class="cs-kpi-grid">'
        + '<div class="cs-kpi"><span class="cs-kpi-icon"><i class="fa-solid fa-users"></i></span><div class="cs-kpi-info"><span class="cs-kpi-label">Participants</span><strong class="cs-kpi-value">' + totalParticipants + '</strong></div></div>'
        + '<div class="cs-kpi cs-kpi--gold"><span class="cs-kpi-icon"><i class="fa-solid fa-crown"></i></span><div class="cs-kpi-info"><span class="cs-kpi-label">Top score</span><strong class="cs-kpi-value">' + fmtScore(topScore) + ' <small>/ ' + fmtScore(maxTotal) + '</small></strong></div></div>'
        + '<div class="cs-kpi cs-kpi--green"><span class="cs-kpi-icon"><i class="fa-solid fa-circle-check"></i></span><div class="cs-kpi-info"><span class="cs-kpi-label">Total AC</span><strong class="cs-kpi-value">' + totalAC + '</strong></div></div>'
        + (myRank ? '<div class="cs-kpi cs-kpi--violet"><span class="cs-kpi-icon"><i class="fa-solid fa-user-check"></i></span><div class="cs-kpi-info"><span class="cs-kpi-label">Your rank</span><strong class="cs-kpi-value">#' + myRank + '</strong></div></div>' : '')
        + '</div>';

      html += '<section class="cs-card cs-standings-card">'
        + '<div class="cs-card-head cs-card-head--between">'
        + '<div class="cs-card-title-group"><span class="cs-card-icon"><i class="fa-solid fa-ranking-star"></i></span><div><h2>Standings</h2><p>Ranked by total score · ties go to the earliest last submission.</p></div></div>'
        + '<span class="cs-count-pill">' + totalParticipants + ' contestant' + (totalParticipants !== 1 ? 's' : '') + '</span>'
        + '</div>'
        + '<div class="cs-table-wrap cs-results-scroll"><table class="cs-table cs-results-table"><thead><tr>'
        + '<th class="cs-col-rank">#</th><th class="cs-col-contestant">Contestant</th>';

      problemIds.forEach(function (pid) {
        const pname = problemNames[pid];
        html += '<th class="cs-col-problem"><span class="cs-problem-code">' + escapeHtml(pid) + '</span>' + (pname ? '<small>' + escapeHtml(pname) + '</small>' : '') + '</th>';
      });
      html += '<th class="cs-col-total">Total</th></tr></thead><tbody>';

      participants.forEach(function (p, idx) {
        const rank = idx + 1;
        const rClass = rankClass(rank);
        const isMe = p.username === currentUsername;
        const problems = p.problems || {};
        const display = p.displayName || '';
        const team = isTeamUser(p.username, p);

        let avatarContent;
        if (team) avatarContent = '<i class="fa-solid fa-users"></i>';
        else if (p.pfp) avatarContent = '<img src="' + escapeHtml(p.pfp) + '" alt="" loading="lazy" decoding="async">';
        else avatarContent = escapeHtml((p.username[0] || '?').toUpperCase());

        const href = team ? '/teams/' + encodeURIComponent(p.username) : '/users/' + encodeURIComponent(p.username);
        const mainName = team ? (display || 'Team #' + p.username) : p.username;
        let subText = '';
        if (team) {
          const mc = p.memberCount || 0;
          subText = 'Team #' + p.username + (mc ? ' · ' + mc + ' member' + (mc > 1 ? 's' : '') : '');
        } else if (display && display !== p.username) subText = display;

        html += '<tr class="' + (isMe ? 'is-me' : '') + '">'
          + '<td class="cs-col-rank"><span class="cs-rank-badge' + (rClass ? ' cs-rank-badge--' + rClass : '') + '">' + rank + '</span></td>'
          + '<td class="cs-col-contestant"><a class="cs-user-link user-link" href="' + href + '" data-username="' + escapeHtml(p.username) + '">'
          + '<span class="cs-user-avatar' + (rClass ? ' is-' + rClass : '') + (team ? ' is-team' : '') + '">' + avatarContent + '</span>'
          + '<span class="cs-user-info"><span class="cs-user-name">' + escapeHtml(mainName) + (isMe ? '<span class="cs-you-pill">You</span>' : '') + '</span>'
          + (subText ? '<span class="cs-user-sub">' + escapeHtml(subText) + '</span>' : '') + '</span></a></td>';

        problemIds.forEach(function (pid) {
          const info = problems[pid];
          if (!info) { html += '<td class="cs-score-cell is-empty"><span>—</span></td>'; return; }
          const score = Number(info.score) || 0;
          const wrongAttempts = Number(info.wrongAttempts) || 0;
          const solved = info.solved === true || score >= 100;
          const locked = info.locked === true;
          if (locked) html += '<td class="cs-score-cell is-locked"><span><i class="fa-solid fa-lock"></i>' + fmtScore(score) + '</span></td>';
          else if (solved && score >= 100 && wrongAttempts === 0) html += '<td class="cs-score-cell is-perfect"><span>' + fmtScore(score) + '</span></td>';
          else if (solved && score >= 100) html += '<td class="cs-score-cell is-solved"><span>' + fmtScore(score) + '</span></td>';
          else if (score > 0) html += '<td class="cs-score-cell is-partial"><span>' + fmtScore(score) + '</span></td>';
          else html += '<td class="cs-score-cell is-wrong"><span>' + fmtScore(score) + '</span></td>';
        });

        html += '<td class="cs-col-total"><strong>' + fmtScore(p.total ?? 0) + '</strong></td></tr>';
      });

      html += '</tbody></table></div>'
        + '<div class="cs-results-foot"><div class="cs-legend">'
        + '<span class="cs-legend-item"><span class="cs-legend-swatch is-perfect"></span>First-try AC</span>'
        + '<span class="cs-legend-item"><span class="cs-legend-swatch is-solved"></span>Accepted</span>'
        + '<span class="cs-legend-item"><span class="cs-legend-swatch is-partial"></span>Partial</span>'
        + '<span class="cs-legend-item"><span class="cs-legend-swatch is-wrong"></span>Wrong answer</span>'
        + '<span class="cs-legend-item"><span class="cs-legend-swatch is-empty"></span>Not attempted</span>'
        + '</div><span class="cs-results-note"><i class="fa-solid fa-circle-info"></i> Score shown is your best contest result.</span></div>'
        + '</section>';

      html += '<div class="cs-page-foot"><a href="/contest/' + contestId + '" class="cs-back-link"><i class="fa-solid fa-arrow-left"></i> Back to contest</a></div></div>';
      mainContainer.innerHTML = html;

      const userMap = Object.fromEntries(participants.map(function (p) { return [p.username, p]; }));
      mainContainer.querySelectorAll('.user-link').forEach(function (link) {
        link.addEventListener('mouseenter', function (e) {
          const base = userMap[link.dataset.username];
          if (!base) return;
          const u = Object.assign({}, base);
          u.isTeam = isTeamUser(u.username, u);
          u.pfp = u.pfp ? (typeof imgUrl === 'function' ? imgUrl(u.pfp, 'thumb') : u.pfp) : '';
          tooltipTargetEl = link;
          showTooltip(u);
          moveTooltip(e);
        });
        link.addEventListener('mousemove', moveTooltip);
        link.addEventListener('mouseleave', hideTooltip);
      });
    }

    (async function init() {
      const [stats, contest] = await Promise.all([loadResults(), loadContest()]);
      renderResults(stats, contest);
    })();
  
