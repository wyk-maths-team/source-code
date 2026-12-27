// api/virtual-contest-admin.js —— 管理员 Virtual Contest 管理
//
// actions:
//   GET  ?action=list                     全部虚拟比赛（含草稿）
//   GET  ?action=get&id=                  单场定义
//   GET/POST ?action=validate&id= | {problems}   一键检查 ans(不是 exact) 是否数字 + evalType 是否纯文本 numeric
//   GET  ?action=searchProblems&q=        按 id / 名称搜索题库（给管理页加题用）
//   POST ?action=create  {name,description,duration,problems,published?}
//   POST ?action=update  {id,...}         已开始的 attempt 使用冻结 snapshot，不受编辑影响
//   POST ?action=publish / unpublish  {id}
//   POST ?action=delete  {id}
//   GET  ?action=attempts&contestId=      查看 attempts / 排行榜原料
//   POST ?action=deleteAttempt {attemptId}  仅允许删除无提交的已结算 attempt（运维）

import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { wrapHandler } from '../lib/errors.js';
import {
  VIRTUAL_MAX_DURATION_MIN,
  isAdminRole,
  isLiveStatus,
  isFinalizedStatus,
  ensureVirtualIndexes,
  validateVirtualProblems,
  validateProblemDoc,
  normalizeVirtualProblems,
  nextVirtualContestId,
  getVirtualContest,
  serializeAttempt,
  compareFinalizedAttempts,
  getLeaderboardData,
} from '../lib/virtual-contest.js';

function publicAdminContest(c) {
  return {
    id: c.id,
    name: c.name || '',
    description: c.description || '',
    duration: Number(c.duration) || 0,
    problems: Array.isArray(c.problems) ? c.problems.map((p) => ({
      problemId: String(p.problemId),
      evalType: p.evalType || 'numeric',
    })) : [],
    published: c.published === true,
    createdBy: c.createdBy || '',
    createdAt: c.createdAt || null,
    updatedAt: c.updatedAt || null,
  };
}

function trimStr(v, max) {
  return String(v == null ? '' : v).trim().slice(0, max);
}

async function buildValidated(db, { name, description, duration, problems, published }) {
  const problemsInput = Array.isArray(problems) ? problems : [];
  const validation = await validateVirtualProblems(db, problemsInput);
  const errors = [...validation.errors];
  if (!name) errors.push('name is required');
  if (name && name.length > 120) errors.push('name is too long (max 120)');
  if (description && description.length > 4000) errors.push('description is too long (max 4000)');
  const dur = Number(duration);
  if (!Number.isFinite(dur) || dur <= 0) errors.push('duration must be a positive number of minutes');
  if (Number.isFinite(dur) && dur > VIRTUAL_MAX_DURATION_MIN) {
    errors.push('duration exceeds the maximum of ' + VIRTUAL_MAX_DURATION_MIN + ' minutes');
  }
  return {
    ok: errors.length === 0 && validation.ok,
    errors,
    validation,
    value: {
      name,
      description,
      duration: dur,
      problems: validation.problems,
      published: published === true,
    },
  };
}

