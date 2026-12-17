// lib/steps-grading-finalizer.js
//
// 把「模型给出分数」与「把分数落实到账户/提交记录」拆成两个阶段。
// 模型成功后先把结果持久化到步骤批改任务；收尾阶段使用任务文档作为租约，
// 通过确定性 subid、阶段检查点和至多一次的外部副作用标记，允许进程中断后继续收尾，
// 同时避免因写库短暂失败而重新调用模型、重复提交或重复扣费。
import crypto from 'node:crypto';
import { snapM0Score } from './grade-prompt.js';
import {
  updateUserStats, rewardFirstAC, runPostSubmit,
  findActiveContestForProblem, applyContestScore, computeAiCharge,
} from './submission.js';
import { consumeTokens } from './token.js';
import { addAiUsage } from './aiQuota.js';
import { schoolIdOfUser } from './schools.js';
import { isPeakHour } from './pricing.js';
import { encodeStatus } from './submission-status.js';

export const FINALIZE_LOCK_MS = 120_000;

/** 同一 taskId 永远得到同一个 subid；submissions.subid 已有唯一索引，可用于幂等插入。 */
export function stepsSubidForTask(taskId) {
  return 'SGS' + crypto.createHash('sha256').update(String(taskId)).digest('hex').slice(0, 20);
}

/** 计算并保存模型结果。收尾失败后只重试这里之后的步骤，不再改分数、不再调用模型。 */
export async function saveStepsModelResult(db, taskId, payload) {
  const now = new Date();
  const result = payload.result || {};
  const score = Number(result.score);
  if (!Number.isFinite(score)) throw new Error('Invalid model score');
  const update = {
    status: 'done',
    handledBy: 'api',
    usedModel: payload.modelKey,
    result: {
      score,
      comment: String(result.comment || '').slice(0, 3000),
      tokenUsage: Math.round(Number(result.tokenUsage) || 0),
    },
    rawReply: String(payload.rawReply || '').slice(0, 4000),
    elapsedMs: Math.round(Number(payload.elapsedMs) || 0),
    completedAt: now,
    subid: String(payload.subid || stepsSubidForTask(taskId)),
    charge: Math.max(0, Math.round(Number(payload.charge) || 0)),
    peak: !!payload.peak,
    'finalize.status': 'pending',
  };
  const res = await db.collection('steps_grading_tasks').updateOne({ taskId }, { $set: update });
  if (res && res.matchedCount === 0) throw new Error('Grading task disappeared: ' + taskId);
  return update;
}

/** 从模型结果计算应付 Token；同步与轮询最终都只认这一个值。 */
export function computeStepsCharge(result, tokenCost, peak = isPeakHour()) {
  const byUsage = computeAiCharge(result && result.usage);
  const base = byUsage > 0 ? byUsage : tokenCost;
  return { charged: peak ? base * 2 : base, peak: !!peak };
}

function doneResponse(task, fin) {
  const stored = Number(task.result?.score);
  const score = Number.isFinite(Number(fin.finalScore)) ? Number(fin.finalScore) : (Number.isFinite(stored) ? stored : -100);
  return {
    kind: 'done', status: 'done',
    result: { score, comment: String(task.result?.comment || '').slice(0, 3000) },
    subid: task.subid || fin.subid || null,
    tokens: fin.tokens || undefined,
    charged: Number(fin.charged) || 0,
    peak: !!task.peak,
    contestScore: fin.contestScore ?? null,
    warnings: collectWarnings(fin),
  };
}

function collectWarnings(fin) {
  return ['rewardUncertain', 'contestUncertain', 'postSubmitUncertain', 'chargeUncertain', 'aiUsageUncertain']
    .filter(k => fin[k]);
}

function errorText(err) { return String((err && err.message) || err || 'unknown').slice(0, 300); }

