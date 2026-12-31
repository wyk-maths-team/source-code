// lib/virtual-contest.js —— Virtual Participation 虚拟比赛的数据层与计分核心
//
// 规则（定稿，详见 private/handoffs/VIRTUAL_PARTICIPATION_IMPLEMENTATION.md）：
//   · 独立集合 virtual_contests / virtual_attempts，不污染正式 contests。
//   · active 期间提交只存 PD，不判题、不计 stats、不发奖；结束/超时后统一真实判题。
//   · 认证分只取每题「最后一次提交」：AC → 100，其余任何状态（含 PS / SE / V / 无提交）→ 0。
//   · penalty 只累计认证 AC 的题：最后提交时间 - startedAt（毫秒）。
//   · 所有 attempt 永久保留（含空盘）；任何时刻一个用户只能有一个 active/finishing attempt。
//   · 结束后提交按真实状态接入 updateUserStats / rewardFirstAC / runPostSubmit。

import crypto from 'crypto';
import {
  judge,
  updateUserStats,
  rewardFirstAC,
  runPostSubmit,
  isValidNumericAnswer,
  isGuest,
} from './submission.js';
import { acRewardFor } from './token.js';
import { encodeStatus, parseStatus, statusOf } from './submission-status.js';

export const VIRTUAL_GRACE_MS = 2000;          // 截止后允许的网络宽限
export const VIRTUAL_FINALIZE_STALE_MS = 30_000; // finishing 认领超过此时间视为崩溃，可重入
export const VIRTUAL_MAX_DURATION_MIN = 7 * 24 * 60;
export const VIRTUAL_ANSWER_MAX_LEN = 500;
export const VIRTUAL_ALLOWED_EVAL_TYPES = new Set(['numeric']);

// ═══════════════ 常驻奖励（Virtual Contest 结算时发放）═══════════════
// 每道答对题单独按自己的难度 d 计算（复用 lib/token.js 的 AC 奖励公式 acRewardFor(d)）：
//   该题额外奖励 = acRewardFor(d) × baseFraction + avgDifficulty × avgDifficultyBonus
// 其中 avgDifficulty = 该场 contestSnapshot.problems 里所有题 difficulty 的算术平均（只统计 >0 的）。
// 结算（finished / expired）时一次性发放：所有答对题额外奖励之和。
// 常数在这里改；只影响之后结算的 attempt，不追溯已结算的。
export const VIRTUAL_REWARD_CONST = {
  baseFraction: 0.5,        // 每题原 AC 奖励的折扣比例（0.5 = 一半）
  avgDifficultyBonus: 1000, // 每题固定加：比赛平均难度 × 这个常数（token）
};

export function virtualAvgDifficulty(snapProblems) {
  const ds = (snapProblems || [])
    .map((p) => Number(p && p.problem && p.problem.difficulty))
    .filter((d) => Number.isFinite(d) && d > 0);
  return ds.length ? ds.reduce((a, b) => a + b, 0) / ds.length : 0;
}

/** 每道答对题按各自难度算基础奖励，再 0.5 + 平均难度×常数；逐题累加。 */
export function virtualRewardFor({ snapProblems, certified }) {
  const c = VIRTUAL_REWARD_CONST;
  const avg = virtualAvgDifficulty(snapProblems);
  const byPid = new Map((snapProblems || []).map((p) => [String(p.problemId), p]));
  let total = 0;
  for (const row of certified || []) {
    if (!row || row.status !== 'AC') continue;
    const snap = byPid.get(String(row.problemId));
    const d = Number(snap && snap.problem && snap.problem.difficulty) || 1;
    total += acRewardFor(d) * c.baseFraction + avg * c.avgDifficultyBonus;
  }
  return Math.max(0, Math.round(total));
}


export function isAdminRole(role) {
  return role === 'admin' || role === 'root';
}

function unwrap(result) {
  if (!result) return null;
  return Object.prototype.hasOwnProperty.call(result, 'value') ? result.value : result;
}

// ═══════════════ 题目校验（以 ans 为准，不看 exact） ═══════════════

/**
 * 单题是否可用于虚拟比赛：
 *   · evalType 只允许纯文本 numeric（拒绝 image_model / image / steps 等）
 *   · 不允许自定义 logic（judge() 会优先走 logic，语义不可控）
 *   · 不允许 FS===true（强制 AI steps）
 *   · 答案必须是可判定的数字型表达式 —— 检查的是 ans，不是 exact
 */
