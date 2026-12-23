(function () {
    'use strict';
    if (!isLoggedIn()) { window.location.href = '/index.html'; return; }

    const mainContainer = document.getElementById('mainContent');
    let userStates = {};
    let bookmarks = [];
    let sortBy = 'id';
    let sortOrder = 'asc';

    function escapeHtml(s) { return ((window.DSHUI && window.DSHUI.esc) || function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]; }); })(s); }

    // Same soft-break rule as the full problem list, e.g. CHSMLA2614 -> CHSMLA / 2614.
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

    function sortIndicator(field) {
        const active = sortBy === field;
        const icon = active ? (sortOrder === 'asc' ? 'fa-sort-up' : 'fa-sort-down') : 'fa-sort';
        return ' <i class="fas ' + icon + ' sort-ind' + (active ? ' active' : '') + '" aria-hidden="true"></i>';
    }

    function difficultyInfo(prob) {
        const rawDiff = prob.difficulty;
        const hasDiff = rawDiff !== null && rawDiff !== undefined && rawDiff !== '' && Number.isFinite(Number(rawDiff));
        if (!hasDiff) return { display: '—', cls: '', style: '' };
        const diff = Number(rawDiff);
        if (diff === 0) return { display: '∞', cls: '', style: '' };
        const display = diff.toFixed(2);
        let style = '', cls = '';
        if (diff >= 1 && diff < 2) {
            style = 'background-color:hsl(0,0%,85%)!important;color:#000000!important;border-radius:4px;padding:0 6px;';
        } else if (diff >= 2 && diff < 3) {
            const t = (diff - 2) / 1; const lightness = 70 - t * 35;
            style = 'background-color:hsl(120,60%,' + lightness + '%)!important;color:#ffffff!important;border-radius:4px;padding:0 6px;';
        } else if (diff >= 3 && diff < 4) {
            const t = (diff - 3) / 1; const lightness = 65 - t * 30;
            style = 'background-color:hsl(210,70%,' + lightness + '%)!important;color:#ffffff!important;border-radius:4px;padding:0 6px;';
        } else if (diff >= 4 && diff < 5) {
            const t = (diff - 4) / 1; const lightness = 65 - t * 30;
            style = 'background-color:hsl(280,60%,' + lightness + '%)!important;color:#ffffff!important;border-radius:4px;padding:0 6px;';
        } else if (diff >= 5 && diff < 6) {
            const t = (diff - 5) / 1; const lightness = 70 - t * 30;
            style = 'background-color:hsl(45,80%,' + lightness + '%)!important;color:#000000!important;border-radius:4px;padding:0 6px;';
        } else if (diff >= 6 && diff < 7) {
            const t = (diff - 6) / 1; const lightness = 60 - t * 25;
            style = 'background-color:hsl(0,70%,' + lightness + '%)!important;color:#ffffff!important;border-radius:4px;padding:0 6px;';
        } else if (diff >= 7) {
            const badge = highDifficultyBadge(diff);
            cls = badge.extraClass; style = badge.style;
        } else {
            cls = 'chaos'; style = 'color:#ffffff!important;border-radius:4px;padding:0 6px;';
        }
        return { display, cls, style };
    }

    function compareBookmarks(a, b) {
        let valA, valB;
        if (sortBy === 'difficulty') {
            valA = a.difficulty || 0; valB = b.difficulty || 0;
        } else if (sortBy === 'solves') {
            valA = a.solves || 0; valB = b.solves || 0;
        } else if (sortBy === 'name') {
            const cmp = String(a.name || a.id || '').localeCompare(String(b.name || b.id || ''), undefined, { numeric: true, sensitivity: 'base' });
            return sortOrder === 'asc' ? cmp : -cmp;
        } else {
            const idA = String(a.id), idB = String(b.id);
            const regex = /^([A-Za-z]*)(\d+)$/;
            const matchA = idA.match(regex), matchB = idB.match(regex);
            if (matchA && matchB) {
                const prefixA = matchA[1].toLowerCase(), prefixB = matchB[1].toLowerCase();
                if (prefixA !== prefixB) return sortOrder === 'asc' ? prefixA.localeCompare(prefixB) : prefixB.localeCompare(prefixA);
                return sortOrder === 'asc' ? parseInt(matchA[2], 10) - parseInt(matchB[2], 10) : parseInt(matchB[2], 10) - parseInt(matchA[2], 10);
            }
            if (idA < idB) return sortOrder === 'asc' ? -1 : 1;
            if (idA > idB) return sortOrder === 'asc' ? 1 : -1;
            return 0;
        }
        return sortOrder === 'asc' ? valA - valB : valB - valA;
    }

    async function loadData() {
        try {
            const statsRes = await apiCall('/api/users?action=stats');
            if (statsRes.success) userStates = statsRes.states || {};
            const favRes = await apiCall('/api/users?action=favorites');
            if (favRes.success && favRes.favorites && favRes.favorites.length > 0) {
                const idsParam = favRes.favorites.join(',');
                const problemsRes = await apiCall('/api/problem?ids=' + encodeURIComponent(idsParam));
                bookmarks = (problemsRes.success && problemsRes.problems) ? problemsRes.problems : [];
            } else {
                bookmarks = [];
            }
        } catch (err) {
            userStates = {};
            bookmarks = [];
        }
    }

    async function unfavorite(problemId, btn) {
        if (btn) btn.disabled = true;
        try {
            const res = await apiCall('/api/users?action=favorite', 'POST', { problemId });
            if (res.success) {
                bookmarks = bookmarks.filter(p => p.id !== problemId);
                renderTable();
            } else if (btn) { btn.disabled = false; }
        } catch (e) {
            if (btn) btn.disabled = false;
            if (window.DSHUI && DSHUI.toast) DSHUI.toast('Could not remove bookmark', 'err');
        }
    }

    function renderEmpty() {
        document.title = 'Bookmarked Problems - WYK Maths Team';
        mainContainer.innerHTML = '<div class="bookmark-shell bookmark-empty">' +
            '<div class="bookmark-empty-icon"><i class="far fa-bookmark"></i></div>' +
            '<h2>No bookmarked problems yet</h2>' +
            '<p>Tap the star on any problem to keep it here for quick access.</p>' +
            '<a href="/problems" class="bookmark-back bookmark-cta"><i class="fas fa-arrow-left"></i> Browse Problem Set</a>' +
        '</div>';
    }

    function renderTable() {
        if (!bookmarks || bookmarks.length === 0) { renderEmpty(); return; }
        bookmarks.sort(compareBookmarks);
        const count = bookmarks.length;
        document.title = 'Bookmarked Problems (' + count + ') - WYK Maths Team';
        let rows = '';
        bookmarks.forEach(prob => {
            const state = userStates[prob.id] || 'not_started';
            const rowClass = state === 'failed' ? 'state-failed' : (state === 'passed' ? 'state-passed' : 'state-not_started');
            const statusIcon = state === 'passed' ? ' <i class="fas fa-check-circle fa-green" title="Solved"></i>' : (state === 'failed' ? ' <i class="fas fa-times-circle fa-red" title="Attempted"></i>' : '');
            const diff = difficultyInfo(prob);
            const tagsHtml = (prob.tags || []).map(t => '<span class="tag">' + escapeHtml(t) + '</span>').join('');
            rows += '<tr class="problem-row bookmark-row ' + rowClass + '" data-id="' + escapeHtml(prob.id) + '">' +
                '<td class="col-fav star-cell"><button type="button" class="bookmark-star-btn" data-id="' + escapeHtml(prob.id) + '" title="Remove bookmark" aria-label="Remove bookmark ' + escapeHtml(prob.id) + '"><i class="fas fa-star"></i></button></td>' +
                '<td class="col-id">' + wrapProblemId(prob.id) + '</td>' +
                '<td class="col-name">' + escapeHtml(prob.name) + statusIcon + '</td>' +
                '<td class="col-tags"><div class="tags-container">' + tagsHtml + '</div></td>' +
                '<td class="col-level difficulty-cell ' + diff.cls + '" style="' + diff.style + '">' + diff.display + '</td>' +
                '<td class="col-solves">' + (prob.solves || 0) + '</td>' +
            '</tr>';
        });
        mainContainer.innerHTML = '<div class="bookmark-shell">' +
            '<div class="bookmark-header">' +
                '<div>' +
                    '<div class="bookmark-kicker"><i class="fas fa-bookmark"></i> Saved for later</div>' +
                    '<div class="bookmark-title-row"><h2 class="bookmark-title">Bookmarked Problems</h2><span class="bookmark-count">' + count + ' saved</span></div>' +
                '</div>' +
                '<a href="/problems" class="bookmark-back"><i class="fas fa-arrow-left"></i> Problem Set</a>' +
            '</div>' +
            '<div class="table-responsive bookmark-table-wrap">' +
                '<table class="problems-table show-tags bookmark-table"><thead><tr>' +
                    '<th class="col-fav"></th>' +
                    '<th class="col-id sortable" data-sort="id" aria-label="Sort by ID">ID ' + sortIndicator('id') + '</th>' +
                    '<th class="col-name sortable" data-sort="name" aria-label="Sort by name">Name ' + sortIndicator('name') + '</th>' +
                    '<th class="col-tags">Tags</th>' +
                    '<th class="col-level sortable" data-sort="difficulty" aria-label="Sort by difficulty">Level ' + sortIndicator('difficulty') + '</th>' +
                    '<th class="col-solves sortable" data-sort="solves" aria-label="Sort by solves">Solves ' + sortIndicator('solves') + '</th>' +
                '</tr></thead><tbody>' + rows + '</tbody></table>' +
            '</div>' +
        '</div>';

        mainContainer.querySelectorAll('.bookmark-row').forEach(row => {
            row.addEventListener('click', () => { window.location.href = '/problems/' + encodeURIComponent(row.dataset.id); });
        });
        mainContainer.querySelectorAll('.bookmark-star-btn').forEach(btn => {
            btn.addEventListener('click', (e) => { e.stopPropagation(); unfavorite(btn.dataset.id, btn); });
        });
        mainContainer.querySelectorAll('.bookmark-table th.sortable').forEach(th => {
            th.addEventListener('click', (e) => {
                e.stopPropagation();
                const field = th.getAttribute('data-sort');
                if (sortBy === field) sortOrder = sortOrder === 'asc' ? 'desc' : 'asc';
                else { sortBy = field; sortOrder = 'asc'; }
                renderTable();
            });
        });
    }

    (async function init() {
        await loadData();
        renderTable();
    })();
})();
