import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'assets/js/pk-notify.js'), 'utf8');

function bootNotify({ pathname = '/', enabled, incoming = { id: 'PKBINV1234', from: 'alice', fromDisplay: 'Alice', stake: 10000, createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 600000).toISOString() } }) {
  const storage = new Map([['auth_token', 'token']]);
  if (enabled !== undefined) storage.set('pkInviteEnabled', String(enabled));
  const localStorage = { getItem: k => storage.has(k) ? storage.get(k) : null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k) };
  const appended = [];
  const buttons = new Map();
  function node(tag) { return { tagName: tag, id: '', textContent: '', innerHTML: '', style: {}, parentNode: null, children: [], appendChild(c) { this.children.push(c); c.parentNode = this; } }; }
  const head = node('head'), body = node('body'); body.contains = n => appended.includes(n);
  body.appendChild = n => { appended.push(n); n.parentNode = body; return n; };
  body.removeChild = n => { const i = appended.indexOf(n); if (i >= 0) appended.splice(i, 1); n.parentNode = null; };
  const document = {
    readyState: 'complete', documentElement: { getAttribute: () => null }, head, body,
    createElement: node,
    getElementById(id) { if (!buttons.has(id)) buttons.set(id, node('button')); return buttons.get(id); },
    addEventListener() {}
  };
  const timeouts = [], intervals = [];
  const calls = [];
  const window = { apiCall(url, method) { calls.push({ url, method }); return Promise.resolve({ success: true, incoming }); } };
  const sandbox = { window, document, localStorage, location: { pathname }, setTimeout(fn, ms) { timeouts.push({ fn, ms }); return timeouts.length; }, setInterval(fn, ms) { intervals.push({ fn, ms }); return intervals.length; }, clearTimeout() {}, clearInterval() {}, console, Date, Promise, Number, Math, String };
  vm.runInNewContext(SOURCE, sandbox, { filename: 'pk-notify.js' });
  return { window, localStorage, appended, buttons, timeouts, intervals, calls };
}

test('pk-notify actually runs and renders popup when settings toggle saved true', async () => {
  const env = bootNotify({ enabled: true });
  assert.equal(env.window.__pkNotifyLoaded, true);
  assert.equal(env.timeouts.length, 1);
  assert.equal(env.timeouts[0].ms, 3000);
  env.timeouts[0].fn();
  await new Promise(r => setImmediate(r));
  assert.deepEqual(env.calls.map(c => c.url), ['/api/pk-bet?action=pending']);
  assert.equal(env.intervals.length, 2); // pkNotify tick + local TTL countdown
  assert.equal(env.intervals[0].ms, 20000);
  const overlay = env.appended.find(n => n.id === 'pkNotifyOverlay');
  assert.ok(overlay, 'overlay should be appended to document.body');
  assert.match(overlay.innerHTML, /Alice wants to challenge you/);
  assert.match(overlay.innerHTML, /Stake: <b>10,000<\/b> tokens/);
  assert.match(overlay.innerHTML, /id="pkNotifyAccept"/);
  assert.equal(typeof env.buttons.get('pkNotifyAccept').onclick, 'function');
  assert.equal(typeof env.buttons.get('pkNotifyDecline').onclick, 'function');
  assert.equal(typeof env.buttons.get('pkNotifyClose').onclick, 'function');
});

test('missing pkInviteEnabled uses the same enabled-by-default behaviour as settings', async () => {
  const env = bootNotify({});
  env.timeouts[0].fn();
  await new Promise(r => setImmediate(r));
  assert.equal(env.calls.length, 1);
  assert.ok(env.appended.some(n => n.id === 'pkNotifyOverlay'));
});

test('explicit pkInviteEnabled=false disables requests and popup, and enabling later works without reload', async () => {
  const env = bootNotify({ enabled: false });
  assert.equal(env.timeouts.length, 1); // timer is armed so setting changes are noticed
  env.timeouts[0].fn();
  await new Promise(r => setImmediate(r));
  assert.equal(env.calls.length, 0);
  assert.equal(env.appended.length, 0);
  // settings saves boolean true as the string "true"; next poll tick should now run.
  env.localStorage.setItem('pkInviteEnabled', 'true');
  env.intervals.find(x => x.ms === 20000).fn();
  await new Promise(r => setImmediate(r));
  assert.equal(env.calls.length, 1);
  assert.ok(env.appended.some(n => n.id === 'pkNotifyOverlay'));
});

test('pk pages still skip notification polling', async () => {
  for (const p of ['/pk-bet-room', '/pk-room', '/pk-waiting', '/pk-invite']) {
    const env = bootNotify({ pathname: p, enabled: true });
    env.timeouts[0].fn();
    await new Promise(r => setImmediate(r));
    assert.equal(env.calls.length, 0, p + ' should not poll');
    assert.equal(env.appended.length, 0, p + ' should not render');
  }
});

test('messages bubble links pk-invite through inviteId (created before any room exists)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'messages.html'), 'utf8');
  const start = html.indexOf("} else if (m.kind === 'pk-invite') {");
  const end = html.indexOf("} else if (m.kind === 'pk-accept') {", start);
  assert.ok(start > 0 && end > start, 'pk-invite branch must exist separately from pk-accept');
  const inviteBranch = html.slice(start, end);
  assert.match(inviteBranch, /const inviteId = safeId\(m\.inviteId\)/);
  assert.match(inviteBranch, /href="\/pk-bet-invite\?id=' \+ encodeURIComponent\(inviteId\)/);
  assert.match(inviteBranch, /PK challenge · view invite/);
  const acceptBranch = html.slice(end, html.indexOf('} else {', end));
  assert.match(acceptBranch, /href="\/pk-bet-room\?id=' \+ encodeURIComponent\(room\)/);
  // The invite page exists at both routes and expects ?id=.
  const rewrites = fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8');
  assert.match(rewrites, /"source": "\/pk-bet-invite",\s*"destination": "\/pk-invite\.html"/);
});