export function isValidVirtualTextAnswer(ans) {
  const s = String(ans ?? '').trim();
  if (!s || s.length > 200) return false;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 0x20 || c > 0x7e) return false; }
  return /[A-Za-z]/.test(s);
}

export function validateProblemDoc(problem, evalType = 'numeric') {
  const et = String(evalType || 'numeric').trim() || 'numeric';
  const base = { evalType: et, ansNumeric: false, ansText: false };
  if (!problem) return { ...base, ok: false, reason: 'Problem not found in the problem bank' };
  if (!VIRTUAL_ALLOWED_EVAL_TYPES.has(et)) {
    return { ...base, ok: false, reason: 'evalType "' + et + '" is not allowed: only pure-text auto-judging is supported' };
  }
  if (typeof problem.logic === 'string' && problem.logic.trim()) {
    return { ...base, ok: false, reason: 'Problems with custom logic are not allowed in virtual contests' };
  }
  if (problem.FS === true) {
    return { ...base, ok: false, reason: 'This problem requires AI steps / photo mode, which is not allowed in virtual contests' };
  }
  const ansNumeric = isValidNumericAnswer(problem.ans);
  const ansText = !ansNumeric && isValidVirtualTextAnswer(problem.ans);
  if (!ansNumeric && !ansText) {
    return { ...base, ok: false, ansNumeric, ansText, reason: 'Problem answer (ans field) must be numeric or English characters (exact is intentionally not checked)' };
  }
  return { ...base, ok: true, ansNumeric, ansText };
}

export function normalizeVirtualProblems(raw) {
  const out = [];
  const errors = [];
  if (!Array.isArray(raw)) return { problems: out, errors: ['problems must be an array'] };
  const seen = new Set();
  raw.forEach((item, i) => {
    let problemId = '';
    let evalType = 'numeric';
    if (typeof item === 'string' || typeof item === 'number') problemId = String(item).trim();
    else if (item && typeof item === 'object') {
      problemId = String(item.problemId || item.id || '').trim();
      evalType = String(item.evalType || 'numeric').trim() || 'numeric';
    }
    if (!problemId) { errors.push('problem #' + (i + 1) + ': missing problemId'); return; }
    if (problemId.length > 40) { errors.push('problem #' + (i + 1) + ': problemId too long'); return; }
    if (seen.has(problemId)) { errors.push('duplicate problemId: ' + problemId); return; }
    seen.add(problemId);
    out.push({ problemId, evalType });
  });
  return { problems: out, errors };
}

/** 从题库拉取并逐题校验；返回可展示给管理员的结果（含 fail 原因与实际 ans）。 */
export async function validateVirtualProblems(db, rawProblems) {
  const { problems, errors: shapeErrors } = normalizeVirtualProblems(rawProblems);
  const ids = problems.map((p) => p.problemId);
  const docs = ids.length
    ? await db.collection('problems').find({ id: { $in: ids } }).toArray()
    : [];
  const map = new Map(docs.map((d) => [String(d.id), d]));
  const results = problems.map((p, i) => {
    const doc = map.get(p.problemId);
    const v = validateProblemDoc(doc, p.evalType);
    return {
      index: i + 1,
      problemId: p.problemId,
      evalType: v.evalType,
      exists: !!doc,
      name: doc?.name || null,
      ansNumeric: v.ansNumeric,
      ansText: !!v.ansText,
      // 管理端要让管理员看到真实 ans（仅管理接口返回）
      ans: doc ? String(doc.ans ?? '') : null,
      ok: v.ok,
      reason: v.reason || '',
    };
  });
  const shapeOk = shapeErrors.length === 0;
  return {
    ok: shapeOk && problems.length > 0 && results.every((r) => r.ok),
    problems,
    results,
    errors: shapeErrors.concat(problems.length ? [] : ['problems must not be empty']),
  };
}

// ═══════════════ 纯计分 / 排序（可单测） ═══════════════

export function submissionOrderKey(sub) {
  return {
    seq: Number.isFinite(Number(sub?.virtualSeq)) ? Number(sub.virtualSeq) : null,
    ts: sub?.timestamp ? new Date(sub.timestamp).getTime() : 0,
    id: String(sub?._id || sub?.subid || ''),
  };
}