async function handler(req, res) {
  if (!(await applyRateLimit(req, res))) return;

  const decoded = await verifyToken(req);
  if (!decoded) return res.status(401).json({ success: false, message: 'Unauthorized' });
  if (!isAdminRole(decoded.role)) {
    return res.status(403).json({ success: false, message: 'Admin only' });
  }

  const db = await connectToDatabase();
  await ensureVirtualIndexes(db);
  const col = db.collection('virtual_contests');
  const attemptsCol = db.collection('virtual_attempts');
  const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
  const action = String(req.query.action || body.action || '').toLowerCase();
  const idParam = Number(req.query.id ?? body.id);
  const now = new Date();

  // ── list ──
  if (action === 'list') {
    const contests = await col.find({}).sort({ id: -1 }).limit(500).toArray();
    const enriched = [];
    for (const c of contests) {
      const [attemptCount, activeCount] = await Promise.all([
        attemptsCol.countDocuments({ contestId: c.id }),
        attemptsCol.countDocuments({ contestId: c.id, status: { $in: ['active', 'finishing'] } }),
      ]);
      enriched.push({ ...publicAdminContest(c), attemptCount, activeCount });
    }
    return res.status(200).json({ success: true, contests: enriched, serverNow: now });
  }

  // ── get ──
  if (action === 'get') {
    const c = await getVirtualContest(db, idParam);
    if (!c) return res.status(404).json({ success: false, message: 'Virtual contest not found' });
    const validation = await validateVirtualProblems(db, c.problems || []);
    return res.status(200).json({
      success: true,
      contest: publicAdminContest(c),
      validation: { ok: validation.ok, results: validation.results, errors: validation.errors },
    });
  }

  // ── validate ──
  if (action === 'validate') {
    let problems = null;
    let source = '';
    if (Array.isArray(body.problems)) { problems = body.problems; source = 'body'; }
    else if (Number.isFinite(idParam)) {
      const c = await getVirtualContest(db, idParam);
      if (!c) return res.status(404).json({ success: false, message: 'Virtual contest not found' });
      problems = c.problems || [];
      source = 'contest:' + c.id;
    }
    if (!Array.isArray(problems)) {
      // 也接受 {problems:[{problemId}]} 经 query 传 id 的情况：用 id 时上面的分支已覆盖
      return res.status(400).json({ success: false, message: 'Provide contest id or a problems array' });
    }
    const validation = await validateVirtualProblems(db, problems);
    return res.status(200).json({
      success: true,
      source,
      ok: validation.ok,
      result: {
        ok: validation.ok,
        results: validation.results,
        errors: validation.errors,
      },
      // 兼容命名
      validation: { ok: validation.ok, results: validation.results, errors: validation.errors },
    });
  }

  // ── searchProblems ──
  if (action === 'searchproblems' || action === 'searchProblems'.toLowerCase()) {
    const q = trimStr(req.query.q, 80);
    const filter = q
      ? { $or: [{ id: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }, { name: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }] }
      : {};
    const docs = await db.collection('problems').find(filter, {
      projection: { id: 1, name: 1, difficulty: 1, tags: 1, ans: 1, evalType: 1, logic: 1, FS: 1, _id: 0 },
    }).sort({ id: 1 }).limit(25).toArray();
    const problems = docs.map((d) => {
      const v = validateProblemDoc(d, d.evalType || 'numeric');
      return {
        problemId: String(d.id),
        name: d.name || '',
        difficulty: Number(d.difficulty) || 0,
        evalOk: v.ok,
        reason: v.reason || '',
      };
    });
    return res.status(200).json({ success: true, problems });
  }

  // ── create ──
  if (action === 'create') {
    if (req.method !== 'POST') return res.status(405).json({ success: false, message: 'Method not allowed' });
    const name = trimStr(body.name, 120);
    const description = trimStr(body.description, 4000);
    const published = body.published === true;
    const checked = await buildValidated(db, {
      name, description, duration: body.duration, problems: body.problems, published,
    });
    if (!checked.ok) {
      return res.status(400).json({
        success: false, code: 'INVALID_VIRTUAL_CONTEST',
        message: 'Invalid virtual contest: ' + (checked.errors[0] || checked.validation.results.find((r) => !r.ok)?.reason || 'validation failed'),
        validation: { ok: false, results: checked.validation.results, errors: checked.errors.concat(checked.validation.errors) },
      });
    }
    const id = await nextVirtualContestId(db);
    const doc = {
      id,
      ...checked.value,
      createdBy: decoded.username,
      createdAt: now,
      updatedAt: now,
    };
    await col.insertOne(doc);
    return res.status(201).json({ success: true, id, contest: publicAdminContest(doc) });
  }

  // ── update ──
  if (action === 'update') {
    if (req.method !== 'POST' && req.method !== 'PUT') return res.status(405).json({ success: false, message: 'Method not allowed' });
    const existing = await getVirtualContest(db, idParam);
    if (!existing) return res.status(404).json({ success: false, message: 'Virtual contest not found' });
    const name = body.name !== undefined ? trimStr(body.name, 120) : existing.name;
    const description = body.description !== undefined ? trimStr(body.description, 4000) : (existing.description || '');
    const duration = body.duration !== undefined ? body.duration : existing.duration;
    const problems = body.problems !== undefined ? body.problems : existing.problems;
    const published = body.published !== undefined ? body.published === true : existing.published === true;
    const checked = await buildValidated(db, { name, description, duration, problems, published });
    if (!checked.ok) {
      return res.status(400).json({
        success: false, code: 'INVALID_VIRTUAL_CONTEST',
        message: 'Invalid virtual contest: ' + (checked.errors[0] || checked.validation.results.find((r) => !r.ok)?.reason || 'validation failed'),
        validation: { ok: false, results: checked.validation.results, errors: checked.errors.concat(checked.validation.errors) },
      });
    }
    await col.updateOne({ id: existing.id }, { $set: { ...checked.value, updatedAt: now } });
    const fresh = await getVirtualContest(db, existing.id);
    return res.status(200).json({ success: true, contest: publicAdminContest(fresh) });
  }

  // ── publish / unpublish ──
  if (action === 'publish' || action === 'unpublish') {
    if (req.method !== 'POST') return res.status(405).json({ success: false, message: 'Method not allowed' });
    const existing = await getVirtualContest(db, idParam);
    if (!existing) return res.status(404).json({ success: false, message: 'Virtual contest not found' });
    if (action === 'publish') {
      const checked = await buildValidated(db, {
        name: existing.name, description: existing.description || '', duration: existing.duration,
        problems: existing.problems, published: true,
      });
      if (checked.ok === false && (checked.errors.length || !checked.validation.ok)) {
        return res.status(400).json({
          success: false, code: 'INVALID_VIRTUAL_CONTEST',
          message: 'Cannot publish: ' + (checked.errors[0] || checked.validation.results.find((r) => !r.ok)?.reason || 'validation failed'),
          validation: { ok: false, results: checked.validation.results, errors: checked.errors.concat(checked.validation.errors) },
        });
      }
    }
    await col.updateOne({ id: existing.id }, { $set: { published: action === 'publish', updatedAt: now } });
    return res.status(200).json({ success: true, id: existing.id, published: action === 'publish' });
  }

  // ── delete ──
  if (action === 'delete') {
    if (req.method !== 'POST') return res.status(405).json({ success: false, message: 'Method not allowed' });
    const existing = await getVirtualContest(db, idParam);
    if (!existing) return res.status(404).json({ success: false, message: 'Virtual contest not found' });
    const live = await attemptsCol.countDocuments({ contestId: existing.id, status: { $in: ['active', 'finishing'] } });
    if (live > 0) {
      return res.status(409).json({
        success: false, message: 'There are active attempts for this contest; wait for them to finish or unpublish it instead',
      });
    }
    await col.deleteOne({ id: existing.id });
    return res.status(200).json({ success: true, id: existing.id, message: 'Virtual contest deleted; historical attempts are kept' });
  }

  // ── attempts ──
  if (action === 'attempts') {
    const contestId = Number(req.query.contestId ?? body.contestId ?? idParam);
    if (!Number.isFinite(contestId)) return res.status(400).json({ success: false, message: 'Invalid contestId' });
    const contest = await getVirtualContest(db, contestId);
    if (!contest) return res.status(404).json({ success: false, message: 'Virtual contest not found' });
    const rows = await attemptsCol.find({ contestId }, { projection: { _id: 0 } })
      .sort({ startedAt: -1 }).limit(1000).toArray();
    const attempts = rows.map((a) => {
      const view = serializeAttempt(a, { includeProblems: false, now });
      // 管理端额外信息
      view.contestId = contestId;
      view.endReason = a.endReason || null;
      view.attemptNumber = a.attemptNumber || null;
      view.finalizeAttempts = a.finalizeAttempts || 0;
      if (isFinalizedStatus(a.status)) {
        view.certified = Array.isArray(a.certified) ? a.certified : [];
      }
      return view;
    });
    const sorted = rows.filter((a) => isFinalizedStatus(a.status)).sort(compareFinalizedAttempts);
    const leaderboard = await getLeaderboardData(db, contestId, decoded.username);
    return res.status(200).json({
      success: true, contestId,
      attempts,
      ranking: sorted.map((a) => a.attemptId),
      leaderboard,
      total: rows.length,
      serverNow: now,
    });
  }

  // ── deleteAttempt（仅无提交的已结算 attempt，运维用） ──
  if (action === 'deleteattempt' || action === 'deleteAttempt'.toLowerCase()) {
    if (req.method !== 'POST') return res.status(405).json({ success: false, message: 'Method not allowed' });
    const attemptId = trimStr(body.attemptId, 80);
    if (!attemptId) return res.status(400).json({ success: false, message: 'Missing attemptId' });
    const attempt = await attemptsCol.findOne({ attemptId });
    if (!attempt) return res.status(404).json({ success: false, message: 'Attempt not found' });
    if (isLiveStatus(attempt.status)) {
      return res.status(409).json({ success: false, message: 'Cannot delete an active/finishing attempt' });
    }
    const subCount = await db.collection('submissions').countDocuments({ virtualAttemptId: attemptId });
    if (subCount > 0) {
      return res.status(409).json({
        success: false,
        message: 'This attempt has submissions; deleting it would desync userstats/rewards. Only empty attempts can be deleted.',
      });
    }
    await attemptsCol.deleteOne({ attemptId });
    return res.status(200).json({ success: true, attemptId });
  }

  return res.status(400).json({ success: false, message: 'Unknown admin action' });
}

export default wrapHandler(handler);
