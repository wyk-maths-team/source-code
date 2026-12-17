
    if (!isLoggedIn()) window.location.href = '/index.html';

    const mainContainer = document.getElementById('mainContent');
    const currentUsername = getCurrentUser()?.username || '';
    const catalog = window.MojCatalog || null;
    let schoolMap = {};
    let mySchoolId = '';
    let scopeMode = 'all';   // 'all' | 'school'（登录用户自己的学校）

    function escapeHtml(s) { return ((window.DSHUI && window.DSHUI.esc) || function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]; }); })(s); }

    //  相对时间
    function formatLastSeen(ts) {
      if (!ts) return 'never';
      const d = new Date(ts);
      const now = Date.now();
      const diff = now - d.getTime();

      if (diff < 0) return 'just now';
      if (diff < 60_000) return 'just now';
      if (diff < 3600_000) {
        const m = Math.floor(diff / 60_000);
        return `${m} minute${m > 1 ? 's' : ''} ago`;
      }
      if (diff < 86400_000) {
        const h = Math.floor(diff / 3600_000);
        return `${h} hour${h > 1 ? 's' : ''} ago`;
      }

      const p = n => String(n).padStart(2, '0');
      const hhmm = `${p(d.getHours())}:${p(d.getMinutes())}`;
      const today = new Date();
      const yesterday = new Date(today);
      yesterday.setDate(today.getDate() - 1);

      if (d.toDateString() === yesterday.toDateString()) return `yesterday ${hhmm}`;
      if (d.getFullYear() === today.getFullYear()) {
        return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${hhmm}`;
      }
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }

    //  头像 + 绿点
    function avatarHtml(user, size = 24) {
      const pfp = user.pfp;
      const online = user.online;
      const inner = pfp
        ? `<img src="${escapeHtml(imgUrl(pfp, 'thumb'))}" alt="" loading="lazy" decoding="async">`
        : `<div class="avatar-placeholder"><i class="fas fa-user"></i></div>`;
      const dot = online ? '<span class="online-dot" title="Online"></span>' : '';
      return `<span class="user-avatar-wrap" style="width:${size}px;height:${size}px;">${inner}${dot}</span>`;
    }

    /* ═══════════════════════════════════════════════
        Rating 字重 + 徽章
       ═══════════════════════════════════════════════ */

    function ratingWeight(rating) {
      if (rating >= 2900) return 900;

      const bounds = [
        { min: 2600, base: 700, inc: 100 },  // [2600, 2900)
        { min: 2400, base: 600, inc: 100 },  // [2400, 2600)
        { min: 2200, base: 600, inc: 100 },  // [2200, 2400)
        { min: 2100, base: 500, inc: 100 },  // [2100, 2200)
        { min: 1900, base: 500, inc: 100 },  // [1900, 2100)
        { min: 1600, base: 500, inc: 100 },  // [1600, 1900)
        { min: 1400, base: 400, inc: 100 },  // [1400, 1600)
        { min: 1200, base: 400, inc: 100 },  // [1200, 1400)
        { min: 1000, base: 400, inc: 100 },  // [1000, 1200)
      ];

      let tier = bounds[bounds.length - 1];
      let nextMin = 1200;
      let tierIdx = bounds.length - 1;

      for (let i = 0; i < bounds.length; i++) {
        if (rating >= bounds[i].min) {
          tier = bounds[i];
          nextMin = i > 0 ? bounds[i - 1].min : 2900;
          tierIdx = i;
          break;
        }
      }

      const range = nextMin - tier.min;
      const p = range > 0 ? (rating - tier.min) / range : 0;
      let weight = tier.base + p * tier.inc;

      if (rating === tier.min && tierIdx < bounds.length - 1) {
        weight += 100;
      }

      return Math.round(weight);
    }

    function ratingBadge(rating, tierColor, tierGlow) {
      if (typeof rating !== 'number' || !Number.isFinite(rating)) return '';
      const fw = ratingWeight(rating);

      if (rating >= 2900) {
        return `<span class="user-rating user-rating--legend"
                      style="font-weight:${fw};">${rating}</span>`;
      }

      const extraClass = rating >= 2600 ? ' user-rating--elite' : '';

      return `<span class="user-rating${extraClass}"
                    style="color:${tierColor};
                           font-weight:${fw};
                           text-shadow: 0 0 6px ${tierGlow};">
                ${rating}
              </span>`;
    }

    // ═══════════════ Skeleton ═══════════════
    function renderSkeleton() {
      mainContainer.innerHTML = `
        <div class="leaderboard-container">
          <div class="page-header">
            <div class="header-left">
              <h1>Leaderboard</h1>
              <div class="period-tabs scope-tabs" id="scopeTabs" role="group" aria-label="Leaderboard scope">
                <button class="period-btn active" data-scope="all" type="button"><i class="fas fa-globe"></i> All Users</button>
                <button class="period-btn" data-scope="school" type="button"><i class="fas fa-school"></i> School</button>
              </div>
              <div class="period-tabs" id="periodTabs">
                <button class="period-btn active" data-period="overall">Overall</button>
                <button class="period-btn" data-period="monthly">Monthly</button>
                <button class="period-btn" data-period="weekly">Weekly</button>
                <button class="period-btn" data-period="daily">Daily</button>
              </div>
            </div>
            <div class="btn-group">
              <button class="btn btn-info" data-sort="solves">By Solves</button>
              <button class="btn" data-sort="rating">By Rating</button>
              <button class="btn" data-sort="tokens">By Tokens</button>
              <button class="btn" data-sort="map">By Map</button>
              <a href="/charts" class="btn">Chart</a>
              <button class="btn" id="refreshBtn" title="Refresh leaderboard">
                <i class="fas fa-rotate"></i> Refresh <span class="rf-time" id="refreshTime"></span>
              </button>
            </div>
          </div>
          <div class="lb-me-card" id="lbMeCard" hidden></div>
          <div class="table-responsive">
            <table class="submissions-table">
              <thead>
                <tr>
                  <th style="width:8%" class="text-center">Rank</th>
                  <th style="width:46%">User</th>
                  <th style="width:34%">School</th>
                  <th id="metricHead" style="width:12%" class="text-center">Tasks Solved</th>
                </tr>
              </thead>
              <tbody id="leaderboardBody">
                <tr>
                  <td colspan="4" class="text-center">
                    <span class="spinner"></span> Loading leaderboard…
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      `;
    }

    // ═══════════════ Tooltip ═══════════════
    const tooltip = document.createElement('div');
    tooltip.id = 'userTooltip';
    document.body.appendChild(tooltip);

    let tooltipTargetEl = null;
    let leaderboardUserMap = {};

    function showTooltip(user) {
      const avatarInner = user.pfp
        ? `<img class="tip-avatar" src="${escapeHtml(imgUrl(user.pfp, 'hover'))}" alt="">`
        : `<div class="tip-avatar placeholder"><i class="fas fa-user"></i></div>`;
      const avatar = `
        <div class="tip-avatar-wrap">
          ${avatarInner}
          ${user.online ? '<span class="online-dot" title="Online"></span>' : ''}
        </div>`;

      const ratingLine = (typeof user.rating === 'number')
        ? `Rating: ${ratingBadge(user.rating, user.tierColor, user.tierGlow)}<br>`
        : '';

      tooltip.innerHTML = `
        ${avatar}
        <div class="tip-info">
          <div class="tip-display">${escapeHtml(user.displayName || user.username)}</div>
          <div class="tip-username">@${escapeHtml(user.username)}</div>
          ${user.realName ? `<div class="tip-realname">${escapeHtml(user.realName)}</div>` : ''}
          <div class="tip-realname" style="margin-top:4px;">
            ${ratingLine}
            <span style="color:${user.online ? '#2ecc71' : '#aaa'};">
              <i class="fas fa-circle" style="font-size:6px;vertical-align:middle;"></i>
              ${user.online
                ? 'Online'
                : user.explicitlyOffline
                  ? `Offline (logged out) · Last seen: ${escapeHtml(formatLastSeen(user.lastSeenAt))}`
                  : `Last seen: ${escapeHtml(formatLastSeen(user.lastSeenAt))}`}
            </span>
          </div>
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

    // ═══════════════ Leaderboard ═══════════════
    let isLoadingLeaderboard = false;
    let periodMode = 'overall';   // 'overall' | 'monthly' | 'weekly' | 'daily'
    let sortMode = 'solves';      // 'solves' | 'rating' | 'tokens' | 'map'
    let lastData = null;

    // 财富显示：M / K / B / T，最多一位小数，数字+单位不超过 6 个字符
    function formatTokens(n) {
      const num = Number(n) || 0;
      const sign = num < 0 ? '-' : '';
      let abs = Math.abs(num);
      const units = ['', 'K', 'M', 'B', 'T'];
      let i = 0;

      while (abs >= 1000 && i < units.length - 1) { abs /= 1000; i++; }
      if (i === 0) return sign + String(Math.round(abs));

      let v = abs.toFixed(1);
      // 999,999,999 这类会被四舍五入成 "1000.0M"，进一位变成 1.0B
      if (Number(v) >= 1000 && i < units.length - 1) {
        v = (Number(v) / 1000).toFixed(1);
        i++;
      }
      return sign + v + units[i];
    }

    function formatTime(d) {
      const p = n => String(n).padStart(2, '0');
      return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
    }

    //  只有 overall 才允许按 rating 排序，其余周期榜强制按 solves
    function sortedEntries(entries) {
      if (periodMode !== 'overall') return entries;   // 周期榜 / Map 榜都由后端排好
      if (sortMode === 'tokens' || sortMode === 'map') return entries;
      if (sortMode !== 'rating') return entries;
      return [...entries]
        .sort((a, b) => (b.rating - a.rating) || (b.solves - a.solves) || a.username.localeCompare(b.username))
        .map((e, i) => ({ ...e, rank: i + 1 }));
    }

    function updatePeriodButtons() {
      document.querySelectorAll('[data-period]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.period === periodMode);
      });
    }

    function updateSortButtons() {
      document.querySelectorAll('[data-sort]').forEach((b) => {
      if (b.dataset.sort === 'map') b.addEventListener('click', () => { periodMode = 'overall'; updatePeriodButtons(); });
    });
    document.querySelectorAll('[data-sort]').forEach(btn => {
        const active = btn.dataset.sort === sortMode;
        btn.classList.toggle('btn-info', active);
        btn.disabled = active;
      });

      const mh = document.getElementById('metricHead');
      if (mh) {
        if (sortMode === 'tokens') {
          mh.textContent = 'Tokens';
        } else if (sortMode === 'rating' && periodMode !== 'overall') {
          mh.textContent = 'Rating Gain';
        } else if (periodMode !== 'overall') {
          const label = { monthly: 'This Month', weekly: 'This Week', daily: 'Today' }[periodMode] || 'Solves';
          mh.textContent = label;
        } else {
          mh.textContent = sortMode === 'rating' ? 'Rating' : 'Tasks Solved';
        }
      }
    }

    // Sticky-feeling personal summary above the board: lets the signed-in user spot their rank instantly.
    function schoolCell(entry) {
      const sid = entry.schoolId || (scopeMode === 'school' ? mySchoolId : '');
      const s = sid && schoolMap[sid];
      if (!s) return '<span class="lb-school-none">—</span>';
      const logo = s.logo
        ? `<img class="lb-school-logo" src="${escapeHtml(s.logo)}" alt="" loading="lazy" decoding="async">`
        : `<span class="lb-school-logo lb-school-monogram">${escapeHtml((s.name || s.id || '?').charAt(0).toUpperCase())}</span>`;
      return `<a class="lb-school-link" href="/organizations/${encodeURIComponent(s.id)}" title="${escapeHtml(s.nameZh || s.name || s.id)}">${logo}<span>${escapeHtml(s.name || s.id)}</span></a>`;
    }

    function updateMyRankCard(entries) {
      const card = document.getElementById('lbMeCard');
      if (!card) return;
      const me = currentUsername ? (entries || []).find(e => e.username === currentUsername) : null;
      if (!me) { card.hidden = true; card.innerHTML = ''; return; }
      const rating = (typeof me.rating === 'number' && Number.isFinite(me.rating)) ? me.rating : null;
      const meta = [Number(me.solves || 0).toLocaleString() + ' solved'];
      if (rating != null) meta.push('Rating ' + rating);
      card.innerHTML = '<div class="lb-me-rank"><span class="lb-me-kicker">Your rank</span><span class="lb-me-pos">#' + escapeHtml(me.rank) + '</span></div>' +
        '<div class="lb-me-divider"></div>' +
        '<div class="lb-me-main">' + avatarHtml(me, 36) +
          '<div class="lb-me-text"><strong>' + escapeHtml(me.username) + ' · ' + escapeHtml(me.displayName || me.username) + '</strong><span>' + escapeHtml(meta.join(' · ')) + '</span></div>' +
        '</div>' +
        '<a class="lb-me-link" href="/users/' + encodeURIComponent(me.username) + '">View profile <i class="fas fa-arrow-right"></i></a>';
      card.hidden = false;
    }

    function renderLeaderboardBody(data) {
      const tbody = document.getElementById('leaderboardBody');
      if (!tbody) return;
      if (!data || !data.leaderboard || data.leaderboard.length === 0) {
        updateMyRankCard([]);
        const emptyMsg = sortMode === 'map'
          ? 'No map progress yet.'
          : sortMode === 'tokens'
          ? (periodMode === 'overall'
              ? 'No token data yet.'
              : 'No snapshot from the start of this period yet — the board fills in as daily snapshots accumulate.')
          : 'No solves yet.';
        tbody.innerHTML = '<tr><td colspan="4" class="text-center">' + emptyMsg + '</td></tr>';
        updateSortButtons();
        return;
      }

      leaderboardUserMap = {};
      // 排行榜 API 只回用户名＋动态名次/分数；显示名、真名、学校由每日用户目录补全。
      const entries = sortedEntries(data.leaderboard).map(e => catalog ? catalog.hydrateUser(e) : e);
      updateMyRankCard(entries);
      let html = '';
      let rendered = 0;

      entries.forEach(entry => {
        if (sortMode === 'map' && !(Number(entry.stars) > 0)) return;
        if (sortMode !== 'map' && sortMode !== 'tokens' && entry.solves === 0) return;   // 财富榜不按解题数过滤
        rendered++;
        leaderboardUserMap[entry.username] = entry;
        const isMe = (currentUsername && entry.username === currentUsername);
        const hasRating = typeof entry.rating === 'number' && Number.isFinite(entry.rating);

        // 右侧指标单元格
        let metricCell;
        if (sortMode === 'tokens') {
          const total = Number(entry.tokens) || 0;
          metricCell = '<span title="' + total.toLocaleString('en-US') + ' tokens">' +
            formatTokens(total) + '</span>';
        } else if (periodMode !== 'overall' && sortMode === 'rating') {
          // 周期 Rating 榜：显示涨幅，颜色用涨完之后那段位色
          const gain = Number(entry.gain) || 0;
          const color = entry.tierColor || 'var(--text-primary)';
          metricCell = '<span class="rating-gain" style="color:' + color + ';font-weight:700;">' +
            (gain > 0 ? '+' : '') + gain +
            '</span><span class="rating-gain-base" style="color:var(--text-secondary);font-size:.75em;"> (' +
            (Number(entry.rating) || 0) + ')</span>';
        } else if (periodMode === 'overall' && sortMode === 'rating' && hasRating) {
          metricCell = ratingBadge(entry.rating, entry.tierColor, entry.tierGlow);
        } else {
          metricCell = entry.solves;
        }

        // 正在 PK 的两个人：同一底色 + 名字后的眼睛
        const pk = pkPairs[entry.username];
        const pkStyle = pk ? ' style="background:' + pk.color + ';"' : '';
        // 注意：不能用 <a>，外层 user-link 已经是 <a>，嵌套会被浏览器拆开
        const pkEye = pk
          ? '<span class="pk-eye" role="button" tabindex="0" data-pk-url="' + escapeHtml(pk.url) +
            '" title="Watching this PK — open the room">' +
            '<i class="fas fa-eye"></i></span>'
          : '';

        html += `
          <tr${isMe ? ' class="mine"' : ''}${pkStyle}>
            <td class="text-center rank-cell"><span class="rank-pill${entry.rank >= 1 && entry.rank <= 3 ? ' rank-' + entry.rank : ''}">${entry.rank}</span></td>
            <td>
              <a href="/users/${encodeURIComponent(entry.username)}"
                 class="user-link"
                 data-username="${escapeHtml(entry.username)}"
                 style="display:flex;align-items:center;gap:6px;">
                ${avatarHtml(entry, 24)}
                <span>${escapeHtml(entry.username)} - ${escapeHtml(entry.displayName || entry.username)}</span>
                ${periodMode === 'overall' && hasRating ? ratingBadge(entry.rating, entry.tierColor, entry.tierGlow) : ''}
                ${pkEye}
              </a>
            </td>
            <td class="lb-school-cell">${schoolCell(entry)}</td>
            <td class="text-center">${metricCell}</td>
          </tr>`;
      });

      if (rendered === 0) {
        const msg = sortMode === 'map' ? 'No map progress yet.' : sortMode === 'tokens' ? 'No token history for this period yet.' : 'No solves in this period.';
        tbody.innerHTML = '<tr><td colspan="4" class="text-center">' + msg + '</td></tr>';
        updateSortButtons();
        return;
      }

      tbody.innerHTML = html;
      updateSortButtons();

      tbody.querySelectorAll('.user-link').forEach(link => {
        link.addEventListener('mouseenter', (e) => {
          const u = leaderboardUserMap[link.dataset.username];
          if (!u) return;
          tooltipTargetEl = link;
          showTooltip(u);
          moveTooltip(e);
        });
        link.addEventListener('mousemove', moveTooltip);
        link.addEventListener('mouseleave', hideTooltip);
      });
    }

    // ── 正在进行的 PK ──
    // 同一对用同一种底色；名字后面的眼睛图标点进去就是 PK 房间
    let pkPairs = {};
    const PK_COLORS = [
      'rgba(231, 76, 60, .13)',
      'rgba(52, 152, 219, .13)',
      'rgba(46, 204, 113, .13)',
      'rgba(155, 89, 182, .13)',
      'rgba(241, 196, 15, .16)',
      'rgba(26, 188, 156, .13)',
      'rgba(230, 126, 34, .13)',
      'rgba(149, 165, 166, .16)',
    ];

    async function loadActivePk() {
      try {
        const res = await apiCall('/api/pk?action=activeRooms');
        const next = {};
        const claimed = new Set();
        let i = 0;
        (res.rooms || []).forEach((r) => {
          if (!r.host || !r.guest) return;
          // 一个人只可能在一个房间里；历史脏数据可能让人同时出现在两间，
          // 这里按「先到先得」直接跳过冲突的房间，避免半桌人颜色对不上
          if (claimed.has(r.host) || claimed.has(r.guest)) return;
          claimed.add(r.host);
          claimed.add(r.guest);

          const color = PK_COLORS[i % PK_COLORS.length];
          const entry = {
            roomId: r.id,
            color,
            idx: i,
            url: (r.kind === 'bet' ? '/pk-bet-room.html?id=' : '/pk-room.html?id=') + encodeURIComponent(r.id),
          };
          next[r.host] = entry;
          next[r.guest] = entry;
          i++;
        });
        pkPairs = next;
      } catch (e) {
        pkPairs = {};
      }
    }

    // 点眼睛 → 进 PK 房间（委托，避免和外层 user-link 抢点击）
    document.addEventListener('click', (e) => {
      const eye = e.target.closest && e.target.closest('.pk-eye');
      if (!eye) return;
      const url = eye.dataset.pkUrl;
      if (!url) return;
      e.preventDefault();
      e.stopPropagation();
      location.href = url;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const eye = e.target.closest && e.target.closest('.pk-eye');
      if (!eye || !eye.dataset.pkUrl) return;
      e.preventDefault();
      location.href = eye.dataset.pkUrl;
    });

    async function loadLeaderboard() {
      if (isLoadingLeaderboard) return;
      isLoadingLeaderboard = true;

      const tbody = document.getElementById('leaderboardBody');
      const btn = document.getElementById('refreshBtn');
      if (!tbody) { isLoadingLeaderboard = false; return; }

      tbody.classList.add('refreshing');
      if (btn) { btn.disabled = true; btn.classList.add('spinning'); }

      try {
        //  根据 period 拼接 API
        let url = '/api/users?action=leaderboard';
        url += `&scope=${encodeURIComponent(scopeMode)}`;
        if (periodMode !== 'overall') {
          url += `&period=${encodeURIComponent(periodMode)}`;
        }
        if (sortMode === 'map') url += '&sort=map';
        if (sortMode === 'tokens') {
          url += '&sort=tokens';
        } else if (sortMode === 'rating' && periodMode !== 'overall') {
          url += '&sort=rating';
        }
        const [data] = await Promise.all([apiCall(url), loadActivePk()]);
        lastData = data;
        renderLeaderboardBody(data);

        const rt = document.getElementById('refreshTime');
        if (rt) rt.textContent = `(${formatTime(new Date())})`;
      } catch (err) {
        console.error(err);
        tbody.innerHTML = '<tr><td colspan="4" class="text-center text-danger">Failed to load leaderboard.</td></tr>';
      } finally {
        isLoadingLeaderboard = false;
        tbody.classList.remove('refreshing');
        if (btn) { btn.disabled = false; btn.classList.remove('spinning'); }
      }
    }

    // ═══════════════ 事件（手动刷新 + 排序切换 + period 切换） ═══════════════
    document.addEventListener('click', (e) => {
      // 范围切换：All Users ↔ 本校 School（学校由服务端按登录账号判定）
      const scopeBtn = e.target.closest('[data-scope]');
      if (scopeBtn) {
        const nextScope = scopeBtn.dataset.scope === 'school' ? 'school' : 'all';
        if (nextScope === scopeMode || isLoadingLeaderboard) return;
        scopeMode = nextScope;
        document.querySelectorAll('[data-scope]').forEach((b) => b.classList.toggle('active', b.dataset.scope === scopeMode));
        loadLeaderboard();
        return;
      }

      // period 切换
      const periodBtn = e.target.closest('[data-period]');
      if (periodBtn) {
        const p = periodBtn.dataset.period;
        if (p === periodMode || isLoadingLeaderboard) return;
        periodMode = p;
        // Map 只有总榜；rating / tokens / solves 均可按日、周、月查看。
        if (sortMode === 'map' && p !== 'overall') sortMode = 'solves';
        updatePeriodButtons();
        updateSortButtons();
        loadLeaderboard();
        return;
      }

      // 手动刷新
      const refreshBtn = e.target.closest('#refreshBtn');
      if (refreshBtn) {
        if (isLoadingLeaderboard) return;
        loadLeaderboard();
        return;
      }

      // 排序切换
      const sortBtn = e.target.closest('[data-sort]');
      if (sortBtn) {
        if (sortBtn.disabled) return;
        const mode = sortBtn.dataset.sort;
        if (mode === sortMode) return;
        const prev = sortMode;
        sortMode = mode;
        // 周期榜的指标（solves / tokens 增量 / rating 涨幅）是不同查询，
        // 在周期榜里换排序、或进出 tokens，都要重新拉数据
        if (mode === 'tokens' || prev === 'tokens' || mode === 'map' || prev === 'map' || periodMode !== 'overall') {
          loadLeaderboard();
        } else if (lastData) {
          renderLeaderboardBody(lastData);
        }
      }
    });

    function applyDirectory(dir) {
      schoolMap = (dir && dir.schools) || {};
      const me = catalog ? catalog.getUser(currentUsername) : null;
      mySchoolId = (me && me.schoolId) || '';
    }

    function refreshBoardAfterDirectory() {
      if (lastData && !isLoadingLeaderboard) renderLeaderboardBody(lastData);
    }

    renderSkeleton();
    updatePeriodButtons();
    updateSortButtons();

    // 排名/分数不依赖用户目录：排行榜请求立即发出，与目录缓存/网络并行；
    // 目录到达后再补全显示名与学校并重绘，避免辅助目录慢导致整张榜空白。
    loadLeaderboard();
    (async () => {
      let hadTodayCache = false;
      try {
        if (catalog) {
          const cached = catalog.getDirectory();
          if (cached) {
            applyDirectory(cached);
            hadTodayCache = cached.date === catalog.hkDate();
            refreshBoardAfterDirectory();
          }
          const dir = await catalog.ensureDirectory();
          if (dir) {
            applyDirectory(dir);
            refreshBoardAfterDirectory();
          }
          // 当天缓存先秒开；同时在后台向服务端校验内容指纹，资料/学校当天变更也会自动刷新。
          if (hadTodayCache) {
            catalog.revalidateDirectory().then(function (fresh) {
              if (!fresh) return;
              applyDirectory(fresh);
              refreshBoardAfterDirectory();
            }).catch(function (e) { console.warn('[ranklist] directory revalidate failed:', e && e.message); });
          }
        }
      } catch (e) { console.error('Failed to load schools', e); }

      // 保底：共享模块缺失或目录读取失败时，仍尽力显示学校名称。
      if (!Object.keys(schoolMap).length) {
        try {
          const opts = await apiCall('/api/organizations?action=options');
          if (opts && opts.success) {
            mySchoolId = opts.mySchoolId || '';
            schoolMap = Object.fromEntries((opts.schools || []).map((s) => [s.id, s]));
            refreshBoardAfterDirectory();
          }
        } catch (e) { console.error('Failed to load schools', e); }
      }
    })();