/** 服务器顺序：virtualSeq（同毫秒也有稳定 tie-break）→ timestamp → _id/subid。 */
export function compareSubmissionOrder(a, b) {
  const ka = submissionOrderKey(a);
  const kb = submissionOrderKey(b);
  if (ka.seq !== null && kb.seq !== null && ka.seq !== kb.seq) return ka.seq - kb.seq;
  if (ka.seq === null && kb.seq !== null) return -1;
  if (kb.seq === null && ka.seq !== null) return 1;
  if (ka.ts !== kb.ts) return ka.ts - kb.ts;
  return ka.id < kb.id ? -1 : ka.id > kb.id ? 1 : 0;
}

/**
 * 计算认证成绩。submissions 是本次 attempt 的全部提交（status 已是真实状态）。
 * 只取每题最后一条（按服务器顺序），AC→100、其余→0；penalty 只加 AC 题的最后提交时刻。
 */
export function computeVirtualScore({ startedAt, problemIds, submissions }) {
  const startMs = new Date(startedAt).getTime();
  const valid = new Set((problemIds || []).map(String));
  const lastByProblem = new Map();
  const ordered = [...(submissions || [])].sort(compareSubmissionOrder);
  for (const sub of ordered) {
    const pid = String(sub.problemId);
    if (!valid.has(pid)) continue;
    lastByProblem.set(pid, sub);
  }
  let score = 0;
  let solvedCount = 0;
  let penaltyMs = 0;
  const certified = [];
  for (const rawPid of problemIds || []) {
    const pid = String(rawPid);
    const last = lastByProblem.get(pid) || null;
    const status = last ? statusOf(last) : null;
    const isAC = status === 'AC';
    const elapsedMs = isAC ? Math.max(0, new Date(last.timestamp).getTime() - startMs) : null;
    if (isAC) {
      score += 100;
      solvedCount += 1;
      penaltyMs += elapsedMs;
    }
    certified.push({
      problemId: pid,
      subid: last?.subid || null,
      status,
      score: isAC ? 100 : 0,
      elapsedMs,
    });
  }
  return { score, solvedCount, penaltyMs, certified };
}

/** 已结算 attempt 的排序：score DESC、penalty ASC、finishedAt ASC、username ASC、attemptId ASC。 */
export function compareFinalizedAttempts(a, b) {
  const sd = (Number(b.score) || 0) - (Number(a.score) || 0);
  if (sd) return sd;
  const pd = (Number(a.penaltyMs) || 0) - (Number(b.penaltyMs) || 0);
  if (pd) return pd;
  const fa = a.finishedAt ? new Date(a.finishedAt).getTime() : Number.POSITIVE_INFINITY;
  const fb = b.finishedAt ? new Date(b.finishedAt).getTime() : Number.POSITIVE_INFINITY;
  if (fa !== fb) return fa - fb;
  const un = String(a.username || '').localeCompare(String(b.username || ''));
  if (un) return un;
  return String(a.attemptId || '').localeCompare(String(b.attemptId || ''));
}

export function isFinalizedStatus(status) {
  return status === 'finished' || status === 'expired';
}

export function isLiveStatus(status) {
  return status === 'active' || status === 'finishing';
}

// ═══════════════ 序列化（避免泄露 ans / 内部字段） ═══════════════

export function sanitizeSnapshotProblem(entry, index) {
  const p = entry?.problem || {};
  return {
    index,
    problemId: entry.problemId,
    evalType: entry.evalType || 'numeric',
    name: p.name || '',
    statement: p.statement || '',
    difficulty: Number(p.difficulty) || 0,
    tags: Array.isArray(p.tags) ? p.tags : [],
  };
}

export function attemptProblemIds(attempt) {
  return (attempt?.contestSnapshot?.problems || []).map((p) => String(p.problemId));
}

