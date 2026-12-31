
    if (!isLoggedIn()) window.location.href = '/index.html';

    const pathMatch = window.location.pathname.match(/^\/contest\/(\d+)$/);
    if (!pathMatch) {
      document.getElementById('mainContent').innerHTML =
        '<div class="cd-empty"><i class="fas fa-triangle-exclamation"></i>Invalid contest ID.</div>';
      throw new Error('No ID');
    }
    const contestId = parseInt(pathMatch[1], 10);
    document.title = `Contest #${contestId} - WYK Maths Team`;

    const mainContainer = document.getElementById('mainContent');

    function escapeHtml(s) { return ((window.DSHUI && window.DSHUI.esc) || function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]; }); })(s); }
        // ═══════════ Difficulty 渲染（移植自 problems-1.js）═══════════
    function computeDifficulty(difficulty) {
      const diff = Number(difficulty) || 0;

      if (diff === 0) {
        return { display: '∞', style: '', extraClass: '' };
      }

      const display = diff.toFixed(2);
      let style = '';
      let extraClass = '';

      if (diff >= 1 && diff < 2) {
        const lightness = 85;
        style = `background-color:hsl(0,0%,${lightness}%)!important;color:#000000!important;`;
      } else if (diff >= 2 && diff < 3) {
        const t = (diff - 2) / 1;
        const lightness = 70 - t * 35;
        style = `background-color:hsl(120,60%,${lightness}%)!important;color:#ffffff!important;`;
      } else if (diff >= 3 && diff < 4) {
        const t = (diff - 3) / 1;
        const lightness = 65 - t * 30;
        style = `background-color:hsl(210,70%,${lightness}%)!important;color:#ffffff!important;`;
      } else if (diff >= 4 && diff < 5) {
        const t = (diff - 4) / 1;
        const lightness = 65 - t * 30;
        style = `background-color:hsl(280,60%,${lightness}%)!important;color:#ffffff!important;`;
      } else if (diff >= 5 && diff < 6) {
        const t = (diff - 5) / 1;
        const lightness = 70 - t * 30;
        style = `background-color:hsl(45,80%,${lightness}%)!important;color:#000000!important;`;
      } else if (diff >= 6 && diff < 7) {
        const t = (diff - 6) / 1;
        const lightness = 60 - t * 25;
        style = `background-color:hsl(0,70%,${lightness}%)!important;color:#ffffff!important;`;
      } else if (diff >= 7 && diff < 8) {
        extraClass = 'rainbow-bg';
        style = `color:#000000!important;`;
      } else if (diff >= 8 && diff < 9) {
        extraClass = 'star-shine';
        style = `color:#000000!important;`;
      } else {
        // diff >= 9；順帶涵蓋 0 < diff < 1 的極端邊界（原邏輯同樣落入 chaos）
        extraClass = 'chaos';
        style = `color:#ffffff!important;`;
      }

      return { display, style, extraClass };
    }
    let _countdownTimer = null;
    function clearCountdown() {
      if (_countdownTimer) { clearInterval(_countdownTimer); _countdownTimer = null; }
    }

    function fmtDuration(ms) {
      if (ms <= 0) return '00:00:00';
      const totalSec = Math.floor(ms / 1000);
      const d = Math.floor(totalSec / 86400);
      const h = Math.floor((totalSec % 86400) / 3600);
      const m = Math.floor((totalSec % 3600) / 60);
      const s = totalSec % 60;
      const pad = n => String(n).padStart(2, '0');
      if (d > 0) return `${d}d ${pad(h)}:${pad(m)}:${pad(s)}`;
      return `${pad(h)}:${pad(m)}:${pad(s)}`;
    }

    function fmtScore(n) {
      const v = Number(n);
      if (!Number.isFinite(v)) return '0';
      return v.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
    }

    function setupCountdown(contest) {
      clearCountdown();
      const start = new Date(contest.startTime).getTime();
      const durMs = (Number(contest.duration) || 0) * 60_000;
      const end = start + durMs;

      const tick = () => {
        const now = Date.now();
        const valEl = document.getElementById('cdCountdownVal');
        const labelEl = document.getElementById('cdCountdownLabel');
        const fillEl = document.getElementById('cdProgressFill');
        if (!valEl || !labelEl || !fillEl) return;

        if (now < start) {
          labelEl.textContent = 'Starts in';
          valEl.textContent = fmtDuration(start - now);
          fillEl.style.width = '0%';
          fillEl.classList.remove('done');
        } else if (now < end) {
          labelEl.textContent = 'Ends in';
          valEl.textContent = fmtDuration(end - now);
          const pct = durMs > 0 ? ((now - start) / durMs) * 100 : 100;
          fillEl.style.width = Math.min(100, Math.max(0, pct)) + '%';
          fillEl.classList.remove('done');
        } else {
          labelEl.textContent = 'Contest ended';
          valEl.textContent = '—';
          fillEl.style.width = '100%';
          fillEl.classList.add('done');
          clearCountdown();
        }
      };
      tick();
      _countdownTimer = setInterval(tick, 1000);
    }

    async function loadPage() {
      try {
        const data = await apiCall(`/api/contests?action=page&id=${contestId}`);
        if (data.success && data.contest) {
          //  特殊竞赛 → 重定向
          if (data.contest.special === true) {
            location.replace(`/tcontest/${contestId}`);
            return null;
          }
          return data.contest;
        }
      } catch (err) { console.error(err); }
      return null;
    }

    function renderContest(contest) {
      clearCountdown();

      if (!contest) {
        mainContainer.innerHTML = '<div class="cs-page"><div class="cs-card cs-empty-card"><span class="cs-empty-icon"><i class="fa-solid fa-circle-question"></i></span><h2>Contest not found</h2><p>The contest may have been removed or is not public.</p><a href="/contest" class="cs-btn cs-btn--primary"><i class="fa-solid fa-arrow-left"></i> Browse contests</a></div></div>';
        return;
      }

      const status = contest.status;
      const isParticipant = contest.isParticipant;
      const userStates = contest.userContestStates || {};
      const userScores = contest.userScores || {};
      const userAttempts = contest.userWrongAttempts || {};
      const userLocked = contest.userLocked || {};
      const globalStates = contest.globalStates || {};
      const pendingCounts = contest.pendingCounts || {};
      const currentUser = (typeof getCurrentUser === 'function' && getCurrentUser()) || {};
      const myUsername = currentUser.username || '';

      const startDate = new Date(contest.startTime);
      const startStr = startDate.toLocaleString('zh-HK', {
        year: 'numeric', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false
      });

      const durMin = Number(contest.duration) || 0;
      const durH = Math.floor(durMin / 60);
      const durM = durMin % 60;
      const durStr = durH > 0 ? durH + 'h ' + durM + 'm' : durM + 'm';

      const endDate = new Date(startDate.getTime() + durMin * 60_000);
      const endStr = endDate.toLocaleString('zh-HK', {
        year: 'numeric', month: 'short', day: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false
      });

      const statusLabel = { upcoming: 'Upcoming', ongoing: 'Live', ended: 'Ended' }[status] || status;

      let actionHtml = '';
      if (status === 'upcoming') {
        actionHtml = isParticipant
          ? '<button id="quitBtn" class="cs-btn cs-btn--danger"><i class="fas fa-right-from-bracket"></i> Quit contest</button>'
          : '<button id="joinBtn" class="cs-btn cs-btn--primary"><i class="fas fa-right-to-bracket"></i> Join contest</button>';
      } else if (status === 'ongoing') {
        if (isParticipant) {
          if (contest.noFeedback === true) {
            actionHtml = contest.hasRetired
              ? '<button class="cs-btn cs-btn--ghost" disabled title="You already finished this contest"><i class="fas fa-flag-checkered"></i> Finished</button>'
              : '<button class="cs-btn cs-btn--ghost" disabled title="No-feedback contest: results are revealed when the contest ends"><i class="fas fa-eye-slash"></i> No feedback</button>';
          } else {
            actionHtml = contest.hasRetired
              ? '<button class="cs-btn cs-btn--ghost" disabled title="You already finished this contest"><i class="fas fa-flag-checkered"></i> Finished</button>'
              : '<button id="retireBtn" class="cs-btn cs-btn--success" title="Only available after you AC every problem"><i class="fas fa-flag-checkered"></i> Finish early</button>';
          }
        } else {
          actionHtml = '<button id="joinBtn" class="cs-btn cs-btn--primary"><i class="fas fa-right-to-bracket"></i> Join live contest</button>';
        }
      }

      const shownProblems = Array.isArray(contest.problems) ? contest.problems.length : 0;
      const parts = Array.isArray(contest.participants) ? contest.participants : [];

      let html = '<div class="cs-page cs-contest-page">';

      html += `
        <header class="cs-hero cs-contest-hero">
          <div class="cs-hero-grid">
            <div class="cs-hero-main">
              <div class="cs-eyebrow"><i class="fa-solid fa-trophy"></i> Contest · #${contestId}</div>
              <div class="cs-title-row">
                <h1>${escapeHtml(contest.name || 'Contest')}</h1>
                <span class="cs-badge cs-badge--${status}"><span class="dot"></span>${statusLabel}</span>
              </div>
              <div class="cs-hero-meta">
                <span class="cs-meta-pill"><i class="fa-regular fa-calendar"></i>${escapeHtml(startStr)}</span>
                <span class="cs-meta-pill"><i class="fa-regular fa-clock"></i>${escapeHtml(durStr)}</span>
                <span class="cs-meta-pill"><i class="fa-solid fa-users"></i>${contest.participantCount} participating</span>
                ${contest.noFeedback === true ? '<span class="cs-meta-pill is-nofeedback"><i class="fa-solid fa-eye-slash"></i>No feedback</span>' : ''}
              </div>
              ${actionHtml ? '<div class="cs-hero-actions">' + actionHtml + '</div>' : ''}
            </div>
            <div class="cs-countdown-card">
              <div class="cs-countdown-head">
                <span id="cdCountdownLabel">—</span>
                <span class="cs-countdown-tag">${status === 'ongoing' ? 'Live now' : status === 'upcoming' ? 'Scheduled' : 'Finished'}</span>
              </div>
              <div class="cs-countdown-val" id="cdCountdownVal">--:--:--</div>
              <div class="cs-progress"><div class="cs-progress-fill" id="cdProgressFill" style="width:0%"></div></div>
            </div>
          </div>
        </header>
      `;

      html += `
        <nav class="cs-tabs cs-contest-tabs" aria-label="Contest sections">
          <a class="cs-tab active" href="/contest/${contestId}"><i class="fa-solid fa-list-check"></i> Problems</a>
          ${status !== 'upcoming' && !(contest.noFeedback === true && status === 'ongoing')
            ? '<a class="cs-tab" href="/contest/' + contestId + '/results"><i class="fa-solid fa-ranking-star"></i> Results</a>'
            : (contest.noFeedback === true && status === 'ongoing'
              ? '<span class="cs-tab is-disabled" title="Results open after the contest ends"><i class="fa-solid fa-lock"></i> Results</span>'
              : '<span class="cs-tab is-disabled" title="Results open after the contest starts"><i class="fa-solid fa-lock"></i> Results</span>')}
        </nav>
      `;

      if (contest.noFeedback === true && status !== 'ended') {
        html += `
          <div class="cs-notice" role="status">
            <i class="fas fa-eye-slash"></i>
            <div>
              <strong>No-feedback mode</strong>
              <span>${status === 'ongoing'
                ? 'Your submissions are recorded as pending. Verdicts, scores and the leaderboard are revealed when the contest ends.'
                : 'During this contest you will not see verdicts or scores. Results are revealed when it ends.'}</span>
            </div>
          </div>
        `;
      }

      const canSeeProblems =
        (status === 'ongoing' || status === 'ended') &&
        isParticipant &&
        shownProblems > 0;

      if (canSeeProblems) {
        html += `
          <section class="cs-card cs-problems-card">
            <div class="cs-card-head cs-card-head--between">
              <div class="cs-card-title-group">
                <span class="cs-card-icon"><i class="fa-solid fa-list-check"></i></span>
                <div><h2>Problems</h2><p>${contest.noFeedback === true && status === 'ongoing'
                  ? 'Open a problem to make a submission. Submissions stay pending until the contest ends.'
                  : 'Open a problem to make a submission. Your latest score is shown below.'}</p></div>
              </div>
              <span class="cs-count-pill">${shownProblems} problem${shownProblems !== 1 ? 's' : ''}</span>
            </div>
            <div class="cs-table-wrap">
              <table class="cs-table cs-problem-table">
                <thead>
                  <tr>
                    <th style="width:116px;">ID</th>
                    <th>Problem name</th>
                    <th class="cs-hide-sm" style="width:124px;">Type</th>
                    <th class="cs-hide-sm" style="width:92px;">Difficulty</th>
                    <th style="width:176px;">${contest.noFeedback === true && status === 'ongoing' ? 'Your submissions' : 'Your result'}</th>
                    <th style="width:224px;text-align:right;">Action</th>
                  </tr>
                </thead>
                <tbody>
        `;
        contest.problems.forEach(prob => {
          const state = userStates[prob.id] || 'not_started';
          const rawScore = userScores[prob.id];
          const hasContestRecord = rawScore !== undefined && rawScore !== null;
          const score = Number(rawScore) || 0;
          const attempts = userAttempts[prob.id] || 0;
          const solved = state === 'passed';
          const locked = userLocked[prob.id] === true;
          const globalPassed = globalStates[prob.id] === 'passed';
          const pendingCount = Number(pendingCounts[prob.id]) || 0;

          let rowClass = 'none';
          let badgeIcon = 'fa-minus';
          let statusDisplay = 'Not attempted';

          if (contest.noFeedback === true && pendingCount > 0) {
            rowClass = 'pending'; badgeIcon = 'fa-hourglass-half'; statusDisplay = 'Pending (' + pendingCount + ' submitted)';
          } else if (!hasContestRecord && globalPassed) {
            rowClass = 'before'; badgeIcon = 'fa-circle-check'; statusDisplay = 'Finished before';
          } else if (solved && attempts === 0) {
            rowClass = 'perfect'; badgeIcon = 'fa-star'; statusDisplay = fmtScore(score) + ' pts';
          } else if (solved) {
            rowClass = 'solved'; badgeIcon = 'fa-circle-check'; statusDisplay = fmtScore(score) + ' pts';
          } else if (score > 0) {
            rowClass = 'partial'; badgeIcon = 'fa-circle-half-stroke'; statusDisplay = fmtScore(score) + ' pts';
          } else if (hasContestRecord) {
            rowClass = 'failed'; badgeIcon = locked ? 'fa-lock' : 'fa-circle-xmark'; statusDisplay = (locked ? 'Locked · ' : '') + fmtScore(score) + ' pts';
          }

          const isPhoto = prob.evalType === 'image_model';
          const typeBadge = isPhoto
            ? '<span class="cs-type-chip is-photo"><i class="fa-solid fa-camera"></i>Photo</span>'
            : '<span class="cs-type-chip is-numeric"><i class="fa-solid fa-calculator"></i>Numeric</span>';
          const diffInfo = computeDifficulty(prob.difficulty);
          const problemHref = '/problems/' + encodeURIComponent(prob.id);
          const subHref = '/submissions/problem/' + encodeURIComponent(prob.id) + (myUsername ? '?user=' + encodeURIComponent(myUsername) : '');

          html += `
            <tr class="cs-problem-row cs-problem-row--${rowClass}" onclick="window.location.href='${problemHref}'">
              <td><span class="cs-problem-id">${escapeHtml(prob.id)}</span></td>
              <td><span class="cs-problem-name">${escapeHtml(prob.name || '')}</span></td>
              <td class="cs-hide-sm">${typeBadge}</td>
              <td class="cs-hide-sm"><span class="cs-diff cd-diff ${diffInfo.extraClass}" style="${diffInfo.style}">${diffInfo.display}</span></td>
              <td><span class="cs-state is-${rowClass}"><i class="fas ${badgeIcon}"></i>${escapeHtml(statusDisplay)}</span></td>
              <td>
                <div class="cs-row-actions">
                  <a class="cs-btn cs-btn--primary cs-btn--xs" href="${problemHref}" onclick="event.stopPropagation()"><i class="fa-solid fa-arrow-right-to-bracket"></i>${status === 'ongoing' ? 'Open' : 'View'}</a>
                  <a class="cs-btn cs-btn--soft cs-btn--xs" href="${subHref}" onclick="event.stopPropagation()"><i class="fa-solid fa-paper-plane"></i>Submissions</a>
                </div>
              </td>
            </tr>
          `;
        });
        html += '</tbody></table></div></section>';
      } else if (status === 'upcoming') {
        html += '<section class="cs-card"><div class="cs-empty-card"><span class="cs-empty-icon"><i class="fa-solid fa-hourglass-start"></i></span><h2>Problems unlock at the start time</h2><p>The problem set will appear here when the contest begins.</p></div></section>';
      } else if (!isParticipant && status === 'ended') {
        html += '<section class="cs-card"><div class="cs-empty-card"><span class="cs-empty-icon"><i class="fa-solid fa-user-slash"></i></span><h2>Not a contestant</h2><p>You were not registered as a participant in this contest.</p></div></section>';
      } else if (!isParticipant) {
        html += '<section class="cs-card"><div class="cs-empty-card"><span class="cs-empty-icon"><i class="fa-solid fa-right-to-bracket"></i></span><h2>Join the live contest</h2><p>Register as a contestant to unlock the problem set.</p></div></section>';
      } else {
        html += '<section class="cs-card"><div class="cs-empty-card"><span class="cs-empty-icon"><i class="fa-solid fa-list-check"></i></span><h2>No problems configured</h2><p>There are no problems in this contest yet.</p></div></section>';
      }

      const participationLabel = isParticipant ? (contest.hasRetired ? 'Finished early' : 'Joined') : 'Not joined';
      html += `
        <div class="cs-info-grid">
          <section class="cs-card cs-info-card">
            <div class="cs-card-head">
              <span class="cs-card-icon"><i class="fa-solid fa-sliders"></i></span>
              <div class="cs-card-title-group"><h2>Configuration</h2></div>
            </div>
            <div class="cs-kv-list">
              <div class="cs-kv"><span>Format</span><strong>${contest.special === true ? 'Team contest' : 'Individual contest'}</strong></div>
              <div class="cs-kv"><span>Visibility</span><strong>${contest.public !== false ? 'Public' : 'Invite only'}</strong></div>
              <div class="cs-kv"><span>Feedback</span><strong>${contest.noFeedback === true ? 'No feedback · revealed when the contest ends' : 'Immediate'}</strong></div>
              <div class="cs-kv"><span>Problems</span><strong>${(status === 'upcoming' && shownProblems === 0) ? 'Revealed at start' : shownProblems}</strong></div>
              <div class="cs-kv"><span>Your entry</span><strong>${participationLabel}</strong></div>
            </div>
          </section>
          <section class="cs-card cs-info-card">
            <div class="cs-card-head">
              <span class="cs-card-icon"><i class="fa-regular fa-calendar-alt"></i></span>
              <div class="cs-card-title-group"><h2>Schedule</h2></div>
            </div>
            <div class="cs-kv-list">
              <div class="cs-kv"><span>Contest starts</span><strong>${escapeHtml(startStr)}</strong></div>
              <div class="cs-kv"><span>Contest ends</span><strong>${escapeHtml(endStr)}</strong></div>
              <div class="cs-kv"><span>Duration</span><strong>${escapeHtml(durStr)}</strong></div>
            </div>
          </section>
        </div>
      `;

      html += `
        <section class="cs-card cs-participants-card">
          <div class="cs-card-head cs-card-head--between">
            <div class="cs-card-title-group">
              <span class="cs-card-icon"><i class="fa-solid fa-users"></i></span>
              <div><h2>Contestants</h2><p>${isParticipant ? 'You are registered for this contest.' : 'Participants registered for this contest.'}</p></div>
            </div>
            <span class="cs-count-pill">${parts.length} registered</span>
          </div>
          ${parts.length
            ? '<div class="cs-contestant-grid">' + parts.map(p => '<a class="cs-contestant" href="/users/' + encodeURIComponent(p) + '" title="@' + escapeHtml(p) + '"><span class="cs-contestant-avatar">' + escapeHtml((p[0] || '?').toUpperCase()) + '</span><span class="cs-contestant-name">' + escapeHtml(p) + '</span></a>').join('') + '</div>'
            : '<div class="cs-empty-inline"><i class="fa-solid fa-user-group"></i> No participants yet.</div>'}
        </section>
      `;

      html += '<div class="cs-page-foot"><a href="/contest" class="cs-back-link"><i class="fa-solid fa-arrow-left"></i> Back to all contests</a></div></div>';

      mainContainer.innerHTML = html;

      setupCountdown(contest);

      const joinBtn = document.getElementById('joinBtn');
      if (joinBtn) joinBtn.addEventListener('click', () => joinContest(joinBtn));
      const quitBtn = document.getElementById('quitBtn');
      if (quitBtn && !quitBtn.disabled) quitBtn.addEventListener('click', () => quitContest(quitBtn));
      const retireBtn = document.getElementById('retireBtn');
      if (retireBtn) retireBtn.addEventListener('click', () => retireContest(retireBtn));
    }

    async function reload() {

      const fresh = await loadPage();
      renderContest(fresh);
    }

    async function joinContest(btn) {
      if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Joining…'; }
      try {
        const res = await apiCall('/api/contests?action=join', 'POST', { contestId });
        if (res.success) {
          await reload();
        } else {
          (window.DSHUI ? DSHUI.toast(res.message || 'Failed to join contest', 'err') : alert(res.message || 'Failed to join contest'));
          if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-right-to-bracket"></i> Join Contest'; }
        }
      } catch (err) {
        (window.DSHUI ? DSHUI.toast('Network error: ' + err.message, 'err') : alert('Network error: ' + err.message));
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-right-to-bracket"></i> Join Contest'; }
      }
    }

    // 提前結束：必須所有題目都 AC 過（不限提交次數）
    async function retireContest(btn) {
      if (!confirm('Finish the contest now?\n\nOnly allowed once you have AC\'d every problem.')) return;
      if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Finishing…'; }
      try {
        const res = await apiCall('/api/contests?action=retire', 'POST', { contestId });
        if (res.success) {
          (window.DSHUI ? DSHUI.toast('Contest finished', 'ok') : null);
          await reload();
        } else {
          (window.DSHUI ? DSHUI.toast(res.message || 'Failed to finish contest', 'err') : alert(res.message || 'Failed'));
          if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-flag-checkered"></i> Finish Early'; }
        }
      } catch (err) {
        (window.DSHUI ? DSHUI.toast(err.message || 'Failed to finish contest', 'err') : alert(err.message || 'Failed'));
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-flag-checkered"></i> Finish Early'; }
      }
    }

    async function quitContest(btn) {
      if (!confirm('Confirm quit? You cannot rejoin after the contest starts.')) return;
      if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Quitting…'; }
      try {
        const res = await apiCall('/api/contests?action=quit', 'POST', { contestId });
        if (res.success) {
          await reload();
        } else {
          (window.DSHUI ? DSHUI.toast(res.message || 'Failed to quit contest', 'err') : alert(res.message || 'Failed to quit contest'));
          if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-right-from-bracket"></i> Quit Contest'; }
        }
      } catch (err) {
        (window.DSHUI ? DSHUI.toast('Network error: ' + err.message, 'err') : alert('Network error: ' + err.message));
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-right-from-bracket"></i> Quit Contest'; }
      }
    }

    window.addEventListener('beforeunload', clearCountdown);

    (async function init() {
      const contest = await loadPage();
      renderContest(contest);
    })();
  
