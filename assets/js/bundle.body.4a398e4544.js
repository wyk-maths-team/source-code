/* moj core bundle [body] · 11 files
 * 位置是语义的：head 段不碰 DOM，body 段必须在 <body> 之后执行。
 * 由 tools/build-bundle.mjs 生成，勿手改。
 * 关闭方式：localStorage.removeItem('moj:perf:bundle') */
/* auth.js */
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
;
/* virtual-guard.js */
// assets/js/virtual-guard.js —— active Virtual Participation 期间的页面访问锁（前端）
// + 全局 localStorage 截止计时器：任何加载了 bundle-loader 的页面都会在截止时刷新一次。
//
// 服务端 lib/virtual-lock.js 已经拦住所有 API；这里是页面级兜底：
// 非 admin/root 学生在 active attempt 期间只允许
//   1) 主页 / /index.html（历史提交/进度由服务端清空，这里只加 Resume 横幅）
//   2) /problems/:id —— 仅当前 snapshot 内的题
//   3) /vc/:contestId —— 仅当前这一场（/vc 一律跳到当前）
//   4) /submissions/:subid/detail —— 仅本次 attempt 自己的 PD 提交
// 其他页面一律 replace 到 /vc/:currentContestId。
(function () {
  'use strict';
  if (window.__mojVirtualGuard === true) return;
  window.__mojVirtualGuard = true;
  // ═══════════════ localStorage deadline timer ═══════════════
  // One shared record across all pages/tabs: {attemptId, contestId, deadlineAt, targetLocalAt}.
  // targetLocalAt is the local-clock epoch at which the server deadline (+ grace) has passed.
  // Any page reading this record schedules a one-shot timeout; when it fires we clear the
  // record and reload the current page. Storage events keep other open tabs in sync.
  var TIMER_KEY = 'moj_virtual_timer_v1';
  var REFRESH_GRACE_MS = 2100; // server accepts submissions up to 2s after deadline; reload just after it
  var MAX_TIMEOUT_MS = 2147483647;
  var timerHandle = null;
  function readTimerEntry() {
    try {
      var raw = localStorage.getItem(TIMER_KEY);
      if (!raw) return null;
      var x = JSON.parse(raw);
      if (!x || !x.attemptId || !x.deadlineAt || !isFinite(Number(x.targetLocalAt))) return null;
      return x;
    } catch (e) { return null; }
  }
  function clearTimerHandle() {
    if (timerHandle !== null) { clearTimeout(timerHandle); timerHandle = null; }
  }
  function clearTimer(expectedAttemptId) {
    clearTimerHandle();
    var cur = readTimerEntry();
    if (!cur) return;
    if (expectedAttemptId && String(cur.attemptId) !== String(expectedAttemptId)) return;
    try { localStorage.removeItem(TIMER_KEY); } catch (e) {}
  }
  function armTimer(info) {
    if (!info) return null;
    var attemptId = String(info.attemptId || '');
    var deadlineMs = new Date(info.deadlineAt).getTime();
    if (!attemptId || !isFinite(deadlineMs)) return null;
    var serverNowMs = new Date(info.serverNow || Date.now()).getTime();
    if (!isFinite(serverNowMs)) serverNowMs = Date.now();
    var offsetMs = serverNowMs - Date.now(); // server clock - local clock
    var targetLocalAt = Math.round(deadlineMs + REFRESH_GRACE_MS - offsetMs);
    var entry = {
      version: 1,
      attemptId: attemptId,
      contestId: info.contestId != null ? String(info.contestId) : '',
      deadlineAt: new Date(deadlineMs).toISOString(),
      targetLocalAt: targetLocalAt,
      storedAt: Date.now(),
    };
    try { localStorage.setItem(TIMER_KEY, JSON.stringify(entry)); } catch (e) { return null; }
    scheduleTimerEntry(entry);
    return entry;
  }
  function scheduleTimerEntry(entry) {
    clearTimerHandle();
    if (!entry) return;
    var delay = Number(entry.targetLocalAt) - Date.now();
    if (!isFinite(delay)) return;
    if (delay <= 0) {
      // Already due when this page loaded / storage changed: fire asynchronously once.
      timerHandle = setTimeout(function () { timerHandle = null; fireTimer(entry); }, 0);
      return;
    }
    timerHandle = setTimeout(function () { timerHandle = null; fireTimer(entry); }, Math.min(delay, MAX_TIMEOUT_MS));
  }
  function fireTimer(entry) {
    // Remove only our own record; if another attempt already replaced it, leave the new timer alone.
    var cur = readTimerEntry();
    if (cur && String(cur.attemptId) === String(entry.attemptId) && Number(cur.targetLocalAt) === Number(entry.targetLocalAt)) {
      try { localStorage.removeItem(TIMER_KEY); } catch (e) {}
      try { location.reload(); } catch (e) { location.href = location.href; }
    }
  }
  function scheduleFromStorage() {
    var cur = readTimerEntry();
    if (cur) scheduleTimerEntry(cur); else clearTimerHandle();
    return cur;
  }
  function handleStatusTimer(d) {
    if (d && d.success && d.active && String(d.active.status || 'active') === 'active') {
      return armTimer({
        attemptId: d.active.attemptId,
        contestId: d.active.contestId,
        deadlineAt: d.active.deadlineAt,
        serverNow: d.serverNow,
      });
    }
    clearTimer();
    return null;
  }
  window.MojVirtualTimer = {
    key: TIMER_KEY,
    graceMs: REFRESH_GRACE_MS,
    read: readTimerEntry,
    armTimer: armTimer,
    clear: clearTimer,
    scheduleFromStorage: scheduleFromStorage,
    isArmedFor: function (attemptId) {
      var cur = readTimerEntry();
      return !!(cur && String(cur.attemptId) === String(attemptId) && timerHandle !== null);
    },
    syncFromStatus: handleStatusTimer,
  };
  // Restore a previously stored deadline on EVERY page (admin, login, home, problem, vc, …).
  scheduleFromStorage();
  window.addEventListener('storage', function (ev) {
    if (ev.key !== TIMER_KEY && ev.key !== null) return;
    scheduleFromStorage();
  });
  window.addEventListener('pageshow', function (ev) {
    if (ev.persisted) scheduleFromStorage(); // restored from bfcache
  });
  var path = location.pathname.replace(/\/+$/, '') || '/';
  // 登录/注册/密码页不拦（它们本身不泄露数据；未登录时也没有 active）
  if (path === '/login' || path === '/login.html' || path === '/forgot-password' ||
      path === '/forgot-password.html' || path === '/reset-password' || path === '/reset-password.html') {
    return;
  }
  if (path === '/404' || path === '/404.html') return;
  function start() {
    try {
      if (typeof window.isLoggedIn !== 'function' || !window.isLoggedIn()) return;
    } catch (e) { return; }
    // 注意：GET /api/virtual-contest?action=status 在锁定名单之外；它自己会惰性结算过期 attempt。
    fetch('/api/virtual-contest?action=status', {
      method: 'GET', credentials: 'same-origin', headers: { 'Accept': 'application/json' }, cache: 'no-store',
    }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d || !d.success) return;
      // Arm/clear the shared timer for everyone (admins included), even though admins skip the page lock.
      handleStatusTimer(d);
      if (!d.active) return;
      var role = String(d.role || '');
      if (role === 'admin' || role === 'root') return; // 管理员访问锁豁免；计时器仍已同步
      var a = d.active;
      var cid = String(a.contestId);
      var vcUrl = '/vc/' + encodeURIComponent(cid);
      if (path.indexOf('/vc/') === 0 || path === '/vc' || path === '/vc.html') {
        // /vc 页面自己会根据情况重定向；这里只把非当前比赛直接送回当前比赛
        if (path === '/vc' || path === '/vc.html') {
          location.replace(vcUrl);
          return;
        }
        if (path !== vcUrl && path !== vcUrl + '.html') {
          location.replace(vcUrl);
          return;
        }
        return; // 当前比赛页正常加载（页面脚本负责渲染）
      }
      if (path === '/' || path === '/index.html') {
        addBanner(a, cid, d.serverNow);
        return;
      }
      var pm = /^\/problems\/([^/]+)\/?$/.exec(path);
      if (pm) {
        var pid = '';
        try { pid = decodeURIComponent(pm[1]); } catch (e) { pid = pm[1]; }
        var allowed = Array.isArray(a.snapshotProblemIds) && a.snapshotProblemIds.indexOf(pid) >= 0;
        if (allowed) { hideProblemExtras(); addBanner(a, cid, d.serverNow); return; }
        location.replace(vcUrl);
        return;
      }
      var dm = /^\/submissions\/([^/]+)\/detail\/?$/.exec(path);
      if (dm) {
        var subid = '';
        try { subid = decodeURIComponent(dm[1]); } catch (e) { subid = dm[1]; }
        if (Array.isArray(a.subids) && a.subids.indexOf(subid) >= 0) return;
        location.replace(vcUrl);
        return;
      }
      // 其余全部锁定
      location.replace(vcUrl);
    }).catch(function () { /* 网络失败不误跳转，API 仍有服务端锁兜底；已有 localStorage 计时器继续有效 */ });
  }
  function addBanner(a, cid, serverNow) {
    function render() {
      if (document.getElementById('virtualLockBanner')) return;
      var el = document.createElement('div');
      el.id = 'virtualLockBanner';
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:9998;' +
        'display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:center;' +
        'max-width:calc(100vw - 24px);padding:10px 16px;border-radius:999px;' +
        'background:var(--card-bg,#1f2540);color:var(--text-color,#eef2ff);' +
        'border:1px solid var(--accent,#5b8def);box-shadow:0 6px 24px rgba(0,0,0,.28);font-size:.88rem;';
      var label = document.createElement('span');
      label.textContent = '⏱ Virtual Contest in progress · ' + (a.contestName || ('#' + cid)) + ' · ';
      var timer = document.createElement('strong');
      timer.id = 'virtualLockBannerTimer';
      timer.textContent = '--:--';
      var link = document.createElement('a');
      link.href = '/vc/' + encodeURIComponent(cid);
      link.textContent = 'Resume →';
      link.style.cssText = 'color:var(--accent,#8ab4ff);font-weight:700;text-decoration:none;';
      el.appendChild(label); el.appendChild(timer); el.appendChild(link);
      document.body.appendChild(el);
      var deadline = new Date(a.deadlineAt).getTime();
      var offset = new Date(serverNow || Date.now()).getTime() - Date.now();
      function tick() {
        var now = Date.now() + offset;
        var ms = deadline - now;
        if (ms <= 0) { timer.textContent = 'finishing…'; return; }
        var s = Math.floor(ms / 1000);
        var h = Math.floor(s / 3600);
        var m = Math.floor((s % 3600) / 60);
        var sec = s % 60;
        timer.textContent = (h > 0 ? String(h).padStart(2, '0') + ':' : '') +
          String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
      }
      tick();
      setInterval(tick, 1000);
    }
    if (document.body) render();
    else document.addEventListener('DOMContentLoaded', render);
  }
  // 当前比赛题的题面页只保留题面：提交区 / 题解 / 提示 / 讨论 / 相似题 / 举报 / AI tutor 入口全部隐藏
  // （这些接口在服务端 lib/virtual-lock.js 里也已经 403，这里只是不显示无效入口）
  function hideProblemExtras() {
    function add() {
      if (!document.head || document.getElementById('virtualLockHideCss')) return;
      var st = document.createElement('style');
      st.id = 'virtualLockHideCss';
      st.textContent = '#answerWorkbench,#similarBtn,#reportBtn,#mojTutorFab,#discussionToggleArea,#detailFavorite{display:none !important;}';
      document.head.appendChild(st);
    }
    if (document.head) add();
    else document.addEventListener('DOMContentLoaded', add);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
;
/* core/preferences.js */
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
;
/* core/catalog-cache.js */
// assets/js/core/catalog-cache.js
// 全站共享的只读目录缓存：题目元数据 + 用户四元组（用户名、显示名、真名、学校 ID）。
// - 题目强缓存沿用 problemListCache_full / problemListVersion，避免存第二份；不按时间过期，只跟题目版本更新；
// - 用户目录每天一份 userDirectoryCache_v1:YYYY-MM-DD，成功换新后清掉旧日期；
// - 任何已登录页面加载时都会检查并在缺失时立即拉取；
// - 搜索只读本地缓存，前缀优先、包含兜底，不再为每个按键请求 /api/search。
(function () {
  'use strict';
  if (window.MojCatalog) return;
  var PROBLEM_KEY = 'problemListCache_full';
  var PROBLEM_VERSION_KEY = 'problemListVersion';
  var DIRECTORY_PREFIX = 'userDirectoryCache_v1:';
  var inflight = { problems: null, directory: null, directoryEnsure: null };
  var problemsMemory = null;
  var directoryMemory = { key: '', data: null };
  function getToken() {
    try { return localStorage.getItem('auth_token') || ''; } catch (e) { return ''; }
  }
  function hkDate(date) {
    var d = date instanceof Date ? date : new Date();
    return new Date(d.getTime() + 8 * 3600000).toISOString().slice(0, 10);
  }
  function directoryKey(date) { return DIRECTORY_PREFIX + (date || hkDate()); }
  function readJSON(key) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }
  function emit(name, detail) {
    try { window.dispatchEvent(new CustomEvent(name, { detail: detail || {} })); } catch (e) {}
  }
  function authFetchJSON(url) {
    var token = getToken();
    if (!token) return Promise.resolve(null);
    return fetch(url, {
      headers: { 'Authorization': 'Bearer ' + token, 'Accept': 'application/json' },
      cache: 'no-store',
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    });
  }
  // ─────────────── 题目目录 ───────────────
  function validProblems(payload) {
    return !!(payload && Array.isArray(payload.problems) && payload.problems.length && payload.allTags !== undefined);
  }
  function getProblemsCache(opts) {
    opts = opts || {};
    if (!problemsMemory) problemsMemory = readJSON(PROBLEM_KEY);
    var p = problemsMemory;
    if (!validProblems(p)) return null;
    if (!opts.allowStale) {
      // 强缓存：题目目录不看 timestamp 时长，只要求版本键存在；版本变化由 ensureProblems/refresh 处理。
      try { if (localStorage.getItem(PROBLEM_VERSION_KEY) === null) return null; } catch (e) { return null; }
    }
    return p;
  }
  function saveProblemsCache(problems, allTags, version) {
    var payload = { problems: problems, allTags: allTags || [], timestamp: Date.now() };
    try {
      localStorage.setItem(PROBLEM_KEY, JSON.stringify(payload));
      if (version !== undefined && version !== null) localStorage.setItem(PROBLEM_VERSION_KEY, String(version));
    } catch (e) {
      console.warn('[catalog] problem cache write failed:', e && e.message);
      return false;
    }
    problemsMemory = payload;
    emit('moj:catalog:problems-updated', { version: version == null ? null : String(version) });
    return true;
  }
  function ensureProblems(force) {
    if (!force) {
      var cached = getProblemsCache({ allowStale: true });
      var cachedVersion = null;
      try { cachedVersion = localStorage.getItem(PROBLEM_VERSION_KEY); } catch (e) {}
      if (cached && cachedVersion !== null) return Promise.resolve({
        success: true, problems: cached.problems, allTags: cached.allTags,
        version: cachedVersion, fromCache: true,
      });
    }
    if (inflight.problems) return inflight.problems;
    inflight.problems = (async function () {
      try {
        var data = await authFetchJSON('/api/problem?all=1');
        if (!data || !data.success || !Array.isArray(data.problems)) throw new Error('Invalid problem catalog');
        saveProblemsCache(data.problems, data.allTags || [], data.version);
        return { success: true, problems: data.problems, allTags: data.allTags || [], version: data.version };
      } catch (e) {
        console.warn('[catalog] problems refresh failed:', e && e.message);
        return null;
      } finally { inflight.problems = null; }
    })();
    return inflight.problems;
  }
  // ─────────────── 用户目录（四元组）───────────────
  function parseDirectory(payload) {
    if (!payload || payload.version !== 1 || !Array.isArray(payload.users)) return null;
    var users = [], byName = Object.create(null);
    for (var i = 0; i < payload.users.length; i++) {
      var t = payload.users[i];
      if (!Array.isArray(t) || !t[0]) continue;
      var u = { username: String(t[0]), displayName: String(t[1] || t[0]), realName: String(t[2] || ''), schoolId: String(t[3] || 'wyk') };
      users.push(u); byName[u.username] = u;
    }
    var schools = Object.create(null);
    var list = Array.isArray(payload.schools) ? payload.schools : [];
    for (var j = 0; j < list.length; j++) {
      var s = list[j];
      if (Array.isArray(s) && s[0]) schools[String(s[0])] = { id: String(s[0]), name: String(s[1] || s[0]), nameZh: String(s[2] || ''), logo: String(s[3] || '') };
    }
    return { date: String(payload.date || ''), savedAt: Number(payload.savedAt) || 0, revision: String(payload.revision || ''), users: users, byName: byName, schools: schools, schoolsById: schools };
  }
  function loadDirectoryKey(key) {
    var p = readJSON(key);
    return p ? parseDirectory(p) : null;
  }
  function getDirectory() {
    var key = directoryKey();
    if (directoryMemory.key === key && directoryMemory.data) return directoryMemory.data;
    var data = loadDirectoryKey(key);
    if (data) { directoryMemory = { key: key, data: data }; return data; }
    // 新的一天离线／抓取失败：允许读最近一份旧目录作显示兜底。
    var latestKey = '';
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(DIRECTORY_PREFIX) === 0 && k > latestKey) latestKey = k;
      }
    } catch (e) {}
    if (latestKey) { data = loadDirectoryKey(latestKey); if (data) return data; }
    return null;
  }
  function cleanupOldDirectories(keepKey) {
    var junk = [];
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf(DIRECTORY_PREFIX) === 0 && k !== keepKey) junk.push(k);
      }
    } catch (e) {}
    for (var j = 0; j < junk.length; j++) { try { localStorage.removeItem(junk[j]); } catch (e) {} }
  }
  function saveDirectory(data, date) {
    var day = date || hkDate();
    var payload = {
      version: 1, date: day, savedAt: Date.now(),
      users: (data.users || []).map(function (u) { return [String(u.username), String(u.displayName || u.username), String(u.realName || ''), String(u.schoolId || 'wyk')]; }),
      schools: (data.schools || []).map(function (s) { return [String(s.id), String(s.name || s.id || ''), String(s.nameZh || ''), String(s.logo || '')]; }),
    };
    if (data.revision !== undefined && data.revision !== null && String(data.revision) !== '') {
      payload.revision = String(data.revision);
    }
    var key = directoryKey(day);
    try { localStorage.setItem(key, JSON.stringify(payload)); } catch (e) {
      console.warn('[catalog] user directory write failed:', e && e.message);
      return null;
    }
    cleanupOldDirectories(key);
    var parsed = parseDirectory(payload);
    directoryMemory = { key: key, data: parsed };
    emit('moj:catalog:directory-updated', { date: day, count: parsed.users.length });
    return parsed;
  }
  // 共享一次网络请求；ensureDirectory(true) 与 revalidateDirectory 可同时复用。
  function requestDirectory() {
    if (inflight.directory) return inflight.directory;
    inflight.directory = (async function () {
      try {
        var data = await authFetchJSON('/api/users?action=directory');
        if (!data || !data.success || !Array.isArray(data.users) || !data.users.length) throw new Error('Invalid user directory');
        return data;
      } catch (e) {
        console.warn('[catalog] user directory refresh failed:', e && e.message);
        return null;
      } finally { inflight.directory = null; }
    })();
    return inflight.directory;
  }
  function ensureDirectory(force) {
    var key = directoryKey();
    if (!force) {
      var hit = directoryMemory.key === key && directoryMemory.data ? directoryMemory.data : loadDirectoryKey(key);
      if (hit) { directoryMemory = { key: key, data: hit }; return Promise.resolve(hit); }
    }
    if (inflight.directoryEnsure) return inflight.directoryEnsure;
    var pending = requestDirectory().then(function (data) {
      if (!data) return getDirectory();
      var saved = saveDirectory(data);
      if (!saved) console.warn('[catalog] user directory refresh failed:', 'Cache write failed');
      return saved || getDirectory();
    });
    inflight.directoryEnsure = pending;
    pending.then(function (res) {
      if (inflight.directoryEnsure === pending) inflight.directoryEnsure = null;
      return res;
    }, function () { if (inflight.directoryEnsure === pending) inflight.directoryEnsure = null; });
    return pending;
  }
  // 先返回本地快照，再由调用方在后台校验服务端内容指纹；revision 相同不写盘、不广播。
  function revalidateDirectory() {
    var key = directoryKey();
    var current = directoryMemory.key === key && directoryMemory.data ? directoryMemory.data : loadDirectoryKey(key);
    return requestDirectory().then(function (data) {
      if (!data) return current || getDirectory();
      var nextRevision = String(data.revision || '');
      if (current && nextRevision && current.date === hkDate() && current.revision === nextRevision) return current;
      return saveDirectory(data) || current || getDirectory();
    });
  }
  // ─────────────── 本地搜索：前缀优先，包含兜底 ───────────────
  function fold(s) { return String(s == null ? '' : s).trim().toLocaleLowerCase(); }
  function matchScore(q, values) {
    var best = Infinity;
    for (var i = 0; i < values.length; i++) {
      var s = fold(values[i]); if (!s) continue;
      var score = Infinity;
      if (s === q) score = i;
      else if (s.indexOf(q) === 0) score = 10 + i * 2 + Math.min(s.length - q.length, 20) / 100;
      else if (q.length >= 2) { var at = s.indexOf(q); if (at > 0) score = 100 + i * 4 + Math.min(at, 50) / 100; }
      if (score < best) best = score;
    }
    return best;
  }
  function searchProblems(query, limit) {
    limit = limit || 6;
    var q = fold(query);
    if (!q) return Promise.resolve([]);
    return ensureProblems().then(function () {
      var cache = getProblemsCache() || getProblemsCache({ allowStale: true });
      if (!cache) return [];
      var hits = [];
      for (var i = 0; i < cache.problems.length; i++) {
        var p = cache.problems[i];
        var score = matchScore(q, [p.id, p.name]);
        if (score < Infinity) hits.push({ score: score, item: p });
      }
      hits.sort(function (a, b) { return a.score - b.score || String(a.item.id).localeCompare(String(b.item.id), undefined, { numeric: true }); });
      return hits.slice(0, limit).map(function (h) { return h.item; });
    });
  }
  function searchUsers(query, limit) {
    limit = limit || 6;
    var q = fold(query);
    if (!q) return Promise.resolve([]);
    return ensureDirectory().then(function () {
      var dir = getDirectory();
      if (!dir) return [];
      var hits = [];
      for (var i = 0; i < dir.users.length; i++) {
        var u = dir.users[i];
        var score = matchScore(q, [u.username, u.displayName, u.realName]);
        if (score < Infinity) hits.push({ score: score, item: u });
      }
      hits.sort(function (a, b) { return a.score - b.score || a.item.username.localeCompare(b.item.username); });
      return hits.slice(0, limit).map(function (h) {
        var u = h.item;
        return { username: u.username, displayName: u.displayName, realName: u.realName, schoolId: u.schoolId, school: dir.schools[u.schoolId] || null };
      });
    });
  }
  function getUser(username) {
    var dir = getDirectory();
    return dir ? (dir.byName[username] || null) : null;
  }
  function hydrateUser(entry) {
    var u = getUser(entry && entry.username);
    return Object.assign({}, entry, {
      displayName: (u && u.displayName) || entry.username,
      realName: (u && u.realName) || '',
      schoolId: (u && u.schoolId) || '',
    });
  }
  function ensureAll() {
    if (!getToken()) return Promise.resolve(null);
    return Promise.all([ensureProblems(), ensureDirectory()]);
  }
  window.MojCatalog = {
    PROBLEM_KEY: PROBLEM_KEY, PROBLEM_VERSION_KEY: PROBLEM_VERSION_KEY, DIRECTORY_PREFIX: DIRECTORY_PREFIX,
    hkDate: hkDate, directoryKey: directoryKey,
    ensureAll: ensureAll, ensureProblems: ensureProblems, ensureDirectory: ensureDirectory, revalidateDirectory: revalidateDirectory,
    getProblemsCache: getProblemsCache, saveProblemsCache: saveProblemsCache, refreshProblems: function () { return ensureProblems(true); },
    getDirectory: getDirectory, saveDirectory: saveDirectory,
    getUser: getUser, hydrateUser: hydrateUser,
    searchProblems: searchProblems, searchUsers: searchUsers,
  };
  window.addEventListener('storage', function (e) {
    if (!e || !e.key || e.key === PROBLEM_KEY || e.key === PROBLEM_VERSION_KEY) problemsMemory = null;
    if (!e || !e.key || e.key.indexOf(DIRECTORY_PREFIX) === 0) directoryMemory = { key: '', data: null };
  });
  // 已登录访问任意页面就立即开始检查；fetch 是异步的，不阻塞当前页面解析。
  if (getToken()) {
    setTimeout(function () { ensureAll(); }, 0);
  }
})();
;
/* app.js */
// app.js - 全局初始化
(function() {
  // 初始化应用
  // ═══════════════════════════════════════════════════
// PWA：強制從 OS 啟動
// ═══════════════════════════════════════════════════
(function forcePWAHome() {
  // 檢測是否以 PWA standalone 模式打開
  if (window.top !== window.self) return;
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches;
  if (!isStandalone) return;                       // 瀏覽器模式 → 不重定向
  if (location.pathname.startsWith('/os')) return; // 已在 OS → 不重定向
  if (location.pathname.startsWith('/admin')) return; // 管理端 → 不重定向
  // 本次 PWA 會話是否已經進過 OS？
  // 沒進過 → 第一次從圖標啟動，重定向到 /os
  // 進過   → 是 OS 內部導航，放行
  try {
    if (!sessionStorage.getItem('pwaEnteredOS')) {
      sessionStorage.setItem('pwaEnteredOS', '1');
      location.replace('/os' + location.search + location.hash);
    }
  } catch (e) {
    // sessionStorage 不可用時，保守處理：不重定向
  }
})();
  initApp();
  function initApp() {
    const currentUser = (typeof getCurrentUser === 'function') ? getCurrentUser() : { displayName: 'Guest' };
    const displayName = currentUser ? (currentUser.displayName || currentUser.username || 'Guest') : 'Guest';
    const usernameSpan = document.getElementById('currentUsername');
    const clockEl = document.getElementById('clockTime');
    const logoutBtnHeader = document.getElementById('logoutBtnHeader');
    const sidebar = document.getElementById('sidebarContainer');
    const topbarLeft = document.querySelector('.topbar-left');
    const topbarRight = document.querySelector('.topbar-right');
    const mobileToggle = document.getElementById('sidebarToggle');
    if (usernameSpan) usernameSpan.textContent = displayName;
    // GMT+8 时钟
    function getGMT8Date(date) {
      const utc = date.getTime() + (date.getTimezoneOffset() * 60000);
      return new Date(utc + (8 * 3600000));
    }
    function updateClock() {
      if (!clockEl) return;
      const gmt8 = getGMT8Date(new Date());
      const time = [gmt8.getHours(), gmt8.getMinutes(), gmt8.getSeconds()]
          .map(v => String(v).padStart(2, '0')).join(':');
      clockEl.textContent = time;
    }
    updateClock();
    setInterval(updateClock, 500);
    // 退出按钮
    if (logoutBtnHeader) {
      logoutBtnHeader.addEventListener('click', (e) => {
        e.stopPropagation();
        if (typeof isLoggedIn === 'function' && !isLoggedIn()) {
          // 未登录时不处理
        } else {
          if (typeof logout === 'function') logout();
          localStorage.removeItem('sidebarOpen');
          window.location.href = '/';
        }
      });
    }
    function updateAuthUI() {
      const loggedIn = typeof isLoggedIn === 'function' && isLoggedIn();
      if (logoutBtnHeader) logoutBtnHeader.style.display = loggedIn ? 'block' : 'none';
      if (usernameSpan) {
        const user = loggedIn ? getCurrentUser() : null;
        usernameSpan.textContent = user ? (user.displayName || user.username) : 'Guest';
      }
    }
    updateAuthUI();
    // 监听其他标签页的登录状态变化
    window.addEventListener('authChanged', (e) => {
      updateAuthUI();
    });
    // 窗口大小变化响应
    window.addEventListener('resize', () => {
      if (!sidebar) return;
      if (window.innerWidth > 768) {
        document.body.classList.remove('sidebar-closed');
      }
    });
    // 键盘快捷键 Ctrl+B
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.key === 'b') {
        e.preventDefault();
        if (sidebar) {
          sidebar.classList.toggle('open');
          const isOpen = sidebar.classList.contains('open');
          document.body.classList.toggle('sidebar-closed', !isOpen);
          if (window.innerWidth <= 768) {
            localStorage.setItem('sidebarOpen', isOpen);
          }
        }
      }
    });
    // 侧边栏链接高亮
    const sidebarLinks = document.querySelectorAll('a.sidebar-link');
    const currentPath = window.location.pathname;
    sidebarLinks.forEach(link => {
      const href = link.getAttribute('href');
      if (href && currentPath.endsWith(href)) link.classList.add('active');
      link.addEventListener('click', function() {
        if (window.innerWidth <= 768 && sidebar) {
          sidebar.classList.remove('open');
          document.body.classList.add('sidebar-closed');
          localStorage.setItem('sidebarOpen', 'false');
        }
      });
    });
    // 登录模态框（保留）
    const loginModal = document.getElementById('loginModal');
    const closeModalBtn = document.getElementById('closeModalBtn');
    const modalForm = document.getElementById('modalLoginForm');
    const modalUsername = document.getElementById('modalUsername');
    const modalPassword = document.getElementById('modalPassword');
    const modalError = document.getElementById('modalLoginError');
    const loginSubmitBtn = document.querySelector('#modalLoginForm .login-btn');
    function hideLoginModal() {
      if (loginModal) loginModal.style.display = 'none';
      if (modalError) modalError.classList.add('hidden');
      if (modalForm) modalForm.reset();
      window._pendingLoginCallback = null;
      resetLoginButton();
    }
    function resetLoginButton() {
      if (loginSubmitBtn) {
        loginSubmitBtn.disabled = false;
        loginSubmitBtn.textContent = 'Sign In';
        loginSubmitBtn.style.background = '';
      }
    }
    function setLoginButtonCooldown() {
      if (loginSubmitBtn) {
        loginSubmitBtn.disabled = true;
        loginSubmitBtn.textContent = 'Logging in...';
        loginSubmitBtn.style.background = '#a0c4ff';
      }
    }
    if (modalForm) {
      modalForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const username = modalUsername.value.trim();
        const password = modalPassword.value;
        if (!username || !password) {
          if (modalError) {
            modalError.textContent = 'Please enter both fields.';
            modalError.classList.remove('hidden');
          }
          return;
        }
        setLoginButtonCooldown();
        try {
          const result = await login(username, password);
          if (result.success) {
            updateAuthUI();
            hideLoginModal();
            if (window._pendingLoginCallback) {
              window._pendingLoginCallback();
              window._pendingLoginCallback = null;
            } else {
              location.reload();
            }
          } else {
            if (modalError) {
              modalError.textContent = result.message;
              modalError.classList.remove('hidden');
            }
            resetLoginButton();
          }
        } catch (err) {
          if (modalError) {
            modalError.textContent = 'Network error. Please try again.';
            modalError.classList.remove('hidden');
          }
          resetLoginButton();
        }
      });
    }
    if (closeModalBtn) closeModalBtn.addEventListener('click', hideLoginModal);
    if (loginModal) loginModal.addEventListener('click', (e) => { if (e.target === loginModal) hideLoginModal(); });
    // 受保护链接拦截
    document.addEventListener('click', function(e) {
      const target = e.target.closest('.require-login');
      if (!target) return;
      if (typeof isLoggedIn === 'function' && !isLoggedIn()) {
        e.preventDefault();
        e.stopPropagation();
        const targetUrl = target.getAttribute('href') || target.getAttribute('data-href') || '';
        const currentPath = targetUrl || (window.location.pathname + window.location.search);
        window.location.href = `/login?redirect=${encodeURIComponent(currentPath)}`;
      }
    }, true);
    // 恢复用户偏好设置
    const savedTheme = localStorage.getItem('theme') || 'light';
    if (savedTheme === 'dark' || savedTheme === 'scifi') {
      document.documentElement.setAttribute('data-theme', savedTheme);
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
    const savedFontSize = localStorage.getItem('fontSize');
    if (savedFontSize) {
      document.documentElement.style.fontSize = savedFontSize + 'px';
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
    // 3D 按钮：纯视觉偏好，缺省关闭
    if (localStorage.getItem('ui3d') === 'true') {
      document.body.classList.add('ui-3d');
    } else {
      document.body.classList.remove('ui-3d');
    }
    console.log(`WYK Maths Team ready. Welcome, ${displayName}!`);
  }
})();
(function() {
  // 打包版 WebView 的 User-Agent 會包含 'WYKApp'
  // 網頁版（Safari / Chrome / Edge…）不會
  const IS_PACKAGED_APP = /WYKApp/.test(navigator.userAgent);
  if (!IS_PACKAGED_APP) return;
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then((reg) => console.log('[App] SW registered:', reg.scope))
      .catch((err) => console.warn('[App] SW registration failed:', err));
  });
})();
// 系统消息不再用浮窗提示：它每次心跳都会重新弹出来，关掉也只安静到下 3 分钟，
// 结果就是没人再看。改由 heartbeat.js 点亮侧栏 Messages 的红点。
// pk 的通知弹窗在 pk-notify.js 里，与这里无关，保持原样。
;
/* topbar.js */
// topbar.js
(function() {
  console.log('topbar.js executing...');
  function getCurrentUserName() {
    try {
      if (typeof getCurrentUser === 'function') {
        const user = getCurrentUser();
        return user?.displayName || user?.username || 'guest';
      }
    } catch(e) { console.error('getCurrentUser error:', e); }
    return 'guest';
  }
  const container = document.getElementById('topbarContainer');
  if (!container) {
    console.error('topbarContainer not found!');
    return;
  }
  const username = getCurrentUserName();
  const loggedIn = (typeof isLoggedIn === 'function') && isLoggedIn();
  let realUsername = 'guest';
  if (typeof getCurrentUser === 'function') {
    const user = getCurrentUser();
    realUsername = user?.username || 'guest';
  }
  // 判断移动端
  const isMobile = window.innerWidth <= 768;
  // 移动端截断用户名
  let displayUsername = username;
  if (isMobile && username.length > 7) {
    displayUsername = username.substring(0, 4) + '...';
  }
  // ---------- 头像缓存 ----------
  let avatarCache = null;
  function getCachedAvatar() {
    if (avatarCache !== null) return avatarCache;
    const cached = sessionStorage.getItem('userAvatar_' + realUsername);
    if (cached) {
      try {
        const data = JSON.parse(cached);
        if (Date.now() - data.timestamp < 3600 * 1000) {
          avatarCache = data.url;
          return avatarCache;
        }
      } catch(e) {}
    }
    return null;
  }
  function setCachedAvatar(url) {
    avatarCache = url;
    try {
      sessionStorage.setItem('userAvatar_' + realUsername, JSON.stringify({ url, timestamp: Date.now() }));
    } catch(e) {}
  }
  // ---------- 加载头像 ----------
  async function loadUserAvatar() {
    const avatarImg = document.getElementById('userAvatar');
    if (!avatarImg) return;
    const cached = getCachedAvatar();
    if (cached) {
      avatarImg.src = cached;
      avatarImg.style.display = 'inline-block';
      return;
    }
    if (!loggedIn || !realUsername) return;
    try {
      const data = await apiCall(`/api/users?action=pfp&username=${encodeURIComponent(realUsername)}`);
      if (data.success && data.pfp) {
        avatarImg.src = data.pfp;
        avatarImg.style.display = 'inline-block';
        setCachedAvatar(data.pfp);
      } else {
        avatarImg.style.display = 'none';
      }
    } catch (err) {
      console.warn('Failed to load avatar:', err);
      avatarImg.style.display = 'none';
    }
  }
  //  格式化数字（100K, 23M）
  function formatTokens(n) {
    if (n === undefined || n === null) return '0';
    const num = Number(n);
    if (isNaN(num)) return '0';
    const absNum = Math.abs(num);
    const sign = num < 0 ? '-' : '';
    if (absNum >= 1_000_000_000_000){
      return sign + (absNum / 1_000_000_000_000).toFixed(2).replace(/\.0$/, '') + 'T';
    }
    if (absNum >= 1_000_000_000){
      return sign + (absNum / 1_000_000_000).toFixed(2).replace(/\.0$/, '') + 'B';
    }
    if (absNum >= 1_000_000) {
      return sign + (absNum / 1_000_000).toFixed(2).replace(/\.0$/, '') + 'M';
    }
    if (absNum >= 10_000) {
      return sign + (absNum / 1_000).toFixed(0) + 'K';
    }
    if (absNum >= 1_000) {
      return sign + (absNum / 1_000).toFixed(1).replace(/\.0$/, '') + 'K';
    }
    return sign + absNum;
  }
  // Token 图标。
  function tokenIcon(which, size) {
    let genshin = false;
    try { genshin = localStorage.getItem('genshinIcons') === 'true'; } catch (e) { genshin = false; }
    if (genshin) {
      const src = which === 'daily' ? '/assets/img/ml.png' : '/assets/img/ys.png';
      return `<img src="${src}" alt="" style="width:${size}px;height:${size}px;object-fit:contain;">`;
    }
    const cls = which === 'daily' ? 'fa-bolt' : 'fa-coins';
    return `<i class="fas ${cls}" style="color:#f1c40f;"></i>`;
  }
  // ---------- 顶栏 Token 数量本地缓存（按用户名隔离） ----------
  const TOPBAR_TOKEN_CACHE_PREFIX = 'topbarTokens_v1:';
  function tokenCacheKey() {
    return TOPBAR_TOKEN_CACHE_PREFIX + realUsername;
  }
  function readCachedTokens() {
    if (!loggedIn || !realUsername || realUsername === 'guest') return null;
    try {
      const raw = localStorage.getItem(tokenCacheKey());
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!data || typeof data.daily !== 'number' || typeof data.global !== 'number') return null;
      if (!Number.isFinite(data.daily) || !Number.isFinite(data.global)) return null;
      return { daily: data.daily, global: data.global };
    } catch (e) { return null; }
  }
  function writeCachedTokens(daily, global) {
    if (!loggedIn || !realUsername || realUsername === 'guest') return;
    const d = Number(daily), g = Number(global);
    if (!Number.isFinite(d) || !Number.isFinite(g)) return;
    try {
      localStorage.setItem(tokenCacheKey(), JSON.stringify({ daily: d, global: g }));
    } catch (e) { /* 隐私模式 / 配额不足时忽略，页面照常使用 API 值 */ }
  }
  //  暴露全局更新方法，供其他地方直接调用
  window.updateTopbarTokens = function(daily, global) {
    if (!loggedIn) return;
    writeCachedTokens(daily, global);
    const displayEl = document.getElementById('tokenDisplay');
    const dailyExactEl = document.getElementById('tokenDailyExact');
    const globalExactEl = document.getElementById('tokenGlobalExact');
    if (displayEl) {
      const dailyLow = Number(daily) < 3000 ? ' is-low' : '';
      const globalLow = Number(global) < 0 ? ' is-low' : '';
      const oldHtml = displayEl.innerHTML;
      displayEl.innerHTML =
        '<span class="token-chip token-chip--daily' + dailyLow + '" title="Daily tokens: ' + Number(daily).toLocaleString() + '">' +
          tokenIcon('daily', 16) + '<span class="token-value">' + formatTokens(daily) + '</span>' +
        '</span>' +
        '<span class="token-sep" aria-hidden="true"></span>' +
        '<span class="token-chip token-chip--global' + globalLow + '" title="Global tokens: ' + Number(global).toLocaleString() + '">' +
          tokenIcon('global', 16) + '<span class="token-value">' + formatTokens(global) + '</span>' +
        '</span>';
      if (dailyExactEl) {
        dailyExactEl.textContent = Number(daily).toLocaleString();
        dailyExactEl.style.color = Number(daily) < 3000 ? '#ff9b95' : '#f8fafc';
      }
      if (globalExactEl) {
        globalExactEl.textContent = Number(global).toLocaleString();
        globalExactEl.style.color = Number(global) < 0 ? '#ff9b95' : '#ffe08a';
      }
      if (oldHtml !== '' && oldHtml !== displayEl.innerHTML) {
        displayEl.classList.remove('topbar-token-pop');
        void displayEl.offsetWidth;
        displayEl.classList.add('topbar-token-pop');
      }
    }
  };
  async function loadTokens() {
    if (!loggedIn) return;
    try {
      const res = await apiCall('/api/token');
      if (res.success) {
        window.updateTopbarTokens(res.daily, res.global);
      }
    } catch(e) {}
  }
  // ---------- 下拉切换（User） ----------
  function toggleDropdown(e) {
    if (e) e.stopPropagation();
    if (!loggedIn) {
      const currentPath = window.location.pathname + window.location.search;
      window.location.href = `/login?redirect=${encodeURIComponent(currentPath)}`;
      return;
    }
    const dropdown = document.getElementById('userDropdown');
    if (!dropdown) return;
    const isVisible = dropdown.style.display === 'block';
    dropdown.style.display = isVisible ? 'none' : 'block';
  }
  function closeDropdown(e) {
    const dropdown = document.getElementById('userDropdown');
    const menu = document.getElementById('userMenu');
    if (!dropdown || !menu) return;
    if (menu.contains(e.target)) return;
    dropdown.style.display = 'none';
  }
  function performLogout() {
    if (typeof logout === 'function') logout();
    localStorage.removeItem('sidebarOpen');
    window.location.href = '/index.html';
  }
  // ---------- 移动端侧边栏切换 ----------
  function toggleSidebarMobile(e) {
    e.stopPropagation();
    if (typeof window.toggleSidebar === 'function') {
      window.toggleSidebar();
    } else {
      const sidebar = document.getElementById('sidebarContainer');
      if (!sidebar) return;
      sidebar.classList.toggle('open');
      const isOpen = sidebar.classList.contains('open');
      if (isOpen) {
        sidebar.style.transform = 'translateY(0)';
        document.body.classList.remove('sidebar-closed');
        if (window.innerWidth <= 768) localStorage.setItem('sidebarOpen', 'true');
      } else {
        sidebar.style.transform = 'translateY(-100%)';
        document.body.classList.add('sidebar-closed');
        if (window.innerWidth <= 768) localStorage.setItem('sidebarOpen', 'false');
      }
    }
  }
  // ---------- 桌面端侧边栏隐藏/显示 ----------
  const SIDEBAR_HIDDEN_KEY = 'sidebarHiddenDesktop';
  function applyDesktopSidebarState(hidden) {
    if (hidden) {
      document.body.classList.add('sidebar-hidden-desktop');
    } else {
      document.body.classList.remove('sidebar-hidden-desktop');
    }
    const iconEl = document.querySelector('#fullscreenToggleBtn i');
    if (iconEl) {
      iconEl.className = hidden ? 'fa-solid fa-angles-right' : 'fa-solid fa-angles-left';
    }
  }
  function toggleDesktopSidebar(e) {
    if (e) e.stopPropagation();
    if (window.innerWidth <= 768) return;
    const isHidden = document.body.classList.contains('sidebar-hidden-desktop');
    const newHidden = !isHidden;
    applyDesktopSidebarState(newHidden);
    try { localStorage.setItem(SIDEBAR_HIDDEN_KEY, newHidden ? '1' : '0'); } catch (e) {}
  }
  // ---------- 构建 Topbar HTML ----------
  let topbarHTML = `
    <div class="topbar-left">
      <span class="brand-name">
        <a href="/" class="brand-link">
          <img src="/favicon.svg" alt="Home" class="brand-logo" id="brandIcon">
          ${isMobile?'':`<span class="brand-text">WYK Maths Team</span>`}
        </a>
      </span>
    </div>
    <div class="topbar-right">
  `;
  if (loggedIn) {
    topbarHTML += `
      <div class="token-menu" id="tokenMenu">
        <div id="tokenDisplay" class="token-display-box" title="Click for details"></div>
        <div id="tokenDropdown" class="token-dropdown">
          <div class="token-detail-row">
            <span>${tokenIcon('daily', 20)} Daily free:</span>
            <strong id="tokenDailyExact">0</strong>
          </div>
          <div class="token-detail-row">
            <span style="display: flex; align-items: center; gap: 6px;">
              ${tokenIcon('global', 20)}
              Global:
            </span>
            <strong id="tokenGlobalExact">0</strong>
          </div>
        </div>
      </div>
    `;
  }
  if (loggedIn) {
    topbarHTML += `
      <div class="user-menu" id="userMenu">
        <div class="user-box" id="userBox">
          <!-- 点击左边去 Profile -->
          <div class="user-box-left" id="userBoxLeft">
            <span class="user-avatar-wrap">
              <img id="userAvatar" src="" alt="" class="user-box-avatar">
              <span class="user-avatar-fallback" aria-hidden="true">${escapeHtml(String(displayUsername || '?').trim().charAt(0).toUpperCase() || '?')}</span>
            </span>
            <span id="currentUsername" class="user-box-name">${escapeHtml(displayUsername)}</span>
          </div>
          <!-- 点击右边开下拉 -->
          <div class="user-box-right" id="userBoxArrow">
            <i class="fa fa-caret-down"></i>
          </div>
        </div>
        <div id="userDropdown" class="user-dropdown">
          <a href="/users/${encodeURIComponent(realUsername)}" class="dropdown-item">
            <i class="fa fa-user fa-fw"></i> Profile
          </a>
          <a href="/settings" class="dropdown-item">
            <i class="fa fa-pencil fa-fw"></i> Settings
          </a>
          <button class="logout-btn" id="logoutBtnHeader">
            <i class="fa fa-sign-out fa-fw"></i> Logout
          </button>
        </div>
      </div>
    `;
  } else {
    //  添加了 align-items: center 强行垂直居中
    topbarHTML += `
      <div class="user-menu" id="userMenu" style="align-items: center;">
        <a href="/login?redirect=${encodeURIComponent(window.location.pathname + window.location.search)}" class="login-btn-header">
          <i class="fa fa-sign-in-alt fa-fw"></i> Login
        </a>
      </div>
    `;
  }
  if (isMobile) {
    topbarHTML += `
      <button class="topbar-sidebar-toggle" id="mobileSidebarToggle" title="Menu">
        ☰
      </button>
    `;
  }
  topbarHTML += `
      <button class="topbar-fullscreen-toggle" id="fullscreenToggleBtn" title="Toggle sidebar">
        <i class="fa-solid fa-angles-left"></i>
      </button>
      <div class="clock">
        <span class="clock-time" id="clockTime">00:00:00</span>
      </div>
    </div>
  `;
  //  渲染 HTML
  container.innerHTML = topbarHTML;
  // 先用 localStorage 缓存立刻显示 token 数量，随后由 loadTokens() 的 API 结果覆盖。
  if (loggedIn) {
    const cachedTokens = readCachedTokens();
    if (cachedTokens) window.updateTopbarTokens(cachedTokens.daily, cachedTokens.global);
  }
  // ==========================================
  //  渲染完之后再绑定事件
  // ==========================================
  // 1. 绑定 Token 下拉事件
  const tokenDisplayBtn = document.getElementById('tokenDisplay');
  const tokenDropdownMenu = document.getElementById('tokenDropdown');
  const tokenMenuContainer = document.getElementById('tokenMenu');
  if (tokenDisplayBtn && tokenDropdownMenu) {
    tokenDisplayBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isVisible = tokenDropdownMenu.style.display === 'block';
      tokenDropdownMenu.style.display = isVisible ? 'none' : 'block';
    });
    document.addEventListener('click', (e) => {
      if (tokenMenuContainer && !tokenMenuContainer.contains(e.target)) {
        tokenDropdownMenu.style.display = 'none';
      }
    });
  }
  // 2. 绑定其他事件
  const mobileToggle = document.getElementById('mobileSidebarToggle');
  if (mobileToggle) {
    mobileToggle.addEventListener('click', toggleSidebarMobile);
  }
  const fullscreenBtn = document.getElementById('fullscreenToggleBtn');
  if (fullscreenBtn) {
    fullscreenBtn.addEventListener('click', toggleDesktopSidebar);
  }
  //  拆分 User 的点击事件
  const userBoxLeft = document.getElementById('userBoxLeft');
  if (userBoxLeft) {
    userBoxLeft.addEventListener('click', (e) => {
      e.stopPropagation();
      if (realUsername !== 'guest') {
        window.location.href = `/users/${encodeURIComponent(realUsername)}`;
      }
    });
  }
  const userBoxArrow = document.getElementById('userBoxArrow');
  if (userBoxArrow) {
    userBoxArrow.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleDropdown(e);
    });
  }
  const logoutBtn = document.getElementById('logoutBtnHeader');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      performLogout();
    });
  }
  window.toggleDropdown = toggleDropdown;
  window.performLogout = performLogout;
  document.addEventListener('click', closeDropdown);
  if (loggedIn && realUsername) {
    setTimeout(loadUserAvatar, 100);
  }
  if(loggedIn){
    setTimeout(loadTokens, 200);
  }
  try {
    if (window.innerWidth > 768 && localStorage.getItem(SIDEBAR_HIDDEN_KEY) === '1') {
      applyDesktopSidebarState(true);
    }
  } catch (e) { /* ignore */ }
  function updateClock() {
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    const el = document.getElementById('clockTime');
    if (el) el.textContent = timeStr;
  }
  setInterval(updateClock, 1000);
  updateClock();
  function escapeHtml(str) {
    return String(str).replace(/[&<>]/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[m]));
  }
  // ---------- 样式 ----------
  const style = document.createElement('style');
  style.textContent = `
    /* ===== 基础布局 ===== */
    .topbar { overflow-y: visible !important; z-index: 9998 !important; padding: 0 0 0 24px !important; }
    .topbar-right {
      display: flex;
      align-items: stretch;
      gap: 12px;
      height: 100%;
      padding-right: 24px;
    }
    .topbar-right > .clock,
    .topbar-right > .topbar-fullscreen-toggle {
      align-self: center;
    }
    /* ===== 用户框 ===== */
    .user-menu {
      position: relative;
      z-index: 9999 !important;
      /* 这里不设置 align-self: stretch，避免影响到内部按钮 */
      display: flex;
      height: 100%;
    }
    /* 针对已登录状态的 user-menu，继续保持拉伸 */
    #userMenu:has(.user-box) {
      align-self: stretch;
      align-items: stretch;
    }
    .user-box {
      display: flex;
      align-items: stretch;
      height: 100%;
      background: rgba(255,255,255,0.06);
      overflow: hidden;
      user-select: none;
      transition: background 0.15s ease;
    }
    .user-box:hover { background: rgba(255,255,255,0.1); }
    .user-box-left {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 0 14px;
      transition: background 0.15s ease;
      min-width: 0;
      cursor: pointer;
    }
    .user-box-left:hover { background: rgba(255,255,255,0.08); }
    .user-box-avatar {
      width: 28px; height: 28px; border-radius: 50%;
      object-fit: cover; display: none; flex-shrink: 0;
    }
    .user-box-name {
      font-weight: 500; font-size: 0.9rem; color: #ffffff;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 180px;
    }
    .user-box-right {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 40px;
      background: rgba(255,255,255,0.08);
      border-left: 1px solid rgba(255,255,255,0.12);
      transition: background 0.15s ease;
      color: #ffffff;
      font-size: 0.8rem;
      cursor: pointer;
    }
    .user-box-right:hover { background: rgba(255,255,255,0.18); }
    .user-box.open .user-box-right i,
    .user-menu.open .user-box-right i { transform: rotate(180deg); }
    .user-box-right i { transition: transform 0.2s ease; }
    /* ===== 下拉菜单 ===== */
    .user-dropdown {
      display: none;
      position: absolute;
      top: calc(100% + 6px);
      right: 0;
      background: var(--card-bg, #fff);
      border-radius: var(--radius-sm, 6px);
      box-shadow: var(--shadow-md, 0 4px 12px rgba(0,0,0,0.15));
      min-width: 160px;
      overflow: hidden;
      z-index: 99999;
    }
    .user-dropdown .dropdown-item,
    .user-dropdown .logout-btn {
      display: flex; align-items: center; gap: 8px; width: 100%;
      padding: 11px 18px; background: var(--card-bg, #fff);
      color: var(--text-primary, #212529); text-decoration: none;
      font-size: 0.9rem; font-weight: 500; border: none; cursor: pointer;
      text-align: left; transition: background 0.15s;
    }
    .user-dropdown .dropdown-item:hover { background: #f0f2f5; }
    .user-dropdown .logout-btn { color: var(--danger, #dc3545); }
    .user-dropdown .logout-btn:hover { background: #fef2f2; }
    /* ===== 全屏按钮 ===== */
    .topbar-fullscreen-toggle {
      background: rgba(255,255,255,0.08); border: none; color: var(--topbar-text, #e0e0e0);
      width: 36px; height: 36px; border-radius: 50%; cursor: pointer;
      display: flex; align-items: center; justify-content: center;
      font-size: 0.95rem; transition: background 0.2s;
    }
    .topbar-fullscreen-toggle:hover { background: rgba(255,255,255,0.18); color: #fff; }
    /*  恢复蓝色，并在内部强制垂直居中 */
    .login-btn-header {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      height: 34px; /* 定死高度 */
      padding: 0 16px;
      margin: 0;
      background: var(--accent, #4a90d9) !important; /* 恢复蓝色 */
      color: #fff !important;
      border: none; /* 蓝色按钮不要边框更干净 */
      border-radius: 20px;
      text-decoration: none;
      font-size: 0.9rem;
      font-weight: 600;
      transition: background 0.2s ease;
      cursor: pointer;
    }
    .login-btn-header:hover {
      background: var(--accent-hover, #3a7bc8) !important; /* 恢复 hover 颜色 */
    }
    /* ===== 深色模式 ===== */
    [data-theme="dark"] .user-dropdown { background: #1e1e1e; border: 1px solid #444; }
    [data-theme="dark"] .user-dropdown .dropdown-item,
    [data-theme="dark"] .user-dropdown .logout-btn { background: #1e1e1e; color: #e0e0e0; }
    [data-theme="dark"] .user-dropdown .dropdown-item:hover,
    [data-theme="dark"] .user-dropdown .logout-btn:hover { background: #2a2a2a; }
    [data-theme="scifi"] .user-dropdown .dropdown-item:hover,
    [data-theme="scifi"] .user-dropdown .logout-btn:hover { background: #0f2231; }
    [data-theme="scifi"] .user-dropdown .logout-btn:hover { background: #2a1118; }
    [data-theme="dark"] .user-dropdown .logout-btn { color: #f85149; }
    [data-theme="dark"] .user-dropdown .logout-btn:hover { background: #3a1a1a; }
    /* ===== 桌面端侧边栏隐藏状态 ===== */
    @media (min-width: 769px) {
      .sidebar { transition: transform 0.3s ease !important; }
      body.sidebar-hidden-desktop .sidebar { transform: translateX(-100%) !important; }
      body.sidebar-hidden-desktop { padding-left: 0 !important; }
    }
    /* ===== Token 跳动特效 ===== */
    @keyframes tokenPop {
      0% { transform: scale(1); opacity: 0.8; }
      50% { transform: scale(1.15); opacity: 1; text-shadow: 0 0 10px rgba(255,255,255,0.6); }
      100% { transform: scale(1); opacity: 1; }
    }
    .topbar-token-pop { animation: tokenPop 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275); }
    /* ===== Token 下拉菜单 ===== */
    .token-menu { position: relative; display: flex; align-items: center; margin-right: 15px; }
    .token-display-box {
      display: flex; align-items: center; font-family: monospace; font-size: 14px;
      background: rgba(255,255,255,0.08); padding: 4px 12px; border-radius: 12px;
      cursor: pointer; transition: background 0.15s; user-select: none;
    }
    .token-display-box:hover { background: rgba(255,255,255,0.15); }
    .token-dropdown {
      display: none; position: absolute; top: calc(100% + 8px); right: 0;
      background: #1e1e1e; border: 1px solid #444; border-radius: 6px;
      box-shadow: 0 4px 12px rgba(0,0,0,0.5); min-width: 180px;
      z-index: 99999; padding: 6px 0;
    }
    .token-detail-row {
      display: flex; justify-content: space-between; align-items: center;
      padding: 8px 16px; font-size: 13px; color: #ccc;
    }
    .token-detail-row strong { font-family: monospace; font-size: 14px; color: #fff; }
    /* ===== 移动端 ===== */
    @media (max-width: 768px) {
      .topbar { padding: 0 12px !important; }
      .topbar-right { padding-right: 0; gap: 8px; align-items: center; }
      .clock { display: none !important; }
      .topbar-fullscreen-toggle { display: none !important; }
      .brand-name a { font-size: 14px !important; }
      .brand-text { font-size: 14px !important; }
      .user-box-avatar { width: 22px !important; height: 22px !important; }
      .user-box-name { font-size: 0.8rem; max-width: 90px; }
      .user-box-left { padding: 0 10px; }
      .user-box-right { width: 32px; font-size: 0.7rem; }
      .login-btn-header { font-size: 0.8rem; padding: 0 12px; height: 32px; }
      .user-dropdown { right: 0; left: auto; min-width: 130px; }
    }
    /* ═══════════════════════════════════════════════════════════
       UI refresh: topbar — glass pills, avatar fallback, calmer tokens,
       rounded menus and a softer live clock
       ═══════════════════════════════════════════════════════════ */
    #topbarContainer.topbar {
      padding: 0 20px 0 24px !important;
      background:
        radial-gradient(640px 120px at 6% -40%, rgba(255,255,255,.075), transparent 72%),
        linear-gradient(180deg, color-mix(in srgb, var(--topbar-bg) 90%, #ffffff 10%) 0%, var(--topbar-bg) 100%);
      border-bottom: 1px solid rgba(255,255,255,.075);
      box-shadow: 0 10px 28px -18px rgba(0,0,0,.55);
      color: #f1f5f9;
    }
    #topbarContainer .brand-link {
      display: flex; align-items: center; gap: 11px;
      color: #f8fafc; text-decoration: none;
      font-size: 1.28rem; font-weight: 800; letter-spacing: -.02em; line-height: 1;
    }
    #topbarContainer .brand-logo {
      display: block; width: 32px; height: 32px; border-radius: 50%; flex-shrink: 0;
      box-shadow: 0 0 0 1px rgba(255,255,255,.14), 0 4px 12px rgba(0,0,0,.22);
      transition: transform .18s ease, box-shadow .18s ease;
    }
    #topbarContainer .brand-link:hover .brand-logo { transform: scale(1.06) rotate(-2deg); box-shadow: 0 0 0 1px rgba(255,255,255,.22), 0 6px 16px rgba(0,0,0,.28); }
    #topbarContainer .brand-text { color: #f8fafc; }
    #topbarContainer .topbar-right { align-items: center; gap: 10px; padding-right: 0; height: 100%; }
    #topbarContainer .topbar-right > .clock,
    #topbarContainer .topbar-right > .topbar-fullscreen-toggle { align-self: center; }
    #topbarContainer .topbar-right .user-menu,
    #topbarContainer .topbar-right #userMenu,
    #topbarContainer #userMenu:has(.user-box) { height: auto; align-self: center; align-items: center; }
    /* ── Token pill ── */
    #topbarContainer .token-menu { margin-right: 2px; position: relative; display: flex; align-items: center; }
    #topbarContainer .token-display-box {
      display: flex; align-items: center; gap: 9px;
      height: 36px; padding: 0 13px;
      border-radius: 999px;
      background: rgba(255,255,255,.075);
      border: 1px solid rgba(255,255,255,.10);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.06);
      font-family: inherit; font-size: .82rem; font-weight: 600; color: #f8fafc;
      cursor: pointer; user-select: none;
      transition: background .18s ease, border-color .18s ease, box-shadow .18s ease;
    }
    #topbarContainer .token-display-box:hover {
      background: rgba(255,255,255,.12);
      border-color: rgba(255,255,255,.18);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.08), 0 4px 12px -6px rgba(0,0,0,.35);
    }
    #topbarContainer .token-chip { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; font-variant-numeric: tabular-nums; }
    #topbarContainer .token-chip .token-value { font-weight: 700; letter-spacing: .01em; }
    #topbarContainer .token-chip--daily .token-value { color: #f8fafc; }
    #topbarContainer .token-chip--global .token-value { color: #ffe08a; }
    #topbarContainer .token-chip.is-low .token-value { color: #ff9b95 !important; }
    #topbarContainer .token-chip i, #topbarContainer .token-chip img { width: 16px; height: 16px; flex: none; font-size: 13px; line-height: 1; display: inline-flex; align-items: center; justify-content: center; }
    #topbarContainer .token-sep { width: 1px; height: 14px; flex: none; background: rgba(255,255,255,.18); }
    #topbarContainer .token-dropdown {
      top: calc(100% + 10px); right: 0; min-width: 206px; padding: 8px;
      background: rgba(15, 23, 42, .96);
      border: 1px solid rgba(255,255,255,.11);
      border-radius: 13px;
      box-shadow: 0 18px 40px -14px rgba(0,0,0,.6), 0 2px 6px rgba(0,0,0,.22);
      backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
      animation: topbarMenuIn .16s ease-out;
    }
    #topbarContainer .token-detail-row { padding: 9px 10px; border-radius: 8px; font-size: .79rem; color: rgba(226,232,240,.72); gap: 14px; }
    #topbarContainer .token-detail-row strong { font-family: inherit; font-variant-numeric: tabular-nums; font-size: .84rem; font-weight: 700; }
    /* ── User pill ── */
    #topbarContainer .user-box {
      display: flex; align-items: center; gap: 0;
      height: 36px; border-radius: 999px;
      background: rgba(255,255,255,.075);
      border: 1px solid rgba(255,255,255,.10);
      box-shadow: inset 0 1px 0 rgba(255,255,255,.06);
      overflow: hidden; user-select: none;
      transition: background .18s ease, border-color .18s ease, box-shadow .18s ease;
    }
    #topbarContainer .user-box:hover { background: rgba(255,255,255,.12); border-color: rgba(255,255,255,.18); }
    #topbarContainer .user-box-left { display: flex; align-items: center; gap: 8px; padding: 0 4px 0 5px; min-width: 0; cursor: pointer; background: transparent; }
    #topbarContainer .user-box-left:hover { background: transparent; }
    #topbarContainer .user-avatar-wrap { position: relative; width: 26px; height: 26px; flex: none; display: inline-flex; }
    #topbarContainer .user-box-avatar { position: absolute; inset: 0; width: 26px; height: 26px; border-radius: 50%; object-fit: cover; display: none; z-index: 1; border: 1px solid rgba(255,255,255,.20); background: #0f172a; }
    #topbarContainer .user-avatar-fallback {
      position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
      border-radius: 50%;
      background: linear-gradient(135deg, color-mix(in srgb, var(--accent, #4a90d9) 68%, #ffffff 32%), color-mix(in srgb, var(--accent, #4a90d9) 82%, #000000 18%));
      color: #fff; font-size: .69rem; font-weight: 800; line-height: 1; letter-spacing: 0;
      box-shadow: inset 0 0 0 1px rgba(255,255,255,.16);
    }
    #topbarContainer .user-box-name { font-weight: 600; font-size: .84rem; color: #f1f5f9; letter-spacing: -.005em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 160px; }
    #topbarContainer .user-box-right { display: flex; align-items: center; justify-content: center; width: 28px; height: 100%; background: transparent; border-left: none; color: rgba(255,255,255,.58); font-size: .72rem; cursor: pointer; transition: background .15s, color .15s; }
    #topbarContainer .user-box-right:hover { background: rgba(255,255,255,.10); color: #fff; }
    #topbarContainer .user-dropdown {
      display: none; position: absolute; top: calc(100% + 10px); right: 0;
      min-width: 186px; padding: 6px;
      background: var(--card-bg, #fff);
      border: 1px solid var(--border-color, #e2e8f0);
      border-radius: 13px;
      box-shadow: 0 18px 40px -14px rgba(0,0,0,.38), 0 2px 6px rgba(0,0,0,.08);
      overflow: hidden; z-index: 99999;
    }
    #topbarContainer .user-dropdown .dropdown-item,
    #topbarContainer .user-dropdown .logout-btn {
      display: flex; align-items: center; gap: 9px; width: 100%;
      padding: 9px 11px; margin: 0; border-radius: 8px; border: none;
      background: transparent !important;
      color: var(--text-primary, #334155) !important;
      font-family: inherit; font-size: .82rem; font-weight: 600;
      text-align: left; text-decoration: none; cursor: pointer;
      transition: background .13s, color .13s;
    }
    #topbarContainer .user-dropdown .dropdown-item i,
    #topbarContainer .user-dropdown .logout-btn i { width: 16px; text-align: center; font-size: .8rem; opacity: .72; }
    #topbarContainer .user-dropdown .dropdown-item:hover { background: color-mix(in srgb, var(--accent, #4a90d9) 10%, var(--card-bg, #fff)) !important; color: var(--accent, #4a90d9) !important; }
    #topbarContainer .user-dropdown .dropdown-item:hover i { opacity: 1; }
    #topbarContainer .user-dropdown .logout-btn { margin-top: 4px; color: var(--danger, #dc2626) !important; position: relative; }
    #topbarContainer .user-dropdown .logout-btn::before { content: ""; position: absolute; left: 8px; right: 8px; top: -2px; height: 1px; background: var(--border-color, #e2e8f0); opacity: .85; }
    #topbarContainer .user-dropdown .logout-btn:hover { background: color-mix(in srgb, var(--danger, #dc2626) 10%, var(--card-bg, #fff)) !important; color: var(--danger, #dc2626) !important; }
    /* ── Round controls + live clock ── */
    #topbarContainer .topbar-fullscreen-toggle,
    #topbarContainer .topbar-sidebar-toggle {
      width: 36px; height: 36px; padding: 0; margin: 0;
      border-radius: 11px;
      background: rgba(255,255,255,.06);
      border: 1px solid rgba(255,255,255,.09);
      color: rgba(255,255,255,.76);
      font-size: .88rem; line-height: 1;
      display: inline-flex; align-items: center; justify-content: center;
      transition: background .15s, color .15s, border-color .15s, transform .15s;
    }
    #topbarContainer .topbar-fullscreen-toggle:hover,
    #topbarContainer .topbar-sidebar-toggle:hover { background: rgba(255,255,255,.13); border-color: rgba(255,255,255,.17); color: #fff; transform: translateY(-1px); }
    #topbarContainer .topbar-sidebar-toggle { font-size: 1rem; }
    #topbarContainer .clock {
      display: flex; align-items: center; gap: 7px;
      padding: 0 4px 0 6px; border-radius: 0; background: transparent;
      font-family: inherit; font-variant-numeric: tabular-nums;
      font-size: .78rem; font-weight: 600; letter-spacing: .03em;
      color: rgba(255,255,255,.68);
    }
    #topbarContainer .clock::before { content: ""; width: 6px; height: 6px; border-radius: 50%; flex: none; background: #34d399; box-shadow: 0 0 0 3px rgba(52,211,153,.14); }
    #topbarContainer .clock-time { font-weight: 600; letter-spacing: .04em; font-variant-numeric: tabular-nums; }
    #topbarContainer .login-btn-header {
      height: 36px; padding: 0 16px; border-radius: 999px;
      background: linear-gradient(135deg, var(--accent, #4a90d9), var(--accent-hover, #3a7bc8)) !important;
      border: 1px solid rgba(255,255,255,.16);
      box-shadow: 0 5px 14px -6px rgba(0,0,0,.4);
      font-family: inherit; font-size: .82rem; font-weight: 700;
      transition: transform .15s, filter .15s;
    }
    #topbarContainer .login-btn-header:hover { transform: translateY(-1px); filter: brightness(1.06); background: linear-gradient(135deg, var(--accent, #4a90d9), var(--accent-hover, #3a7bc8)) !important; }
    @keyframes topbarMenuIn { from { opacity: 0; transform: translateY(-4px) scale(.98); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) {
      #topbarContainer .brand-logo, #topbarContainer .topbar-fullscreen-toggle, #topbarContainer .topbar-sidebar-toggle, #topbarContainer .login-btn-header { transition: none !important; }
      #topbarContainer .token-dropdown, #topbarContainer .user-dropdown { animation: none !important; }
    }
    @media (max-width: 768px) {
      #topbarContainer.topbar { padding: 0 12px !important; }
      #topbarContainer .topbar-right { gap: 7px; padding-right: 0; }
      #topbarContainer .brand-link { gap: 8px; font-size: .9rem; }
      #topbarContainer .brand-logo { width: 28px; height: 28px; }
      #topbarContainer .brand-text { font-size: .9rem !important; }
      #topbarContainer .token-display-box { height: 32px; padding: 0 9px; gap: 6px; font-size: .76rem; }
      #topbarContainer .token-menu { margin-right: 0; }
      #topbarContainer .token-chip { gap: 4px; }
      #topbarContainer .token-chip i, #topbarContainer .token-chip img { width: 14px; height: 14px; font-size: 12px; }
      #topbarContainer .token-sep { height: 12px; }
      #topbarContainer .user-box { height: 32px; }
      #topbarContainer .user-box-left { padding: 0 3px 0 4px; gap: 6px; }
      #topbarContainer .user-avatar-wrap, #topbarContainer .user-box-avatar { width: 22px; height: 22px; }
      #topbarContainer .user-avatar-fallback { font-size: .62rem; }
      #topbarContainer .user-box-name { font-size: .76rem; max-width: 86px; }
      #topbarContainer .user-box-right { width: 24px; font-size: .66rem; }
      #topbarContainer .topbar-fullscreen-toggle, #topbarContainer .topbar-sidebar-toggle { width: 32px; height: 32px; }
      #topbarContainer .clock { display: none !important; }
      #topbarContainer .login-btn-header { height: 32px; padding: 0 12px; font-size: .78rem; }
    }
  `;
  document.head.appendChild(style);
  if (!document.querySelector('link[href*="font-awesome"]')) {
    const faLink = document.createElement('link');
    faLink.rel = 'stylesheet';
    faLink.href = 'https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.7.2/css/all.min.css';
    document.head.appendChild(faLink);
  }
})();
// ============ 顶部进度条 ============
(function () {
  const bar = document.createElement('div');
  bar.id = 'top-progress';
  bar.style.cssText = `
    position: fixed; top: 0; left: 0; height: 3px; width: 0;
    background: linear-gradient(90deg, #4a90d9, #58a6ff);
    z-index: 99999; transition: width 0.2s ease, opacity 0.3s ease;
    box-shadow: 0 0 8px rgba(88,166,255,0.8); opacity: 0;
    pointer-events: none;
  `;
  document.documentElement.appendChild(bar);
  let timer = null;
  let width = 0;
  window.__startProgress = () => {
    clearInterval(timer);
    width = 0;
    bar.style.opacity = '1';
    bar.style.width = '0%';
    timer = setInterval(() => {
      const inc = (90 - width) * 0.1;
      width = Math.min(90, width + inc);
      bar.style.width = width + '%';
    }, 200);
  };
  window.__doneProgress = () => {
    clearInterval(timer);
    bar.style.width = '100%';
    setTimeout(() => {
      bar.style.opacity = '0';
      setTimeout(() => { bar.style.width = '0%'; }, 300);
    }, 200);
  };
  const origFetch = window.fetch;
  window.fetch = function (...args) {
    const url = typeof args[0] === 'string' ? args[0] : args[0]?.url;
    const isPageNav = url && url.startsWith(location.origin) && !url.includes('/api/');
    if (isPageNav) {
      window.__startProgress();
      return origFetch.apply(this, args).finally(() => window.__doneProgress());
    }
    return origFetch.apply(this, args);
  };
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!href || a.target === '_blank' || a.hasAttribute('download')) return;
    try {
      const url = new URL(href, location.href);
      if (url.origin === location.origin && url.pathname !== location.pathname) {
        window.__startProgress();
      }
    } catch {}
  });
})();
;
/* sidebar.js */
// sidebar.js
(function() {
  console.log('sidebar.js executing...');
  const sidebar = document.getElementById('sidebarContainer');
  if (!sidebar) {
    console.warn('sidebarContainer not found');
    return;
  }
  const user = typeof getCurrentUser === 'function' ? getCurrentUser() : null;
  const isRoot  = user && user.role === 'root';
  const isAdmin = user && (user.role === 'admin' || user.role === 'root');
  const currentUser = getCurrentUser();
  const ownSubmissionsUrl = currentUser
    ? `/submissions/user/${encodeURIComponent(currentUser.username)}`
    : '/submissions';
  // ---- 管理員：單一入口 ----
  const adminMenu = `
    <li>
      <a href="/admin" class="sidebar-link require-login sidebar-link-admin" data-page="admin">
        <i class="fa-solid fa-shield-halved fa-fw"></i> Admin Dashboard
      </a>
    </li>
    <li><a href="/organizations" class="sidebar-link require-login sidebar-link-admin" data-page="organizations"><i class="fa-solid fa-building-columns fa-fw"></i> Organizations</a></li>
    <li>
      <a href="/reports" class="sidebar-link require-login sidebar-link-admin" data-page="admin-webreports">
        <i class="fa-solid fa-flag fa-fw"></i> Web Reports
      </a>
    </li>
    <li>
      <a href="/admin/solutions" class="sidebar-link require-login sidebar-link-admin" data-page="admin-solutions">
        <i class="fa-solid fa-lightbulb fa-fw"></i> Solutions
      </a>
    </li>
    <li>
      <a href="/admin/sysmessages" class="sidebar-link require-login sidebar-link-admin" data-page="admin-sysmessages">
        <i class="fa-solid fa-bullhorn fa-fw"></i> System Messages
      </a>
    </li>
    <li>
      <a href="/problem-reports" class="sidebar-link require-login sidebar-link-admin" data-page="admin-reports">
        <i class="fa-solid fa-triangle-exclamation fa-fw"></i> Problem Reports
      </a>
    </li>
    <li>
      <a href="/submission-reports" class="sidebar-link require-login sidebar-link-admin" data-page="admin-submission-reports">
        <i class="fa-solid fa-file-circle-exclamation fa-fw"></i> Submission Reports
      </a>
    </li>
    <li>
      <a href="/admin/grading" class="sidebar-link require-login sidebar-link-admin" data-page="admin-grading">
        <i class="fa-solid fa-list-check fa-fw"></i> Grading Queue
      </a>
    </li>
    <li>
      <a href="/admin/classification" class="sidebar-link require-login sidebar-link-admin" data-page="admin-classification">
        <i class="fa-solid fa-tags fa-fw"></i> Classification
      </a>
    </li>
    <li>
      <a href="/admin/recalculate" class="sidebar-link require-login sidebar-link-admin" data-page="admin-recalculate">
        <i class="fa-solid fa-arrows-rotate fa-fw"></i> Recalculate
      </a>
    </li>
    <li>
      <a href="/admin/homework" class="sidebar-link require-login sidebar-link-admin" data-page="admin-homework">
        <i class="fa-solid fa-clipboard-list fa-fw"></i> Homework
      </a>
    </li>
    <li>
      <a href="/admin/bots" class="sidebar-link require-login sidebar-link-admin" data-page="admin-bots">
        <i class="fa-solid fa-robot fa-fw"></i> Bots
      </a>
    </li>
    <li>
      <a href="/admin/gen-paper" class="sidebar-link require-login sidebar-link-admin" data-page="admin-gen-paper">
        <i class="fa-solid fa-wand-magic-sparkles fa-fw"></i> Paper generator
      </a>
    </li>
    <li>
      <a href="/admin/virtual-contests" class="sidebar-link require-login sidebar-link-admin" data-page="admin-virtual-contests">
        <i class="fa-solid fa-bolt fa-fw"></i> Virtual Contests
      </a>
    </li>
  `;
  // ═══════════════ 扩展导航 ═══════════════
  // 新增页面时只改这里（或用 npm run new:page 自动追加），不要再手写 li。
  // 字段：href / page / icon / label / adminOnly / guestOk / match
  const EXTRA_NAV = [
    { href: '/genpapers', page: 'genpapers', icon: 'fa-file-pdf', label: 'Mock papers' },
    { href: '/feedback', page: 'reports', icon: 'fa-flag', label: 'Reports' },
  ];
  function extraNavItem(page) {
    const it = EXTRA_NAV.find((x) => x.page === page);
    if (!it || (it.adminOnly && !isAdmin)) return null;
    return it;
  }
  // 侧栏分组：父项是按钮，点击平滑展开一组卡片；再次点击收起，多个分组可同时打开。
  // 子项仍是真实链接，data-page 沿用原有页面键，所以高亮逻辑保持兼容。
  // Study Materials 按需求包含 5 项：Mock papers / Course / Homework / Resources / My Skills。
  const SIDEBAR_GROUPS = {
    submissions: {
      label: 'Submissions',
      icon: 'fa-paper-plane',
      items: [
        { href: ownSubmissionsUrl, page: 'submissions', icon: 'fa-paper-plane', label: 'Your Submissions' },
        { href: '/submissions/school', page: 'school-submissions', icon: 'fa-school', label: 'School Submissions' },
        { href: '/submissions', page: 'all-submissions', icon: 'fa-pen-to-square', label: 'All Submissions' },
      ],
    },
    study: {
      label: 'Study Materials',
      icon: 'fa-layer-group',
      items: [
        extraNavItem('genpapers'),
        { href: '/course', page: 'course', icon: 'fa-graduation-cap', label: 'Course' },
        { href: '/homework', page: 'homework', icon: 'fa-clipboard-list', label: 'Homework' },
        { href: '/resources', page: 'resources', icon: 'fa-folder-open', label: 'Resources' },
        { href: '/skills', page: 'my-skills', icon: 'fa-sitemap', label: 'My Skills' },
      ],
    },
    help: {
      label: 'Help',
      icon: 'fa-circle-question',
      items: [
        { href: '/credits', page: 'credits', icon: 'fa-heart', label: 'Credits', guestOk: true },
        { href: '/guide', page: 'guide', icon: 'fa-book-open', label: 'Guides', guestOk: true },
        extraNavItem('reports'),
      ],
    },
  };
  function renderGroupItem(it) {
    if (!it) return '';
    const cls = 'sidebar-card sidebar-link' + (it.guestOk ? '' : ' require-login');
    return '<a href="' + it.href + '" class="' + cls + '" data-page="' + it.page + '">'
      + '<i class="fa-solid ' + it.icon + ' fa-fw"></i> <span>' + it.label + '</span></a>';
  }
  function renderSidebarGroup(key) {
    const g = SIDEBAR_GROUPS[key];
    if (!g) return '';
    const panelId = 'sidebarGroup-' + key;
    const cards = g.items.map(renderGroupItem).filter(Boolean);
    if (!cards.length) return '';
    return [
      '<li class="sidebar-group" data-sidebar-group="' + key + '">',
      '  <button type="button" class="sidebar-link sidebar-group-toggle" data-group-toggle="' + key + '" aria-expanded="false" aria-controls="' + panelId + '">',
      '    <i class="fa-solid ' + g.icon + ' fa-fw"></i>',
      '    <span class="sidebar-group-label">' + g.label + '</span>',
      '    <i class="fa-solid fa-chevron-down sidebar-group-chevron" aria-hidden="true"></i>',
      '  </button>',
      '  <div class="sidebar-group-panel" id="' + panelId + '" inert aria-hidden="true">',
      '    <div class="sidebar-group-panel-inner">',
      '      <div class="sidebar-cards">' + cards.join('') + '</div>',
      '    </div>',
      '  </div>',
      '</li>',
    ].join('');
  }
  const sidebarHTML = `
    <nav class="sidebar-nav" aria-label="Main navigation">
      <ul>
        <li><a href="/problems" class="sidebar-link require-login" data-page="problems"><i class="fa-solid fa-list-check fa-fw"></i> Problems</a></li>
        ${renderSidebarGroup('submissions')}
        <li><a href="/leaderboard" class="sidebar-link require-login" data-page="ranklist"><i class="fa-solid fa-ranking-star fa-fw"></i> Leaderboard</a></li>
        <li><a href="/map?map=HA" class="sidebar-link require-login" data-page="map"><i class="fas fa-map fa-fw"></i> Game Map</a></li>
        ${renderSidebarGroup('study')}
        <li><a href="/contest" class="sidebar-link require-login" data-page="contest"><i class="fa-solid fa-trophy fa-fw"></i> Contests</a></li>
        <li><a href="/settings" class="sidebar-link require-login" data-page="template"><i class="fa-solid fa-gear fa-fw"></i> Settings</a></li>
        <!-- Messages 放在 Settings 下面：原来埋在底部的 EXTRA_NAV 里没人点，
             393 条系统通知积到没人看。红点由 heartbeat 按未读数点亮。 -->
        <li><a href="/messages" class="sidebar-link require-login" data-page="messages"><i class="fa-solid fa-envelope fa-fw"></i> Messages<span class="nav-dot" id="navMsgDot" hidden></span></a></li>
        <li><a href="/tokens" class="sidebar-link require-login" data-page="tokens"><i class="fa-solid fa-coins fa-fw"></i> Tokens<span class="nav-dot" id="navQuestDot" hidden></span></a></li>
        ${renderSidebarGroup('help')}
        ${isAdmin ? `
          <li><hr style="margin:8px 0; border-color:rgba(255,255,255,0.2);"></li>
          ${adminMenu}
          <li><hr style="margin:8px 0; border-color:rgba(255,255,255,0.2);"></li>
        ` : ''}
      </ul>
    </nav>
  `;
  sidebar.innerHTML = sidebarHTML;
  // ---- 分组折叠：每个分组独立开合，可同时打开多个；再次点击同一父项即收起 ----
  // 平滑开合由 CSS 的 grid-template-rows: 0fr -> 1fr + opacity 驱动；
  // 关闭时用 inert / aria-hidden 阻止键盘与点击交互，不再用 display:none 硬切。
  const sidebarGroups = Array.from(sidebar.querySelectorAll('.sidebar-group'));
  function setGroupOpen(group, open) {
    if (!group) return;
    const toggle = group.querySelector('.sidebar-group-toggle');
    const panel = group.querySelector('.sidebar-group-panel');
    if (!toggle || !panel) return;
    const next = !!open;
    group.classList.toggle('open', next);
    toggle.setAttribute('aria-expanded', next ? 'true' : 'false');
    if (next) {
      panel.removeAttribute('inert');
      panel.removeAttribute('aria-hidden');
    } else {
      panel.setAttribute('inert', '');
      panel.setAttribute('aria-hidden', 'true');
    }
  }
  function toggleGroup(group) {
    setGroupOpen(group, !group.classList.contains('open'));
  }
  sidebarGroups.forEach((group) => {
    const toggle = group.querySelector('.sidebar-group-toggle');
    if (toggle) toggle.addEventListener('click', () => toggleGroup(group));
  });
  const isWide = window.innerWidth > 768;
  let isOpen;
  if (isWide) {
    isOpen = true;
  } else {
    const saved = localStorage.getItem('sidebarOpen');
    isOpen = saved === null ? false : saved === 'true';
  }
  if (!isWide) {
    sidebar.style.position = 'fixed';
    sidebar.style.top = 'var(--topbar-height)';
    sidebar.style.left = '0';
    sidebar.style.width = '100%';
    sidebar.style.height = 'calc(100vh - var(--topbar-height))';
    sidebar.style.transform = 'translateY(-100%)';
    sidebar.style.transition = 'transform 0.3s ease';
    sidebar.style.overflowY = 'auto';
    sidebar.style.zIndex = '9999';
    sidebar.style.display = isOpen ? 'block' : 'none';
  }
  sidebar.style.transition = 'none';
  if (isOpen) {
    sidebar.classList.add('open');
    document.body.classList.remove('sidebar-closed');
    if (!isWide) {
      sidebar.style.transform = 'translateY(0)';
      sidebar.style.display = 'block';
    }
  } else {
    sidebar.classList.remove('open');
    document.body.classList.add('sidebar-closed');
    if (!isWide) {
      sidebar.style.transform = 'translateY(-100%)';
      sidebar.style.display = 'none';
    }
  }
  void sidebar.offsetHeight;
  sidebar.style.transition = '';
  function saveSidebarState(open) {
    if (!isWide) localStorage.setItem('sidebarOpen', open);
  }
  function toggleSidebar() {
    if (isWide) return;
    const nowOpen = sidebar.classList.contains('open');
    if (nowOpen) {
      sidebar.classList.remove('open');
      sidebar.style.transform = 'translateY(-100%)';
      document.body.classList.add('sidebar-closed');
      const onTransitionEnd = () => {
        sidebar.removeEventListener('transitionend', onTransitionEnd);
        if (!sidebar.classList.contains('open')) sidebar.style.display = 'none';
      };
      sidebar.addEventListener('transitionend', onTransitionEnd);
      saveSidebarState(false);
    } else {
      sidebar.style.display = 'block';
      void sidebar.offsetHeight;
      sidebar.classList.add('open');
      sidebar.style.transform = 'translateY(0)';
      document.body.classList.remove('sidebar-closed');
      saveSidebarState(true);
    }
  }
  window.toggleSidebar = toggleSidebar;
  const toggleBtn = document.getElementById('sidebarToggle');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', toggleSidebar);
    if (isWide) toggleBtn.style.display = 'none';
  }
  let currentIsWide = isWide;
  window.addEventListener('resize', () => {
    const nowWide = window.innerWidth > 768;
    if (nowWide !== currentIsWide) {
      currentIsWide = nowWide;
      if (nowWide) {
        sidebar.style.position = '';
        sidebar.style.top = '';
        sidebar.style.left = '';
        sidebar.style.width = '';
        sidebar.style.height = '';
        sidebar.style.transform = '';
        sidebar.style.transition = '';
        sidebar.style.overflowY = '';
        sidebar.style.zIndex = '';
        sidebar.style.display = '';
        sidebar.classList.add('open');
        document.body.classList.remove('sidebar-closed');
        if (toggleBtn) toggleBtn.style.display = 'none';
      } else {
        sidebar.style.position = 'fixed';
        sidebar.style.top = 'var(--topbar-height)';
        sidebar.style.left = '0';
        sidebar.style.width = '100%';
        sidebar.style.height = 'calc(100vh - var(--topbar-height))';
        sidebar.style.transform = 'translateY(-100%)';
        sidebar.style.transition = 'transform 0.3s ease';
        sidebar.style.overflowY = 'auto';
        sidebar.style.zIndex = '9999';
        const saved = localStorage.getItem('sidebarOpen');
        const shouldOpen = saved === null ? false : saved === 'true';
        if (shouldOpen) {
          sidebar.style.display = 'block';
          sidebar.classList.add('open');
          sidebar.style.transform = 'translateY(0)';
          document.body.classList.remove('sidebar-closed');
        } else {
          sidebar.style.display = 'none';
          sidebar.classList.remove('open');
          sidebar.style.transform = 'translateY(-100%)';
          document.body.classList.add('sidebar-closed');
        }
        if (toggleBtn) toggleBtn.style.display = '';
      }
    }
  });
  // ---- Active 高亮 ----
  const path = window.location.pathname;
  const sidebarQuery = new URLSearchParams(window.location.search);
  const submissionsViewParam = path === '/submissions' ? (sidebarQuery.get('view') || 'all') : '';
  // 只处理真正导航的 <a>，不要把分组按钮算进移动端「点击链接收起侧栏」的逻辑。
  const links = sidebar.querySelectorAll('a.sidebar-link');
  links.forEach(link => {
    const page = link.getAttribute('data-page');
    const setActive = () => link.classList.add('active');
    // /admin 下有几个独立页面，要排在 Dashboard 的兜底之前，
    // 否则它们全都会点亮 Dashboard 那一行。
    if (page === 'admin-classification' && path.startsWith('/admin/classification')) { setActive(); return; }
    if (page === 'admin-recalculate' && path.startsWith('/admin/recalculate')) { setActive(); return; }
    if (page === 'admin-bots' && path.startsWith('/admin/bots')) { setActive(); return; }
    if (page === 'admin-homework' && path.startsWith('/admin/homework')) { setActive(); return; }
    if (page === 'admin-gen-paper' && path.startsWith('/admin/gen-paper')) { setActive(); return; }
    // Admin Dashboard：只要路徑以 /admin 開頭就高亮
    if (page === 'admin' && path.startsWith('/admin')) { setActive(); return; }
    if (page === 'problems' && path.startsWith('/problems')) setActive();
    else if (page === 'resources' && path.startsWith('/resources')) setActive();
    else if (page === 'submissions' && (path.startsWith('/submissions/user') || (path === '/submissions' && submissionsViewParam === 'your'))) setActive();
    else if (page === 'school-submissions' && (path.startsWith('/submissions/school') || (path === '/submissions' && submissionsViewParam === 'school'))) setActive();
    else if (page === 'all-submissions' && path.startsWith('/submissions') && !path.startsWith('/submissions/user') && !path.startsWith('/submissions/school')) setActive();
    else if (page === 'organizations' && path.startsWith('/organizations')) setActive();
    else if (page === 'ranklist' && path.startsWith('/leaderboard')) setActive();
    else if (page === 'template' && path.startsWith('/settings')) setActive();
    else if (page === 'credits' && path.startsWith('/credits')) setActive();
    else if (page === 'contest' && path.startsWith('/contest')) setActive();
    else if (page === 'guide' && path.startsWith('/guide')) setActive();
    else if (page === 'tokens' && path.startsWith('/tokens')) setActive();
    else if (page === 'messages' && path.startsWith('/messages')) setActive();
    else if (page === 'map' && path.startsWith('/map')) setActive();
    else if (page === 'my-skills' && path.startsWith('/skills')) setActive();
    else if (page === 'course' && path.startsWith('/course')) setActive();
    else if (page === 'homework' && path.startsWith('/homework')) setActive();
    else if (page === 'genpapers' && path === '/genpapers') setActive();
    else {
      // 扩展导航（EXTRA_NAV）：按 match / href 前缀自动高亮
      const extra = EXTRA_NAV.find((it) => it.page === page);
      if (extra) {
        const prefix = extra.match || extra.href;
        if (path === extra.href || path === prefix || path.startsWith(prefix.endsWith('/') ? prefix : prefix + '/')) setActive();
      }
    }
  });
  // 当前页属于某个分组时，预设展开该分组；其余分组保持收缩（用户之后可独立展开任意多组）。
  const activeLink = sidebar.querySelector('a.sidebar-link.active');
  if (activeLink) {
    const activeGroup = activeLink.closest('.sidebar-group');
    if (activeGroup) {
      setGroupOpen(activeGroup, true);
      const activeToggle = activeGroup.querySelector('.sidebar-group-toggle');
      if (activeToggle) activeToggle.classList.add('has-active-child');
    }
  }
  links.forEach(link => {
    link.addEventListener('click', function() {
      if (!isWide && sidebar.classList.contains('open')) {
        sidebar.classList.remove('open');
        sidebar.style.transform = 'translateY(-100%)';
        document.body.classList.add('sidebar-closed');
        const onEnd = () => {
          sidebar.removeEventListener('transitionend', onEnd);
          if (!sidebar.classList.contains('open')) sidebar.style.display = 'none';
        };
        sidebar.addEventListener('transitionend', onEnd);
        saveSidebarState(false);
      }
    });
  });
  // ---- 未登入攔截 ----
  document.addEventListener('click', (e) => {
    const link = e.target.closest('.require-login');
    if (link && typeof isLoggedIn === 'function' && !isLoggedIn()) {
      e.preventDefault();
      const currentPath = window.location.pathname + window.location.search;
      window.location.href = `/login?redirect=${encodeURIComponent(currentPath)}`;
    }
  });
})();
// 預取
// (function () {
//   const prefetched = new Set();
//   let hoverTimer = null;
//   function prefetch(url) {
//     if (prefetched.has(url)) return;
//     prefetched.add(url);
//     fetch(url, { priority: 'low' }).catch(() => {});
//   }
//   document.addEventListener('mouseover', (e) => {
//     const a = e.target.closest('a');
//     if (!a) return;
//     const href = a.getAttribute('href');
//     if (!href) return;
//     if (a.target && a.target !== '_self') return;
//     if (a.hasAttribute('download')) return;
//     let url;
//     try { url = new URL(href, location.href); } catch { return; }
//     if (url.origin !== location.origin) return;
//     if (url.pathname === location.pathname) return;
//     clearTimeout(hoverTimer);
//     hoverTimer = setTimeout(() => prefetch(url.href), 100);
//   });
//   document.addEventListener('mouseout', () => clearTimeout(hoverTimer));
//   document.addEventListener('touchstart', (e) => {
//     const a = e.target.closest('a');
//     if (!a) return;
//     try {
//       const url = new URL(a.href, location.href);
//       if (url.origin === location.origin) prefetch(url.href);
//     } catch {}
//   }, { passive: true });
// })();
;
/* core/polling.js */
// assets/js/core/polling.js
//
// 前端轮询节奏的唯一来源。
//
// 为什么值得单独一个文件：这里的每个数字都会乘上在线人数，变成 Vercel 的函数调用量。
// 30 个人同时开着页面、每 60 秒轮询一次 = 每分钟 30 次回源；
// 把某个值从 60 秒改成 1.5 秒，同一个按钮就让月配额涨 40 倍。
// 这类数字散落在各个页面里时，没人会去算这笔账；集中到一个具名常量上，
// 改动前至少得先看一眼前面的注释。
//
// 用法：
//   var P = window.__POLL__ || {};
//   setInterval(poll, P.homeRecentAc || 60_000);
//
// 页面可以在加载本文件之前设置 window.__POLL__ 来覆盖（心跳那边原本就有
// window.__HB_CONFIG__ 的机制，这里保持一致的思路）。
(function () {
  'use strict';
  var DEFAULTS = {
    // 首页「最近 AC」列表 + 累计 token
    homeRecentAc: 60_000,
    // 多久没有交互就停刷（切标签页、人离开）
    homeIdle: 60_000,
    // 在线心跳：告诉服务端「我还在这儿」
    heartbeat: 180_000,
    // 多久内有交互才算活跃（低于心跳间隔会给每次 tick 都发）
    heartbeatActivity: 180_000,
    // PK 邀请红点
    pkInvite: 180_000,
    // PK 通知角标
    pkNotify: 20_000,
    // PK 房间内：对手在动 vs 静止，两种节奏
    pkRoomMoving: 5_000,
    pkRoomStill: 15_000,
    // 多久没操作就把 PK 房间轮询休眠
    pkRoomIdle: 120_000,
  };
  window.__POLL__ = Object.assign({}, DEFAULTS, window.__POLL__ || {});
  // ── 硬下限 ──
  // 任何人想往轮询里塞一个 1.5 秒的间隔，都会先在控制台看到这条警告。
  // 3 秒是「毫秒级体验」和「别把配额烧光」之间的分界线：
  // 低于这个值的轮询，用户感知不到差别，账单却能差一个数量级。
  var MIN_INTERVAL_MS = 3_000;
  Object.keys(window.__POLL__).forEach(function (key) {
    var v = Number(window.__POLL__[key]);
    if (!Number.isFinite(v) || v <= 0) {
      window.__POLL__[key] = DEFAULTS[key];
      return;
    }
    if (v < MIN_INTERVAL_MS && /Ms$|Idle$|RecentAc$|heartbeat$|Notify$|Invite$|Moving$|Still$/.test(key)) {
      console.warn('[poll] ' + key + '=' + v + 'ms 低于下限，已提升到 ' + MIN_INTERVAL_MS + 'ms');
      window.__POLL__[key] = MIN_INTERVAL_MS;
    }
  });
})();
;
/* heartbeat.js */
// resources/script/heartbeat.js
// 实时在线状态上报：用户有活动时，每 N 分钟向服务器打一次卡
(function () {
  'use strict';
  // 间隔来自 core/polling.js（全站唯一来源）；__HB_CONFIG__ 仍可覆盖
  const POLL = window.__POLL__ || {};
  const CFG = Object.assign({
    intervalMs:   POLL.heartbeat || 180_000,          // 每 3 分钟 tick 一次
    activityMs:   POLL.heartbeatActivity || 180_000,  // 3 分钟内还有活动才算
    minMovePx:    5,
    initialDelay: 5_000,
  }, window.__HB_CONFIG__ || {});
  let lastActivityAt = Date.now();
  let lastMouseX = null, lastMouseY = null;
  function markActivity() { lastActivityAt = Date.now(); }
  function hasRecentActivity() { return Date.now() - lastActivityAt < CFG.activityMs; }
  // 鼠标移动（带阈值）
  document.addEventListener('mousemove', (e) => {
    if (lastMouseX === null) {
      lastMouseX = e.clientX; lastMouseY = e.clientY;
      markActivity();
      return;
    }
    if (Math.abs(e.clientX - lastMouseX) > CFG.minMovePx ||
        Math.abs(e.clientY - lastMouseY) > CFG.minMovePx) {
      lastMouseX = e.clientX; lastMouseY = e.clientY;
      markActivity();
    }
  }, { passive: true });
  // 其他活动
  ['keydown', 'click', 'touchstart', 'scroll', 'wheel'].forEach(evt =>
    document.addEventListener(evt, markActivity, { passive: true }));
  // 从后台切回前台
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') markActivity();
  });
  async function tick() {
    if (!hasRecentActivity()) return;
    const token = localStorage.getItem('auth_token');
    if (!token) return;
    try {
      const res = await fetch('/api/heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token,
        },
      });
      const data = await res.json();
      updateMessageDot(Number(data.unreadMessages) || 0);
      updateQuestDot(Number(data.questsPending) || 0);
    } catch (e) { /* 静默 */ }
  }
  // 未读数点亮侧栏 Messages 的红点。
  //
  // 这里原本弹一个右下角的「System Alert」浮窗，每次心跳都检查一遍、
  // 关掉之后下一轮又弹。学生的反应是不看，210 条系统通知就这么积着。
  // 改成安静的红点：不打断、不重复弹，想点的时候点。
  function updateMessageDot(count) {
    var el = document.getElementById('navMsgDot');
    if (!el) return;
    if (count > 0) {
      el.textContent = count > 99 ? '99+' : String(count);
      el.hidden = false;
    } else {
      el.hidden = true;
      el.textContent = '';
    }
  }
  // Token Hub 那个红点：今天还有没领的任务。只反映登录奖励，够当入口提示，
  // 不值得为它每 30 秒跑一次完整的 computeQuests。
  function updateQuestDot(count) {
    var el = document.getElementById('navQuestDot');
    if (!el) return;
    if (count > 0) {
      el.textContent = String(count);
      el.hidden = false;
    } else {
      el.hidden = true;
      el.textContent = '';
    }
  }
  // 进过 messages 页就立刻清掉，不等下一次心跳
  function clearMessageDot() { updateMessageDot(0); }
  window.__clearMessageDot = clearMessageDot;
  // 启动
  setTimeout(tick, CFG.initialDelay);
  setInterval(tick, CFG.intervalMs);
  // 对外暴露（调试用）
  window.__heartbeat = { tick, markActivity, getLastActivity: () => lastActivityAt };
})();
;
/* pk-invite-widget.js */
/*
 * ═══════════════════════════════════════════════════════════════════════
 * 【已停用 — 全文注释，请勿恢复】
 *
 * 本文件是 assets/js/heartbeat.js 的完整逐行副本，不含任何「PK 邀请」逻辑。
 * 它曾被注入全部 24 个页面，与 heartbeat.js 同时执行，导致每个页面都发起
 * 两次 POST /api/heartbeat —— 这就是「所有页面双心跳」的原因。
 *
 * 心跳功能请统一使用 assets/js/heartbeat.js，本文件仅作历史保留。
 * 原文件大小 63 行，以下为原内容（已注释，不会执行）：
 * ═══════════════════════════════════════════════════════════════════════
 *
// resources/script/heartbeat.js
// 实时在线状态上报：用户有活动时，每 N 分钟向服务器打一次卡
(function () {
  'use strict';
const CFG = Object.assign({
  intervalMs:   (window.__POLL__ || {}).pkInvite || 180_000,   // 每 3 分钟 tick 一次
  activityMs:   180_000,   // 3 分钟内有活动才算「活跃」
  minMovePx:    5,
  initialDelay: 5_000,
}, window.__HB_CONFIG__ || {});
  let lastActivityAt = Date.now();
  let lastMouseX = null, lastMouseY = null;
  function markActivity() { lastActivityAt = Date.now(); }
  function hasRecentActivity() { return Date.now() - lastActivityAt < CFG.activityMs; }
  // 鼠标移动（带阈值）
  document.addEventListener('mousemove', (e) => {
    if (lastMouseX === null) {
      lastMouseX = e.clientX; lastMouseY = e.clientY;
      markActivity();
      return;
    }
    if (Math.abs(e.clientX - lastMouseX) > CFG.minMovePx ||
        Math.abs(e.clientY - lastMouseY) > CFG.minMovePx) {
      lastMouseX = e.clientX; lastMouseY = e.clientY;
      markActivity();
    }
  }, { passive: true });
  // 其他活动
  ['keydown', 'click', 'touchstart', 'scroll', 'wheel'].forEach(evt =>
    document.addEventListener(evt, markActivity, { passive: true }));
  // 从后台切回前台
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') markActivity();
  });
  async function tick() {
    if (!hasRecentActivity()) return;                 // 没活动 → 不发
    const token = localStorage.getItem('auth_token');
    if (!token) return;                               // 没登录 → 不发
    try {
      await fetch('/api/heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + token,
        },
      });
    } catch (e) { /* 静默（原注释结束符已移除，避免截断外层块注释） }
  }
  // 启动
  setTimeout(tick, CFG.initialDelay);
  setInterval(tick, CFG.intervalMs);
  // 对外暴露（调试用）
  window.__heartbeat = { tick, markActivity, getLastActivity: () => lastActivityAt };
})();
 *
 * ═══════════════════════════════════════════════════════════════════════
 */