/** 学生端 attempt 视图。未结算时绝不带 score/penalty/certified 等内部结果。 */
export function serializeAttempt(attempt, { includeProblems = true, now = new Date() } = {}) {
  if (!attempt) return null;
  const finished = isFinalizedStatus(attempt.status);
  const nowMs = now.getTime();
  const deadlineMs = attempt.deadlineAt ? new Date(attempt.deadlineAt).getTime() : 0;
  const out = {
    attemptId: attempt.attemptId,
    contestId: attempt.contestId,
    username: attempt.username,
    status: attempt.status,
    startedAt: attempt.startedAt,
    deadlineAt: attempt.deadlineAt,
    finishedAt: finished ? attempt.finishedAt : null,
    endReason: finished ? attempt.endReason : null,
    serverNow: now,
    remainingMs: attempt.status === 'active' ? Math.max(0, deadlineMs - nowMs) : 0,
    totalProblems: (attempt.contestSnapshot?.problems || []).length,
    contest: {
      id: attempt.contestSnapshot?.id ?? attempt.contestId,
      name: attempt.contestSnapshot?.name || '',
      description: attempt.contestSnapshot?.description || '',
      duration: attempt.contestSnapshot?.duration || 0,
    },
  };
  if (finished) {
    out.score = Number(attempt.score) || 0;
    out.solvedCount = Number(attempt.solvedCount) || 0;
    out.penaltyMs = Number(attempt.penaltyMs) || 0;
    out.submissionCount = Number(attempt.submissionCount) || 0;
    out.certified = Array.isArray(attempt.certified) ? attempt.certified : [];
    out.finalizedAt = attempt.finalizedAt || null;
    out.acRewardTokens = Number(attempt.acRewardTokens) || 0;
    out.rewardTokens = Number(attempt.virtualRewardTokens) || 0;
    out.rewardAvgDifficulty = Number(attempt.virtualRewardAvgDifficulty) || 0;
  }
  if (includeProblems) {
    out.problems = (attempt.contestSnapshot?.problems || [])
      .map((p, i) => sanitizeSnapshotProblem(p, i + 1));
  }
  return out;
}

// ═══════════════ 数据层 ═══════════════

let _indexPromise = null;
/** 新集合的索引：幂等 + 进程内只建一次（部署后首次访问自动补齐）。 */
export async function ensureVirtualIndexes(db) {
  if (!_indexPromise) {
    _indexPromise = (async () => {
      const contests = db.collection('virtual_contests');
      const attempts = db.collection('virtual_attempts');
      const submissions = db.collection('submissions');
      const run = async (col, keys, options) => {
        try { await col.createIndex(keys, options || {}); }
        catch (e) {
          // 索引已存在但名字/选项不同：不阻断业务，只记录
          console.warn('[virtual] createIndex skipped:', e && e.message);
        }
      };
      await Promise.all([
        run(contests, { id: 1 }, { unique: true, name: 'uniq_vc_id' }),
        run(contests, { published: 1, id: -1 }, { name: 'vc_published_id' }),
        run(attempts, { attemptId: 1 }, { unique: true, name: 'uniq_va_attemptId' }),
        run(attempts, { username: 1, startedAt: 1 }, { unique: true, name: 'uniq_va_user_started' }),
        run(attempts, { activeKey: 1 }, {
          unique: true,
          name: 'uniq_va_active_key',
          partialFilterExpression: { activeKey: { $exists: true } },
        }),
        run(attempts, { contestId: 1, status: 1, score: -1, penaltyMs: 1, finishedAt: 1, username: 1 }, { name: 'va_leaderboard' }),
        run(attempts, { contestId: 1, status: 1, deadlineAt: 1 }, { name: 'va_expiry' }),
        run(attempts, { username: 1, contestId: 1, startedAt: -1 }, { name: 'va_user_contest' }),
        run(submissions, { virtualAttemptId: 1, virtualSeq: 1 }, { name: 'sub_virtual_attempt_seq' }),
        run(submissions, { virtualAttemptId: 1, virtualSubmissionKey: 1 }, {
          unique: true,
          name: 'uniq_sub_virtual_key',
          partialFilterExpression: { virtualSubmissionKey: { $type: 'string' } },
        }),
      ]);
    })().catch((e) => {
      _indexPromise = null;
      console.error('[virtual] ensureVirtualIndexes failed:', e && e.message);
    });
  }
  return _indexPromise;
}

export async function nextVirtualContestId(db) {
  const res = await db.collection('counters').findOneAndUpdate(
    { _id: 'virtual_contest' },
    { $inc: { seq: 1 } },
    { upsert: true, returnDocument: 'after' }
  );
  const doc = unwrap(res);
  if (doc && Number.isFinite(Number(doc.seq))) return Number(doc.seq);
  // 极端兜底：计数器不可用时取现有最大 id + 1
  const last = await db.collection('virtual_contests').find({}, { projection: { id: 1 } }).sort({ id: -1 }).limit(1).toArray();
  return (last[0]?.id || 0) + 1;
}

