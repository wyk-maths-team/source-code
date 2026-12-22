// lib/session.js — browser session cookie helpers + request credential extraction.
//
// Browsers keep the signed session JWT in an HttpOnly cookie (`moj_session`). JavaScript
// never sees it. A second, non-secret hint cookie (`moj_auth=1`) lets the tiny inline
// page gate and bootstrap scripts know whether to ask the server for the current user.
// Bearer tokens are still accepted for non-browser clients, tests and one-time adoption
// of legacy localStorage sessions; browsers never store or send them after migration.
import jwt from 'jsonwebtoken';

export const SESSION_COOKIE = 'moj_session';
export const HINT_COOKIE = 'moj_auth';
export const SESSION_MAX_AGE_SEC = 7 * 24 * 60 * 60;
export const SESSION_TTL = '7d';

export function isHttpsRequest(req) {
  const h = (req && req.headers) || {};
  const proto = String(h['x-forwarded-proto'] || '').split(',')[0].trim();
  if (proto) return proto === 'https';
  if (req && req.socket && req.socket.encrypted) return true;
  return false;
}

export function getCookieValue(req, name) {
  const raw = (req && req.headers && req.headers.cookie) || '';
  if (!raw) return '';
  const parts = raw.split(';');
  for (const p of parts) {
    const i = p.indexOf('=');
    if (i < 0) continue;
    if (p.slice(0, i).trim() !== name) continue;
    const v = p.slice(i + 1).trim();
    try { return decodeURIComponent(v); } catch { return v; }
  }
  return '';
}

function appendCookie(res, cookie) {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) res.setHeader('Set-Cookie', cookie);
  else if (Array.isArray(existing)) res.setHeader('Set-Cookie', [...existing, cookie]);
  else res.setHeader('Set-Cookie', [existing, cookie]);
}

function serialize(name, value, opts) {
  const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${opts.path || '/'}`, `Max-Age=${opts.maxAge}`, 'SameSite=Lax'];
  if (opts.httpOnly) parts.push('HttpOnly');
  if (opts.secure) parts.push('Secure');
  return parts.join('; ');
}

export function signSessionToken(user) {
  return jwt.sign({
    username: user.username,
    role: user.role || 'student',
    displayName: user.displayName || user.username,
    pfp: user.pfp || '',
    tv: Number(user.tokenVersion) || 0,
  }, process.env.JWT_SECRET, { expiresIn: SESSION_TTL });
}

/** Set the HttpOnly session cookie + non-secret JS-readable login hint. */
export function setSessionCookie(req, res, user) {
  const token = signSessionToken(user);
  const secure = isHttpsRequest(req);
  appendCookie(res, serialize(SESSION_COOKIE, token, { maxAge: SESSION_MAX_AGE_SEC, httpOnly: true, secure }));
  appendCookie(res, serialize(HINT_COOKIE, '1', { maxAge: SESSION_MAX_AGE_SEC, httpOnly: false, secure }));
  return token;
}

/** Expire both cookies. The HttpOnly one can only be removed by the server. */
export function clearSessionCookie(req, res) {
  const secure = isHttpsRequest(req);
  appendCookie(res, serialize(SESSION_COOKIE, '', { maxAge: 0, httpOnly: true, secure }));
  appendCookie(res, serialize(HINT_COOKIE, '', { maxAge: 0, httpOnly: false, secure }));
}

function looksLikeJwt(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);
}

/** Raw bearer token (only when it actually looks like a JWT). */
export function bearerToken(req) {
  const raw = (req && req.headers && req.headers.authorization) || '';
  if (!raw.startsWith('Bearer ')) return '';
  const token = raw.slice(7).trim();
  return looksLikeJwt(token) ? token : '';
}

/**
 * Verify the request JWT from either Authorization: Bearer or the HttpOnly cookie.
 * Returns { payload, source } or null. Cookie-authenticated unsafe requests must be
 * same-origin (defence-in-depth on top of SameSite=Lax).
 */
export function verifyRequestJwt(req, opts = {}) {
  const secret = process.env.JWT_SECRET;
  if (!secret) return null;
  const candidates = [];
  const bearer = bearerToken(req);
  if (bearer) candidates.push({ token: bearer, source: 'bearer' });
  if (opts.cookie !== false) {
    const cookie = getCookieValue(req, SESSION_COOKIE);
    if (looksLikeJwt(cookie) && cookie !== bearer) candidates.push({ token: cookie, source: 'cookie' });
  }
  const method = String((req && req.method) || 'GET').toUpperCase();
  const unsafe = !['GET', 'HEAD', 'OPTIONS'].includes(method);
  for (const c of candidates) {
    try {
      const payload = jwt.verify(c.token, secret);
      if (!payload || typeof payload !== 'object') continue;
      if (c.source === 'cookie' && unsafe && !isSameOriginMutation(req)) continue;
      return { payload, source: c.source };
    } catch { /* try next credential */ }
  }
  return null;
}

export function isSameOriginMutation(req) {
  const origin = req && req.headers && req.headers.origin;
  if (!origin) return true; // non-browser / same-origin navigations without Origin
  let oh;
  try { oh = new URL(origin).host; } catch { return false; }
  const host = String((req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '').split(',')[0].trim();
  return !!host && oh.toLowerCase() === host.toLowerCase();
}