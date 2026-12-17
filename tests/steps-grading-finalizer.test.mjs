// tests/steps-grading-finalizer.test.mjs
// 离线故障注入：验证 AI 批改收尾可重试、提交幂等、奖励不丢失/不重复、扣费至多一次。
import test from 'node:test';
import assert from 'node:assert/strict';
import { finalizeStepsGradingTask, stepsSubidForTask } from '../lib/steps-grading-finalizer.js';

const clone = (v) => v === undefined ? undefined : structuredClone(v);
function getPath(doc, path) { return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), doc); }
function setPath(doc, path, value) {
  const parts = path.split('.'); let o = doc;
  for (let i = 0; i < parts.length - 1; i++) { if (!o[parts[i]] || typeof o[parts[i]] !== 'object') o[parts[i]] = {}; o = o[parts[i]]; }
  o[parts[parts.length - 1]] = value;
}
function unsetPath(doc, path) {
  const parts = path.split('.'); let o = doc;
  for (let i = 0; i < parts.length - 1; i++) { if (!o || !o[parts[i]]) return; o = o[parts[i]]; }
  if (o) delete o[parts[parts.length - 1]];
}
function matches(doc, filter) {
  for (const [key, expect] of Object.entries(filter || {})) {
    if (key === '$or') { if (!expect.some(f => matches(doc, f))) return false; continue; }
    const actual = getPath(doc, key);
    if (expect && typeof expect === 'object' && !(expect instanceof Date)) {
      for (const [op, value] of Object.entries(expect)) {
        if (op === '$exists') { if ((actual !== undefined) !== value) return false; }
        else if (op === '$ne') { if (actual === value) return false; }
        else if (op === '$lt') { if (actual === undefined || actual === null || !(actual < value)) return false; }
        else if (op === '$gt') { if (!(actual > value)) return false; }
        else if (op === '$lte') { if (!(actual <= value)) return false; }
        else if (op === '$gte') { if (!(actual >= value)) return false; }
        else throw new Error('fake db unsupported operator ' + op);
      }
    } else if (actual !== expect) return false;
  }
  return true;
}
class FakeCollection {
  constructor(name) { this.name = name; this.docs = []; }
  async findOne(filter = {}) { return clone(this.docs.find(d => matches(d, filter))) || null; }
  async insertOne(doc) {
    if (this.name === 'submissions' && this.docs.some(d => d.subid === doc.subid)) { const e = new Error('duplicate subid'); e.code = 11000; throw e; }
    this.docs.push(clone(doc)); return { insertedId: doc._id || doc.subid || 'fake' };
  }
  async updateOne(filter, update) {
    let matched = 0, modified = 0;
    for (const doc of this.docs) {
      if (!matches(doc, filter)) continue; matched++;
      const before = JSON.stringify(doc);
      for (const [k, v] of Object.entries(update.$set || {})) setPath(doc, k, clone(v));
      for (const k of Object.keys(update.$unset || {})) unsetPath(doc, k);
      if (before !== JSON.stringify(doc)) modified++;
    }
    return { matchedCount: matched, modifiedCount: modified };
  }
}
class FakeDb {
  constructor(seed = {}) { this.cols = new Map(); for (const [name, docs] of Object.entries(seed)) { const c = new FakeCollection(name); c.docs = docs.map(clone); this.cols.set(name, c); } }
  collection(name) { if (!this.cols.has(name)) this.cols.set(name, new FakeCollection(name)); return this.cols.get(name); }
}
function baseTask(overrides = {}) {
  return {
    taskId: 'T1', username: 'alice', problemId: 'P1', steps: 'my proof', status: 'done',
    handledBy: 'api', usedModel: 'ds-flash', difficulty: 3, schoolId: 'hk1',
    result: { score: 100, comment: 'Great proof', tokenUsage: 900 }, elapsedMs: 1200,
    charge: 5000, peak: true, createdAt: new Date('2026-12-17T00:00:00Z'), ...overrides,
  };
}
function makeDeps(overrides = {}) {
  const calls = { stats: 0, reward: 0, contest: 0, post: 0, charge: 0, usage: 0 };
  const state = { passed: false };
  const deps = {
    now: () => new Date(),
    randomId: (() => { let n = 0; return () => 'lock-' + (++n); })(),
    schoolIdOfUser: async () => 'hk1',
    snapM0Score: (x) => x,
    isPeakHour: () => false,
    updateUserStats: async () => { calls.stats++; const first = !state.passed; state.passed = true; return first; },
    rewardFirstAC: async () => { calls.reward++; return 1234; },
    findActiveContestForProblem: async () => null,
    applyContestScore: async () => { calls.contest++; return { score: 100 }; },
    runPostSubmit: async () => { calls.post++; return {}; },
    consumeTokens: async () => { calls.charge++; return { daily: 777, global: 888 }; },
    addAiUsage: async () => { calls.usage++; },
    ...overrides,
  };
  return { deps, calls, state };
}
const immediate = () => new Promise(r => setImmediate(r));

