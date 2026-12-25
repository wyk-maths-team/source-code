// api/homework.js
//
// 功课的 HTTP 层。经济逻辑全在 lib/homework.js，这里只做鉴权和参数整形。
//
//   GET  /api/homework?action=list          我的（学生看自己的作业）
//   GET  /api/homework?action=admin         我布置过的（管理员）
//   GET  /api/homework?action=one&hwid=…    单份详情
//   POST /api/homework  { action: 'create' | 'waive' | 'settle' }

import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { wrapHandler, sendError } from '../lib/errors.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import {
  effectiveSchoolId, canManageMember, listSchoolUsernames, findSchoolMember,
} from '../lib/schools.js';
import {
  createHomework, waive, settleExpired, updateHomework, activeMustDo,
  listForUser, listForAdmin, getHomework,
} from '../lib/homework.js';

function isAdmin(user) {
  return user && ['admin', 'root'].includes(user.role);
}

/** 学生只需要知道「还剩几题、什么时候截止」，不要看到别人的进度 */
function shapeForStudent(hw, username) {
  const t = (hw.targets || []).find((x) => x.username === username) || {};
  return {
    hwid: hw.hwid,
    title: hw.title,
    note: hw.note || '',
    createdBy: hw.createdBy,
    createdAt: hw.createdAt,
    dueAt: hw.dueAt,
    deposit: hw.deposit,
    status: hw.status,
    mustDo: hw.mustDo === true,
    multiplier: Number(hw.multiplier) || 1,
    problems: hw.problemIds,
    mine: {
      status: t.status || 'pending',
      solved: t.solved || [],
      remaining: hw.problemIds.filter((id) => !(t.solved || []).includes(id)),
      completedAt: t.completedAt || null,
      waivedAt: t.waivedAt || null,
      penalty: t.penalty || 0,
      paidOut: t.paidOut || 0,
    },
  };
}

