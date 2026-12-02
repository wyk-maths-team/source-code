// assets/js/pages/game-map.js — 关卡树视图（/game#HA / #MO）
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var COL = 210, ROW = 132, PAD_X = 120, PAD_Y = 130;

  var state = { track: null, map: null, states: {}, rating: 0, stars: {} };

  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }

  function starCount(n) { return n > 0 ? Math.min(3, Math.ceil(n / 3)) : 0; }

  function earnedStars(node) {
    var total = (node.problems || []).length;
    if (!total) return 0;
    var max = starCount(total);
    var solved = (node.problems || []).filter(function (p) { return state.states[p] === 'passed' || state.states[p] === true; }).length;
    if (solved >= total) return max;
    return Math.min(max, Math.floor(solved * max / total));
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

    // 三星
    var stars = starCount((node.problems || []).length);
    if (stars) {
      var sg = el('g', { transform: 'translate(0,-58)' }, g);
      var span = 17;
      for (var i = 0; i < stars; i++) {
        var cx = (i - (stars - 1) / 2) * span;
        var on = i < info.earned;
        el('path', {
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
      (ch.nodes || []).forEach(function (n) {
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
        var st = fogged ? 'locked' : (!unlocked ? 'locked' : (earned >= starCount((n.problems || []).length) && earned > 0 ? 'perfect' : 'available'));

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
    if (node.problems && node.problems.length) window.location.href = '/problems/' + node.problems[0];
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
    if (window.STProfile) {
      state.states = statesFromProfile(window.STProfile);
      state.rating = Number(window.STProfile.rating) || 0;
      render(); updateProgress();
      return Promise.resolve();
    }
    var tk = '';
    try { tk = localStorage.getItem('auth_token') || ''; } catch (e) {}
    if (!tk) { state.states = {}; render(); updateProgress(); return Promise.resolve(); }
    return fetch('/api/users?action=stats', { credentials: 'include' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) { state.states = (d && d.states) || {}; })
      .catch(function () { state.states = {}; })
      .then(function () { render(); updateProgress(); });
  }

  // 资料后到（fetch 慢于地图）时补一次渲染
  function onProfile(p) {
    state.states = statesFromProfile(p);
    state.rating = Number(p && p.rating) || 0;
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
      total += starCount((n.problems || []).length);
      got += state.stars[n.id] || 0;
    });
    bar.style.setProperty('--p', total ? (got / total) : 0);
  }

    var backBtn = document.getElementById('stMapBack');
  if (backBtn) backBtn.addEventListener('click', onBack);

  window.STMap = { open: openTrack, close: closeTrack, render: render, onProfile: onProfile, state: state };
})();
