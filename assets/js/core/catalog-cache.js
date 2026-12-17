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
