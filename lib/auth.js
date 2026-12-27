// lib/auth.js
import { connectToDatabase } from '../api/_db.js';   //  复用同一个连接
import { effectiveSchoolId } from './schools.js';
import { verifyRequestJwt } from './session.js';
import { attachVirtualLock } from './virtual-lock.js';

const userCache = new Map();
const USER_CACHE_TTL = 5000;

function buildUser(user) {
  return {
    username: user.username,
    role: user.role || 'student',
    displayName: user.displayName || user.username,
    pfp: user.pfp || '',
    schoolId: effectiveSchoolId(user),
  };
}

function normalizeTv(raw) {
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 数据库 users 文档里的会话版本（字段名 tokenVersion）。
 * 老文档没有这个字段一律按 0 处理。
 */
function tvOf(doc) {
  return normalizeTv(doc && doc.tokenVersion);
}

export function tvFromDoc(doc) {
  return tvOf(doc);
}

/**
 * JWT claims 里的会话版本。签发时用的是短键 tv（api/login.js、api/auth.js）；
 * 旧 token 没带 tv 的按 0。注意 token 文档字段叫 tokenVersion，不能混用同一个键。
 */
export function tvFromClaims(claims) {
  return normalizeTv(claims && claims.tv);
}

/** 限期封禁是否还在生效 */
function isTimedBanActive(doc) {
  if (!doc || !doc.bannedUntil) return false;
  const until = new Date(doc.bannedUntil).getTime();
  return Number.isFinite(until) && until > Date.now();
}

/** 让某个用户的内存缓存立即失效 */
export function invalidateUserCache(username) {
  if (username) userCache.delete(username);
  else userCache.clear();
}

export async function verifyToken(req) {
  // Browser sessions arrive in the HttpOnly cookie; Bearer is kept for non-browser
  // clients and legacy callers. verifyRequestJwt also rejects cross-origin mutations
  // authenticated only by the ambient cookie.
  const verified = verifyRequestJwt(req);
  if (!verified) return null;
  const decoded = verified.payload;
  // 只接受登录会话 JWT。setup/reset 链接也是同密钥签的，但它们没有 role；
  // 以前只查 username，理论上可把 15 分钟重置链接当会话令牌用。
  if (!decoded || !decoded.username || !decoded.role) return null;

  const tokenTv = tvFromClaims(decoded);             // token 里是 tv，用户文档里才是 tokenVersion

  const now = Date.now();
  const cached = userCache.get(decoded.username);
  if (cached && cached.expireAt > now) {
    if (!cached.user || cached.user.banned || isTimedBanActive(cached.user)) return null;
    if (tvOf(cached.user) !== tokenTv) return null;      //  会话已被撤销
    const built = buildUser(cached.user);
    // active Virtual Participation 期间由这里统一执行 API 访问锁（admin/root 豁免）
    await attachVirtualLock(req, built);
    return built;
  }

  let user = null;
  try {
    const db = await connectToDatabase();          //  用共享连接
    user = await db.collection('users').findOne(
      { username: decoded.username },
      { projection: { username: 1, role: 1, banned: 1, bannedUntil: 1, displayName: 1, pfp: 1, tokenVersion: 1, schoolId: 1 } }
    );

    userCache.set(decoded.username, {
      user,
      expireAt: now + USER_CACHE_TTL,
    });

    // 封禁有两种：永久的 banned，和红牌那种限期的 bannedUntil。
    // 以前这里只看 banned，导致被限期封的人只要拿着旧 token 就能继续调所有接口，
    // 前端那层拦截形同虚设。
    if (!user || user.banned || isTimedBanActive(user)) return null;
    if (tvOf(user) !== tokenTv) return null;             //  会话已被撤销
  } catch (err) {
    console.error('[auth] DB check failed, falling back to token:', err);
    return null;
  }
  const built = buildUser(user);
  // active Virtual Participation 期间由这里统一执行 API 访问锁（admin/root 豁免）
  await attachVirtualLock(req, built);
  return built;
}

/**
 * 撤销某用户的全部会话：tokenVersion 加一。
 * 之后签发的 token 带新的 tv，旧 token 在 verifyToken 里一律被判无效。
 *
 * 注意：多实例部署下其他实例的内存缓存最多滞后 USER_CACHE_TTL（5 秒），
 * 因为缓存里也存了 tokenVersion 并参与比对，不会无限期放行。
 *
 * @returns {Promise<number>} 新的 tokenVersion
 */
export async function revokeSessions(db, username) {
  const res = await db.collection('users').findOneAndUpdate(
    { username },
    { $inc: { tokenVersion: 1 } },
    { returnDocument: 'after', projection: { tokenVersion: 1 } }
  );
  invalidateUserCache(username);
  // mongodb v4 返回 { value }，v6 直接返回文档
  const doc = res && (res.value !== undefined ? res.value : res);
  return tvOf(doc);
}
