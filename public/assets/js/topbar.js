// topbar.js
(function() {
  console.log('topbar.js executing...');

  function getCurrentUserName() {
    try {
      if (typeof getCurrentUser === 'function') {
        const user = getCurrentUser();
        return user?.displayName || user?.username || 'guest';
      }
    } catch(e) { console.error('getCurrentUser error:', e); }
    return 'guest';
  }

  const container = document.getElementById('topbarContainer');
  if (!container) {
    console.error('topbarContainer not found!');
    return;
  }

  const username = getCurrentUserName();
  const loggedIn = (typeof isLoggedIn === 'function') && isLoggedIn();

  let realUsername = 'guest';
  if (typeof getCurrentUser === 'function') {
    const user = getCurrentUser();
    realUsername = user?.username || 'guest';
  }

  // 判断移动端
  const isMobile = window.innerWidth <= 768;

  // 移动端截断用户名
  let displayUsername = username;
  if (isMobile && username.length > 7) {
    displayUsername = username.substring(0, 4) + '...';
  }

  // ---------- 头像缓存 ----------
  let avatarCache = null;
  function getCachedAvatar() {
    if (avatarCache !== null) return avatarCache;
    const cached = sessionStorage.getItem('userAvatar_' + realUsername);
    if (cached) {
      try {
        const data = JSON.parse(cached);
        if (Date.now() - data.timestamp < 3600 * 1000) {
          avatarCache = data.url;
          return avatarCache;
        }
      } catch(e) {}
    }
    return null;
  }
  function setCachedAvatar(url) {
    avatarCache = url;
    try {
      sessionStorage.setItem('userAvatar_' + realUsername, JSON.stringify({ url, timestamp: Date.now() }));
    } catch(e) {}
  }

  // ---------- 加载头像 ----------
  async function loadUserAvatar() {
    const avatarImg = document.getElementById('userAvatar');
    if (!avatarImg) return;

    const cached = getCachedAvatar();
    if (cached) {
      avatarImg.src = cached;
      avatarImg.style.display = 'inline-block';
      return;
    }

    if (!loggedIn || !realUsername) return;

    try {
      const data = await apiCall(`/api/users?action=pfp&username=${encodeURIComponent(realUsername)}`);
      if (data.success && data.pfp) {
        avatarImg.src = data.pfp;
        avatarImg.style.display = 'inline-block';
        setCachedAvatar(data.pfp);
      } else {
        avatarImg.style.display = 'none';
      }
    } catch (err) {
      console.warn('Failed to load avatar:', err);
      avatarImg.style.display = 'none';
    }
  }

  //  格式化数字（100K, 23M）
  function formatTokens(n) {
    if (n === undefined || n === null) return '0';
    const num = Number(n);
    if (isNaN(num)) return '0';
    const absNum = Math.abs(num);
    const sign = num < 0 ? '-' : '';
    if (absNum >= 1_000_000_000_000){
      return sign + (absNum / 1_000_000_000_000).toFixed(2).replace(/\.0$/, '') + 'T';
    }
    if (absNum >= 1_000_000_000){
      return sign + (absNum / 1_000_000_000).toFixed(2).replace(/\.0$/, '') + 'B';
    }
    if (absNum >= 1_000_000) {
      return sign + (absNum / 1_000_000).toFixed(2).replace(/\.0$/, '') + 'M';
    }
    if (absNum >= 10_000) {
      return sign + (absNum / 1_000).toFixed(0) + 'K';
    }
    if (absNum >= 1_000) {
      return sign + (absNum / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
    }
    return sign + absNum;
  }

  // Token 图标。
  function tokenIcon(which, size) {
    let genshin = false;
    try { genshin = localStorage.getItem('genshinIcons') === 'true'; } catch (e) { genshin = false; }

    if (genshin) {
      const src = which === 'daily' ? '/assets/img/ml.png' : '/assets/img/ys.png';
      return `<img src="${src}" alt="" style="width:${size}px;height:${size}px;object-fit:contain;">`;
    }

    const cls = which === 'daily' ? 'fa-bolt' : 'fa-coins';
    return `<i class="fas ${cls}" style="color:#f1c40f;"></i>`;
  }

  // ---------- 顶栏 Token 数量本地缓存（按用户名隔离） ----------
  const TOPBAR_TOKEN_CACHE_PREFIX = 'topbarTokens_v1:';
  function tokenCacheKey() {
    return TOPBAR_TOKEN_CACHE_PREFIX + realUsername;
  }
  function readCachedTokens() {
    if (!loggedIn || !realUsername || realUsername === 'guest') return null;
    try {
      const raw = localStorage.getItem(tokenCacheKey());
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || typeof data.daily !== 'number' || typeof data.global !== 'number') return null;
      if (!Number.isFinite(data.daily) || !Number.isFinite(data.global)) return null;
      return { daily: data.daily, global: data.global };
    } catch (e) { return null; }
  }
  function writeCachedTokens(daily, global) {
    if (!loggedIn || !realUsername || realUsername === 'guest') return;
    const d = Number(daily), g = Number(global);
    if (!Number.isFinite(d) || !Number.isFinite(g)) return;
    try {
      localStorage.setItem(tokenCacheKey(), JSON.stringify({ daily: d, global: g }));
    } catch (e) { /* 隐私模式 / 配额不足时忽略，页面照常使用 API 值 */ }
  }

  //  暴露全局更新方法，供其他地方直接调用
  window.updateTopbarTokens = function(daily, global) {
    if (!loggedIn) return;
    writeCachedTokens(daily, global);
    const displayEl = document.getElementById('tokenDisplay');
    const dailyExactEl = document.getElementById('tokenDailyExact');
    const globalExactEl = document.getElementById('tokenGlobalExact');

    if (displayEl) {
      const dailyLow = Number(daily) < 3000 ? ' is-low' : '';
      const globalLow = Number(global) < 0 ? ' is-low' : '';
      const oldHtml = displayEl.innerHTML;
      displayEl.innerHTML =
        '<span class="token-chip token-chip--daily' + dailyLow + '" title="Daily tokens: ' + Number(daily).toLocaleString() + '">' +
          tokenIcon('daily', 16) + '<span class="token-value">' + formatTokens(daily) + '</span>' +
        '</span>' +
        '<span class="token-sep" aria-hidden="true"></span>' +
        '<span class="token-chip token-chip--global' + globalLow + '" title="Global tokens: ' + Number(global).toLocaleString() + '">' +
          tokenIcon('global', 16) + '<span class="token-value">' + formatTokens(global) + '</span>' +
        '</span>';

      if (dailyExactEl) {
        dailyExactEl.textContent = Number(daily).toLocaleString();
        dailyExactEl.style.color = Number(daily) < 3000 ? '#ff9b95' : '#f8fafc';
      }
      if (globalExactEl) {
        globalExactEl.textContent = Number(global).toLocaleString();
        globalExactEl.style.color = Number(global) < 0 ? '#ff9b95' : '#ffe08a';
      }
      if (oldHtml !== '' && oldHtml !== displayEl.innerHTML) {
        displayEl.classList.remove('topbar-token-pop');
        void displayEl.offsetWidth;
        displayEl.classList.add('topbar-token-pop');
      }
    }
  };

  async function loadTokens() {
    if (!loggedIn) return;
    try {
      const res = await apiCall('/api/token');
      if (res.success) {
        window.updateTopbarTokens(res.daily, res.global);
      }
    } catch(e) {}
  }

  // ---------- 下拉切换（User） ----------
  function toggleDropdown(e) {
    if (e) e.stopPropagation();
    if (!loggedIn) {
      const currentPath = window.location.pathname + window.location.search;
      window.location.href = `/login?redirect=${encodeURIComponent(currentPath)}`;
      return;
    }
    const dropdown = document.getElementById('userDropdown');
    if (!dropdown) return;
    const isVisible = dropdown.style.display === 'block';
    dropdown.style.display = isVisible ? 'none' : 'block';
  }

  function closeDropdown(e) {
    const dropdown = document.getElementById('userDropdown');
    const menu = document.getElementById('userMenu');
    if (!dropdown || !menu) return;
    if (menu.contains(e.target)) return;
    dropdown.style.display = 'none';
  }

  function performLogout() {
    if (typeof logout === 'function') logout();
    localStorage.removeItem('sidebarOpen');
    window.location.href = '/index.html';
  }

  // ---------- 移动端侧边栏切换 ----------
  function toggleSidebarMobile(e) {
    e.stopPropagation();
    if (typeof window.toggleSidebar === 'function') {
      window.toggleSidebar();
    } else {
      const sidebar = document.getElementById('sidebarContainer');
      if (!sidebar) return;
      sidebar.classList.toggle('open');
      const isOpen = sidebar.classList.contains('open');
      if (isOpen) {
        sidebar.style.transform = 'translateX(0)';
        document.body.classList.remove('sidebar-closed');
        document.body.classList.add('sidebar-drawer-open');
        if (window.innerWidth <= 768) localStorage.setItem('sidebarOpen', 'true');
      } else {
        sidebar.style.transform = 'translateX(-105%)';
        document.body.classList.add('sidebar-closed');
        document.body.classList.remove('sidebar-drawer-open');
        if (window.innerWidth <= 768) localStorage.setItem('sidebarOpen', 'false');
      }
    }
  }

  // ---------- 桌面端侧边栏隐藏/显示 ----------
  const SIDEBAR_HIDDEN_KEY = 'sidebarHiddenDesktop';

  function applyDesktopSidebarState(hidden) {
    if (hidden) {
      document.body.classList.add('sidebar-hidden-desktop');
    } else {
      document.body.classList.remove('sidebar-hidden-desktop');
    }
    const iconEl = document.querySelector('#fullscreenToggleBtn i');
    if (iconEl) {
      iconEl.className = hidden ? 'fa-solid fa-angles-right' : 'fa-solid fa-angles-left';
    }
  }

  function toggleDesktopSidebar(e) {
    if (e) e.stopPropagation();
    if (window.innerWidth <= 768) return;
    const isHidden = document.body.classList.contains('sidebar-hidden-desktop');
    const newHidden = !isHidden;
    applyDesktopSidebarState(newHidden);
    try { localStorage.setItem(SIDEBAR_HIDDEN_KEY, newHidden ? '1' : '0'); } catch (e) {}
  }

  // ---------- 构建 Topbar HTML ----------
  let topbarHTML = `
    <div class="topbar-left">
      <span class="brand-name">
        <a href="/" class="brand-link">
          <img src="/favicon.svg" alt="Home" class="brand-logo" id="brandIcon">
          ${isMobile?'':`<span class="brand-text">WYK Maths Team</span>`}
        </a>
      </span>
    </div>
    <div class="topbar-right">
  `;
  
  if (loggedIn) {
    topbarHTML += `
      <div class="token-menu" id="tokenMenu">
        <div id="tokenDisplay" class="token-display-box" title="Click for details"></div>
        <div id="tokenDropdown" class="token-dropdown">
          <div class="token-detail-row">
            <span>${tokenIcon('daily', 20)} Daily free:</span>
            <strong id="tokenDailyExact">0</strong>
          </div>
          <div class="token-detail-row">
            <span style="display: flex; align-items: center; gap: 6px;">
              ${tokenIcon('global', 20)}
              Global:
            </span>
            <strong id="tokenGlobalExact">0</strong>
          </div>
        </div>
      </div>
    `;
  }

  if (loggedIn) {
    topbarHTML += `
      <div class="user-menu" id="userMenu">
        <div class="user-box" id="userBox">
          <!-- 点击左边去 Profile -->
          <div class="user-box-left" id="userBoxLeft">
            <span class="user-avatar-wrap">
              <img id="userAvatar" src="" alt="" class="user-box-avatar">
              <span class="user-avatar-fallback" aria-hidden="true">${escapeHtml(String(displayUsername || '?').trim().charAt(0).toUpperCase() || '?')}</span>
            </span>
            <span id="currentUsername" class="user-box-name">${escapeHtml(displayUsername)}</span>
          </div>
          <!-- 点击右边开下拉 -->
          <div class="user-box-right" id="userBoxArrow">
            <i class="fa fa-caret-down"></i>
          </div>
        </div>
        <div id="userDropdown" class="user-dropdown">
          <a href="/users/${encodeURIComponent(realUsername)}" class="dropdown-item">
            <i class="fa fa-user fa-fw"></i> Profile
          </a>
          <a href="/settings" class="dropdown-item">
            <i class="fa fa-pencil fa-fw"></i> Settings
          </a>
          <button class="logout-btn" id="logoutBtnHeader">
            <i class="fa fa-sign-out fa-fw"></i> Logout
          </button>
        </div>
      </div>
    `;
  } else {
    //  添加了 align-items: center 强行垂直居中
    topbarHTML += `
      <div class="user-menu" id="userMenu" style="align-items: center;">
        <a href="/login?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}" class="login-btn-header">
          <i class="fa fa-sign-in-alt fa-fw"></i> Login
        </a>
      </div>
    `;
  }
  
  if (isMobile) {
    topbarHTML += `
      <button class="topbar-sidebar-toggle" id="mobileSidebarToggle" title="Menu">
        ☰
      </button>
    `;
  }

  topbarHTML += `
      <button class="topbar-fullscreen-toggle" id="fullscreenToggleBtn" title="Toggle sidebar">
        <i class="fa-solid fa-angles-left"></i>
      </button>
      <div class="clock">
        <span class="clock-time" id="clockTime">00:00:00</span>
      </div>
    </div>
  `;

  //  渲染 HTML
  container.innerHTML = topbarHTML;

  // 先用 localStorage 缓存立刻显示 token 数量，随后由 loadTokens() 的 API 结果覆盖。
  if (loggedIn) {
    const cachedTokens = readCachedTokens();
    if (cachedTokens) window.updateTopbarTokens(cachedTokens.daily, cachedTokens.global);
  }

  // ==========================================
  //  渲染完之后再绑定事件
  // ==========================================

  // 1. 绑定 Token 下拉事件
  const tokenDisplayBtn = document.getElementById('tokenDisplay');
  const tokenDropdownMenu = document.getElementById('tokenDropdown');
  const tokenMenuContainer = document.getElementById('tokenMenu');

  if (tokenDisplayBtn && tokenDropdownMenu) {
    tokenDisplayBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isVisible = tokenDropdownMenu.style.display === 'block';
      tokenDropdownMenu.style.display = isVisible ? 'none' : 'block';
    });

    document.addEventListener('click', (e) => {
      if (tokenMenuContainer && !tokenMenuContainer.contains(e.target)) {
        tokenDropdownMenu.style.display = 'none';
      }
    });
  }

  // 2. 绑定其他事件
  const mobileToggle = document.getElementById('mobileSidebarToggle');
  if (mobileToggle) {
    mobileToggle.addEventListener('click', toggleSidebarMobile);
  }

  const fullscreenBtn = document.getElementById('fullscreenToggleBtn');
  if (fullscreenBtn) {
    fullscreenBtn.addEventListener('click', toggleDesktopSidebar);
  }

  //  拆分 User 的点击事件
  const userBoxLeft = document.getElementById('userBoxLeft');
  if (userBoxLeft) {
    userBoxLeft.addEventListener('click', (e) => {
      e.stopPropagation();
      if (realUsername !== 'guest') {
        window.location.href = `/users/${encodeURIComponent(realUsername)}`;
      }
    });
  }

  const userBoxArrow = document.getElementById('userBoxArrow');
  if (userBoxArrow) {
    userBoxArrow.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleDropdown(e);
    });
  }

  const logoutBtn = document.getElementById('logoutBtnHeader');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      performLogout();
    });
  }

  window.toggleDropdown = toggleDropdown;
  window.performLogout = performLogout;
  document.addEventListener('click', closeDropdown);

  if (loggedIn && realUsername) {
    setTimeout(loadUserAvatar, 100);
  }
  if(loggedIn){
    setTimeout(loadTokens, 200);
  }

  try {
    if (window.innerWidth > 768 && localStorage.getItem(SIDEBAR_HIDDEN_KEY) === '1') {
      applyDesktopSidebarState(true);
    }
  } catch (e) { /* ignore */ }

  function updateClock() {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    const el = document.getElementById('clockTime');
    if (el) el.textContent = timeStr;
  }
  setInterval(updateClock, 1000);
  updateClock();

  function escapeHtml(str) {
    return String(str).replace(/[&<>]/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[m]));
  }

  // ---------- 样式 ----------
  const style = document.createElement('style');
  style.textContent = `
    /* ===== 基础布局 ===== */
    .topbar { overflow-y: visible !important; z-index: 9998 !important; padding: 0 0 0 24px !important; }
    .topbar-right {
      display: flex;
      align-items: stretch;
      gap: 12px;
      height: 100%;
      padding-right: 24px;
    }
    .topbar-right > .clock,
    .topbar-right > .topbar-fullscreen-toggle {
      align-self: center;
    }

    /* ===== 用户框 ===== */
    .user-menu {
      position: relative;
      z-index: 9999 !important;
      /* 这里不设置 align-self: stretch，避免影响到内部按钮 */
      display: flex;
      height: 100%;
    }
    /* 针对已登录状态的 user-menu，继续保持拉伸 */
    #userMenu:has(.user-box) {
      align-self: stretch;
      align-items: stretch;
    }

    .user-box {
      display: flex;
      align-items: stretch;
      height: 100%;
      background: rgba(255,255,255,0.06);
      overflow: hidden;
      user-select: none;
      transition: background 0.15s ease;
    }
    .user-box:hover { background: rgba(255,255,255,0.1); }
    .user-box-left {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 0 14px;
      transition: background 0.15s ease;
      min-width: 0;
      cursor: pointer;
    }
    .user-box-left:hover { background: rgba(255,255,255,0.08); }
    .user-box-avatar {
      width: 28px; height: 28px; border-radius: 50%;
      object-fit: cover; display: none; flex-shrink: 0;
    }
    .user-box-name {
      font-weight: 500; font-size: 0.9rem; color: #ffffff;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 180px;
    }
    
    .user-box-right {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      background: rgba(255,255,255,0.08);
      border-left: 1px solid rgba(255,255,255,0.12);
      transition: background 0.15s ease;
      color: #ffffff;
      font-size: 0.8rem;
      cursor: pointer;
    }
    .user-box-right:hover { background: rgba(255,255,255,0.18); }
    .user-box.open .user-box-right i,
    .user-menu.open .user-box-right i { transform: rotate(180deg); }
    .user-box-right i { transition: transform 0.2s ease; }

    /* ===== 下拉菜单 ===== */
    .user-dropdown {
      display: none;
      position: absolute;
      top: calc(100% + 6px);
      right: 0;
      background: var(--card-bg, #fff);
      border-radius: var(--radius-sm, 6px);
      box-shadow: var(--shadow-md, 0 4px 12px rgba(0,0,0,0.15));
      min-width: 160px;
      overflow: hidden;
      z-index: 99999;
    }
    .user-dropdown .dropdown-item,
    .user-dropdown .logout-btn {
      display: flex; align-items: center; gap: 8px; width: 100%;
      padding: 11px 18px; background: var(--card-bg, #fff);
      color: var(--text-primary, #212529); text-decoration: none;
      font-size: 0.9rem; font-weight: 500; border: none; cursor: pointer;
      text-align: left; transition: background 0.15s;
    }
    .user-dropdown .dropdown-item:hover { background: #f0f2f5; }
    .user-dropdown .logout-btn { color: var(--danger, #dc3545); }
    .user-dropdown .logout-btn:hover { background: #fef2f2; }

    /* ===== 全屏按钮 ===== */
    .topbar-fullscreen-toggle {
      background: rgba(255,255,255,0.08); border: none; color: var(--topbar-text, #e0e0e0);
      width: 36px; height: 36px; border-radius: 50%; cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      font-size: 0.95rem; transition: background 0.2s;
    }
    .topbar-fullscreen-toggle:hover { background: rgba(255,255,255,0.18); color: #fff; }

    /*  恢复蓝色，并在内部强制垂直居中 */
    .login-btn-header {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 34px; /* 定死高度 */
      padding: 0 16px;
      margin: 0;
      background: var(--accent, #4a90d9) !important; /* 恢复蓝色 */
      color: #fff !important;
      border: none; /* 蓝色按钮不要边框更干净 */
      border-radius: 20px;
      text-decoration: none;
      font-size: 0.9rem;
      font-weight: 600;
      transition: background 0.2s ease;
      cursor: pointer;
    }
    .login-btn-header:hover {
      background: var(--accent-hover, #3a7bc8) !important; /* 恢复 hover 颜色 */
    }

    /* ===== 深色模式 ===== */
    [data-theme="dark"] .user-dropdown { background: #1e1e1e; border: 1px solid #444; }
    [data-theme="dark"] .user-dropdown .dropdown-item,
    [data-theme="dark"] .user-dropdown .logout-btn { background: #1e1e1e; color: #e0e0e0; }
    [data-theme="dark"] .user-dropdown .dropdown-item:hover,
    [data-theme="dark"] .user-dropdown .logout-btn:hover { background: #2a2a2a; }
    [data-theme="scifi"] .user-dropdown .dropdown-item:hover,
    [data-theme="scifi"] .user-dropdown .logout-btn:hover { background: #0f2231; }
    [data-theme="scifi"] .user-dropdown .logout-btn:hover { background: #2a1118; }
    [data-theme="dark"] .user-dropdown .logout-btn { color: #f85149; }
    [data-theme="dark"] .user-dropdown .logout-btn:hover { background: #3a1a1a; }

    /* ===== 桌面端侧边栏隐藏状态 ===== */
    @media (min-width: 769px) {
      .sidebar { transition: transform 0.3s ease !important; }
      body.sidebar-hidden-desktop .sidebar { transform: translateX(-100%) !important; }
      body.sidebar-hidden-desktop { padding-left: 0 !important; }
    }

    /* ===== Token 跳动特效 ===== */
    @keyframes tokenPop {
      0% { transform: scale(1); opacity: 0.8; }
      50% { transform: scale(1.15); opacity: 1; text-shadow: 0 0 10px rgba(255,255,255,0.6); }
      100% { transform: scale(1); opacity: 1; }
    }
    .topbar-token-pop { animation: tokenPop 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275); }

    /* ===== Token 下拉菜单 ===== */
    .token-menu { position: relative; display: flex; align-items: center; margin-right: 15px; }
    .token-display-box {
      display: flex; align-items: center; font-family: monospace; font-size: 14px;
      background: rgba(255,255,255,0.08); padding: 4px 12px; border-radius: 12px;
      cursor: pointer; transition: background 0.15s; user-select: none;
    }
    .token-display-box:hover { background: rgba(255,255,255,0.15); }
    .token-dropdown {
      display: none; position: absolute; top: calc(100% + 8px); right: 0;
      background: #1e1e1e; border: 1px solid #444; border-radius: 6px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.5); min-width: 180px;
      z-index: 99999; padding: 6px 0;
    }
    .token-detail-row {
      display: flex; justify-content: space-between; align-items: center;
      padding: 8px 16px; font-size: 13px; color: #ccc;
    }
    .token-detail-row strong { font-family: monospace; font-size: 14px; color: #fff; }

    /* ===== 移动端 ===== */
    @media (max-width: 768px) {
      .topbar { padding: 0 12px !important; }
      .topbar-right { padding-right: 0; gap: 8px; align-items: center; }
      .clock { display: none !important; }
      .topbar-fullscreen-toggle { display: none !important; }
      .brand-name a { font-size: 14px !important; }
      .brand-text { font-size: 14px !important; }
      .user-box-avatar { width: 22px !important; height: 22px !important; }
      .user-box-name { font-size: 0.8rem; max-width: 90px; }
      .user-box-left { padding: 0 10px; }
      .user-box-right { width: 32px; font-size: 0.7rem; }
      .login-btn-header { font-size: 0.8rem; padding: 0 12px; height: 32px; }
      .user-dropdown { right: 0; left: auto; min-width: 130px; }
    }

    /* ═══════════════════════════════════════════════════════════
       UI refresh: topbar — glass pills, avatar fallback, calmer tokens,
       rounded menus and a softer live clock
       ═══════════════════════════════════════════════════════════ */
    #topbarContainer.topbar {
      padding: 0 20px 0 24px !important;
      background:
        radial-gradient(640px 120px at 6% -40%, rgba(255,255,255,.075), transparent 72%),
        linear-gradient(180deg, color-mix(in srgb, var(--topbar-bg) 90%, #ffffff 10%) 0%, var(--topbar-bg) 100%);
      border-bottom: 1px solid rgba(255,255,255,.075);
      box-shadow: 0 10px 28px -18px rgba(0,0,0,.55);
      color: #f1f5f9;
    }
    #topbarContainer .brand-link {
      display: flex; align-items: center; gap: 11px;
      color: #f8fafc; text-decoration: none;
      font-size: 1.28rem; font-weight: 800; letter-spacing: -.02em; line-height: 1;
    }
    #topbarContainer .brand-logo {
      display: block; width: 32px; height: 32px; border-radius: 50%; flex-shrink: 0;
      box-shadow: 0 0 0 1px rgba(255,255,255,.14), 0 4px 12px rgba(0,0,0,.22);
      transition: transform .18s ease, box-shadow .18s ease;
    }
    #topbarContainer .brand-link:hover .brand-logo { transform: scale(1.06) rotate(-2deg); box-shadow: 0 0 0 1px rgba(255,255,255,.22), 0 6px 16px rgba(0,0,0,.28); }
    #topbarContainer .brand-text { color: #f8fafc; }

    #topbarContainer .topbar-right { align-items: center; gap: 10px; padding-right: 0; height: 100%; }
    #topbarContainer .topbar-right > .clock,
    #topbarContainer .topbar-right > .topbar-fullscreen-toggle { align-self: center; }
    #topbarContainer .topbar-right .user-menu,
    #topbarContainer .topbar-right #userMenu,
    #topbarContainer #userMenu:has(.user-box) { height: auto; align-self: center; align-items: center; }

    /* ── Token pill ── */
    #topbarContainer .token-menu { margin-right: 2px; position: relative; display: flex; align-items: center; }
    #topbarContainer .token-display-box {
      display: flex; align-items: center; gap: 9px;
      height: 36px; padding: 0 13px;
      border-radius: 999px;
      background: rgba(255,255,255,.075);
      border: 1px solid rgba(255,255,255,.10);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.06);
      font-family: inherit; font-size: .82rem; font-weight: 600; color: #f8fafc;
      cursor: pointer; user-select: none;
      transition: background .18s ease, border-color .18s ease, box-shadow .18s ease;
    }
    #topbarContainer .token-display-box:hover {
      background: rgba(255,255,255,.12);
      border-color: rgba(255,255,255,.18);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.08), 0 4px 12px -6px rgba(0,0,0,.35);
    }
    #topbarContainer .token-chip { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    #topbarContainer .token-chip .token-value { font-weight: 700; letter-spacing: .01em; }
    #topbarContainer .token-chip--daily .token-value { color: #f8fafc; }
    #topbarContainer .token-chip--global .token-value { color: #ffe08a; }
    #topbarContainer .token-chip.is-low .token-value { color: #ff9b95 !important; }
    #topbarContainer .token-chip i, #topbarContainer .token-chip img { width: 16px; height: 16px; flex: none; font-size: 13px; line-height: 1; display: inline-flex; align-items: center; justify-content: center; }
    #topbarContainer .token-sep { width: 1px; height: 14px; flex: none; background: rgba(255,255,255,.18); }

    #topbarContainer .token-dropdown {
      top: calc(100% + 10px); right: 0; min-width: 206px; padding: 8px;
      background: rgba(15, 23, 42, .96);
      border: 1px solid rgba(255,255,255,.11);
      border-radius: 13px;
      box-shadow: 0 18px 40px -14px rgba(0,0,0,.6), 0 2px 6px rgba(0,0,0,.22);
      backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
      animation: topbarMenuIn .16s ease-out;
    }
    #topbarContainer .token-detail-row { padding: 9px 10px; border-radius: 8px; font-size: .79rem; color: rgba(226,232,240,.72); gap: 14px; }
    #topbarContainer .token-detail-row strong { font-family: inherit; font-variant-numeric: tabular-nums; font-size: .84rem; font-weight: 700; }

    /* ── User pill ── */
    #topbarContainer .user-box {
      display: flex; align-items: center; gap: 0;
      height: 36px; border-radius: 999px;
      background: rgba(255,255,255,.075);
      border: 1px solid rgba(255,255,255,.10);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.06);
      overflow: hidden; user-select: none;
      transition: background .18s ease, border-color .18s ease, box-shadow .18s ease;
    }
    #topbarContainer .user-box:hover { background: rgba(255,255,255,.12); border-color: rgba(255,255,255,.18); }
    #topbarContainer .user-box-left { display: flex; align-items: center; gap: 8px; padding: 0 4px 0 5px; min-width: 0; cursor: pointer; background: transparent; }
    #topbarContainer .user-box-left:hover { background: transparent; }
    #topbarContainer .user-avatar-wrap { position: relative; width: 26px; height: 26px; flex: none; display: inline-flex; }
    #topbarContainer .user-box-avatar { position: absolute; inset: 0; width: 26px; height: 26px; border-radius: 50%; object-fit: cover; display: none; z-index: 1; border: 1px solid rgba(255,255,255,.20); background: #0f172a; }
    #topbarContainer .user-avatar-fallback {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      border-radius: 50%;
      background: linear-gradient(135deg, color-mix(in srgb, var(--accent, #4a90d9) 68%, #ffffff 32%), color-mix(in srgb, var(--accent, #4a90d9) 82%, #000000 18%));
      color: #fff; font-size: .69rem; font-weight: 800; line-height: 1; letter-spacing: 0;
      box-shadow: inset 0 0 0 1px rgba(255,255,255,.16);
    }
    #topbarContainer .user-box-name { font-weight: 600; font-size: .84rem; color: #f1f5f9; letter-spacing: -.005em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 160px; }
    #topbarContainer .user-box-right { display: flex; align-items: center; justify-content: center; width: 28px; height: 100%; background: transparent; border-left: none; color: rgba(255,255,255,.58); font-size: .72rem; cursor: pointer; transition: background .15s, color .15s; }
    #topbarContainer .user-box-right:hover { background: rgba(255,255,255,.10); color: #fff; }

    #topbarContainer .user-dropdown {
      display: none; position: absolute; top: calc(100% + 10px); right: 0;
      min-width: 186px; padding: 6px;
      background: var(--card-bg, #fff);
      border: 1px solid var(--border-color, #e2e8f0);
      border-radius: 13px;
      box-shadow: 0 18px 40px -14px rgba(0,0,0,.38), 0 2px 6px rgba(0,0,0,.08);
      overflow: hidden; z-index: 99999;
    }
    #topbarContainer .user-dropdown .dropdown-item,
    #topbarContainer .user-dropdown .logout-btn {
      display: flex; align-items: center; gap: 9px; width: 100%;
      padding: 9px 11px; margin: 0; border-radius: 8px; border: none;
      background: transparent !important;
      color: var(--text-primary, #334155) !important;
      font-family: inherit; font-size: .82rem; font-weight: 600;
      text-align: left; text-decoration: none; cursor: pointer;
      transition: background .13s, color .13s;
    }
    #topbarContainer .user-dropdown .dropdown-item i,
    #topbarContainer .user-dropdown .logout-btn i { width: 16px; text-align: center; font-size: .8rem; opacity: .72; }
    #topbarContainer .user-dropdown .dropdown-item:hover { background: color-mix(in srgb, var(--accent, #4a90d9) 10%, var(--card-bg, #fff)) !important; color: var(--accent, #4a90d9) !important; }
    #topbarContainer .user-dropdown .dropdown-item:hover i { opacity: 1; }
    #topbarContainer .user-dropdown .logout-btn { margin-top: 4px; color: var(--danger, #dc2626) !important; position: relative; }
    #topbarContainer .user-dropdown .logout-btn::before { content: ""; position: absolute; left: 8px; right: 8px; top: -2px; height: 1px; background: var(--border-color, #e2e8f0); opacity: .85; }
    #topbarContainer .user-dropdown .logout-btn:hover { background: color-mix(in srgb, var(--danger, #dc2626) 10%, var(--card-bg, #fff)) !important; color: var(--danger, #dc2626) !important; }

    /* ── Round controls + live clock ── */
    #topbarContainer .topbar-fullscreen-toggle,
    #topbarContainer .topbar-sidebar-toggle {
      width: 36px; height: 36px; padding: 0; margin: 0;
      border-radius: 11px;
      background: rgba(255,255,255,.06);
      border: 1px solid rgba(255,255,255,.09);
      color: rgba(255,255,255,.76);
      font-size: .88rem; line-height: 1;
      display: inline-flex; align-items: center; justify-content: center;
      transition: background .15s, color .15s, border-color .15s, transform .15s;
    }
    #topbarContainer .topbar-fullscreen-toggle:hover,
    #topbarContainer .topbar-sidebar-toggle:hover { background: rgba(255,255,255,.13); border-color: rgba(255,255,255,.17); color: #fff; transform: translateY(-1px); }
    #topbarContainer .topbar-sidebar-toggle { font-size: 1rem; }
    #topbarContainer .clock {
      display: flex; align-items: center; gap: 7px;
      padding: 0 4px 0 6px; border-radius: 0; background: transparent;
      font-family: inherit; font-variant-numeric: tabular-nums;
      font-size: .78rem; font-weight: 600; letter-spacing: .03em;
      color: rgba(255,255,255,.68);
    }
    #topbarContainer .clock::before { content: ""; width: 6px; height: 6px; border-radius: 50%; flex: none; background: #34d399; box-shadow: 0 0 0 3px rgba(52,211,153,.14); }
    #topbarContainer .clock-time { font-weight: 600; letter-spacing: .04em; font-variant-numeric: tabular-nums; }
    #topbarContainer .login-btn-header {
      height: 36px; padding: 0 16px; border-radius: 999px;
      background: linear-gradient(135deg, var(--accent, #4a90d9), var(--accent-hover, #3a7bc8)) !important;
      border: 1px solid rgba(255,255,255,.16);
      box-shadow: 0 5px 14px -6px rgba(0,0,0,.4);
      font-family: inherit; font-size: .82rem; font-weight: 700;
      transition: transform .15s, filter .15s;
    }
    #topbarContainer .login-btn-header:hover { transform: translateY(-1px); filter: brightness(1.06); background: linear-gradient(135deg, var(--accent, #4a90d9), var(--accent-hover, #3a7bc8)) !important; }

    @keyframes topbarMenuIn { from { opacity: 0; transform: translateY(-4px) scale(.98); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) {
      #topbarContainer .brand-logo, #topbarContainer .topbar-fullscreen-toggle, #topbarContainer .topbar-sidebar-toggle, #topbarContainer .login-btn-header { transition: none !important; }
      #topbarContainer .token-dropdown, #topbarContainer .user-dropdown { animation: none !important; }
    }

    @media (max-width: 768px) {
      #topbarContainer.topbar { padding: 0 12px !important; }
      #topbarContainer .topbar-right { gap: 7px; padding-right: 0; }
      #topbarContainer .brand-link { gap: 8px; font-size: .9rem; }
      #topbarContainer .brand-logo { width: 28px; height: 28px; }
      #topbarContainer .brand-text { font-size: .9rem !important; }
      #topbarContainer .token-display-box { height: 32px; padding: 0 9px; gap: 6px; font-size: .76rem; }
      #topbarContainer .token-menu { margin-right: 0; }
      #topbarContainer .token-chip { gap: 4px; }
      #topbarContainer .token-chip i, #topbarContainer .token-chip img { width: 14px; height: 14px; font-size: 12px; }
      #topbarContainer .token-sep { height: 12px; }
      #topbarContainer .user-box { height: 32px; }
      #topbarContainer .user-box-left { padding: 0 3px 0 4px; gap: 6px; }
      #topbarContainer .user-avatar-wrap, #topbarContainer .user-box-avatar { width: 22px; height: 22px; }
      #topbarContainer .user-avatar-fallback { font-size: .62rem; }
      #topbarContainer .user-box-name { font-size: .76rem; max-width: 86px; }
      #topbarContainer .user-box-right { width: 24px; font-size: .66rem; }
      #topbarContainer .topbar-fullscreen-toggle, #topbarContainer .topbar-sidebar-toggle { width: 32px; height: 32px; }
      #topbarContainer .clock { display: none !important; }
      #topbarContainer .login-btn-header { height: 32px; padding: 0 12px; font-size: .78rem; }
    }

  `;
  document.head.appendChild(style);

  if (!document.querySelector('link[href*="font-awesome"]')) {
    const faLink = document.createElement('link');
    faLink.rel = 'stylesheet';
    faLink.href = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.7.2/css/all.min.css';
    document.head.appendChild(faLink);
  }
})();

