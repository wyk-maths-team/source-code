// lib/rateLimit.js
// 分布式固定窗口限流：MongoDB 单文档原子聚合管道更新。
//
// 之前用实例内 Map，Vercel 每个实例各算各的，真实上限 = 单实例上限 × 活跃实例数。
// 现在每次判定都在 rate_limits 集合里对同一个 _id 做一次 findOneAndUpdate：
// 窗口重置、计数、超限封禁、封禁到期恢复全部在一个原子操作里完成，跨实例共享。
//
// 若数据库暂不可用，会退回实例内限流并记录告警（至少先挡住单实例刷接口），
// 而不是直接放行。rate_limits.expiresAt 的 TTL 索引见 lib/indexes.js。
import { createHash } from 'node:crypto';
import { getDb } from './mongo.js';

const DEFAULT_WINDOW_MS = 1000;      // 1 秒窗口
const DEFAULT_MAX_REQ = 30;          // 每秒 30 次
const DEFAULT_BAN_MS = 30_000;       // 超限后封禁 30 秒
const CLEANUP_MS = 60_000;
const ENTRY_TTL_MS = 5 * 60_000;
const RATE_LIMIT_COLLECTION = 'rate_limits';

function unwrap(result) {
  if (!result) return null;
  return Object.prototype.hasOwnProperty.call(result, 'value') ? result.value : result;
}

export function clientIp(req) {
  return String(
    req.headers['x-vercel-forwarded-for'] ||
    req.headers['x-real-ip'] ||
    req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
    req.socket?.remoteAddress || 'unknown'
  ).trim();
}

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** 对 bucket 的原始标识作哈希，避免把 IP / 用户名原样写进限流集合。 */
export function rateLimitDocumentId(name, rawKey) {
  const digest = createHash('sha256').update(String(rawKey)).digest('hex').slice(0, 24);
  return String(name).slice(0, 40) + ':' + digest;
}

/** 单文档原子状态机：固定窗口计数 + 超限封禁 + 封禁到期重置。 */
export function buildRateLimitPipeline({ now, max, windowMs, banMs }) {
  const banned = '$bannedUntil';
  return [
    { $set: {
      __banActive: { $gt: [{ $ifNull: [banned, 0] }, now] },
      __banExpired: { $and: [{ $gt: [{ $ifNull: [banned, 0] }, 0] }, { $lte: [{ $ifNull: [banned, 0] }, now] }] },
      __windowExpired: { $gte: [now, { $add: [{ $ifNull: ['$windowStart', 0] }, windowMs] }] },
    } },
    { $set: {
      __reset: { $or: ['$__banExpired', { $and: [{ $not: ['$__banActive'] }, '$__windowExpired'] }] },
    } },
    { $set: {
      windowStart: { $cond: ['$__reset', now, { $ifNull: ['$windowStart', now] }] },
      count: { $cond: ['$__reset', 0, { $ifNull: ['$count', 0] }] },
      bannedUntil: { $cond: ['$__reset', 0, { $ifNull: [banned, 0] }] },
    } },
    { $set: {
      count: { $cond: ['$__banActive', '$count', { $add: ['$count', 1] }] },
    } },
    { $set: {
      bannedUntil: {
        $cond: [
          { $and: [{ $not: ['$__banActive'] }, { $gt: ['$count', max] }] },
          { $add: [now, banMs] },
          '$bannedUntil',
        ],
      },
    } },
    { $set: {
      updatedAt: { $literal: new Date(now) },
      // 每次访问顺延 TTL；最后访问后再保留窗口 + 封禁 + 60 秒供清理任务回收。
      expiresAt: { $literal: new Date(now + windowMs + banMs + 60_000) },
    } },
    { $unset: ['__banActive', '__banExpired', '__windowExpired', '__reset'] },
  ];
}

