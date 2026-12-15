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
  `;

  // ═══════════════ 扩展导航 ═══════════════
  // 新增页面时只改这里（或用 npm run new:page 自动追加），不要再手写 li。
  // 字段：href / page / icon / label / adminOnly / guestOk / match
  const EXTRA_NAV = [
    { href: '/genpapers', page: 'genpapers', icon: 'fa-file-pdf', label: 'Mock papers' },
    { href: '/feedback', page: 'reports', icon: 'fa-flag', label: 'Reports' },
  ];

  function renderExtraNav() {
    return EXTRA_NAV
      .filter((it) => !it.adminOnly || isAdmin)
      .map((it) => {
        const cls = 'sidebar-link' + (it.guestOk ? '' : ' require-login');
        return '<li><a href="' + it.href + '" class="' + cls + '" data-page="' + it.page + '"><i class="fa-solid ' + it.icon + ' fa-fw"></i> ' + it.label + '</a></li>';
      })
      .join('\n        ');
  }
  const sidebarHTML = `
    <nav class="sidebar-nav">
      <ul>
        <li><a href="/problems" class="sidebar-link require-login" data-page="problems"><i class="fa-solid fa-list-check fa-fw"></i> Problems</a></li>
        <li><a href="${ownSubmissionsUrl}" class="sidebar-link require-login" data-page="submissions"><i class="fa-solid fa-paper-plane fa-fw"></i> Your Submissions</a></li>
        <li><a href="/submissions/school" class="sidebar-link require-login" data-page="school-submissions"><i class="fa-solid fa-school fa-fw"></i> School Submissions</a></li>
        <li><a href="/submissions" class="sidebar-link require-login" data-page="all-submissions"><i class="fa-solid fa-pen-to-square fa-fw"></i> All Submissions</a></li>
        <li><a href="/leaderboard" class="sidebar-link require-login" data-page="ranklist"><i class="fa-solid fa-ranking-star fa-fw"></i> Leaderboard</a></li>
        <li><a href="/map?map=HA" class="sidebar-link require-login" data-page="map"><i class="fas fa-map fa-fw"></i> Game Map</a></li>
        <li><a href="/skills" class="sidebar-link require-login" data-page="my-skills"><i class="fa-solid fa-sitemap fa-fw"></i> My Skills</a></li>
        <li><a href="/course" class="sidebar-link require-login fx-course" data-page="course"><i class="fa-solid fa-graduation-cap fa-fw"></i> Course</a></li>
        <li><a href="/homework" class="sidebar-link require-login" data-page="homework"><i class="fa-solid fa-clipboard-list fa-fw"></i> Homework</a></li>
        <li><a href="/resources" class="sidebar-link require-login" data-page="resources"><i class="fa-solid fa-folder-open fa-fw"></i> Resources</a></li>
        <li><a href="/contest" class="sidebar-link require-login" data-page="contest"><i class="fa-solid fa-trophy fa-fw"></i> Contests</a></li>
        ${isAdmin ? `
          <li><a href="/organizations" class="sidebar-link require-login sidebar-link-admin" data-page="organizations"><i class="fa-solid fa-building-columns fa-fw"></i> Organizations</a></li>
          <li><hr style="margin:8px 0; border-color:rgba(255,255,255,0.2);"></li>
          ${adminMenu}
          <li><hr style="margin:8px 0; border-color:rgba(255,255,255,0.2);"></li>
        ` : ''}
        <li><a href="/settings" class="sidebar-link require-login" data-page="template"><i class="fa-solid fa-gear fa-fw"></i> Settings</a></li>
        <!-- Messages 放在 Settings 下面：原来埋在底部的 EXTRA_NAV 里没人点，
             393 条系统通知积到没人看。红点由 heartbeat 按未读数点亮。 -->
        <li><a href="/messages" class="sidebar-link require-login" data-page="messages"><i class="fa-solid fa-envelope fa-fw"></i> Messages<span class="nav-dot" id="navMsgDot" hidden></span></a></li>
        <li><a href="/tokens" class="sidebar-link require-login" data-page="tokens"><i class="fa-solid fa-coins fa-fw"></i> Tokens<span class="nav-dot" id="navQuestDot" hidden></span></a></li>
        <li><a href="/credits" class="sidebar-link" data-page="credits"><i class="fa-solid fa-heart fa-fw"></i> Credits</a></li>
        <li><a href="/guide" class="sidebar-link" data-page="guide"><i class="fa-solid fa-book-open fa-fw"></i> Guides</a></li>
        ${renderExtraNav()}
      </ul>
    </nav>
  `;

  sidebar.innerHTML = sidebarHTML;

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
  const links = sidebar.querySelectorAll('.sidebar-link');
  links.forEach(link => {
    const page = link.getAttribute('data-page');

    // /admin 下有几个独立页面，要排在 Dashboard 的兜底之前，
    // 否则它们全都会点亮 Dashboard 那一行。
    if (page === 'admin-classification' && path.startsWith('/admin/classification')) {
      link.classList.add('active');
      return;
    }
    if (page === 'admin-bots' && path.startsWith('/admin/bots')) {
      link.classList.add('active');
      return;
    }
    if (page === 'admin-homework' && path.startsWith('/admin/homework')) {
      link.classList.add('active');
      return;
    }
    if (page === 'homework' && path === '/homework') {
      link.classList.add('active');
      return;
    }
    if (page === 'admin-gen-paper' && path.startsWith('/admin/gen-paper')) {
      link.classList.add('active');
      return;
    }
    if (page === 'genpapers' && path === '/genpapers') {
      link.classList.add('active');
      return;
    }

    // Admin Dashboard：只要路徑以 /admin 開頭就高亮
    if (page === 'admin' && path.startsWith('/admin')) {
      link.classList.add('active');
      return;
    }

    if (page === 'problems' && path.startsWith('/problems')) link.classList.add('active');
    else if (page === 'resources' && path.startsWith('/resources')) link.classList.add('active');
    else if (page === 'submissions' && (path.startsWith('/submissions/user') || (path === '/submissions' && submissionsViewParam === 'your'))) link.classList.add('active');
    else if (page === 'school-submissions' && (path.startsWith('/submissions/school') || (path === '/submissions' && submissionsViewParam === 'school'))) link.classList.add('active');
    else if (page === 'all-submissions' && path === '/submissions' && submissionsViewParam !== 'your' && submissionsViewParam !== 'school') link.classList.add('active');
    else if (page === 'organizations' && path.startsWith('/organizations')) link.classList.add('active');
    else if (page === 'ranklist' && path.startsWith('/leaderboard')) link.classList.add('active');
    else if (page === 'template' && path.startsWith('/settings')) link.classList.add('active');
    else if (page === 'credits' && path.startsWith('/credits')) link.classList.add('active');
    else if (page === 'contest' && path.startsWith('/contest')) link.classList.add('active');
    else if (page === 'guide' && path.startsWith('/guide')) link.classList.add('active');
    else if (page === 'token'&& path.startsWith('/tokens')) link.classList.add('active');
    else {
      // 扩展导航（EXTRA_NAV）：按 match / href 前缀自动高亮
      const extra = EXTRA_NAV.find((it) => it.page === page);
      if (extra) {
        const prefix = extra.match || extra.href;
        if (path === extra.href || path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : prefix + '/')) {
          link.classList.add('active');
        }
      }
    }
  });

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
