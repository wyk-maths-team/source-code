// api/ai.js — authenticated, DeepSeek-compatible transparent proxy at https://moj.wyk.edu.hk/ai
// Client auth: Authorization: Bearer <WYK_MATHS_API> (or x-api-key).
// Upstream auth uses the server-only DEEPSEEK_API_KEY; the client never sees it.
// Every upstream response's token usage is accumulated atomically in metadata._id='aiProxyUsage'.
import crypto from 'node:crypto';
import { connectToDatabase } from './_db.js';
import { normalizeAiUsage, extractUsageFromJsonBuffer, SseUsageTracker, recordAiProxyUsage } from '../lib/ai-proxy.js';

const HOP_BY_HOP = new Set(['connection','keep-alive','proxy-authenticate','proxy-authorization','te','trailer','transfer-encoding','upgrade','content-length','content-encoding']);
const INTERNAL_QUERY = '__ai_path';

function sendError(res, status, message, type = 'invalid_request_error', code = null) {
  if (res.headersSent) { try { res.end(); } catch {} return; }
  return res.status(status).json({ error: { message, type, param: null, code } });
}

function safeEqual(a, b) {
  const ab = Buffer.from(String(a || ''), 'utf8'); const bb = Buffer.from(String(b || ''), 'utf8');
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function readProvidedKey(req) {
  const h = req.headers && req.headers.authorization;
  if (typeof h === 'string') { const m = /^Bearer\s+(.+)$/i.exec(h.trim()); if (m) return m[1].trim(); }
  let x = req.headers && (req.headers['x-api-key'] || req.headers['api-key']);
  if (Array.isArray(x)) x = x[0];
  return typeof x === 'string' ? x.trim() : '';
}

function upstreamPath(req) {
  if (typeof req.aiPath === 'string') return req.aiPath.replace(/^\/+/, '');
  let p = req.query ? req.query[INTERNAL_QUERY] : undefined;
  if (Array.isArray(p)) p = p.join('/');
  if (p !== undefined && p !== null) return String(p).replace(/^\/+/, '');
  const raw = String(req.url || '').split('?')[0];
  if (raw.startsWith('/api/ai/')) return raw.slice('/api/ai/'.length);
  return '';
}

function upstreamQuery(req) {
  const raw = String(req.url || ''); const at = raw.indexOf('?'); if (at < 0) return '';
  const params = new URLSearchParams(raw.slice(at + 1)); params.delete(INTERNAL_QUERY);
  const q = params.toString(); return q ? '?' + q : '';
}

function forwardHeaders(req, rawBody, upstreamKey) {
  const h = {
    'Authorization': 'Bearer ' + upstreamKey,
    'Accept': (req.headers && req.headers.accept) || 'application/json',
    'Accept-Encoding': 'identity',
    'User-Agent': (req.headers && req.headers['user-agent']) || 'wyk-maths-ai-gateway',
  };
  if (rawBody !== undefined) h['Content-Type'] = (req.headers && req.headers['content-type']) || 'application/json';
  return h;
}

async function meter(dbPromise, info) {
  try { const db = await dbPromise; if (db) await recordAiProxyUsage(db, info); }
  catch (e) { console.error('[ai-proxy] metering setup failed:', e && e.message); }
}

async function handler(req, res) {
  const configured = String(process.env.WYK_MATHS_API || '').trim();
  if (!configured) return sendError(res, 503, 'AI gateway access key is not configured', 'server_error', 'gateway_not_configured');
  const supplied = readProvidedKey(req);
  if (!supplied || !safeEqual(supplied, configured)) return sendError(res, 401, 'Authentication Fails, Your api key is invalid', 'authentication_error', 'invalid_api_key');

  const upstreamKey = String(process.env.DEEPSEEK_API_KEY || '').trim();
  if (!upstreamKey) return sendError(res, 503, 'Upstream DeepSeek API key is not configured', 'server_error', 'upstream_not_configured');

  const method = String(req.method || 'GET').toUpperCase();
  const path = upstreamPath(req);
  const base = String(process.env.DEEPSEEK_API_BASE || 'https://api.deepseek.com').replace(/\/+$/, '');
  const target = base + (path ? '/' + path : '') + upstreamQuery(req);

  let rawBody;
  if (method !== 'GET' && method !== 'HEAD' && req.body !== undefined && req.body !== null) {
    if (Buffer.isBuffer(req.body) || typeof req.body === 'string') rawBody = req.body;
    else {
      let payload = req.body;
      // DeepSeek only emits usage in streaming chat responses when include_usage is requested.
      // Force it upstream so every streamed call can be accounted for; all chunks remain official-format.
      if (payload && typeof payload === 'object' && payload.stream === true && /(?:^|\/)chat\/completions\/?$/.test(path)) {
        const so = payload.stream_options && typeof payload.stream_options === 'object' ? payload.stream_options : {};
        payload = { ...payload, stream_options: { ...so, include_usage: true } };
      }
      rawBody = JSON.stringify(payload);
    }
  }

  const started = Date.now();
  const expectUsage = method === 'POST' && /(?:^|\/)(?:chat\/completions|completions)\/?$/.test(path);
  const dbPromise = connectToDatabase().catch(e => { console.error('[ai-proxy] DB connect failed:', e && e.message); return null; });
  let upstream;
  try {
    upstream = await fetch(target, { method, headers: forwardHeaders(req, rawBody, upstreamKey), body: rawBody, redirect: 'manual' });
  } catch (e) {
    await meter(dbPromise, { usage: null, statusCode: 502, expectUsage, durationMs: Date.now() - started });
    return sendError(res, 502, 'Upstream DeepSeek request failed: ' + (e && e.message ? e.message : 'network error'), 'api_error', 'upstream_unreachable');
  }

  for (const [name, value] of upstream.headers) {
    const lower = name.toLowerCase(); if (HOP_BY_HOP.has(lower) || lower === 'set-cookie') continue;
    try { res.setHeader(name, value); } catch {}
  }
  res.status(upstream.status);
  const ctype = String(upstream.headers.get('content-type') || '').toLowerCase();
  const isSSE = ctype.includes('text/event-stream');
  let usage = null;

  if (method === 'HEAD' || upstream.body === null) {
    await meter(dbPromise, { usage: null, statusCode: upstream.status, expectUsage, durationMs: Date.now() - started });
    return res.end();
  }

  if (isSSE) {
    if (typeof res.flushHeaders === 'function') { try { res.flushHeaders(); } catch {} }
    const reader = upstream.body.getReader(); const tracker = new SseUsageTracker();
    try {
      while (true) {
        const step = await reader.read(); if (step.done) break;
        const chunk = step.value; if (!chunk || !chunk.length) continue;
        tracker.push(chunk);
        if (!res.writableEnded && !res.destroyed) {
          try { res.write(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)); } catch { /* keep draining upstream for accounting */ }
        }
      }
      usage = tracker.finish();
    } catch (e) {
      console.error('[ai-proxy] stream relay error:', e && e.message);
      usage = tracker.finish();
    }
    // Finish the atomic accounting before closing the stream, so the response cannot complete unmetered.
    await meter(dbPromise, { usage, statusCode: upstream.status, expectUsage, durationMs: Date.now() - started });
    if (!res.writableEnded) { try { res.end(); } catch {} }
    return;
  }

  let buf;
  try { buf = Buffer.from(await upstream.arrayBuffer()); }
  catch (e) {
    await meter(dbPromise, { usage: null, statusCode: 502, expectUsage, durationMs: Date.now() - started });
    return sendError(res, 502, 'Failed to read upstream response', 'api_error', 'upstream_read_failed');
  }
  if (ctype.includes('application/json') || ctype.includes('+json')) usage = extractUsageFromJsonBuffer(buf);
  await meter(dbPromise, { usage, statusCode: upstream.status, expectUsage, durationMs: Date.now() - started });
  if (!res.writableEnded) res.end(buf);
}

export default handler;
