// assets/js/map-answer-lock.js
// Shared, dependency-free cache for the targeted "active map questions" submission-list shield.
// The map page writes currently doable-but-not-cleared problem ids into localStorage;
// the main site's submission list/detail pages read that cache for the signed-in user.
(function (root, factory) {
  var api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  try { root.MojMapAnswerLock = api; } catch (e) {}
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';
  var STORAGE_PREFIX = 'moj:mapSubmissionLock:v1:';
  var CACHE_VERSION = 1;

  function storageKey(username) { return STORAGE_PREFIX + String(username || ''); }

  function predecessors(id, links) {
    return (links || []).map(function (l) {
      if (l.a === id) return { id: l.b, type: l.type || 'normal', dir: 'out' };
      if (l.b === id) return { id: l.a, type: l.type || 'normal', dir: 'in' };
      return null;
    }).filter(Boolean);
  }

  function onStartTile(n, starts) {
    return (starts || []).some(function (p) { return p.x === n.x && p.y === n.y; });
  }

  // Mirrors map.js isUnlocked(): starts are always open; normal links need one marked
  // predecessor; a gate needs every incoming gate source fully cleared.
  function isUnlocked(n, steles, links, starts) {
    if (onStartTile(n, starts)) return true;
    if (n.__forced) return true;
    var preds = predecessors(n.id, links);
    if (!preds.length) return true;
    var gates = preds.filter(function (p) { return p.type === 'gate' && p.dir === 'in'; });
    if (gates.length) {
      return gates.every(function (p) {
        var q = (steles || []).filter(function (s) { return s.id === p.id; })[0];
        if (!q) return false;
        var total = (q.problems || []).length;
        return total > 0 && (q.solved || 0) >= total;
      });
    }
    return preds.some(function (p) {
      var q = (steles || []).filter(function (s) { return s.id === p.id; })[0];
      return q ? (q.solved || 0) >= 1 : false;
    });
  }

  // X = every question belonging to a currently unlocked, placed stele that is not cleared yet.
  // Tasks cleared by a devil pass are already in server cleared, so they count as finished.
  function activeProblemIds(state) {
    var steles = (state && state.steles) || [];
    var links = (state && state.links) || [];
    var starts = (state && state.starts) || [];
    var ids = [];
    var seen = Object.create(null);
    steles.forEach(function (n) {
      if (n.x === null || n.x === undefined || n.y === null || n.y === undefined) return;
      if (!isUnlocked(n, steles, links, starts)) return;
      var list = Array.isArray(n.problems) ? n.problems : [];
      var cleared = Array.isArray(n.cleared) ? n.cleared.map(String) : list.slice(0, n.solved || 0).map(String);
      list.forEach(function (pid) {
        var id = String(pid);
        if (cleared.indexOf(id) >= 0 || seen[id]) return;
        seen[id] = true;
        ids.push(id);
      });
    });
    return ids;
  }

  function defaultStorage() {
    try { return root.localStorage; } catch (e) { return null; }
  }

  function parseCache(raw) {
    if (!raw) return null;
    try {
      var x = JSON.parse(raw);
      return x && typeof x === 'object' && x.version === CACHE_VERSION && typeof x.username === 'string' && x.maps && typeof x.maps === 'object' ? x : null;
    } catch (e) { return null; }
  }

  // Only users explicitly enabled by the server policy get a cache written. A snapshot is
  // kept per map so switching HA and MO does not forget active questions on the other map.
  function writeMapSnapshot(username, mapKey, enabled, state, storage, now) {
    if (!username) return null;
    storage = storage || defaultStorage();
    if (!storage) return null;
    var key = storageKey(username);
    try {
      if (!enabled) { storage.removeItem(key); return null; }
      var cache = parseCache(storage.getItem(key));
      if (!cache || cache.username !== username) cache = { version: CACHE_VERSION, username: username, maps: {} };
      cache.maps[String(mapKey || '').toUpperCase()] = {
        problemIds: activeProblemIds(state),
        updatedAt: (now === undefined ? Date.now() : now)
      };
      storage.setItem(key, JSON.stringify(cache));
      return cache;
    } catch (e) { return null; }
  }

  function readCache(username, storage) {
    if (!username) return null;
    storage = storage || defaultStorage();
    if (!storage) return null;
    try {
      var cache = parseCache(storage.getItem(storageKey(username)));
      return cache && cache.username === username ? cache : null;
    } catch (e) { return null; }
  }

  // Union of all cached maps for this exact username. Missing/corrupt/stale-other-user data
  // means no ids, which is the same behaviour as a normal user.
  function readProtectedProblemIds(username, storage) {
    var cache = readCache(username, storage);
    if (!cache) return [];
    var out = [], seen = Object.create(null);
    Object.keys(cache.maps).forEach(function (m) {
      var ids = cache.maps[m] && Array.isArray(cache.maps[m].problemIds) ? cache.maps[m].problemIds : [];
      ids.forEach(function (pid) {
        var id = String(pid);
        if (!seen[id]) { seen[id] = true; out.push(id); }
      });
    });
    return out;
  }

  function isProblemLocked(username, problemId, storage) {
    return readProtectedProblemIds(username, storage).indexOf(String(problemId)) >= 0;
  }

  return {
    STORAGE_PREFIX: STORAGE_PREFIX,
    CACHE_VERSION: CACHE_VERSION,
    storageKey: storageKey,
    isUnlocked: isUnlocked,
    activeProblemIds: activeProblemIds,
    writeMapSnapshot: writeMapSnapshot,
    readCache: readCache,
    readProtectedProblemIds: readProtectedProblemIds,
    isProblemLocked: isProblemLocked
  };
});