export async function getVirtualContest(db, contestId) {
  const n = Number(contestId);
  if (!Number.isFinite(n)) return null;
  return db.collection('virtual_contests').findOne({ id: n });
}

function asDate(v, fallback = null) {
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? fallback : d;
}

/**
 * 结算一个 attempt（幂等）。流程：
 *   1. CAS 认领 active → finishing（崩溃超过 stale 的 finishing 可重入）
 *   2. 逐条对仍为 PD 的提交真实判题并写回 status/comment
 *   3. 真实状态接入全局 updateUserStats / rewardFirstAC / runPostSubmit（每提交只一次）
 *   4. 按每题最后提交计算 score / penalty / certified，写回并释放 activeKey
 * 返回结算后的 attempt（若被别人抢先认领且尚未完成，可能仍为 finishing）。
 */
export async function finalizeAttempt(db, attemptId, { reason = 'student', now = new Date() } = {}) {
  if (!attemptId) return null;
  const attempts = db.collection('virtual_attempts');
  const subsCol = db.collection('submissions');
  let attempt = await attempts.findOne({ attemptId });
  if (!attempt) return null;
  if (isFinalizedStatus(attempt.status)) return attempt;

  const nowMs = now.getTime();
  const deadlineMs = attempt.deadlineAt ? new Date(attempt.deadlineAt).getTime() : 0;
  const effectiveReason = (reason === 'timeout' || nowMs > deadlineMs) ? 'timeout' : reason;
  const staleBefore = new Date(nowMs - VIRTUAL_FINALIZE_STALE_MS);
  const finishedAt = effectiveReason === 'timeout'
    ? new Date(deadlineMs)
    : (attempt.status === 'finishing' && attempt.finishedAt ? attempt.finishedAt : now);

  const claimed = unwrap(await attempts.findOneAndUpdate(
    {
      attemptId,
      $or: [
        { status: 'active' },
        { status: 'finishing', finalizeStartedAt: { $lt: staleBefore } },
      ],
    },
    {
      $set: {
        status: 'finishing',
        finalizeStartedAt: now,
        endReason: effectiveReason,
        finishedAt,
        updatedAt: now,
      },
      $inc: { finalizeAttempts: 1 },
    },
    { returnDocument: 'after' }
  ));
  if (!claimed) {
    // 已经 finished/expired，或另一个请求正在结算
    return attempts.findOne({ attemptId });
  }
  attempt = claimed;

  const snapshot = attempt.contestSnapshot || {};
  const snapProblems = Array.isArray(snapshot.problems) ? snapshot.problems : [];
  const snapByPid = new Map(snapProblems.map((p) => [String(p.problemId), p]));

  const subs = await subsCol.find({
    virtual: true,
    virtualAttemptId: attempt.attemptId,
  }).sort({ virtualSeq: 1, timestamp: 1, _id: 1 }).toArray();

  let acRewardTotal = 0;
  for (const sub of subs) {
    const snap = snapByPid.get(String(sub.problemId));
    let current = sub;

    // ② 仍是 PD → 真实判题
    if (typeof current.status !== 'string' || current.status.trim().toUpperCase() === 'PD') {
      let jr;
      try {
        if (!snap || !snap.problem) throw new Error('snapshot problem missing');
        jr = await judge({ problem: snap.problem, answer: current.answer });
      } catch (e) {
        console.error('[virtual] judge failed for', sub.subid, e && e.message);
        jr = { correct: false, systemError: true, score: 0, comment: '' };
      }
      const st = encodeStatus({ score: jr.score, correct: jr.correct, systemError: jr.systemError });
      const upd = await subsCol.findOneAndUpdate(
        { _id: current._id, status: 'PD' },
        { $set: { status: st, comment: jr.comment || '', virtualJudgedAt: now } },
        { returnDocument: 'after' }
      );
      current = unwrap(upd) || await subsCol.findOne({ _id: current._id });
      if (!current) continue;
    }

    const parsed = parseStatus(current.status);

    // ③ 全局效果：每条提交只接一次（崩溃后用 virtualGlobalApplied 标记续跑）
    if (!current.virtualGlobalApplied) {
      if (!parsed.systemError && !parsed.lost) {
        try {
          const isFirstAC = await updateUserStats(db, attempt.username, String(current.problemId), !!parsed.correct);
          if (isFirstAC) {
            const granted = await rewardFirstAC(db, {
              username: attempt.username,
              rawUsername: attempt.username,
              problem: snap?.problem,
            });
            acRewardTotal += Number(granted) || 0;
          }
        } catch (e) {
          console.error('[virtual] global stats update failed:', e && e.message);
        }
      }
      await subsCol.updateOne(
        { _id: current._id, virtualGlobalApplied: { $ne: true } },
        { $set: { virtualGlobalApplied: true, virtualGlobalAppliedAt: now } }
      );
    }

    // 成就 / streak / 功课等普通提交会跑的 post-submit hooks（同样只跑一次）
    if (!current.virtualPostSubmitApplied && !parsed.systemError) {
      try {
        await runPostSubmit(db, attempt.username, {
          justAC: !!parsed.correct,
          problemId: String(current.problemId),
        });
      } catch (e) {
        console.error('[virtual] post-submit failed:', e && e.message);
      }
      await subsCol.updateOne(
        { _id: current._id, virtualPostSubmitApplied: { $ne: true } },
        { $set: { virtualPostSubmitApplied: true } }
      );
    }
    sub.status = current.status;
  }

  const problemIds = snapProblems.map((p) => String(p.problemId));
  const computed = computeVirtualScore({
    startedAt: attempt.startedAt,
    problemIds,
    submissions: subs,
  });
  const finalStatus = effectiveReason === 'timeout' ? 'expired' : 'finished';

  const upd = await attempts.findOneAndUpdate(
    { attemptId, status: 'finishing' },
    {
      $set: {
        status: finalStatus,
        score: computed.score,
        solvedCount: computed.solvedCount,
        penaltyMs: computed.penaltyMs,
        certified: computed.certified,
        submissionCount: subs.length,
        acRewardTokens: acRewardTotal,
        finalizedAt: now,
        updatedAt: now,
      },
      $unset: { activeKey: '' },
    },
    { returnDocument: 'after' }
  );
  const done = unwrap(upd);
  if (done) {
    // ── 常驻奖励：每个已结算的 virtual attempt 发一次（只有完成状态迁移的请求会走到这里）──
    try {
      if (!isGuest(done.username) && !done.virtualRewardGranted) {
        // 首次参加 = 该用户在这个 contest 里最早开始的 attempt（每个 contest 独立计算；同一 contest 后续不再发）
        const prior = await attempts.countDocuments({
          username: done.username,
          contestId: done.contestId,
          attemptId: { $ne: done.attemptId },
          $or: [
            { startedAt: { $lt: new Date(done.startedAt) } },
            { startedAt: new Date(done.startedAt), attemptId: { $lt: done.attemptId } },
          ],
        });
        const isFirstAttempt = prior === 0;
        const avgDifficulty = virtualAvgDifficulty(snapProblems);
        const tokens = isFirstAttempt ? virtualRewardFor({ snapProblems, certified: computed.certified }) : 0;
        if (tokens > 0) {
          await db.collection('users').updateOne(
            { username: done.username },
            { $inc: { 'token.global': tokens } }
          );
        }
        await attempts.updateOne(
          { _id: done._id },
          { $set: { virtualRewardGranted: true, virtualRewardTokens: tokens, virtualRewardAvgDifficulty: avgDifficulty, virtualRewardAt: now } }
        );
        done.virtualRewardGranted = true;
        done.virtualRewardTokens = tokens;
        done.virtualRewardAvgDifficulty = avgDifficulty;
        console.log('[virtual] reward', done.username, done.attemptId, 'solved=' + computed.solvedCount, 'avgDiff=' + avgDifficulty.toFixed(2), 'tokens=' + tokens);
      }
    } catch (e) { console.error('[virtual] reward grant failed:', e && e.message); }
    // ── 新成就：virtualAttempts / virtualBestScorePct 在结算后才变化 ──
    try {
      const { checkAchievements } = await import('./achievements.js');
      await checkAchievements(db, done.username, { trigger: 'virtual' });
    } catch (e) { console.error('[virtual] achievement check failed:', e && e.message); }
    return done;
  }
  return attempts.findOne({ attemptId });
}

