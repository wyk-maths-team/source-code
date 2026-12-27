// api/virtual-contest.js —— 学生端 Virtual Participation API
//
// actions:
//   GET  ?action=status                        当前用户是否在虚拟比赛中（前端口令守卫用）
//   GET  ?action=list                          已发布虚拟比赛摘要
//   GET  ?action=page&contestId=               比赛页：定义 + active attempt + 排行榜
//   POST ?action=start  {contestId}            开始/继续（同场重复点击返回当前 active）
//   POST ?action=submit {attemptId,problemId,answer,clientKey?}   只返回 PD
//   GET  ?action=attempt&attemptId=            自己的 attempt 详情（结算后含真实状态）
//   POST ?action=finish {attemptId}            结算（幂等）
//   GET  ?action=leaderboard&contestId=        全部 attempt（含空盘 / active pending 行）

import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { wrapHandler } from '../lib/errors.js';
import { generateSubid } from '../lib/submission.js';
import { statusOf } from '../lib/submission-status.js';
import {
  VIRTUAL_GRACE_MS,
  VIRTUAL_ANSWER_MAX_LEN,
  isAdminRole,
  isFinalizedStatus,
  ensureVirtualIndexes,
  getVirtualContest,
  getLiveAttempt,
  finalizeAttempt,
  waitForAttemptSettled,
  validateVirtualProblems,
  buildAttemptId,
  buildSnapshotProblems,
  serializeAttempt,
  sanitizeSnapshotProblem,
  getLeaderboardData,
  effectiveSubmitTime,
} from '../lib/virtual-contest.js';
import { virtualLockedPayload } from '../lib/virtual-lock.js';

function unwrap(result) {
  if (!result) return null;
  return Object.prototype.hasOwnProperty.call(result, 'value') ? result.value : result;
}

// 提交配额（每用户，内存固定窗口）。applyRateLimit 另有 IP 级默认闸门。
const SUBMIT_MAX_PER_MIN = 30;
const _quota = new Map();
function consumeSubmitQuota(username) {
  const now = Date.now();
  let rec = _quota.get(username);
  if (!rec || now - rec.start > 60_000) { rec = { count: 0, start: now }; _quota.set(username, rec); }
  if (rec.count >= SUBMIT_MAX_PER_MIN) {
    return { ok: false, retryAfter: Math.max(1, Math.ceil((rec.start + 60_000 - now) / 1000)) };
  }
  rec.count += 1;
  if (_quota.size > 5000) {
    for (const [k, v] of _quota) if (now - v.start > 120_000) _quota.delete(k);
  }
  return { ok: true };
}

function serializeSubmissionForOwner(sub, { pendingOnly }) {
  if (pendingOnly) {
    return {
      subid: sub.subid,
      problemId: sub.problemId,
      answer: sub.answer || '',
      timestamp: sub.timestamp,
      elapsedMs: sub.virtualElapsedMs ?? null,
      status: 'PD',
      pending: true,
    };
  }
  return {
    subid: sub.subid,
    problemId: sub.problemId,
    answer: sub.answer || '',
    timestamp: sub.timestamp,
    elapsedMs: sub.virtualElapsedMs ?? null,
    status: statusOf(sub),
    comment: sub.comment || '',
  };
}

async function submissionsOf(db, attemptId) {
  return db.collection('submissions').find(
    { virtual: true, virtualAttemptId: attemptId },
    { projection: { subid: 1, problemId: 1, answer: 1, timestamp: 1, status: 1, comment: 1, virtualElapsedMs: 1, virtualSeq: 1, _id: 0 } }
  ).sort({ virtualSeq: 1, timestamp: 1 }).toArray();
}

function publicContest(contest) {
  return {
    id: contest.id,
    name: contest.name || '',
    description: contest.description || '',
    duration: Number(contest.duration) || 0,
    published: contest.published === true,
    createdAt: contest.createdAt || null,
    updatedAt: contest.updatedAt || null,
    problemCount: Array.isArray(contest.problems) ? contest.problems.length : 0,
  };
}

