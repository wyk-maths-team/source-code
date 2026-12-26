// api/organizations.js
// 组织（学校）管理：
//   GET  ?action=options  → 所有学校的最小选项集（登录用户；筛选控件 / 排行榜用）
//   GET  ?action=list     → admin: 自己所属学校；root: 全部学校（带成员/管理员数）
//   GET  ?action=detail&id=<schoolId> → 学校详情（校名、官网、校徽、管理员、成员）
//   POST ?action=create   → 仅 root 新增学校
//   PUT  ?action=update&id=<schoolId> → root 任意学校；admin 只能改自己所属学校
import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { wrapHandler } from '../lib/errors.js';
import { auditLog } from '../lib/audit.js';
import {
  DEFAULT_SCHOOL_ID, DEFAULT_SCHOOL_LOGO, normalizeSchoolId, effectiveSchoolId,
  isSchoolAdmin, serializeSchool, sanitizeSchoolFields, ensureDefaultSchool,
} from '../lib/schools.js';

function fail(res, status, message) { return res.status(status).json({ success: false, message }); }

async function loadMembers(db, schoolId) {
  const docs = await db.collection('users').find({}, {
    projection: { username: 1, displayName: 1, realName: 1, pfp: 1, role: 1, banned: 1, smallGroup: 1, schoolId: 1, _id: 0 },
  }).toArray();
  return docs.filter((u) => (
    u && typeof u.username === 'string' && u.username &&
    u.role !== 'team' && !/^\d+$/.test(u.username) &&
    effectiveSchoolId(u) === schoolId
  ));
}

function roleRank(role) { return role === 'root' ? 0 : role === 'admin' ? 1 : 2; }