// ============ 顶部进度条 ============
(function () {
  const bar = document.createElement('div');
  bar.id = 'top-progress';
  bar.style.cssText = `
    position: fixed; top: 0; left: 0; height: 3px; width: 0;
    background: linear-gradient(90deg, #4a90d9, #58a6ff);
    z-index: 99999; transition: width 0.2s ease, opacity 0.3s ease;
    box-shadow: 0 0 8px rgba(88,166,255,0.8); opacity: 0;
    pointer-events: none;
  `;
  document.documentElement.appendChild(bar);

  let timer = null;
  let width = 0;

  window.__startProgress = () => {
    clearInterval(timer);
    width = 0;
    bar.style.opacity = '1';
    bar.style.width = '0%';
    timer = setInterval(() => {
      const inc = (90 - width) * 0.1;
      width = Math.min(90, width + inc);
      bar.style.width = width + '%';
    }, 200);
  };

  window.__doneProgress = () => {
    clearInterval(timer);
    bar.style.width = '100%';
    setTimeout(() => {
      bar.style.opacity = '0';
      setTimeout(() => { bar.style.width = '0%'; }, 300);
    }, 200);
  };

  const origFetch = window.fetch;
  window.fetch = function (...args) {
    const url = typeof args[0] === 'string' ? args[0] : args[0]?.url;
    const isPageNav = url && url.startsWith(location.origin) && !url.includes('/api/');
    if (isPageNav) {
      window.__startProgress();
      return origFetch.apply(this, args).finally(() => window.__doneProgress());
    }
    return origFetch.apply(this, args);
  };

  document.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!href || a.target === '_blank' || a.hasAttribute('download')) return;
    try {
      const url = new URL(href, location.href);
      if (url.origin === location.origin && url.pathname !== location.pathname) {
        window.__startProgress();
      }
    } catch {}
  });
})();