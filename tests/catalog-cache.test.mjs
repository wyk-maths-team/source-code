// tests/catalog-cache.test.mjs
// 零网络 / 零数据库的本地回归：用 vm + 内存 localStorage + fetch 假实现加载浏览器 IIFE。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import vm from 'node:vm';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODULE_PATH = path.resolve(HERE, '../assets/js/core/catalog-cache.js');
const MODULE_SOURCE = readFileSync(MODULE_PATH, 'utf8');

const PROBLEM_KEY = 'problemListCache_full';
const VERSION_KEY = 'problemListVersion';
const DIRECTORY_PREFIX = 'userDirectoryCache_v1:';
const BASE_TIME = Date.UTC(2026, 11, 16, 10, 0, 0); // 2026-12-16 18:00 HKT
const DAY_MS = 24 * 60 * 60 * 1000;
const hkDay = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 10);
const TODAY = hkDay(BASE_TIME);
const TOMORROW = hkDay(BASE_TIME + DAY_MS);
const YESTERDAY = hkDay(BASE_TIME - DAY_MS);
const VERSION = 2026121601;

const PROBLEMS = [
  { id: 'P1001', name: 'Alpha Sort', difficulty: 1, tags: ['basics'], public: true, solves: 12 },
  { id: 'P1002', name: 'Beta Graph', difficulty: 2, tags: ['graph'], public: true, solves: 3 },
  { id: 'AB200', name: 'Prefix Match', difficulty: 3, tags: ['dp'], public: true, solves: 0 },
];
const ALL_TAGS = ['basics', 'graph', 'dp'];
const USERS = [
  { username: 'alice', displayName: 'Alice Zhang', realName: '张三', schoolId: 'hk1' },
  { username: 'bob', displayName: 'Bobby Lee', realName: '李四', schoolId: 'hk2' },
];
const SCHOOLS = [
  { id: 'hk1', name: 'Hong Kong High', nameZh: '香港一中', logo: 'https://cdn.example/hk1.png' },
  { id: 'hk2', name: 'Kowloon School', nameZh: '九龙学校', logo: '' },
];
const USER_TUPLES = USERS.map((u) => [u.username, u.displayName, u.realName, u.schoolId]);
const SCHOOL_TUPLES = SCHOOLS.map((s) => [s.id, s.name, s.nameZh, s.logo]);

const plain = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const flush = async (rounds = 12) => {
  for (let i = 0; i < rounds; i++) await new Promise((resolve) => setImmediate(resolve));
};
async function waitFor(check, label = 'condition') {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error('Timed out waiting for ' + label);
}
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}
function jsonResponse(body, init = {}) {
  const { ok = true, status = 200 } = init;
  return { ok, status, json: async () => (body === undefined ? undefined : structuredClone(body)) };
}
function problemPayload(overrides = {}) {
  return {
    problems: overrides.problems ?? PROBLEMS,
    allTags: overrides.allTags ?? ALL_TAGS,
    timestamp: overrides.timestamp ?? BASE_TIME,
  };
}
function directoryPayload(overrides = {}) {
  return {
    version: overrides.version ?? 1,
    date: overrides.date ?? TODAY,
    savedAt: overrides.savedAt ?? BASE_TIME,
    users: overrides.users ?? USER_TUPLES,
    schools: overrides.schools ?? SCHOOL_TUPLES,
  };
}

class MemoryStorage {
  constructor(entries = {}) {
    this.map = new Map();
    this.failSetKeys = new Set();
    this.failRemoveKeys = new Set();
    this.failAllSet = false;
    for (const [key, value] of Object.entries(entries)) this.map.set(key, String(value));
  }
  get length() { return this.map.size; }
  key(index) { return [...this.map.keys()][index] ?? null; }
  getItem(key) { const k = String(key); return this.map.has(k) ? this.map.get(k) : null; }
  setItem(key, value) {
    const k = String(key);
    if (this.failAllSet || this.failSetKeys.has(k)) throw new Error('QuotaExceededError (simulated)');
    this.map.set(k, String(value));
  }
  removeItem(key) {
    const k = String(key);
    if (this.failRemoveKeys.has(k)) throw new Error('removeItem failed (simulated)');
    this.map.delete(k);
  }
  keys() { return [...this.map.keys()]; }
}

function createHarness(options = {}) {
  const { token = 'tok-secret', entries = {}, now = BASE_TIME, fetchImpl = defaultFetchImpl } = options;
  const initial = { ...entries };
  if (token !== null && token !== undefined) initial.auth_token = token;
  const storage = new MemoryStorage(initial);
  const clock = { now };
  const fetchCalls = [];
  const timers = [];
  const events = [];
  const warnings = [];
  const windowListeners = Object.create(null);
  class FixedDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(clock.now);
      else super(...args);
    }
    static now() { return clock.now; }
  }
  class FakeCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }
  function fakeFetch(url, init) {
    fetchCalls.push({ url, init });
    try { return Promise.resolve(fetchImpl(url, init)); } catch (error) { return Promise.reject(error); }
  }
  const windowObj = {
    addEventListener(type, fn) { (windowListeners[type] ||= []).push(fn); },
    dispatchEvent(event) {
      events.push(event);
      for (const fn of windowListeners[event.type] || []) fn(event);
      return true;
    },
  };
  const sandbox = {
    window: windowObj,
    localStorage: storage,
    fetch: fakeFetch,
    CustomEvent: FakeCustomEvent,
    Date: FixedDate,
    setTimeout(fn, delay, ...args) {
      timers.push({ fn, delay, args });
      return timers.length;
    },
    clearTimeout() {},
    console: {
      warn(...args) { warnings.push(args.map(String).join(' ')); },
      error(...args) { warnings.push(args.map(String).join(' ')); },
      log() {},
    },
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(MODULE_SOURCE, context, { filename: MODULE_PATH });
  const api = windowObj.MojCatalog;
  assert.ok(api, 'module should expose window.MojCatalog');
  return {
    api, storage, clock, fetchCalls, timers, events, warnings, window: windowObj,
    runTimers() {
      let guard = 0;
      while (timers.length) {
        assert.ok(++guard < 100, 'timer loop guard');
        const timer = timers.shift();
        timer.fn(...timer.args);
      }
    },
    dispatchStorage(key) { for (const fn of windowListeners.storage || []) fn({ key }); },
  };
}

