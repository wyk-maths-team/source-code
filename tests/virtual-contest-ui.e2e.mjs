// Browser E2E for Virtual Participation (Playwright chromium) against a real temp Mongo dataset.
//   node --env-file=.env tests/virtual-contest-ui.e2e.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { MongoClient } from 'mongodb';
import bcrypt from 'bcrypt';
import { chromium } from 'playwright';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 3750 + Math.floor(Math.random() * 200);
const BASE = 'http://127.0.0.1:' + PORT;
const R = Math.random().toString(36).slice(2, 7);
const U = { admin: 'zvuadm' + R, a: 'zvua' + R, b: 'zvub' + R };
const P = { pA: 'u' + R + 'a', pB: 'u' + R + 'b', pHist: 'u' + R + 'h', pBad: 'u' + R + 'x' };
const PASS = 'VcUi-' + R + '-Pass!';
const created = { contestIds: [], usernames: Object.values(U), problemIds: Object.values(P) };
if (!process.env.MONGODB_URI) { console.error('MONGODB_URI missing'); process.exit(2); }
const dbName = process.env.MONGODB_DB || 'wyk_math';
const mongo = new MongoClient(process.env.MONGODB_URI, { maxPoolSize: 2, serverSelectionTimeoutMS: 20000 });
await mongo.connect();
const db = mongo.db(dbName);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let server = null, serverLog = [];
let passed = 0;
function ok(name, cond, detail) {
  if (!cond) { console.error('FAIL: ' + name + (detail !== undefined ? ' :: ' + JSON.stringify(detail).slice(0, 500) : '')); throw new Error('assertion failed: ' + name); }
  passed += 1; console.log('PASS ' + name);
}

