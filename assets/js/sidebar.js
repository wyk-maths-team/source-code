// sidebar.js
(function() {
  console.log('sidebar.js executing...');
  const sidebar = document.getElementById('sidebarContainer');
  if (!sidebar) {
    console.warn('sidebarContainer not found');
    return;
  }

  const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
  const isRoot  = user && user.role === 'root';
  const isAdmin = user && (user.role === 'admin' || user.role === 'root');
  const currentUser = getCurrentUser();
  const ownSubmissionsUrl = currentUser
    ? `/submissions/user/${encodeURIComponent(currentUser.username)}`
    : '/submissions';

  // ---- 管理員：單一入口 ----
  const adminMenu = `
    <li>
      <a href="/admin" class="sidebar-link require-login sidebar-link-admin" data-page="admin">
        <i class="fa-solid fa-shield-halved fa-fw"></i> Admin Dashboard
      </a>
    </li>
    <li><a href="/organizations" class="sidebar-link require-login sidebar-link-admin" data-page="organizations"><i class="fa-solid fa-building-columns fa-fw"></i> Organizations</a></li>
    <li>
      <a href="/reports" class="sidebar-link require-login sidebar-link-admin" data-page="admin-webreports">
        <i class="fa-solid fa-flag fa-fw"></i> Web Reports
      </a>
    </li>
    <li>
      <a href="/admin/solutions" class="sidebar-link require-login sidebar-link-admin" data-page="admin-solutions">
        <i class="fa-solid fa-lightbulb fa-fw"></i> Solutions
      </a>
    </li>
    <li>
      <a href="/admin/sysmessages" class="sidebar-link require-login sidebar-link-admin" data-page="admin-sysmessages">
        <i class="fa-solid fa-bullhorn fa-fw"></i> System Messages
      </a>
    </li>
    <li>
      <a href="/problem-reports" class="sidebar-link require-login sidebar-link-admin" data-page="admin-reports">
        <i class="fa-solid fa-triangle-exclamation fa-fw"></i> Problem Reports
      </a>
    </li>
    <li>
      <a href="/submission-reports" class="sidebar-link require-login sidebar-link-admin" data-page="admin-submission-reports">
        <i class="fa-solid fa-file-circle-exclamation fa-fw"></i> Submission Reports
      </a>
    </li>
    <li>
      <a href="/admin/grading" class="sidebar-link require-login sidebar-link-admin" data-page="admin-grading">
        <i class="fa-solid fa-list-check fa-fw"></i> Grading Queue
      </a>
    </li>
    <li>
      <a href="/admin/classification" class="sidebar-link require-login sidebar-link-admin" data-page="admin-classification">
        <i class="fa-solid fa-tags fa-fw"></i> Classification
      </a>
    </li>
    <li>
      <a href="/admin/recalculate" class="sidebar-link require-login sidebar-link-admin" data-page="admin-recalculate">
        <i class="fa-solid fa-arrows-rotate fa-fw"></i> Recalculate
      </a>
    </li>
    <li>
      <a href="/admin/homework" class="sidebar-link require-login sidebar-link-admin" data-page="admin-homework">
        <i class="fa-solid fa-clipboard-list fa-fw"></i> Homework
      </a>
    </li>
    <li>
      <a href="/admin/bots" class="sidebar-link require-login sidebar-link-admin" data-page="admin-bots">
        <i class="fa-solid fa-robot fa-fw"></i> Bots
      </a>
    </li>
    <li>
      <a href="/admin/gen-paper" class="sidebar-link require-login sidebar-link-admin" data-page="admin-gen-paper">
        <i class="fa-solid fa-wand-magic-sparkles fa-fw"></i> Paper generator
      </a>
    </li>
    <li>
      <a href="/admin/virtual-contests" class="sidebar-link require-login sidebar-link-admin" data-page="admin-virtual-contests">
        <i class="fa-solid fa-bolt fa-fw"></i> Virtual Contests
      </a>
    </li>
  `;

  // ═══════════════ 扩展导航 ═══════════════
  // 新增页面时只改这里（或用 npm run new:page 自动追加），不要再手写 li。
  // 字段：href / page / icon / label / adminOnly / guestOk / match
  const EXTRA_NAV = [
    { href: '/genpapers', page: 'genpapers', icon: 'fa-file-pdf', label: 'Mock papers' },
    { href: '/feedback', page: 'reports', icon: 'fa-flag', label: 'Reports' },
    { href: '/doc', page: 'doc', icon: 'fa-book', label: 'Documentation', guestOk: true },
  ];

  function extraNavItem(page) {
    const it = EXTRA_NAV.find((x) => x.page === page);
    if (!it || (it.adminOnly && !isAdmin)) return null;
    return it;
  }

  // 侧栏分组：父项是按钮，点击平滑展开一组卡片；再次点击收起，多个分组可同时打开。
  // 子项仍是真实链接，data-page 沿用原有页面键，所以高亮逻辑保持兼容。
  // Study Materials 按需求包含 5 项：Mock papers / Course / Homework / Resources / My Skills。
  const SIDEBAR_GROUPS = {
    submissions: {
      label: 'Submissions',
      icon: 'fa-paper-plane',
      items: [
        { href: ownSubmissionsUrl, page: 'submissions', icon: 'fa-paper-plane', label: 'Your Submissions' },
        { href: '/submissions/school', page: 'school-submissions', icon: 'fa-school', label: 'School Submissions' },
        { href: '/submissions', page: 'all-submissions', icon: 'fa-pen-to-square', label: 'All Submissions' },
      ],
    },
    study: {
      label: 'Study Materials',
      icon: 'fa-layer-group',
      items: [
        extraNavItem('genpapers'),
        { href: '/course', page: 'course', icon: 'fa-graduation-cap', label: 'Course' },
        { href: '/homework', page: 'homework', icon: 'fa-clipboard-list', label: 'Homework' },
        { href: '/resources', page: 'resources', icon: 'fa-folder-open', label: 'Resources' },
        { href: '/skills', page: 'my-skills', icon: 'fa-sitemap', label: 'My Skills' },
      ],
    },
    help: {
      label: 'Help',
      icon: 'fa-circle-question',
      items: [
        { href: '/credits', page: 'credits', icon: 'fa-heart', label: 'Credits', guestOk: true },
        { href: '/guide', page: 'guide', icon: 'fa-book-open', label: 'Guides', guestOk: true },
        extraNavItem('doc'),
        extraNavItem('reports'),
      ],
    },
  };

  function renderGroupItem(it) {
    if (!it) return '';
    const cls = 'sidebar-card sidebar-link' + (it.guestOk ? '' : ' require-login');
    return '<a href="' + it.href + '" class="' + cls + '" data-page="' + it.page + '">'
      + '<i class="fa-solid ' + it.icon + ' fa-fw"></i> <span>' + it.label + '</span></a>';
  }

  function renderSidebarGroup(key) {
    const g = SIDEBAR_GROUPS[key];
    if (!g) return '';
    const panelId = 'sidebarGroup-' + key;
    const cards = g.items.map(renderGroupItem).filter(Boolean);
    if (!cards.length) return '';
    return [
      '<li class="sidebar-group" data-sidebar-group="' + key + '">',
      '  <button type="button" class="sidebar-link sidebar-group-toggle" data-group-toggle="' + key + '" aria-expanded="false" aria-controls="' + panelId + '">',
      '    <i class="fa-solid ' + g.icon + ' fa-fw"></i>',
      '    <span class="sidebar-group-label">' + g.label + '</span>',
      '    <i class="fa-solid fa-chevron-down sidebar-group-chevron" aria-hidden="true"></i>',
      '  </button>',
      '  <div class="sidebar-group-panel" id="' + panelId + '" inert aria-hidden="true">',
      '    <div class="sidebar-group-panel-inner">',
      '      <div class="sidebar-cards">' + cards.join('') + '</div>',
      '    </div>',
      '  </div>',
      '</li>',
    ].join('');
  }

  const sidebarHTML = `
    <nav class="sidebar-nav" aria-label="Main navigation">
      <ul>
        <li><a href="/problems" class="sidebar-link require-login" data-page="problems"><i class="fa-solid fa-list-check fa-fw"></i> Problems</a></li>
        ${renderSidebarGroup('submissions')}
        <li><a href="/leaderboard" class="sidebar-link require-login" data-page="ranklist"><i class="fa-solid fa-ranking-star fa-fw"></i> Leaderboard</a></li>
        <li><a href="/map?map=HA" class="sidebar-link require-login" data-page="map"><i class="fas fa-map fa-fw"></i> Game Map</a></li>
        ${renderSidebarGroup('study')}
        <li><a href="/contest" class="sidebar-link require-login" data-page="contest"><i class="fa-solid fa-trophy fa-fw"></i> Contests</a></li>
        <li><a href="/settings" class="sidebar-link require-login" data-page="template"><i class="fa-solid fa-gear fa-fw"></i> Settings</a></li>
        <!-- Messages 放在 Settings 下面：原来埋在底部的 EXTRA_NAV 里没人点，
             393 条系统通知积到没人看。红点由 heartbeat 按未读数点亮。 -->
        <li><a href="/messages" class="sidebar-link require-login" data-page="messages"><i class="fa-solid fa-envelope fa-fw"></i> Messages<span class="nav-dot" id="navMsgDot" hidden></span></a></li>
        <li><a href="/tokens" class="sidebar-link require-login" data-page="tokens"><i class="fa-solid fa-coins fa-fw"></i> Tokens<span class="nav-dot" id="navQuestDot" hidden></span></a></li>
        ${renderSidebarGroup('help')}
        ${isAdmin ? `
          <li><hr style="margin:8px 0; border-color:rgba(255,255,255,0.2);"></li>
          
          ${adminMenu}
          
          <li><hr style="margin:8px 0; border-color:rgba(255,255,255,0.2);"></li>
        ` : ''}
      </ul>
    </nav>
  `;

  sidebar.innerHTML = sidebarHTML;

  // ---- 分组折叠：每个分组独立开合，可同时打开多个；再次点击同一父项即收起 ----
  // 平滑开合由 CSS 的 grid-template-rows: 0fr -> 1fr + opacity 驱动；
  // 关闭时用 inert / aria-hidden 阻止键盘与点击交互，不再用 display:none 硬切。
  const sidebarGroups = Array.from(sidebar.querySelectorAll('.sidebar-group'));
  function setGroupOpen(group, open) {
    if (!group) return;
    const toggle = group.querySelector('.sidebar-group-toggle');
    const panel = group.querySelector('.sidebar-group-panel');
    if (!toggle || !panel) return;
    const next = !!open;
    group.classList.toggle('open', next);
    toggle.setAttribute('aria-expanded', next ? 'true' : 'false');
    if (next) {
      panel.removeAttribute('inert');
      panel.removeAttribute('aria-hidden');
    } else {
      panel.setAttribute('inert', '');
      panel.setAttribute('aria-hidden', 'true');
    }
  }
  function toggleGroup(group) {
    setGroupOpen(group, !group.classList.contains('open'));
  }
  sidebarGroups.forEach((group) => {
    const toggle = group.querySelector('.sidebar-group-toggle');
    if (toggle) toggle.addEventListener('click', () => toggleGroup(group));
  });

  const isWide = window.innerWidth > 768;
  let isOpen;

  if (isWide) {
    isOpen = true;
  } else {
    const saved = localStorage.getItem('sidebarOpen');
    isOpen = saved === null ? false : saved === 'true';
  }

  if (!isWide) {
    sidebar.style.position = 'fixed';
    sidebar.style.top = 'var(--topbar-height)';
    sidebar.style.left = '0';
    sidebar.style.width = '100%';
    sidebar.style.height = 'calc(100vh - var(--topbar-height))';
    sidebar.style.transform = 'translateY(-100%)';
    sidebar.style.transition = 'transform 0.3s ease';
    sidebar.style.overflowY = 'auto';
    sidebar.style.zIndex = '9999';
    sidebar.style.display = isOpen ? 'block' : 'none';
  }

  sidebar.style.transition = 'none';
  if (isOpen) {
    sidebar.classList.add('open');
    document.body.classList.remove('sidebar-closed');
    if (!isWide) {
      sidebar.style.transform = 'translateY(0)';
      sidebar.style.display = 'block';
    }
  } else {
    sidebar.classList.remove('open');
    document.body.classList.add('sidebar-closed');
    if (!isWide) {
      sidebar.style.transform = 'translateY(-100%)';
      sidebar.style.display = 'none';
    }
  }
  void sidebar.offsetHeight;
  sidebar.style.transition = '';

  function saveSidebarState(open) {
    if (!isWide) localStorage.setItem('sidebarOpen', open);
  }

  function toggleSidebar() {
    if (isWide) return;
    const nowOpen = sidebar.classList.contains('open');
    if (nowOpen) {
      sidebar.classList.remove('open');
      sidebar.style.transform = 'translateY(-100%)';
      document.body.classList.add('sidebar-closed');
      const onTransitionEnd = () => {
        sidebar.removeEventListener('transitionend', onTransitionEnd);
        if (!sidebar.classList.contains('open')) sidebar.style.display = 'none';
      };
      sidebar.addEventListener('transitionend', onTransitionEnd);
      saveSidebarState(false);
    } else {
      sidebar.style.display = 'block';
      void sidebar.offsetHeight;
      sidebar.classList.add('open');
      sidebar.style.transform = 'translateY(0)';
      document.body.classList.remove('sidebar-closed');
      saveSidebarState(true);
    }
  }
  window.toggleSidebar = toggleSidebar;

  const toggleBtn = document.getElementById('sidebarToggle');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', toggleSidebar);
    if (isWide) toggleBtn.style.display = 'none';
  }

  let currentIsWide = isWide;
  window.addEventListener('resize', () => {
    const nowWide = window.innerWidth > 768;
    if (nowWide !== currentIsWide) {
      currentIsWide = nowWide;
      if (nowWide) {
        sidebar.style.position = '';
        sidebar.style.top = '';
        sidebar.style.left = '';
        sidebar.style.width = '';
        sidebar.style.height = '';
        sidebar.style.transform = '';
        sidebar.style.transition = '';
        sidebar.style.overflowY = '';
        sidebar.style.zIndex = '';
        sidebar.style.display = '';
        sidebar.classList.add('open');
        document.body.classList.remove('sidebar-closed');
        if (toggleBtn) toggleBtn.style.display = 'none';
      } else {
        sidebar.style.position = 'fixed';
        sidebar.style.top = 'var(--topbar-height)';
        sidebar.style.left = '0';
        sidebar.style.width = '100%';
        sidebar.style.height = 'calc(100vh - var(--topbar-height))';
        sidebar.style.transform = 'translateY(-100%)';
        sidebar.style.transition = 'transform 0.3s ease';
        sidebar.style.overflowY = 'auto';
        sidebar.style.zIndex = '9999';
        const saved = localStorage.getItem('sidebarOpen');
        const shouldOpen = saved === null ? false : saved === 'true';
        if (shouldOpen) {
          sidebar.style.display = 'block';
          sidebar.classList.add('open');
          sidebar.style.transform = 'translateY(0)';
          document.body.classList.remove('sidebar-closed');
        } else {
          sidebar.style.display = 'none';
          sidebar.classList.remove('open');
          sidebar.style.transform = 'translateY(-100%)';
          document.body.classList.add('sidebar-closed');
        }
        if (toggleBtn) toggleBtn.style.display = '';
      }
    }
  });

  // ---- Active 高亮 ----
  const path = window.location.pathname;
  const sidebarQuery = new URLSearchParams(window.location.search);
  const submissionsViewParam = path === '/submissions' ? (sidebarQuery.get('view') || 'all') : '';
  // 只处理真正导航的 <a>，不要把分组按钮算进移动端「点击链接收起侧栏」的逻辑。
  const links = sidebar.querySelectorAll('a.sidebar-link');
  links.forEach(link => {
    const page = link.getAttribute('data-page');
    const setActive = () => link.classList.add('active');

    // /admin 下有几个独立页面，要排在 Dashboard 的兜底之前，
    // 否则它们全都会点亮 Dashboard 那一行。
    if (page === 'admin-classification' && path.startsWith('/admin/classification')) { setActive(); return; }
    if (page === 'admin-recalculate' && path.startsWith('/admin/recalculate')) { setActive(); return; }
    if (page === 'admin-bots' && path.startsWith('/admin/bots')) { setActive(); return; }
    if (page === 'admin-homework' && path.startsWith('/admin/homework')) { setActive(); return; }
    if (page === 'admin-gen-paper' && path.startsWith('/admin/gen-paper')) { setActive(); return; }
    // Admin Dashboard：只要路徑以 /admin 開頭就高亮
    if (page === 'admin' && path.startsWith('/admin')) { setActive(); return; }

    if (page === 'problems' && path.startsWith('/problems')) setActive();
    else if (page === 'resources' && path.startsWith('/resources')) setActive();
    else if (page === 'submissions' && (path.startsWith('/submissions/user') || (path === '/submissions' && submissionsViewParam === 'your'))) setActive();
    else if (page === 'school-submissions' && (path.startsWith('/submissions/school') || (path === '/submissions' && submissionsViewParam === 'school'))) setActive();
    else if (page === 'all-submissions' && path.startsWith('/submissions') && !path.startsWith('/submissions/user') && !path.startsWith('/submissions/school')) setActive();
    else if (page === 'organizations' && path.startsWith('/organizations')) setActive();
    else if (page === 'ranklist' && path.startsWith('/leaderboard')) setActive();
    else if (page === 'template' && path.startsWith('/settings')) setActive();
    else if (page === 'credits' && path.startsWith('/credits')) setActive();
    else if (page === 'contest' && path.startsWith('/contest')) setActive();
    else if (page === 'guide' && path.startsWith('/guide')) setActive();
    else if (page === 'tokens' && path.startsWith('/tokens')) setActive();
    else if (page === 'messages' && path.startsWith('/messages')) setActive();
    else if (page === 'map' && path.startsWith('/map')) setActive();
    else if (page === 'my-skills' && path.startsWith('/skills')) setActive();
    else if (page === 'course' && path.startsWith('/course')) setActive();
    else if (page === 'homework' && path.startsWith('/homework')) setActive();
    else if (page === 'genpapers' && path === '/genpapers') setActive();
    else {
      // 扩展导航（EXTRA_NAV）：按 match / href 前缀自动高亮
      const extra = EXTRA_NAV.find((it) => it.page === page);
      if (extra) {
        const prefix = extra.match || extra.href;
        if (path === extra.href || path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : prefix + '/')) setActive();
      }
    }
  });

  // 当前页属于某个分组时，预设展开该分组；其余分组保持收缩（用户之后可独立展开任意多组）。
  const activeLink = sidebar.querySelector('a.sidebar-link.active');
  if (activeLink) {
    const activeGroup = activeLink.closest('.sidebar-group');
    if (activeGroup) {
      setGroupOpen(activeGroup, true);
      const activeToggle = activeGroup.querySelector('.sidebar-group-toggle');
      if (activeToggle) activeToggle.classList.add('has-active-child');
    }
  }

  links.forEach(link => {
    link.addEventListener('click', function() {
      if (!isWide && sidebar.classList.contains('open')) {
        sidebar.classList.remove('open');
        sidebar.style.transform = 'translateY(-100%)';
        document.body.classList.add('sidebar-closed');
        const onEnd = () => {
          sidebar.removeEventListener('transitionend', onEnd);
          if (!sidebar.classList.contains('open')) sidebar.style.display = 'none';
        };
        sidebar.addEventListener('transitionend', onEnd);
        saveSidebarState(false);
      }
    });
  });

  // ---- 未登入攔截 ----
  document.addEventListener('click', (e) => {
    const link = e.target.closest('.require-login');
    if (link && typeof isLoggedIn === 'function' && !isLoggedIn()) {
      e.preventDefault();
      const currentPath = window.location.pathname + window.location.search;
      window.location.href = `/login?redirect=${encodeURIComponent(currentPath)}`;
    }
  });
})();

// 預取
// (function () {
//   const prefetched = new Set();
//   let hoverTimer = null;
//   function prefetch(url) {
//     if (prefetched.has(url)) return;
//     prefetched.add(url);
//     fetch(url, { priority: 'low' }).catch(() => {});
//   }
//   document.addEventListener('mouseover', (e) => {
//     const a = e.target.closest('a');
//     if (!a) return;
//     const href = a.getAttribute('href');
//     if (!href) return;
//     if (a.target && a.target !== '_self') return;
//     if (a.hasAttribute('download')) return;
//     let url;
//     try { url = new URL(href, location.href); } catch { return; }
//     if (url.origin !== location.origin) return;
//     if (url.pathname === location.pathname) return;
//     clearTimeout(hoverTimer);
//     hoverTimer = setTimeout(() => prefetch(url.href), 100);
//   });
//   document.addEventListener('mouseout', () => clearTimeout(hoverTimer));
//   document.addEventListener('touchstart', (e) => {
//     const a = e.target.closest('a');
//     if (!a) return;
//     try {
//       const url = new URL(a.href, location.href);
//       if (url.origin === location.origin) prefetch(url.href);
//     } catch {}
//   }, { passive: true });
// })();