function defaultFetchImpl(url) {
  if (url === '/api/problem?all=1') return Promise.resolve(jsonResponse({ success: true, version: VERSION, problems: PROBLEMS, allTags: ALL_TAGS }));
  if (url === '/api/users?action=directory') return Promise.resolve(jsonResponse({ success: true, users: USERS, schools: SCHOOLS }));
  return Promise.reject(new Error('Unexpected fetch ' + url));
}
function assertAuthRequest(call, url, token) {
  assert.equal(call.url, url);
  assert.equal(call.init.headers.Authorization, 'Bearer ' + token);
  assert.equal(call.init.headers.Accept, 'application/json');
  assert.equal(call.init.cache, 'no-store');
}
const dirKey = (date) => DIRECTORY_PREFIX + date;
const raw = (storage, key) => JSON.parse(storage.getItem(key));

test('1. 未登录：不自动预取，ensure/search 全部访问也不发任何请求', async () => {
  const h = createHarness({ token: null });
  assert.equal(h.timers.length, 0);
  assert.equal(h.fetchCalls.length, 0);
  assert.equal(await h.api.ensureAll(), null);
  assert.equal(await h.api.ensureProblems(), null);
  assert.equal(await h.api.ensureDirectory(), null);
  assert.deepEqual(plain(await h.api.searchProblems('al')), []);
  assert.deepEqual(plain(await h.api.searchUsers('al')), []);
  h.runTimers();
  await flush();
  assert.equal(h.fetchCalls.length, 0);
});

test('2. 已登录冷启动：定时自动各拉取一次，带鉴权并写入题目/版本/当日四元组/学校字典', async () => {
  const token = 'tok-cold-abc';
  const h = createHarness({ token });
  assert.equal(h.timers.length, 1);
  assert.equal(h.timers[0].delay, 0);
  assert.equal(h.fetchCalls.length, 0);
  h.runTimers();
  await waitFor(() => h.storage.getItem(PROBLEM_KEY) !== null && h.storage.getItem(dirKey(TODAY)) !== null, 'cold caches');
  await flush();
  assert.equal(h.fetchCalls.length, 2);
  const problemCalls = h.fetchCalls.filter((c) => c.url === '/api/problem?all=1');
  const dirCalls = h.fetchCalls.filter((c) => c.url === '/api/users?action=directory');
  assert.equal(problemCalls.length, 1);
  assert.equal(dirCalls.length, 1);
  assertAuthRequest(problemCalls[0], '/api/problem?all=1', token);
  assertAuthRequest(dirCalls[0], '/api/users?action=directory', token);
  assert.equal(h.api.hkDate(), TODAY);
  assert.equal(h.api.directoryKey(), dirKey(TODAY));
  assert.equal(h.storage.getItem(VERSION_KEY), String(VERSION));
  assert.deepEqual(raw(h.storage, PROBLEM_KEY), { problems: PROBLEMS, allTags: ALL_TAGS, timestamp: BASE_TIME });
  assert.deepEqual(raw(h.storage, dirKey(TODAY)), {
    version: 1, date: TODAY, savedAt: BASE_TIME,
    users: USER_TUPLES, schools: SCHOOL_TUPLES,
  });
  assert.equal(raw(h.storage, dirKey(TODAY)).users.length, 2);
  assert.ok(raw(h.storage, dirKey(TODAY)).users.every((t) => Array.isArray(t) && t.length === 4));
  assert.ok(raw(h.storage, dirKey(TODAY)).schools.every((t) => Array.isArray(t) && t.length === 4));
  const problemEvent = h.events.find((e) => e.type === 'moj:catalog:problems-updated');
  const dirEvent = h.events.find((e) => e.type === 'moj:catalog:directory-updated');
  assert.deepEqual(plain(problemEvent.detail), { version: String(VERSION) });
  assert.deepEqual(plain(dirEvent.detail), { date: TODAY, count: USERS.length });
  const dir = h.api.getDirectory();
  assert.equal(dir.users[0].username, 'alice');
  assert.equal(dir.schools.hk1.nameZh, '香港一中');
});

test('3. 强缓存：题目 timestamp 很旧但 version 存在仍命中；两份有效缓存再次初始化/ensureAll 不联网', async () => {
  const oldTs = BASE_TIME - 90 * DAY_MS;
  const oldProblems = [{ id: 'OLD1', name: 'Old Strong Cache' }];
  const oldDir = directoryPayload({ date: TODAY, savedAt: oldTs, users: [['dana', 'Dana Old', '达娜', 'hk9']], schools: [['hk9', 'Old School', '旧学校', '']] });
  const entries = {
    [PROBLEM_KEY]: JSON.stringify(problemPayload({ problems: oldProblems, allTags: ['old'], timestamp: oldTs })),
    [VERSION_KEY]: '7',
    [dirKey(TODAY)]: JSON.stringify(oldDir),
  };
  const h = createHarness({ token: 'tok-cached', entries });
  assert.equal(h.timers.length, 1);
  h.runTimers();
  await flush();
  assert.equal(h.fetchCalls.length, 0);
  const staleHit = h.api.getProblemsCache({ allowStale: true });
  assert.ok(staleHit);
  assert.deepEqual(plain(staleHit.problems), oldProblems);
  const directHit = h.api.getProblemsCache();
  assert.ok(directHit, '默认 getProblemsCache() 也应命中只要 version 存在的强缓存');
  assert.deepEqual(plain(directHit.problems), oldProblems);
  const ensured = await h.api.ensureProblems();
  assert.equal(ensured.success, true);
  assert.equal(ensured.fromCache, true);
  assert.equal(ensured.version, '7');
  assert.deepEqual(plain(ensured.problems), oldProblems);
  assert.deepEqual(plain(ensured.allTags), ['old']);
  const dir = await h.api.ensureDirectory();
  assert.equal(dir.date, TODAY);
  assert.equal(dir.users[0].displayName, 'Dana Old');
  const [ap, ad] = await h.api.ensureAll();
  assert.equal(ap.fromCache, true);
  assert.equal(ad.users[0].username, 'dana');
  assert.equal(ad.schools.hk9.nameZh, '旧学校');
  assert.equal(h.fetchCalls.length, 0);
});