export default wrapHandler(async (req, res) => {
  if (!(await applyRateLimit(req, res))) return;
  const decoded = await verifyToken(req);
  if (!decoded) return fail(res, 401, 'Unauthorized');

  const db = await connectToDatabase();
  await ensureDefaultSchool(db);
  const action = String(req.query.action || '').trim();
  const method = req.method || 'GET';
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const mySchoolId = effectiveSchoolId(decoded);

  if (method === 'GET' && action === 'options') {
    const docs = await db.collection('schools').find({}, {
      projection: { _id: 1, name: 1, nameZh: 1, logo: 1 },
    }).sort({ createdAt: 1, _id: 1 }).toArray();
    return res.status(200).json({
      success: true,
      mySchoolId,
      schools: docs.map((d) => serializeSchool(d)),
    });
  }

  if (method === 'GET' && (action === 'list' || (!action && !req.query.id && !req.query.school))) {
    if (decoded.role !== 'admin' && decoded.role !== 'root') return fail(res, 403, 'Admin only');
    const docs = await db.collection('schools').find({}).sort({ createdAt: 1, _id: 1 }).toArray();
    const allUsers = await db.collection('users').find({}, {
      projection: { username: 1, role: 1, schoolId: 1, _id: 0 },
    }).toArray();
    const counts = new Map();
    for (const u of allUsers) {
      if (!u || !u.username || u.role === 'team' || /^\d+$/.test(u.username)) continue;
      const sid = effectiveSchoolId(u);
      const c = counts.get(sid) || { memberCount: 0, adminCount: 0 };
      c.memberCount++;
      if (u.role === 'admin') c.adminCount++;
      counts.set(sid, c);
    }
    const visible = decoded.role === 'root' ? docs : docs.filter((d) => d._id === mySchoolId);
    return res.status(200).json({
      success: true,
      mySchoolId,
      role: decoded.role,
      schools: visible.map((d) => serializeSchool(d, counts.get(d._id) || { memberCount: 0, adminCount: 0 })),
    });
  }

  if (method === 'GET' && (action === 'detail' || req.query.id || req.query.school)) {
    const rawId = req.query.id || req.query.school;
    const id = normalizeSchoolId(rawId);
    if (!id) return fail(res, 400, 'Invalid school id');

    const doc = await db.collection('schools').findOne({ _id: id });
    if (!doc) return fail(res, 404, 'School not found');

    const members = await loadMembers(db, id);
    const manage = isSchoolAdmin(decoded, id);

    const admins = members
      .filter((u) => u.role === 'admin')
      .map((u) => ({ 
        username: u.username, 
        displayName: u.displayName || u.username, 
        pfp: u.pfp || '' 
      }));
    const usernames=members.map((u)=>u.username).filter(Boolean);
    // 总解题数直接从 states 里数 passed；不要读 ratingSolvedCount —— 那是
    // getUserRating() 的惰性物化缓存，用户没打开过 profile 时可能缺失/过期。
    const solvesAgg = usernames.length
      ? await db.collection('userstats').aggregate([
          { $match: { username: { $in: usernames } } },
          { $project: {
              passedCount: { $size: { $filter: {
                input: { $objectToArray: { $ifNull: ['$states', {}] } },
                as: 's',
                cond: { $eq: ['$$s.v', 'passed'] },
              } } },
          } },
          { $group: { _id: null, total: { $sum: '$passedCount' } } },
        ]).toArray()
      : [];
    const solvescount=Number(solvesAgg[0]?.total)||0;
    const users = members
      .slice()
      .sort((a, b) => (roleRank(a.role) - roleRank(b.role)) || String(a.username).localeCompare(String(b.username)))
      .map((u) => {
        const out = {
          username: u.username,
          displayName: u.displayName || u.username,
          realName: u.realName || '',
          pfp: u.pfp || '',
          role: u.role || 'student',
          banned: manage ? !!u.banned : false,
          // solves:username_solves.get(u.username)??0
        };
        if (decoded.role === 'root') out.smallGroup = u.smallGroup === true;
        return out;
      });
    return res.status(200).json({
      success: true,
      mySchoolId,
      viewer: { role: decoded.role, schoolId: mySchoolId },
      canManage: manage,
      canCreate: decoded.role === 'root',
      school: serializeSchool(doc, { memberCount: members.length, adminCount: admins.length }),
      admins,
      users,
      solvescount,
    });
  }

  if (method === 'POST' && action === 'create') {
    if (decoded.role !== 'root') return fail(res, 403, 'Only root can create schools');
    const id = normalizeSchoolId(body.id);
    if (!id) return fail(res, 400, 'School id must be 1-40 lowercase letters, digits or hyphens');
    const existing = await db.collection('schools').findOne({ _id: id });
    if (existing) return fail(res, 409, 'School id already exists');
    const checked = sanitizeSchoolFields(body, { partial: false });
    if (!checked.ok) return fail(res, 400, checked.error);
    const now = new Date();
    const doc = {
      _id: id,
      ...checked.fields,
      logo: checked.fields.logo || (id === DEFAULT_SCHOOL_ID ? DEFAULT_SCHOOL_LOGO : ''),
      createdAt: now,
      updatedAt: now,
      createdBy: decoded.username,
    };
    await db.collection('schools').insertOne(doc);
    await auditLog(db, 'school_create', { id, name: doc.name, nameZh: doc.nameZh }, decoded.username, 'warn').catch(() => {});
    return res.status(201).json({ success: true, message: 'School created', school: serializeSchool(doc, { memberCount: 0, adminCount: 0 }) });
  }

  if ((method === 'PUT' || method === 'PATCH' || method === 'POST') && action === 'update') {
    const id = normalizeSchoolId(req.query.id || body.id);
    if (!id) return fail(res, 400, 'Invalid school id');
    if (decoded.role !== 'root' && !(decoded.role === 'admin' && mySchoolId === id)) {
      return fail(res, 403, 'You can only edit your own school');
    }
    const existing = await db.collection('schools').findOne({ _id: id });
    if (!existing) return fail(res, 404, 'School not found');
    const checked = sanitizeSchoolFields(body, { partial: true });
    if (!checked.ok) return fail(res, 400, checked.error);
    if (!Object.keys(checked.fields).length) return fail(res, 400, 'No fields to update');
    const now = new Date();
    await db.collection('schools').updateOne({ _id: id }, { $set: { ...checked.fields, updatedAt: now, updatedBy: decoded.username } });
    const updated = { ...existing, ...checked.fields, updatedAt: now, updatedBy: decoded.username };
    await auditLog(db, 'school_update', { id, fields: Object.keys(checked.fields), byRole: decoded.role }, decoded.username, 'info').catch(() => {});
    return res.status(200).json({ success: true, message: 'School updated', school: serializeSchool(updated) });
  }

  return fail(res, 400, 'Invalid action');
});