;
/* pk-notify.js */
// assets/js/pk-notify.js
//
// 全局 PK 邀请通知。
//
// 背景：原先只有「邀请详情页」(pk-invite.html) 能接受邀请 —— 必须由发起方
// 把链接分享给你，你点进去才看得到。没有任何地方在你已经打开的页面上提醒
// 有人邀请你，所以从被邀请者的视角，PK 邀请几乎是「不存在」的。
//
// 这个脚本做三件事：
//   1. 每 20 秒问一次 /api/pk?action=pending
//   2. 收到 incoming 邀请时弹出卡片，可当场接受/拒绝
//   3. 接受后直接跳到 PK 房间
//
// 刻意保持克制：无邀请时完全不渲染任何 DOM；同一条邀请只弹一次（关闭后不会
// 因为下一轮轮询又弹）；在 /pk/ 相关页面与邀请详情页不启动，避免重复与干扰。
(function () {
  'use strict';
  if (window.__pkNotifyLoaded) return;
  window.__pkNotifyLoaded = true;
  var POLL_MS = (window.__POLL__ || {}).pkNotify || 20000;
  var FIRST_DELAY_MS = 3000;
  var DISMISS_KEY = 'pk_notify_dismissed';   // 记住被关掉的邀请 id
  var pollTimer = null;
  var currentInvite = null;
  var overlayEl = null;
  var dismissedId = null;
  function path() {
    return location.pathname.replace(/\/+$/, '') || '/';
  }
  // 这些页面自己就在处理邀请/房间，全局提醒只会添乱
  function shouldSkip() {
    var p = path();
    if (p.indexOf('/pk/') === 0 && p !== '/pk') return true;
    if (p.indexOf('pk-') === 0) return true;          // pk-room / pk-waiting / pk-invite
    if (p.indexOf('/pk-') >= 0) return true;
    // Settings labels this toggle "Accept PK requests". Missing means enabled (same
    // default as settings.js: !== 'false'); only an explicit 'false' disables it.
    if (localStorage.getItem('pkInviteEnabled') === 'false') return true;
    return false;
  }
  function esc(s) {
    if (window.DSHUI && window.DSHUI.esc) return window.DSHUI.esc(s);
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
    });
  }
  function api(url, method, body) {
    if (typeof window.apiCall === 'function') return window.apiCall(url, method, body);
    return fetch(url, {
      method: method || 'GET',
      headers: (function () {
        var h = { 'Content-Type': 'application/json' };
        var t = localStorage.getItem('auth_token');
        if (t) h['Authorization'] = 'Bearer ' + t;
        return h;
      })(),
      body: body ? JSON.stringify(body) : undefined,
    }).then(function (r) { return r.json(); });
  }
  function tryRestoreDismissed() {
    try { dismissedId = localStorage.getItem(DISMISS_KEY); } catch (e) { dismissedId = null; }
  }
  function rememberDismissed(id) {
    dismissedId = id;
    try { localStorage.setItem(DISMISS_KEY, id || ''); } catch (e) {}
  }
  function removeOverlay() {
    if (overlayEl && overlayEl.parentNode) overlayEl.parentNode.removeChild(overlayEl);
    overlayEl = null;
  }
  function render(invite) {
    removeOverlay();
    currentInvite = invite;
    var from = invite.fromDisplay || invite.from || 'Someone';
    var stake = Number(invite.stake) || 0;
    var secLeft = Math.max(0, Math.ceil((new Date(invite.expiresAt).getTime() - Date.now()) / 1000));
    // 跟着站点主题走：暗色用深紫渐变，浅色用淡紫渐变
    var dark = document.documentElement.getAttribute('data-theme');
    var bg = dark
      ? 'linear-gradient(135deg,#221a38 0%,#171226 100%)'
      : 'linear-gradient(135deg,#ffffff 0%,#f4eefc 100%)';
    var textColor = dark ? '#e8e2f7' : '#2b2340';
    var subColor = dark ? 'rgba(232,226,247,.65)' : '#6b6183';
    var wrap = document.createElement('div');
    wrap.id = 'pkNotifyOverlay';
    wrap.style.cssText = [
      'position:fixed', 'right:18px', 'bottom:18px', 'z-index:99999',
      'width:320px', 'max-width:calc(100vw - 36px)',
      'background:' + bg,
      'color:' + textColor,
      'border:1px solid rgba(125,91,176,.35)',
      'border-left:4px solid #8e5cf7',
      'border-radius:12px',
      'box-shadow:0 12px 34px rgba(93,58,168,.28)',
      'padding:14px 14px 12px',
      'font-size:14px',
      'animation:pkNotifyIn .18s ease-out'
    ].join(';');
    wrap.innerHTML =
      '<div style="display:flex;align-items:flex-start;gap:10px;">' +
        '<div style="font-size:20px;line-height:1;color:#8e5cf7;"><i class="fas fa-swords"></i></div>' +
        '<div style="flex:1;min-width:0;">' +
          '<div style="font-weight:700;margin-bottom:2px;">PK invitation</div>' +
          '<div style="font-size:13px;color:' + subColor + ';word-break:break-word;">' +
            esc(from) + ' wants to challenge you' +
          '</div>' +
          (stake ? '<div style="font-size:13px;margin-top:3px;">Stake: <b>' + stake.toLocaleString() + '</b> tokens</div>' : '') +
          '<div id="pkNotifyTtl" style="font-size:12px;color:' + subColor + ';margin-top:4px;">' +
            (secLeft > 0 ? ('expires in ' + secLeft + 's') : 'expired') +
          '</div>' +
        '</div>' +
        '<button id="pkNotifyClose" type="button" title="Dismiss" ' +
          'style="background:none;border:none;color:var(--text-secondary,#888);cursor:pointer;font-size:16px;line-height:1;padding:0 2px;">×</button>' +
      '</div>' +
      '<div style="display:flex;gap:8px;margin-top:12px;">' +
        '<button id="pkNotifyAccept" class="btn" type="button" ' +
          'style="flex:1;padding:8px 0;border:none;border-radius:8px;font-weight:700;color:#fff;' +
          'background:linear-gradient(135deg,#9b6cf7,#6a3fc9);box-shadow:0 4px 12px rgba(106,63,201,.35);">Accept</button>' +
        '<button id="pkNotifyDecline" class="btn" type="button" ' +
          'style="flex:1;padding:8px 0;border-radius:8px;font-weight:600;color:' + (dark ? '#e8e2f7' : '#5b4a7d') + ';' +
          'background:transparent;border:1px solid rgba(125,91,176,.45);">Decline</button>' +
      '</div>';
    if (!document.getElementById('pkNotifyStyle')) {
      var st = document.createElement('style');
      st.id = 'pkNotifyStyle';
      st.textContent = '@keyframes pkNotifyIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}';
      document.head.appendChild(st);
    }
    document.body.appendChild(wrap);
    overlayEl = wrap;
    document.getElementById('pkNotifyClose').onclick = function () {
      rememberDismissed(invite.id);
      removeOverlay();
    };
    document.getElementById('pkNotifyAccept').onclick = function () {
      acceptInvite(invite, this, document.getElementById('pkNotifyDecline'));
    };
    document.getElementById('pkNotifyDecline').onclick = function () {
      declineInvite(invite, document.getElementById('pkNotifyAccept'), this);
    };
    // 本地倒计时，到期自动收起（不用等下一轮轮询）
    var ttlEl = document.getElementById('pkNotifyTtl');
    var tick = setInterval(function () {
      if (!document.body.contains(wrap)) { clearInterval(tick); return; }
      var left = Math.max(0, Math.ceil((new Date(invite.expiresAt).getTime() - Date.now()) / 1000));
      if (left <= 0) {
        clearInterval(tick);
        if (ttlEl) ttlEl.textContent = 'expired';
        removeOverlay();
        return;
      }
      if (ttlEl) ttlEl.textContent = 'expires in ' + left + 's';
    }, 1000);
  }
  function acceptInvite(invite, btnA, btnD) {
    btnA.disabled = btnD.disabled = true;
    btnA.textContent = 'Accepting…';
    api('/api/pk-bet?action=accept', 'POST', { inviteId: invite.id })
      .then(function (res) {
        if (res && res.success && res.roomId) {
          rememberDismissed('');
          location.href = '/pk-bet-room?id=' + encodeURIComponent(res.roomId);
        } else {
          btnA.disabled = btnD.disabled = false;
          btnA.textContent = 'Accept';
          if (window.DSHUI && DSHUI.toast) DSHUI.toast((res && res.message) || 'Failed to accept', 'err');
        }
      })
      .catch(function () {
        btnA.disabled = btnD.disabled = false;
        btnA.textContent = 'Accept';
        if (window.DSHUI && DSHUI.toast) DSHUI.toast('Network error', 'err');
      });
  }
  function declineInvite(invite, btnA, btnD) {
    btnA.disabled = btnD.disabled = true;
    api('/api/pk-bet?action=decline', 'POST', { inviteId: invite.id })
      .catch(function () {})
      .then(function () {
        rememberDismissed(invite.id);
        removeOverlay();
      });
  }
  function poll() {
    if (shouldSkip()) return;
    if (!localStorage.getItem('auth_token')) return;
    api('/api/pk-bet?action=pending').then(function (res) {
      if (!res || !res.success) return;
      var inv = res.incoming;
      if (!inv) {
        if (overlayEl) removeOverlay();
        currentInvite = null;
        return;
      }
      // 已经因为关闭而记住这条邀请，就别再弹
      if (inv.id === dismissedId) return;
      // 同一条已经在显示
      if (overlayEl && currentInvite && currentInvite.id === inv.id) return;
      render(inv);
    }).catch(function () {});
  }
  function start() {
    tryRestoreDismissed();
    if (!localStorage.getItem('auth_token')) return;
    // poll() itself checks shouldSkip() every tick, so enabling/disabling the setting
    // takes effect without a reload and pk pages still make no network requests.
    setTimeout(function () {
      poll();
      pollTimer = setInterval(poll, POLL_MS);
    }, FIRST_DELAY_MS);
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