test('首次收尾完整执行；重复/轮询收尾不重复提交、奖励或扣费', async () => {
  const db = new FakeDb({ steps_grading_tasks: [baseTask()], problems: [{ id: 'P1', difficulty: 3 }], userstats: [{ username: 'alice', states: {} }] });
  const { deps, calls } = makeDeps();
  const first = await finalizeStepsGradingTask(db, 'T1', { deps });
  assert.equal(first.status, 'done'); assert.equal(first.result.score, 100); assert.equal(first.charged, 5000); assert.deepEqual(first.tokens, { daily: 777, global: 888 });
  assert.deepEqual(first.warnings, []);
  const subs = db.collection('submissions').docs;
  assert.equal(subs.length, 1); assert.equal(subs[0].subid, stepsSubidForTask('T1')); assert.equal(subs[0].status, 'AC'); assert.equal(subs[0].taskId, 'T1'); assert.equal(subs[0].schoolId, 'hk1');
  assert.deepEqual(calls, { stats: 1, reward: 1, contest: 0, post: 1, charge: 1, usage: 1 });
  const task = db.collection('steps_grading_tasks').docs[0];
  assert.equal(task.consumed, true); assert.ok(task.finalizedAt); assert.equal(task.rewardDue, true); assert.equal(task.rewardTokens, 1234);
  const again = await finalizeStepsGradingTask(db, 'T1', { deps });
  assert.equal(again.status, 'done'); assert.deepEqual(calls, { stats: 1, reward: 1, contest: 0, post: 1, charge: 1, usage: 1 }); assert.equal(subs.length, 1);
});

test('提交已写入但连接中断：重试复用确定性 subid，不产生第二条提交', async () => {
  const db = new FakeDb({ steps_grading_tasks: [baseTask({ taskId: 'T2' })], problems: [{ id: 'P1', difficulty: 3 }] });
  const { deps, calls } = makeDeps(); const col = db.collection('submissions'); const realInsert = col.insertOne.bind(col); let drop = true;
  col.insertOne = async (doc) => { await realInsert(doc); if (drop) { drop = false; throw new Error('connection dropped after insert'); } };
  await assert.rejects(() => finalizeStepsGradingTask(db, 'T2', { deps }), /connection dropped/);
  assert.equal(col.docs.length, 1); assert.equal(calls.stats, 0); assert.equal(calls.charge, 0);
  let task = db.collection('steps_grading_tasks').docs[0]; assert.equal(task.finalize.status, 'pending'); assert.equal(task.finalizeLock, undefined);
  const result = await finalizeStepsGradingTask(db, 'T2', { deps });
  assert.equal(result.status, 'done'); assert.equal(col.docs.length, 1); assert.equal(col.docs[0].subid, stepsSubidForTask('T2'));
  assert.deepEqual(calls, { stats: 1, reward: 1, contest: 0, post: 1, charge: 1, usage: 1 });
});

test('用户状态已更新但后续抛错：首次 AC 奖励标记已落盘，恢复后仍只发一次', async () => {
  const db = new FakeDb({ steps_grading_tasks: [baseTask({ taskId: 'T3' })], problems: [{ id: 'P1', difficulty: 3 }], userstats: [{ username: 'alice', states: {} }] }); let failOnce = true;
  const { deps, calls, state } = makeDeps({ updateUserStats: async () => { calls.stats++; state.passed = true; if (failOnce) { failOnce = false; throw new Error('stats write timeout'); } return false; } });
  await assert.rejects(() => finalizeStepsGradingTask(db, 'T3', { deps }), /stats write timeout/);
  let task = db.collection('steps_grading_tasks').docs[0]; assert.equal(task.finalize.rewardDue, true); assert.equal(task.finalize.statsDone, undefined); assert.equal(calls.reward, 0);
  const result = await finalizeStepsGradingTask(db, 'T3', { deps });
  assert.equal(result.status, 'done'); assert.equal(calls.stats, 2); assert.equal(calls.reward, 1); assert.equal(calls.charge, 1); assert.equal(db.collection('submissions').docs.length, 1);
});

