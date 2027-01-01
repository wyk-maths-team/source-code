(function() {
    "use strict";
    const catalog = window.MojCatalog || null;

    if (!isLoggedIn()) window.location.href = '/index.html';

    // ========== 缓存清理 ==========
    if (!localStorage.getItem('cacheClean_v3')) {
      localStorage.removeItem('problemListCache');
      localStorage.removeItem('problemListVersion');
      localStorage.removeItem('userStatesCache');
      localStorage.removeItem('favoritesCache');
      localStorage.setItem('cacheClean_v3', '1');
    }
        // ========== 随机题目抽奖动画 ==========
    function sleep(ms) {
      return new Promise(resolve => setTimeout(resolve, ms));
    }

    // 单个滚轮的滚动动画
    function spinReel(el, pool, target, duration) {
      return new Promise(resolve => {
        if (!el) return resolve();
        const start = Date.now();
        const safePool = pool && pool.length > 0 ? pool : [target];

        function tick() {
          const elapsed = Date.now() - start;
          if (elapsed >= duration) {
            el.textContent = target;
            el.classList.add('landed');
            resolve();
            return;
          }
          // 逐渐减速：前期快，后期慢
          const progress = elapsed / duration;
          const wait = 40 + Math.pow(progress, 2.5) * 260;
          el.textContent = safePool[Math.floor(Math.random() * safePool.length)];
          setTimeout(tick, wait);
        }
        tick();
      });
    }

    // 播放整个抽奖流程，返回 Promise（动画结束后 resolve）
    async function playRandomAnimation(targetId) {
      // 解析目标
      const m = String(targetId).match(/^([A-Za-z]+)(.*)$/);
      if (!m) return;
      const targetPrefix = m[1].toUpperCase();
      const targetSuffix = m[2];

      // 从缓存里收集池子
      const problemCacheRaw = localStorage.getItem('problemListCache_full');
      let allIds = [];
      try {
        allIds = (JSON.parse(problemCacheRaw)?.problems || []).map(p => p.id);
      } catch (e) {}

      const prefixSet = new Set();
      const suffixMap = {};
      for (const id of allIds) {
        const mm = String(id).match(/^([A-Za-z]+)(.*)$/);
        if (!mm) continue;
        const p = mm[1].toUpperCase();
        prefixSet.add(p);
        if (!suffixMap[p]) suffixMap[p] = [];
        suffixMap[p].push(mm[2]);
      }

      let prefixPool = Array.from(prefixSet);
      let suffixPool = suffixMap[targetPrefix] || [targetSuffix];

      // 池子至少要有 2 个才有滚动感（否则补一个相同的凑数）
      if (prefixPool.length < 2) prefixPool = [targetPrefix, targetPrefix];
      if (suffixPool.length < 2) suffixPool = [targetSuffix, targetSuffix];

      // 创建遮罩
      const overlay = document.createElement('div');
      overlay.className = 'slot-overlay';
      overlay.innerHTML = `
        <div class="slot-machine">
          <div class="slot-title">Random Problem</div>
          <div class="slot-reels">
            <div class="slot-reel" id="slotPrefix">—</div>
            <div class="slot-reel" id="slotSuffix">—</div>
          </div>
          <div class="slot-status" id="slotStatus">Rolling…</div>
        </div>
      `;
      document.body.appendChild(overlay);
      // 触发 fade-in
      requestAnimationFrame(() => overlay.classList.add('show'));

      const prefixEl = document.getElementById('slotPrefix');
      const suffixEl = document.getElementById('slotSuffix');
      const statusEl = document.getElementById('slotStatus');

      // 1) 先滚前缀
      await sleep(200);
      await spinReel(prefixEl, prefixPool, targetPrefix, 900);

      // 2) 再滚后缀
      statusEl.textContent = 'Locking…';
      await sleep(100);
      await spinReel(suffixEl, suffixPool, targetSuffix, 800);

      // 3) 展示结果
      statusEl.textContent = `${targetPrefix}${targetSuffix}`;
      statusEl.classList.add('done');
      await sleep(500);

      // 4) 淡出
      overlay.classList.add('fade-out');
      await sleep(300);
      overlay.remove();
    }
    const mainContainer = document.getElementById('mainContent');

    // ========== 标签分类配置 ==========
    //  修改这里即可调整分类与标签
    const TAG_CATEGORIES = [
      {
        title: 'Local Contests',
        tags: [
          { name: 'HKMHASC' },
          { name: 'HKMO' },
          { name: 'IMO Prelim' },
          { name: 'ISMC' },
          { name: 'MathConceptition' },
        ],
      },
      {
        title: 'External Contests',
        tags: [
          { name: 'CHSML' },
          { name: 'CMO' },
          { name: 'CTST' },
          { name: 'AMC' },
          { name: 'AIME' },
          { name: 'IMO' },
        ],
      },
    ];

    // Contest filters are mutually exclusive; non-contest tags still support AND/OR.
    const CONTEST_TAGS = new Set([
      'HKMHASC', 'HKMO', 'IMO Prelim', 'ISMC', 'MathConceptition',
      'CHSML', 'CMO', 'CTST', 'IMO Shortlist', 'APMO',
      'AMC', 'AIME', 'IMO',
    ]);
    function toggleTagWithExclusivity(tag) {
      if (activeTags.has(tag)) {
        activeTags.delete(tag);
      } else {
        if (CONTEST_TAGS.has(tag)) {
          for (const other of CONTEST_TAGS) if (other !== tag) activeTags.delete(other);
        }
        activeTags.add(tag);
      }
      localStorage.setItem('problemFilterTags', JSON.stringify(Array.from(activeTags)));
    }

    function clearAllFilters() {
      activeTags.clear();
      difficultyFilter = 'all';
      stateFilter = 'all';
      idFilterPattern = '';
      idFilterInvalid = false;
      visibilityFilter = 'all';
      localStorage.setItem('problemFilterTags', '[]');
      currentPage = 1;
      applyFiltersAndSort();
      updateURL(true);
      renderSafely();
    }
    function clearAllTags() { clearAllFilters(); }
    // ========== 状态变量 ==========
    let allProblems = [];
    let filteredProblems = [];
    let allTags = [];
    let userStates = {};
    let activeTags = new Set();
    let currentPage = 1;
    const pageLimit = 60;
    let totalPages = 1;
    let sortBy = 'id';
    let sortOrder = 'asc';
    let tagMode = 'and';
    let difficultyFilter = 'all';
    let stateFilter = 'all';
    let idFilterPattern = '';
    let idFilterInvalid = false;
    let visibilityFilter = 'all';
    window.favorites = new Set();

    // 刷新冷却相关
    let refreshCooldownRemaining = 0;
    let refreshCooldownTimer = null;

    // ========== 辅助函数 ==========
    function escapeHtml(str) {
      return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]);
    }

    // Long problem IDs (CHSMLA2614, CHSMLHNMG01, HXB22JJP5-02…) get soft break points
    // at letter/digit boundaries and after separators so they wrap instead of colliding with Name.
    function wrapProblemId(id) {
      const raw = String(id);
      let html = '';
      for (let i = 0; i < raw.length; i++) {
        if (i > 0) {
          const prev = raw[i - 1], cur = raw[i];
          const boundary = (/[A-Za-z]/.test(prev) && /[0-9]/.test(cur)) || (/[0-9]/.test(prev) && /[A-Za-z]/.test(cur));
          if (boundary || cur === '-' || cur === '_' || prev === '-' || prev === '_') html += '<wbr>';
        }
        html += escapeHtml(raw[i]);
      }
      return html;
    }

    function getPageFromURL() {
      const p = parseInt(new URLSearchParams(window.location.search).get('page'));
      return (p > 0) ? p : 1;
    }

    // ========== 刷新按钮冷却 ==========
    function updateRefreshButtonState() {
      const btn = document.getElementById('refreshProblemsBtn');
      if (!btn) return;
      if (refreshCooldownRemaining > 0) {
        btn.disabled = true;
        btn.title = `${refreshCooldownRemaining}s`;
      } else {
        btn.disabled = false;
        btn.title = '';
      }
    }

    function startRefreshCooldown(seconds = 30) {
      refreshCooldownRemaining = seconds;
      if (refreshCooldownTimer) clearInterval(refreshCooldownTimer);
      refreshCooldownTimer = setInterval(() => {
        refreshCooldownRemaining--;
        if (refreshCooldownRemaining <= 0) {
          clearInterval(refreshCooldownTimer);
          refreshCooldownRemaining = 0;
        }
        updateRefreshButtonState();
      }, 1000);
      updateRefreshButtonState();
    }

    // ========== UserStates 缓存 ==========
    function loadUserStatesFromCache() {
      const raw = localStorage.getItem('userStatesCache');
      if (!raw) return false;
      try {
        const data = JSON.parse(raw);
        if (data.timestamp && (Date.now() - data.timestamp > 24 * 60 * 60 * 1000)) return false;
        if (!data.states) return false;
        userStates = data.states;
        return true;
      } catch { return false; }
    }

    function saveUserStatesToCache(states) {
      localStorage.setItem('userStatesCache', JSON.stringify({
        states: states,
        timestamp: Date.now()
      }));
    }

    // ========== Favorites 缓存 ==========
    function loadFavoritesFromCache() {
      const raw = localStorage.getItem('favoritesCache');
      if (!raw) return false;
      try {
        const data = JSON.parse(raw);
        if (data.timestamp && (Date.now() - data.timestamp > 24 * 60 * 60 * 1000)) return false;
        if (!data.favorites) return false;
        window.favorites = new Set(data.favorites);
        return true;
      } catch { return false; }
    }

    function saveFavoritesToCache(favs) {
      localStorage.setItem('favoritesCache', JSON.stringify({
        favorites: Array.from(favs),
        timestamp: Date.now()
      }));
    }

    // ========== 题目列表缓存 ==========
    function loadProblemsFromCache() {
      // 共用全站目录缓存：避免本页和登录后的全局预取重复维护/重复请求。
      if (!catalog) return false;
      // 强缓存不按24h过期；进入列表页时仍由 checkVersionAndRefresh 按题目版本校验。
      const data = catalog.getProblemsCache({ allowStale: true });
      if (!data) return false;
      allProblems = (data.problems || []).map(normalizeProblem);
      allTags = data.allTags || [];
      return true;
    }

    function saveProblemsToCache(problems, tags, version) {
      if (catalog) return catalog.saveProblemsCache(problems, tags, version);
      try {
        localStorage.setItem('problemListCache_full', JSON.stringify({ problems, allTags: tags || [], timestamp: Date.now() }));
        if (version !== undefined && version !== null) localStorage.setItem('problemListVersion', String(version));
        return true;
      } catch (e) { return false; }
    }

    // ========== 从服务器获取数据 ==========
    async function fetchAllProblems(knownVersion) {
      try {
        // 走共享模块：若登录初始化已在对同一个 URL 拉取，会直接复用同一个 Promise。
        const data = catalog ? await catalog.refreshProblems() : await apiCall('/api/problem?all=1');
        if (!data) return false;
        if (data.success && data.problems) {
          allProblems = (data.problems || []).map(normalizeProblem);
          allTags = data.allTags || [];
          // 共享模块已在拉取成功时保存；无模块的降级路径和缺 version 的旧响应在此补存。
          if (!catalog || data.version === undefined) saveProblemsToCache(allProblems, allTags, data.version === undefined ? knownVersion : data.version);
          return true;
        }
      } catch (e) { console.error(e); }
      return false;
    }

    async function fetchUserStates() {
      try {
        const data = await apiCall('/api/users?action=stats');
        if (data.success) {
          userStates = data.states || {};
          saveUserStatesToCache(userStates);
        }
      } catch (e) { console.error(e); }
    }

    async function fetchFavorites() {
      try {
        const data = await apiCall('/api/users?action=favorites');
        if (data.success) {
          window.favorites = new Set(data.favorites || []);
          saveFavoritesToCache(window.favorites);
        }
      } catch (e) { console.error(e); }
    }

    // ========== 刷新数据（核心优化） ==========
    async function refreshData() {
      const [verRes, preload] = await Promise.all([
        apiCall('/api/problem?checkVersion=1').catch(e => {
          console.warn('[refreshData] checkVersion failed:', e.message);
          return null;
        }),
        apiCall('/api/users?action=preload').catch(e => {
          console.warn('[refreshData] preload failed:', e.message);
          return null;
        })
      ]);

      if (preload && preload.success) {
        userStates = preload.states || {};
        window.favorites = new Set(preload.favorites || []);
        saveUserStatesToCache(userStates);
        saveFavoritesToCache(window.favorites);
      }

      let versionChanged = false;
      if (verRes && verRes.success) {
        const newVersion = String(verRes.version);
        const cachedVersion = localStorage.getItem('problemListVersion');
        if (!cachedVersion || cachedVersion !== newVersion) {
          versionChanged = true;
          try {
            await fetchAllProblems(newVersion);
          } catch (e) {
            console.error('[refreshData] fetchAllProblems failed:', e);
          }
        }
      } else {
        console.warn('[refreshData] checkVersion failed, cannot verify version');
      }

      applyFiltersAndSort();
      renderSafely();

      return { versionChanged };
    }

    // ========== 客户端过滤与排序 ==========
    // ID 搜尋：/regex/flags、原始 regex、MySQL 風格 % 通配符；無特殊字元則忽略大小寫子串搜尋。
    function compileIdFilter(pattern) {
      const raw = String(pattern || '').trim();
      if (!raw) return { test: () => true, invalid: false };
      const literal = raw.match(/^\/([\s\S]+)\/([a-z]*)$/i);
      if (literal) {
        try {
          const flags = literal[2].replace(/[gy]/g, '');
          const rx = new RegExp(literal[1], flags);
          return { test: id => rx.test(String(id)), invalid: false };
        } catch (e) { return { test: () => false, invalid: true }; }
      }
      // MySQL LIKE 風格：% 可匹配任意長度字元（包括空字串），其餘字元按字面值處理。
      if (raw.includes('%')) {
        const META = '^$.*+?()[]{}|\\';
        const escapeLiteral = part => Array.from(part).map(ch => META.includes(ch) ? '\\' + ch : ch).join('');
        try {
          const rx = new RegExp('^' + raw.split('%').map(escapeLiteral).join('.*') + '$', 'i');
          return { test: id => rx.test(String(id)), invalid: false };
        } catch (e) { return { test: () => false, invalid: true }; }
      }
      // Raw regex：含 regex 元字元（. * + ? ^ $ ( ) [ ] { } | \）時使用。
      if (/[.*+?^${}()|[\]\\]/.test(raw)) {
        try {
          const rx = new RegExp(raw);
          return { test: id => rx.test(String(id)), invalid: false };
        } catch (e) { return { test: () => false, invalid: true }; }
      }
      // 沒有特殊字元：全量忽略大小寫子串搜尋，例如 001 命中 A001 / HA0001 / 00012。
      const needle = raw.toLowerCase();
      return { test: id => String(id).toLowerCase().includes(needle), invalid: false };
    }

    const ID_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    function normalizeProblem(p) {
      const rawDiff = p && p.difficulty;
      const diff = (rawDiff === null || rawDiff === undefined || rawDiff === '' || !Number.isFinite(Number(rawDiff)))
        ? null : Number(rawDiff);
      return {
        ...p,
        id: String((p && p.id) || ''),
        name: String((p && p.name) || ''),
        difficulty: diff,
        tags: Array.isArray(p && p.tags) ? p.tags.filter(t => typeof t === 'string') : [],
        solves: Math.max(0, Number(p && p.solves) || 0),
        public: p && p.public !== false,
      };
    }
    function getDifficulty(p) {
      const raw = p && p.difficulty;
      if (raw === null || raw === undefined || raw === '' || !Number.isFinite(Number(raw))) return null;
      return Number(raw);
    }
    function difficultyLabel(value) {
      if (value === 'unrated') return 'Unrated';
      const m = /^(\d+)-(\d+)$/.exec(value || '');
      return m ? 'Difficulty ' + m[1] + '–' + m[2] : 'All levels';
    }
    const STATE_LABELS = { all: 'All', passed: 'Solved', failed: 'Failed', not_started: 'Not started', unsolved: 'Unsolved', bookmarked: 'Bookmarked', unrated: 'Unrated' };

    function sortAria(field) { return sortBy === field ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'; }
    function sortIndicator(field) {
      const active = sortBy === field;
      const icon = active ? (sortOrder === 'asc' ? 'fa-sort-up' : 'fa-sort-down') : 'fa-sort';
      return ' <i class="fas ' + icon + ' sort-ind' + (active ? ' active' : '') + '" aria-hidden="true"></i>';
    }

    function applyFiltersAndSort() {
      let problems = allProblems.slice();
      const idMatcher = idFilterPattern ? compileIdFilter(idFilterPattern) : null;
      idFilterInvalid = !!(idMatcher && idMatcher.invalid);
      if (idMatcher) problems = problems.filter(prob => idMatcher.test(String(prob.id)));

      if (activeTags.size > 0) {
        const activeArr = Array.from(activeTags);
        problems = problems.filter(p => {
          const pTags = p.tags || [];
          return tagMode === 'or' ? activeArr.some(t => pTags.includes(t)) : activeArr.every(t => pTags.includes(t));
        });
      }

      if (difficultyFilter && difficultyFilter !== 'all') {
        const range = /^(\d+)-(\d+)$/.exec(difficultyFilter);
        problems = problems.filter(p => {
          const d = getDifficulty(p);
          if (difficultyFilter === 'unrated') return d === null;
          if (!range || d === null || d === 0) return false;
          const lo = Number(range[1]), hi = Number(range[2]);
          return d >= lo && (hi >= 10 ? d <= hi : d < hi);
        });
      }

      if (visibilityFilter === 'public') problems = problems.filter(p => p.public !== false);
      else if (visibilityFilter === 'hidden') problems = problems.filter(p => p.public === false);

      if (stateFilter && stateFilter !== 'all') {
        problems = problems.filter(p => {
          const st = userStates[p.id] || 'not_started';
          if (stateFilter === 'passed') return st === 'passed';
          if (stateFilter === 'failed') return st === 'failed';
          if (stateFilter === 'not_started') return st === 'not_started';
          if (stateFilter === 'unsolved') return st !== 'passed';
          if (stateFilter === 'bookmarked') return !!(window.favorites && window.favorites.has(p.id));
          if (stateFilter === 'unrated') return getDifficulty(p) === null;
          return true;
        });
      }

      const sorted = problems.sort((a, b) => {
        if (sortBy === 'difficulty') {
          const da = getDifficulty(a), db = getDifficulty(b);
          if (da === null && db === null) return ID_COLLATOR.compare(a.id, b.id);
          if (da === null) return 1;
          if (db === null) return -1;
          const va = da === 0 ? Infinity : da, vb = db === 0 ? Infinity : db;
          if (va !== vb) return sortOrder === 'asc' ? va - vb : vb - va;
          return ID_COLLATOR.compare(a.id, b.id);
        }
        if (sortBy === 'solves') {
          const cmp = (Number(a.solves) || 0) - (Number(b.solves) || 0);
          if (cmp !== 0) return sortOrder === 'asc' ? cmp : -cmp;
          return ID_COLLATOR.compare(a.id, b.id);
        }
        if (sortBy === 'name') {
          const cmp = ID_COLLATOR.compare(String(a.name || a.id || ''), String(b.name || b.id || ''));
          return cmp !== 0 ? (sortOrder === 'asc' ? cmp : -cmp) : ID_COLLATOR.compare(a.id, b.id);
        }
        const cmp = ID_COLLATOR.compare(String(a.id), String(b.id));
        return sortOrder === 'asc' ? cmp : -cmp;
      });

      filteredProblems = sorted;
      totalPages = Math.ceil(filteredProblems.length / pageLimit) || 1;
      if (currentPage > totalPages) currentPage = Math.max(1, totalPages);
    }

    // ========== 渲染：分类卡片网格 ==========
    function renderTagCategories() {
      const tagCounts = {};
      allProblems.forEach(p => {
        (p.tags || []).forEach(t => {
          tagCounts[t] = (tagCounts[t] || 0) + 1;
        });
      });

      let html = '<div class="cat-grid">';
      TAG_CATEGORIES.forEach(cat => {
        html += '<div class="cat-col">';
        html += '<div class="cat-box">';
        html += `<div class="cat-heading">${escapeHtml(cat.title)}</div>`;
        html += '<ul class="cat-list">';
        cat.tags.forEach(tag => {
          const count = tagCounts[tag.name] || 0;
          const active = activeTags.has(tag.name) ? ' active' : '';
          const disabled = tag.placeholder ? ' disabled' : '';
          html += `<li class="cat-item${active}${disabled}" data-tag="${escapeHtml(tag.name)}">
            <span class="cat-text">${escapeHtml(tag.name)}</span>
            <span class="cat-badge">${count}</span>
          </li>`;
        });
        html += '</ul></div></div>';
      });
      html += '</div>';
      return html;
    }
        // ========== 渲染：Tags dropdown ==========
    function renderTagsDropdown() {
      // 统计所有出现的 tag
      const tagCounts = {};
      allProblems.forEach(p => {
        (p.tags || []).forEach(t => {
          tagCounts[t] = (tagCounts[t] || 0) + 1;
        });
      });

      // union：分类配置里的 tag + 题目中实际出现的 tag
      const union = new Set();
      TAG_CATEGORIES.forEach(cat => cat.tags.forEach(t => union.add(t.name)));
      Object.keys(tagCounts).forEach(t => union.add(t));

      const sorted = Array.from(union).sort((a, b) => a.localeCompare(b));

      if (sorted.length === 0) {
        return '<li class="tag-dd-empty">No tags yet.</li>';
      }

      return sorted.map(t => {
        const count = tagCounts[t] || 0;
        const isActive = activeTags.has(t);
        const active = isActive ? ' active' : '';
        const empty = (count === 0 && !isActive) ? ' empty' : '';
        return `<li>
          <a href="javascript:void(0)"
             class="tag-dd-item${active}${empty}"
             data-tag="${escapeHtml(t)}">
            <span class="tag-dd-text">${escapeHtml(t)}</span>
            <span class="tag-dd-badge">${count}</span>
          </a>
        </li>`;
      }).join('');
    }
        // ========== 渲染：已应用的 filter 显示条 ==========
    function renderActiveFilters() {
      const chipsData = [];
      activeTags.forEach(t => chipsData.push({ kind: 'tag', label: t, value: t }));
      if (difficultyFilter !== 'all') chipsData.push({ kind: 'difficulty', label: difficultyLabel(difficultyFilter) });
      if (stateFilter !== 'all') chipsData.push({ kind: 'state', label: 'Status: ' + (STATE_LABELS[stateFilter] || stateFilter) });
      if (idFilterPattern) chipsData.push({ kind: 'id', label: 'ID: ' + idFilterPattern });
      if (visibilityFilter !== 'all') chipsData.push({ kind: 'visibility', label: 'Visibility: ' + visibilityFilter });

      const chips = chipsData.length === 0
        ? '<span class="af-empty">(none)</span>'
        : chipsData.map(c => `<span class="af-chip af-chip-${c.kind}">${escapeHtml(c.label)}<button class="af-chip-remove" data-kind="${c.kind}" data-value="${escapeHtml(c.value || '')}" title="移除">×</button></span>`).join('');
      const clearBtn = chipsData.length > 0 ? '<button class="af-clear-all" id="afClearAll">Clear All</button>' : '';
      return `<div class="active-filters-row"><span class="af-label">Applied:</span><div class="af-chips">${chips}</div>${clearBtn}</div>`;
    }

    // ========== 渲染：骨架屏 ==========
    function renderSkeletonRows(count = 30) {
      let html = '';
      for (let i = 0; i < count; i++) {
        html += `<tr class="skeleton-row">
          <td><span class="skeleton-line" style="width:30px"></span></td>
          <td><span class="skeleton-line" style="width:60px"></span></td>
          <td><span class="skeleton-line" style="width:120px"></span></td>
          <td><span class="skeleton-line" style="width:100px"></span></td>
          <td><span class="skeleton-line" style="width:50px"></span></td>
          <td><span class="skeleton-line" style="width:40px"></span></td>
        </tr>`;
      }
      return html;
    }

    function renderPagination() {
      let html = '<div class="pagination-placeholder">';
      if (totalPages > 1) {
        const total = filteredProblems.length;
        const start = (currentPage - 1) * pageLimit + 1;
        const end = Math.min(currentPage * pageLimit, total);
        // Six clickable page numbers in the main window, plus first/last when far away.
        const PAGE_WINDOW = 6;
        const items = [];
        if (totalPages <= PAGE_WINDOW) {
          for (let i = 1; i <= totalPages; i++) items.push(i);
        } else {
          let start = Math.max(1, currentPage - 2);
          let end = Math.min(totalPages, start + PAGE_WINDOW - 1);
          if (end - start + 1 < PAGE_WINDOW) start = Math.max(1, end - PAGE_WINDOW + 1);
          if (start > 1) { items.push(1); if (start > 2) items.push('…'); }
          for (let i = start; i <= end; i++) items.push(i);
          if (end < totalPages) { if (end < totalPages - 1) items.push('…'); items.push(totalPages); }
        }
        html += '<div class="pagination-bar">';
        html += '<span class="pagination-info">Showing <b>' + start + '–' + end + '</b> of <b>' + total + '</b></span>';
        html += '<nav class="pagination" aria-label="Problem pages">';
        if (currentPage > 1) html += '<a class="page-nav" href="?page=' + (currentPage - 1) + '" aria-label="Previous page">‹ Prev</a>';
        else html += '<span class="page-nav disabled" aria-disabled="true">‹ Prev</span>';
        items.forEach(function(it) {
          if (it === '…') html += '<span class="page-ellipsis" aria-hidden="true">…</span>';
          else if (it === currentPage) html += '<span class="active" aria-current="page">' + it + '</span>';
          else html += '<a href="?page=' + it + '">' + it + '</a>';
        });
        if (currentPage < totalPages) html += '<a class="page-nav" href="?page=' + (currentPage + 1) + '" aria-label="Next page">Next ›</a>';
        else html += '<span class="page-nav disabled" aria-disabled="true">Next ›</span>';
        html += '</nav>';
        html += '<span class="pagination-info">Page <b>' + currentPage + '</b> / ' + totalPages + '</span>';
        html += '</div>';
      } else {
        html += '<div style="height:40px;"></div>';
      }
      html += '</div>';
      return html;
    }

    // ═══════════ 高难 (7–9) 难度徽章：按小数连续变体 ═══════════
    // 样式定义在 assets/css/problems.css 的 .diff-tier-7/8/9；这里只算 CSS 变量。
    // 7.x 饱和彩虹 → 淡彩星辉；8.x 星辉 → 暗紫电光；9.x 黑底条纹 → 电光品红。
    const highDifficultyBadge = (() => {
      const clamp01 = x => Math.max(0, Math.min(1, x));
      const smooth = (a, b, x) => { const u = clamp01((x - a) / (b - a)); return u * u * (3 - 2 * u); };
      const rgbOf = hex => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
      const mixRgb = (a, b, t) => {
        const A = rgbOf(a), B = rgbOf(b);
        return 'rgb(' + Math.round(A[0] + (B[0] - A[0]) * t) + ',' + Math.round(A[1] + (B[1] - A[1]) * t) + ',' + Math.round(A[2] + (B[2] - A[2]) * t) + ')';
      };
      const rgbaOf = (hex, alpha) => { const c = rgbOf(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + alpha.toFixed(3) + ')'; };
      const varsToString = vars => Object.keys(vars).map(k => k + ':' + vars[k]).join(';');
      // HSL 插值：色相走最短弧，饱和度/明度线性变化，避免 RGB 直接混合时掠过高饱和色却发灰。
      const hslCache = {};
      const hslOf = hex => {
        if (hslCache[hex]) return hslCache[hex];
        const [R, G, B] = rgbOf(hex).map(v => v / 255);
        const max = Math.max(R, G, B), min = Math.min(R, G, B), d = max - min, l = (max + min) / 2;
        let h = 0, sat = 0;
        if (d > 0) {
          sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
          if (max === R) h = (G - B) / d + (G < B ? 6 : 0);
          else if (max === G) h = (B - R) / d + 2;
          else h = (R - G) / d + 4;
          h *= 60;
        }
        hslCache[hex] = [h, sat * 100, l * 100];
        return hslCache[hex];
      };
      const mixHsl = (a, b, t) => {
        if (t <= 0) return mixRgb(a, b, 0);
        const A = hslOf(a), B = hslOf(b);
        const dh = ((B[0] - A[0] + 540) % 360) - 180;
        const h = ((A[0] + dh * t) % 360 + 360) % 360;
        return 'hsl(' + h.toFixed(1) + ',' + (A[1] + (B[1] - A[1]) * t).toFixed(1) + '%,' + (A[2] + (B[2] - A[2]) * t).toFixed(1) + '%)';
      };

      // 7.x：8 个色 stops，饱和纯色 → 淡彩（呼应 8.0 的星辉色板）
      const T7_SAT  = ['#ff0000', '#ff8800', '#ffff00', '#00ff00', '#0088ff', '#8800ff', '#ff0088', '#ff0000'];
      const T7_SOFT = ['#ffb3ba', '#ffdfba', '#ffffba', '#baffc9', '#bae1ff', '#e8baff', '#ffb3e6', '#ffb3ba'];
      // 8.x：星辉淡彩 → 深品红/紫罗兰/电光紫的霓虹夜幕（再交给 9.x 的黑底紫纹）
      const T8_SOFT = ['#ffb3ba', '#ffdfba', '#ffffba', '#baffc9', '#bae1ff', '#e8baff'];
      const T8_DUSK = ['#d92b8f', '#9a3cff', '#5b2be0', '#7c1bd1', '#3d2bff', '#b02bd9'];
      // 9.x：原 chaos 紫纹 → 更高能的紫电/品红白热
      const T9_BASE = ['#4a0088', '#6a00cc', '#8a2be2'];
      const T9_HOT  = ['#b340ff', '#ff2bd6', '#ffe6ff'];

      function tier7(diff) {
        const t = clamp01(diff - 7);
        const vars = {};
        T7_SAT.forEach((c, i) => { vars['--diff7-c' + (i + 1)] = mixRgb(c, T7_SOFT[i], t); });
        vars['--diff7-flow'] = (4 - 2.4 * t).toFixed(2) + 's';        // 彩虹流越来越快：4s → 1.6s
        vars['--diff-aura'] = (t * 0.96).toFixed(3);                  // 星辉旋转层从无到几乎全覆盖
        // 文字只取纯白或纯黑，不做灰阶插值：7.00–7.04 沿用原版白字，7.05 起背景尚鲜亮就换纯黑字。
        vars['--diff-fg'] = t >= 0.05 - 1e-9 ? 'rgb(0,0,0)' : 'rgb(255,255,255)';
        vars['--diff-shadow'] = 'none';
        return { extraClass: 'diff-badge diff-tier-7', style: varsToString(vars) };
      }

      function tier8(diff) {
        const t = clamp01(diff - 8);
        const vars = {};
        T8_SOFT.forEach((c, i) => { vars['--diff8-c' + (i + 1)] = mixHsl(c, T8_DUSK[i], t); });
        vars['--diff8-spin'] = (4 - 2.8 * t).toFixed(2) + 's';        // 转圈越来越快：4s → 1.2s
        const rayA = Math.pow(t, 1.6) * 0.55;
        vars['--diff8-ray'] = rgbaOf('#ffe4ff', rayA);                // 星芒射线渐显
        vars['--diff8-ray2'] = rgbaOf('#cf9aff', rayA * 0.8);
        vars['--diff8-dark'] = rgbaOf('#070012', Math.pow(t, 1.35) * 0.6);   // 暗纹随星级加深，为 9.x 的黑底让路
        // 前半段背景仍偏亮：纯黑字；越过 0.76 后背景已沉入霓虹暗夜：直接换纯白字 + 紫色辉光。
        // 不做黑白之间的线性灰阶插值，避免 8.5 左右出现灰字压在中间调背景上。
        const whitePhase = t >= 0.76 - 1e-9;   // 容差：避免 8.76 因浮点误差落到 0.759999… 而仍是黑字
        vars['--diff-fg'] = whitePhase ? 'rgb(255,255,255)' : 'rgb(0,0,0)';
        const glowA = whitePhase ? 0.35 + 0.65 * smooth(0.76, 0.96, t) : 0;
        vars['--diff-shadow'] = whitePhase ? '0 0 4px rgba(138,43,226,' + glowA.toFixed(3) + ')' : 'none';
        return { extraClass: 'diff-badge diff-tier-8', style: varsToString(vars) };
      }

      function tier9(diff) {
        const t = clamp01(diff - 9);
        const vars = {};
        T9_BASE.forEach((c, i) => { vars['--diff9-c' + (i + 1)] = mixRgb(c, T9_HOT[i], t); });
        vars['--diff9-speed'] = (0.2 - 0.06 * t).toFixed(3) + 's';    // 保持原有快节奏，仅略加速：0.2s → 0.14s
        const glow = mixRgb('#8a2be2', '#ff4fd8', t);
        vars['--diff-shadow'] = t < 0.01 ? '0 0 4px #8a2be2'
          : '0 0 ' + (4 + 4 * t).toFixed(1) + 'px ' + glow + ', 0 0 ' + (t * 12).toFixed(1) + 'px ' + mixRgb('#8a2be2', '#ff2bd6', t);
        vars['--diff-fg'] = 'rgb(255,255,255)';
        return { extraClass: 'diff-badge diff-tier-9', style: varsToString(vars) };
      }

      return function highDifficultyBadge(diff) {
        if (!(diff >= 7)) return null;
        if (diff < 8) return tier7(diff);
        if (diff < 9) return tier8(diff);
        return tier9(Math.min(diff, 10));   // 10 级封顶，避免更高数值时小数部分回绕
      };
    })();

    function renderTableBody(problems) {
      const isAdmin = getCurrentUser()?.role === 'admin' || getCurrentUser()?.role === 'root';
      let rowsHtml = '';
      problems.forEach(prob => {
        const state = userStates[prob.id] || 'not_started';
        const rowClass = state === 'failed' ? 'state-failed' : (state === 'passed' ? 'state-passed' : 'state-not_started');
        const isFav = window.favorites?.has(prob.id) || false;
        const starIcon = `<i class="favorite-star ${isFav ? 'fas' : 'far'} fa-star" style="cursor:pointer;font-size:1.2rem;color:${isFav ? '#f1c40f' : '#aaa'};"></i>`;
        let statusIcon = '';
        if (state === 'passed') statusIcon = '<i class="fa fa-check-circle fa-green"></i>';
        else if (state === 'failed') statusIcon = '<i class="fa fa-times-circle fa-red"></i>';
        let publicIcon = '';
        if (isAdmin && prob.public === false) {
          publicIcon = `<i class="fas fa-eye-slash" style="color: var(--text-secondary); margin-left: 0.3rem; text-decoration: line-through;" title="Not public"></i>`;
        }
        const tagsHtml = (prob.tags || []).map(t => {
          const active = activeTags.has(t) ? ' active' : '';
          return `<span class="tag tag-clickable${active}" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</span>`;
        }).join('');
        let diffDisplay, colorStyle = '', extraClass = '';
        const rawDiff = prob.difficulty;
        const hasDiff = rawDiff !== null && rawDiff !== undefined && rawDiff !== '' && Number.isFinite(Number(rawDiff));
        if (!hasDiff) {
          diffDisplay = '—';
        } else if (Number(rawDiff) === 0) {
          diffDisplay = '∞';
        } else {
          const diff = Number(rawDiff);
          diffDisplay = diff.toFixed(2);
          if (diff >= 1 && diff < 2) {
            const lightness = 85;
            colorStyle = `background-color:hsl(0,0%,${lightness}%)!important;color:#000000!important;border-radius:4px;padding:0 6px;`;
          } else if (diff >= 2 && diff < 3) {
            const t = (diff - 2) / 1;
            const lightness = 70 - t * 35;
            colorStyle = `background-color:hsl(120,60%,${lightness}%)!important;color:#ffffff!important;border-radius:4px;padding:0 6px;`;
          } else if (diff >= 3 && diff < 4) {
            const t = (diff - 3) / 1;
            const lightness = 65 - t * 30;
            colorStyle = `background-color:hsl(210,70%,${lightness}%)!important;color:#ffffff!important;border-radius:4px;padding:0 6px;`;
          } else if (diff >= 4 && diff < 5) {
            const t = (diff - 4) / 1;
            const lightness = 65 - t * 30;
            colorStyle = `background-color:hsl(280,60%,${lightness}%)!important;color:#ffffff!important;border-radius:4px;padding:0 6px;`;
          } else if (diff >= 5 && diff < 6) {
            const t = (diff - 5) / 1;
            const lightness = 70 - t * 30;
            colorStyle = `background-color:hsl(45,80%,${lightness}%)!important;color:#000000!important;border-radius:4px;padding:0 6px;`;
          } else if (diff >= 6 && diff < 7) {
            const t = (diff - 6) / 1;
            const lightness = 60 - t * 25;
            colorStyle = `background-color:hsl(0,70%,${lightness}%)!important;color:#ffffff!important;border-radius:4px;padding:0 6px;`;
          } else if (diff >= 7) {
            // 7–10 级：彩虹 → 星辉 → 混沌 的连续小数变体（见 highDifficultyBadge）
            const badge = highDifficultyBadge(diff);
            extraClass = badge.extraClass;
            colorStyle = badge.style;
          } else {
            // 0 < diff < 1 的极端边界沿用原逻辑落入 chaos
            extraClass = 'chaos';
            colorStyle = `color:#ffffff!important;border-radius:4px;padding:0 6px;`;
          }
        }
        rowsHtml += `<tr class="problem-row ${rowClass}" data-id="${prob.id}" onclick="sessionStorage.setItem('problemListScroll',window.scrollY);location.href='/problems/${encodeURIComponent(prob.id)}'">
          <td class="col-fav" onclick="event.stopPropagation(); toggleFavorite('${prob.id}', this)">${starIcon}</td>
          <td class="col-id${String(prob.id).length > 8 ? ' long-id' : ''}">${wrapProblemId(prob.id)}</td>
          <td class="col-name">${escapeHtml(prob.name)}${statusIcon}${publicIcon}</td>
          <td class="col-tags"><div class="tags-container">${tagsHtml}</div></td>
          <td class="col-level difficulty-cell ${extraClass}" style="${colorStyle}">${diffDisplay}</td>
          <td class="col-solves">${prob.solves || 0}</td>
        </tr>`;
      });
      return rowsHtml;
    }

    function renderFullPage() {
      const isAdmin = getCurrentUser()?.role === 'admin' || getCurrentUser()?.role === 'root';
      const showTags = localStorage.getItem('showTags') === 'true';
      const start = (currentPage - 1) * pageLimit;
      const pageProblems = filteredProblems.slice(start, start + pageLimit);

      //  分类卡片（替代原 filter-bar）
      const filterHtml = renderTagCategories();

      let visibilityHtml = '';
      if (isAdmin) {
        const labels = { 'all': 'All', 'public': 'Public', 'hidden': 'Hidden' };
        visibilityHtml = `<div style="margin-top:0.5rem;display:flex;gap:0.5rem;align-items:center;">
          <button id="visibilityFilterBtn" class="btn btn-secondary" style="padding:0.2rem 0.8rem;">Visibility: ${labels[visibilityFilter]}</button>
        </div>`;
      }

      let rowsHtml;
      if (pageProblems.length === 0) {
        rowsHtml = '<tr><td colspan="6" class="loading-msg empty-list-state"><div>No problems match the current filters.</div><button type="button" class="btn btn-secondary" id="emptyClearFiltersBtn">Clear all filters</button></td></tr>';
      } else {
        rowsHtml = renderTableBody(pageProblems);
      }

      const pagHtml = renderPagination();

      const fullHtml = `
        <div class="updates-panel" style="padding:0.5rem;">
          <div class="updates-header">
            <h2>Problem Set</h2>
            <div>
              <button id="refreshProblemsBtn" class="btn btn-primary" style="margin-left:0.5rem;"><i class="fas fa-sync-alt"></i></button>
              <button id="randomUnsolvedBtn" class="btn btn-primary" style="margin-left:1rem;">Random Unsolved</button>
            </div>
          </div>
          <div class="tag-dd-row">
            <div class="tag-dd" id="tagDropdown">
              <button class="tag-dd-btn" id="tagDropdownBtn" type="button">
                <i class="fas fa-tag"></i>
                <span>Tags</span>
                <span class="caret">▾</span>
              </button>
              <ul class="tag-dd-menu" id="tagDropdownMenu">
                ${renderTagsDropdown()}
              </ul>
            </div>
            <button type="button" class="tag-mode-btn" id="tagModeBtn" title="Switch between matching every selected tag and at least one">Match: <code>${tagMode.toUpperCase()}</code></button>
          </div>
          ${renderActiveFilters()}
          ${filterHtml}
          <div class="quick-filter-row" aria-label="Quick filters">
            <div class="quick-filter-group" role="group" aria-label="Progress filters">
              ${Object.keys(STATE_LABELS).filter(k => k !== 'unrated').map(k => `<button type="button" class="quick-filter-btn ${stateFilter === k ? 'active' : ''}" data-state-filter="${k}">${STATE_LABELS[k]}</button>`).join('')}
            </div>
            <label class="difficulty-filter-label">Level
              <select id="difficultyFilterSelect" class="difficulty-filter-select" aria-label="Filter by difficulty">
                ${[['all','All levels'],['unrated','Unrated'],['1-2','1–2'],['2-3','2–3'],['3-4','3–4'],['4-5','4–5'],['5-6','5–6'],['6-7','6–7'],['7-8','7–8'],['8-10','8–10']].map(([v,l]) => `<option value="${v}" ${difficultyFilter===v?'selected':''}>${l}</option>`).join('')}
              </select>
            </label>
            <span class="filter-result-count" id="filterResultCount"></span>
          </div>
          <div class="visibility-filter-container">${visibilityHtml}</div>
          <div class="id-filter-bar">
            <span class="id-filter-label"><i class="fas fa-magnifying-glass"></i> Filter ID</span>
            <input type="text" id="idFilterInput" class="id-filter-input" placeholder="e.g. 001, %001%, /^MO/" title="Plain text: contains match · %: any characters · /pattern/flags: regular expression" aria-label="Filter problem ID">
            <button class="btn btn-secondary" id="idFilterClearBtn">Clear</button>
          </div>
          <div id="paginationTopContainer">${pagHtml}</div>
          <div class="table-responsive">
            <table class="problems-table ${showTags ? 'show-tags' : ''}">
              <thead>
                <tr>
                  <th class="col-fav"></th>
                  <th class="col-id sortable" data-sort="id" role="button" tabindex="0" aria-sort="${sortAria('id')}" aria-label="Sort by ID">ID${sortIndicator('id')}</th>
                  <th class="col-name sortable" data-sort="name" role="button" tabindex="0" aria-sort="${sortAria('name')}" aria-label="Sort by name">Name${sortIndicator('name')}</th>
                  <th class="col-tags">Tags</th>
                  <th class="col-level sortable" data-sort="difficulty" role="button" tabindex="0" aria-sort="${sortAria('difficulty')}" aria-label="Sort by difficulty">Level${sortIndicator('difficulty')}</th>
                  <th class="col-solves sortable" data-sort="solves" role="button" tabindex="0" aria-sort="${sortAria('solves')}" aria-label="Sort by solves">Solves${sortIndicator('solves')}</th>
                </tr>
              </thead>
              <tbody id="problemsBody">${rowsHtml}</tbody>
            </table>
          </div>
          <div id="paginationContainer">${pagHtml}</div>
        </div>
      `;

      mainContainer.innerHTML = fullHtml;
      const idInput = document.getElementById('idFilterInput');
      if (idInput) {
        idInput.value = idFilterPattern;
        idInput.classList.toggle('is-invalid', idFilterInvalid);
        idInput.setAttribute('aria-invalid', idFilterInvalid ? 'true' : 'false');
      }
      const countEl = document.getElementById('filterResultCount');
      if (countEl) countEl.textContent = filteredProblems.length.toLocaleString() + ' problem' + (filteredProblems.length === 1 ? '' : 's');
      bindEvents();
      updateRefreshButtonState();
    }

    function renderSafely() {
      try {
        renderFullPage();
      } catch (err) {
        console.error('[problems-list] render failed:', err);
        if (mainContainer) {
          mainContainer.innerHTML = '<div class="updates-panel list-error-panel" role="alert"><h2>Problem list could not be displayed</h2><p>' + escapeHtml(String(err && err.message || err)) + '</p><button type="button" class="btn btn-primary" onclick="window.location.reload()">Reload</button></div>';
        }
      }
    }

    function showSkeleton() {
      const skeletonRows = renderSkeletonRows(30);
      const html = `
        <div class="updates-panel refreshing" style="padding:0.5rem;">
          <div class="updates-header">
            <h2>Loading Problem Set...</h2>
            <div></div>
          </div>
          <div class="tag-dd-row">
            <button class="tag-dd-btn" disabled>
              <i class="fas fa-tag"></i>
              <span>Tags</span>
              <span class="caret">▾</span>
            </button>
          </div>
          <div class="cat-grid">
            <div class="cat-col">
              <div class="cat-box">
                <div class="cat-heading">Loading...</div>
                <ul class="cat-list">
                  <li class="cat-item disabled"><span class="cat-text">—</span><span class="cat-badge">–</span></li>
                </ul>
              </div>
            </div>
          </div>
          <div id="paginationTopContainer"></div>
          <div class="table-responsive">
            <table class="problems-table">
              <thead>
                <tr>
                  <th class="col-fav"></th>
                  <th class="col-id sortable" data-sort="id" role="button" tabindex="0" aria-sort="${sortAria('id')}" aria-label="Sort by ID">ID${sortIndicator('id')}</th>
                  <th class="col-name sortable" data-sort="name" role="button" tabindex="0" aria-sort="${sortAria('name')}" aria-label="Sort by name">Name${sortIndicator('name')}</th>
                  <th class="col-tags">Tags</th>
                  <th class="col-level sortable" data-sort="difficulty" role="button" tabindex="0" aria-sort="${sortAria('difficulty')}" aria-label="Sort by difficulty">Level${sortIndicator('difficulty')}</th>
                  <th class="col-solves sortable" data-sort="solves" role="button" tabindex="0" aria-sort="${sortAria('solves')}" aria-label="Sort by solves">Solves${sortIndicator('solves')}</th>
                </tr>
              </thead>
              <tbody id="problemsBody">${skeletonRows}</tbody>
            </table>
          </div>
          <div id="paginationContainer"></div>
        </div>
      `;
      mainContainer.innerHTML = html;
    }

    // ========== 事件绑定 ==========
    function bindEvents() {
      document.querySelectorAll('.sortable').forEach(th => {
        if (th.dataset.listener) return;
        th.dataset.listener = 'true';
        const activateSort = () => {
          const field = th.dataset.sort;
          if (sortBy === field) sortOrder = sortOrder === 'asc' ? 'desc' : 'asc';
          else { sortBy = field; sortOrder = 'asc'; }
          currentPage = 1;
          applyFiltersAndSort();
          updateURL(true);
          renderSafely();
        };
        th.addEventListener('click', activateSort);
        th.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activateSort(); }
        });
      });
      document.querySelectorAll('.cat-item:not(.disabled)').forEach(item => {
        if (item.dataset.listener) return;
        item.dataset.listener = 'true';
        item.addEventListener('click', () => {
          const tag = item.dataset.tag;
          toggleTagWithExclusivity(tag);
          currentPage = 1;
          applyFiltersAndSort();
          updateURL(true);
          renderSafely();
        });
      });
            //  Tags dropdown 开关
      const tagDropdown = document.getElementById('tagDropdown');
      const tagDropdownBtn = document.getElementById('tagDropdownBtn');
      if (tagDropdownBtn && !tagDropdownBtn.dataset.listener) {
        tagDropdownBtn.dataset.listener = 'true';
        tagDropdownBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          tagDropdown.classList.toggle('open');
        });
      }

      //  document 层级：点击外部关闭（只绑一次）
      if (!window.__tagDropdownGlobalBound) {
        window.__tagDropdownGlobalBound = true;
        document.addEventListener('click', (e) => {
          const dd = document.getElementById('tagDropdown');
          if (dd && dd.classList.contains('open') && !dd.contains(e.target)) {
            dd.classList.remove('open');
          }
        });
      }

      //  dropdown 内 tag 点击 → 直接 apply filter
      document.querySelectorAll('.tag-dd-item:not(.empty)').forEach(item => {
        if (item.dataset.listener) return;
        item.dataset.listener = 'true';
        item.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const tag = item.dataset.tag;
          toggleTagWithExclusivity(tag);
          currentPage = 1;
          applyFiltersAndSort();
          updateURL(true);
          renderSafely();
          // 保持 dropdown 打开
          const dd = document.getElementById('tagDropdown');
          if (dd) dd.classList.add('open');
        });
      });

      const tagModeBtn = document.getElementById('tagModeBtn');
      if (tagModeBtn && !tagModeBtn.dataset.listener) {
        tagModeBtn.dataset.listener = 'true';
        tagModeBtn.addEventListener('click', () => {
          tagMode = tagMode === 'and' ? 'or' : 'and';
          currentPage = 1;
          applyFiltersAndSort(); updateURL(true); renderSafely();
        });
      }

      document.querySelectorAll('.quick-filter-btn').forEach(btn => {
        if (btn.dataset.listener) return;
        btn.dataset.listener = 'true';
        btn.addEventListener('click', () => {
          stateFilter = btn.dataset.stateFilter || 'all';
          if (stateFilter === 'unrated') { stateFilter = 'all'; difficultyFilter = 'unrated'; }
          currentPage = 1;
          applyFiltersAndSort(); updateURL(true); renderSafely();
        });
      });

      const difficultySelect = document.getElementById('difficultyFilterSelect');
      if (difficultySelect && !difficultySelect.dataset.listener) {
        difficultySelect.dataset.listener = 'true';
        difficultySelect.addEventListener('change', () => {
          difficultyFilter = difficultySelect.value || 'all';
          currentPage = 1;
          applyFiltersAndSort(); updateURL(true); renderSafely();
        });
      }

      const emptyClearBtn = document.getElementById('emptyClearFiltersBtn');
      if (emptyClearBtn && !emptyClearBtn.dataset.listener) {
        emptyClearBtn.dataset.listener = 'true';
        emptyClearBtn.addEventListener('click', clearAllFilters);
      }

      document.querySelectorAll('.pagination a').forEach(link => {
        if (link.dataset.listener) return;
        link.dataset.listener = 'true';
        link.addEventListener('click', (e) => {
          e.preventDefault();
          const href = link.getAttribute('href');
          if (!href) return;
          const page = parseInt(new URLSearchParams(href.substring(href.indexOf('?'))).get('page'));
          if (page && page !== currentPage) {
            currentPage = page;
            updateURL(true);
            renderSafely();
          }
        });
      });

      const randomBtn = document.getElementById('randomUnsolvedBtn');
      if (randomBtn && !randomBtn.dataset.listener) {
        randomBtn.dataset.listener = 'true';
        randomBtn.onclick = async () => {
          try {
            const problemCacheRaw = localStorage.getItem('problemListCache_full');
            if (!problemCacheRaw) {
              alert('Problem list not cached. Please refresh the page.');
              return;
            }
            const problemCache = JSON.parse(problemCacheRaw);
            if (!problemCache.problems || !Array.isArray(problemCache.problems)) {
              alert('Invalid problem cache.');
              return;
            }
            const allIds = problemCache.problems.map(p => p.id);

            const stateCacheRaw = localStorage.getItem('userStatesCache');
            let userStates = {};
            if (stateCacheRaw) {
              const stateCache = JSON.parse(stateCacheRaw);
              userStates = stateCache.states || {};
            }

            // 过滤未解决
            const unsolved = allIds.filter(id => userStates[id] !== 'passed');
            if (unsolved.length === 0) {
              alert('🎉 All problems solved!');
              return;
            }

            // 按前缀分组
            const PREFIXES = ['IP', 'HA', 'MO'];
            const buckets = {};
            PREFIXES.forEach(p => buckets[p] = []);
            for (const id of unsolved) {
              const m = String(id).match(/^([A-Za-z]+)/);
              if (!m) continue;
              const prefix = m[1].toUpperCase();
              if (buckets[prefix]) buckets[prefix].push(id);
            }

            const available = PREFIXES.filter(p => buckets[p].length > 0);
            if (available.length === 0) {
              alert('🎉 All problems solved!');
              return;
            }

            // 均匀选前缀 → 从该前缀池随机抽一道
            const chosenPrefix = available[Math.floor(Math.random() * available.length)];
            const pool = buckets[chosenPrefix];
            const randomId = pool[Math.floor(Math.random() * pool.length)];

            //  看 settings 开关决定是否播放动画
            const animEnabled = localStorage.getItem('randomAnimation') !== 'false';

            if (animEnabled) {
              // 禁用按钮防连点
              randomBtn.disabled = true;
              try {
                await playRandomAnimation(randomId);
              } catch (e) {
                console.warn('Animation failed:', e);
              }
              location.href = `/problems/${encodeURIComponent(randomId)}`;
              // 注意：跳转后本页卸载，不需要恢复按钮
            } else {
              location.href = `/problems/${encodeURIComponent(randomId)}`;
            }

          } catch (e) {
            console.error('Random unsolved error:', e);
            alert('Error selecting random problem. Please try again.');
          }
        };
      }

      const idInput = document.getElementById('idFilterInput');
      if (idInput && !idInput.dataset.listener) {
        idInput.dataset.listener = 'true';
        idInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); applyIdFilter(); }
        });
      }

      let idDebounceTimer = null;
      if (idInput && !idInput.dataset.debounceBound) {
        idInput.dataset.debounceBound = '1';
        idInput.addEventListener('input', () => {
          clearTimeout(idDebounceTimer);
          idDebounceTimer = setTimeout(() => {
            const inputNow = document.getElementById('idFilterInput');
            if (!inputNow) return;
            idFilterPattern = inputNow.value.trim();
            currentPage = 1;
            applyFiltersAndSort(); updateURL(true); renderSafely();
            const nextInput = document.getElementById('idFilterInput');
            if (nextInput) { nextInput.focus(); nextInput.setSelectionRange(nextInput.value.length, nextInput.value.length); }
          }, 180);
        });
      }

      const clearBtn = document.getElementById('idFilterClearBtn');
      if (clearBtn && !clearBtn.dataset.listener) {
        clearBtn.dataset.listener = 'true';
        clearBtn.addEventListener('click', () => {
          const input = document.getElementById('idFilterInput');
          if (input) input.value = '';
          idFilterPattern = '';
          currentPage = 1;
          applyFiltersAndSort();
          updateURL(true);
          renderSafely();
        });
      }

      const visBtn = document.getElementById('visibilityFilterBtn');
      if (visBtn && !visBtn.dataset.listener) {
        visBtn.dataset.listener = 'true';
        visBtn.addEventListener('click', () => {
          const modes = ['all', 'public', 'hidden'];
          let idx = modes.indexOf(visibilityFilter);
          idx = (idx + 1) % modes.length;
          visibilityFilter = modes[idx];
          currentPage = 1;
          applyFiltersAndSort();
          updateURL(true);
          renderSafely();
        });
      }

      const refreshBtn = document.getElementById('refreshProblemsBtn');
      if (refreshBtn && !refreshBtn.dataset.listener) {
        refreshBtn.dataset.listener = 'true';
        refreshBtn.addEventListener('click', async function() {
          if (this.disabled) return;
          startRefreshCooldown(30);
          const result = await refreshData();
          if (result && result.versionChanged) {
            const btn = this;
            const orig = btn.innerHTML;
            btn.innerHTML = '<i class="fas fa-check"></i>';
            setTimeout(() => { btn.innerHTML = orig; }, 800);
          }
        });
      }
            //  表格里的 tag 点击
      document.querySelectorAll('.tag.tag-clickable').forEach(el => {
        if (el.dataset.listener) return;
        el.dataset.listener = 'true';
        el.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();   // 防止触发 tr 的跳转
          const tag = el.dataset.tag;
          toggleTagWithExclusivity(tag);
          currentPage = 1;
          applyFiltersAndSort();
          updateURL(true);
          renderSafely();
        });
      });

      //  已应用 chip 的 × 移除
      document.querySelectorAll('.af-chip-remove').forEach(btn => {
        if (btn.dataset.listener) return;
        btn.dataset.listener = 'true';
        btn.addEventListener('click', (e) => {
          e.preventDefault(); e.stopPropagation();
          const kind = btn.dataset.kind;
          if (kind === 'tag') { activeTags.delete(btn.dataset.value); localStorage.setItem('problemFilterTags', JSON.stringify(Array.from(activeTags))); }
          else if (kind === 'difficulty') difficultyFilter = 'all';
          else if (kind === 'state') stateFilter = 'all';
          else if (kind === 'id') { idFilterPattern = ''; idFilterInvalid = false; }
          else if (kind === 'visibility') visibilityFilter = 'all';
          currentPage = 1;
          applyFiltersAndSort(); updateURL(true); renderSafely();
        });
      });

      //  Clear All
      const afClearAll = document.getElementById('afClearAll');
      if (afClearAll && !afClearAll.dataset.listener) {
        afClearAll.dataset.listener = 'true';
        afClearAll.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          clearAllTags();
        });
      }
    }

    // ========== 其他功能 ==========
    function applyIdFilter() {
      const input = document.getElementById('idFilterInput');
      if (!input) return;
      const raw = input.value.trim();
      idFilterPattern = raw;
      currentPage = 1;
      applyFiltersAndSort();
      updateURL(true);
      renderSafely();
    }

    function updateURL(push = false) {
      const params = new URLSearchParams();
      params.set('page', currentPage);
      if (sortBy !== 'id') params.set('sortBy', sortBy);
      if (sortOrder !== 'asc') params.set('order', sortOrder);
      if (activeTags.size > 0) params.set('tags', Array.from(activeTags).join(','));
      if (tagMode !== 'and') params.set('tagMode', tagMode);
      if (difficultyFilter !== 'all') params.set('difficulty', difficultyFilter);
      if (stateFilter !== 'all') params.set('state', stateFilter);
      if (idFilterPattern) params.set('idfilter', idFilterPattern);
      if (visibilityFilter !== 'all') params.set('visibility', visibilityFilter);
      const url = location.pathname + '?' + params.toString();
      if (push) window.history.pushState({ page: currentPage }, '', url);
      else window.history.replaceState({ page: currentPage }, '', url);
    }

    async function toggleFavorite(problemId, starCell) {
      const starIcon = starCell.querySelector('i');
      const reallyFav = starIcon.classList.contains('fas');
      if (reallyFav) {
        starIcon.classList.replace('fas', 'far');
        starIcon.style.color = '#aaa';
        window.favorites.delete(problemId);
        saveFavoritesToCache(window.favorites);
      } else {
        starIcon.classList.replace('far', 'fas');
        starIcon.style.color = '#f1c40f';
        window.favorites.add(problemId);
        saveFavoritesToCache(window.favorites);
      }
      try {
        const res = await apiCall('/api/users?action=favorite', 'POST', { problemId });
        if (res.success) {
          window.favorites = new Set(res.favorites);
          saveFavoritesToCache(window.favorites);
        } else {
          if (reallyFav) {
            window.favorites.add(problemId);
            starIcon.classList.replace('far', 'fas');
            starIcon.style.color = '#f1c40f';
          } else {
            window.favorites.delete(problemId);
            starIcon.classList.replace('fas', 'far');
            starIcon.style.color = '#aaa';
          }
          saveFavoritesToCache(window.favorites);
          alert('Error toggling favorite');
        }
      } catch (e) {
        if (reallyFav) {
          window.favorites.add(problemId);
          starIcon.classList.replace('far', 'fas');
          starIcon.style.color = '#f1c40f';
        } else {
          window.favorites.delete(problemId);
          starIcon.classList.replace('fas', 'far');
          starIcon.style.color = '#aaa';
        }
        saveFavoritesToCache(window.favorites);
        alert('Network error');
      }
    }

    // ========== 初始化 ==========
    async function init() {
      // ── 1. 解析 URL / localStorage 狀態（同步，瞬間完成）──
      const params = new URLSearchParams(window.location.search);
      sortBy = ['id','name','difficulty','solves'].includes(params.get('sortBy')) ? params.get('sortBy') : 'id';
      sortOrder = params.get('order') === 'desc' ? 'desc' : 'asc';
      activeTags = new Set((params.get('tags') || '').split(',').map(t => t.trim()).filter(Boolean));
      const urlContests = Array.from(activeTags).filter(t => CONTEST_TAGS.has(t));
      if (urlContests.length > 1) urlContests.slice(0, -1).forEach(t => activeTags.delete(t));
      tagMode = params.get('tagMode') === 'or' ? 'or' : 'and';
      difficultyFilter = params.get('difficulty') || 'all';
      if (!['all','unrated'].includes(difficultyFilter) && !/^(\d+)-(\d+)$/.test(difficultyFilter)) difficultyFilter = 'all';
      stateFilter = ['all','passed','failed','not_started','unsolved','bookmarked','unrated'].includes(params.get('state')) ? params.get('state') : 'all';
      idFilterPattern = params.has('idfilter') ? params.get('idfilter') : '';
      if (params.has('visibility')) {
        visibilityFilter = params.get('visibility');
        if (!['all', 'public', 'hidden'].includes(visibilityFilter)) visibilityFilter = 'all';
      } else {
        visibilityFilter = 'all';
      }
      currentPage = getPageFromURL();

      // ── 2. 嘗試從 localStorage 加載 ──
      const hasProblems = loadProblemsFromCache();
      const hasStates   = loadUserStatesFromCache();
      const hasFavs     = loadFavoritesFromCache();

      if (hasProblems && hasStates && hasFavs) {
        //  有完整緩存 → 立即渲染（毫秒級），後台靜默刷新
        applyFiltersAndSort();
        renderSafely();
        checkVersionAndRefresh();
      } else {
        //  無緩存 → problems.html 已經顯示 shell，並行拉數據
        const [, preload] = await Promise.all([
          fetchAllProblems(),
          apiCall('/api/users?action=preload').catch(e => {
            console.warn('[init] preload failed:', e.message);
            return null;
          }),
        ]);

        if (preload && preload.success) {
          userStates = preload.states || {};
          window.favorites = new Set(preload.favorites || []);
          saveUserStatesToCache(userStates);
          saveFavoritesToCache(window.favorites);
        }

        applyFiltersAndSort();
        renderSafely();
      }

      // ── 3. 恢復滾動位置 ──
      const savedScroll = sessionStorage.getItem('problemListScroll');
      if (savedScroll) {
        window.scrollTo(0, parseInt(savedScroll));
        sessionStorage.removeItem('problemListScroll');
      }
    }

//  有緩存時，後台檢查版本並靜默刷新
async function checkVersionAndRefresh() {
  try {
    const [verRes, preload] = await Promise.all([
      apiCall('/api/problem?checkVersion=1').catch(() => null),
      apiCall('/api/users?action=preload').catch(() => null),
    ]);

    if (preload && preload.success) {
      userStates = preload.states || {};
      window.favorites = new Set(preload.favorites || []);
      saveUserStatesToCache(userStates);
      saveFavoritesToCache(window.favorites);
    }

    let dataChanged = false;

    if (verRes && verRes.success) {
      const newVersion = String(verRes.version);
      const cachedVersion = localStorage.getItem('problemListVersion');
      if (cachedVersion !== newVersion) {
        await fetchAllProblems(newVersion);
        dataChanged = true;
      }
    }

    if (dataChanged || (preload && preload.success)) {
      applyFiltersAndSort();
      renderSafely();
    }
  } catch (e) {
    console.warn('[init] background refresh failed:', e);
  }
}

    window.toggleFavorite = toggleFavorite;
    window.addEventListener('popstate', init);
    init();
  })();