test('4. 题目缓存缺 version 视为未命中并联网补写；显式 refreshProblems 绕过强缓存', async () => {
  const cachedProblems = [{ id: 'C1', name: 'Cached Without Version' }];
  const entries = {
    [PROBLEM_KEY]: JSON.stringify(problemPayload({ problems: cachedProblems, allTags: ['old'], timestamp: BASE_TIME - DAY_MS })),
    [dirKey(TODAY)]: JSON.stringify(directoryPayload()),
  };
  const h = createHarness({ token: 'tok-v', entries });
  assert.equal(h.api.getProblemsCache(), null);
  h.runTimers();
  await waitFor(() => h.storage.getItem(VERSION_KEY) === String(VERSION), 'version backfilled');
  await flush();
  assert.equal(h.fetchCalls.length, 1);
  assertAuthRequest(h.fetchCalls[0], '/api/problem?all=1', 'tok-v');
  assert.deepEqual(raw(h.storage, PROBLEM_KEY), { problems: PROBLEMS, allTags: ALL_TAGS, timestamp: BASE_TIME });
  const first = await h.api.ensureProblems();
  assert.equal(first.fromCache, true);
  const refreshed = await h.api.ensureProblems(true);
  assert.equal(h.fetchCalls.length, 2);
  assert.equal(refreshed.success, true);
  assert.equal(refreshed.version, VERSION);
  assert.equal(refreshed.fromCache, undefined);
  assert.deepEqual(plain(refreshed.problems), PROBLEMS);
  const viaAlias = await h.api.refreshProblems();
  assert.equal(h.fetchCalls.length, 3);
  assert.deepEqual(plain(viaAlias.problems), PROBLEMS);
  const after = await h.api.ensureProblems();
  assert.equal(after.fromCache, true);
  assert.equal(h.fetchCalls.length, 3);
});

test('5. 用户目录跨天成功换新：只保留新日期键并删除旧日期，其他键不受影响', async () => {
  const entries = {
    [PROBLEM_KEY]: JSON.stringify(problemPayload()),
    [VERSION_KEY]: '7',
    [dirKey(TODAY)]: JSON.stringify(directoryPayload({ date: TODAY, savedAt: BASE_TIME - DAY_MS })),
    [dirKey(YESTERDAY)]: JSON.stringify(directoryPayload({ date: YESTERDAY, savedAt: BASE_TIME - 2 * DAY_MS })),
    'unrelatedKey': 'keep-me',
  };
  const h = createHarness({ token: 'tok-rotate', now: BASE_TIME, entries });
  h.runTimers();
  await flush();
  assert.equal(h.fetchCalls.length, 0);
  assert.equal(h.api.getDirectory().date, TODAY);
  const day2Now = BASE_TIME + DAY_MS;
  h.clock.now = day2Now;
  assert.equal(h.api.hkDate(), TOMORROW);
  const renewed = await h.api.ensureDirectory();
  assert.equal(h.fetchCalls.length, 1);
  assertAuthRequest(h.fetchCalls[0], '/api/users?action=directory', 'tok-rotate');
  assert.equal(renewed.date, TOMORROW);
  assert.deepEqual(plain(renewed.users), plain(USERS));
  assert.deepEqual(raw(h.storage, dirKey(TOMORROW)), {
    version: 1, date: TOMORROW, savedAt: day2Now, users: USER_TUPLES, schools: SCHOOL_TUPLES,
  });
  const directoryKeys = h.storage.keys().filter((k) => k.startsWith(DIRECTORY_PREFIX));
  assert.deepEqual(directoryKeys, [dirKey(TOMORROW)]);
  assert.equal(h.storage.getItem(dirKey(TODAY)), null);
  assert.equal(h.storage.getItem(dirKey(YESTERDAY)), null);
  assert.equal(h.storage.getItem('unrelatedKey'), 'keep-me');
  const after = await h.api.ensureDirectory();
  assert.equal(after.date, TOMORROW);
  assert.equal(h.fetchCalls.length, 1);
});

test('6. 跨天抓取失败：旧目录仍保留，getDirectory/ensureDirectory 回退最近旧目录且不抛错', async () => {
  const oldDay = directoryPayload({ date: YESTERDAY, savedAt: BASE_TIME - DAY_MS, users: [['olduser', 'Old User', '旧用户', 'hk1']] });
  const olderDay = directoryPayload({ date: hkDay(BASE_TIME - 2 * DAY_MS), savedAt: BASE_TIME - 2 * DAY_MS, users: [['ancient', 'Ancient User', '更旧用户', 'hk1']] });
  const entries = {
    [PROBLEM_KEY]: JSON.stringify(problemPayload()),
    [VERSION_KEY]: '7',
    [dirKey(YESTERDAY)]: JSON.stringify(oldDay),
    [dirKey(hkDay(BASE_TIME - 2 * DAY_MS))]: JSON.stringify(olderDay),
  };
  const h = createHarness({ token: 'tok-offline', now: BASE_TIME + DAY_MS, entries, fetchImpl: (url) => Promise.reject(new Error('offline: ' + url)) });
  h.runTimers();
  await waitFor(() => h.fetchCalls.length >= 1, 'failed directory fetch attempt');
  await flush();
  assert.equal(h.fetchCalls.length, 1);
  assert.equal(h.fetchCalls[0].url, '/api/users?action=directory');
  assert.equal(h.storage.getItem(dirKey(TOMORROW)), null);
  assert.equal(h.storage.getItem(dirKey(YESTERDAY)), JSON.stringify(oldDay));
  assert.ok(h.storage.getItem(dirKey(hkDay(BASE_TIME - 2 * DAY_MS))));
  const fallback = h.api.getDirectory();
  assert.ok(fallback);
  assert.equal(fallback.date, YESTERDAY);
  assert.equal(fallback.users[0].username, 'olduser');
  assert.equal(fallback.users[0].displayName, 'Old User');
  const ensured = await h.api.ensureDirectory();
  assert.equal(ensured.date, YESTERDAY);
  assert.equal(ensured.users[0].username, 'olduser');
  assert.equal(h.fetchCalls.length, 2);
  assert.equal(h.storage.getItem(dirKey(TOMORROW)), null);
  assert.ok(h.storage.getItem(dirKey(YESTERDAY)));
  assert.ok(h.warnings.some((line) => line.includes('user directory refresh failed')));
});

