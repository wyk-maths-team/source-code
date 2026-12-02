// assets/js/pages/admin-game.js — /admin/game 关卡树编辑器
(function () {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var COL = 190, ROW = 118, PAD = 90;

  var st = { track: 'HA', map: null, ci: 0, sel: null, connectFrom: null, dirty: false };

  function $(id) { return document.getElementById(id); }
  function svgEl(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    for (var k in attrs) if (attrs[k] !== undefined) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  }
  function chapter() { return st.map.chapters[st.ci]; }
  function nodeById(id) { return (chapter().nodes || []).filter(function (n) { return n.id === id; })[0]; }

  function setStatus(msg) { var el = $('gmStatus'); if (el) el.textContent = msg || ''; }

  // ── 载入 ──────────────────────────────────────────
  function load() {
    setStatus('loading…');
    fetch('/api/game-map?track=' + st.track, { credentials: 'include' })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        st.map = { track: d.track, chapters: d.chapters || [] };
        if (!st.map.chapters.length) st.map.chapters.push({ id: 'ch1', title: 'Chapter 1', nodes: [], edges: [] });
        st.ci = 0; st.sel = null; st.connectFrom = null;
        renderChapters(); renderChestPanel(); render();
        setStatus('loaded');
      })
      .catch(function (e) { setStatus('load failed: ' + e.message); });
  }

  function save() {
    var token = '';
    try { token = localStorage.getItem('auth_token') || ''; } catch (e) {}
    setStatus('saving…');
    fetch('/api/game-map', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify({ track: st.track, chapters: st.map.chapters }),
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (res) {
        if (!res.ok) { setStatus('save failed: ' + (res.d.message || res.d.error || '')); return; }
        st.map.chapters = res.d.chapters;
        st.dirty = false;
        renderChapters(); render();
        setStatus('saved ' + new Date().toLocaleTimeString());
      })
      .catch(function (e) { setStatus('save failed: ' + e.message); });
  }

  // ── 章节列表 ──────────────────────────────────────
  function renderChapters() {
    var box = $('gmChapters');
    box.innerHTML = '';
    st.map.chapters.forEach(function (ch, i) {
      var row = document.createElement('div');
      row.className = 'gm-ch' + (i === st.ci ? ' is-on' : '');
      var t = document.createElement('span');
      t.textContent = ch.title || ('Chapter ' + (i + 1));
      row.appendChild(t);
      row.addEventListener('click', function () { st.ci = i; st.sel = null; renderChapters(); renderChestPanel(); render(); });
      row.addEventListener('dblclick', function () {
        var v = prompt('Chapter title', ch.title || '');
        if (v !== null) { ch.title = v; renderChapters(); render(); st.dirty = true; }
      });
      if (ch.chest) {
        var badge = document.createElement('em');
        badge.textContent = '🎁';
        badge.title = ch.chest.atStars + '★ → ' + ch.chest.tokens + ' token';
        badge.style.cssText = 'font-style:normal;font-size:11px;opacity:.8';
        row.appendChild(badge);
      }
      box.appendChild(row);
    });
  }

  // ── 画布 ──────────────────────────────────────────
  function render() {
    var svg = $('gmSvg');
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    var ch = chapter();
    if (!ch) return;

    var maxCol = 0, minRow = 0, maxRow = 0;
    ch.nodes.forEach(function (n) {
      maxCol = Math.max(maxCol, n.col);
      minRow = Math.min(minRow, n.row);
      maxRow = Math.max(maxRow, n.row);
    });
    var W = PAD * 2 + maxCol * COL, H = PAD * 2 + (maxRow - minRow) * ROW;
    svg.setAttribute('width', Math.max(W, 600));
    svg.setAttribute('height', Math.max(H, 420));

    var pos = function (n) { return { x: PAD + n.col * COL, y: PAD + (n.row - minRow) * ROW }; };

    (ch.edges || []).forEach(function (e) {
      var a = nodeById(e[0]), b = nodeById(e[1]);
      if (!a || !b) return;
      var pa = pos(a), pb = pos(b);
      var line = svgEl('line', { x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y, stroke: 'var(--border-color)', 'stroke-width': 2 }, svg);
      line.style.stroke = 'rgba(120,145,200,.55)';
      line.addEventListener('click', function (ev) {
        ev.stopPropagation();
        ch.edges = ch.edges.filter(function (x) { return !(x[0] === e[0] && x[1] === e[1]); });
        st.dirty = true; render();
      });
    });

    ch.nodes.forEach(function (n) {
      var p = pos(n);
      var g = svgEl('g', { transform: 'translate(' + p.x + ',' + p.y + ')', style: 'cursor:grab' }, svg);
      svgEl('circle', { cx: 0, cy: 0, r: 34, fill: 'rgba(30,40,66,.95)', stroke: n.type === 'chest' ? '#d8b562' : (n.type === 'check' ? '#7cf6c0' : '#8fb6e8'), 'stroke-width': 2 }, g);
      var t = svgEl('text', { x: 0, y: 5, 'text-anchor': 'middle', fill: '#e8eeff', 'font-size': 13, 'font-family': 'Segoe UI, sans-serif' }, g);
      t.textContent = n.title || n.id;
      if (n.id === st.sel) { g.classList.add('gm-node-sel'); g.style.filter = 'drop-shadow(0 0 6px rgba(79,209,255,.9))'; }

      g.addEventListener('pointerdown', function (ev) {
        ev.preventDefault();
        st.sel = n.id;
        if (st.connectFrom) {
          if (st.connectFrom !== n.id) {
            ch.edges = ch.edges || [];
            ch.edges.push([st.connectFrom, n.id]);
            st.dirty = true;
          }
          st.connectFrom = null;
          renderInspector(); render();
          return;
        }
        renderInspector(); render();

        var startX = ev.clientX, startY = ev.clientY;
        var baseCol = n.col, baseRow = n.row;
        g.setPointerCapture(ev.pointerId);
        var move = function (e2) {
          n.col = Math.max(0, baseCol + Math.round((e2.clientX - startX) / COL));
          n.row = Math.max(-12, Math.min(12, baseRow + Math.round((e2.clientY - startY) / ROW)));
          render();
        };
        var up = function () {
          g.removeEventListener('pointermove', move);
          g.removeEventListener('pointerup', up);
          st.dirty = true;
        };
        g.addEventListener('pointermove', move);
        g.addEventListener('pointerup', up);
      });

      g.addEventListener('dblclick', function () { st.sel = n.id; renderInspector(); });
    });
  }

  // ── 检查器 ────────────────────────────────────────
  function renderInspector() {
    var box = $('gmInspector');
    var n = st.sel ? nodeById(st.sel) : null;
    if (!n) { box.innerHTML = '<p class="gm-hint">Select a node.</p>'; return; }

    box.innerHTML = '';
    var mk = function (label, input) {
      var f = document.createElement('div');
      f.className = 'gm-field';
      var l = document.createElement('label');
      l.textContent = label;
      f.appendChild(l); f.appendChild(input);
      box.appendChild(f);
      return input;
    };
    var text = function (field, val, ph) {
      var i = document.createElement('input');
      i.value = val == null ? '' : val;
      if (ph) i.placeholder = ph;
      i.addEventListener('input', function () { n[field] = i.value; st.dirty = true; render(); });
      return i;
    };

    mk('id', text('id', n.id)).setAttribute('readonly', 'readonly');
    mk('type', (function () {
      var s = document.createElement('select');
      ['problem', 'check', 'chest'].forEach(function (t) {
        var o = document.createElement('option');
        o.value = t; o.textContent = t;
        if (n.type === t) o.selected = true;
        s.appendChild(o);
      });
      s.addEventListener('change', function () { n.type = s.value; st.dirty = true; render(); });
      return s;
    })());
    mk('title', text('title', n.title));
    mk('problems (comma)', (function () {
      var i = document.createElement('input');
      i.value = (n.problems || []).join(',');
      i.placeholder = 'HA0001,HA0002';
      i.addEventListener('input', function () {
        n.problems = i.value.split(',').map(function (s) { return s.trim().toUpperCase(); }).filter(Boolean);
        st.dirty = true;
      });
      return i;
    })());
    mk('check text', text('text', n.text));
    if (n.type === 'chest') {
      mk('chest tokens (node)', (function () {
        var i = document.createElement('input');
        i.type = 'number';
        i.value = n.chest ? n.chest.tokens : 0;
        i.addEventListener('input', function () {
          n.chest = { tokens: Number(i.value) || 0, opened: !!(n.chest && n.chest.opened) };
          st.dirty = true;
        });
        return i;
      })());
    }
    mk('rating gate', (function () {
      var i = document.createElement('input');
      i.type = 'number';
      i.value = n.rating == null ? '' : n.rating;
      i.addEventListener('input', function () { n.rating = i.value === '' ? null : Number(i.value); st.dirty = true; });
      return i;
    })());
    mk('chest tokens', (function () {
      var i = document.createElement('input');
      i.type = 'number';
      i.value = n.chest ? n.chest.tokens : 0;
      i.addEventListener('input', function () {
        n.chest = { tokens: Number(i.value) || 0, opened: !!(n.chest && n.chest.opened) };
        st.dirty = true;
      });
      return i;
    })());
    var row = document.createElement('div');
    row.className = 'gm-row';
    var del = document.createElement('button');
    del.className = 'gm-btn';
    del.textContent = 'Remove node';
    del.addEventListener('click', function () { removeNode(); });
    row.appendChild(del);
    box.appendChild(row);
  }

  function addNode() {
    var ch = chapter();
    var id = prompt('Node id', 'n' + ((ch.nodes || []).length + 1));
    if (!id) return;
    ch.nodes = ch.nodes || [];
    ch.nodes.push({ id: id, type: 'problem', title: id, col: 0, row: 0, problems: [], text: '', rating: null, fog: false });
    st.sel = id; st.dirty = true;
    renderInspector(); render();
  }

  function removeNode() {
    var ch = chapter();
    var id = st.sel;
    if (!id) return;
    ch.nodes = ch.nodes.filter(function (n) { return n.id !== id; });
    ch.edges = (ch.edges || []).filter(function (e) { return e[0] !== id && e[1] !== id; });
    st.sel = null; st.dirty = true;
    renderInspector(); render();
  }

  function renderChestPanel() {
    var box = $('gmChest');
    if (!box) return;
    var ch = chapter();
    if (!ch) { box.innerHTML = ''; return; }
    ch.chest = ch.chest || { every: 6, count: 3, tokens: 20, finalAt: null, finalTokens: 60 };
    box.innerHTML = '<p class="gm-title">Chapter chest</p>';
    var mkIn = function (label, key) {
      var f = document.createElement('div');
      f.className = 'gm-field';
      var l = document.createElement('label');
      l.textContent = label;
      var i = document.createElement('input');
      i.type = 'number'; i.min = '0';
      i.value = ch.chest[key] == null ? '' : ch.chest[key];
      i.addEventListener('input', function () {
        ch.chest[key] = i.value === '' ? null : Number(i.value);
        if (key === 'every' || key === 'count' || key === 'tokens') ch.chest[key] = Number(i.value) || 0;
        st.dirty = true;
      });
      f.appendChild(l); f.appendChild(i); box.appendChild(f);
    };
    mkIn('chest every N stars', 'every');
    mkIn('chests in chapter', 'count');
    mkIn('tokens per chest', 'tokens');
    mkIn('final chest at stars', 'finalAt');
    mkIn('final chest tokens', 'finalTokens');
  }

  function addChapter() {
    var id = prompt('Chapter id', 'ch' + (st.map.chapters.length + 1));
    if (!id) return;
    st.map.chapters.push({ id: id, title: id, nodes: [], edges: [] });
    st.ci = st.map.chapters.length - 1;
    st.dirty = true;
    renderChapters(); render();
  }

  // ── 事件 ──────────────────────────────────────────
  document.addEventListener('DOMContentLoaded', function () {
    $('gmTrack').addEventListener('change', function (e) { st.track = e.target.value; load(); });
    $('gmReload').addEventListener('click', load);
    $('gmSave').addEventListener('click', save);
    $('gmAddNode').addEventListener('click', addNode);
    $('gmAddChapter').addEventListener('click', addChapter);
    $('gmDelete').addEventListener('click', removeNode);
    $('gmConnect').addEventListener('click', function () {
      if (!st.sel) { setStatus('select a node first'); return; }
      st.connectFrom = st.sel;
      setStatus('connect: click the target node');
    });
    load();
  });

  window.GM = { state: st, load: load, save: save };
})();
