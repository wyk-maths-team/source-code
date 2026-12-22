// assets/js/core/preferences.js — 账号偏好：服务端是主副本，localStorage 只是本页/本机缓存。
//
// 旧代码满地直接写 localStorage.setItem('theme', ...) 等。这里在 Storage.prototype.setItem
// 上做一个极窄的钩子：只有白名单里的偏好键会触发防抖 PATCH /api/preferences。缓存、草稿、
// auth 标记完全不受影响。logout() 会 suspend 此模块后 localStorage.clear()。
(function () {
  'use strict';
  if (window.MojPrefs) return;
  var KEY_LIST = [
    'compactMode', 'animations', 'ui3d', 'genshinIcons', 'randomAnimation',
    'hideDifficulty', 'showTags', 'pkInviteEnabled', 'goodUI', 'showNekos', 'nekoModeUnlocked',
    'theme', 'navTheme', 'fontSize', 'stmtAsImage', 'uiType', 'paperFast', 'paperUltra',
    'pdfRenderScale', 'osScale', 'nekoCategory', 'osDetailRules', 'problemFilterTags'
  ];
  var KEYS = new Set(KEY_LIST);
  var origSet = Storage.prototype.setItem;
  var state = { ready: false, suspended: false, timer: null, pending: {}, inFlight: null, lastError: null };
  function hasSession() {
    try {
      if (typeof window.hasSessionHint === 'function' && window.hasSessionHint()) return true;
      return !!localStorage.getItem('auth_token');
    } catch (e) { return false; }
  }
  function readLocal() {
    var out = {};
    for (var i = 0; i < KEY_LIST.length; i++) {
      var k = KEY_LIST[i];
      try { var v = localStorage.getItem(k); if (v !== null) out[k] = v; } catch (e) {}
    }
    return out;
  }
  function applyLocal(prefs) {
    var changed = false;
    for (var i = 0; i < KEY_LIST.length; i++) {
      var k = KEY_LIST[i];
      if (!Object.prototype.hasOwnProperty.call(prefs, k)) continue;
      var v = String(prefs[k]);
      try { if (localStorage.getItem(k) !== v) { origSet.call(localStorage, k, v); changed = true; } } catch (e) {}
    }
    return changed;
  }
  function putPatch(patch, keepalive) {
    var body = JSON.stringify({ prefs: patch });
    return fetch('/api/preferences', {
      method: 'PUT', credentials: 'same-origin', keepalive: !!keepalive,
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' }, body: body
    }).then(function (r) {
      if (!r.ok) { state.lastError = 'HTTP ' + r.status; return false; }
      state.lastError = null; return true;
    }).catch(function (e) { state.lastError = String(e && e.message || e); return false; });
  }
  function schedule(k, v) {
    state.pending[k] = v;
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(function () { state.timer = null; flush(false); }, 250);
  }
  function flush(keepalive) {
    if (!state.ready || state.suspended) return Promise.resolve(false);
    var patch = state.pending; state.pending = {};
    if (!Object.keys(patch).length) return state.inFlight || Promise.resolve(true);
    var p = putPatch(patch, keepalive);
    state.inFlight = p;
    p.then(function () { if (state.inFlight === p) state.inFlight = null; });
    return p;
  }
  // 只在偏好白名单上旁路记录；原 setItem 永远先执行，失败也不影响页面。
  Storage.prototype.setItem = function (key, value) {
    var r = origSet.apply(this, arguments);
    try {
      var isLocal = this === window.localStorage;
      if (isLocal && state.ready && !state.suspended && KEYS.has(String(key))) schedule(String(key), String(value));
    } catch (e) {}
    return r;
  };

  function hydrate(opts) {
    opts = opts || {};
    if (!hasSession()) return Promise.resolve(false);
    state.suspended = false;
    return fetch('/api/preferences', { credentials: 'same-origin', headers: { 'Accept': 'application/json' }, cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!d || !d.success) return false;
        var remote = d.prefs && typeof d.prefs === 'object' ? d.prefs : {};
        var local = readLocal();
        var seed = {};
        for (var i = 0; i < KEY_LIST.length; i++) {
          var k = KEY_LIST[i];
          if (Object.prototype.hasOwnProperty.call(local, k) && !Object.prototype.hasOwnProperty.call(remote, k)) seed[k] = local[k];
        }
        var changed = applyLocal(remote);
        state.ready = true;
        if (Object.keys(seed).length) { state.inFlight = putPatch(seed, false); }
        if (changed) {
          try { window.dispatchEvent(new CustomEvent('moj:prefs-applied')); } catch (e) {}
          if (opts.reload !== false && typeof location.reload === 'function') { location.reload(); return true; }
          try { if (typeof restoreSettings === 'function') restoreSettings(); } catch (e) {}
        }
        return true;
      }).catch(function () { return false; });
  }
  function suspend() {
    state.suspended = true; state.ready = false;
    if (state.timer) { clearTimeout(state.timer); state.timer = null; }
    state.pending = {};
  }
  try {
    window.addEventListener('pagehide', function () { if (state.ready && Object.keys(state.pending).length) flush(true); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(true); });
  } catch (e) {}
  window.MojPrefs = { hydrate: hydrate, flush: function () { return flush(false); }, suspend: suspend, keys: KEY_LIST.slice(), state: state };

  // 登录用户：每次页面加载从服务端取一次；服务端是主副本，发现本机缓存落后就写回并刷新一次。
  if (hasSession()) hydrate({ reload: true });
})();