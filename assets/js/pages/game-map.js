// assets/js/pages/game-map.js — 关卡树视图（/game#HA / #MO）
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var COL = 210, ROW = 132, PAD_X = 120, PAD_Y = 130;

  var state = { track: null, map: null, states: {}, rating: 0, stars: {} };

  // 统一的数学渲染入口：题面、元件、提示都走这里
  function renderMath(node) {
    if (!node || typeof window.renderMathInElement !== 'function') return;
    try {
      window.renderMathInElement(node, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '$', right: '$', display: false },
          { left: '\\(', right: '\\)', display: false },
          { left: '\\[', right: '\\]', display: true },
        ],
        throwOnError: false,
        ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code'],
      });
    } catch (e) { /* 渲染失败不影响正文 */ }
  }
  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function starCount(n) { return n > 0 ? Math.min(3, Math.ceil(n / 3)) : 0; }

  // 本关进度只看「在游戏里重做过」的题：以前做过也要再做一次
  function isCleared(pid) { return (state.cleared || []).indexOf(pid) >= 0; }

  function markCleared(pid) {
    if (state.cleared.indexOf(pid) < 0) state.cleared.push(pid);
    var tk = '';
    try { tk = localStorage.getItem('auth_token') || ''; } catch (e) {}
    if (!tk) return;
    fetch('/api/game-progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk },
      credentials: 'include',
      body: JSON.stringify({ track: state.track, pid: pid }),
    }).catch(function () {});
  }

  // 星数 = 3 × ceil(完成数 / 3)，上限 3
  function earnedStars(node) {
    var total = (node.problems || []).length;
    if (!total) return 0;
    var solved = (node.problems || []).filter(isCleared).length;
    if (!solved) return 0;
    if (solved >= total) return 3;
    return Math.min(3, Math.ceil(3 * solved / total));
  }

  function isSolvedAny(id) { return (state.stars[id] || 0) > 0; }

  function nodeUnlocked(node, incoming) {
    if (!incoming.length) return true;
    return incoming.some(function (from) { return isSolvedAny(from); });
  }

  // ── defs：石台材质 ────────────────────────────────
  function defs(svg) {
    var d = el('defs', {}, svg);
    var stoneFace = el('radialGradient', { id: 'stoneFace', cx: '.42', cy: '.32', r: '.78' }, d);
    [['0%', '#8b93a6'], ['38%', '#5d6577'], ['72%', '#3a4152'], ['100%', '#232936']]
      .forEach(function (s) { el('stop', { offset: s[0], 'stop-color': s[1] }, stoneFace); });
    var stoneTop = el('radialGradient', { id: 'stoneTop', cx: '.45', cy: '.35', r: '.75' }, d);
    [['0%', '#b4bccb'], ['45%', '#7d879a'], ['100%', '#4a5265']]
      .forEach(function (s) { el('stop', { offset: s[0], 'stop-color': s[1] }, stoneTop); });
    var brass = el('linearGradient', { id: 'brass', x1: '.15', y1: '0', x2: '.85', y2: '1' }, d);
    [['0%', '#f7e2a8'], ['22%', '#c9a24a'], ['48%', '#8a6a22'], ['72%', '#d8b562'], ['100%', '#6f5318']]
      .forEach(function (s) { el('stop', { offset: s[0], 'stop-color': s[1] }, brass); });
    var steel = el('linearGradient', { id: 'steel', x1: '.1', y1: '0', x2: '.9', y2: '1' }, d);
    [['0%', '#dfe7f2'], ['26%', '#8e9bb0'], ['52%', '#4c5769'], ['78%', '#9aa7bb'], ['100%', '#333c4c']]
      .forEach(function (s) { el('stop', { offset: s[0], 'stop-color': s[1] }, steel); });

    var glow = el('filter', { id: 'glow', x: '-60%', y: '-60%', width: '220%', height: '220%' }, d);
    el('feGaussianBlur', { stdDeviation: '6', result: 'b' }, glow);
    var m = el('feMerge', {}, glow);
    el('feMergeNode', { in: 'b' }, m);
    el('feMergeNode', { in: 'SourceGraphic' }, m);

    var inset = el('filter', { id: 'inset', x: '-30%', y: '-30%', width: '160%', height: '160%' }, d);
    el('feOffset', { dx: '0', dy: '3', in: 'SourceAlpha', result: 'off' }, inset);
    el('feGaussianBlur', { stdDeviation: '4', in: 'off', result: 'blur' }, inset);
    el('feComposite', { in: 'blur', in2: 'SourceAlpha', operator: 'out', result: 'ring' }, inset);
    el('feColorMatrix', { in: 'ring', type: 'matrix', values: '0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 .55 0', result: 'shadow' }, inset);
    el('feComposite', { in: 'shadow', in2: 'SourceAlpha', operator: 'in', result: 'inner' }, inset);
    var mi = el('feMerge', {}, inset);
    el('feMergeNode', { in: 'SourceGraphic' }, mi);
    el('feMergeNode', { in: 'inner' }, mi);

    var fogGrad = el('radialGradient', { id: 'fog', cx: '.5', cy: '.5', r: '.5' }, d);
    el('stop', { offset: '30%', 'stop-color': '#0a0e18', 'stop-opacity': '.55' }, fogGrad);
    el('stop', { offset: '100%', 'stop-color': '#0a0e18', 'stop-opacity': '.96' }, fogGrad);
  }

  // ── 单个石台 ──────────────────────────────────────
  function drawNode(g, node, x, y, info) {
    var st = info.state; // available | perfect | locked
    var num = node.title || '';

    el('ellipse', { cx: 0, cy: 40, rx: 44, ry: 9, fill: '#000', opacity: st === 'perfect' ? '.35' : '.45', filter: 'url(#glow)' }, g);

    el('circle', { cx: 0, cy: 0, r: 44, fill: st === 'perfect' ? 'url(#brass)' : 'url(#steel)', opacity: st === 'locked' ? '.35' : '1' }, g);
    el('circle', { cx: 0, cy: 0, r: 44, fill: 'none', stroke: '#1a1f2b', 'stroke-width': 1.5, opacity: '.6' }, g);

    el('circle', { cx: 0, cy: -1, r: 37, fill: 'url(#stoneFace)', opacity: st === 'locked' ? '.4' : '1' }, g);
    el('circle', { cx: 0, cy: -1, r: 37, fill: 'url(#stoneTop)', opacity: st === 'perfect' ? '.5' : '.35' }, g);

    el('circle', { cx: 0, cy: -1, r: 30, fill: st === 'perfect' ? '#1a1408' : '#151a24', filter: 'url(#inset)' }, g);
    el('circle', { cx: 0, cy: -1, r: 30, fill: 'none', stroke: st === 'locked' ? '#5a6478' : 'url(#brass)', 'stroke-width': 2.4 }, g);

    if (node.type === 'chest') {
      var chest = el('g', { transform: 'translate(0,-2)' }, g);
      el('rect', { x: -13, y: -6, width: 26, height: 17, rx: 3, fill: '#7a5a1e', stroke: '#d8b562', 'stroke-width': 1.5 }, chest);
      el('path', { d: 'M-13,-6 Q0,-18 13,-6', fill: 'none', stroke: '#d8b562', 'stroke-width': 1.5 }, chest);
    } else if (node.type === 'check') {
      el('path', { d: 'M-10,0 l7,7 15,-16', fill: 'none', stroke: st === 'locked' ? '#5a6478' : '#9ff0c4', 'stroke-width': 3.4, 'stroke-linecap': 'round' }, g);
    } else {
      el('text', {
        x: 0, y: 7, 'text-anchor': 'middle', 'font-family': 'Georgia, serif',
        'font-size': 22, 'font-weight': 700,
        fill: st === 'locked' ? '#7d88a8' : (st === 'perfect' ? '#fff7e0' : '#f0f4ff'),
      }, g).textContent = num;
    }

    // 三星：固定 3 个槽位，按已得星数点亮
    if (node.type === 'problem') {
      var sg = el('g', { transform: 'translate(0,-58)' }, g);
      var span = 17;
      for (var i = 0; i < 3; i++) {
        var cx = (i - 1) * span;
        var on = i < info.earned;
        el('path', {
          class: 'st-star',
          'data-on': on ? '1' : '0',
          transform: 'translate(' + cx + ',0) scale(.62)',
          d: 'M0,-9 L2.6,-2.8 9,-2.2 4.2,1.9 5.6,8.2 0,4.8 -5.6,8.2 -4.2,1.9 -9,-2.2 -2.6,-2.8 Z',
          fill: on ? '#fbbf24' : '#2a3142',
          stroke: on ? '#7c5a0a' : '#4b5568',
          'stroke-width': 1,
        }, sg);
      }
    }

    // 黑雾 + rating 锁
    if (info.fogged) {
      el('circle', { cx: 0, cy: 0, r: 62, fill: 'url(#fog)' }, g);
      el('text', { x: 0, y: 62, 'text-anchor': 'middle', 'font-size': 11, fill: '#9aa6c8', 'font-family': 'Segoe UI, sans-serif' }, g)
        .textContent = 'Rating ' + node.rating;
      return;
    }

    if (st === 'locked') g.setAttribute('opacity', '.55');
  }

  // ── 整张图 ────────────────────────────────────────
  function render() {
    var svg = document.getElementById('stMapSvg');
    var scroll = document.getElementById('stMapScroll');
    if (!svg || !state.map) return;

    while (svg.firstChild) svg.removeChild(svg.firstChild);
    state.stars = {};

    var chapters = state.map.chapters || [];
    var maxCol = 0, minRow = 0, maxRow = 0;
    chapters.forEach(function (ch) {
      (ch.nodes || []).forEach(function (n) {
        maxCol = Math.max(maxCol, n.col);
        minRow = Math.min(minRow, n.row);
        maxRow = Math.max(maxRow, n.row);
      });
    });

    var W = PAD_X * 2 + maxCol * COL + 120;
    var H = PAD_Y * 2 + (maxRow - minRow) * ROW + 80;
    svg.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svg.setAttribute('width', W);
    svg.setAttribute('height', H);
    defs(svg);

    var gEdges = el('g', { class: 'st-edges' }, svg);
    var gNodes = el('g', { class: 'st-nodes' }, svg);

    chapters.forEach(function (ch, ci) {
      var nodeById = {};
      (ch.nodes || []).forEach(function (n) { nodeById[n.id] = n; });
      var incoming = {};
      (ch.edges || []).forEach(function (e) {
        (incoming[e[1]] = incoming[e[1]] || []).push(e[0]);
      });

      // 先算星级，解锁判断要用
      (ch.nodes || []).filter(function (n) { return n.type !== 'chest'; }).forEach(function (n) {
        state.stars[n.id] = n.type === 'problem' ? earnedStars(n) : (n.type === 'chest' ? 1 : 1);
      });

      var pos = function (n) {
        return {
          x: PAD_X + n.col * COL,
          y: PAD_Y + (n.row - minRow) * ROW + (ci ? 0 : 0),
        };
      };

      // 边
      (ch.edges || []).forEach(function (e) {
        var a = nodeById[e[0]], b = nodeById[e[1]];
        if (!a || !b) return;
        var pa = pos(a), pb = pos(b);
        el('line', {
          x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y,
          stroke: isSolvedAny(e[0]) ? 'rgba(120, 230, 255, .55)' : 'rgba(120, 145, 200, .18)',
          'stroke-width': isSolvedAny(e[0]) ? 2.4 : 1.6,
          'stroke-dasharray': isSolvedAny(e[0]) ? 'none' : '5 7',
        }, gEdges);
      });

      // 节点
      (ch.nodes || []).forEach(function (n) {
        var p = pos(n);
        var unlocked = nodeUnlocked(n, incoming[n.id] || []);
        var fogged = !!(n.rating && state.rating < n.rating);
        var earned = state.stars[n.id] || 0;
        var maxStars = n.type === 'problem' ? 3 : 1;
    var st = fogged ? 'locked' : (!unlocked ? 'locked' : (earned >= maxStars && earned > 0 ? 'perfect' : 'available'));

        var g = el('g', {
          transform: 'translate(' + p.x + ',' + p.y + ')',
          class: 'st-node st-node-' + st + (fogged ? ' st-node-fog' : ''),
          'data-id': n.id, tabindex: 0, role: 'button',
        }, gNodes);

        drawNode(g, n, 0, 0, { state: st, earned: earned, fogged: fogged });

        g.addEventListener('click', function () { activate(n, unlocked, fogged); });
        g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') activate(n, unlocked, fogged); });
      });
    });

    if (scroll) scroll.scrollLeft = 0;
  }

  function activate(node, unlocked, fogged) {
    var tip = document.getElementById('stMapTip');
    if (fogged) { toast('Rating ' + node.rating + ' required'); return; }
    if (!unlocked) { toast('Clear a previous node first'); return; }
    if (node.type === 'check') { toast(node.text || 'Confirmed'); return; }
    if (node.type === 'chest') { toast('Chest'); return; }
    if (node.problems && node.problems.length) openDisc(node);
  }

  var toastTimer = null;
  function toast(msg) {
    var t = document.getElementById('stMapTip');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('is-on'); }, 2200);
  }

  // ── 打开 / 关闭 ───────────────────────────────────
  function openTrack(track, portalEl) {
    var flood = document.getElementById('stFlood');
    var stage = document.getElementById('stStage');
    var mapView = document.getElementById('stMap');
    if (!flood || !mapView) return;

    var r = portalEl ? portalEl.getBoundingClientRect() : null;
    var cx = r ? (r.left + r.width / 2) : window.innerWidth / 2;
    var cy = r ? (r.top + r.height / 2) : window.innerHeight / 2;
    var vw = document.documentElement.clientWidth || window.innerWidth;
    var vh = document.documentElement.clientHeight || window.innerHeight;

    // 圆心到四角的最远距离 → 基础圆直径 10px，所以要放大的倍数
    var dx = Math.max(cx, vw - cx);
    var dy = Math.max(cy, vh - cy);
    var radius = Math.sqrt(dx * dx + dy * dy) + 60;
    var scale = Math.ceil((radius * 2) / 10);

    flood.style.background = track === 'MO' ? 'var(--sg-mo)' : 'var(--sg-ha)';
    flood.style.setProperty('--fx', cx + 'px');
    flood.style.setProperty('--fy', cy + 'px');
    flood.style.setProperty('--fs', scale);
    flood.hidden = false;
    flood.classList.remove('is-out');
    void flood.offsetWidth;
    flood.classList.add('is-run');

    // ① 铺满 → ② 切视图（此时颜色层仍不透明）→ ③ 淡出露出地图
    setTimeout(function () {
      if (stage) stage.hidden = true;
      mapView.hidden = false;
      mapView.setAttribute('data-track', track);
      document.getElementById('stGame').classList.add('is-map');
      location.hash = '#' + track;
      load(track);
    }, 330);

    setTimeout(function () { flood.classList.add('is-out'); }, 380);

    setTimeout(function () {
      flood.classList.remove('is-run', 'is-out');
      flood.hidden = true;
    }, 900);
  }

  function onBack() { closeTrack(); }

  function closeTrack() {
    var mapView = document.getElementById('stMap');
    var stage = document.getElementById('stStage');
    if (mapView) mapView.hidden = true;
    if (stage) stage.hidden = false;
    document.getElementById('stGame').classList.remove('is-map');
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    state.track = null;
  }

  // ── 数据 ──────────────────────────────────────────
  function load(track) {
    state.track = track;
    document.getElementById('stMapTitle').textContent = track;
    fetch('/api/game-map?track=' + encodeURIComponent(track), { credentials: 'include' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        state.map = data;
        var chap = (data.chapters || [])[0];
        var label = document.getElementById('stMapChapter');
        if (label) label.textContent = chap ? chap.title : '';
        return loadUser();
      })
      .catch(function () { toast('Map failed to load'); });
  }

  function statesFromProfile(p) {
    var out = {};
    (p && p.attempted || []).forEach(function (a) {
      if (a && a.id) out[a.id] = a.state;
    });
    return out;
  }

  function loadUser() {
    var tk = '';
    try { tk = localStorage.getItem('auth_token') || ''; } catch (e) {}
    if (!tk) { state.cleared = []; state.claimed = []; state.chests = []; render(); updateProgress(); return Promise.resolve(); }
    return fetch('/api/game-progress?track=' + encodeURIComponent(state.track), {
      headers: { Authorization: 'Bearer ' + tk }, credentials: 'include',
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        state.cleared = (d && d.cleared) || [];
        state.claimed = (d && d.claimed) || [];
        state.chests = (d && d.chests) || [];
        state.stars = d && d.stars || 0;
      })
      .catch(function () { state.cleared = []; state.claimed = []; state.chests = []; })
      .then(function () { render(); updateProgress(); });
  }

  // 资料后到（fetch 慢于地图）时补一次渲染
  function onProfile(p) {
    // rating 来自个人资料：黑雾节点的门槛判定要用它。
    // 之前这里空着，state.rating 永远是 0，所以多高的 rating 都开不了门槛节点。
    if (!p || typeof p.rating !== 'number' || !isFinite(p.rating)) return;
    var r = Math.round(p.rating);
    if (r === state.rating) return;
    state.rating = r;
    if (state.map) { render(); updateProgress(); }
  }

  function updateProgress() {
    var bar = document.getElementById('stMapBar');
    if (!bar || !state.map) return;
    var chap = (state.map.chapters || [])[0];
    if (!chap) return;
    var total = 0, got = 0;
    (chap.nodes || []).forEach(function (n) {
      if (n.type !== 'problem') return;
      if (!(n.problems || []).length) return;
      total += 3;                       // 每个石盘封顶 3 星
      got += state.stars[n.id] || 0;
    });
    bar.style.setProperty('--p', total ? (got / total) : 0);
    var box = document.getElementById('stChestRow');
    if (!box) return;
    box.innerHTML = '';
    (state.chests || []).forEach(function (c) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'st-chest' + (c.ready ? ' is-ready' : '') + ((state.claimed || []).indexOf(c.id) >= 0 ? ' is-claimed' : '');
      btn.title = c.at + ' stars → ' + c.tokens + ' token';
      btn.innerHTML = '<i class="fa-solid fa-box"></i><em>' + c.at + '★</em>';
      btn.addEventListener('click', function () { claimChest(c); });
      box.appendChild(btn);
    });
    var totalRow = document.getElementById('stStarCount');
    if (totalRow) totalRow.textContent = got + ' / ' + total + ' ★';
  }

    var backBtn = document.getElementById('stMapBack');
  if (backBtn) backBtn.addEventListener('click', onBack);

    function claimChest(c) {
    var tk = '';
    try { tk = localStorage.getItem('auth_token') || ''; } catch (e) {}
    if (!tk) { toast('Sign in to open'); return; }
    if ((state.claimed || []).indexOf(c.id) >= 0) { toast('Already opened'); return; }
    if (!c.ready) { toast('Need ' + c.at + ' stars'); return; }
    fetch('/api/game-progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk },
      credentials: 'include',
      body: JSON.stringify({ action: 'claim', track: state.track, chapterId: (state.map.chapters[0] || {}).id, chestId: c.id }),
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d.success) { toast(d.message || 'Cannot open'); return; }
        state.claimed = d.claimed || state.claimed.concat([c.id]);
        toast('+' + d.tokens + ' token');
        loadUser();
      })
      .catch(function () { toast('Open failed'); });
  }

  // ══════════ 石盘圆盘 ══════════
  var discNode = null;

  function openDisc(node) {
    discNode = node;
    var disc = document.getElementById('stDisc');
    if (!disc) return;
    disc.hidden = false;
    document.getElementById('stDiscName').textContent = 'Stone ' + (node.title || '');
    var list = node.problems || [];
    var done = list.filter(isCleared).length;
    document.getElementById('stDiscSub').textContent = done + ' / ' + list.length + ' cleared';
    disc.classList.toggle('is-complete', list.length > 0 && done === list.length);
    drawDisc(list);
  }

  function drawDisc(list) {
    var svg = document.getElementById('stDiscSvg');
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var defsG = el('defs', {}, svg);
    var grad = el('linearGradient', { id: 'riverGrad', x1: '0', y1: '0', x2: '1', y2: '1' }, defsG);
    el('stop', { offset: '0%', 'stop-color': '#4fd1ff' }, grad);
    el('stop', { offset: '55%', 'stop-color': '#a78bfa' }, grad);
    el('stop', { offset: '100%', 'stop-color': '#ffb648' }, grad);

    el('circle', { cx: 0, cy: 0, r: 210, class: 'st-disc-ring2' }, svg);
    el('circle', { cx: 0, cy: 0, r: 170, class: 'st-star-river' }, svg);
    el('circle', { cx: 0, cy: 0, r: 96, class: 'st-disc-inner', fill: 'rgba(10,14,26,.9)', stroke: 'rgba(126,148,214,.25)' }, svg);

    var n = list.length || 1;
    list.forEach(function (pid, i) {
      var ang = (i / n) * Math.PI * 2 - Math.PI / 2;
      var x = Math.cos(ang) * 170, y = Math.sin(ang) * 170;
      var done = isCleared(pid);
      var g = el('g', { transform: 'translate(' + x + ',' + y + ')', class: 'st-problem' + (done ? ' st-problem-solved' : ''), 'data-i': i }, svg);
      var r = 26;
      el('circle', { cx: 0, cy: 0, r: r, fill: done ? 'rgba(251,191,36,.9)' : 'rgba(38,46,68,.95)',
        stroke: done ? '#7c5a0a' : 'rgba(126,148,214,.5)', 'stroke-width': 2 }, g);
      var t = el('text', { x: 0, y: 1, fill: done ? '#1a1408' : '#c9d4ee' }, g);
      t.textContent = String(i + 1);
      g.addEventListener('click', function () {
        g.style.setProperty('--px', x + 'px');
        g.style.setProperty('--py', y + 'px');
        g.classList.add('st-problem-to-center');
        setTimeout(function () { openProblem(pid, i, g); }, 380);
      });
    });
  }

  // ══════════ 答题 ══════════
  var currentPid = null, currentMarker = null;
  var GAME_LOAD_AT = Date.now();

  function openProblem(pid, index, marker) {
    currentPid = pid; currentMarker = marker || null;
    var modal = document.getElementById('stModal');
    var body = document.getElementById('stModalBody');
    document.getElementById('stModalTitle').textContent = 'Problem ' + (index + 1);
    document.getElementById('stModalMsg').textContent = '';
    document.getElementById('stModalMsg').className = 'st-modal-msg';
    var input = document.getElementById('stAnswer');
    input.value = ''; input.disabled = false;
    body.innerHTML = '<p class="st-modal-msg">Loading…</p>';
    modal.hidden = false;
    buildModes(pid, input);
    setTimeout(function () { input.focus(); }, 30);

    var req = (window.API && window.API.get)
      ? window.API.get('/api/problem?id=' + encodeURIComponent(pid))
      : fetch('/api/problem?id=' + encodeURIComponent(pid), { credentials: 'include' }).then(function (r) { return r.ok ? r.json() : null; });
    req
      .then(function (d) { return d; })
      .then(function (d) {
        var p = (d && (d.problem || d.data || d)) || {};
        var statement = p.statement || p.content || '';
        body.innerHTML = statement || '<p class="st-modal-msg is-bad">Statement unavailable.</p>';
        renderMath(document.querySelector('.st-modal-card') || body);
        applyChainGate(pid);
      })
      .catch(function () { body.innerHTML = '<p class="st-modal-msg is-bad">Failed to load.</p>'; });
  }

  function closeModal() {
    document.getElementById('stModal').hidden = true;
    currentPid = null;
  }

  var currentMode = 'text';

  function buildModes(pid, input) {
    var tabs = document.getElementById('stModeTabs');
    var stepsBox = document.getElementById('stStepsBox');
    if (!tabs || !stepsBox) return;
    currentMode = 'text';
    tabs.querySelectorAll('button').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.mode === 'text');
      b.onclick = function () {
        currentMode = b.dataset.mode;
        tabs.querySelectorAll('button').forEach(function (x) { x.classList.toggle('is-on', x === b); });
        var isSteps = currentMode === 'steps';
        stepsBox.hidden = !isSteps;
        input.hidden = isSteps;
        if (isSteps) stepsBox.focus(); else input.focus();
      };
    });
    stepsBox.hidden = true;
    input.hidden = false;
    stepsBox.value = '';
    stepsBox.placeholder = 'Write your steps, one per line…';
  }

  function submitSteps(text) {
    var msg = document.getElementById('stModalMsg');
    var tk = '';
    try { tk = localStorage.getItem('auth_token') || ''; } catch (e) {}
    if (!tk) { msg.textContent = 'Sign in to submit.'; msg.className = 'st-modal-msg is-bad'; return; }
    msg.textContent = 'Grading steps…'; msg.className = 'st-modal-msg';
    document.getElementById('stSubmit').disabled = true;
    fetch('/api/steps-grade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', Authorization: 'Bearer ' + tk },
      credentials: 'include',
      body: JSON.stringify({ problemId: currentPid, steps: text }),
    })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        document.getElementById('stSubmit').disabled = false;
        // 与主站 applyGradeResponse 同口径：看 status，不看布尔猜测
        if (!d || d.success === false || d.status === 'error') {
          msg.textContent = (d && d.message) || 'AI error — please retry';
          msg.className = 'st-modal-msg is-bad';
          return;
        }
        if (d.status !== 'done') {
          msg.textContent = (d && d.message) || 'Grading did not return a result — please try again';
          msg.className = 'st-modal-msg is-bad';
          return;
        }
        var res = d.result || {};
        var score = Number(res.score);
        var accepted = res.correct === true || (isFinite(score) && Math.round(score) >= 100);
        if (accepted) { onPassed(); return; }
        var shown = isFinite(score) ? Math.max(0, Math.min(100, Math.round(score))) : null;
        msg.textContent = shown === null ? 'Not accepted' : (shown === 0 ? 'Wrong Answer (0)' : 'Partial Score (' + shown + ')' + (res.comment ? ' — ' + res.comment : ''));
        msg.className = 'st-modal-msg is-bad';
      })
      .catch(function () {
        document.getElementById('stSubmit').disabled = false;
        msg.textContent = 'Grading failed'; msg.className = 'st-modal-msg is-bad';
      });
  }

  function onPassed() {
    var msg = document.getElementById('stModalMsg');
    markCleared(currentPid);
    msg.textContent = 'Correct'; msg.className = 'st-modal-msg is-good';
    var marker = currentMarker;
    setTimeout(function () {
      closeModal();
      if (marker) { marker.classList.add('st-problem-crack'); }
      setTimeout(function () {
        var node = discNode;
        var disc = document.getElementById('stDisc');
        if (disc && !disc.hidden && node) {
          var list = node.problems || [];
          document.getElementById('stDiscSub').textContent = list.filter(isCleared).length + ' / ' + list.length + ' cleared';
          disc.classList.toggle('is-complete', list.length > 0 && list.every(isCleared));
          drawDisc(list);
        }
        render();
      }, 560);
    }, 320);
  }

  // ── 链式题（MO{年}FI{序}）：1-2-3-4 一段、5-6-7-8 一段，段内后题依赖前题 ──
  var chainState = {};

  function chainCacheKey(pid) { return 'st_prev_ans:' + pid; }

  function setSubmitEnabled(on) {
    var btn = document.getElementById('stSubmit');
    if (btn) { btn.disabled = !on; btn.classList.toggle('is-locked', !on); }
    var input = document.getElementById('stAnswer');
    var steps = document.getElementById('stStepsBox');
    if (input) input.disabled = !on;
    if (steps) steps.disabled = !on;
  }

  function clearChainNotes() {
    var bodyEl = document.getElementById('stModalBody');
    if (!bodyEl) return;
    bodyEl.querySelectorAll('.st-chain-answer, .st-chain-note').forEach(function (n) { n.remove(); });
  }

  function setChainNote(text, cls) {
    var bodyEl = document.getElementById('stModalBody');
    if (!bodyEl) return null;
    var p = document.createElement('p');
    p.className = cls;
    p.textContent = text;
    bodyEl.appendChild(p);
    renderMath(p);
    return p;
  }

  // localStorage 只用于「立刻显示」，是否解锁一律以服务端 userstats 为准
  function applyChainGate(pid) {
    chainState[pid] = { locked: false };
    clearChainNotes();
    setSubmitEnabled(true);

    var cached = '';
    try { cached = localStorage.getItem(chainCacheKey(pid)) || ''; } catch (e) {}
    if (cached) setChainNote('The previous answer: ' + cached + ', you may use it as a reference in this question', 'st-chain-answer is-hint');

    var tk = '';
    try { tk = localStorage.getItem('auth_token') || ''; } catch (e) {}
    if (!tk) return;

    fetch('/api/chain-prev?id=' + encodeURIComponent(pid), {
      headers: { Authorization: 'Bearer ' + tk },
      credentials: 'include',
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || d.success !== true || !d.hasPrev) return;

        if (!d.solved) {
          chainState[pid].locked = true;
          try { localStorage.removeItem(chainCacheKey(pid)); } catch (e) {}
          clearChainNotes();
          setChainNote('Locked — this question continues from ' + d.prevId + '. Finish that part first.', 'st-chain-note');
          var msg = document.getElementById('stModalMsg');
          if (msg) { msg.textContent = 'Solve ' + d.prevId + ' first.'; msg.className = 'st-modal-msg is-bad'; }
          setSubmitEnabled(false);
          return;
        }

        if (d.answer != null && String(d.answer) !== '') {
          try { localStorage.setItem(chainCacheKey(pid), String(d.answer)); } catch (e) {}
          clearChainNotes();
          setChainNote('The previous answer: ' + d.answer + ', you may use it as a reference in this question', 'st-chain-answer');
        } else {
          clearChainNotes();
        }
      })
      .catch(function () { /* 接口不可用时放行，服务端 /api/submit 仍会拦 */ });
  }

  function submitAnswer() {
    if (!currentPid) return;
    var cs = chainState[currentPid];
    if (cs && cs.locked) {
      var lm = document.getElementById('stModalMsg');
      if (lm) { lm.textContent = 'Locked: finish the previous part first.'; lm.className = 'st-modal-msg is-bad'; }
      return;
    }
    var stepsBox = document.getElementById('stStepsBox');
    if (currentMode === 'steps') {
      var stepsText = (stepsBox && stepsBox.value || '').trim();
      if (!stepsText) { var m0 = document.getElementById('stModalMsg'); m0.textContent = 'Write your steps.'; m0.className = 'st-modal-msg is-bad'; return; }
      submitSteps(stepsText);
      return;
    }
    var answer = document.getElementById('stAnswer').value.trim();
    var msg = document.getElementById('stModalMsg');
    if (!answer) { msg.textContent = 'Enter an answer.'; msg.className = 'st-modal-msg is-bad'; return; }
    var tk = '';
    try { tk = localStorage.getItem('auth_token') || ''; } catch (e) {}
    if (!tk) { msg.textContent = 'Sign in to submit.'; msg.className = 'st-modal-msg is-bad'; return; }
    msg.textContent = 'Judging…'; msg.className = 'st-modal-msg';
    document.getElementById('stSubmit').disabled = true;

    fetch('/api/submit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tk },
      credentials: 'include',
      body: JSON.stringify({ problemId: currentPid, answer: answer, type: 'text', image: '', pageDwellMs: Date.now() - GAME_LOAD_AT }),
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        document.getElementById('stSubmit').disabled = false;
        var d = res.d || {};
        var passed = d.correct === true || d.passed === true || d.result === 'AC' ||
                     d.status === 'AC' || d.status === 'passed' || d.status === 'accepted';
        if (passed) {
          onPassed();
        } else {
          msg.textContent = (res.ok ? (d.message || 'Not correct') : (d.message || 'Submit failed'));
          msg.className = 'st-modal-msg is-bad';
        }
      })
      .catch(function (e) {
        document.getElementById('stSubmit').disabled = false;
        msg.textContent = 'Submit failed';
        msg.className = 'st-modal-msg is-bad';
      });
  }

  var modalEl = document.getElementById('stModal');
  if (modalEl) {
    document.getElementById('stModalX').addEventListener('click', closeModal);
    document.getElementById('stSubmit').addEventListener('click', submitAnswer);
    document.getElementById('stAnswer').addEventListener('keydown', function (e) { if (e.key === 'Enter') submitAnswer(); });
    modalEl.addEventListener('click', function (e) { if (e.target === modalEl) closeModal(); });
  }
  var discBack = document.getElementById('stDiscBack');
  if (discBack) discBack.addEventListener('click', function () {
    document.getElementById('stDisc').hidden = true;
    render();
  });

  window.STMap = { open: openTrack, close: closeTrack, render: render, onProfile: onProfile, state: state };
})();
