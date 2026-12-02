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

  // ── user profile ────────────────────────────────────
  function decodeJwt(token) {
    try {
      var part = token.split('.')[1];
      if (!part) return null;
      var b64 = part.replace(/-/g, '+').replace(/_/g, '/');
      var pad = b64 + '===='.slice(b64.length % 4);
      var json = decodeURIComponent(Array.prototype.map.call(atob(pad), function (c) {
        return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
      }).join(''));
      return JSON.parse(json);
    } catch (e) { return null; }
  }

  var nameEl = document.getElementById('stName');
  var fbEl = document.getElementById('stAvatarFb');
  var imgEl = document.getElementById('stAvatar');

  function setAvatar(url, label) {
    if (url && imgEl && fbEl) {
      imgEl.onload = function () { imgEl.hidden = false; fbEl.hidden = true; };
      imgEl.onerror = function () { imgEl.hidden = true; fbEl.hidden = false; };
      imgEl.src = url;
    } else if (fbEl) {
      fbEl.textContent = (label || '?').trim().charAt(0).toUpperCase();
    }
  }

  function setChip(id, value) {
    var el = document.getElementById(id);
    if (!el) return;
    if (value === null || value === undefined || value === '' || (typeof value === 'number' && !isFinite(value))) return;
    el.textContent = String(value);
  }

  function renderProfile(p) {
    var label = p.displayName || p.username || 'Guest';
    if (nameEl) { nameEl.textContent = label; nameEl.title = p.username || ''; }
    setAvatar(p.pfp, label);
    setChip('stSolved', typeof p.totalPassed === 'number' ? p.totalPassed : null);
    setChip('stRating', typeof p.rating === 'number' ? Math.round(p.rating) : null);
  }

  var token = '';
  try { token = localStorage.getItem('auth_token') || ''; } catch (e) {}
  var claim = token ? decodeJwt(token) : null;
  var me = claim && claim.username ? claim.username : '';

  // 站内登录态：auth.js 的 getCurrentUser() 是 topbar 用的同一个来源
  try {
    if (typeof window.getCurrentUser === 'function') {
      var cu = window.getCurrentUser();
      if (cu && (cu.username || cu.name)) {
        me = cu.username || cu.name;
        claim = claim || {};
        claim.username = me;
        claim.displayName = cu.displayName || cu.name || me;
        claim.pfp = cu.pfp || cu.avatar || '';
        if (cu.token) token = token || cu.token;
      }
    }
  } catch (e) {}
  window.STProfile = null;

  if (me) {
    // 立刻用 token 自带的字段渲染，网络失败也不至于显示 Guest
    var claims = {
      username: me,
      displayName: claim.displayName || me,
      pfp: claim.pfp || '',
    };
    renderProfile({ username: claims.username, displayName: claims.displayName, pfp: claims.pfp });

    fetch('/api/users?action=profile&username=' + encodeURIComponent(me), {
      headers: { Authorization: 'Bearer ' + token },
      credentials: 'include',
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (p) {
        if (!p || !p.success) { setAvatar('', me); if (fbEl) fbEl.textContent = me.charAt(0).toUpperCase(); return; }
        window.STProfile = p;
        renderProfile(p);
        if (window.STMap && window.STMap.onProfile) window.STMap.onProfile(p);
      })
      .catch(function () { /* claims 已经渲染过了，这里不用再兜 */ });
  } else {
    if (nameEl) nameEl.textContent = 'Guest';
    setAvatar('', 'G');
  }


  // ── global token ────────────────────────────────────
  if (me) {
    var tokenReq = (window.API && window.API.get)
      ? window.API.get('/api/token')
      : fetch('/api/token', { headers: { Authorization: 'Bearer ' + token }, credentials: 'include' }).then(function (r) { return r.ok ? r.json() : null; });
    tokenReq
      .then(function (d) {
        if (!d) return;
        var v = d.balance !== undefined ? d.balance : (d.tokens !== undefined ? d.tokens : (d.total !== undefined ? d.total : null));
        if (v !== null) setChip('stToken', Math.round(v));
      })
      .catch(function () {});
  }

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