test('7. 题目成功路径的异常响应不覆盖已有好缓存（业务失败/字段类型错误/HTTP 失败/JSON 解析失败）', async () => {
  const good = problemPayload({ problems: [{ id: 'KEEP', name: 'Keep Me' }], allTags: ['keep'], timestamp: BASE_TIME - DAY_MS });
  const entries = { [PROBLEM_KEY]: JSON.stringify(good), [VERSION_KEY]: '7', [dirKey(TODAY)]: JSON.stringify(directoryPayload()) };
  const beforeRaw = entries[PROBLEM_KEY];
  const responses = [
    () => Promise.resolve(jsonResponse({ success: false, message: 'maintenance', problems: [{ id: 'BAD', name: 'Bad' }] })),
    () => Promise.resolve(jsonResponse({ success: true, problems: 'not-an-array', allTags: [], version: 999 })),
    () => Promise.resolve({ ok: false, status: 503, json: async () => ({ success: true, problems: [{ id: 'BAD', name: 'Bad' }] }) }),
    () => Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('bad json')) }),
  ];
  let index = 0;
  const h = createHarness({ token: 'tok-bad', entries, fetchImpl: () => responses[index++]() });
  h.runTimers();
  await flush();
  assert.equal(h.fetchCalls.length, 0);
  for (let i = 0; i < responses.length; i++) {
    const result = await h.api.ensureProblems(true);
    assert.equal(result, null, 'response #' + i + ' should be rejected');
    assert.equal(h.fetchCalls.length, i + 1);
    assert.equal(h.storage.getItem(PROBLEM_KEY), beforeRaw);
    assert.equal(h.storage.getItem(VERSION_KEY), '7');
    assert.deepEqual(plain(h.api.getProblemsCache({ allowStale: true }).problems), [{ id: 'KEEP', name: 'Keep Me' }]);
  }
  assert.equal(h.events.filter((e) => e.type === 'moj:catalog:problems-updated').length, 0);
  assert.ok(h.warnings.some((line) => line.includes('problems refresh failed')));
});

test('8. 用户目录成功路径的异常响应不覆盖已有好缓存，ensureDirectory 返回旧目录', async () => {
  const good = directoryPayload({ users: [['keeper', 'Keeper Name', '守护者', 'hk1']] });
  const entries = { [PROBLEM_KEY]: JSON.stringify(problemPayload()), [VERSION_KEY]: '7', [dirKey(TODAY)]: JSON.stringify(good) };
  const beforeRaw = entries[dirKey(TODAY)];
  const responses = [
    () => Promise.resolve(jsonResponse({ success: false, users: [{ username: 'bad' }], schools: [] })),
    () => Promise.resolve(jsonResponse({ success: true, users: [], schools: [], version: 1 })),
    () => Promise.resolve(jsonResponse({ success: true, users: 'not-an-array', schools: [] })),
    () => Promise.resolve({ ok: false, status: 500, json: async () => ({ success: true, users: [{ username: 'bad' }] }) }),
    () => Promise.resolve({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('bad json')) }),
  ];
  let index = 0;
  const h = createHarness({ token: 'tok-bad', entries, fetchImpl: () => responses[index++]() });
  h.runTimers();
  await flush();
  assert.equal(h.fetchCalls.length, 0);
  for (let i = 0; i < responses.length; i++) {
    const result = await h.api.ensureDirectory(true);
    assert.ok(result, 'response #' + i + ' should fall back to old directory');
    assert.equal(result.users[0].username, 'keeper');
    assert.equal(h.fetchCalls.length, i + 1);
    assert.equal(h.storage.getItem(dirKey(TODAY)), beforeRaw);
    assert.deepEqual(h.storage.keys().filter((k) => k.startsWith(DIRECTORY_PREFIX)), [dirKey(TODAY)]);
  }
  assert.equal(h.events.filter((e) => e.type === 'moj:catalog:directory-updated').length, 0);
  assert.ok(h.warnings.some((line) => line.includes('user directory refresh failed')));
});

test('9. 写缓存配额异常：saveProblemsCache 返回 false、不崩溃、不覆盖已有好缓存也不更新内存', async () => {
  const old = problemPayload({ problems: [{ id: 'KEEP', name: 'Keep Me' }], allTags: ['keep'], timestamp: BASE_TIME - DAY_MS });
  const entries = { [PROBLEM_KEY]: JSON.stringify(old), [VERSION_KEY]: '7' };
  const h = createHarness({ token: null, entries });
  assert.equal(h.api.getProblemsCache().problems[0].id, 'KEEP');
  const beforeRaw = h.storage.getItem(PROBLEM_KEY);
  h.storage.failSetKeys.add(PROBLEM_KEY);
  let ok;
  assert.doesNotThrow(() => { ok = h.api.saveProblemsCache([{ id: 'NEW', name: 'New' }], ['newtag'], 999); });
  assert.equal(ok, false);
  assert.equal(h.storage.getItem(PROBLEM_KEY), beforeRaw);
  assert.equal(h.storage.getItem(VERSION_KEY), '7');
  assert.deepEqual(plain(h.api.getProblemsCache({ allowStale: true }).problems), [{ id: 'KEEP', name: 'Keep Me' }]);
  assert.equal(h.events.filter((e) => e.type === 'moj:catalog:problems-updated').length, 0);
  assert.ok(h.warnings.some((line) => line.includes('problem cache write failed')));
});