/** 结算后等待另一个请求完成的结算（用于 finish API 拿结果）。 */
export async function waitForAttemptSettled(db, attemptId, { timeoutMs = 15_000 } = {}) {
  const attempts = db.collection('virtual_attempts');
  const start = Date.now();
  let doc = await attempts.findOne({ attemptId });
  while (doc && doc.status === 'finishing' && Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 120));
    doc = await attempts.findOne({ attemptId });
  }
  return doc;
}

/**
 * 惰性结算过期的 active attempt。
 *   username  —— 只清理这个用户
 *   contestId —— 只清理这场比赛
 * 两者都不给 = 扫描全局（leaderboard 用，有 limit）。
 */
export async function ensureExpiredFinalized(db, { username, contestId, limit = 50, now = new Date() } = {}) {
  const attempts = db.collection('virtual_attempts');
  const filter = {
    status: 'active',
    deadlineAt: { $lte: new Date(now.getTime() - VIRTUAL_GRACE_MS) },
  };
  if (username) filter.username = username;
  if (contestId !== undefined && contestId !== null && Number.isFinite(Number(contestId))) {
    filter.contestId = Number(contestId);
  }
  const expired = await attempts.find(filter, { projection: { attemptId: 1 } }).limit(limit).toArray();
  for (const a of expired) {
    try {
      await finalizeAttempt(db, a.attemptId, { reason: 'timeout', now });
    } catch (e) {
      console.error('[virtual] expire finalize failed:', a.attemptId, e && e.message);
    }
  }
  return expired.length;
}