/**
 * 幂等收尾：同一任务可以被同步请求或轮询多次调用，但只有租约持有者执行副作用。
 * 提交记录是核心数据，失败时释放租约供下次重试；奖励/竞赛/扣费等外部副作用用
 * started/done 标记做到至多一次，结果不确定时记录 warning 供管理端排查，不会静默重复执行。
 */
export async function finalizeStepsGradingTask(db, taskId, opts = {}) {
  const d = {
    now: () => new Date(), randomId: () => crypto.randomUUID(),
    updateUserStats, rewardFirstAC, runPostSubmit, findActiveContestForProblem, applyContestScore,
    consumeTokens, addAiUsage, schoolIdOfUser, snapM0Score, isPeakHour,
    ...(opts.deps || {}),
  };
  const tasks = db.collection('steps_grading_tasks');
  let task = await tasks.findOne({ taskId });
  if (!task) return { kind: 'missing', status: 'missing' };
  if (task.status !== 'done') return { kind: task.status === 'error' ? 'error' : 'processing', status: task.status || 'unknown' };
  if (task.consumed === true || task.finalizedAt) return doneResponse(task, task.finalize || {});

  const rawScore = Number(task.result?.score);
  if (!Number.isFinite(rawScore) || rawScore === -100) {
    const at = d.now();
    await tasks.updateOne({ taskId, status: 'done' }, { $set: { consumed: true, consumedAt: at, finalizedAt: at, 'finalize.status': 'ai_error' } });
    return { kind: 'done', status: 'done', result: { score: -100, comment: 'AI error' }, subid: null, warnings: [] };
  }

  const lockId = d.randomId();
  const claimedAt = d.now();
  const staleBefore = new Date(claimedAt.getTime() - FINALIZE_LOCK_MS);
  const claim = await tasks.updateOne(
    { taskId, status: 'done', consumed: { $ne: true }, finalizedAt: { $exists: false }, $or: [
      { finalizeLockAt: { $exists: false } }, { finalizeLockAt: null }, { finalizeLockAt: { $lt: staleBefore } },
    ] },
    { $set: { finalizeLock: lockId, finalizeLockAt: claimedAt, 'finalize.status': 'running' } }
  );
  if (!claim || claim.modifiedCount !== 1) {
    task = await tasks.findOne({ taskId });
    if (task && (task.consumed === true || task.finalizedAt)) return doneResponse(task, task.finalize || {});
    return { kind: 'processing', status: 'processing' };
  }

  task = await tasks.findOne({ taskId });
  const fin = { ...(task.finalize || {}) };
  const mark = async (key, value) => {
    const res = await tasks.updateOne({ taskId, finalizeLock: lockId }, { $set: { ['finalize.' + key]: value } });
    if (!res || res.matchedCount !== 1) throw new Error('Finalization lease lost');
    fin[key] = value;
  };

  try {
    const pid = String(task.problemId);
    const username = String(task.username);
    const tokenCost = Math.max(3000, Math.round((Number(task.difficulty) || 1) * 1000));
    if (!Number.isFinite(Number(fin.finalScore))) {
      let score = Math.max(0, Math.min(100, Math.round(rawScore)));
      const m0 = await db.collection('problems').findOne({ id: pid, tags: 'M0' }, { projection: { _id: 1 } });
      if (m0) score = d.snapM0Score(score);
      await mark('finalScore', score);
    }
    const finalScore = fin.finalScore;
    const submissions = db.collection('submissions');

    // 1) 提交记录：确定性 subid + 唯一索引。即使插入成功后进程退出，重试也会找到它。
    if (!fin.submissionDone) {
      let subid = String(task.subid || fin.subid || stepsSubidForTask(taskId));
      let existing = await submissions.findOne({ $or: [{ subid }, { taskId }] }, { projection: { subid: 1 } });
      if (!existing) {
        const schoolId = task.schoolId || await d.schoolIdOfUser(db, username);
        const doc = {
          subid, username, problemId: pid, type: 'steps', timestamp: d.now(),
          status: encodeStatus({ score: finalScore }), comment: String(task.result?.comment || '').slice(0, 3000),
          answer: String(task.steps || ''), markedAt: d.now(), aiGraded: true,
          handledBy: task.handledBy || 'api', usedModel: task.usedModel || null, taskId,
          judgingMs: task.elapsedMs ?? null, tokenUsage: Number(task.result?.tokenUsage) || tokenCost,
          schoolId: schoolId || 'wyk',
        };
        try {
          await submissions.insertOne(doc);
        } catch (err) {
          if (err && err.code === 11000) existing = await submissions.findOne({ subid }, { projection: { subid: 1 } });
          else throw err;
          if (!existing) throw err;
        }
      }
      if (existing && existing.subid && existing.subid !== subid) {
        subid = String(existing.subid);
        await tasks.updateOne({ taskId, finalizeLock: lockId }, { $set: { subid } });
      }
      if (subid !== task.subid) await tasks.updateOne({ taskId, finalizeLock: lockId }, { $set: { subid } });
      await mark('subid', subid);
      await mark('submissionDone', true);
    }
    const subid = String(fin.subid || task.subid || stepsSubidForTask(taskId));

    // 2) 用户状态。是否属于首次 AC 在更新前判定并先落检查点，重试时仍知道应否发奖励。
    if (!fin.statsDone) {
      if (typeof fin.rewardDue !== 'boolean') {
        const stats = await db.collection('userstats').findOne({ username }, { projection: { states: 1 } });
        const alreadyPassed = stats?.states?.[pid] === 'passed';
        await mark('rewardDue', finalScore === 100 && !alreadyPassed);
      }
      await d.updateUserStats(db, username, pid, finalScore === 100);
      await mark('statsDone', true);
    }

    // 3) 首次 AC 奖励：先写 started，再执行；不确定时只告警，不重复发币。
    if (fin.rewardDue && !fin.rewardDone) {
      if (fin.rewardStartedAt) {
        if (!fin.rewardUncertain) { await mark('rewardUncertain', true); console.warn('[steps-grade] reward outcome uncertain for', taskId); }
      } else {
        await mark('rewardStartedAt', d.now().toISOString());
        try {
          const prob = await db.collection('problems').findOne({ id: pid }, { projection: { id: 1, difficulty: 1 } });
          const rewarded = await d.rewardFirstAC(db, { username, rawUsername: username, problem: prob });
          await mark('rewardDone', true);
          await mark('rewardTokens', Number(rewarded) || 0);
        } catch (err) {
          await mark('rewardUncertain', true);
          console.error('[steps-grade] reward failed for', taskId, errorText(err));
        }
      }
    }

    // 4) 竞赛计分：答错会累加 wrongAttempts，同样必须至多执行一次。
    if (!fin.contestChecked) {
      const contest = await d.findActiveContestForProblem(db, username, pid, d.now());
      await mark('contestChecked', true);
      if (contest) {
        await mark('contestStartedAt', d.now().toISOString());
        try {
          const applied = await d.applyContestScore(db, {
            contestId: contest.id, username, problemId: pid, correct: finalScore === 100,
            score: finalScore, isSpecial: !!contest.special, now: d.now(),
          });
          await mark('contestDone', true);
          let contestScore = applied && applied.score != null ? applied.score : null;
          if (contestScore == null) {
            const cr = db.collection('contest_results');
            if (cr && typeof cr.findOne === 'function') {
              const row = await cr.findOne({ contestId: contest.id, username, problemId: pid }, { projection: { score: 1 } });
              contestScore = row && row.score != null ? row.score : null;
            }
          }
          await mark('contestScore', contestScore);
        } catch (err) {
          await mark('contestUncertain', true);
          console.error('[steps-grade] contest update failed for', taskId, errorText(err));
        }
      }
    } else if (fin.contestStartedAt && fin.contestDone === undefined && !fin.contestUncertain) {
      await mark('contestUncertain', true);
    }

    // 5) streak/成就/作业进度：向后兼容地保留原行为；不重复执行。
    if (!fin.postSubmitDone) {
      if (fin.postSubmitStartedAt) {
        if (!fin.postSubmitUncertain) await mark('postSubmitUncertain', true);
      } else {
        await mark('postSubmitStartedAt', d.now().toISOString());
        try {
          await d.runPostSubmit(db, username, { justAC: finalScore === 100, problemId: pid });
          await mark('postSubmitDone', true);
        } catch (err) {
          await mark('postSubmitUncertain', true);
          console.error('[steps-grade] post-submit failed for', taskId, errorText(err));
        }
      }
    }

    // 6) Token 结算：新任务用保存下来的统一金额；旧任务按旧轮询公式补算。
    if (!Number.isFinite(Number(fin.charged))) {
      let charge = Number(task.charge);
      if (!Number.isFinite(charge)) {
        const realUsage = Number(task.result?.tokenUsage) || 0;
        const base = realUsage > 0 ? realUsage : tokenCost;
        charge = d.isPeakHour() ? base * 2 : base;
      }
      await mark('charged', Math.max(0, Math.round(charge)));
    }

    if (!fin.chargeDone) {
      if (fin.chargeStartedAt) {
        if (!fin.chargeUncertain) { await mark('chargeUncertain', true); console.warn('[steps-grade] charge outcome uncertain for', taskId); }
      } else {
        await mark('chargeStartedAt', d.now().toISOString());
        try {
          const tokens = await d.consumeTokens(db, username, fin.charged);
          await mark('tokens', tokens || null);
          await mark('chargeDone', true);
        } catch (err) {
          await mark('chargeUncertain', true);
          console.error('[steps-grade] charge failed for', taskId, errorText(err));
        }
      }
    }

    if (fin.chargeDone && fin.charged > 0 && !fin.aiUsageDone) {
      if (fin.aiUsageStartedAt) {
        if (!fin.aiUsageUncertain) await mark('aiUsageUncertain', true);
      } else {
        await mark('aiUsageStartedAt', d.now().toISOString());
        try {
          await d.addAiUsage(db, username, fin.charged);
          await mark('aiUsageDone', true);
        } catch (err) {
          await mark('aiUsageUncertain', true);
          console.warn('[steps-grade] AI usage accounting failed for', taskId, errorText(err));
        }
      }
    }

    const finishedAt = d.now();
    const finalizeDoc = { ...fin, status: 'done', finishedAt };
    const complete = await tasks.updateOne(
      { taskId, finalizeLock: lockId },
      {
        $set: {
          consumed: true, consumedAt: finishedAt, finalizedAt: finishedAt, subid,
          finalize: finalizeDoc,
          charged: fin.charged, contestScore: fin.contestScore ?? null,
          tokens: fin.tokens || null, rewardTokens: fin.rewardTokens || 0, rewardDue: !!fin.rewardDue,
        },
        $unset: { finalizeLock: '', finalizeLockAt: '' },
      }
    );
    if (!complete || complete.modifiedCount !== 1) {
      const fresh = await tasks.findOne({ taskId });
      if (fresh && (fresh.consumed === true || fresh.finalizedAt)) return doneResponse(fresh, fresh.finalize || {});
      throw new Error('Finalization lease lost before commit');
    }
    const warnings = collectWarnings(fin);
    if (warnings.length) console.warn('[steps-grade] finalized with warnings', taskId, warnings.join(','));
    return { ...doneResponse({ ...task, subid }, fin), warnings };
  } catch (err) {
    const msg = errorText(err);
    try {
      await tasks.updateOne({ taskId, finalizeLock: lockId }, {
        $set: { 'finalize.status': 'pending', 'finalize.lastError': msg, 'finalize.lastErrorAt': d.now() },
        $unset: { finalizeLock: '', finalizeLockAt: '' },
      });
    } catch (releaseErr) { console.error('[steps-grade] failed to release finalize lease', taskId, errorText(releaseErr)); }
    throw err;
  }
}