test('10. 写缓存配额异常：saveDirectory 返回 null、不崩溃、旧目录保留且不清理旧日期键', async () => {
  const todayDir = directoryPayload({ users: [['alice', 'Alice Old', '张三', 'hk1']] });
  const yesterdayDir = directoryPayload({ date: YESTERDAY, savedAt: BASE_TIME - DAY_MS, users: [['old', 'Old', '旧', 'hk1']] });
  const entries = { [dirKey(TODAY)]: JSON.stringify(todayDir), [dirKey(YESTERDAY)]: JSON.stringify(yesterdayDir) };
  const h = createHarness({ token: null, entries });
  assert.equal(h.api.getDirectory().users[0].displayName, 'Alice Old');
  h.storage.failSetKeys.add(dirKey(TODAY));
  let result;
  assert.doesNotThrow(() => { result = h.api.saveDirectory({ users: [{ username: 'new', displayName: 'New User', realName: '新人', schoolId: 'hk2' }], schools: SCHOOLS }, TODAY); });
  assert.equal(result, null);
  assert.equal(h.storage.getItem(dirKey(TODAY)), JSON.stringify(todayDir));
  assert.equal(h.storage.getItem(dirKey(YESTERDAY)), JSON.stringify(yesterdayDir));
  assert.equal(h.api.getDirectory().users[0].displayName, 'Alice Old');
  assert.equal(h.events.filter((e) => e.type === 'moj:catalog:directory-updated').length, 0);
  assert.ok(h.warnings.some((line) => line.includes('user directory write failed')));
});

test('11. 用户目录写入配额失败时 ensureDirectory 回退旧目录，不把新数据当成已落盘', async () => {
  const oldDay = directoryPayload({ date: YESTERDAY, savedAt: BASE_TIME - DAY_MS, users: [['olduser', 'Old User', '旧用户', 'hk1']] });
  const entries = { [dirKey(YESTERDAY)]: JSON.stringify(oldDay) };
  const h = createHarness({ token: 'tok-quota-dir', now: BASE_TIME + DAY_MS, entries });
  h.storage.failSetKeys.add(dirKey(TOMORROW));
  const ensured = await h.api.ensureDirectory();
  assert.ok(ensured);
  assert.equal(ensured.date, YESTERDAY);
  assert.equal(ensured.users[0].username, 'olduser');
  assert.equal(h.storage.getItem(dirKey(TOMORROW)), null);
  assert.ok(h.storage.getItem(dirKey(YESTERDAY)));
  assert.equal(h.fetchCalls.length, 1);
  assert.ok(h.warnings.some((line) => line.includes('user directory refresh failed')));
});

test('12. 并发去重：同一时刻多次 ensureProblems/ensureDirectory/ensureAll 共用 inflight，各只请求一次', async () => {
  const pending = {
    '/api/problem?all=1': deferred(),
    '/api/users?action=directory': deferred(),
  };
  const h = createHarness({ token: 'tok-race', fetchImpl: (url) => pending[url].promise });
  assert.equal(h.timers.length, 1);
  assert.equal(h.fetchCalls.length, 0);
  const allA = h.api.ensureAll();
  const allB = h.api.ensureAll();
  const pA = h.api.ensureProblems();
  const pB = h.api.ensureProblems();
  const dA = h.api.ensureDirectory();
  const dB = h.api.ensureDirectory();
  assert.equal(pA, pB);
  assert.equal(dA, dB);
  assert.equal(h.fetchCalls.length, 2);
  assert.equal(h.fetchCalls.filter((c) => c.url === '/api/problem?all=1').length, 1);
  assert.equal(h.fetchCalls.filter((c) => c.url === '/api/users?action=directory').length, 1);
  pending['/api/problem?all=1'].resolve(jsonResponse({ success: true, version: VERSION, problems: PROBLEMS, allTags: ALL_TAGS }));
  pending['/api/users?action=directory'].resolve(jsonResponse({ success: true, users: USERS, schools: SCHOOLS }));
  const [p1, p2, d1, d2, [ap, ad], [bp, bd]] = await Promise.all([pA, pB, dA, dB, allA, allB]);
  for (const res of [p1, p2, ap, bp]) {
    assert.equal(res.success, true);
    assert.equal(res.version, VERSION);
    assert.deepEqual(plain(res.problems), PROBLEMS);
  }
  for (const res of [d1, d2, ad, bd]) assert.equal(res.users[0].username, 'alice');
  assert.equal(h.fetchCalls.length, 2);
  assert.equal(h.storage.getItem(VERSION_KEY), String(VERSION));
  assert.ok(raw(h.storage, dirKey(TODAY)));
  const after = await h.api.ensureProblems();
  assert.equal(after.fromCache, true);
  assert.equal(h.fetchCalls.length, 2);
  assert.equal(h.timers.length, 1);
});

// ─────────────── 本地搜索 ───────────────
const SEARCH_PROBLEMS = [
  { id: 'rust', name: 'Systems Language' },
  { id: 'P-EXACT-NAME', name: 'rust' },
  { id: 'rust-basic', name: 'Borrow Checker' },
  { id: 'P-PREFIX-NAME', name: 'Rustacean Guide' },
  { id: 'X-RUST-INSIDE', name: 'Inside Id' },
  { id: 'P-CONTAINS-NAME', name: 'Learn Rust Today' },
  { id: 'Z102', name: 'Zebra Algorithms' },
  { id: 'P-PREFIX-ONLY', name: 'Zeta Quest' },
  { id: 'P-ZCONTAIN', name: 'Azure Sky' },
];
const SEARCH_RUST_ORDER = ['rust', 'P-EXACT-NAME', 'rust-basic', 'P-PREFIX-NAME', 'X-RUST-INSIDE', 'P-CONTAINS-NAME'];

