// publichttps://cdn.jsdelivr.net/gh/wyk-math-team/resources/script/auth.js
//
//  JWT payload 解码（必须用 base64url，不能用裸 atob）
//
// JWT 的 payload 段是 base64url（RFC 4648 §5）：'+' 写成 '-'，'/' 写成 '_'，
// 并省略末尾的 '='。而 atob() 只接受标准 base64，遇到 '-' 或 '_' 会直接抛
// InvalidCharacterError。
//
// 这里以前三个地方都是裸 atob(token.split('.')[1])，于是只要 payload 里恰好
// 出现这两个字符，解码就失败 —— 症状正是「登录成功但被当成未登录」：
// 登录接口返回 200、token 也确实写进了 localStorage，但下一页初始化解析失败，
// 逻辑把 token 删掉再跳回首页，全程没有任何提示。
// 是否复现取决于 payload 的具体字节，所以看起来像随机故障。
function b64urlToJson(part) {
  if (!part) throw new Error('empty jwt segment');
  var s = String(part).replace(/-/g, '+').replace(/_/g, '/');
  var pad = s.length % 4;
  if (pad === 1) throw new Error('bad jwt segment length');
  if (pad) s += new Array(5 - pad).join('=');
  var bin = atob(s);
  // JWT 规定 UTF-8：先取字节再按 UTF-8 解码，避免中文 displayName 变乱码
  var bytes = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  var json;
  try {
    json = new TextDecoder('utf-8').decode(bytes);
  } catch (e) {
    json = bin;
  }
  return JSON.parse(json);
}

function decodeJwtPayload(token) {
  return b64urlToJson(String(token || '').split('.')[1]);
}
window.decodeJwtPayload = decodeJwtPayload;

/**
 * 从地址栏读 token。
 *
 * 不用 URLSearchParams.get()：它把未编码的 '+' 解码成空格。JWT 本身是
 * base64url（不含 '+'），但复制粘贴、某些客户端/中间层重写 URL 时会把
 * '-' '_' 换回 '+' '/'，那一步之后 token 就会被拆成「含空格的一串」，
 * 存进 localStorage 后每个请求都带着坏 token —— 服务端只会回
 * "invalid token"（jsonwebtoken 的默认文案），前端再一匹配就 logout。
 * 这里把空格换回 '+'，至少让这一路还能救回来。
 */
function readUrlToken() {
  var m = /[?&]token=([^&]*)/.exec(window.location.search);
  if (!m) return null;
  var raw = m[1];
  try { raw = decodeURIComponent(raw); } catch (e) { /* 编码本身就是坏的，按原样用 */ }
  if (raw.indexOf(' ') >= 0) raw = raw.replace(/ /g, '+');
  return raw || null;
}
window.readUrlToken = readUrlToken;
(function() {
  const token = readUrlToken();
  if (!token) return;

  //  兼容旧邮件/旧标签页留下的 ?token= 链接：不再写 localStorage，
  //  而是立刻找服务端换成 HttpOnly Cookie，然后清掉地址栏参数。
  let payload;
  try {
    payload = decodeJwtPayload(token);
  } catch {
    return;   // 不是合法 JWT，不管
  }

  if (payload.action === 'setup' || payload.action === 'reset') {
    return;   //  让页面自己处理 URL 里的 token
  }

  if (!payload.username || !payload.role) return;

  fetch('/api/auth?action=adopt', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Authorization': 'Bearer ' + token },
  }).then(function (r) { return r.json().catch(function () { return {}; }); }).then(function (d) {
    if (!d || !d.success) return;
    try { localStorage.setItem('auth_token', '1'); } catch (e) {}
    saveCachedUser(d.user);
    const newUrl = location.pathname + location.search.replace(/[?&]token=[^&]*/, '').replace(/^&/, '?');
    history.replaceState({}, document.title, newUrl);
    location.reload();
  }).catch(function () {});
})();
let currentUser = null;

