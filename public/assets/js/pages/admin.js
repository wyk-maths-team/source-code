// assets/js/pages/admin.js
// /admin 儀表板：權限檢查、問候語、root-only 區塊顯示、工具搜尋過濾。
(function () {
  if (!isLoggedIn()) {
    window.location.href = '/index.html';
    return;
  }
  const user = getCurrentUser() || {};
  if (user.role !== 'admin' && user.role !== 'root') {
    window.location.href = '/index.html';
    return;
  }
  const isRoot = user.role === 'root';

  // ── 問候語 ──
  const subtitle = document.getElementById('dashSubtitle');
  if (subtitle) {
    const name = user.displayName || user.username || 'admin';
    const roleLabel = isRoot ? 'Root' : 'Admin';
    subtitle.textContent = 'Welcome back, ' + name + ' · ' + roleLabel;
  }

  // ── root-only 區塊：HTML 預設 hidden，只有 root 才顯示 ──
  document.querySelectorAll('[data-root-only]').forEach((el) => {
    el.hidden = !isRoot;
  });

  // ── 工具搜尋 ──
  const searchInput = document.getElementById('adminToolSearch');
  const countEl = document.getElementById('adminToolCount');
  const emptyEl = document.getElementById('adminNoResults');
  const sections = Array.from(document.querySelectorAll('.admin-section[data-admin-section]'));
  const allCards = Array.from(document.querySelectorAll('.admin-card'));

  const indexed = allCards.map((card) => {
    const section = card.closest('.admin-section');
    return {
      card,
      section,
      rootOnly: !!(section && section.hasAttribute('data-root-only')),
      haystack: [card.dataset.tool || '', card.textContent || '', card.getAttribute('href') || '']
        .join(' ')
        .toLowerCase(),
    };
  });

  const available = indexed.filter((item) => isRoot || !item.rootOnly);

  function applyFilter() {
    const raw = searchInput ? searchInput.value.trim().toLowerCase() : '';
    const terms = raw ? raw.split(/\s+/).filter(Boolean) : [];
    const activeSections = new Set();
    let visible = 0;

    indexed.forEach((item) => {
      const allowed = isRoot || !item.rootOnly;
      const matches = allowed && terms.every((t) => item.haystack.includes(t));
      item.card.hidden = !matches;
      if (matches) {
        visible += 1;
        if (item.section) activeSections.add(item.section);
      }
    });

    sections.forEach((section) => {
      section.hidden = !activeSections.has(section);
    });

    if (countEl) countEl.textContent = visible + ' / ' + available.length + ' tools';
    if (emptyEl) emptyEl.hidden = visible !== 0;
  }

  if (searchInput) {
    searchInput.addEventListener('input', applyFilter);
    searchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && searchInput.value) {
        searchInput.value = '';
        applyFilter();
      }
    });
    // Press / anywhere outside a field to jump into the search box.
    document.addEventListener('keydown', (e) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target;
      const tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (t && t.isContentEditable)) return;
      e.preventDefault();
      searchInput.focus();
      searchInput.select();
    });
  }

  applyFilter();
})();