function seededSearchHarness(problems, users, schools) {
  const problemRecords = problems.map((p) => ({ ...p, difficulty: 1, extraField: 'preserved' }));
  const tuples = users.map((u) => [u.username, u.displayName, u.realName, u.schoolId]);
  const schoolTuples = schools.map((s) => [s.id, s.name, s.nameZh, s.logo]);
  const entries = {
    [PROBLEM_KEY]: JSON.stringify(problemPayload({ problems: problemRecords, allTags: ['search'], timestamp: BASE_TIME })),
    [VERSION_KEY]: '1',
    [dirKey(TODAY)]: JSON.stringify(directoryPayload({ users: tuples, schools: schoolTuples })),
  };
  const h = createHarness({ token: null, entries });
  return { h, problemRecords };
}

test('13. 本地搜索题目：精确 > 前缀 > 包含，ID/题名可命中且大小写不敏感，返回完整条目', async () => {
  const { h, problemRecords } = seededSearchHarness(SEARCH_PROBLEMS, [{ username: 'only', displayName: 'Only User', realName: '仅', schoolId: 's1' }], [{ id: 's1', name: 'School', nameZh: '学校', logo: '' }]);
  const lower = plain(await h.api.searchProblems('rust', 20));
  assert.deepEqual(lower.map((p) => p.id), SEARCH_RUST_ORDER);
  const mixed = plain(await h.api.searchProblems('rUsT', 20));
  assert.deepEqual(mixed.map((p) => p.id), SEARCH_RUST_ORDER);
  const exactProblem = problemRecords.find((p) => p.id === 'rust');
  assert.deepEqual(lower[0], exactProblem);
  assert.deepEqual(lower[1], problemRecords.find((p) => p.id === 'P-EXACT-NAME'));
  assert.deepEqual(lower[2], problemRecords.find((p) => p.id === 'rust-basic'));
  assert.equal(h.fetchCalls.length, 0);
  // 仅命中题名与仅命中 ID 的定向查询
  assert.deepEqual(plain(await h.api.searchProblems('borrow', 10)).map((p) => p.id), ['rust-basic']);
  assert.deepEqual(plain(await h.api.searchProblems('x-rust', 10)).map((p) => p.id), ['X-RUST-INSIDE']);
  assert.deepEqual(plain(await h.api.searchProblems('does-not-exist', 10)), []);
  assert.equal(h.fetchCalls.length, 0);
});

test('14. 题目搜索边界：单字符只做前缀/精确、纯包含不命中；空查询返回 []；limit 生效', async () => {
  const { h } = seededSearchHarness(SEARCH_PROBLEMS, [{ username: 'only', displayName: 'Only User', realName: '仅', schoolId: 's1' }], [{ id: 's1', name: 'School', nameZh: '学校', logo: '' }]);
  const single = plain(await h.api.searchProblems('z', 20));
  assert.deepEqual(single.map((p) => p.id), ['Z102', 'P-PREFIX-ONLY']);
  assert.ok(!single.some((p) => p.id === 'P-ZCONTAIN'), '单字符不应命中纯包含（Azure Sky）');
  const upperSingle = plain(await h.api.searchProblems('Z', 20));
  assert.deepEqual(upperSingle.map((p) => p.id), ['Z102', 'P-PREFIX-ONLY']);
  for (const empty of ['', '   ', null, undefined]) assert.deepEqual(plain(await h.api.searchProblems(empty, 20)), []);
  assert.deepEqual(plain(await h.api.searchProblems('rust', 2)).map((p) => p.id), SEARCH_RUST_ORDER.slice(0, 2));
  assert.deepEqual(plain(await h.api.searchProblems('rust', 1)).map((p) => p.id), ['rust']);
  assert.equal((await h.api.searchProblems('rust')).length, 6, '默认 limit 为 6');
  assert.equal((await h.api.searchProblems('rust', 100)).length, 6);
  assert.equal(h.fetchCalls.length, 0);
});

const SEARCH_SCHOOLS = [
  { id: 'school-a', name: 'Alpha Academy', nameZh: '阿尔法学院', logo: 'https://cdn.example/a.png' },
  { id: 'school-b', name: 'Beta Institute', nameZh: '贝塔学院', logo: '' },
];
const SEARCH_USERS = [
  { username: 'lin', displayName: 'Lin Exact User', realName: '林一', schoolId: 'school-a' },
  { username: 'u-display-exact', displayName: 'Lin', realName: '欧阳', schoolId: 'school-a' },
  { username: 'u-real-exact', displayName: 'Different Handle', realName: 'LIN', schoolId: 'school-b' },
  { username: 'lin-prefix', displayName: 'Zed Prefix', realName: '甲', schoolId: 'school-a' },
  { username: 'u-prefix-name', displayName: 'Linnet Guide', realName: '乙', schoolId: 'school-b' },
  { username: 'u-prefix-real', displayName: 'Gamma Person', realName: 'Lindsey Wong', schoolId: 'school-a' },
  { username: 'x-lin-inside', displayName: 'Hidden One', realName: '丙', schoolId: 'unknown-school' },
  { username: 'u-contains-name', displayName: 'Captain Lincoln', realName: '丁', schoolId: 'school-b' },
  { username: 'u-contains-real', displayName: 'Delta Display', realName: 'Doctor Kalindo', schoolId: 'school-a' },
  { username: 'u-z-inside', displayName: 'Azure User', realName: '戊', schoolId: 'school-a' },
];
const SEARCH_USER_ORDER = ['lin', 'u-display-exact', 'u-real-exact', 'lin-prefix', 'u-prefix-name', 'u-prefix-real', 'x-lin-inside', 'u-contains-name', 'u-contains-real'];
function expectedSchool(id) {
  if (id === 'school-a') return { id: 'school-a', name: 'Alpha Academy', nameZh: '阿尔法学院', logo: 'https://cdn.example/a.png' };
  if (id === 'school-b') return { id: 'school-b', name: 'Beta Institute', nameZh: '贝塔学院', logo: '' };
  return null;
}

