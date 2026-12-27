// api/submissions.js
import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { ObjectId } from 'mongodb';
import { wrapHandler } from '../lib/errors.js';
import { auditLog } from '../lib/audit.js';
import {
  normalizeSchoolId, DEFAULT_SCHOOL_ID,
  canManageMember, canViewMemberData, listSchoolUsernames, findSchoolMember,
} from '../lib/schools.js';
import { statusOf, labelOf, statusFilter, parseStatus, encodeStatus } from '../lib/submission-status.js';
//  移除 executeCustomLogic 死函數（原使用 vm，但 import 被註釋 → 一旦被呼叫就 ReferenceError）

// =============== 快取 ===============
let _publicIdsCache = { ids: null, expireAt: 0 };
async function getPublicProblemIds(db) {
  const now = Date.now();
  if (_publicIdsCache.ids && _publicIdsCache.expireAt > now) return _publicIdsCache.ids;
  const publicProblems = await db.collection('problems')
    .find({ public: true }, { projection: { id: 1, _id: 0 } })
    .toArray();
  _publicIdsCache.ids = new Set(publicProblems.map(p => String(p.id)));
  _publicIdsCache.expireAt = now + 300_000;
  return _publicIdsCache.ids;
}

// =============== 共用 ===============
function isAdminUser(user) {
  return !!user && (user.role === 'admin' || user.role === 'root');
}

/** 学校隔离：管理员只能读本校学生的数据；root 不受限。 */
async function canReadOwner(db, decoded, username) {
  if (decoded.role === 'root') return true;
  if (decoded.role !== 'admin') return false;
  const owner = await findSchoolMember(db, username);
  return canViewMemberData(decoded, owner);
}

/** 学校隔离：管理员只能改写/删除本校学生的数据；root 不受限。 */
async function canWriteOwner(db, decoded, username) {
  if (decoded.role === 'root') return true;
  if (decoded.role !== 'admin') return false;
  const owner = await findSchoolMember(db, username);
  return canManageMember(decoded, owner);
}

function buildProblemIdFilter(rawIds) {
  const out = [];
  for (const id of rawIds) {
    const s = String(id);
    out.push(s);
    const n = Number(s);
    if (!isNaN(n)) out.push(n);
  }
  return out;
}

// 状态只从 submissions.status 读，格式见 lib/submission-status.js。
// 这里返回原始值（AC / PS60 / ...），前端用 SubStatus 转成文案和颜色。
function deriveStatus(s) {
  if (!s) return 'WA';
  return statusOf(s);
}

function buildStatusFilter(status) {
  // 全部走 status 字段，规则集中在 lib/submission-status.js
  if (status === 'pending') {
    return { $or: [{ type: 'image', status: { $exists: false } }, { status: 'PD' }] };
  }
  return statusFilter(status);
}

/**
 * 时间区间过滤 —— 就地往 filter 上挂 timestamp 条件。
 *
 * 为什么参数是 ISO 字符串：
 *   前端 <input type="datetime-local"> 给出的值是 "2026-10-26T10:00"，
 *   不带时区。Node 会按**服务器本地时区**解析它 —— 而 Vercel 跑在 UTC，
 *   于是用户选的"早上10点"会变成 UTC 10 点，比香港时间差 8 小时。
 *   所以前端统一转成 toISOString() 再传过来。
 *
 * 非法值直接忽略（不报错），否则一个坏参数会让整个列表 500。
 */
function applyTimeRange(filter, starttime, endtime) {
  const parse = (v) => {
    if (!v) return null;
    const d = new Date(String(v));
    return Number.isNaN(d.getTime()) ? null : d;
  };

  const start = parse(starttime);
  const end = parse(endtime);
  if (!start && !end) return;

  filter.timestamp = {};
  if (start) filter.timestamp.$gte = start;
  if (end) filter.timestamp.$lte = end;
}

async function buildHeader(db, problemId, username) {
  const header = {};
  const tasks = [];

  if (problemId) {
    tasks.push(
      db.collection('problems')
        .findOne({ id: String(problemId) }, { projection: { id: 1, name: 1, difficulty: 1, _id: 0 } })
        .then(p => { if (p) header.problem = p; })
        .catch(() => {})
    );
  }
  if (username) {
    tasks.push(
      db.collection('users')
        .findOne(
          { username },
          { projection: { username: 1, displayName: 1, realName: 1, pfp: 1, _id: 0 } }
        )
        .then(u => {
          if (u) header.user = {
            username: u.username,
            displayName: u.displayName || u.username,
            realName: u.realName || '',
            pfp: u.pfp || '',
          };
        })
        .catch(() => {})
    );
  }
  await Promise.all(tasks);
  return header;
}

