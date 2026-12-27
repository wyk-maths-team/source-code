// API E2E for Virtual Participation. Runs against a real (temporary) Mongo dataset + local dev server.
//   node --env-file=.env tests/virtual-contest-api.e2e.mjs
// Creates temp users/problems/contests, asserts the full flow, and cleans everything up in finally.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { MongoClient } from 'mongodb';
import bcrypt from 'bcrypt';
import { STATS_VERSION } from '../lib/achievements.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const PORT = 3350 + Math.floor(Math.random() * 400);
const BASE = 'http://127.0.0.1:' + PORT;
const R = Math.random().toString(36).slice(2, 7);
const U = { admin: 'zvcadm' + R, a: 'zvca' + R, b: 'zvcb' + R };
const P = { pA: 'z' + R + 'a', pB: 'z' + R + 'b', pC: 'z' + R + 'c', pHist: 'z' + R + 'h', pBadAns: 'z' + R + 'x', pImg: 'z' + R + 'i' };
const PASS = 'VcTest-' + R + '-Pass!';
const created = { contestIds: [], attemptIds: [], usernames: Object.values(U), problemIds: Object.values(P) };

if (!process.env.MONGODB_URI) { console.error('MONGODB_URI missing (.env)'); process.exit(2); }
const dbName = process.env.MONGODB_DB || 'wyk_math';
const mongo = new MongoClient(process.env.MONGODB_URI, { maxPoolSize: 2, serverSelectionTimeoutMS: 20000 });
await mongo.connect();
const db = mongo.db(dbName);

let server = null;
const serverLog = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
function ok(name, cond, detail) {
  if (!cond) { console.error('FAIL: ' + name + (detail !== undefined ? ' :: ' + JSON.stringify(detail).slice(0, 600) : '')); throw new Error('assertion failed: ' + name); }
  passed += 1;
  console.log('PASS ' + name);
}

function cookieHeader(setCookies) {
  return (setCookies || []).map((c) => c.split(';')[0]).join('; ');
}