// 浏览器不再保存 JWT。真正的会话在 HttpOnly Cookie (moj_session) 里。
// localStorage 的 auth_token 只是兼容旧代码的「已登录」标记，值固定为 '1'；
// auth_user 是非敏感的个人资料缓存；两者都会在 logout 时被 localStorage.clear() 清掉。
const TOKEN_KEY = 'auth_token';
const USER_KEY = 'auth_user';
const SIGNED_IN_MARK = '1';

function hasSessionHint() {
  try { return /(?:^|;\s*)moj_auth=1(?:;|$)/.test(document.cookie || ''); } catch (e) { return false; }
}

function looksLikeJwt(v) { return typeof v === 'string' && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v); }

function getToken() {
  try {
    const v = localStorage.getItem(TOKEN_KEY);
    if (v) return v;
    // 旧客户端/旧标签页可能仍带着真 JWT：允许服务端 Bearer 验证并完成一次性迁移。
    if (hasSessionHint()) return SIGNED_IN_MARK;
    return null;
  } catch (e) { return null; }
}

function setToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, SIGNED_IN_MARK);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

function saveCachedUser(user) {
  if (!user || !user.username) return;
  const safe = {
    username: user.username,
    role: user.role || 'student',
    displayName: user.displayName || user.username,
    pfp: user.pfp || '',
    schoolId: user.schoolId || '',
  };
  currentUser = safe;
  try { localStorage.setItem(USER_KEY, JSON.stringify(safe)); } catch (e) {}
}

const BAN_KEY = 'ban_info';

function saveBanInfo(info) {
  try {
    if (!info || (!info.reason && !info.until && info.type !== 'manually')) {
      localStorage.removeItem(BAN_KEY);
      return;
    }
    localStorage.setItem(BAN_KEY, JSON.stringify(info));
  } catch (e) {}
}

function getBanInfo() {
  try {
    const raw = localStorage.getItem(BAN_KEY);
    if (!raw) return null;
    const info = JSON.parse(raw);
    // 限期封禁到期就自动作废，不用等后端再说一次
    if (info.until && new Date(info.until).getTime() <= Date.now()) {
      localStorage.removeItem(BAN_KEY);
      return null;
    }
    return info;
  } catch (e) { return null; }
}

function isBanned() { return !!getBanInfo(); }

function isLoggedIn() {
  return !!getToken() || hasSessionHint();
}

function getCurrentUser() {
  if (currentUser) return currentUser;
  try {
    const cached = localStorage.getItem(USER_KEY);
    if (cached) {
      const u = JSON.parse(cached);
      if (u && u.username) { currentUser = u; return currentUser; }
    }
    // 迁移窗口：旧版浏览器里还留着真 JWT，可在内存里解码出展示用资料；
    // 随后 adoptSelf() 会把它换成 Cookie，并从 localStorage 移除真 JWT。
    const legacy = localStorage.getItem(TOKEN_KEY);
    if (looksLikeJwt(legacy)) {
      const payload = decodeJwtPayload(legacy);
      if (payload.exp * 1000 < Date.now()) return null;
      currentUser = {
        username: payload.username,
        role: payload.role || 'student',
        displayName: payload.displayName || payload.username
      };
      return currentUser;
    }
    return currentUser;
  } catch {
    return null;
  }
}

// 清除缓存用户对象（当 token 变化时调用）
function clearCurrentUser() {
  currentUser = null;
}

async function login(username, password) {
  try {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const data = await res.json();
    if (data.success) {
      // 会话 Cookie 已由服务端 Set-Cookie 种下（HttpOnly）；这里只记非敏感状态。
      setToken(SIGNED_IN_MARK);
      saveCachedUser(data.user);
      // 登录成功的瞬间就开始补齐共享目录缓存；跳转动画／刷新期间即可并行完成。
      try { if (window.MojCatalog) window.MojCatalog.ensureAll(); } catch (e) {}
      // 登录成功的瞬间就把账号偏好从服务端灌到本地缓存，随后的跳转不用再闪一次。
      try { if (window.MojPrefs && window.MojPrefs.hydrate) await window.MojPrefs.hydrate({ seed: true, reload: false }); } catch (e) {}
      // 封禁状态跟着登录结果一起落地：只有 index 能用，别的页面会被守卫踢回去。
      saveBanInfo(data.banned ? {
        type: data.banType || 'manually',
        reason: data.banReason || '',
        until: data.bannedUntil || null,
      } : null);
    }
    return data;
  } catch (err) {
    return { success: false, message: 'Network error' };
  }
}