/**
 * 返回用户当前尚未结束的 attempt（active / finishing），并顺带结算已过期的。
 * 这是「一个用户任何时刻最多一个 active」的读取入口。
 */
export async function getLiveAttempt(db, username, now = new Date()) {
  const attempts = db.collection('virtual_attempts');
  let doc = await attempts.findOne({ activeKey: username });
  if (!doc) return null;
  if (doc.status === 'active') {
    const deadlineMs = new Date(doc.deadlineAt).getTime();
    if (now.getTime() > deadlineMs + VIRTUAL_GRACE_MS) {
      await finalizeAttempt(db, doc.attemptId, { reason: 'timeout', now });
      doc = await attempts.findOne({ activeKey: username });
      return doc || null;
    }
    return doc;
  }
  if (doc.status === 'finishing') {
    const claimedAt = doc.finalizeStartedAt ? new Date(doc.finalizeStartedAt).getTime() : 0;
    if (!claimedAt || now.getTime() - claimedAt > VIRTUAL_FINALIZE_STALE_MS) {
      await finalizeAttempt(db, doc.attemptId, { reason: doc.endReason || 'timeout', now });
      doc = await attempts.findOne({ activeKey: username });
      return doc || null;
    }
    return doc; // 别人正在结算，先保持锁定
  }
  return null;
}

// ═══════════════ 提交 / 起跑 ═══════════════

export function buildAttemptId() {
  return 'va_' + crypto.randomBytes(9).toString('base64url');
}

export function buildSnapshotProblems(problems, docsById) {
  return problems.map((p) => {
    const doc = docsById.get(String(p.problemId));
    // 存完整题面文档（含 ans）用于结算时不随题库修改而变；输出时白名单过滤
    const snapshot = {};
    if (doc) {
      for (const key of ['id', 'name', 'statement', 'ans', 'difficulty', 'tags', 'logic', 'FS', 'exact', 'hints', 'public']) {
        if (doc[key] !== undefined) snapshot[key] = doc[key];
      }
    }
    snapshot.id = snapshot.id ?? String(p.problemId);
    return { problemId: String(p.problemId), evalType: p.evalType || 'numeric', problem: snapshot };
  });
}

export function effectiveSubmitTime(now, deadlineAt) {
  const nowMs = now.getTime();
  const deadlineMs = new Date(deadlineAt).getTime();
  return nowMs > deadlineMs ? new Date(deadlineMs) : now;
}

// ═══════════════ 排行榜 ═══════════════

