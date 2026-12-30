// pd-solution.js —— 题目页的「题解」面板 + Hints 区
//
// 题解：
//   - 只有 AC 过的题才有 Solution 这一栏（tab 由 pd-script.js 渲染）
//   - 每篇题解发一次扣 10,000 token（后端扣，前端只负责提示）
//   - 点赞每人每篇一次、不能取消；被赞的作者每天结算 +1,000
// Hints：
//   - 管理员在题目里配好提示和价格，未解锁只显示价格
(function () {
  'use strict';

  const m = location.pathname.match(/^\/problems\/([^/]+)$/);
  if (!m) return;
  const problemId = decodeURIComponent(m[1]);
  const PD_SOLUTION_BUILD = '2026-10-31c';   // 换版时改这里，方便在控制台确认缓存

  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString('en-US');
  const when = (t) => {
    try { return new Date(t).toLocaleString('zh-HK', { timeZone: 'Asia/Hong_Kong' }); }
    catch { return ''; }
  };

  let solutions = [];
  let meta = { postCost: 10000, likeReward: 1000 };
  let loaded = false;
  let busy = false;

  // 文字 → 安全的 HTML（保留换行），交给 KaTeX 渲染公式
  function toHtml(text) {
    return esc(text).replace(/\n/g, '<br>');
  }

  function renderMath(el) {
    if (typeof renderMathInElement !== 'function' || !el) return;
    try {
      renderMathInElement(el, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '\\[', right: '\\]', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false },
        ],
        throwOnError: false,
      });
    } catch (e) { /* 渲染失败不影响阅读 */ }
  }

  // ───────── 题解面板 ─────────

  async function activate() {
    if (loaded) return;
    loaded = true;
    await loadSolutions();
  }

  async function loadSolutions() {
    const pane = document.getElementById('solutionPane');
    if (!pane) return;
    pane.innerHTML = '<div class="solution-loading"><span class="spinner"></span> Loading solutions…</div>';
    try {
      const data = await apiCall('/api/solution?problemId=' + encodeURIComponent(problemId));
      if (!data.success) throw new Error(data.message || 'Failed to load solutions');
      solutions = data.solutions || [];
      if (data.postCost) meta.postCost = data.postCost;
      if (data.likeReward) meta.likeReward = data.likeReward;
      render();
    } catch (e) {
      pane.innerHTML = '<div class="solution-empty"><i class="fas fa-lock"></i> ' + esc(e.message || 'Failed to load solutions') + '</div>';
    }
  }

  // 作者：头像 + 可点开的用户名（跳到个人主页）
  function avatarHtml(s) {
    const initial = esc(String(s.displayName || s.username || '?').trim().charAt(0).toUpperCase() || '?');
    const href = '/users/' + encodeURIComponent(s.username || '');
    const name = esc(s.displayName || s.username);
    const mine = s.mine ? ' <em>(you)</em>' : '';
    const avatar = s.pfp
      ? '<img class="solution-avatar" src="' + esc(s.pfp) + '" alt="" loading="lazy" ' +
        'onerror="this.style.display=\'none\';var f=this.nextElementSibling;if(f)f.style.display=\'inline-flex\';">' +
        '<span class="solution-avatar solution-avatar-fb" style="display:none">' + initial + '</span>'
      : '<span class="solution-avatar solution-avatar-fb">' + initial + '</span>';

    return '<a class="solution-user" href="' + href + '" target="_blank" rel="noopener" title="' + esc(s.username || '') + '">' +
      avatar + '<span class="solution-name">' + name + '</span>' + mine + '</a>';
  }

  // 题解附图存私有仓库：内容里的 <img src="/api/solution-image?..."> 先摘掉 src，
  // 再带自己的 token fetch 成 blob → objectURL 显示（同 hint 图的做法）。
  async function hydrateSolutionImages(root) {
    if (!root) return;
    const imgs = [...root.querySelectorAll('.solution-content img[src^="/api/solution-image?"]')];
    await Promise.all(imgs.map(async (im) => {
      const src = im.getAttribute('src');
      im.removeAttribute('src');
      try {
        const token = (window.getToken && window.getToken()) || localStorage.getItem('auth_token') || '';
        const res = await fetch(src, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const objUrl = URL.createObjectURL(await res.blob());
        im.addEventListener('load', () => setTimeout(() => URL.revokeObjectURL(objUrl), 30_000), { once: true });
        im.src = objUrl;
      } catch (e) {
        console.warn('[solution-image]', e);
      }
    }));
  }

  function render() {
    const pane = document.getElementById('solutionPane');
    if (!pane) return;

    const cards = solutions.length
      ? solutions.map((s) => {
          const canLike = !s.mine && !s.liked;
          const heart = s.liked ? 'fas' : 'far';
          return (
            '<div class="solution-card">' +
              '<div class="solution-card-head">' +
                avatarHtml(s) +
                '<span class="solution-meta">' + when(s.createdAt) + '</span>' +
              '</div>' +
              '<div class="solution-content">' + s.content + '</div>' +
              '<div class="solution-card-actions">' +
                '<button class="sol-like ' + (s.liked ? 'liked' : '') + '" data-id="' + esc(s._id) + '"' + (canLike ? '' : ' disabled') + '>' +
                  '<i class="' + heart + ' fa-heart"></i> <span>' + fmt(s.likes) + '</span>' +
                '</button>' +
              '</div>' +
            '</div>'
          );
        }).join('')
      : '<div class="solution-empty"><i class="fas fa-feather-pointed"></i> No solutions yet — be the first to write one.</div>';

    pane.innerHTML =
      '<div class="solution-head">' +
        '<div class="solution-title"><i class="fas fa-book-open"></i> Solutions <span class="solution-count">' + solutions.length + '</span></div>' +
        '<button class="solution-write-btn" id="solWriteBtn"><i class="fas fa-pen"></i> Write a solution · ' + fmt(meta.postCost) + ' tokens</button>' +
      '</div>' +
      '<div class="solution-editor" id="solEditor" hidden>' +
        '<textarea id="solInput" class="solution-input" spellcheck="false" placeholder="Write your solution here… LaTeX with $...$ is supported.&#10;&#10;Line breaks are kept as typed."></textarea>' +
        '<div class="solution-preview-wrap">' +
          '<div class="solution-preview-label"><i class="fas fa-eye"></i> Preview <span class="solution-preview-status" id="solPreviewStatus"></span></div>' +
          '<div class="solution-preview" id="solPreview"><span class="solution-preview-empty">Nothing to preview yet…</span></div>' +
        '</div>' +
        '<div class="solution-editor-actions">' +
          '<span class="solution-cost"><i class="fas fa-coins"></i> ' + fmt(meta.postCost) + ' tokens will be charged</span>' +
          '<button class="solution-cancel" id="solCancelBtn">Cancel</button>' +
          '<button class="solution-publish" id="solPublishBtn">Publish</button>' +
        '</div>' +
      '</div>' +
      '<div class="solution-list" id="solutionList">' + cards + '</div>';

    renderMath(document.getElementById('solutionList'));
    hydrateSolutionImages(document.getElementById('solutionList'));

    // 编辑器一渲染出来就绑好输入监听：不依赖用户点「Write」，
    // 避免编辑器因为样式原因提前可见、用户直接输字却没人接收。
    const editorInput = document.getElementById('solInput');
    if (editorInput) {
      bindEditor(editorInput);
      try { editorInput.value = localStorage.getItem('sol_draft_' + problemId) || ''; } catch {}
      renderPreview(editorInput.value);
    }

    const writeBtn = document.getElementById('solWriteBtn');
    if (writeBtn) writeBtn.addEventListener('click', openEditor);
    const cancelBtn = document.getElementById('solCancelBtn');
    if (cancelBtn) cancelBtn.addEventListener('click', closeEditor);
    const publishBtn = document.getElementById('solPublishBtn');
    if (publishBtn) publishBtn.addEventListener('click', publish);

    document.querySelectorAll('#solutionList .sol-like:not([disabled])').forEach((btn) => {
      btn.addEventListener('click', () => likeSolution(btn.dataset.id, btn));
    });
  }

  function openEditor() {
    const editor = document.getElementById('solEditor');
    if (!editor) return;
    editor.hidden = false;
    const input = document.getElementById('solInput');
    if (!input) return;

    try { input.value = localStorage.getItem('sol_draft_' + problemId) || ''; } catch {}
    input.focus();

    bindEditor(input);

    // 保险丝：每 400ms 对一次值。万一 input 事件没挂上（DOM 被重建、浏览器怪癖），
    // 也能保证预览跟着内容走，不会出现「写了字但预览空白」。
    if (_editorWatch) clearInterval(_editorWatch);
    _watchLast = input.value;
    _editorWatch = setInterval(() => {
      const el = document.getElementById('solInput');
      if (!el) return;
      if (el.value !== _watchLast) {
        _watchLast = el.value;
        try { localStorage.setItem('sol_draft_' + problemId, el.value); } catch {}
        renderPreview(el.value);
      }
    }, 400);

    renderPreview(input.value);
  }

  function closeEditor() {
    const editor = document.getElementById('solEditor');
    if (editor) editor.hidden = true;
    if (_editorWatch) { clearInterval(_editorWatch); _editorWatch = null; }
  }

  // 只绑一次；多事件覆盖（输入法、粘贴、拖放）
  function bindEditor(input) {
    if (!input || input.dataset.solBound === '1') return;
    input.dataset.solBound = '1';
    input.addEventListener('input', onInput);
    input.addEventListener('keyup', onInput);
    input.addEventListener('change', onInput);
    input.addEventListener('paste', () => setTimeout(onInput, 0));
    input.addEventListener('drop', () => setTimeout(onInput, 0));
  }

  let _previewTimer = null;
  let _editorWatch = null;
  let _watchLast = null;
  let _katexWaits = 0;

  function onInput() {
    const input = document.getElementById('solInput');
    if (!input) return;

    try { localStorage.setItem('sol_draft_' + problemId, input.value); } catch {}

    clearTimeout(_previewTimer);
    _previewTimer = setTimeout(() => renderPreview(input.value), 150);
  }

  // 把文本拆成「普通文字 / 行内公式 / 行间公式」，方便逐段渲染并定位错误
  function splitMath(text) {
    const out = [];
    // 行内 $...$ 故意允许跨行：学生经常把一条长公式折成两行写，
    // 以前那种写法会整段不渲染，看起来就像预览坏了。
    const re = /\$\$([\s\S]+?)\$\$|\$([^$]{1,4000}?)\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)/g;
    let last = 0;
    let m;
    while ((m = re.exec(text))) {
      if (m.index > last) out.push({ type: 'text', value: text.slice(last, m.index) });
      const raw = m[0];
      if (m[1] !== undefined) out.push({ type: 'display', value: m[1], raw });
      else if (m[2] !== undefined) out.push({ type: 'inline', value: m[2], raw });
      else if (m[3] !== undefined) out.push({ type: 'display', value: m[3], raw });
      else out.push({ type: 'inline', value: m[4], raw });
      last = re.lastIndex;
    }
    if (last < text.length) out.push({ type: 'text', value: text.slice(last) });
    return out;
  }

  // 预览：逐段用 KaTeX 渲染，出错的那一段标红显示，状态栏告诉学生错在哪
  function renderPreview(text) {
    const preview = document.getElementById('solPreview');
    const status = document.getElementById('solPreviewStatus');
    if (!preview) return;

    if (!text || !text.trim()) {
      preview.innerHTML = '<span class="solution-preview-empty">Nothing to preview yet…</span>';
      if (status) status.innerHTML = '';
      return;
    }

    const katexReady = !!window.katex && typeof window.katex.renderToString === 'function';

    // 关键：先把纯文本铺上去。KaTeX 没加载好（CDN 慢/被挡）时，
    // 学生至少看得到自己写了什么，而不是一片 "Nothing to preview yet"。
    if (!katexReady) {
      preview.innerHTML = esc(text).replace(/\n/g, '<br>');
      if (_katexWaits < 15) {
        _katexWaits++;
        if (status) status.innerHTML = '<span class="st-wait"><i class="fas fa-spinner fa-spin"></i> loading maths…</span>';
        setTimeout(() => renderPreview(text), 400);
      } else if (status) {
        status.innerHTML = '<span class="st-bad">⚠ maths renderer not loaded — showing plain text</span>';
      }
      return;
    }

    _katexWaits = 0;

    let errors = 0;
    let formulas = 0;

    const html = splitMath(text).map((part) => {
      if (part.type === 'text') return esc(part.value).replace(/\n/g, '<br>');
      formulas++;
      try {
        return window.katex.renderToString(part.value, {
          displayMode: part.type === 'display',
          throwOnError: true,
          strict: false,
          output: 'html',
        });
      } catch (err) {
        errors++;
        return '<span class="solution-latex-err" title="' +
          esc(err && err.message ? err.message : 'LaTeX error') + '">' +
          esc(part.raw) + ' <i class="fas fa-triangle-exclamation"></i></span>';
      }
    }).join('');

    preview.innerHTML = html;

    const dollarCount = (text.match(/\$/g) || []).length;

    if (errors) {
      status.innerHTML = '<span class="st-bad"><i class="fas fa-circle-exclamation"></i> ' +
        errors + ' formula' + (errors > 1 ? 's' : '') + ' failed</span>';
    } else if (dollarCount % 2 === 1) {
      status.innerHTML = '<span class="st-bad"><i class="fas fa-circle-exclamation"></i> unclosed $ — formula not rendered</span>';
    } else if (formulas > 0) {
      status.innerHTML = '<span class="st-ok"><i class="fas fa-check"></i> rendered · ' + formulas + ' formula' + (formulas > 1 ? 's' : '') + '</span>';
    } else {
      status.innerHTML = '<span class="st-ok"><i class="fas fa-check"></i> rendered</span>';
    }
  }

  async function publish() {
    if (busy) return;
    const input = document.getElementById('solInput');
    const btn = document.getElementById('solPublishBtn');
    if (!input) return;

    const raw = input.value.trim();
    if (raw.length < 10) return alert('Solution is too short (min 10 characters)');

    busy = true;
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Publishing…'; }

    try {
      const res = await apiCall('/api/solution', 'POST', { problemId, content: raw });
      if (!res.success) throw new Error(res.message || 'Failed to publish');

      if (res.tokens && window.updateTopbarTokens) {
        window.updateTopbarTokens(res.tokens.daily, res.tokens.global);
      }
      try { localStorage.removeItem('sol_draft_' + problemId); } catch {}

      solutions.unshift(res.solution);
      input.value = '';
      if (window.DSHUI) DSHUI.toast('Solution published', 'ok');
      render();
    } catch (e) {
      alert(e.message || 'Failed to publish');
      if (btn) { btn.disabled = false; btn.innerHTML = 'Publish'; }
    } finally {
      busy = false;
    }
  }

  async function likeSolution(id, btn) {
    if (busy) return;
    busy = true;
    btn.disabled = true;
    try {
      const res = await apiCall('/api/solution', 'POST', { action: 'like', solutionId: id });
      if (!res.success) throw new Error(res.message || 'Failed to like');

      const sol = solutions.find((s) => String(s._id) === String(id));
      if (sol) { sol.liked = true; sol.likes = res.likes; }
      btn.classList.add('liked');
      const icon = btn.querySelector('i');
      if (icon) icon.className = 'fas fa-heart';
      const num = btn.querySelector('span');
      if (num) num.textContent = fmt(res.likes);
      btn.disabled = true;
      if (window.DSHUI) DSHUI.toast('Liked · author earns ' + fmt(meta.likeReward) + ' tokens daily', 'ok');
    } catch (e) {
      alert(e.message || 'Failed to like');
      btn.disabled = false;
    } finally {
      busy = false;
    }
  }

  // ───────── Hints 区 ─────────

  async function loadHints() {
    const sec = document.getElementById('hintsSection');
    const settled = () => {
      if (window.PD && typeof window.PD.notifyHintsSettled === 'function') {
        try { window.PD.notifyHintsSettled(); } catch (e) {}
      }
    };
    if (!sec) { settled(); return; }
    if (sec.dataset.loaded === '1') return;
    sec.dataset.loaded = '1';

    try {
      const data = await apiCall('/api/hint?problemId=' + encodeURIComponent(problemId));
      if (!data.success) return;
      const hints = Array.isArray(data.hints) ? data.hints : [];

      // 題面仍在排版時先不要插 Hints：否則題面揭曉 / 變高會把已顯示的 Hints 推下去。
      if (window.PD && typeof window.PD.whenStatementReady === 'function') {
        try { await window.PD.whenStatementReady(); } catch (e) {}
      }

      // 每道题都保留 Hints 区域（位于题面与作答区之间）；没有提示的题给明确的空状态。
      sec.style.display = '';
      sec.innerHTML =
        '<div class="hints-head"><i class="fas fa-lightbulb"></i> Hints' +
          (hints.length ? '<span class="hints-count">' + hints.length + '</span>' : '') + '</div>' +
        (hints.length
          ? '<div class="hints-list">' + hints.map((h, i) => renderHint(h, i)).join('') + '</div>'
          : '<div class="hints-empty"><i class="far fa-lightbulb" aria-hidden="true"></i> No hints for this problem yet.</div>');
      if (!hints.length) return;

      renderMath(sec);
      const figures = hydrateFigures(sec);        // 已经解锁过的 hint，进来就把图取好
      sec.querySelectorAll('.hint-buy').forEach((btn) => {
        btn.addEventListener('click', () => buyHint(btn.dataset.id, btn));
      });
      // 討論區在 Hints 下方；等提示圖也落定（最多等 5 秒）才通知 settled。
      await Promise.race([figures, new Promise((resolve) => setTimeout(resolve, 5000))]);
    } catch (e) {
      console.warn('[hints]', e);
    } finally {
      settled();
    }
  }

  function renderHint(h, i) {
    const label = 'Hint ' + (i + 1);
    if (h.purchased) {
      return (
        '<div class="hint-card unlocked" data-hint="' + esc(h.id) + '">' +
          '<div class="hint-head"><span class="hint-label">' + label + '</span><span class="hint-state">Unlocked</span></div>' +
          (h.content ? '<div class="hint-content">' + h.content + '</div>' : '') +
          (h.hasImage ? '<div class="hint-figure" data-hint="' + esc(h.id) + '"></div>' : '') +
        '</div>'
      );
    }
    // AC 过这道题 → 免费
    const free = h.freeForYou === true || h.price === 0;
    const what = h.hasImage ? (h.content ? 'diagram and note' : 'diagram') : 'hint';
    return (
      '<div class="hint-card locked" data-id="' + esc(h.id) + '">' +
        '<div class="hint-head"><span class="hint-label">' + label + '</span>' +
          '<span class="hint-price"><i class="fas fa-coins"></i> ' + (free ? 'Free' : fmt(h.price)) + '</span></div>' +
        '<div class="hint-locked"><i class="fas fa-' + (h.hasImage ? 'image' : 'lock') + '"></i> ' +
          (free ? 'Free for you — you have solved this problem.' : 'Unlock this ' + what + ' to see it.') +
        '</div>' +
        '<button class="hint-buy" data-id="' + esc(h.id) + '">' +
          (free ? 'Reveal · Free' : 'Unlock · ' + fmt(h.price) + ' tokens') +
        '</button>' +
      '</div>'
    );
  }

  // 提示图走 /api/hint-image：带自己的 token 取，拿到的是 blob，
  // 在页面里用 objectURL 显示。URL 既不在 DOM 里留仓库地址，也不能分享给别人。
  async function loadHintFigure(host, hintId) {
    if (!host || host.dataset.loaded === '1') return;
    host.dataset.loaded = '1';
    host.innerHTML = '<span class="hint-figure-loading"><i class="fas fa-spinner fa-spin"></i> Loading figure…</span>';

    const token = (window.getToken && window.getToken()) || localStorage.getItem('auth_token') || '';
    const url = '/api/hint-image?problemId=' + encodeURIComponent(problemId)
      + '&hintId=' + encodeURIComponent(hintId);

    try {
      const res = await fetch(url, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
      if (!res.ok) throw new Error(res.status === 403 ? 'Hint not unlocked' : 'Figure unavailable');

      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const img = document.createElement('img');
      img.className = 'hint-figure-img';
      img.alt = 'Hint diagram';
      img.loading = 'lazy';
      img.src = objUrl;
      // 图很小，但 objectURL 要显式回收，否则每翻一页都留一份内存
      img.addEventListener('load', () => setTimeout(() => URL.revokeObjectURL(objUrl), 30_000), { once: true });
      host.innerHTML = '';
      host.appendChild(img);
    } catch (e) {
      host.dataset.loaded = '';
      host.innerHTML = '<span class="hint-figure-error"><i class="fas fa-triangle-exclamation"></i> '
        + esc(e.message || 'Could not load figure') + '</span>';
    }
  }

  function hydrateFigures(root) {
    const tasks = [];
    (root || document).querySelectorAll('.hint-figure[data-hint]').forEach((el) => {
      tasks.push(loadHintFigure(el, el.dataset.hint));
    });
    return Promise.allSettled(tasks);
  }

  async function buyHint(hintId, btn) {
    btn.disabled = true;
    const old = btn.innerHTML;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
    try {
      const res = await apiCall('/api/hint', 'POST', { problemId, hintId });
      if (!res.success) throw new Error(res.message || 'Failed to unlock');

      const card = btn.closest('.hint-card');
      if (card) {
        card.classList.remove('locked');
        card.classList.add('unlocked');
        const priceEl = card.querySelector('.hint-price');
        if (priceEl) priceEl.textContent = 'Unlocked';
        const locked = card.querySelector('.hint-locked');
        if (locked) locked.remove();
        const body = document.createElement('div');
        body.className = 'hint-content';
        if (res.content) body.innerHTML = res.content;
        if (res.content) card.appendChild(body);
        renderMath(body);

        // 这条 hint 带图：解锁后立刻去取（取图的鉴权靠刚才写下的购买记录）
        if (res.hasImage) {
          let fig = card.querySelector('.hint-figure');
          if (!fig) {
            fig = document.createElement('div');
            fig.className = 'hint-figure';
            fig.dataset.hint = hintId;
            card.appendChild(fig);
          }
          loadHintFigure(fig, hintId);
        }

        btn.remove();
      }
      // 扣费后立刻刷新顶栏余额，避免买了 hint 还显示旧数字。
      try {
        const tok = await apiCall('/api/token');
        if (tok && tok.success && typeof window.updateTopbarTokens === 'function') window.updateTopbarTokens(tok.daily, tok.global);
      } catch (e) {}
      if (window.DSHUI) DSHUI.toast(res.already ? 'Already unlocked' : 'Hint unlocked', 'ok');
    } catch (e) {
      alert(e.message || 'Failed to unlock');
      btn.disabled = false;
      btn.innerHTML = old;
    }
  }

  // ───────── 启动 ─────────
  let _hintsBooted = false;
  function startHintsOnce() {
    if (_hintsBooted) return;
    _hintsBooted = true;
    loadHints();
  }
  function boot() {
    // 快取命中時 pd-script 已同步建好整個頁面；否則等它建好 hintsSection 時發出的事件。
    if (document.getElementById('hintsSection')) { startHintsOnce(); return; }
    document.addEventListener('pd:page-rendered', function onRendered() {
      if (!document.getElementById('hintsSection')) return;
      document.removeEventListener('pd:page-rendered', onRendered);
      startHintsOnce();
    });
    // 舊頁面若沒有觸發事件，仍保留低頻輪詢兜底。
    let tries = 0;
    const timer = setInterval(() => {
      tries++;
      if (document.getElementById('hintsSection')) { clearInterval(timer); startHintsOnce(); }
      else if (tries > 60) clearInterval(timer);
    }, 250);
  }

  window.PDSolution = { activate, reload: loadSolutions, build: PD_SOLUTION_BUILD };
  try { console.log('[pd-solution] build', PD_SOLUTION_BUILD); } catch (e) {}
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();