test('扣费已生效但确认失败：记为 uncertain，不自动重试扣费', async () => {
  const db = new FakeDb({ steps_grading_tasks: [baseTask({ taskId: 'T4' })], problems: [{ id: 'P1', difficulty: 3 }] }); let applied = false;
  const { deps, calls } = makeDeps({ consumeTokens: async () => { calls.charge++; applied = true; throw new Error('timeout after debit'); } });
  const result = await finalizeStepsGradingTask(db, 'T4', { deps });
  assert.equal(result.status, 'done'); assert.equal(applied, true); assert.ok(result.warnings.includes('chargeUncertain')); assert.equal(calls.charge, 1); assert.equal(calls.usage, 0);
  await finalizeStepsGradingTask(db, 'T4', { deps }); assert.equal(calls.charge, 1);
  const task = db.collection('steps_grading_tasks').docs[0]; assert.equal(task.finalize.chargeUncertain, true); assert.equal(task.finalize.chargeDone, undefined);
});

test('同步与轮询并发：只有租约持有者执行副作用，另一方得到 processing', async () => {
  const db = new FakeDb({ steps_grading_tasks: [baseTask({ taskId: 'T5' })], problems: [{ id: 'P1', difficulty: 3 }] });
  let release; const gate = new Promise(r => { release = r; }); let entered; const atGate = new Promise(r => { entered = r; });
  const { deps, calls } = makeDeps({ updateUserStats: async () => { calls.stats++; entered(); await gate; stateSet(); return true; }, rewardFirstAC: async () => { calls.reward++; return 10; } });
  function stateSet() { calls.statsDone = true; }
  const p1 = finalizeStepsGradingTask(db, 'T5', { deps }); await atGate;
  const second = await finalizeStepsGradingTask(db, 'T5', { deps }); assert.equal(second.kind, 'processing');
  release(); const first = await p1; assert.equal(first.kind, 'done'); assert.equal(calls.stats, 1); assert.equal(calls.reward, 1); assert.equal(calls.charge, 1); assert.equal(db.collection('submissions').docs.length, 1);
});

test('AI error 结果不生成提交、不计费；重复读取保持幂等', async () => {
  const db = new FakeDb({ steps_grading_tasks: [baseTask({ taskId: 'T6', result: { score: -100, comment: 'AI error' } })] });
  const { deps, calls } = makeDeps();
  const first = await finalizeStepsGradingTask(db, 'T6', { deps });
  assert.equal(first.status, 'done'); assert.equal(first.result.score, -100); assert.equal(first.subid, null);
  assert.equal(db.collection('submissions').docs.length, 0); assert.deepEqual(calls, { stats: 0, reward: 0, contest: 0, post: 0, charge: 0, usage: 0 });
  const second = await finalizeStepsGradingTask(db, 'T6', { deps }); assert.equal(second.result.score, -100);
});

test('旧版任务已写入提交但任务未记录 subid：按 taskId 找到旧记录并沿用其 subid', async () => {
  const task = baseTask({ taskId: 'T7' }); delete task.charge; delete task.peak; task.subid = stepsSubidForTask('T7');
  const db = new FakeDb({ steps_grading_tasks: [task], submissions: [{ subid: 'OLD-RANDOM', taskId: 'T7', username: 'alice', problemId: 'P1' }], problems: [{ id: 'P1', difficulty: 3 }] });
  const { deps, calls } = makeDeps();
  const result = await finalizeStepsGradingTask(db, 'T7', { deps });
  assert.equal(result.status, 'done'); assert.equal(db.collection('submissions').docs.length, 1); assert.equal(result.subid, 'OLD-RANDOM'); assert.equal(db.collection('steps_grading_tasks').docs[0].subid, 'OLD-RANDOM');
  assert.equal(calls.charge, 1); assert.equal(calls.reward, 1);
});

test('竞赛计分同样至多执行一次；出错只记 warning，后续收尾继续完成', async () => {
  const db = new FakeDb({ steps_grading_tasks: [baseTask({ taskId: 'T8', result: { score: 50, comment: 'Partial', tokenUsage: 500 } })], problems: [{ id: 'P1', difficulty: 3 }] });
  let failOnce = true; const lookups = [];
  const { deps, calls } = makeDeps({
    findActiveContestForProblem: async () => { lookups.push(1); return { id: 'C1', special: false }; },
    applyContestScore: async () => { calls.contest++; if (failOnce) { failOnce = false; throw new Error('contest write timeout'); } return { score: 12 }; },
  });
  const result = await finalizeStepsGradingTask(db, 'T8', { deps });
  assert.equal(result.status, 'done'); assert.equal(result.result.score, 50); assert.equal(calls.reward, 0); assert.equal(calls.contest, 1);
  assert.ok(result.warnings.includes('contestUncertain')); assert.equal(calls.stats, 1); assert.equal(calls.post, 1); assert.equal(calls.charge, 1);
  const task = db.collection('steps_grading_tasks').docs[0]; assert.equal(task.finalize.contestUncertain, true); assert.equal(task.finalize.contestDone, undefined); assert.equal(task.rewardDue, false);
  await finalizeStepsGradingTask(db, 'T8', { deps }); assert.equal(calls.contest, 1); assert.equal(lookups.length, 1);
});