export async function getLeaderboardData(db, contestId, viewerUsername) {
  await ensureExpiredFinalized(db, { contestId, limit: 200 });
  const attempts = await db.collection('virtual_attempts')
    .find({ contestId: Number(contestId) })
    .sort({ startedAt: 1 })
    .limit(2000)
    .toArray();

  const finalized = attempts.filter((a) => isFinalizedStatus(a.status)).sort(compareFinalizedAttempts);
  const live = attempts.filter((a) => isLiveStatus(a.status)).sort((a, b) => {
    const ta = new Date(a.startedAt).getTime();
    const tb = new Date(b.startedAt).getTime();
    if (ta !== tb) return ta - tb;
    return String(a.attemptId).localeCompare(String(b.attemptId));
  });

  // 个人最佳：只在已结算的 attempt 里按同一排序取第一
  let bestId = null;
  if (viewerUsername) {
    const mine = finalized.filter((a) => a.username === viewerUsername);
    if (mine.length) bestId = mine[0].attemptId;
  }

  const names = [...new Set(attempts.map((a) => a.username))];
  const users = names.length
    ? await db.collection('users').find(
      { username: { $in: names } },
      { projection: { username: 1, displayName: 1, pfp: 1, _id: 0 } }
    ).toArray()
    : [];
  const userMap = new Map(users.map((u) => [u.username, u]));

  // in-progress：只暴露「每题提交数 + 最后一次提交时间」，不暴露状态/对错
  const liveIds = live.map((a) => a.attemptId);
  const liveSubMap = new Map(); // attemptId -> Map(pid -> {count,last})
  if (liveIds.length) {
    try {
      const subRows = await db.collection('submissions').find(
        { virtual: true, virtualAttemptId: { $in: liveIds } },
        { projection: { _id: 0, virtualAttemptId: 1, problemId: 1, timestamp: 1 } }
      ).toArray();
      for (const s of subRows) {
        const aid = String(s.virtualAttemptId);
        const pid = String(s.problemId);
        if (!liveSubMap.has(aid)) liveSubMap.set(aid, new Map());
        const m = liveSubMap.get(aid);
        const cur = m.get(pid) || { count: 0, last: null };
        cur.count++;
        const ts = s.timestamp ? new Date(s.timestamp) : null;
        if (ts && (!cur.last || ts > cur.last)) cur.last = ts;
        m.set(pid, cur);
      }
    } catch (e) { console.error('[virtual] leaderboard live submissions failed:', e && e.message); }
  }

  const row = (a, finalizedRow) => ({
    attemptId: a.attemptId,
    username: a.username,
    displayName: userMap.get(a.username)?.displayName || a.username,
    pfp: userMap.get(a.username)?.pfp || '',
    startedAt: a.startedAt,
    finishedAt: finalizedRow ? a.finishedAt : null,
    endReason: finalizedRow ? a.endReason : null,
    status: a.status,
    pending: !finalizedRow,
    score: finalizedRow ? Number(a.score) || 0 : null,
    solvedCount: finalizedRow ? Number(a.solvedCount) || 0 : null,
    penaltyMs: finalizedRow ? Number(a.penaltyMs) || 0 : null,
    totalProblems: (a.contestSnapshot?.problems || []).length,
    isPersonalBest: !!finalizedRow && a.attemptId === bestId,
    problems: finalizedRow
      ? (a.contestSnapshot?.problems || []).map((sp, i) => {
          const c = (a.certified || []).find((x) => String(x.problemId) === String(sp.problemId));
          return {
            index: i + 1,
            problemId: String(sp.problemId),
            name: sp.problem?.name || '',
            status: c ? c.status : null,
            elapsedMs: c && c.elapsedMs != null ? c.elapsedMs : null,
          };
        })
      : (() => {
          const m = liveSubMap.get(a.attemptId) || new Map();
          return (a.contestSnapshot?.problems || []).map((sp, i) => {
            const v = m.get(String(sp.problemId));
            return {
              index: i + 1,
              problemId: String(sp.problemId),
              name: sp.problem?.name || '',
              submissions: v ? v.count : 0,
              lastSubmitAt: v && v.last ? v.last.toISOString() : null,
            };
          });
        })(),
    ...(finalizedRow ? {} : (() => {
      const m = liveSubMap.get(a.attemptId) || new Map();
      let count = 0; let last = null;
      for (const v of m.values()) { count += v.count; if (v.last && (!last || v.last > last)) last = v.last; }
      return { submissionCount: count, lastSubmitAt: last ? last.toISOString() : null };
    })()),
  });

  return {
    finalized: finalized.map((a) => row(a, true)),
    inProgress: live.map((a) => row(a, false)),
    personalBestAttemptId: bestId,
    totalAttempts: attempts.length,
    finalizedCount: finalized.length,
    inProgressCount: live.length,
  };
}
