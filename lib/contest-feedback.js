// lib/contest-feedback.js —— 普通竞赛的 no-feedback 模式
//
// 管理员可以按竞赛开启 noFeedback：
//   · 竞赛进行中提交只存 PD，不判题、不计 contest_results、不更新 userstats / 奖励；
//   · 竞赛结束后统一结算：重判 PD 提交，按提交时间顺序补上竞赛分、做题状态、奖励与提交后钩子。
// 思路与 lib/virtual-contest.js 的「先 PD、后结算」一致，只是挂在正式 contests 上。
import {
  judge,
  applyContestScore,
  updateUserStats,
  rewardFirstAC,
  runPostSubmit,
} from './submission.js';
import { encodeStatus, parseStatus } from './submission-status.js';

export const NO_FEEDBACK_FINALIZE_STALE_MS = 30_000;

function unwrap(result) {
  if (!result) return null;
  return Object.prototype.hasOwnProperty.call(result, 'value') ? result.value : result;
}

export function contestEndMs(contest) {
  const start = new Date(contest?.startTime).getTime();
  if (!Number.isFinite(start)) return null;
  return start + (Number(contest?.duration) || 0) * 60_000;
}

/**
 * no-feedback 竞赛的题目只能是纯文本自动判分的数值题（与虚拟比赛同样的限制）。
 * 返回 null 表示通过，否则返回给人看的错误信息。
 */
export async function validateNoFeedbackProblems(db, rawProblems) {
  const list = Array.isArray(rawProblems) ? rawProblems : [];
  const normalized = [];
  for (const item of list) {
    let id = '';
    let evalType = 'numeric';
    if (typeof item === 'object' && item) {
      id = String(item.problemId || item.id || '').trim();
      evalType = String(item.evalType || 'numeric').trim() || 'numeric';
    } else {
      id = String(item ?? '').trim();
    }
    if (!id) return 'No-feedback contest: empty problem id';
    normalized.push({ id, evalType });
  }
  if (!normalized.length) return null;

  const { validateProblemDoc } = await import('./virtual-contest.js');
  const ids = normalized.map((x) => x.id);
  const docs = await db.collection('problems')
    .find({ id: { $in: ids } })
    .toArray();
  const map = new Map(docs.map((p) => [String(p.id), p]));
  for (const { id, evalType } of normalized) {
    const problem = map.get(id);
    const v = validateProblemDoc(problem, evalType);
    if (!v.ok) {
      return 'No-feedback contest: problem ' + id + ' is not supported (' + v.reason + ')';
    }
  }
  return null;
}

async function waitForFinalize(db, id, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  const contests = db.collection('contests');
  while (Date.now() < deadline) {
    const cur = await contests.findOne({ id });
    if (!cur) return null;
    if (cur.noFeedbackFinalizedAt) return cur;
    const started = cur.noFeedbackFinalizeStartedAt ? new Date(cur.noFeedbackFinalizeStartedAt).getTime() : 0;
    if (!started || Date.now() - started > NO_FEEDBACK_FINALIZE_STALE_MS) return cur;
    await new Promise((r) => setTimeout(r, 200));
  }
  return contests.findOne({ id });
}

/**
 * 结算一个已结束的 no-feedback 竞赛（幂等）。
 * 1. CAS 认领（noFeedbackFinalizeStartedAt，崩溃超过 stale 后可重入）
 * 2. 逐条重判仍为 PD 的提交，写回 status/comment
 * 3. 按提交时间顺序补上 applyContestScore（wrongAttempts 惩罚、special 锁定）
 * 4. AC 的提交补 updateUserStats / rewardFirstAC；每条补 runPostSubmit（均有 applied 标记）
 * 5. 写 noFeedbackFinalizedAt
 */