test('15. 本地搜索用户：用户名/显示名/真名命中，精确 > 前缀 > 包含，大小写不敏感，附 school 对象', async () => {
  const { h } = seededSearchHarness(SEARCH_PROBLEMS, SEARCH_USERS, SEARCH_SCHOOLS);
  const results = plain(await h.api.searchUsers('lIn', 20));
  assert.deepEqual(results.map((u) => u.username), SEARCH_USER_ORDER);
  assert.deepEqual(plain(await h.api.searchUsers('LIN', 20)).map((u) => u.username), SEARCH_USER_ORDER);
  for (const user of results) {
    const cached = SEARCH_USERS.find((u) => u.username === user.username);
    assert.deepEqual(user, {
      username: cached.username, displayName: cached.displayName, realName: cached.realName, schoolId: cached.schoolId,
      school: expectedSchool(cached.schoolId),
    });
  }
  const missing = results.find((u) => u.username === 'x-lin-inside');
  assert.equal(missing.school, null);
  const withLogo = results.find((u) => u.username === 'lin');
  assert.deepEqual(withLogo.school, expectedSchool('school-a'));
  // 仅通过真名包含命中
  assert.deepEqual(plain(await h.api.searchUsers('kalindo', 20)).map((u) => u.username), ['u-contains-real']);
  assert.deepEqual(plain(await h.api.searchUsers('nobody-here', 20)), []);
  assert.equal(h.fetchCalls.length, 0);
});

test('16. 用户搜索边界：单字符只做前缀/精确；空查询 []；limit 生效且仍返回 school', async () => {
  const { h } = seededSearchHarness(SEARCH_PROBLEMS, SEARCH_USERS, SEARCH_SCHOOLS);
  const single = plain(await h.api.searchUsers('z', 20));
  assert.deepEqual(single.map((u) => u.username), ['lin-prefix']);
  assert.ok(!single.some((u) => u.username === 'u-z-inside'), '单字符不应命中纯包含（Azure User / u-z-inside）');
  assert.deepEqual(plain(await h.api.searchUsers('Z', 20)).map((u) => u.username), ['lin-prefix']);
  for (const empty of ['', '   ', null, undefined]) assert.deepEqual(plain(await h.api.searchUsers(empty, 20)), []);
  const limited = plain(await h.api.searchUsers('lin', 3));
  assert.deepEqual(limited.map((u) => u.username), SEARCH_USER_ORDER.slice(0, 3));
  assert.deepEqual(limited[0].school, expectedSchool('school-a'));
  const one = plain(await h.api.searchUsers('lin', 1));
  assert.deepEqual(one.map((u) => u.username), ['lin']);
  assert.equal((await h.api.searchUsers('lin')).length, 6, '默认 limit 为 6');
  assert.equal((await h.api.searchUsers('lin', 5)).length, 5);
  assert.equal((await h.api.searchUsers('lin', 100)).length, SEARCH_USER_ORDER.length);
  assert.equal(h.fetchCalls.length, 0);
});

test('17. hydrateUser：从当日目录补全 displayName/realName/schoolId，保留其他动态字段且不改原对象', async () => {
  const users = [['alice', 'Alice Display', '张真名', 'hk1']];
  const schools = [['hk1', 'Hong Kong High', '香港一中', 'logo-a']];
  const entries = { [dirKey(TODAY)]: JSON.stringify(directoryPayload({ users, schools })) };
  const h = createHarness({ token: null, entries });
  const original = { username: 'alice', rank: 3, rating: 2450, solves: 88, pfp: 'a.png', displayName: 'old', realName: 'old-real', schoolId: 'old-school' };
  const hydrated = plain(h.api.hydrateUser(original));
  assert.deepEqual(hydrated, { username: 'alice', rank: 3, rating: 2450, solves: 88, pfp: 'a.png', displayName: 'Alice Display', realName: '张真名', schoolId: 'hk1' });
  assert.equal(original.displayName, 'old');
  assert.equal(original.realName, 'old-real');
  assert.equal(original.schoolId, 'old-school');
  assert.equal(h.fetchCalls.length, 0);
});

test('18. hydrateUser：用户缺失（或整个目录缺失）时用用户名兜底，动态字段保留', async () => {
  const entries = { [dirKey(TODAY)]: JSON.stringify(directoryPayload({ users: [['alice', 'Alice Display', '张真名', 'hk1']] })) };
  const h = createHarness({ token: null, entries });
  const ghostEntry = { username: 'ghost', rank: 99, rating: 800 };
  const ghost = plain(h.api.hydrateUser(ghostEntry));
  assert.deepEqual(ghost, { username: 'ghost', rank: 99, rating: 800, displayName: 'ghost', realName: '', schoolId: '' });
  assert.ok(!('displayName' in ghostEntry));
  assert.equal(h.api.getUser('ghost'), null);
  const empty = createHarness({ token: null });
  assert.deepEqual(plain(empty.api.hydrateUser({ username: 'lonely', rating: 10 })), { username: 'lonely', rating: 10, displayName: 'lonely', realName: '', schoolId: '' });
});

