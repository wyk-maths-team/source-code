// Regression coverage for the HttpOnly cookie session + server-side account preferences migration.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setSessionCookie, clearSessionCookie, verifyRequestJwt, SESSION_COOKIE, HINT_COOKIE } from '../lib/session.js';
import { validatePrefPatch, PREF_KEYS } from '../lib/preferences-schema.js';
const read = (p) => fs.readFileSync(p, 'utf8');

function mockRes() { const h = new Map(); return { getHeader: k => h.get(k.toLowerCase()), setHeader: (k, v) => { h.set(k.toLowerCase(), v); return v; }, get: k => h.get(k.toLowerCase()) }; }

test('session cookie is HttpOnly + SameSite=Lax + Secure behind HTTPS, and clears with Max-Age=0', () => {
  const old = process.env.JWT_SECRET; process.env.JWT_SECRET = 'unit-test-secret-not-production';
  try {
    const req = { method: 'POST', headers: { host: 'moj.example', 'x-forwarded-proto': 'https' }, socket: {} };
    const res = mockRes();
    const token = setSessionCookie(req, res, { username: 'u1', role: 'student', displayName: 'U1', tokenVersion: 3 });
    const cookies = res.get('Set-Cookie');
    assert.equal(cookies.length, 2);
    assert.match(cookies[0], new RegExp('^' + SESSION_COOKIE + '='));
    assert.match(cookies[0], /HttpOnly/); assert.match(cookies[0], /SameSite=Lax/); assert.match(cookies[0], /Secure/); assert.match(cookies[0], /Max-Age=604800/);
    assert.match(cookies[1], new RegExp('^' + HINT_COOKIE + '=1')); assert.ok(!/HttpOnly/.test(cookies[1]));
    const res2 = mockRes();
    setSessionCookie({ method: 'POST', headers: { host: 'localhost:3000' }, socket: {} }, res2, { username: 'u1' });
    assert.ok(!/Secure/.test(res2.get('Set-Cookie')[0]), 'plain http localhost must be able to store the cookie');
    const clear = mockRes(); clearSessionCookie(req, clear);
    assert.ok(clear.get('Set-Cookie').every(c => /Max-Age=0/.test(c)));
    const verified = verifyRequestJwt({ method: 'GET', headers: { host: 'moj.example', cookie: SESSION_COOKIE + '=' + token } });
    assert.equal(verified.source, 'cookie'); assert.equal(verified.payload.username, 'u1'); assert.equal(verified.payload.tv, 3);
  } finally { if (old === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = old; }
});

test('cookie auth works with no/invalid bearer, rejects cross-origin mutations, bearer still works for scripts', () => {
  const old = process.env.JWT_SECRET; process.env.JWT_SECRET = 'unit-test-secret-not-production';
  try {
    const req = { method: 'POST', headers: { host: 'moj.example', 'x-forwarded-proto': 'https' }, socket: {} }; const res = mockRes();
    const token = setSessionCookie(req, res, { username: 'u2', role: 'student', tokenVersion: 0 });
    const cookieHeader = SESSION_COOKIE + '=' + token;
    assert.equal(verifyRequestJwt({ method: 'GET', headers: { host: 'moj.example', cookie: cookieHeader, authorization: 'Bearer 1' } }).payload.username, 'u2');
    assert.equal(verifyRequestJwt({ method: 'GET', headers: { host: 'moj.example', cookie: cookieHeader, authorization: 'Bearer null' } }).payload.username, 'u2');
    assert.ok(verifyRequestJwt({ method: 'PUT', headers: { host: 'moj.example', cookie: cookieHeader, origin: 'https://moj.example' } }), 'same-origin mutation allowed');
    assert.equal(verifyRequestJwt({ method: 'PUT', headers: { host: 'moj.example', cookie: cookieHeader, origin: 'https://evil.example' } }), null, 'cross-origin cookie mutation blocked');
    const bearer = verifyRequestJwt({ method: 'POST', headers: { host: 'moj.example', authorization: 'Bearer ' + token, origin: 'https://other.example' } });
    assert.equal(bearer.source, 'bearer'); assert.equal(bearer.payload.username, 'u2');
  } finally { if (old === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = old; }
});

test('preferences whitelist accepts valid UI prefs and rejects unknown/malformed values', () => {
  assert.ok(PREF_KEYS.includes('theme') && PREF_KEYS.includes('pdfRenderScale') && PREF_KEYS.includes('problemFilterTags'));
  const good = validatePrefPatch({ theme: 'scifi', fontSize: '18', compactMode: 'true', pdfRenderScale: '2.4', problemFilterTags: '["Geometry"]', osDetailRules: '{"a":1}' });
  assert.equal(good.ok, true); assert.equal(good.value.theme, 'scifi');
  for (const bad of [{ theme: 'neon' }, { fontSize: '99' }, { pdfRenderScale: '9' }, { compactMode: 'yes' }, { problemFilterTags: '{}' }, { evil: 'x' }, JSON.parse('{\"__proto__\":\"x\"}')]) {
    assert.equal(validatePrefPatch(bad).ok, false, JSON.stringify(bad));
  }
});

test('browser never stores JWT in localStorage after migration; logout clears everything and calls server', () => {
  const auth = read('assets/js/auth.js');
  assert.ok(!auth.includes('setToken(data.token)'), 'login no longer stores returned JWT');
  assert.ok(!auth.includes("localStorage.setItem('auth_token', token)"), 'no raw JWT write into localStorage');
  assert.ok(auth.includes("localStorage.setItem(TOKEN_KEY, SIGNED_IN_MARK)"), 'only non-secret marker is stored');
  const start = auth.indexOf('function logout()'); const end = auth.indexOf('async function apiCall', start); const block = auth.slice(start, end);
  assert.ok(block.includes("fetch('/api/auth?action=logout'"), 'server clears HttpOnly cookie');
  assert.ok(block.includes('localStorage.clear()'), 'logout wipes all localStorage');
  assert.ok(block.includes('sessionStorage.clear()'), 'logout wipes sessionStorage');
  const login = read('api/login.js'); assert.ok(login.includes('setSessionCookie(req, res, user)')); assert.ok(!/res\.status\(200\)\.json\(\{[\s\S]*?\btoken,/.test(login));
  const authApi = read('api/auth.js'); assert.ok(authApi.includes('clearSessionCookie(req, res)')); assert.ok(!authApi.includes('`/?token=${encodeURIComponent(loginToken)}`'), 'OAuth no longer puts JWT in URL');
});

test('preferences client hydrates from server and write-through hook covers every schema key', () => {
  const js = read('assets/js/core/preferences.js');
  const schema = read('lib/preferences-schema.js');
  for (const key of PREF_KEYS) { assert.ok(js.includes("'" + key + "'"), 'client knows ' + key); }
  assert.ok(js.includes("fetch('/api/preferences'")); assert.ok(js.includes("method: 'PUT'")); assert.ok(js.includes('Storage.prototype.setItem'));
  assert.ok(!js.includes("localStorage.getItem('auth_token')") || js.includes('hasSession'), 'prefs never read a JWT value');
  assert.ok(schema.includes('problemFilterTags') && schema.includes('pdfRenderScale'));
  const settings = read('assets/js/pages/settings.js'); assert.ok(settings.includes('await window.MojPrefs.flush()'));
});