function logout() {
  // 目标状态：会话在 HttpOnly Cookie 里，账号偏好在服务端。
  // 因此浏览器 localStorage 全部是「可丢弃缓存」，登出时一次 clear() 清干净。
  try { if (window.MojPrefs && window.MojPrefs.suspend) window.MojPrefs.suspend(); } catch (e) {}

  // 1) 通知後端離線 + 由服務端清掉 HttpOnly Cookie（JS 讀不到也刪不掉它）。
  //    keepalive 讓請求在後續 location.replace 之後仍能完成。
  try {
    fetch('/api/heartbeat?action=offline', { method: 'POST', credentials: 'same-origin', keepalive: true }).catch(function () {});
  } catch (e) {}
  let cleared;
  try {
    cleared = fetch('/api/auth?action=logout', { method: 'POST', credentials: 'same-origin', keepalive: true })
      .then(function (r) { return r.ok; }).catch(function () { return false; });
  } catch (e) { cleared = Promise.resolve(false); }

  // 2) 立即清空所有本機狀態：auth 標記、舊 JWT、偏好快取、題目/收藏快取、草稿、主題…
  //    偏好本體已在服務端；下次登入由 /api/preferences 重新 hydrate。
  //    先写一个一次性广播键，让其他标签页区分「登出」与「设置页清缓存」。
  try { localStorage.setItem('moj:logout-epoch', String(Date.now())); } catch (e) {}
  try { localStorage.clear(); } catch (e) {}
  try { sessionStorage.clear(); } catch (e) {
    try { Object.keys(sessionStorage).forEach(function (k) { sessionStorage.removeItem(k); }); } catch (e2) {}
  }

  // 3) 清所有 JS 可訪問的 cookie（HttpOnly 那顆由上面的服務端響應清）
  try {
    const cookies = document.cookie ? document.cookie.split(';') : [];
    const paths = ['/', '/api', '/auth', location.pathname];
    const host = location.hostname;
    const domains = [''];
    const parts = host.split('.');
    if (parts.length >= 2) domains.push('.' + parts.slice(-2).join('.'));
    if (parts.length >= 3) domains.push('.' + parts.slice(-3).join('.'));
    for (const raw of cookies) {
      const eq = raw.indexOf('=');
      if (eq < 0) continue;
      const name = raw.slice(0, eq).trim();
      if (!name) continue;
      for (const p of paths) for (const d of domains) {
        const bits = [`${name}=`, 'expires=Thu, 01 Jan 1970 00:00:00 GMT', `path=${p}`];
        if (d) bits.push(`domain=${d}`);
        document.cookie = bits.join('; ');
      }
    }
  } catch (e) {}

  // 4) 清快取（Cache Storage）與 IndexedDB
  try { if ('caches' in window) caches.keys().then(function (keys) { keys.forEach(function (k) { caches.delete(k); }); }).catch(function () {}); } catch (e) {}
  try {
    if (indexedDB && indexedDB.databases) indexedDB.databases().then(function (dbs) { dbs.forEach(function (db) { if (db.name) indexedDB.deleteDatabase(db.name); }); }).catch(function () {});
  } catch (e) {}

  // 5) 記憶體狀態
  try { currentUser = null; } catch (e) {}

  // 6) 等服務端把 Cookie 清掉（最多 700ms，網路失敗也照樣離開），再 replace 首頁。
  Promise.race([cleared, new Promise(function (r) { setTimeout(r, 700); })]).then(function () {
    window.location.replace('/');
  });
}