async function handler(req, res) {
  const user = await verifyToken(req);
  if (!user) return sendError(req, res, 'UNAUTHORIZED', 'Unauthorized');

  const db = await connectToDatabase();
  const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
  const action = (req.query && req.query.action) || body.action || 'list';

  // ── 学生：我的作业 ──
  if (action === 'list' && req.method === 'GET') {
    const rows = await listForUser(db, user.username);
    return res.status(200).json({
      success: true,
      items: rows.map((hw) => shapeForStudent(hw, user.username)),
    });
  }

  // ── 单份详情 ──
  if (action === 'one' && req.method === 'GET') {
    const hw = await getHomework(db, req.query.hwid);
    if (!hw) return sendError(req, res, 'NOT_FOUND', 'Assignment not found');
    const isTarget = (hw.targets || []).some((t) => t.username === user.username);
    if (!isTarget && !isAdmin(user)) return sendError(req, res, 'FORBIDDEN', 'Not yours');
    if (isAdmin(user) && !isTarget) {
      // 学校隔离：admin 只能查看本校管理员布置的功课（root 不受限）。
      if (user.role !== 'root') {
        const creator = await findSchoolMember(db, hw.createdBy);
        if (!creator || effectiveSchoolId(creator) !== effectiveSchoolId(user)) {
          return sendError(req, res, 'FORBIDDEN', 'Admins can only access assignments from their own school');
        }
      }
      return res.status(200).json({ success: true, admin: true, homework: hw });
    }
    return res.status(200).json({ success: true, homework: shapeForStudent(hw, user.username) });
  }

  // ── 管理员：我布置过的 ──
  if (action === 'admin' && req.method === 'GET') {
    if (!isAdmin(user)) return sendError(req, res, 'FORBIDDEN', 'Administrators only');
    const rows = await listForAdmin(db, user.username);
    return res.status(200).json({ success: true, items: rows });
  }

  // ── 管理员：可指派的学生名单 ──
  if (action === 'students' && req.method === 'GET') {
    if (!isAdmin(user)) return sendError(req, res, 'FORBIDDEN', 'Administrators only');
    const q = String(req.query.q || '').trim();
    const filter = { banned: { $ne: true }, role: { $nin: ['root'] } };
    // 学校隔离：可指派名单 + token 余额只列本校成员；root 看全站。
    if (user.role !== 'root') {
      const names = (await listSchoolUsernames(db, user)) || [];
      filter.username = { $in: names };
    }
    if (q) {
      const searchOr = [
        { username: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
        { displayName: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') },
      ];
      // 已有 username 白名单时用 $and 合并，避免 $or 覆盖掉学校限制。
      if (filter.username) filter.$and = [{ $or: searchOr }];
      else filter.$or = searchOr;
    }
    const users = await db.collection('users')
      .find(filter, { projection: { _id: 0, username: 1, displayName: 1, 'token.global': 1, 'token.daily': 1 } })
      .limit(300)
      .toArray();
    return res.status(200).json({
      success: true,
      students: users.map((u) => ({
        username: u.username,
        displayName: u.displayName || '',
        tokens: (Number(u.token && u.token.global) || 0) + (Number(u.token && u.token.daily) || 0),
      })),
    });
  }

  // ── 布置 ──
  if (action === 'create' && req.method === 'POST') {
    if (!isAdmin(user)) return sendError(req, res, 'FORBIDDEN', 'Administrators only');
    if (!(await applyRateLimit(req, res, { name: 'hw-create', key: 'u:' + user.username, max: 10, windowMs: 60_000, banMs: 60_000 }))) return;
    // 学校隔离：admin 只能给本校学生布置功课（会扣押金、影响对方 token）。
    if (user.role !== 'root') {
      const wanted = [...new Set((Array.isArray(body.usernames) ? body.usernames : []).map((x) => String(x || '').trim()).filter(Boolean))];
      const targets = await db.collection('users')
        .find({ username: { $in: wanted } }, { projection: { username: 1, role: 1, schoolId: 1, _id: 0 } })
        .toArray();
      if (targets.length !== wanted.length || targets.some((t) => !canManageMember(user, t))) {
        return sendError(req, res, 'FORBIDDEN', 'Admins can only assign students in their own school');
      }
    }
    try {
      const hw = await createHomework(db, {
        title: body.title,
        problemIds: body.problemIds,
        usernames: body.usernames,
        deposit: body.deposit,
        dueAt: body.dueAt,
        note: body.note,
        mustDo: body.mustDo === true,
        multiplier: body.multiplier,
        createdBy: user.username,
      });
      return res.status(200).json({ success: true, homework: hw });
    } catch (e) {
      return sendError(req, res, 'BAD_REQUEST', String((e && e.message) || e).slice(0, 200));
    }
  }

  // ── 管理员：热编辑 ──
  if (action === 'update' && req.method === 'POST') {
    if (!isAdmin(user)) return sendError(req, res, 'FORBIDDEN', 'Administrators only');
    // 学校隔离：只有布置者本人可以改（root 也不代改别人的）；admin 只能动本校学生的名单。
    const existingHw = await getHomework(db, body.hwid);
    if (!existingHw) return sendError(req, res, 'NOT_FOUND', 'Assignment not found');
    if (existingHw.createdBy !== user.username) {
      return sendError(req, res, 'FORBIDDEN', 'Only the creator can edit this assignment');
    }
    if (user.role !== 'root') {
      const targetNames = (existingHw.targets || []).map((t) => t.username);
      const addNames = Array.isArray(body.addUsernames) ? body.addUsernames : [];
      const involved = [...new Set([...targetNames, ...addNames].map((x) => String(x || '').trim()).filter(Boolean))];
      const docs = await db.collection('users')
        .find({ username: { $in: involved } }, { projection: { username: 1, role: 1, schoolId: 1, _id: 0 } })
        .toArray();
      if (docs.some((t) => !canManageMember(user, t))) {
        return sendError(req, res, 'FORBIDDEN', 'Admins can only manage assignments for students in their own school');
      }
    }
    try {
      const hw = await updateHomework(db, body.hwid, {
        title: body.title,
        note: body.note,
        dueAt: body.dueAt,
        mustDo: body.mustDo,
        multiplier: body.multiplier,
        problemIds: body.problemIds,
        addUsernames: body.addUsernames,
        removeUsernames: body.removeUsernames,
      }, user.username);
      return res.status(200).json({ success: true, homework: hw });
    } catch (e) {
      return sendError(req, res, 'BAD_REQUEST', String((e && e.message) || e).slice(0, 200));
    }
  }

  // ── 学生：我有没有被 mustDo 卡住 ──
  if (action === 'gate' && req.method === 'GET') {
    const hw = await activeMustDo(db, user.username);
    if (!hw) return res.status(200).json({ success: true, blocked: false });
    const t = hw.targets.find((x) => x.username === user.username) || {};
    return res.status(200).json({
      success: true,
      blocked: true,
      hwid: hw.hwid,
      title: hw.title,
      dueAt: hw.dueAt,
      problems: hw.problemIds,
      remaining: hw.problemIds.filter((id) => !(t.solved || []).includes(id)),
    });
  }

  // ── 学生放弃 ──
  if (action === 'waive' && req.method === 'POST') {
    if (!(await applyRateLimit(req, res, { name: 'hw-waive', key: 'u:' + user.username, max: 20, windowMs: 60_000, banMs: 60_000 }))) return;
    try {
      const out = await waive(db, user.username, body.hwid);
      return res.status(200).json({ success: true, ...out });
    } catch (e) {
      return sendError(req, res, 'BAD_REQUEST', String((e && e.message) || e).slice(0, 200));
    }
  }

  // ── 管理员：手动结算过期 ──
  if (action === 'settle' && req.method === 'POST') {
    if (!isAdmin(user)) return sendError(req, res, 'FORBIDDEN', 'Administrators only');
    // 结算会遍历全站所有到期功课，属于全局维护，只允许 root 手动触发。
    if (user.role !== 'root') return sendError(req, res, 'FORBIDDEN', 'Root only');
    const summary = await settleExpired(db);
    return res.status(200).json({ success: true, settled: summary });
  }

  return sendError(req, res, 'BAD_REQUEST', 'Unknown action');
}

export const config = { maxDuration: 60 };
export default wrapHandler(handler, { gate: false });
