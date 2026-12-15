// lib/schools.js
// 学校（组织）数据层：所有账号同一时刻只归属一所学校。
// - 新账号写入明确的 schoolId；
// - 旧账号没有 schoolId 字段时，按历史约定视为 WYK（无需批量迁移）；
// - root 固定属于 WYK；转校只允许 root 操作；
// - 提交记录在写入时快照 schoolId，转校不改写历史。

export const DEFAULT_SCHOOL_ID = 'wyk';
export const DEFAULT_SCHOOL_LOGO = '/assets/img/wyk.svg';
export const DEFAULT_SCHOOL = {
  _id: DEFAULT_SCHOOL_ID,
  name: 'Wah Yan College, Kowloon',
  nameZh: '九龍華仁書院',
  website: 'https://www.wyk.edu.hk',
  logo: DEFAULT_SCHOOL_LOGO,
  createdAt: new Date('2026-12-15T00:00:00.000Z'),
};

/** 规范化学校 id（只接受小写字母、数字和内部连字符）。非法返回 ''。 */
export function normalizeSchoolId(raw) {
  const s = String(raw == null ? '' : raw).trim().toLowerCase();
  if (!s) return '';
  if (s.length > 40) return '';
  return /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(s) ? s : '';
}

/** 账号当前归属的学校；旧账号缺字段 → WYK；root 固定 WYK。 */
export function effectiveSchoolId(user) {
  if (!user) return '';
  if (user.role === 'root') return DEFAULT_SCHOOL_ID;
  const id = normalizeSchoolId(user.schoolId);
  return id || DEFAULT_SCHOOL_ID;
}

/** 该账号是否属于这所学校。 */
export function userBelongsToSchool(user, schoolId) {
  const want = normalizeSchoolId(schoolId);
  return !!want && effectiveSchoolId(user) === want;
}

export function isSchoolAdmin(actor, schoolId) {
  return !!actor && (actor.role === 'root' || (actor.role === 'admin' && effectiveSchoolId(actor) === normalizeSchoolId(schoolId)));
}

/** 管理成员：root 可管所有非 root 账号；admin 只能管本校 student。 */
export function canManageMember(actor, target) {
  if (!actor || !target || target.role === 'root') return false;
  if (actor.role === 'root') return true;
  if (actor.role !== 'admin') return false;
  return target.role === 'student' && effectiveSchoolId(actor) === effectiveSchoolId(target);
}

/** 当前操作者能管理的学校 id 列表。 */
export function manageableSchoolIds(actor) {
  if (!actor) return [];
  if (actor.role === 'root') return null;   // null = 全部
  if (actor.role === 'admin') return [effectiveSchoolId(actor)];
  return [];
}

/** 把 DB 文档转为给前端的学校对象。 */
export function serializeSchool(doc, extra = {}) {
  if (!doc) return null;
  return {
    id: doc._id || doc.id,
    name: doc.name || doc._id || '',
    nameZh: doc.nameZh || '',
    website: doc.website || '',
    logo: doc.logo || '',
    ...extra,
  };
}

/** 校验并规范化学校资料字段。partial=true 时只处理出现的字段。 */
export function sanitizeSchoolFields(body, { partial = false } = {}) {
  const fields = {};
  const src = body && typeof body === 'object' ? body : {};

  if (!partial || src.name !== undefined) {
    const name = String(src.name == null ? '' : src.name).trim();
    if (!name) return { ok: false, error: 'School name is required' };
    if (name.length > 100) return { ok: false, error: 'School name is too long' };
    fields.name = name;
  }
  if (src.nameZh !== undefined) {
    const nameZh = String(src.nameZh == null ? '' : src.nameZh).trim();
    if (nameZh.length > 100) return { ok: false, error: 'Chinese name is too long' };
    fields.nameZh = nameZh;
  } else if (!partial) {
    fields.nameZh = '';
  }
  if (src.website !== undefined) {
    let website = String(src.website == null ? '' : src.website).trim();
    if (website && website.length > 300) return { ok: false, error: 'Website is too long' };
    if (website && !/^https?:\/\//i.test(website)) {
      if (/^[a-z0-9.-]+\.[a-z]{2,}(?:[/:?#].*)?$/i.test(website)) website = 'https://' + website;
      else return { ok: false, error: 'Website must be an http(s) URL' };
    }
    if (website) {
      try {
        const u = new URL(website);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'Website must be an http(s) URL' };
      } catch { return { ok: false, error: 'Website must be an http(s) URL' }; }
    }
    fields.website = website;
  } else if (!partial) {
    fields.website = '';
  }
  if (src.logo !== undefined) {
    const logo = String(src.logo == null ? '' : src.logo).trim();
    if (logo.length > 500) return { ok: false, error: 'Logo URL is too long' };
    const localOk = /^\/assets\/[A-Za-z0-9._\/-]+$/.test(logo) && !logo.includes('..');
    const remoteOk = /^https?:\/\//i.test(logo);
    if (logo && !localOk && !remoteOk) return { ok: false, error: 'Logo must be an /assets/... path or an http(s) URL' };
    fields.logo = logo;
  } else if (!partial) {
    fields.logo = '';
  }
  return { ok: true, fields };
}

/** 确保默认学校 WYK 存在（幂等，不覆盖管理员之后的编辑）。 */
export async function ensureDefaultSchool(db) {
  try {
    await db.collection('schools').updateOne(
      { _id: DEFAULT_SCHOOL_ID },
      { $setOnInsert: DEFAULT_SCHOOL },
      { upsert: true }
    );
  } catch (e) {
    // 并发首次 upsert 的 duplicate key 可以忽略；其他错误向上抛
    if (!e || e.code !== 11000) throw e;
  }
}

export async function getSchool(db, id) {
  const sid = normalizeSchoolId(id);
  if (!sid) return null;
  if (sid === DEFAULT_SCHOOL_ID) await ensureDefaultSchool(db);
  return db.collection('schools').findOne({ _id: sid });
}

/** 读取某账号最新的学校（提交时做快照用），找不到返回 DEFAULT。 */
export async function schoolIdOfUser(db, username) {
  if (!username) return DEFAULT_SCHOOL_ID;
  const u = await db.collection('users').findOne(
    { username },
    { projection: { username: 1, role: 1, schoolId: 1, _id: 0 } }
  );
  return u ? effectiveSchoolId(u) : DEFAULT_SCHOOL_ID;
}