test('19. storage 事件：题目/版本与目录内存缓存分别失效并在下次读取时重载', async () => {
  const oldProblems = [{ id: 'OLD', name: 'Old Problem' }];
  const oldDir = directoryPayload({ users: [['alice', 'Alice Memory', '旧', 'hk1']] });
  const entries = {
    [PROBLEM_KEY]: JSON.stringify(problemPayload({ problems: oldProblems, allTags: ['old'], timestamp: BASE_TIME - DAY_MS })),
    [VERSION_KEY]: '1',
    [dirKey(TODAY)]: JSON.stringify(oldDir),
  };
  const h = createHarness({ token: null, entries });
  assert.equal(h.api.getProblemsCache().problems[0].name, 'Old Problem');
  assert.equal(h.api.getDirectory().users[0].displayName, 'Alice Memory');
  const newProblems = problemPayload({ problems: [{ id: 'NEW', name: 'New Problem' }], allTags: ['new'], timestamp: BASE_TIME });
  const newDir = directoryPayload({ users: [['bob', 'Bob NewTab', '新', 'hk2']], savedAt: BASE_TIME + 5 });
  h.storage.setItem(PROBLEM_KEY, JSON.stringify(newProblems));
  h.storage.setItem(VERSION_KEY, '2');
  h.storage.setItem(dirKey(TODAY), JSON.stringify(newDir));
  // 没有 storage 事件时仍读内存里的旧对象
  h.dispatchStorage('some-unrelated-key');
  assert.equal(h.api.getProblemsCache().problems[0].name, 'Old Problem');
  assert.equal(h.api.getDirectory().users[0].displayName, 'Alice Memory');
  h.dispatchStorage(PROBLEM_KEY);
  assert.equal(h.api.getProblemsCache().problems[0].name, 'New Problem');
  assert.deepEqual(plain(h.api.getProblemsCache().allTags), ['new']);
  assert.equal(h.api.getDirectory().users[0].displayName, 'Alice Memory', '题目键变化不应清目录内存');
  h.dispatchStorage(dirKey(TODAY));
  assert.equal(h.api.getDirectory().users[0].displayName, 'Bob NewTab');
  assert.equal(h.api.getDirectory().schools.hk2.name, 'Kowloon School');
  assert.equal(h.api.getProblemsCache().problems[0].name, 'New Problem', '目录键变化不应清题目内存');
  // 仅版本键变化也会让题目内存失效，并从 localStorage 读回最新 payload
  const newer = problemPayload({ problems: [{ id: 'NEWER', name: 'Newer Problem' }], allTags: ['newer'], timestamp: BASE_TIME + 10 });
  h.storage.setItem(PROBLEM_KEY, JSON.stringify(newer));
  h.storage.setItem(VERSION_KEY, '3');
  h.dispatchStorage(VERSION_KEY);
  assert.equal(h.api.getProblemsCache().problems[0].name, 'Newer Problem');
  assert.equal(h.storage.getItem(VERSION_KEY), '3');
  assert.equal(h.fetchCalls.length, 0);
});

test('20. 目录 revalidate：服务端 revision 未变时不写盘、不广播，变了才替换并广播', async () => {
  const oldStored = { ...directoryPayload({ users: [['alice', 'Alice Old', '旧', 'hk1']] }), revision: 'rev-1' };
  let serverRevision = 'rev-1';
  let serverUsers = [{ username: 'alice', displayName: 'Alice Old', realName: '旧', schoolId: 'hk1' }];
  const fetchImpl = (url) => {
    if (url === '/api/users?action=directory') return Promise.resolve(jsonResponse({ success: true, revision: serverRevision, users: serverUsers, schools: SCHOOLS }));
    return Promise.reject(new Error('Unexpected fetch ' + url));
  };
  const h = createHarness({ token: 'tok-revalidate', entries: { [dirKey(TODAY)]: JSON.stringify(oldStored) }, fetchImpl });
  const updatedEvents = () => h.events.filter(e => e.type === 'moj:catalog:directory-updated').length;
  const same = await h.api.revalidateDirectory();
  assert.equal(h.fetchCalls.length, 1); assert.equal(same.revision, 'rev-1'); assert.equal(same.users[0].displayName, 'Alice Old');
  assert.equal(raw(h.storage, dirKey(TODAY)).savedAt, oldStored.savedAt, 'revision 相同时不改写 savedAt');
  assert.equal(updatedEvents(), 0);
  serverRevision = 'rev-2'; serverUsers = [{ username: 'alice', displayName: 'Alice New', realName: '新', schoolId: 'hk2' }];
  const changed = await h.api.revalidateDirectory();
  assert.equal(h.fetchCalls.length, 2); assert.equal(changed.revision, 'rev-2'); assert.equal(changed.users[0].displayName, 'Alice New');
  assert.equal(changed.byName.alice.schoolId, 'hk2');
  assert.equal(raw(h.storage, dirKey(TODAY)).revision, 'rev-2'); assert.equal(updatedEvents(), 1);
  const again = await h.api.revalidateDirectory(); assert.equal(again.revision, 'rev-2'); assert.equal(updatedEvents(), 1); assert.equal(h.fetchCalls.length, 3);
});

test('21. 目录 revalidate 失败保留当前快照；首次无缓存时仍返回 null', async () => {
  const stored = { ...directoryPayload({ users: [['alice', 'Alice Local', '本地', 'hk1']] }), revision: 'rev-old' };
  const h = createHarness({ token: 'tok-revalidate', entries: { [dirKey(TODAY)]: JSON.stringify(stored) }, fetchImpl: () => Promise.reject(new Error('offline')) });
  const kept = await h.api.revalidateDirectory();
  assert.equal(kept.users[0].displayName, 'Alice Local'); assert.equal(kept.revision, 'rev-old'); assert.equal(h.fetchCalls.length, 1);
  assert.equal(h.warnings.some(w => w.includes('user directory refresh failed')), true);
  const cold = createHarness({ token: 'tok-cold', fetchImpl: () => Promise.reject(new Error('offline')) });
  assert.equal(await cold.api.revalidateDirectory(), null);
});

test('22. revalidate 与 ensureDirectory 同时触发只发一次网络请求，并共享同一 inflight', async () => {
  const gate = deferred(); let calls = 0;
  const fetchImpl = (url) => { calls++; return gate.promise; };
  const h = createHarness({ token: 'tok', fetchImpl });
  const a = h.api.ensureDirectory(); const b = h.api.revalidateDirectory(); const c = h.api.ensureDirectory();
  assert.equal(calls, 1);
  gate.resolve(jsonResponse({ success: true, revision: 'rev-x', users: USERS, schools: SCHOOLS }));
  const [first, second, third] = await Promise.all([a, b, c]);
  assert.equal(first.revision, 'rev-x'); assert.equal(second.revision, 'rev-x'); assert.equal(third.revision, 'rev-x'); assert.equal(calls, 1);
  assert.equal(raw(h.storage, dirKey(TODAY)).revision, 'rev-x');
});