async function nodeLogin(u) {
  const res = await fetch(BASE + '/api/login', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: u, password: PASS }),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.success) throw new Error('login failed ' + u + ' ' + res.status);
  const cookie = (res.headers.getSetCookie ? res.headers.getSetCookie() : []).map((c) => c.split(';')[0]).join('; ');
  return cookie;
}
async function nodeReq(cookie, method, urlPath, body) {
  await sleep(70);
  const res = await fetch(BASE + urlPath, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

let browser = null;
try {
  const hash = await bcrypt.hash(PASS, 4);
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  await db.collection('users').insertMany([
    { username: U.admin, password: hash, role: 'admin', displayName: 'VU Admin', schoolId: 'wyk', token: { global: 1000, daily: 30000, lastReset: today }, tokenVersion: 0 },
    { username: U.a, password: hash, role: 'student', displayName: 'VU Student A', schoolId: 'wyk', token: { global: 1000, daily: 30000, lastReset: today }, tokenVersion: 0 },
    { username: U.b, password: hash, role: 'student', displayName: 'VU Student B', schoolId: 'wyk', token: { global: 1000, daily: 30000, lastReset: today }, tokenVersion: 0 },
  ]);
  await db.collection('problems').insertMany([
    { id: P.pA, name: 'UI Problem A', statement: '<p>Type $\\frac{1}{2}$ below.</p>', ans: '1/2', exact: '0.5', difficulty: 2, tags: ['vc-ui'], public: true, logic: '', FS: false },
    { id: P.pB, name: 'UI Problem B', statement: '<p>Type $2$ below.</p>', ans: '2', exact: '2', difficulty: 2, tags: ['vc-ui'], public: true, logic: '', FS: false },
    { id: P.pHist, name: 'UI History', statement: '<p>History</p>', ans: '5', exact: '5', difficulty: 1, tags: ['vc-ui'], public: true, logic: '', FS: false },
    { id: P.pBad, name: 'UI Bad Ans', statement: '<p>Bad</p>', ans: 'nope', exact: '42', difficulty: 1, tags: ['vc-ui'], public: true, logic: '', FS: false },
  ]);

  server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], { cwd: ROOT, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stdout.on('data', (d) => serverLog.push(String(d)));
  server.stderr.on('data', (d) => serverLog.push(String(d)));
  {
    const start = Date.now();
    while (Date.now() - start < 30000) {
      try { const r = await fetch(BASE + '/login.html'); if (r.status < 500) break; } catch (e) {}
      await sleep(300);
    }
  }

  const adminCookie = await nodeLogin(U.admin);
  const cr = await nodeReq(adminCookie, 'POST', '/api/virtual-contest-admin?action=create', {
    name: 'VU Main ' + R, duration: 30,
    problems: [{ problemId: P.pA, evalType: 'numeric' }, { problemId: P.pB, evalType: 'numeric' }],
  });
  if (cr.status !== 201) throw new Error('create contest failed ' + JSON.stringify(cr.data));
  const contestId = cr.data.id; created.contestIds.push(contestId);
  await nodeReq(adminCookie, 'POST', '/api/virtual-contest-admin?action=publish', { id: contestId });

  browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const loginResp = await ctx.request.post(BASE + '/api/login', { data: { username: U.a, password: PASS } });
  ok('browser context logged in', loginResp.ok(), loginResp.status());

  const page = await ctx.newPage();
  page.setDefaultTimeout(30000);
  const consoleErrors = [];
  page.on('pageerror', (e) => consoleErrors.push(String(e && e.message)));

  // /vc/:id before start
  await page.goto(BASE + '/vc/' + contestId, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#vcStartBtn');
  ok('VC page renders Start button before start', true);
  const preText = await page.textContent('body');
  ok('VC page prestart does not leak statements', !preText.includes('Type $'));

  // start
  await page.click('#vcStartBtn');
  await page.waitForSelector('.vc-answer');
  ok('starting creates attempt and renders embedded problems + inputs', (await page.locator('.vc-answer').count()) === 2);
  ok('timer is rendered', /\d{2}:\d{2}/.test((await page.textContent('#vcTimer')).trim()), await page.textContent('#vcTimer'));

  // submit pA correct answer → PD shown
  await page.locator('.vc-answer').nth(0).fill('1/2');
  await page.locator('.vc-submit').nth(0).click();
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.vc-subs li .vc-pill')).some((e) => e.textContent.trim() === 'Pending'));
  ok('submission shows Pending (PD) with no feedback', !(await page.textContent('body')).includes('Accepted'));
  ok('answer input cleared after submit', (await page.locator('.vc-answer').nth(0).inputValue()) === '');

  // wrong second submission to pB
  await page.locator('.vc-answer').nth(1).fill('999');
  await page.locator('.vc-submit').nth(1).click();
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.vc-subs li .vc-pill')).filter((e) => e.textContent.trim() === 'Pending').length >= 2);

  // refresh → resumes timer and PD records
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.vc-answer');
  ok('refresh resumes active attempt (no Start button)', (await page.locator('#vcStartBtn').count()) === 0);
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.vc-subs li .vc-pill')).filter((e) => e.textContent.trim() === 'Pending').length >= 2);
  ok('PD submissions restored after refresh', true);
  ok('timer still counts after refresh', /\d{2}:\d{2}/.test((await page.textContent('#vcTimer')).trim()));

  // API lock from within the page
  const lock = await page.evaluate(async () => {
    const r = await fetch('/api/users?action=leaderboard');
    let b = null; try { b = await r.json(); } catch (e) {}
    return { status: r.status, code: b && b.code };
  });
  ok('API lock enforced from browser session', lock.status === 403 && lock.code === 'VIRTUAL_LOCKED', lock);

  // page redirects
  await page.goto(BASE + '/problems', { waitUntil: 'domcontentloaded' });
  await page.waitForURL(new RegExp('/vc/' + contestId + '$'));
  ok('/problems list redirects to current VC', true);

  await page.goto(BASE + '/submissions', { waitUntil: 'domcontentloaded' });
  await page.waitForURL(new RegExp('/vc/' + contestId + '$'));
  ok('/submissions list redirects to current VC', true);

  await page.goto(BASE + '/problems/' + P.pHist, { waitUntil: 'domcontentloaded' });
  await page.waitForURL(new RegExp('/vc/' + contestId + '$'));
  ok('non-snapshot problem page redirects to current VC', true);

  await page.goto(BASE + '/vc/' + contestId, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#vcFinishBtn');
  await page.goto(BASE + '/problems/' + P.pA, { waitUntil: 'domcontentloaded' });
  await sleep(1500);
  ok('snapshot problem page is allowed while active', new URL(page.url()).pathname === '/problems/' + P.pA, page.url());
  const hiddenWorkbench = await page.evaluate(() => {
    const el = document.getElementById('answerWorkbench');
    return el ? getComputedStyle(el).display : null;
  });
  ok('submit/solution entries hidden on snapshot problem page while active', hiddenWorkbench === null || hiddenWorkbench === 'none', hiddenWorkbench);

  // home page: banner + empty history
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#virtualLockBanner', { timeout: 25000 });
  const bannerHref = await page.getAttribute('#virtualLockBanner a', 'href');
  ok('home shows Resume banner pointing at current VC', bannerHref === '/vc/' + contestId, bannerHref);
  await sleep(1200);
  const statSolved = (await page.textContent('#statSolved').catch(() => '')).trim();
  const statTotal = (await page.textContent('#statTotal').catch(() => '')).trim();
  ok('home progress widget is emptied while active', statSolved === '0' && statTotal === '0', { statSolved, statTotal });

  // other virtual contest id redirects to current
  await page.goto(BASE + '/vc/' + (contestId + 99999), { waitUntil: 'domcontentloaded' });
  await page.waitForURL(new RegExp('/vc/' + contestId + '$'));
  ok('other /vc/:id redirects to current VC', true);

  // finish
  await page.goto(BASE + '/vc/' + contestId, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#vcFinishBtn');
  page.once('dialog', (d) => d.accept());
  await page.click('#vcFinishBtn');
  await page.waitForSelector('#vcStartBtn');
  await page.waitForFunction(() => document.body.textContent.includes('Your latest result'));
  const afterText = await page.textContent('body');
  ok('result card shows certified score 100 (last submission rules)', afterText.includes('Score 100'), afterText.slice(0, 300));
  ok('leaderboard shows the attempt', afterText.includes(U.a));
  ok('result shows real submission status after finish', afterText.includes('Accepted') || afterText.includes('Wrong Answer'));
  ok('start again button reappears after finish', (await page.locator('#vcStartBtn').count()) === 1);

  // lock lifted
  await page.goto(BASE + '/problems', { waitUntil: 'domcontentloaded' });
  await sleep(1200);
  ok('lock lifted after finish (/problems stays)', new URL(page.url()).pathname === '/problems', page.url());
  ok('no uncaught page errors during student flow', consoleErrors.length === 0, consoleErrors);

  // ── admin UI ──
  const actx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await actx.request.post(BASE + '/api/login', { data: { username: U.admin, password: PASS } });
  const ap = await actx.newPage();
  ap.setDefaultTimeout(30000);
  await ap.goto(BASE + '/admin/virtual-contests', { waitUntil: 'domcontentloaded' });
  await ap.waitForSelector('#vcwNew');
  await ap.click('#vcwNew');
  await ap.waitForSelector('#vcwName');
  const uiName = 'UI VC ' + R;
  await ap.fill('#vcwName', uiName);
  await ap.fill('#vcwDuration', '15');
  await ap.fill('#vcwSearch', P.pA);
  await ap.click('#vcwSearchBtn');
  await ap.waitForSelector('#vcwSearchResults button[data-add]');
  await ap.locator('#vcwSearchResults button[data-add]').first().click();
  await ap.waitForFunction((pid) => document.getElementById('vcwSelected').textContent.includes(pid), P.pA);
  await ap.click('#vcwValidate');
  await ap.waitForFunction(() => document.getElementById('vcwValidation').textContent.includes('ALL OK'));
  ok('admin Validate Answers shows ALL OK for numeric ans', true);
  await ap.click('#vcwSave');
  await ap.waitForFunction(() => document.getElementById('vcwMsg').textContent.includes('Saved virtual contest'));
  ok('admin UI creates a virtual contest', true);

  // invalid ans validation in UI
  await ap.fill('#vcwSearch', P.pBad);
  await ap.click('#vcwSearchBtn');
  await ap.waitForSelector('#vcwSearchResults button[data-add]');
  await ap.locator('#vcwSearchResults button[data-add]').first().click();
  await ap.click('#vcwValidate');
  await ap.waitForFunction(() => document.getElementById('vcwValidation').textContent.includes('FAILED'));
  const valText = await ap.textContent('#vcwValidation');
  ok('admin Validate Answers flags non-numeric ans (not exact)', valText.includes('FAILED') && /ans field/i.test(valText), valText.slice(0, 400));

  console.log('\nALL ' + passed + ' UI E2E CHECKS PASSED');
} catch (err) {
  console.error('\nUI E2E FAILED:', err && err.stack || err);
  console.error('server log tail:\n' + serverLog.join('').slice(-2000));
  process.exitCode = 1;
} finally {
  try { if (browser) await browser.close(); } catch (e) {}
  try {
    if (server) {
      server.kill('SIGTERM');
      await new Promise((resolve) => { const t = setTimeout(resolve, 3000); server.once('exit', () => { clearTimeout(t); resolve(); }); });
    }
  } catch (e) {}
  try {
    const uiContests = await db.collection('virtual_contests').find({ name: 'UI VC ' + R }).toArray();
    for (const c of uiContests) created.contestIds.push(c.id);
    await db.collection('submissions').deleteMany({ $or: [{ username: { $in: created.usernames } }, { virtualContestId: { $in: created.contestIds } }] });
    await db.collection('virtual_attempts').deleteMany({ $or: [{ username: { $in: created.usernames } }, { contestId: { $in: created.contestIds } }] });
    await db.collection('virtual_contests').deleteMany({ id: { $in: created.contestIds } });
    await db.collection('problems').deleteMany({ id: { $in: created.problemIds } });
    await db.collection('users').deleteMany({ username: { $in: created.usernames } });
    await db.collection('userstats').deleteMany({ username: { $in: created.usernames } });
    await db.collection('userdata').deleteMany({ username: { $in: created.usernames } });
    await db.collection('contest_results').deleteMany({ username: { $in: created.usernames } });
    console.log('cleanup done');
  } catch (e) { console.error('CLEANUP FAILED:', e && e.message); process.exitCode = 1; }
  await mongo.close().catch(() => {});
}
