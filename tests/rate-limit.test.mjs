// tests/rate-limit.test.mjs
// 离线验证分布式限流客户端：Mongo 返回解释、冲突重试、数据库故障时本地退路。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter, consumeMongoRateLimit, rateLimitDocumentId, buildRateLimitPipeline } from '../lib/rateLimit.js';

function fakeRes() {
  return { statusCode: 200, headers: {}, body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(n) { this.statusCode = n; return this; },
    json(b) { this.body = b; return this; } };
}
function req(ip = '203.0.113.9') { return { headers: { 'x-forwarded-for': ip }, socket: { remoteAddress: ip } }; }

test('Mongo 主路径：同一 key 哈希成稳定文档 id，原子 upsert 返回剩余额度', async () => {
  let calls = [];
  const col = { async findOneAndUpdate(filter, pipeline, options) { calls.push({ filter, pipeline, options }); return { value: { count: 3, windowStart: 1000, bannedUntil: 0 } }; } };
  const db = { collection(name) { assert.equal(name, 'rate_limits'); return col; } };
  const state = await consumeMongoRateLimit(db, rateLimitDocumentId('api', '203.0.113.9'), { now: 1200, max: 5, windowMs: 1000, banMs: 5000 });
  assert.deepEqual(state, { allowed: true, remaining: 2, count: 3, retryAfter: 0, resetAt: 2000 });
  assert.equal(calls.length, 1); assert.equal(calls[0].options.upsert, true); assert.equal(calls[0].options.returnDocument, 'after');
  assert.match(calls[0].filter._id, /^api:[a-f0-9]{24}$/); assert.ok(!calls[0].filter._id.includes('203.0.113.9'));
  assert.equal(rateLimitDocumentId('api', '203.0.113.9'), calls[0].filter._id);
  assert.notEqual(rateLimitDocumentId('api', '203.0.113.10'), calls[0].filter._id);
  assert.equal(calls[0].pipeline.length, 7);
});

test('并发 upsert 撞 E11000：同一调用内重试并返回结果', async () => {
  let tries = 0;
  const col = { async findOneAndUpdate() { tries++; if (tries === 1) { const e = new Error('dup'); e.code = 11000; throw e; } return { value: { count: 1, windowStart: 1000, bannedUntil: 0 } }; } };
  const state = await consumeMongoRateLimit({ collection: () => col }, 'x', { now: 1000, max: 2, windowMs: 1000, banMs: 1000 });
  assert.equal(tries, 2); assert.equal(state.allowed, true); assert.equal(state.remaining, 1);
});

test('处于封禁期的状态返回拒绝与 Retry-After 秒数', async () => {
  const col = { async findOneAndUpdate() { return { value: { count: 6, windowStart: 1000, bannedUntil: 4500 } }; } };
  const state = await consumeMongoRateLimit({ collection: () => col }, 'x', { now: 2000, max: 5, windowMs: 1000, banMs: 5000 });
  assert.equal(state.allowed, false); assert.equal(state.retryAfter, 3); assert.equal(state.remaining, 0);
});

test('applyRateLimit 使用分布式状态并返回 429', async () => {
  let now = 2000; const limiter = createRateLimiter({ now: () => now, getDb: async () => ({ collection: () => ({ async findOneAndUpdate() { return { value: { count: 6, windowStart: 1000, bannedUntil: 4500 } }; } }) }) });
  const res = fakeRes(); const ok = await limiter.applyRateLimit(req(), res, { name: 'login', max: 5, windowMs: 1000, banMs: 5000 });
  assert.equal(ok, false); assert.equal(res.statusCode, 429); assert.equal(res.headers['Retry-After'], '3'); assert.equal(res.body.code, 'RATE_LIMITED'); assert.match(res.body.message, /Too many requests/);
  assert.equal(limiter.bucketCount(), 0, '成功的分布式限流不应写入本地桶');
});

test('数据库不可用时退回本地限流：仍执行窗口、封禁与恢复', async () => {
  let now = 1_000_000; const limiter = createRateLimiter({ now: () => now, getDb: async () => { throw new Error('db offline'); } });
  const opts = { name: 'ai', max: 2, windowMs: 1000, banMs: 5000 };
  assert.equal(await limiter.applyRateLimit(req('198.51.100.7'), fakeRes(), opts), true);
  assert.equal(await limiter.applyRateLimit(req('198.51.100.7'), fakeRes(), opts), true);
  const blocked = fakeRes(); assert.equal(await limiter.applyRateLimit(req('198.51.100.7'), blocked, opts), false);
  assert.equal(blocked.statusCode, 429); assert.equal(blocked.headers['Retry-After'], '5');
  assert.equal(await limiter.applyRateLimit(req('198.51.100.7'), fakeRes(), opts), false);
  assert.equal(await limiter.applyRateLimit(req('198.51.100.8'), fakeRes(), opts), true, '不同 key 互不影响');
  now += 5001; assert.equal(await limiter.applyRateLimit(req('198.51.100.7'), fakeRes(), opts), true, '封禁到期后恢复');
  assert.equal(limiter.bucketCount(), 2);
});

test('显式 store=memory 不连接数据库，可用于本地测试', async () => {
  let dbCalls = 0; const limiter = createRateLimiter({ getDb: async () => { dbCalls++; return {}; } });
  assert.equal(await limiter.applyRateLimit(req(), fakeRes(), { store: 'memory', max: 1, windowMs: 1000, banMs: 1000 }), true);
  assert.equal(await limiter.applyRateLimit(req(), fakeRes(), { store: 'memory', max: 1, windowMs: 1000, banMs: 1000 }), false);
  assert.equal(dbCalls, 0);
});