async function handler(req, res) {
  if (!(await applyRateLimit(req, res))) return;

  const decoded = await verifyToken(req);
  if (!decoded) return res.status(401).json({ success: false, message: 'Unauthorized' });
  if (!['student', 'admin', 'root'].includes(decoded.role)) {
    return res.status(403).json({ success: false, message: 'Only active users can use virtual contests' });
  }
  const db = await connectToDatabase();
  await ensureVirtualIndexes(db);

  const username = decoded.username;
  const isAdmin = isAdminRole(decoded.role);
  const action = String(req.query.action || (req.body && req.body.action) || '').toLowerCase();
  const now = new Date();
  const serverNow = now;

  // ── status ──
  if (action === 'status') {
    const live = await getLiveAttempt(db, username, now);
    let subids = [];
    if (live) {
      const rows = await db.collection('submissions').find(
        { virtual: true, virtualAttemptId: live.attemptId },
        { projection: { subid: 1, _id: 0 } }
      ).limit(500).toArray();
      subids = rows.map((r) => r.subid);
    }
    return res.status(200).json({
      success: true,
      role: decoded.role,
      active: live ? {
        attemptId: live.attemptId,
        contestId: live.contestId,
        contestName: live.contestSnapshot?.name || '',
        status: live.status,
        startedAt: live.startedAt,
        deadlineAt: live.deadlineAt,
        remainingMs: live.status === 'active'
          ? Math.max(0, new Date(live.deadlineAt).getTime() - now.getTime()) : 0,
        snapshotProblemIds: (live.contestSnapshot?.problems || []).map((p) => String(p.problemId)),
        subids,
      } : null,
      serverNow,
    });
  }

  // ── list ──
  if (action === 'list') {
    const contests = await db.collection('virtual_contests')
      .find({ published: true }, { projection: { id: 1, name: 1, description: 1, duration: 1, problems: 1, published: 1, createdAt: 1, updatedAt: 1 } })
      .sort({ id: -1 }).limit(200).toArray();
    const live = await getLiveAttempt(db, username, now);
    return res.status(200).json({
      success: true,
      contests: contests.map(publicContest),
      active: live ? { attemptId: live.attemptId, contestId: live.contestId, status: live.status } : null,
      serverNow,
    });
  }

  // ── leaderboard ──
  if (action === 'leaderboard') {
    const contestId = Number(req.query.contestId);
    if (!Number.isFinite(contestId)) return res.status(400).json({ success: false, message: 'Invalid contestId' });
    const contest = await getVirtualContest(db, contestId);
    if (!contest || (!contest.published && !isAdmin)) {
      return res.status(404).json({ success: false, message: 'Virtual contest not found' });
    }
    const data = await getLeaderboardData(db, contestId, username);
    return res.status(200).json({
      success: true,
      contestId,
      contest: {
        id: contest.id,
        name: contest.name || '',
        duration: Number(contest.duration) || 0,
        problemCount: (contest.problems || []).length,
        published: contest.published === true,
      },
      ...data,
      serverNow,
    });
  }

  // ── page ──
  if (action === 'page') {
    if (req.method !== 'GET') return res.status(405).json({ success: false, message: 'Method not allowed' });
    const contestId = Number(req.query.contestId);
    if (!Number.isFinite(contestId)) return res.status(400).json({ success: false, message: 'Invalid contestId' });
    const contest = await getVirtualContest(db, contestId);
    if (!contest || (!contest.published && !isAdmin)) {
      return res.status(404).json({ success: false, message: 'Virtual contest not found' });
    }

    const live = await getLiveAttempt(db, username, now);
    if (live && live.contestId !== contestId && !isAdmin) {
      return res.status(403).json({
        ...virtualLockedPayload({ attempt: live }),
        message: 'You are in another virtual contest attempt. Finish it first.',
      });
    }
    const activeHere = live && live.contestId === contestId ? live : null;

    let problems;
    if (activeHere) {
      problems = (activeHere.contestSnapshot?.problems || []).map((p, i) => sanitizeSnapshotProblem(p, i + 1));
    } else {
      // 未开始时只给题号 + 题名，不展示题面（开始后才冻结 snapshot 并内嵌题面）
      const ids = (contest.problems || []).map((p) => String(p.problemId));
      const docs = ids.length
        ? await db.collection('problems').find({ id: { $in: ids } }, { projection: { id: 1, name: 1, difficulty: 1, tags: 1, _id: 0 } }).toArray()
        : [];
      const map = new Map(docs.map((d) => [String(d.id), d]));
      problems = (contest.problems || []).map((p, i) => ({
        index: i + 1,
        problemId: String(p.problemId),
        evalType: p.evalType || 'numeric',
        name: map.get(String(p.problemId))?.name || '',
        difficulty: Number(map.get(String(p.problemId))?.difficulty) || 0,
        tags: map.get(String(p.problemId))?.tags || [],
        statement: '',
      }));
    }

    const own = await db.collection('virtual_attempts')
      .find({ contestId, username }, { projection: { _id: 0 } })
      .sort({ startedAt: -1 }).limit(200).toArray();
    const myAttempts = own.map((a) => serializeAttempt(a, { includeProblems: false, now }));

    const leaderboard = await getLeaderboardData(db, contestId, username);
    const validation = isAdmin ? await validateVirtualProblems(db, contest.problems) : null;

    return res.status(200).json({
      success: true,
      contest: {
        ...publicContest(contest),
        problems,
        ...(validation ? { validation: { ok: validation.ok, results: validation.results, errors: validation.errors } } : {}),
      },
      attempt: activeHere ? serializeAttempt(activeHere, { includeProblems: true, now }) : null,
      myAttempts,
      leaderboard,
      serverNow,
    });
  }

  // ── start ──
  if (action === 'start') {
    if (req.method !== 'POST') return res.status(405).json({ success: false, message: 'Method not allowed' });
    const contestId = Number(req.body && req.body.contestId);
    if (!Number.isFinite(contestId)) return res.status(400).json({ success: false, message: 'Invalid contestId' });
    const contest = await getVirtualContest(db, contestId);
    if (!contest || !contest.published) {
      return res.status(404).json({ success: false, message: 'Virtual contest not found or not published' });
    }
    const duration = Number(contest.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
      return res.status(400).json({ success: false, message: 'Invalid contest duration' });
    }
    const validation = await validateVirtualProblems(db, contest.problems);
    if (!validation.ok) {
      return res.status(400).json({
        success: false, code: 'INVALID_VIRTUAL_CONTEST',
        message: 'This virtual contest has invalid problems and cannot be started',
        validation: { ok: false, results: validation.results, errors: validation.errors },
      });
    }
    if (isAdmin && !contest.published) {
      return res.status(404).json({ success: false, message: 'Virtual contest not found or not published' });
    }

    // 先结算已过期 / 崩溃的旧 attempt
    let live = await getLiveAttempt(db, username, now);
    if (live) {
      if (live.contestId === contestId && live.status === 'active') {
        return res.status(200).json({
          success: true, resumed: true,
          attempt: serializeAttempt(live, { includeProblems: true, now }),
          serverNow,
        });
      }
      if (live.status === 'finishing') {
        const settled = await waitForAttemptSettled(db, live.attemptId, { timeoutMs: 12_000 });
        if (settled && settled.status === 'active') {
          // 极少数：认领后失败又回滚？重新读取
          live = settled;
        } else if (settled && isFinalizedStatus(settled.status)) {
          live = null;
        }
      }
      if (live) {
        if (live.contestId === contestId && live.status === 'active') {
          return res.status(200).json({
            success: true, resumed: true,
            attempt: serializeAttempt(live, { includeProblems: true, now }),
            serverNow,
          });
        }
        return res.status(409).json({
          success: false,
          code: 'ACTIVE_ATTEMPT',
          message: 'You already have an active virtual contest attempt. Finish it first.',
          activeAttemptId: live.attemptId,
          activeContestId: live.contestId,
          attemptId: live.attemptId,
          contestId: live.contestId,
        });
      }
    }

    const ids = validation.problems.map((p) => p.problemId);
    const docs = await db.collection('problems').find({ id: { $in: ids } }).toArray();
    const docsById = new Map(docs.map((d) => [String(d.id), d]));
    // 校验与拉取之间题库若被改动，宁可拒绝也不冻结坏数据
    for (const p of validation.problems) {
      if (!docsById.get(p.problemId)) {
        return res.status(400).json({ success: false, code: 'INVALID_VIRTUAL_CONTEST', message: 'A problem disappeared from the bank; cannot start' });
      }
    }
    const snapshotProblems = buildSnapshotProblems(validation.problems, docsById);

    const startedAt = new Date();
    const deadlineAt = new Date(startedAt.getTime() + duration * 60_000);
    const attemptNumber = (await db.collection('virtual_attempts').countDocuments({ username, contestId })) + 1;
    const doc = {
      attemptId: buildAttemptId(),
      contestId,
      username,
      attemptNumber,
      activeKey: username,
      contestSnapshot: {
        id: contest.id,
        name: contest.name || '',
        description: contest.description || '',
        duration,
        problems: snapshotProblems,
        capturedAt: startedAt,
      },
      status: 'active',
      startedAt,
      deadlineAt,
      finishedAt: null,
      endReason: null,
      score: 0,
      solvedCount: 0,
      penaltyMs: 0,
      submissionCount: 0,
      certified: [],
      submissionSeq: 0,
      createdAt: startedAt,
      updatedAt: startedAt,
    };
    try {
      await db.collection('virtual_attempts').insertOne(doc);
    } catch (e) {
      if (e && e.code === 11000) {
        const existing = await getLiveAttempt(db, username, new Date());
        if (existing && existing.contestId === contestId && existing.status === 'active') {
          return res.status(200).json({
            success: true, resumed: true,
            attempt: serializeAttempt(existing, { includeProblems: true, now: new Date() }),
            serverNow: new Date(),
          });
        }
        if (existing) {
          return res.status(409).json({
            success: false, code: 'ACTIVE_ATTEMPT',
            message: 'You already have an active virtual contest attempt. Finish it first.',
            activeAttemptId: existing.attemptId,
            activeContestId: existing.contestId,
            attemptId: existing.attemptId,
            contestId: existing.contestId,
          });
        }
        return res.status(409).json({ success: false, message: 'Could not start attempt, please retry' });
      }
      throw e;
    }

    return res.status(200).json({
      success: true, resumed: false,
      attempt: serializeAttempt(doc, { includeProblems: true, now: startedAt }),
      serverNow: startedAt,
    });
  }

  // ── submit ──
  if (action === 'submit') {
    if (req.method !== 'POST') return res.status(405).json({ success: false, message: 'Method not allowed' });
    const body = (req.body && typeof req.body === 'object') ? req.body : {};
    const attemptId = typeof body.attemptId === 'string' ? body.attemptId.trim() : '';
    const problemId = typeof body.problemId === 'string' ? body.problemId.trim() : '';
    const answer = body.answer;
    if (!attemptId) return res.status(400).json({ success: false, message: 'Missing attemptId' });
    if (!problemId) return res.status(400).json({ success: false, message: 'Missing problemId' });
    if (typeof answer !== 'string') return res.status(400).json({ success: false, message: 'Answer must be text' });
    if (answer.length > VIRTUAL_ANSWER_MAX_LEN) {
      return res.status(400).json({ success: false, message: 'Answer length exceeds ' + VIRTUAL_ANSWER_MAX_LEN });
    }
    if (!answer.trim()) return res.status(400).json({ success: false, message: 'Empty answer' });
    let clientKey = '';
    if (body.clientKey !== undefined && body.clientKey !== null) {
      clientKey = String(body.clientKey).trim().slice(0, 128);
    }

    const quota = consumeSubmitQuota(username);
    if (!quota.ok) {
      res.setHeader('Retry-After', String(quota.retryAfter));
      return res.status(429).json({
        success: false, code: 'RATE_LIMITED',
        message: 'Too many virtual submissions. Please wait ' + quota.retryAfter + 's.',
        retryAfter: quota.retryAfter,
      });
    }

    const col = db.collection('virtual_attempts');
    const subsCol = db.collection('submissions');
    const attempt = await col.findOne({ attemptId });
    if (!attempt) return res.status(404).json({ success: false, message: 'Attempt not found' });
    if (attempt.username !== username) {
      return res.status(403).json({ success: false, message: 'This attempt belongs to another user' });
    }
    const snap = (attempt.contestSnapshot?.problems || []).find((p) => String(p.problemId) === problemId);
    if (!snap) return res.status(400).json({ success: false, message: 'Problem is not part of this attempt' });
    if ((snap.evalType || 'numeric') !== 'numeric') {
      return res.status(400).json({ success: false, message: 'Only pure-text numeric problems are supported' });
    }

    const nowSub = new Date();
    const deadlineMs = new Date(attempt.deadlineAt).getTime();
    if (attempt.status === 'active' && nowSub.getTime() > deadlineMs + VIRTUAL_GRACE_MS) {
      await finalizeAttempt(db, attemptId, { reason: 'timeout', now: nowSub });
      return res.status(409).json({ success: false, code: 'EXPIRED', message: 'Time is up. This attempt has been finalized.' });
    }
    if (attempt.status !== 'active') {
      // finishing 也拒绝；已结算则明确告知
      return res.status(409).json({
        success: false,
        code: isFinalizedStatus(attempt.status) ? 'ATTEMPT_ENDED' : 'ATTEMPT_ENDING',
        message: isFinalizedStatus(attempt.status) ? 'This attempt has already ended' : 'This attempt is being finalized',
      });
    }

    // 幂等：相同 clientKey 直接返回已有 PD 提交
    if (clientKey) {
      const existing = await subsCol.findOne(
        { virtualAttemptId: attemptId, virtualSubmissionKey: clientKey },
        { projection: { subid: 1, status: 1, _id: 0 } }
      );
      if (existing) {
        return res.status(200).json({
          success: true, subid: existing.subid, status: 'PD', pending: true,
          deduplicated: true, serverNow: new Date(),
        });
      }
    }

    // 原子序号：只有 active 且 activeKey 仍属于本用户时才能拿到
    const seqDoc = unwrap(await col.findOneAndUpdate(
      { attemptId, username, status: 'active', activeKey: username },
      { $inc: { submissionSeq: 1 } },
      { returnDocument: 'after', projection: { submissionSeq: 1 } }
    ));
    if (!seqDoc) {
      const latest = await col.findOne({ attemptId }, { projection: { status: 1 } });
      return res.status(409).json({
        success: false,
        code: latest && isFinalizedStatus(latest.status) ? 'ATTEMPT_ENDED' : 'ATTEMPT_ENDING',
        message: 'This attempt is no longer accepting submissions',
      });
    }

    const receivedAt = new Date();
    const submitTime = effectiveSubmitTime(receivedAt, attempt.deadlineAt);
    const submissionData = {
      username,
      problemId,
      type: 'text',
      timestamp: submitTime,
      comment: '',
      subid: generateSubid(),
      answer,
      image: '',
      schoolId: decoded.schoolId || 'wyk',
      status: 'PD',
      virtual: true,
      virtualContestId: attempt.contestId,
      virtualAttemptId: attemptId,
      virtualElapsedMs: Math.max(0, submitTime.getTime() - new Date(attempt.startedAt).getTime()),
      virtualSeq: seqDoc.submissionSeq,
      virtualReceivedAt: receivedAt,
    };
    if (clientKey) submissionData.virtualSubmissionKey = clientKey;

    try {
      await subsCol.insertOne(submissionData);
    } catch (e) {
      if (e && e.code === 11000 && clientKey) {
        const existing = await subsCol.findOne(
          { virtualAttemptId: attemptId, virtualSubmissionKey: clientKey },
          { projection: { subid: 1, _id: 0 } }
        );
        if (existing) {
          return res.status(200).json({
            success: true, subid: existing.subid, status: 'PD', pending: true,
            deduplicated: true, serverNow: new Date(),
          });
        }
      }
      throw e;
    }

    // 绝不返回对错 / 分数 / comment / 真实 status
    return res.status(200).json({
      success: true,
      subid: submissionData.subid,
      status: 'PD',
      pending: true,
      problemId,
      attemptId,
      receivedAt: submitTime,
      serverNow: new Date(),
    });
  }

  // ── attempt ──
  if (action === 'attempt') {
    if (req.method !== 'GET') return res.status(405).json({ success: false, message: 'Method not allowed' });
    const attemptId = String(req.query.attemptId || '').trim();
    if (!attemptId) return res.status(400).json({ success: false, message: 'Missing attemptId' });
    const attempt = await db.collection('virtual_attempts').findOne({ attemptId });
    if (!attempt) return res.status(404).json({ success: false, message: 'Attempt not found' });
    if (attempt.username !== username && !isAdmin) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    // 如果已过期但还没结算，先结算
    let cur = attempt;
    if (cur.status === 'active' && new Date().getTime() > new Date(cur.deadlineAt).getTime() + VIRTUAL_GRACE_MS) {
      await finalizeAttempt(db, attemptId, { reason: 'timeout', now: new Date() });
      cur = await db.collection('virtual_attempts').findOne({ attemptId });
    }
    const finalized = isFinalizedStatus(cur.status);
    const subs = await submissionsOf(db, attemptId);
    return res.status(200).json({
      success: true,
      attempt: serializeAttempt(cur, { includeProblems: true, now: new Date() }),
      submissions: subs.map((s) => serializeSubmissionForOwner(s, { pendingOnly: !finalized })),
      serverNow: new Date(),
    });
  }

  // ── finish ──
  if (action === 'finish') {
    if (req.method !== 'POST') return res.status(405).json({ success: false, message: 'Method not allowed' });
    const attemptId = String((req.body && req.body.attemptId) || '').trim();
    if (!attemptId) return res.status(400).json({ success: false, message: 'Missing attemptId' });
    const attempt = await db.collection('virtual_attempts').findOne({ attemptId });
    if (!attempt) return res.status(404).json({ success: false, message: 'Attempt not found' });
    if (attempt.username !== username && !isAdmin) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    let result;
    let already = false;
    if (isFinalizedStatus(attempt.status)) {
      result = attempt;
      already = true;
    } else {
      result = await finalizeAttempt(db, attemptId, { reason: 'student', now: new Date() });
      if (result && result.status === 'finishing') {
        result = await waitForAttemptSettled(db, attemptId, { timeoutMs: 15_000 });
      }
    }
    if (!result) return res.status(404).json({ success: false, message: 'Attempt not found' });
    if (result.status === 'finishing') {
      return res.status(202).json({
        success: true, pending: true, message: 'Finalizing, please query again shortly',
        attempt: serializeAttempt(result, { includeProblems: false }),
      });
    }
    const subs = await submissionsOf(db, attemptId);
    return res.status(200).json({
      success: true,
      already,
      attempt: serializeAttempt(result, { includeProblems: true, now: new Date() }),
      submissions: subs.map((s) => serializeSubmissionForOwner(s, { pendingOnly: false })),
      serverNow: new Date(),
    });
  }

  return res.status(400).json({ success: false, message: 'Unknown action' });
}

export default wrapHandler(handler);