async function apiCall(endpoint, method = 'GET', body = null) {
  const url = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  const headers = { 'Content-Type': 'application/json' };
  const token = getToken();
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const options = { method, headers, credentials: 'same-origin' };
  if (body) options.body = JSON.stringify(body);

  // 旧客户端仍被大量页面使用：为 GET 增加 20 秒超时，写请求保持原行为。
  const isRead = String(method || 'GET').toUpperCase() === 'GET';
  const controller = isRead && typeof AbortController === 'function' ? new AbortController() : null;
  let timeoutId = null, timedOut = false;
  if (controller) {
    options.signal = controller.signal;
    timeoutId = setTimeout(() => { timedOut = true; try { controller.abort(); } catch (e) {} }, 20000);
  }
  try {
  const res = await fetch(url, options);
  if (res.status === 429) {
    // alert('Too many requests!');
    const data = await res.json().catch(() => ({ message: 'Too many requests' }));
    throw new Error(data.message || 'Too many requests');
  }
  if (res.status === 401) {
    const data = await res.json().catch(() => ({}));
    if (data.message && (
      data.message.toLowerCase().includes('unauthorized') ||
      data.message.toLowerCase().includes('expired') ||
      data.message.toLowerCase().includes('invalid token')
    )) {
      logout();
      throw new Error('Session expired');
    }
    alert('Unauthorized: ' + (data.message || 'Please check login status!'));
    throw new Error(data.message || 'Unauthorized');
  }
  if (res.status === 403) {
    const data = await res.json();
    if (data.banned) {
      // 本地闸门挡下来的请求不算会话失效 —— 页面上已经有红色横幅了，
      // 再盖一层全屏遮挡只会让人没法读内容。
      if (data.guardBlocked) throw new Error('Banned');

      // 真的是服务端拒绝的，才走全屏那一屏
      if (window.BanScreen && window.BanScreen.show) {
        window.BanScreen.show({
          type: data.banType || 'manually',
          reason: data.banReason || '',
          until: data.bannedUntil || null,
        });
      }
      throw new Error('Banned');
    }
    if (data.message && /banned/i.test(data.message)) {
      throw new Error('Banned');
    }
    throw new Error(data.message || 'Forbidden');
  }
  if (!res.ok) {
    const errData = await res.json().catch(() => ({ message: `HTTP ${res.status}` }));
    throw new Error(errData.message || `HTTP ${res.status}`);
  }

  const out = await res.json();

  // 和 core/api.js 同一条规则：被功課挡下来的提交，统一跳回作业页。
  // 两个客户端各有一份 fetch 封装，这里不改会有一半入口漏掉。
  if (out && out.code === 'MUST_DO') {
    try {
      const hw = out.homework || {};
      setTimeout(() => { window.location.href = hw.redirect || '/homework'; }, 900);
    } catch (e) { /* ignore */ }
  }

  return out;
  } catch (e) {
    if (timedOut) {
      const err = new Error('Request timed out'); err.code = 'TIMEOUT'; throw err;
    }
    throw e;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

// 监听 storage 事件（其他标签页修改 localStorage 时触发）
window.addEventListener('storage', (e) => {
  if (e.key === 'moj:logout-epoch') {
    // 另一个标签页点了 logout：本页不能继续显示已登出的用户界面。
    window.__mojRemoteLogout = true;
    try { if (window.MojPrefs && window.MojPrefs.suspend) window.MojPrefs.suspend(); } catch (err) {}
    clearCurrentUser();
    window.location.replace('/');
    return;
  }
  if (e.key === null) {
    // 另一个标签页清空了本地缓存：登出上面已处理；否则是设置页清缓存，重载以重新 hydrate。
    if (window.__mojRemoteLogout) return;
    clearCurrentUser();
    try { window.location.reload(); } catch (err) {}
    return;
  }
  if (e.key === TOKEN_KEY) {
    // 清空缓存的用户对象，让 getCurrentUser 重新解析
    clearCurrentUser();
    if (e.newValue === null) return;
    // 可选：强制刷新 UI 或重载页面（但更好的方式是通过事件驱动）
    // 我们让 app.js 监听这个事件来更新 UI
    const event = new CustomEvent('authChanged', { detail: { token: e.newValue } });
    window.dispatchEvent(event);
  }
});

/**
 * 会话不可用时的统一出口。
 *
 * 公开页（首页、登录页、题库等）只是清掉本地状态，让人继续浏览；
 * 需要登录的页面才真的跳走，并带上 expired / invalid 让登录页给出对应文案。
 *
 * 之前这个函数被误删过，四处调用全在抛 ReferenceError，
 * 结果是 token 过期时页面既不跳转也不清状态，看起来像「登着但什么都没权限」。
 */
function bounceToLogin(isPublic, reason) {
  try { setToken(null); } catch (e) {}
  try { localStorage.removeItem(USER_KEY); } catch (e) {}
  try { clearCurrentUser(); } catch (e) {}
  if (isPublic) return;
  var back = encodeURIComponent(location.pathname + location.search);
  var why = reason ? '&reason=' + encodeURIComponent(reason) : '';
  window.location.replace('/login.html?redirect=' + back + why);
}

// 初始化：会话真身在 HttpOnly Cookie 里；本地只做标记/资料缓存 + 旧 JWT 一次性迁移。
function adoptLegacySession(legacy, isPublic) {
  return fetch('/api/auth?action=adopt', {
    method: 'POST', credentials: 'same-origin', headers: { 'Authorization': 'Bearer ' + legacy },
  }).then(function (r) { return r.json().catch(function () { return {}; }); }).then(function (d) {
    if (!d || !d.success) throw new Error('adopt failed');
    setToken(SIGNED_IN_MARK);
    saveCachedUser(d.user);
    restoreSettings();
    try { window.dispatchEvent(new CustomEvent('authChanged', { detail: { token: SIGNED_IN_MARK } })); } catch (e) {}
    return true;
  }).catch(function () {
    setToken(null);
    try { localStorage.removeItem(USER_KEY); } catch (e) {}
    bounceToLogin(isPublic, 'expired');
    return false;
  });
}

(function() {
  const rawPath = window.location.pathname;
  const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath;
  const _authMeta = document.querySelector('meta[name="requires-auth"]');
  const _declaredPublic = !!_authMeta && _authMeta.getAttribute('content') === 'false';
  const isPublic =
    _declaredPublic ||
    path === '/' || path === '/index.html' || path === '/404' || path === '/404.html' ||
    path === '/credits' || path === '/credits.html' ||
    path === '/guide' || path === '/guide.html' ||
    path === '/guides' || path === '/guides.html' || path === '/login' || path === '/login.html' ||
    path === '/os' || path === '/os.html' || path === '/root-login' ||
    path.startsWith('/os') ||
    path === '/auth/forgot-password' || path === '/auth/reset-password' ||
    path === '/ranklist.html' || path === '/leaderboard' || path === '/forgot-password.html' ||
    path === '/reset-password.html' || path.startsWith('/auth/');

  let stored = null;
  try { stored = localStorage.getItem(TOKEN_KEY); } catch (e) {}
  const hint = hasSessionHint();

  // 1) 旧版 localStorage JWT：立即换 Cookie，成功后本地只剩标记与资料缓存。
  if (looksLikeJwt(stored)) {
    restoreSettings();
    adoptLegacySession(stored, isPublic);
    return;
  }

  // 2) 新会话：Cookie 的 hint 或本地标记任一存在都算候选；服务端偏好缓存直接用。
  if (stored || hint) {
    if (!stored) { try { localStorage.setItem(TOKEN_KEY, SIGNED_IN_MARK); } catch (e) {} }
    restoreSettings();
    let hadProfile = false;
    try { hadProfile = !!JSON.parse(localStorage.getItem(USER_KEY) || 'null'); } catch (e) {}
    if (!hadProfile) {
      // 微软 OAuth 回调 / 新设备 / 手工清了缓存：找服务端要非敏感的资料。
      fetch('/api/auth?action=session', { credentials: 'same-origin' })
        .then(function (r) { return r.ok ? r.json() : Promise.reject(new Error('401')); })
        .then(function (d) {
          if (!d || !d.success || !d.user) throw new Error('bad session');
          saveCachedUser(d.user);
          restoreSettings();
          try {
            if (sessionStorage.getItem('__moj_profile_boot') !== '1') {
              sessionStorage.setItem('__moj_profile_boot', '1');
              location.reload();
            }
          } catch (e) {}
        })
        .catch(function () {
          try { sessionStorage.removeItem('__moj_profile_boot'); } catch (e) {}
          setToken(null);
          try { localStorage.removeItem(USER_KEY); } catch (e) {}
          bounceToLogin(isPublic, 'expired');
        });
    }
    return;
  }

  // 3) 没有标记也没有 Cookie hint：按未登录处理（公开页继续，受保护页跳登录）。
  bounceToLogin(isPublic, 'signed_out');
})();
// 已停用：root_persist cookie 自动登录（功能永久取消，保留空壳避免旧缓存页面报错）
function tryRestoreRootCookie(isPublic) {
  // root-session 永久取消：不再请求服务端，直接按「没有可恢复会话」处理。
  bounceToLogin(isPublic, 'signed_out');
}

function restoreSettings() {
  const savedTheme = localStorage.getItem('theme') || 'light';
  // 与页面 <head> 的首屏脚本、app.js 保持同一份白名单：dark 与 scifi 都是深色主题。
  // 以前这里只认 dark，scifi 会在认证恢复时被摘掉 data-theme，页面先闪回浅色，
  // 等 app.js 再挂回来 —— 问题列表会短暂变成「外壳深色/卡片全白」的混合状态。
  if (savedTheme === 'dark' || savedTheme === 'scifi') {
    document.documentElement.setAttribute('data-theme', savedTheme);
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  const savedFontSize = localStorage.getItem('fontSize');
  if (savedFontSize) {
    document.documentElement.style.fontSize = savedFontSize + 'px';
  }
  const uiType = localStorage.getItem('uiType') || 'default';
  if (uiType === 'type2') {
    document.documentElement.classList.add('ui-type2');
  } else {
    document.documentElement.classList.remove('ui-type2');
  }
  if (localStorage.getItem('goodUI') === 'true') {
    document.body.classList.add('good-ui');
  } else {
    document.body.classList.remove('good-ui');
  }
  if (localStorage.getItem('compactMode') === 'true') {
    document.body.classList.add('compact-mode');
  } else {
    document.body.classList.remove('compact-mode');
  }
  if (localStorage.getItem('animations') === 'false') {
    document.body.classList.add('no-animations');
  } else {
    document.body.classList.remove('no-animations');
  }
}

window.isLoggedIn = isLoggedIn;
window.getCurrentUser = getCurrentUser;
window.getToken = getToken;
window.setToken = setToken;
window.hasSessionHint = hasSessionHint;
window.saveCachedUser = saveCachedUser;
window.login = login;
window.getBanInfo = getBanInfo;
window.isBanned = isBanned;
window.saveBanInfo = saveBanInfo;
window.logout = logout;
window.apiCall = apiCall;
// ═══════════════════════════════════════════════════════
//  跨页过渡：从登录页跳过来时，播放"揭幕"动画
// ═══════════════════════════════════════════════════════
(function () {
  let shouldPlay = false;
  try {
    shouldPlay = sessionStorage.getItem('__loginTransition') === '1';
    if (shouldPlay) sessionStorage.removeItem('__loginTransition');
  } catch { /* 隐私模式忽略 */ }
  if (!shouldPlay) return;

  const play = () => {
    const veil = document.createElement('div');
    veil.style.cssText = [
      'position:fixed', 'inset:0', 'z-index:99999',
      'background:var(--accent,#337ab7)',
      'pointer-events:none',
      'clip-path:circle(160% at 50% 50%)',
    ].join(';');

    // 光晕层
    const glow = document.createElement('div');
    glow.style.cssText = [
      'position:absolute', 'inset:0',
      'background:radial-gradient(circle at 50% 50%,rgba(255,255,255,.28) 0%,transparent 55%)',
      'opacity:.9',
      'transition:opacity .6s ease',
    ].join(';');
    veil.appendChild(glow);

    document.body.appendChild(veil);

    // 下一帧开始收缩
    requestAnimationFrame(() => {
      veil.style.transition = 'clip-path .65s cubic-bezier(.4,0,.2,1)';
      glow.style.opacity = '0';
      veil.style.clipPath = 'circle(0% at 50% 50%)';

      setTimeout(() => veil.remove(), 720);
    });
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', play);
  } else {
    play();
  }
})();
