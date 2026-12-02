// assets/js/pages/game.js — /game sector
(function () {
  'use strict';

  var root = document.getElementById('stGame');
  if (!root) return;

  var portals = Array.prototype.slice.call(root.querySelectorAll('.st-portal'));
  var startBtn = document.getElementById('stStart');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var selected = Math.max(0, portals.findIndex(function (el) {
    return el.getAttribute('aria-selected') === 'true';
  }));

  // ── user ────────────────────────────────────────────
  function readName() {
    try {
      if (typeof window.getCurrentUserName === 'function') {
        var n = window.getCurrentUserName();
        if (n) return n;
      }
      var keys = ['username', 'userName', 'name', 'displayName'];
      for (var i = 0; i < keys.length; i++) {
        var v = localStorage.getItem(keys[i]);
        if (v && v.length < 64) return v;
      }
      var raw = localStorage.getItem('user') || localStorage.getItem('currentUser');
      if (raw) {
        var o = JSON.parse(raw);
        if (o && (o.name || o.username)) return o.name || o.username;
      }
    } catch (e) { /* fall through */ }
    return 'Guest';
  }

  var name = readName();
  var nameEl = document.getElementById('stName');
  var fbEl = document.getElementById('stAvatarFb');
  var imgEl = document.getElementById('stAvatar');
  if (nameEl) nameEl.textContent = name;
  if (fbEl) fbEl.textContent = (name || '?').trim().charAt(0).toUpperCase();

  var avatarSrc = '';
  try { avatarSrc = localStorage.getItem('avatarUrl') || localStorage.getItem('pfp') || ''; } catch (e) {}
  if (avatarSrc && imgEl && fbEl) {
    imgEl.onload = function () { imgEl.hidden = false; fbEl.hidden = true; };
    imgEl.onerror = function () { imgEl.hidden = true; fbEl.hidden = false; };
    imgEl.src = avatarSrc;
  }

  // ── stats ───────────────────────────────────────────
  function dig(obj, path) {
    return path.split('.').reduce(function (o, k) {
      return (o && typeof o === 'object') ? o[k] : undefined;
    }, obj);
  }
  function firstNumber(obj, paths) {
    for (var i = 0; i < paths.length; i++) {
      var v = dig(obj, paths[i]);
      if (typeof v === 'number' && isFinite(v)) return v;
    }
    return null;
  }
  function setStat(id, value) {
    var el = document.getElementById(id);
    if (el && value !== null) el.textContent = String(value);
  }
  if (name !== 'Guest' && typeof fetch === 'function') {
    fetch('/api/users?action=stats', { credentials: 'include' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data) return;
        setStat('stSolved', firstNumber(data, ['solved', 'stats.solved', 'user.solved', 'data.solved', 'counts.solved']));
        setStat('stRating', firstNumber(data, ['rating', 'stats.rating', 'user.rating', 'data.rating']));
        setStat('stRank', firstNumber(data, ['rank', 'stats.rank', 'user.rank', 'data.rank']));
      })
      .catch(function () {});
  }

  // ── 3D tilt + glare ─────────────────────────────────
  var MAX_TILT = 9;
  portals.forEach(function (el) {
    if (reduce) return;
    if (el.classList.contains('st-locked')) return;

    el.addEventListener('pointermove', function (ev) {
      var r = el.getBoundingClientRect();
      var px = (ev.clientX - r.left) / r.width;
      var py = (ev.clientY - r.top) / r.height;
      el.style.setProperty('--ry', ((px - 0.5) * 2 * MAX_TILT).toFixed(2) + 'deg');
      el.style.setProperty('--rx', ((0.5 - py) * 2 * MAX_TILT).toFixed(2) + 'deg');
      el.style.setProperty('--mx', (px * 100).toFixed(1) + '%');
      el.style.setProperty('--my', (py * 100).toFixed(1) + '%');
    });

    el.addEventListener('pointerleave', function () {
      el.style.setProperty('--ry', '0deg');
      el.style.setProperty('--rx', '0deg');
      el.style.setProperty('--mx', '50%');
      el.style.setProperty('--my', '50%');
    });
  });

  // ── selection / navigation ──────────────────────────
  function selectable() {
    return portals.filter(function (el) { return !el.classList.contains('st-locked'); });
  }
  function paint() {
    portals.forEach(function (el, i) {
      el.setAttribute('aria-selected', i === selected ? 'true' : 'false');
    });
  }
  var charging = false;

  function shake(el) {
    el.classList.remove('st-shake');
    void el.offsetWidth;
    el.classList.add('st-shake');
  }

  // 点击 = 快放一遍 hover 的灌色 + 光圈，然后执行动作
  function charge(el) {
    if (!el || charging) return;
    if (el.classList.contains('st-locked')) { shake(el); return; }

    var href = el.getAttribute('href');
    el.classList.add('is-charging');
    charging = true;

    var track = el.getAttribute('data-portal');
    var go = function () {
      if ((track === 'HA' || track === 'MO') && window.STMap) { window.STMap.open(track, el); return; }
      if (href) window.location.href = href;
    };
    if (reduce) { go(); return; }
    // 与 CSS 里 .is-charging 的快放时长对齐
    window.setTimeout(go, 420);
  }

  portals.forEach(function (el, i) {
    el.addEventListener('click', function (ev) {
      ev.preventDefault();
      selected = i; paint();
      charge(el);
    });
    el.addEventListener('focus', function () { selected = i; paint(); });
    el.addEventListener('animationend', function (ev) {
      if (ev.animationName === 'st-shake') el.classList.remove('st-shake');
    });
  });

  if (startBtn) {
    startBtn.addEventListener('click', function () {
      var el = portals[selected];
      if (!el || el.classList.contains('st-locked')) el = selectable()[0];
      charge(el);
    });
  }

  document.addEventListener('keydown', function (ev) {
    if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
    if (ev.target && /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName)) return;
    ev.preventDefault();
    var list = selectable();
    if (!list.length) return;
    var idx = list.indexOf(portals[selected]);
    if (idx < 0) idx = 0;
    var next = ev.key === 'ArrowRight' ? (idx + 1) % list.length : (idx - 1 + list.length) % list.length;
    selected = portals.indexOf(list[next]);
    paint();
    list[next].focus();
  });

  paint();

  // 深链接：/game#HA 直接进图
  var hash = (location.hash || '').replace('#', '').toUpperCase();
  if (hash === 'HA' || hash === 'MO') {
    var target = portals.filter(function (el) { return el.getAttribute('data-portal') === hash; })[0];
    if (target && window.STMap) window.STMap.open(hash, target);
  }
})();