export async function finalizeNoFeedbackContest(db, contestId, { now = new Date() } = {}) {
  const id = Number(contestId);
  if (!Number.isFinite(id)) return null;
  const contests = db.collection('contests');
  let contest = await contests.findOne({ id });
  if (!contest || contest.noFeedback !== true) return contest;
  const endMs = contestEndMs(contest);
  if (endMs == null || now.getTime() < endMs) return contest;
  if (contest.noFeedbackFinalizedAt) return contest;

  const staleBefore = new Date(now.getTime() - NO_FEEDBACK_FINALIZE_STALE_MS);
  const claimed = unwrap(await contests.findOneAndUpdate(
    {
      id,
      noFeedback: true,
      noFeedbackFinalizedAt: { $exists: false },
      $or: [
        { noFeedbackFinalizeStartedAt: { $exists: false } },
        { noFeedbackFinalizeStartedAt: null },
        { noFeedbackFinalizeStartedAt: { $lt: staleBefore } },
      ],
    },
    { $set: { noFeedbackFinalizeStartedAt: now } },
    { returnDocument: 'after' }
  ));
  if (!claimed) {
    // 另一个请求在结算：等它完成，别把半成品结果给用户
    return waitForFinalize(db, id);
  }
  contest = claimed;

  const subsCol = db.collection('submissions');
  const problemsCol = db.collection('problems');
  const problemCache = new Map();

  try {
    // 多跑几轮，覆盖与结算并发的最后时刻提交（正常应在认领前都已落库）
    for (let pass = 0; pass < 5; pass++) {
      const subs = await subsCol.find({
        contestId: id,
        type: 'text',
        $or: [
          { status: 'PD' },
          { noFeedbackScoreApplied: { $ne: true } },
          { noFeedbackStatsApplied: { $ne: true } },
          { noFeedbackPostSubmitApplied: { $ne: true } },
        ],
      }).sort({ timestamp: 1, _id: 1 }).toArray();
      // 用服务器收到提交的时间排序（客户端 timestamp 可被回拨），
      // 同毫秒再按 _id 排。
      subs.sort((a, b) => {
        const ta = new Date(a.noFeedbackReceivedAt || a.timestamp || 0).getTime() || 0;
        const tb = new Date(b.noFeedbackReceivedAt || b.timestamp || 0).getTime() || 0;
        if (ta !== tb) return ta - tb;
        return String(a._id).localeCompare(String(b._id));
      });
      if (!subs.length) break;

      for (const sub of subs) {
        let cur = sub;

        if (String(cur.status || '').toUpperCase() === 'PD') {
          const pid = String(cur.problemId);
          let problem = problemCache.get(pid);
          if (problem === undefined) {
            problem = await problemsCol.findOne({ id: pid });
            problemCache.set(pid, problem || null);
          }
          let jr;
          try {
            if (!problem) throw new Error('Problem missing');
            jr = await judge({ problem, answer: cur.answer });
          } catch (e) {
            console.error('[contest-feedback] judge failed for', sub.subid, e && e.message);
            jr = { correct: false, systemError: true, score: 0, comment: '' };
          }
          const st = encodeStatus({ score: jr.score, correct: jr.correct, systemError: jr.systemError });
          const upd = unwrap(await subsCol.findOneAndUpdate(
            { _id: cur._id, status: 'PD' },
            { $set: { status: st, comment: jr.comment || '', noFeedbackJudgedAt: now } },
            { returnDocument: 'after' }
          ));
          cur = upd || await subsCol.findOne({ _id: cur._id });
          if (!cur || String(cur.status || '').toUpperCase() === 'PD') continue;
        }

        if (!cur.noFeedbackScoreApplied) {
          if (contest.noFeedback === true) {
            const parsed = parseStatus(cur.status);
            if (!parsed.systemError && !parsed.lost && !parsed.pending) {
              try {
                const at = cur.noFeedbackReceivedAt ? new Date(cur.noFeedbackReceivedAt) : (cur.timestamp ? new Date(cur.timestamp) : now);
                await applyContestScore(db, {
                  contestId: id,
                  username: cur.username,
                  problemId: String(cur.problemId),
                  correct: !!parsed.correct,
                  score: parsed.score,
                  isSpecial: !!contest.special,
                  now: Number.isFinite(at.getTime()) ? at : now,
                });
              } catch (e) {
                console.error('[contest-feedback] contest score failed:', e && e.message);
              }
            }
          }
          await subsCol.updateOne(
            { _id: cur._id, noFeedbackScoreApplied: { $ne: true } },
            { $set: { noFeedbackScoreApplied: true } }
          );
        }

        if (!cur.noFeedbackStatsApplied) {
          try {
            const parsed = parseStatus(cur.status);
            if (parsed.correct) {
              const isFirstAC = await updateUserStats(db, cur.username, String(cur.problemId), true);
              if (isFirstAC) {
                const pid = String(cur.problemId);
                let problem = problemCache.get(pid);
                if (!problem && !problemCache.has(pid)) {
                  problem = await problemsCol.findOne({ id: pid });
                  problemCache.set(pid, problem || null);
                }
                await rewardFirstAC(db, {
                  username: cur.username,
                  rawUsername: cur.submittedBy || cur.username,
                  problem,
                });
              }
            }
          } catch (e) {
            console.error('[contest-feedback] stats update failed:', e && e.message);
          }
          await subsCol.updateOne(
            { _id: cur._id, noFeedbackStatsApplied: { $ne: true } },
            { $set: { noFeedbackStatsApplied: true } }
          );
        }

        if (!cur.noFeedbackPostSubmitApplied) {
          try {
            const parsed = parseStatus(cur.status);
            if (!parsed.systemError) {
              await runPostSubmit(db, cur.submittedBy || cur.username, {
                justAC: !!parsed.correct,
                problemId: String(cur.problemId),
              });
            }
          } catch (e) {
            console.error('[contest-feedback] post-submit failed:', e && e.message);
          }
          await subsCol.updateOne(
            { _id: cur._id, noFeedbackPostSubmitApplied: { $ne: true } },
            { $set: { noFeedbackPostSubmitApplied: true } }
          );
        }
      }
    }

    await contests.updateOne(
      { id, noFeedbackFinalizeStartedAt: now },
      {
        $set: { noFeedbackFinalizedAt: new Date() },
        $unset: { noFeedbackFinalizeStartedAt: '' },
      }
    );
  } catch (e) {
    console.error('[contest-feedback] finalize failed:', e && e.message);
    // 保留 noFeedbackFinalizeStartedAt，过期后可重入
  }
  return contests.findOne({ id });
}