// =============== 主處理器 ===============
async function handler(req, res) {
  if (!(await applyRateLimit(req, res))) return;

  const decoded = await verifyToken(req);
  if (!decoded) return res.status(401).json({ success: false, message: 'Unauthorized' });

  const db = await connectToDatabase();
  const isAdmin = isAdminUser(decoded);

  // ---------- 詳情 ----------
  if (req.query.action === 'detail') {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    const { subid } = req.query;
    if (!subid) return res.status(400).json({ success: false, message: 'Missing subid' });

    const [sub, userStats] = await Promise.all([
      db.collection('submissions').findOne(
        { subid },
        {
          projection: {
            subid: 1, username: 1, problemId: 1, type: 1, timestamp: 1,
            comment: 1,
            answer: 1, image: 1, markedAt: 1, _id: 0,
            //  新增下面这三个
            judgingMs: 1,      // AI 耗时
            tokenUsage: 1,     // Token 消耗
            usedModel: 1,      // 使用的模型
            status: 1,         // 结果（AC / PS60 / WA / V60 / SE）
            virtualAttemptId: 1, virtualContestId: 1,
          }
        }
      ),
      db.collection('userstats').findOne(
        { username: decoded.username },
        { projection: { states: 1, _id: 0 } }
      )
    ]);

    if (!sub) return res.status(404).json({ success: false, message: 'Submission not found' });
    // active 虚拟比赛期间：只允许查看「本人本次 attempt」的提交详情（PD），
    // 其他任何历史提交 / 他人提交 / 其他 attempt 的提交一律拒绝。
    if (req.virtualLock) {
      if (sub.username !== decoded.username || sub.virtualAttemptId !== req.virtualLock.attemptId) {
        return res.status(403).json({
          success: false, code: 'VIRTUAL_LOCKED',
          message: 'Only submissions of the active virtual attempt can be viewed',
          activeAttemptId: req.virtualLock.attemptId,
          activeContestId: req.virtualLock.contestId,
        });
      }
    }
    const isOwner = sub.username === decoded.username;
    const ownerDoc = await db.collection('users').findOne(
      { username: sub.username },
      { projection: { role: 1, schoolId: 1 } }
    );
    // 同校管理员才享有管理员视角；跨校管理员只能按普通用户规则（公开题/已通过）看。
    const adminInScope = decoded.role === 'root'
      || (decoded.role === 'admin' && canViewMemberData(decoded, ownerDoc));
    const viewerIsAdmin = isAdmin && adminInScope;

    const [problem, attempts] = await Promise.all([
      db.collection('problems').findOne(
        { id: sub.problemId },
        { projection: { name: 1, public: 1, _id: 0 } }
      ),
      db.collection('submissions').countDocuments({ username: sub.username, problemId: sub.problemId })
    ]);

    if (!isOwner && !viewerIsAdmin) {
      if (!problem || problem.public !== true) {
        return res.status(403).json({ success: false, message: 'Access denied' });
      }
    }

    const hasPassed = userStats?.states?.[String(sub.problemId)] === 'passed';
    const canSeeContent = viewerIsAdmin || isOwner || hasPassed;
    const problemName = problem ? problem.name : `Problem #${sub.problemId}`;

    const result = {
      subid: sub.subid,
      username: sub.username,
      problemId: sub.problemId,
      type: sub.type,
      timestamp: sub.timestamp,
      // 只给原始状态值，其余（分数、对错）由前端用 SubStatus 解析 ——
      // 以前这里把解析结果也铺平发出去，看起来像数据库里还有那些字段
      status: statusOf(sub),
      markedAt: sub.markedAt || null,
      //  返回给前端
      judgingMs: sub.judgingMs || null,
      tokenUsage: sub.tokenUsage || 0,
      usedModel: sub.usedModel || null,
    };

    if (sub.type === 'image') {
      if (isOwner || viewerIsAdmin) {
        result.image = sub.image || '';
      } else {
        result.imageHidden = true;
      }
    } else if (canSeeContent) {
      result.answer = sub.answer || '';
    } else {
      result.answerHidden = true;
    }

    if (canSeeContent) result.comment = sub.comment || '';
    else result.commentHidden = true;

    // 谁能举报这条提交：不是本人、且提交者不是 root
    // （管理员举报自己或 root 的提交没有意义，直接在前端隐藏、后端拒绝）
    const canReport = result.username !== decoded.username && ownerDoc?.role !== 'root';

    return res.status(200).json({
      success: true,
      submission: result,
      problemName,
      attempts: req.virtualLock ? await db.collection('submissions').countDocuments({
        virtualAttemptId: req.virtualLock.attemptId, problemId: String(sub.problemId),
      }) : attempts,
      canSeeContent,
      isOwner,
      canReport: req.virtualLock ? false : canReport,
      isAdmin: viewerIsAdmin,
    });
  }
  // ---------- 管理员：标记违规 (Flag) ----------
  if (req.query.action === 'flag') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!isAdmin) return res.status(403).json({ success: false, message: 'Admin only' });

    const { subid, flagType } = req.body || {}; // flagType: 'red' | 'yellow'
    if (!subid || !flagType) return res.status(400).json({ success: false, message: 'Missing subid or flagType' });

    const sub = await db.collection('submissions').findOne({ subid });
    if (!sub) return res.status(404).json({ success: false, message: 'Submission not found' });
    if (!(await canWriteOwner(db, decoded, sub.username))) {
      return res.status(403).json({ success: false, message: 'Admins can only manage students in their own school' });
    }

    // 违规标记：分数、评语都保留，只是多一层紫色 Violation。
    // 不论红卡黄卡，对外一律只显示 Violation。
    await db.collection('submissions').updateOne(
      { subid },
      {
        $set: {
          // 结果改写成 V+原分；评语和原来的分数值本身都还在 status 里
          status: 'V' + String(Math.max(0, Math.min(99, Math.round(Number(sub.score) || 0)))).padStart(2, '0'),
          violationType: flagType,
          violationAt: new Date(),
          violationBy: decoded.username,
        },
      }
    );

    // 两种卡都清掉这道题的进度 —— 出过问题的提交不该再算作已解决。
    const statsCol = db.collection('userstats');
    await statsCol.updateOne(
      { username: sub.username },
      { $unset: { ['states.' + sub.problemId]: '' } }
    );

    let bannedUntil = null;
    if (flagType === 'red') {
      // 红牌：自动封禁一天。用 bannedUntil 而不是 banned，
      // 这样到期自动恢复，不需要管理员记得来解封。
      bannedUntil = new Date(Date.now() + 24 * 3600_000);
      await db.collection('users').updateOne(
        { username: sub.username },
        {
          $set: {
            bannedUntil,
            banReason: 'using excessive AI',
            banSource: 'submission',
          },
        }
      );
    }

    return res.status(200).json({ success: true, bannedUntil });
  }

  // ---------- 举报一条提交 ----------
  // 前端只在「不是本人、且提交者不是 root」时显示按钮，这里再挡一次。
  if (req.query.action === 'report') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

    const { subid, reason } = req.body || {};
    if (!subid) return res.status(400).json({ success: false, message: 'Missing subid', code: 'MISSING_PARAM' });

    const sub = await db.collection('submissions').findOne({ subid });
    if (!sub) return res.status(404).json({ success: false, message: 'Submission not found', code: 'SUBMISSION_NOT_FOUND' });

    // 加固 1：不能举报自己的提交
    if (sub.username === decoded.username) {
      return res.status(403).json({
        success: false, code: 'CANNOT_REPORT_SELF',
        message: "You cannot report your own submission",
      });
    }

    // 加固 2：不能举报 root 的提交
    const owner = await db.collection('users').findOne(
      { username: sub.username }, { projection: { role: 1 } }
    );
    if (owner?.role === 'root') {
      return res.status(403).json({
        success: false, code: 'CANNOT_REPORT_ROOT',
        message: "You cannot report a submission made by root",
      });
    }

    // 同一个人对同一条提交只记一次
    const dup = await db.collection('submission_reports').findOne({ subid, by: decoded.username });
    if (dup) {
      return res.status(409).json({
        success: false, code: 'ALREADY_REPORTED',
        message: 'You already reported this submission',
      });
    }

    await db.collection('submission_reports').insertOne({
      subid,
      problemId: sub.problemId,
      submissionOwner: sub.username,
      by: decoded.username,
      reason: String(reason || '').slice(0, 1000),
      createdAt: new Date(),
      resolved: false,
    });

    await auditLog(db, 'submission_report', {
      subid, problemId: sub.problemId, submissionOwner: sub.username,
    }, decoded.username, 'info').catch(() => {});

    return res.status(201).json({ success: true, message: 'Report submitted' });
  }

  // ---------- 管理员：提交举报列表 ----------
  if (req.query.action === 'adminReports') {
    if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });
    if (!isAdmin) return res.status(403).json({ success: false, message: 'Admin only', code: 'NOT_ADMIN' });

    const includeResolved = req.query.resolved === '1';
    const filter = includeResolved ? {} : { resolved: { $ne: true } };
    // 学校隔离：管理员只看本校学生的举报；root 看全部。
    const scopedNames = decoded.role === 'root' ? null : await listSchoolUsernames(db, decoded);
    if (scopedNames !== null) {
      if (!scopedNames.length) return res.status(200).json({ success: true, reports: [] });
      filter.submissionOwner = { $in: scopedNames };
    }
    const rows = await db.collection('submission_reports')
      .find(filter)
      .sort({ createdAt: -1 })
      .limit(500)
      .toArray();

    return res.status(200).json({
      success: true,
      reports: rows.map((r) => ({
        id: String(r._id),
        subid: r.subid,
        problemId: r.problemId,
        submissionOwner: r.submissionOwner,
        by: r.by,
        reason: r.reason || '',
        resolved: !!r.resolved,
        createdAt: r.createdAt,
      })),
    });
  }

  // ---------- 管理员：把一条提交举报标记为已处理 / 未处理 ----------
  if (req.query.action === 'resolveReport') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!isAdmin) return res.status(403).json({ success: false, message: 'Admin only', code: 'NOT_ADMIN' });

    const { id, resolved } = req.body || {};
    let oid;
    try { oid = new ObjectId(id); } catch { return res.status(400).json({ success: false, message: 'Invalid id' }); }

    const report = await db.collection('submission_reports').findOne({ _id: oid });
    if (!report) return res.status(404).json({ success: false, message: 'Report not found' });
    if (!(await canReadOwner(db, decoded, report.submissionOwner))) {
      return res.status(403).json({ success: false, message: 'Admins can only manage reports from their own school' });
    }

    await db.collection('submission_reports').updateOne(
      { _id: oid },
      { $set: { resolved: resolved !== false, resolvedAt: new Date(), resolvedBy: decoded.username } }
    );
    return res.status(200).json({ success: true });
  }

  // ---------- 管理员：让 AI 重新批改一条提交 ----------
  // 只针对 steps 类型的提交；不向学生收任何 token
  if (req.query.action === 'rejudge') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!isAdmin) return res.status(403).json({ success: false, message: 'Admin only', code: 'NOT_ADMIN' });

    const { subid } = req.body || {};
    if (!subid) return res.status(400).json({ success: false, message: 'Missing subid', code: 'MISSING_PARAM' });

    const sub = await db.collection('submissions').findOne({ subid });
    if (!sub) return res.status(404).json({ success: false, message: 'Submission not found', code: 'SUBMISSION_NOT_FOUND' });
    if (!(await canWriteOwner(db, decoded, sub.username))) {
      return res.status(403).json({ success: false, message: 'Admins can only manage students in their own school', code: 'NOT_IN_SCHOOL' });
    }

    // ── 非 AI 提交：按正常流程重新判一遍 ──
    if (sub.type !== 'steps') {
      if (sub.type === 'image') {
        return res.status(400).json({
          success: false,
          message: 'Image submissions are marked by hand — open the marking list instead',
          code: 'IMAGE_NOT_AUTO',
        });
      }

      const problem = await db.collection('problems').findOne({ id: sub.problemId });
      if (!problem) return res.status(404).json({ success: false, message: 'Problem not found', code: 'PROBLEM_NOT_FOUND' });

      const { judge, updateUserStats, rewardFirstAC } = await import('../lib/submission.js');
      const jr = await judge({ problem, answer: String(sub.answer ?? '') });
      const oldScore = Number(sub.score) || 0;

      await db.collection('submissions').updateOne(
        { subid },
        {
          $set: {
            status: encodeStatus({ score: jr.systemError ? 0 : Number(jr.score) || 0, correct: !!jr.correct, systemError: !!jr.systemError }),
            comment: jr.comment || '',
            regradedAt: new Date(),
            regradedBy: decoded.username,
            regradedFrom: oldScore,
          },
        }
      );

      // 重新判为正确时，状态和奖励都要补上（用户要求：该给的 token 要给）
      let isFirstAC = false;
      let rewarded = 0;
      if (!jr.systemError) {
        isFirstAC = await updateUserStats(db, sub.username, sub.problemId, !!jr.correct);
        if (isFirstAC) {
          rewarded = await rewardFirstAC(db, {
            username: sub.username,
            rawUsername: sub.username,
            problem,
          }).catch(() => 0);
        }
      }

      await auditLog(db, 'submission_rejudge', {
        subid, owner: sub.username, problemId: sub.problemId,
        from: oldScore, to: jr.systemError ? 0 : Number(jr.score) || 0,
        kind: sub.type, firstAC: isFirstAC, rewarded,
      }, decoded.username, 'info').catch(() => {});

      return res.status(200).json({
        success: true,
        kind: sub.type,
        status: encodeStatus({ score: jr.systemError ? 0 : Number(jr.score) || 0, correct: !!jr.correct, systemError: !!jr.systemError }),
        score: jr.systemError ? 0 : Number(jr.score) || 0,
        comment: jr.comment || '',
        previousScore: oldScore,
        firstAC: isFirstAC,
        rewarded,
      });
    }

    const steps = String(sub.answer || '').trim();
    if (!steps) return res.status(400).json({ success: false, message: 'This submission has no written steps' });

    const problem = await db.collection('problems').findOne({ id: sub.problemId });
    if (!problem) return res.status(404).json({ success: false, message: 'Problem not found' });

    const { buildStepsPrompt, buildM0Prompt, snapM0Score, formatReferenceAnswer } = await import('../lib/grade-prompt.js');
    const { getModelChain, getModelInfo, pickEffortForProblem } = await import('../lib/model-router.js');
    const { askDeepSeekAPI } = await import('../lib/deepseek-api.js');
    //const { askClaude } = await import('../lib/temp/claude-api.js');

    function parseReply(raw) {
      const s = String(raw || '');
      const start = s.indexOf('{');
      const end = s.lastIndexOf('}');
      if (start < 0 || end <= start) return null;
      try {
        const obj = JSON.parse(s.slice(start, end + 1));
        return obj && typeof obj === 'object' ? obj : null;
      } catch { return null; }
    }

    // M0 题库走轻量 prompt（与 steps-grade 一致）
    const isM0 = Array.isArray(problem.tags) && problem.tags.includes('M0');
    const refAnswer = formatReferenceAnswer(problem);
    const prompt = isM0
      ? buildM0Prompt({
          statement: String(problem.statement || ''),
          reference_answer: refAnswer,
          student_steps: steps,
        })
      : buildStepsPrompt({
          statement: String(problem.statement || ''),
          reference_answer: refAnswer,
          student_steps: steps,
          difficulty: problem.difficulty,      // 与 steps-grade 共用同一套分档
        });

    const chain = getModelChain(problem.difficulty) || [];
    let judged = null;
    let usedModel = null;
    const errors = [];

    for (const modelKey of chain) {
      try {
        const info = getModelInfo(modelKey);
        let reply;
        if (info.provider === 'claude') {
          reply = await askClaude(prompt, { model: modelKey, timeoutMs: 280_000, maxTokens: 8192 });
        } else {
          reply = await askDeepSeekAPI(prompt, {
            model: info.id, timeoutMs: 50_000, effort: pickEffortForProblem(problem), maxTokens: 8000,
          });
        }
        const parsed = parseReply(reply.content || reply);
        if (!parsed) throw new Error('JSON parse failed');
        const v = parsed.score ?? parsed.Score;
        const n = typeof v === 'number' ? v : Number(v);
        if (!Number.isFinite(n)) throw new Error('score missing');
        let sc = Math.max(0, Math.min(100, Math.round(n)));
        if (isM0) sc = snapM0Score(sc);
        judged = {
          score: sc,
          comment: String(parsed.comment || '').slice(0, 3000),
        };
        usedModel = modelKey;
        break;
      } catch (e) {
        errors.push(modelKey + ': ' + String(e.message || e).slice(0, 80));
      }
    }

    if (!judged) {
      return res.status(502).json({ success: false, message: 'All models failed', errors });
    }

    const oldScore = Number(sub.score) || 0;
    await db.collection('submissions').updateOne(
      { subid },
      {
        $set: {
          status: encodeStatus({ score: judged.score }),
          comment: judged.comment,
          regradedAt: new Date(),
          regradedBy: decoded.username,
          regradedFrom: oldScore,
          usedModel,
        },
      }
    );

    // 分数变 100 就补记 userstats；分数降低不改已有状态（可能还有别的 AC 记录）
    if (judged.score === 100) {
      const { updateUserStats } = await import('../lib/submission.js');
      await updateUserStats(db, sub.username, sub.problemId, true).catch(() => {});
    }

    await auditLog(db, 'submission_rejudge', {
      subid, owner: sub.username, problemId: sub.problemId,
      from: oldScore, to: judged.score, model: usedModel,
    }, decoded.username, 'info').catch(() => {});

    return res.status(200).json({
      success: true,
      score: judged.score,
      comment: judged.comment,
      previousScore: oldScore,
      model: usedModel,
    });
  }

  // ---------- 管理员：删除一条提交 ----------
  if (req.query.action === 'delete') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!isAdmin) return res.status(403).json({ success: false, message: 'Admin only', code: 'NOT_ADMIN' });

    const { subid } = req.body || {};
    if (!subid) return res.status(400).json({ success: false, message: 'Missing subid', code: 'MISSING_PARAM' });

    const sub = await db.collection('submissions').findOne({ subid });
    if (!sub) return res.status(404).json({ success: false, message: 'Submission not found', code: 'SUBMISSION_NOT_FOUND' });
    if (!(await canWriteOwner(db, decoded, sub.username))) {
      return res.status(403).json({ success: false, message: 'Admins can only manage students in their own school', code: 'NOT_IN_SCHOOL' });
    }

    await db.collection('submissions').deleteOne({ subid });

    // 删完之后状态要重新判断：如果这题还有其他 AC，保持 passed；否则退回未做
    const stillAC = await db.collection('submissions').countDocuments({
      username: sub.username,
      problemId: sub.problemId,
      $or: [
        { status: 'AC' },
      ],
    });

    if (stillAC === 0) {
      await db.collection('userstats').updateOne(
        { username: sub.username },
        { $unset: { [`states.${sub.problemId}`]: '' } }
      );
    }

    await auditLog(db, 'submission_delete', {
      subid, owner: sub.username, problemId: sub.problemId,
    }, decoded.username, 'warn').catch(() => {});

    return res.status(200).json({ success: true });
  }
  if (req.query.admin === '1') {
    if (!isAdmin) return res.status(403).json({ success: false, message: 'Admin only' });

    // GET：列表
    if (req.method === 'GET') {
      const {
        problem_id, status,
        user, username: qUsername,     //  保持 user 作為主鍵
        starttime, endtime,            //  時間區間過濾
        page = '1', limit = '50'
      } = req.query;
      const pageNum = Math.max(1, parseInt(page) || 1);
      const limitNum = Math.min(100, parseInt(limit) || 50);

      const filter = {};
      //  FIX：用 user（不是 qUser）
      const targetUser = String(user || qUsername || '').trim().slice(0, 50);
      if (targetUser) filter.username = targetUser;
      // 学校隔离：admin 只能看本校学生的提交；root 不限制。
      const scopedNames = await listSchoolUsernames(db, decoded);   // root → null
      if (scopedNames !== null) {
        if (targetUser && !scopedNames.includes(targetUser)) {
          return res.status(200).json({
            success: true, submissions: [], total: 0, page: pageNum, limit: limitNum, totalPages: 0, toMark: 0,
          });
        }
        if (!targetUser) filter.username = { $in: scopedNames };
      }

      if (problem_id) filter.problemId = { $in: buildProblemIdFilter([problem_id]) };
      const sf = status ? buildStatusFilter(status) : null;
      if (sf) Object.assign(filter, sf);

      //  時間區間：前端傳 ISO 字串（帶時區），這裡解析成 Date。
      //    用 ISO 而不用本地 "YYYY-MM-DDTHH:mm"，否則伺服器在 UTC 時會偏 8 小時。
      applyTimeRange(filter, starttime, endtime);

      const [total, toMark, subs] = await Promise.all([
        db.collection('submissions').countDocuments(filter),
        db.collection('submissions').countDocuments({
          type: 'image', status: { $exists: false },
          ...(scopedNames !== null ? { username: { $in: scopedNames } } : {}),
        }),
        db.collection('submissions').find(filter, { projection: { image: 0 } })
          .sort({ timestamp: -1 })
          .skip((pageNum - 1) * limitNum)
          .limit(limitNum)
          .toArray()
      ]);

      const pids = [...new Set(subs.map(s => s.problemId))];
      const usernames = [...new Set(subs.map(s => s.username))];
      const [probs, users] = await Promise.all([
        db.collection('problems').find({ id: { $in: pids } }, { projection: { id: 1, name: 1, _id: 0 } }).toArray(),
        db.collection('users').find({ username: { $in: usernames } }, { projection: { username: 1, displayName: 1, _id: 0 } }).toArray()
      ]);
      const nameMap = Object.fromEntries(probs.map(p => [p.id, p.name]));
      const dispMap = Object.fromEntries(users.map(u => [u.username, u.displayName || u.username]));

      const enriched = subs.map(s => ({
        ...s,
        displayName: dispMap[s.username] || s.username,
        problemName: nameMap[s.problemId] || `Problem #${s.problemId}`,
        status: deriveStatus(s),
        violation: deriveStatus(s) === 'Violation',
        answer: s.type === 'image' ? '[Image]' : s.answer
      }));

      return res.status(200).json({
        success: true,
        submissions: enriched,
        total,
        page: pageNum,
        limit: limitNum,
        totalPages: Math.ceil(total / limitNum),
        toMark
      });
    }

    // DELETE：刪除
    if (req.method === 'DELETE') {
      const { submissionId } = req.body || {};
      if (!submissionId) return res.status(400).json({ success: false, message: 'Missing submission ID' });
      let oid;
      try { oid = new ObjectId(submissionId); } catch { return res.status(400).json({ success: false, message: 'Invalid ID' }); }
      const target = await db.collection('submissions').findOne({ _id: oid }, { projection: { username: 1 } });
      if (!target) return res.status(404).json({ success: false, message: 'Submission not found' });
      if (!(await canWriteOwner(db, decoded, target.username))) {
        return res.status(403).json({ success: false, message: 'Admins can only manage students in their own school' });
      }
      const result = await db.collection('submissions').deleteOne({ _id: oid });
      if (result.deletedCount === 0) return res.status(404).json({ success: false, message: 'Submission not found' });
      await auditLog(db, 'submission_delete', { submissionId: String(oid), owner: target.username }, decoded.username, 'warn').catch(() => {});
      return res.status(200).json({ success: true, message: 'Submission deleted' });
    }

    // PUT：rejudge
    if (req.method === 'PUT') {
      const { submissionId } = req.body || {};
      if (!submissionId) return res.status(400).json({ success: false, message: 'Missing submission ID' });
      let oid;
      try { oid = new ObjectId(submissionId); } catch { return res.status(400).json({ success: false, message: 'Invalid ID' }); }

      const sub = await db.collection('submissions').findOne({ _id: oid });
      if (!sub) return res.status(404).json({ success: false, message: 'Submission not found' });
      if (!(await canWriteOwner(db, decoded, sub.username))) {
        return res.status(403).json({ success: false, message: 'Admins can only manage students in their own school' });
      }
      const problem = await db.collection('problems').findOne({ id: sub.problemId });
      if (!problem) return res.status(404).json({ success: false, message: 'Problem not found' });

      if (sub.type === 'image') {
        return res.status(400).json({ success: false, message: 'Cannot rejudge image submissions (manual marking)' });
      }

      // 与管理端 action=rejudge、学生提交共用 lib/submission.js 的 judge()：
      // 自定义 logic → 沙箱；有限数字 → 数值容差；非数字 → 删除所有空白后字符串精确匹配。
      // 不再在本分支维护第二份会走偏的判题规则。
      const { judge } = await import('../lib/submission.js');
      const jr = await judge({ problem, answer: sub.answer });
      const correct = !!jr.correct;
      const systemError = !!jr.systemError;
      const score = Number(jr.score) || 0;
      const comment = jr.comment || '';

      await db.collection('submissions').updateOne(
        { _id: oid },
        {
          $set: {
            status: encodeStatus({ score, correct, systemError }),
            comment,
            markedAt: new Date()
          }
        }
      );

      const username = sub.username;
      const problemId = sub.problemId;
      const statsCol = db.collection('userstats');

      const stats = await statsCol.findOne({ username }, { projection: { states: 1 } });
      const currentState = stats?.states?.[problemId];

      if (currentState !== 'passed') {
        const newState = correct ? 'passed' : 'failed';
        await statsCol.updateOne(
          { username },
          { $set: { [`states.${problemId}`]: newState } },
          { upsert: true }
        );
      }

      return res.status(200).json({
        success: true,
        correct,
        systemError,
        score,
        comment,
        message: 'Rejudged'
      });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  }

  // ---------- 學生模式（預設） ----------
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  const {
    page = '1',
    limit = '50',
    user: qUser,
    username: qUsername,
    problem: qProblem,
    problem_id: qProblemId,
    result: qResult,
    school: qSchool,
    starttime, endtime,            //  時間區間過濾
    all,
    includeHeader
  } = req.query;

  const pageNum = Math.max(1, parseInt(page) || 1);
  const limitNum = Math.min(100, parseInt(limit) || 50);

  try {
    const isAllMode = all === '1' || (!qUser && !qUsername && !qProblem && !qProblemId);
    const filter = {};

    const targetUser = qUser || qUsername;
    if (targetUser) filter.username = targetUser;
    else if (!isAllMode) filter.username = decoded.username;

    const targetProblem = qProblem || qProblemId;
    if (targetProblem) filter.problemId = { $in: buildProblemIdFilter([targetProblem]) };

    if (qResult) {
      const sf = buildStatusFilter(qResult);
      if (sf) Object.assign(filter, sf);
    }

    //  時間區間
    applyTimeRange(filter, starttime, endtime)

    // 学校过滤：新提交带 schoolId 快照；历史提交（无此字段）全部属于默认学校 WYK。
    if (qSchool !== undefined && String(qSchool).trim() !== '' && String(qSchool).toLowerCase() !== 'all') {
      const schoolId = normalizeSchoolId(qSchool);
      if (!schoolId) return res.status(400).json({ success: false, message: 'Invalid school id' });
      if (schoolId === DEFAULT_SCHOOL_ID) {
        filter.$or = [
          { schoolId: DEFAULT_SCHOOL_ID },
          { schoolId: { $exists: false } },
          { schoolId: null },
          { schoolId: '' },
        ];
      } else {
        filter.schoolId = schoolId;
      }
    }

    // active 虚拟比赛：忽略客户端筛选参数，强制只返回当前 attempt 自己的 PD 提交
    if (req.virtualLock) {
      for (const k of Object.keys(filter)) delete filter[k];
      filter.virtual = true;
      filter.virtualAttemptId = req.virtualLock.attemptId;
      filter.username = decoded.username;
    }
    if (!isAdmin && !req.virtualLock) {
      const allowedSet = await getPublicProblemIds(db);
      if (!allowedSet.size) {
        const header = includeHeader === '1' ? await buildHeader(db, targetProblem, targetUser) : null;
        return res.status(200).json({
          success: true, submissions: [], page: pageNum, limit: limitNum, hasMore: false,
          ...(header ? { header } : {})
        });
      }
      if (filter.problemId) {
        const requested = filter.problemId.$in.filter(id => allowedSet.has(String(id)));
        if (!requested.length) {
          const header = includeHeader === '1' ? await buildHeader(db, targetProblem, targetUser) : null;
          return res.status(200).json({
            success: true, submissions: [], page: pageNum, limit: limitNum, hasMore: false,
            ...(header ? { header } : {})
          });
        }
        filter.problemId = { $in: buildProblemIdFilter(requested) };
      
      } else {
        const allIds = [];
        allowedSet.forEach(id => {
          allIds.push(id);
          if (!isNaN(Number(id))) allIds.push(Number(id));
        });
        filter.problemId = { $in: allIds };
      }

    } else if (decoded.role === 'admin') {
      // 学校隔离：管理员不能借 ?all=1 或 ?user=<别校学生> 读到别校学生的提交。
      const scopedNames = await listSchoolUsernames(db, decoded) || [];
      if (targetUser) {
        if (!scopedNames.includes(targetUser)) {
          return res.status(200).json({ success: true, submissions: [], page: pageNum, limit: limitNum, hasMore: false });
        }
      } else {
        filter.username = { $in: scopedNames };
      }
    }

    //  去掉 countDocuments（O(N)），改用 limit+1 判斷 hasMore
    const [rawSubs, userStats, header] = await Promise.all([
      db.collection('submissions').find(filter, {
        projection: {
          subid: 1, username: 1, problemId: 1, type: 1, timestamp: 1,
          // 提交时的学校快照（历史记录没有该字段时前端显示为默认 WYK）
          schoolId: 1,
          answer: 1,
          // 结果只有一个来源：status
          status: 1,
          // 列表要给 AI 批改过的条目加框，前端得知道是哪一条
          aiGraded: 1, usedModel: 1,
        }
      }).sort({ timestamp: -1 })
        .skip((pageNum - 1) * limitNum)
        .limit(limitNum + 1)
        .toArray(),
      req.virtualLock ? Promise.resolve(null) : db.collection('userstats').findOne(
        { username: decoded.username },
        { projection: { states: 1, _id: 0 } }
      ),
      (!req.virtualLock && includeHeader === '1') ? buildHeader(db, targetProblem, targetUser) : Promise.resolve(null)
    ]);

    const hasMore = rawSubs.length > limitNum;
    const submissions = hasMore ? rawSubs.slice(0, limitNum) : rawSubs;

    const problemIds = [...new Set(submissions.map(s => s.problemId))];
    const usernames = [...new Set(submissions.map(s => s.username))];
    const [problems, users] = await Promise.all([
      db.collection('problems').find({ id: { $in: problemIds } }, { projection: { id: 1, name: 1, _id: 0 } }).toArray(),
      db.collection('users').find({ username: { $in: usernames } }, { projection: { username: 1, displayName: 1, _id: 0 } }).toArray()
    ]);
    const nameMap = Object.fromEntries(problems.map(p => [p.id, p.name]));
    const displayMap = Object.fromEntries(users.map(u => [u.username, u.displayName || u.username]));

    const passedSet = new Set();
    if (userStats?.states) {
      Object.entries(userStats.states).forEach(([pid, state]) => {
        if (state === 'passed') passedSet.add(pid);
      });
    }

    const enriched = submissions.map(s => {
      const status = deriveStatus(s);
      const isOwn = s.username === decoded.username;
      const isPassed = passedSet.has(String(s.problemId));

      let answerDisplay = '';
      let answerHidden = false;
      if (s.type === 'image') {
        answerDisplay = '';
      } else if (isAdmin || isOwn || isPassed) {
        answerDisplay = s.answer;
      } else {
        answerDisplay = 'Hidden';
        answerHidden = true;
      }

      return {
        subid: s.subid,
        username: s.username,
        displayName: displayMap[s.username] || s.username,
        problemId: s.problemId,
        schoolId: s.schoolId || DEFAULT_SCHOOL_ID,
        problemName: nameMap[s.problemId] || `Problem #${s.problemId}`,
        type: s.type,
        timestamp: s.timestamp,
        answer: answerDisplay,
        answerHidden,
        status,
        violation: status === 'Violation',   // 前端据此上紫色样式
        aiGraded: !!s.aiGraded,
        usedModel: s.usedModel || '',
      };
    });

    return res.status(200).json({
      success: true,
      submissions: enriched,
      page: pageNum,
      limit: limitNum,
      hasMore,
      ...(header ? { header } : {})
    });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ success: false, message: err.message });
  }
}

// 统一错误兜底：未捕获异常 -> { success:false, code, message, detail, requestId }
// rejudge 会同步调 AI（可能几十秒），不该占着并发闸门的槽位；
// 其余 action 都是普通查询，正常排队。
export default wrapHandler(handler, {
  gate: (req) => req.query.action !== 'rejudge',
});
