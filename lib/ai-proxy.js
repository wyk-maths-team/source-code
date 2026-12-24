// lib/ai-proxy.js — usage normalisation, SSE usage tracking and atomic /ai accounting.
export const AI_USAGE_META_ID = 'aiProxyUsage';

function num(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }

/** Normalise official DeepSeek/OpenAI usage into the counters stored in metadata.aiProxyUsage. */
export function normalizeAiUsage(u) {
  if (!u || typeof u !== 'object') return null;
  // Already-normalized counters are accepted so metering is idempotent.
  if (u.promptTokens !== undefined || u.completionTokens !== undefined || u.cacheHitTokens !== undefined) {
    const promptTokens = num(u.promptTokens), completionTokens = num(u.completionTokens);
    const total = Number(u.totalTokens);
    const hit = num(u.cacheHitTokens);
    const missGiven = u.cacheMissTokens !== undefined && Number.isFinite(Number(u.cacheMissTokens));
    return { promptTokens, completionTokens, totalTokens: Number.isFinite(total) && total >= 0 ? total : promptTokens + completionTokens, cacheHitTokens: hit, cacheMissTokens: missGiven ? num(u.cacheMissTokens) : Math.max(0, promptTokens - hit) };
  }
  const promptTokens = num(u.prompt_tokens);
  const completionTokens = num(u.completion_tokens);
  const totalRaw = Number(u.total_tokens);
  const totalTokens = Number.isFinite(totalRaw) && totalRaw >= 0 ? totalRaw : promptTokens + completionTokens;
  const detailsCached = u.prompt_tokens_details && typeof u.prompt_tokens_details === 'object' ? u.prompt_tokens_details.cached_tokens : undefined;
  const hitRaw = u.prompt_cache_hit_tokens !== undefined ? u.prompt_cache_hit_tokens : detailsCached;
  const cacheHitTokens = num(hitRaw);
  const missGiven = u.prompt_cache_miss_tokens !== undefined && Number.isFinite(Number(u.prompt_cache_miss_tokens));
  const cacheMissTokens = missGiven ? num(u.prompt_cache_miss_tokens) : Math.max(0, promptTokens - cacheHitTokens);
  return { promptTokens, completionTokens, totalTokens, cacheHitTokens, cacheMissTokens };
}

/** Extract usage from a non-streaming JSON response body. */
export function extractUsageFromJsonBuffer(buf) {
  try { const obj = JSON.parse(Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf)); return normalizeAiUsage(obj && obj.usage); }
  catch { return null; }
}

/** Incremental parser for DeepSeek SSE streams. Keeps only usage; never changes forwarded bytes. */
export class SseUsageTracker {
  constructor() { this.decoder = new TextDecoder(); this.buffer = ''; this.usage = null; this.events = 0; }
  push(chunk) { this.buffer += this.decoder.decode(chunk, { stream: true }); this.#drain(false); }
  finish() { this.buffer += this.decoder.decode(); this.#drain(true); return this.usage; }
  #drain(flush) {
    let nl;
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl).replace(/\r$/, ''); this.buffer = this.buffer.slice(nl + 1); this.#line(line);
    }
    if (flush && this.buffer.trim()) { this.#line(this.buffer.replace(/\r$/, '')); this.buffer = ''; }
  }
  #line(line) {
    if (!line.startsWith('data:')) return;
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') return;
    try { const obj = JSON.parse(payload); if (obj && obj.usage) { const u = normalizeAiUsage(obj.usage); if (u) { this.usage = u; this.events++; } } } catch { /* partial/non-JSON line: ignore */ }
  }
}

export function extractUsageFromSseText(text) { const t = new SseUsageTracker(); t.push(Buffer.from(String(text || ''), 'utf8')); return t.finish(); }

/**
 * Atomically accumulate one upstream response into metadata._id='aiProxyUsage'.
 * Every counter is updated by a single MongoDB $inc + upsert, so concurrent proxy calls never lose counts.
 */
export async function recordAiProxyUsage(db, { usage = null, statusCode = 200, expectUsage = false, durationMs = 0 } = {}) {
  if (!db) throw new Error('recordAiProxyUsage: missing db');
  const u = usage ? normalizeAiUsage(usage) : null;
  const inc = {
    requests: 1,
    httpErrors: statusCode >= 400 ? 1 : 0,
    promptTokens: u ? u.promptTokens : 0,
    completionTokens: u ? u.completionTokens : 0,
    totalTokens: u ? u.totalTokens : 0,
    cacheHitTokens: u ? u.cacheHitTokens : 0,
    cacheMissTokens: u ? u.cacheMissTokens : 0,
    meteredResponses: u ? 1 : 0,
    responsesWithoutUsage: expectUsage && statusCode < 400 && !u ? 1 : 0,
  };
  const now = new Date(); let lastErr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      await db.collection('metadata').updateOne(
        { _id: AI_USAGE_META_ID },
        { $inc: inc, $set: { updatedAt: now, lastDurationMs: Math.max(0, Math.round(Number(durationMs) || 0)) }, $setOnInsert: { createdAt: now } },
        { upsert: true }
      );
      return true;
    } catch (e) { lastErr = e; if (attempt < 4) await new Promise(r => setTimeout(r, 100 * attempt)); }
  }
  console.error('[ai-proxy] usage metering failed:', lastErr && lastErr.message);
  return false;
}