function makeClient() {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async req(method, urlPath, body) {
      for (let attempt = 0; attempt < 3; attempt++) {
        await sleep(70); // stay under the 30 req/s IP rate limit
        const res = await fetch(BASE + urlPath, {
          method,
          headers: {
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            ...(cookie ? { Cookie: cookie } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        const text = await res.text();
        let data = null;
        try { data = JSON.parse(text); } catch (e) {}
        const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
        if (sc.length) {
          const map = new Map();
          for (const c of [cookie, ...sc].filter(Boolean)) {
            const pair = c.split(';')[0];
            const i = pair.indexOf('=');
            map.set(pair.slice(0, i), pair.slice(i + 1));
          }
          cookie = [...map.entries()].map(([k, v]) => k + '=' + v).join('; ');
        }
        if (res.status === 429 && attempt < 2) {
          // back off and retry once/twice on IP rate limit (do not count as assertion failure)
          await sleep((Number(data && data.retryAfter) || 1) * 1000 + 150);
          continue;
        }
        return { status: res.status, data, text, res };
      }
      throw new Error('rate limited too many times: ' + method + ' ' + urlPath);
    },
    async login(username) {
      const r = await this.req('POST', '/api/login', { username, password: PASS });
      if (!r.data || !r.data.success) throw new Error('login failed for ' + username + ': ' + r.status + ' ' + r.text.slice(0, 200));
      return r;
    },
  };
}

const admin = makeClient();
const stuA = makeClient();
const stuB = makeClient();

async function waitServer() {
  const start = Date.now();
  while (Date.now() - start < 30000) {
    try {
      const r = await fetch(BASE + '/login.html');
      if (r.status < 500) return;
    } catch (e) {}
    await sleep(300);
  }
  throw new Error('dev server did not start. log: ' + serverLog.join('').slice(-1000));
}

function rewardFor(difficulty) {
  const d = Number(difficulty) || 1;
  const dec = d < 4 ? 0.8 + d / 20 : 1 + d / 10 - 0.4;
  return Math.floor(500 + 500 * Math.pow(d, 2.5) * dec);
}

let A_ATTEMPT1 = null; // attemptId
let A_STARTED1 = null;
let B_ATTEMPT1 = null;

try {
  // ── setup data ──
  const hash = await bcrypt.hash(PASS, 4);
  const today = new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  const users = [
    { username: U.admin, password: hash, role: 'admin', displayName: 'VC Admin', schoolId: 'wyk' },
    { username: U.a, password: hash, role: 'student', displayName: 'VC Student A', schoolId: 'wyk' },
    { username: U.b, password: hash, role: 'student', displayName: 'VC Student B', schoolId: 'wyk' },
  ].map((u) => ({ ...u, token: { global: 1000, daily: 30000, lastReset: today }, createdAt: new Date(), tokenVersion: 0 }));
  await db.collection('users').insertMany(users);
  await db.collection('userstats').insertOne({ username: U.a, statsVersion: STATS_VERSION, states: { [P.pHist]: 'passed' } });

  const now = new Date();
  const problems = [
    { id: P.pA, name: 'VC add A', statement: '<p>Compute the value of $\\frac{1}{2}$.</p>', ans: '1/2', exact: '0.5', difficulty: 2, tags: ['vc-test'], public: true, logic: '', FS: false },
    { id: P.pB, name: 'VC add B', statement: '<p>Compute $1+1$.</p>', ans: '2', exact: '2', difficulty: 3, tags: ['vc-test'], public: true, logic: '', FS: false },
    { id: P.pC, name: 'VC add C', statement: '<p>Compute $\\sqrt{9}$.</p>', ans: '3', exact: '3', difficulty: 1, tags: ['vc-test'], public: true, logic: '', FS: false },
    { id: P.pHist, name: 'VC history', statement: '<p>History problem $5$.</p>', ans: '5', exact: '5', difficulty: 1, tags: ['vc-test'], public: true, logic: '', FS: false },
    { id: P.pBadAns, name: 'VC bad ans', statement: '<p>Broken answer key</p>', ans: 'forty-two', exact: '42', difficulty: 1, tags: ['vc-test'], public: true, logic: '', FS: false },
    { id: P.pImg, name: 'VC image', statement: '<p>Photo problem</p>', ans: '6', exact: '6', difficulty: 1, tags: ['vc-test'], public: true, logic: '', FS: false },
  ];
  await db.collection('problems').insertMany(problems);
  // Historical AC submission for A (must NOT be visible while locked)
  const histSubid = 'hist' + R;
  await db.collection('submissions').insertOne({
    username: U.a, problemId: P.pHist, type: 'text', timestamp: new Date(now.getTime() - 86400_000),
    subid: histSubid, answer: '5', courseId: undefined, status: 'AC', schoolId: 'wyk',
  });

  server = spawn(process.execPath, ['tools/serve.mjs', String(PORT)], {
    cwd: ROOT, env: { ...process.env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => serverLog.push(String(d)));
  server.stderr.on('data', (d) => serverLog.push(String(d)));
  await waitServer();

  await admin.login(U.admin);
  await stuA.login(U.a);
  await stuB.login(U.b);

  // ── 1. validation (ans, not exact; no image_model) ──
  {
    const r = await admin.req('POST', '/api/virtual-contest-admin?action=validate', {
      problems: [
        { problemId: P.pA, evalType: 'numeric' },
        { problemId: P.pBadAns, evalType: 'numeric' },
        { problemId: P.pImg, evalType: 'image_model' },
      ],
    });
    ok('validate endpoint returns details', r.status === 200 && r.data.success === true && Array.isArray(r.data.result.results), r.data);
    const byId = Object.fromEntries(r.data.result.results.map((x) => [x.problemId, x]));
    ok('validate accepts numeric ans (1/2)', byId[P.pA].ok === true && byId[P.pA].ansNumeric === true);
    ok('validate rejects non-numeric ans even when exact is numeric', byId[P.pBadAns].ok === false && byId[P.pBadAns].ansNumeric === false && /ans/i.test(byId[P.pBadAns].reason));
    ok('validate rejects evalType image_model', byId[P.pImg].ok === false && /evalType/i.test(byId[P.pImg].reason));
    ok('validate overall ok=false', r.data.ok === false);

    const bad = await admin.req('POST', '/api/virtual-contest-admin?action=create', {
      name: 'Bad ans contest', duration: 30, problems: [{ problemId: P.pBadAns, evalType: 'numeric' }],
    });
    ok('create rejects invalid ans', bad.status === 400 && bad.data.code === 'INVALID_VIRTUAL_CONTEST', bad.data);
    const badType = await admin.req('POST', '/api/virtual-contest-admin?action=create', {
      name: 'Bad type contest', duration: 30, problems: [{ problemId: P.pImg, evalType: 'image_model' }],
    });
    ok('create rejects image_model', badType.status === 400 && badType.data.code === 'INVALID_VIRTUAL_CONTEST');
    const badDur = await admin.req('POST', '/api/virtual-contest-admin?action=create', {
      name: 'Bad duration', duration: 0, problems: [{ problemId: P.pA, evalType: 'numeric' }],
    });
    ok('create rejects non-positive duration', badDur.status === 400);
    const badDur2 = await admin.req('POST', '/api/virtual-contest-admin?action=create', {
      name: 'Bad duration 2', duration: 'abc', problems: [{ problemId: P.pA, evalType: 'numeric' }],
    });
    ok('create rejects non-finite duration', badDur2.status === 400);
  }

  // ── 2. create contests ──
  let contest1, contest2, contest3;
  {
    let r = await admin.req('POST', '/api/virtual-contest-admin?action=create', {
      name: 'VC E2E Main ' + R, description: 'Main test contest',
      duration: 30, problems: [{ problemId: P.pA, evalType: 'numeric' }, { problemId: P.pB, evalType: 'numeric' }, { problemId: P.pC, evalType: 'numeric' }],
    });
    ok('admin creates contest1', r.status === 201 && r.data.success && Number.isFinite(r.data.id), r.data);
    contest1 = r.data.id; created.contestIds.push(contest1);
    r = await admin.req('POST', '/api/virtual-contest-admin?action=create', {
      name: 'VC E2E Second ' + R, duration: 30, problems: [{ problemId: P.pA, evalType: 'numeric' }],
    });
    ok('admin creates contest2', r.status === 201);
    contest2 = r.data.id; created.contestIds.push(contest2);
    r = await admin.req('POST', '/api/virtual-contest-admin?action=create', {
      name: 'VC E2E Timeout ' + R, duration: 0.02, problems: [{ problemId: P.pA, evalType: 'numeric' }],
    });
    ok('admin creates short timeout contest', r.status === 201);
    contest3 = r.data.id; created.contestIds.push(contest3);

    for (const id of [contest1, contest2, contest3]) {
      const p = await admin.req('POST', '/api/virtual-contest-admin?action=publish', { id });
      ok('publish contest ' + id, p.status === 200 && p.data.published === true, p.data);
    }
    const list = await stuA.req('GET', '/api/virtual-contest?action=list');
    ok('student list shows published contests', list.data.success && list.data.contests.some((c) => c.id === contest1));
    const page = await stuA.req('GET', '/api/virtual-contest?action=page&contestId=' + contest1);
    ok('page before start has no statement leak', page.data.success && page.data.attempt === null && page.data.contest.problems.every((p) => p.statement === ''));
  }

  // ── 3. start / one-active / snapshot ──
  {
    const r = await stuA.req('POST', '/api/virtual-contest?action=start', { contestId: contest1 });
    ok('student A starts contest1', r.status === 200 && r.data.success && r.data.attempt && r.data.attempt.status === 'active', r.data);
    A_ATTEMPT1 = r.data.attempt.attemptId; A_STARTED1 = r.data.attempt.startedAt; created.attemptIds.push(A_ATTEMPT1);
    ok('attempt has full problems with statements', r.data.attempt.problems.length === 3 && r.data.attempt.problems[0].statement.includes('frac'));
    ok('attempt response has no answers', !JSON.stringify(r.data).includes('"ans"') && !JSON.stringify(r.data).includes('exact'));

    const again = await stuA.req('POST', '/api/virtual-contest?action=start', { contestId: contest1 });
    ok('repeat start returns same active attempt (resumed)', again.status === 200 && again.data.resumed === true && again.data.attempt.attemptId === A_ATTEMPT1);
    const count = await db.collection('virtual_attempts').countDocuments({ username: U.a, status: 'active' });
    ok('repeat start did not create a second attempt', count === 1);

    const other = await stuA.req('POST', '/api/virtual-contest?action=start', { contestId: contest2 });
    ok('start another contest while active is blocked 409', other.status === 409 && other.data.code === 'ACTIVE_ATTEMPT' && other.data.activeContestId === contest1, other.data);

    const rb = await stuB.req('POST', '/api/virtual-contest?action=start', { contestId: contest1 });
    ok('student B has an independent attempt', rb.status === 200 && rb.data.attempt.attemptId !== A_ATTEMPT1);
    B_ATTEMPT1 = rb.data.attempt.attemptId; created.attemptIds.push(B_ATTEMPT1);

    // admin edits contest while A active: snapshot must not change
    const upd = await admin.req('POST', '/api/virtual-contest-admin?action=update', {
      id: contest1, name: 'VC E2E Main EDITED ' + R, duration: 999,
      problems: [{ problemId: P.pA, evalType: 'numeric' }],
    });
    ok('admin edits contest1 after attempts started', upd.status === 200 && upd.data.success, upd.data);
    const pg = await stuA.req('GET', '/api/virtual-contest?action=page&contestId=' + contest1);
    ok('active attempt keeps frozen snapshot name/duration/problems',
      pg.data.contest.name.startsWith('VC E2E Main EDITED') && pg.data.attempt.contest.name.startsWith('VC E2E Main ') && !pg.data.attempt.contest.name.includes('EDITED') &&
      pg.data.attempt.contest.duration === 30 && pg.data.attempt.problems.length === 3, pg.data.attempt && pg.data.attempt.contest);
  }

  // ── 4. submissions PD + idempotency ──
  let subsA = {};
  {
    const post = (body) => stuA.req('POST', '/api/virtual-contest?action=submit', body);
    const base = { attemptId: A_ATTEMPT1 };
    let r = await post({ ...base, problemId: P.pA, answer: '0', clientKey: 'k1' });
    ok('submit returns PD only (no score/correct/comment)', r.status === 200 && r.data.status === 'PD' && r.data.pending === true && !('score' in r.data) && !('correct' in r.data) && !('comment' in r.data), r.data);
    subsA.pA_wrong1 = r.data.subid;
    const dup = await post({ ...base, problemId: P.pA, answer: '0', clientKey: 'k1' });
    ok('same clientKey returns same subid (idempotent)', dup.status === 200 && dup.data.subid === r.data.subid && dup.data.deduplicated === true, dup.data);
    const cnt1 = await db.collection('submissions').countDocuments({ virtualAttemptId: A_ATTEMPT1, virtualSubmissionKey: 'k1' });
    ok('duplicate clientKey stored once', cnt1 === 1);

    r = await post({ ...base, problemId: P.pA, answer: '1/2', clientKey: 'k2' }); subsA.pA_ac = r.data.subid; ok('submit pA correct stays PD', r.data.status === 'PD');
    r = await post({ ...base, problemId: P.pA, answer: '0', clientKey: 'k3' }); subsA.pA_lastwrong = r.data.subid; ok('submit pA last wrong stays PD', r.data.status === 'PD');
    r = await post({ ...base, problemId: P.pB, answer: '1', clientKey: 'k4' }); subsA.pB_wrong = r.data.subid; ok('submit pB wrong stays PD', r.data.status === 'PD');
    r = await post({ ...base, problemId: P.pB, answer: '2', clientKey: 'k5' }); subsA.pB_ac = r.data.subid; ok('submit pB correct stays PD', r.data.status === 'PD');
    r = await post({ ...base, problemId: P.pC, answer: 'not-a-number', clientKey: 'k6' }); subsA.pC_se = r.data.subid; ok('submit pC garbage stays PD', r.data.status === 'PD');

    const dbSubs = await db.collection('submissions').find({ virtualAttemptId: A_ATTEMPT1 }).toArray();
    ok('all 6 submissions are stored as PD', dbSubs.length === 6 && dbSubs.every((s) => s.status === 'PD' && s.virtual === true && s.virtualContestId === contest1));
    ok('virtual submissions do not carry official contestId', dbSubs.every((s) => s.contestId === undefined));

    const att = await stuA.req('GET', '/api/virtual-contest?action=attempt&attemptId=' + A_ATTEMPT1);
    ok('active attempt detail only exposes PD', att.status === 200 && att.data.submissions.length === 6 && att.data.submissions.every((s) => s.status === 'PD'));

    const stats = await db.collection('userstats').findOne({ username: U.a });
    ok('active PD submissions did not touch userstats', !stats.states[P.pA] && !stats.states[P.pB]);
    const usr = await db.collection('users').findOne({ username: U.a });
    ok('active PD submissions did not grant tokens', usr.token.global === 1000);
    const wrongProblem = await post({ ...base, problemId: P.pHist, answer: '5' });
    ok('submission to a problem outside snapshot rejected', wrongProblem.status === 400, wrongProblem.data);
  }

  // ── 5. access lock while active ──
  {
    const locked = async (name, r) => ok(name, r.status === 403 && r.data && r.data.code === 'VIRTUAL_LOCKED', { status: r.status, data: r.data });
    await locked('normal POST /api/submit is locked', await stuA.req('POST', '/api/submit', { problemId: P.pHist, answer: '5' }));
    await locked('normal batch submit is locked', await stuA.req('POST', '/api/submit?action=batch', { paperId: P.pA, answers: { [P.pA]: '1/2' } }));
    await locked('problem page outside snapshot is locked', await stuA.req('GET', '/api/problem?action=page&id=' + P.pHist));
    await locked('problem discussions are locked', await stuA.req('GET', '/api/problem?action=discussions&id=' + P.pA));
    await locked('problem similar is locked', await stuA.req('GET', '/api/problem?action=similar&id=' + P.pA));
    await locked('solution API is locked', await stuA.req('GET', '/api/solution?problemId=' + P.pA));
    await locked('hint API is locked', await stuA.req('GET', '/api/hint?problemId=' + P.pA));
    await locked('tutor API is locked', await stuA.req('GET', '/api/tutor?problemId=' + P.pA));
    await locked('steps-grade API is locked', await stuA.req('GET', '/api/steps-grade?problemId=' + P.pA));
    await locked('image-grade API is locked', await stuA.req('GET', '/api/image-grade?problemId=' + P.pA));
    await locked('global leaderboard is locked', await stuA.req('GET', '/api/users?action=leaderboard'));
    await locked('official contests API is locked', await stuA.req('GET', '/api/contests?action=list'));
    await locked('search API is locked', await stuA.req('GET', '/api/search?q=integral'));
    await locked('skills API is locked', await stuA.req('GET', '/api/skills'));
    await locked('token hub API is locked', await stuA.req('GET', '/api/token-hub?action=status'));
    await locked('other user profile is locked', await stuA.req('GET', '/api/users?action=profile&username=' + U.b));
    await locked('history submission detail is locked', await stuA.req('GET', '/api/submissions?action=detail&subid=' + histSubid));
    await locked('homework API is locked', await stuA.req('GET', '/api/homework'));

    const pp = await stuA.req('GET', '/api/problem?action=page&id=' + P.pA);
    ok('snapshot problem page allowed, state neutral', pp.status === 200 && pp.data.state === 'not_started' && pp.data.favorited === false && pp.data.problem && !('ans' in pp.data.problem) && !('hints' in pp.data.problem), pp.status);
    const self = await stuA.req('GET', '/api/users?action=profile&username=' + U.a);
    ok('own profile is blank while active', self.status === 200 && self.data.totalPassed === 0 && Array.isArray(self.data.attempted) && self.data.attempted.length === 0, self.data);
    const st = await stuA.req('GET', '/api/stats?action=recent-ac');
    ok('home recent AC is empty while active', st.status === 200 && Array.isArray(st.data.items) && st.data.items.length === 0, st.data);
    const subList = await stuA.req('GET', '/api/submissions');
    ok('submission list is forced to current attempt PD only', subList.status === 200 && subList.data.submissions.length === 6 && subList.data.submissions.every((s) => s.virtualAttemptId === undefined && s.status === 'PD'), { count: subList.data.submissions && subList.data.submissions.length });
    ok('submission list excludes historical AC subid', !(subList.data.submissions || []).some((s) => s.subid === histSubid));
    const tok = await stuA.req('GET', '/api/token');
    ok('token balance API allowed', tok.status === 200 && tok.data.success);
    const pre = await stuA.req('GET', '/api/users?action=preload');
    ok('preload returns empty states/favorites', pre.status === 200 && JSON.stringify(pre.data.states) === '{}' && Array.isArray(pre.data.favorites) && pre.data.favorites.length === 0);
    const lb = await stuA.req('GET', '/api/virtual-contest?action=leaderboard&contestId=' + contest1);
    ok('virtual leaderboard allowed while active', lb.status === 200 && lb.data.success);
    const stat = await stuA.req('GET', '/api/virtual-contest?action=status');
    ok('status API reports active + snapshot pids + subids', stat.status === 200 && stat.data.active && stat.data.active.attemptId === A_ATTEMPT1 && stat.data.active.snapshotProblemIds.length === 3 && stat.data.active.subids.length === 6);
  }

  // ── 6. finish A: real verdicts, last-submission certification, rewards ──
  {
    const f = await stuA.req('POST', '/api/virtual-contest?action=finish', { attemptId: A_ATTEMPT1 });
    ok('finish returns 200 finished', f.status === 200 && f.data.success && f.data.attempt.status === 'finished' && f.data.attempt.endReason === 'student', f.data);
    const at = f.data.attempt;
    ok('score = 100 (only pB last AC)', at.score === 100 && at.solvedCount === 1, at.score);
    const cert = Object.fromEntries(at.certified.map((c) => [c.problemId, c]));
    ok('pA earlier AC then last WA -> certified 0/WA', cert[P.pA].score === 0 && cert[P.pA].status === 'WA' && cert[P.pA].subid === subsA.pA_lastwrong, cert[P.pA]);
    ok('pB earlier WA then last AC -> certified 100/AC', cert[P.pB].score === 100 && cert[P.pB].status === 'AC' && cert[P.pB].subid === subsA.pB_ac, cert[P.pB]);
    ok('pC garbage -> SE, certified 0', cert[P.pC].score === 0 && cert[P.pC].status === 'SE', cert[P.pC]);
    ok('penalty counts only the certified AC problem', at.penaltyMs === cert[P.pB].elapsedMs && at.penaltyMs >= 0, { penaltyMs: at.penaltyMs, elapsed: cert[P.pB].elapsedMs });

    const bySub = Object.fromEntries(f.data.submissions.map((s) => [s.subid, s]));
    ok('all submissions got real verdicts', f.data.submissions.length === 6 && f.data.submissions.every((s) => s.status !== 'PD'), f.data.submissions.map((s) => s.status));
    ok('earlier AC is still AC in submission history', bySub[subsA.pA_ac].status === 'AC');
    ok('pA last submission is WA', bySub[subsA.pA_lastwrong].status === 'WA');
    ok('pB submissions WA then AC', bySub[subsA.pB_wrong].status === 'WA' && bySub[subsA.pB_ac].status === 'AC');
    ok('pC submission is SE', bySub[subsA.pC_se].status === 'SE');

    const dbSubs = await db.collection('submissions').find({ virtualAttemptId: A_ATTEMPT1 }).toArray();
    ok('DB submissions updated to real statuses + judged marker', dbSubs.every((s) => s.status !== 'PD' && s.virtualJudgedAt) && dbSubs.every((s) => s.virtualGlobalApplied === true));
    ok('non-SE submissions ran post-submit hooks once', dbSubs.filter((s) => s.status !== 'SE').every((s) => s.virtualPostSubmitApplied === true) && dbSubs.filter((s) => s.status === 'SE').every((s) => s.virtualPostSubmitApplied === undefined));

    const stats = await db.collection('userstats').findOne({ username: U.a });
    ok('global userstats: pA passed by earlier AC, pB passed, pC not passed', stats.states[P.pA] === 'passed' && stats.states[P.pB] === 'passed' && stats.states[P.pC] !== 'passed', stats.states);
    const usr = await db.collection('users').findOne({ username: U.a });
    const expected = rewardFor(2) + rewardFor(3);
    ok('first AC rewards granted once each (earlier AC on pA counts; last WA does not undo)', usr.token.global >= 1000 + expected && usr.token.global < 1000 + expected + 1000000, { global: usr.token.global, expected });

    // idempotency
    const tokenBefore = usr.token.global;
    const finishAgain = await stuA.req('POST', '/api/virtual-contest?action=finish', { attemptId: A_ATTEMPT1 });
    ok('repeat finish is idempotent', finishAgain.status === 200 && finishAgain.data.already === true && finishAgain.data.attempt.score === 100 && finishAgain.data.attempt.penaltyMs === at.penaltyMs, finishAgain.data && finishAgain.data.attempt);
    const usr2 = await db.collection('users').findOne({ username: U.a });
    ok('repeat finish grants no extra tokens', usr2.token.global === tokenBefore);
    const cnt = await db.collection('submissions').countDocuments({ virtualAttemptId: A_ATTEMPT1 });
    ok('repeat finish does not add submissions', cnt === 6);

    // lock lifted
    const after = await stuA.req('GET', '/api/problem?action=page&id=' + P.pHist);
    ok('lock lifted after finish (history problem accessible)', after.status === 200 && after.data.success, after.status);
    const prof = await stuA.req('GET', '/api/users?action=profile&username=' + U.a);
    ok('profile shows history again after finish', prof.status === 200 && prof.data.totalPassed >= 2, prof.data.totalPassed);
  }

  // ── 7. empty attempt + leaderboard + multiple attempts + personal best ──
  {
    const fb = await stuB.req('POST', '/api/virtual-contest?action=finish', { attemptId: B_ATTEMPT1 });
    ok('B finishes empty attempt', fb.status === 200 && fb.data.attempt.status === 'finished' && fb.data.attempt.score === 0 && fb.data.attempt.penaltyMs === 0 && fb.data.attempt.certified.every((c) => c.status === null && c.score === 0), fb.data.attempt);

    const s2 = await stuA.req('POST', '/api/virtual-contest?action=start', { contestId: contest1 });
    ok('A can start again after finish (unlimited attempts)', s2.status === 200 && s2.data.attempt.attemptId !== A_ATTEMPT1);
    const A2 = s2.data.attempt.attemptId; created.attemptIds.push(A2);
    const f2 = await stuA.req('POST', '/api/virtual-contest?action=finish', { attemptId: A2 });
    ok('A second (empty) attempt is kept', f2.status === 200 && f2.data.attempt.score === 0);

    const lbB = await stuB.req('GET', '/api/virtual-contest?action=leaderboard&contestId=' + contest1);
    ok('leaderboard has all attempts incl. empty', lbB.status === 200 && lbB.data.finalized.length >= 3, lbB.data && lbB.data.finalized && lbB.data.finalized.length);
    const rows = lbB.data.finalized;
    ok('leaderboard sorted score desc then penalty', rows[0].username === U.a && rows[0].score === 100 && rows[0].penaltyMs >= 0, rows.map((r) => [r.username, r.score, r.penaltyMs]));
    ok('leaderboard retains multiple attempts of the same user', rows.filter((r) => r.username === U.a).length === 2);
    ok('empty attempt B is on the board with 0/0', rows.some((r) => r.username === U.b && r.score === 0 && r.penaltyMs === 0));
    ok('B personal best is its own attempt', lbB.data.personalBestAttemptId === B_ATTEMPT1);
    const lbA = await stuA.req('GET', '/api/virtual-contest?action=leaderboard&contestId=' + contest1);
    const pbA = lbA.data.finalized.find((r) => r.attemptId === lbA.data.personalBestAttemptId);
    ok('A personal best is the 100-score attempt', lbA.data.personalBestAttemptId === A_ATTEMPT1 && pbA && pbA.isPersonalBest === true);
    ok('only PB row has isPersonalBest', lbA.data.finalized.filter((r) => r.isPersonalBest).length === 1);

    // active rows visible as pending, no score leak
    const s3 = await stuA.req('POST', '/api/virtual-contest?action=start', { contestId: contest1 });
    const A3 = s3.data.attempt.attemptId; created.attemptIds.push(A3);
    const lb = await stuB.req('GET', '/api/virtual-contest?action=leaderboard&contestId=' + contest1);
    const pending = lb.data.inProgress.find((r) => r.attemptId === A3);
    ok('in-progress attempt visible as pending without score', !!pending && pending.pending === true && pending.score === null && pending.penaltyMs === null, pending);
    ok('pending rows are not mixed into finalized ranking', !lb.data.finalized.some((r) => r.attemptId === A3));
    await stuA.req('POST', '/api/virtual-contest?action=finish', { attemptId: A3 });
  }

  // ── 8. timeout lazy finalize + late submit rejected ──
  {
    const start = await stuB.req('POST', '/api/virtual-contest?action=start', { contestId: contest3 });
    ok('B starts short contest', start.status === 200);
    const T = start.data.attempt.attemptId; created.attemptIds.push(T);
    const deadline = new Date(start.data.attempt.deadlineAt).getTime();
    await sleep(Math.max(0, deadline - Date.now()) + 2600);
    const late = await stuB.req('POST', '/api/virtual-contest?action=submit', { attemptId: T, problemId: P.pA, answer: '1/2', clientKey: 'late' });
    ok('submit after deadline+grace is rejected 409 EXPIRED', late.status === 409 && late.data.code === 'EXPIRED', late.data);
    const a = await db.collection('virtual_attempts').findOne({ attemptId: T });
    ok('attempt finalized as expired at deadline', a.status === 'expired' && a.endReason === 'timeout' && new Date(a.finishedAt).getTime() === deadline, { status: a.status, endReason: a.endReason, finishedAt: a.finishedAt, deadline: new Date(deadline) });
    ok('late submit stored no submission', (await db.collection('submissions').countDocuments({ virtualAttemptId: T })) === 0);

    const start2 = await stuB.req('POST', '/api/virtual-contest?action=start', { contestId: contest3 });
    ok('B can start again immediately after timeout', start2.status === 200 && start2.data.attempt.attemptId !== T);
    const T2 = start2.data.attempt.attemptId; created.attemptIds.push(T2);
    const d2 = new Date(start2.data.attempt.deadlineAt).getTime();
    await sleep(Math.max(0, d2 - Date.now()) + 2600);
    // page action triggers lazy finalize of expired attempt (no explicit finish)
    const pg = await stuB.req('GET', '/api/virtual-contest?action=page&contestId=' + contest3);
    ok('page after deadline triggers lazy finalize', pg.status === 200 && pg.data.attempt === null);
    const a2 = await db.collection('virtual_attempts').findOne({ attemptId: T2 });
    ok('expired attempt final score 0', a2.status === 'expired' && a2.score === 0 && a2.penaltyMs === 0);
    const lb = await stuB.req('GET', '/api/virtual-contest?action=leaderboard&contestId=' + contest3);
    ok('expired attempts appear on leaderboard', lb.data.finalized.some((r) => r.attemptId === T && r.status === 'expired') && lb.data.finalized.some((r) => r.attemptId === T2));
  }

  // ── 9. admin/root exemption ──
  {
    const st = await admin.req('POST', '/api/virtual-contest?action=start', { contestId: contest1 });
    ok('admin can start a virtual attempt', st.status === 200 && st.data.success, st.data);
    const AD = st.data.attempt.attemptId; created.attemptIds.push(AD);
    const lead = await admin.req('GET', '/api/users?action=leaderboard');
    ok('admin is not blocked by virtual lock', lead.status !== 403 || !(lead.data && lead.data.code === 'VIRTUAL_LOCKED'), lead.status);
    const prob = await admin.req('GET', '/api/problem?action=page&id=' + P.pHist);
    ok('admin can open problems outside their snapshot', !(prob.status === 403 && prob.data && prob.data.code === 'VIRTUAL_LOCKED'), prob.status);
    const fin = await admin.req('POST', '/api/virtual-contest?action=finish', { attemptId: AD });
    ok('admin finishes attempt', fin.status === 200 && fin.data.attempt.status === 'finished');
  }

  console.log('\nALL ' + passed + ' API E2E CHECKS PASSED');
} catch (err) {
  console.error('\nE2E FAILED:', err && err.stack || err);
  console.error('server log tail:\n' + serverLog.join('').slice(-2500));
  process.exitCode = 1;
} finally {
  try {
    if (server) {
      server.kill('SIGTERM');
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 3000);
        server.once('exit', () => { clearTimeout(t); resolve(); });
      });
    }
  } catch (e) {}
  try {
    // Clean only what this run created (temp users / problems / contests / attempts / submissions)
    await db.collection('submissions').deleteMany({ $or: [{ username: { $in: created.usernames } }, { virtualContestId: { $in: created.contestIds } }] });
    await db.collection('virtual_attempts').deleteMany({ $or: [{ username: { $in: created.usernames } }, { contestId: { $in: created.contestIds } }] });
    await db.collection('virtual_contests').deleteMany({ id: { $in: created.contestIds } });
    await db.collection('problems').deleteMany({ id: { $in: created.problemIds } });
    await db.collection('users').deleteMany({ username: { $in: created.usernames } });
    await db.collection('userstats').deleteMany({ username: { $in: created.usernames } });
    await db.collection('userdata').deleteMany({ username: { $in: created.usernames } });
    await db.collection('contest_results').deleteMany({ username: { $in: created.usernames } });
    console.log('cleanup done');
  } catch (e) {
    console.error('CLEANUP FAILED:', e && e.message);
    process.exitCode = 1;
  }
  await mongo.close().catch(() => {});
}