/** 在 MongoDB 中原子消耗一次额度。返回最新计数/封禁状态。 */
export async function consumeMongoRateLimit(db, docId, { now = Date.now(), max, windowMs, banMs } = {}) {
  const col = db.collection(RATE_LIMIT_COLLECTION);
  const pipeline = buildRateLimitPipeline({ now, max, windowMs, banMs });
  let raw = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      raw = await col.findOneAndUpdate({ _id: docId }, pipeline, { upsert: true, returnDocument: 'after' });
      break;
    } catch (err) {
      // 两个实例同时为同一新 bucket upsert 时，一个会撞 _id 唯一索引；再执行一次即可命中已有文档。
      if (err && err.code === 11000 && attempt === 0) continue;
      throw err;
    }
  }
  const doc = unwrap(raw);
  if (!doc || typeof doc.count !== 'number') throw new Error('rate limit state unavailable');
  const bannedUntil = Number(doc.bannedUntil) || 0;
  const allowed = !(bannedUntil > now);
  return {
    allowed, remaining: Math.max(0, max - doc.count), count: doc.count,
    retryAfter: allowed ? 0 : Math.max(1, Math.ceil((bannedUntil - now) / 1000)),
    resetAt: Number(doc.windowStart || now) + windowMs,
  };
}

export function createRateLimiter({ getDb: getDbFn = () => getDb(process.env.MONGODB_DB || 'wyk_math'), now: nowFn = () => Date.now() } = {}) {
  const buckets = new Map();
  let _lastCleanup = Date.now();
  let _lastFallbackWarn = 0;

  function cleanup(now) {
    if (now - _lastCleanup < CLEANUP_MS) return;
    _lastCleanup = now;
    for (const [key, entry] of buckets) {
      const last = entry.timestamps[entry.timestamps.length - 1] || 0;
      if (now - Math.max(last, entry.bannedUntil) > ENTRY_TTL_MS) buckets.delete(key);
    }
  }

  // 数据库故障时的实例内退路，规则与旧实现一致。
  function applyLocal(name, rawKey, res, { max, windowMs, banMs, now }) {
    cleanup(now);
    const key = name + '|' + rawKey;
    let entry = buckets.get(key);
    if (!entry) { entry = { timestamps: [], bannedUntil: 0 }; buckets.set(key, entry); }
    if (entry.bannedUntil > now) return sendLimited(res, Math.ceil((entry.bannedUntil - now) / 1000));
    const cutoff = now - windowMs;
    entry.timestamps = entry.timestamps.filter(t => t > cutoff);
    if (entry.timestamps.length >= max) {
      entry.bannedUntil = now + banMs;
      entry.timestamps = [];
      return sendLimited(res, Math.ceil(banMs / 1000));
    }
    entry.timestamps.push(now);
    return true;
  }

  function sendLimited(res, retryAfter) {
    const retry = Math.max(1, Math.round(retryAfter));
    res.setHeader('Retry-After', String(retry));
    const message = `Too many requests. Banned for ${retry} seconds.`;
    res.status(429).json({
      success: false, error: message, message, retryAfter: retry,
      code: 'RATE_LIMITED',
    });
    return false;
  }

  async function applyRateLimit(req, res, opts = {}) {
    const name = String(opts.name || 'ip');
    const max = positiveInt(opts.max, DEFAULT_MAX_REQ);
    const windowMs = positiveInt(opts.windowMs, DEFAULT_WINDOW_MS);
    const banMs = positiveInt(opts.banMs, DEFAULT_BAN_MS);
    const rawKey = opts.key === undefined || opts.key === null || opts.key === '' ? clientIp(req) : String(opts.key);
    const now = nowFn();

    if (opts.store !== 'memory') {
      try {
        const db = await getDbFn();
        const docId = rateLimitDocumentId(name, rawKey);
        const state = await consumeMongoRateLimit(db, docId, { now, max, windowMs, banMs });
        if (!state.allowed) return sendLimited(res, state.retryAfter);
        return true;
      } catch (err) {
        if (now - _lastFallbackWarn > 10_000) {
          _lastFallbackWarn = now;
          console.warn('[rateLimit] distributed store unavailable, using per-instance fallback:', (err && err.message) || err);
        }
      }
    }
    return applyLocal(name, rawKey, res, { max, windowMs, banMs, now });
  }

  return { applyRateLimit, bucketCount: () => buckets.size };
}

const defaultLimiter = createRateLimiter();
export const applyRateLimit = defaultLimiter.applyRateLimit;
export const bucketCount = defaultLimiter.bucketCount;
