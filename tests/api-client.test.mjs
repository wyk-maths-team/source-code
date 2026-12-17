// tests/api-client.test.mjs
// 零网络验证 core/api.js：GET 超时/取消、只读并发去重、写请求不去重。
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = readFileSync(path.resolve(HERE, '../assets/js/core/api.js'), 'utf8');
function harness(fetchImpl, token = 'token-abcdef') {
  const calls = []; const storage = new Map([['auth_token', token]]);
  const localStorage = { getItem: (k) => storage.has(k) ? storage.get(k) : null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) };
  const window = { localStorage, location: { href: '/ranklist.html' }, setTimeout, clearTimeout };
  const sandbox = { window, localStorage, fetch: (url, init) => { calls.push({ url, init }); return fetchImpl(url, init); }, AbortController, setTimeout, clearTimeout, console };
  vm.runInNewContext(SOURCE, sandbox, { filename: 'api.js' });
  return { api: window.API, calls, storage };
}
const jsonResponse = (body) => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
const deferred = () => { let resolve, reject; const promise = new Promise((res, rej) => { resolve = res; reject = rej; }); return { promise, resolve, reject }; };
const flush = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(r => setImmediate(r)); };

test('API.get 对相同 path+token 的并发请求只发一次，完成后清理 inflight', async () => {
  const gate = deferred(); const { api, calls } = harness(async () => gate.promise);
  const a = api.get('/api/users?action=directory', { timeoutMs: 500 }); const b = api.get('/api/users?action=directory', { timeoutMs: 500 });
  assert.equal(a, b); assert.equal(calls.length, 1);
  gate.resolve(jsonResponse({ success: true, value: 1 }));
  assert.deepEqual(JSON.parse(JSON.stringify(await a)), { success: true, value: 1 }); await flush();
  const c = await api.get('/api/users?action=directory', { timeoutMs: 500 }).catch(e => e);
  assert.equal(calls.length, 2); // 第二次已重新发请求（这里 fake 返回已 resolve 的 gate）
  assert.equal(c.value, 1);
});

test('去重 key 区分不同路径、不同 token；dedupe:false 强制新请求', async () => {
  const gates = new Map(); const { api, calls, storage } = harness((url) => { const g = deferred(); gates.set(url + '|' + calls.length, g); return g.promise; });
  const a = api.get('/api/a', { timeoutMs: 500 }); const b = api.get('/api/b', { timeoutMs: 500 }); assert.equal(calls.length, 2);
  const c = api.get('/api/a', { timeoutMs: 500, dedupe: false }); assert.equal(calls.length, 3); assert.notEqual(a, c);
  storage.set('auth_token', 'other-token'); const d = api.get('/api/a', { timeoutMs: 500 }); assert.equal(calls.length, 4);
  for (const g of gates.values()) g.resolve(jsonResponse({ success: true }));
  await Promise.all([a, b, c, d]);
});

test('GET 超时返回 ApiError(TIMEOUT)，并真正中止 fetch signal', async () => {
  let signal; const { api } = harness((url, init) => { signal = init.signal; return new Promise((resolve, reject) => { init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); }); }); });
  const err = await api.get('/api/slow', { timeoutMs: 25 }).catch(e => e);
  assert.equal(err.name, 'ApiError'); assert.equal(err.code, 'TIMEOUT'); assert.equal(err.status, 'TIMEOUT'); assert.match(err.message, /超时/); assert.equal(signal.aborted, true);
});

test('响应体读取阶段超时同样返回 TIMEOUT', async () => {
  const { api } = harness((url, init) => Promise.resolve({ ok: true, status: 200, text: () => new Promise((resolve, reject) => { init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); }); }) }));
  const err = await api.get('/api/slow-body', { timeoutMs: 25 }).catch(e => e);
  assert.equal(err.code, 'TIMEOUT');
});

test('外部 AbortSignal 取消请求返回 ABORTED；写请求不会被 GET 去重', async () => {
  const { api, calls } = harness((url, init) => new Promise((resolve, reject) => { init.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); }); }));
  const c1 = new AbortController(); const p = api.get('/api/cancel', { signal: c1.signal, timeoutMs: 500 }); c1.abort();
  const err = await p.catch(e => e); assert.equal(err.code, 'ABORTED');
  const { api: writeApi, calls: writeCalls } = harness(async () => jsonResponse({ success: true }));
  await Promise.all([writeApi.post('/api/submit', { answer: 1 }), writeApi.post('/api/submit', { answer: 1 })]);
  assert.equal(writeCalls.length, 2); assert.equal(writeCalls[0].init.method, 'POST'); assert.equal(writeCalls[0].init.headers['Content-Type'], 'application/json'); assert.equal(writeCalls[0].init.body, '{"answer":1}');
});
