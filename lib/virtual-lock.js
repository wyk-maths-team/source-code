// lib/virtual-lock.js —— active virtual attempt 期间的站内访问锁（服务端集中闸门）
//
// 设计：所有 API 都调用 verifyToken()；verifyToken 在返回用户前调用 attachVirtualLock()。
// 未处于 active attempt 的学生完全不受影响；admin/root 永远豁免。
//
// 允许的 API（非 admin 且存在 active/finishing attempt 时）：
//   · /api/virtual-contest             —— 虚拟比赛本体（内部再按 attempt 归属校验）
//   · /api/auth /api/login             —— 登录态
//   · /api/heartbeat /api/preferences  —— 在线心跳 / 主题等自身偏好
//   · GET /api/token                   —— 顶栏余额显示
//   · GET /api/updates                 —— 首页公告
//   · /api/users 的 profile(仅自己) / pfp(GET) / stats / preload —— handler 会被要求清空历史
//   · /api/problem?action=page&id=当前 snapshot 题 —— handler 会把 state 洗成 not_started
//   · /api/stats (GET)                 —— recent-ac 返回空列表
//   · /api/submissions GET detail/列表   —— 仅当前 attempt 的 PD 提交
// 其他一切 API 一律 403 VIRTUAL_LOCKED（抛 VirtualLockedError，wrapHandler 统一成 JSON）。
//
// 页面级锁定由前端 assets/js/virtual-guard.js 完成；静态页不含用户数据，数据侧靠这里兜底。

import { connectToDatabase } from '../api/_db.js';
import { getLiveAttempt, attemptProblemIds, isAdminRole } from './virtual-contest.js';

export class VirtualLockedError extends Error {
  constructor(attempt, detail = 'Virtual contest in progress') {
    super(detail);
    this.name = 'VirtualLockedError';
    this.code = 'VIRTUAL_LOCKED';
    this.status = 403;
    this.attempt = attempt ? {
      attemptId: attempt.attemptId,
      contestId: attempt.contestId,
    } : null;
  }
}

export function virtualLockedPayload(err) {
  return {
    success: false,
    code: 'VIRTUAL_LOCKED',
    message: 'A virtual contest attempt is in progress. Finish it before using other pages.',
    activeAttemptId: err?.attempt?.attemptId || null,
    activeContestId: err?.attempt?.contestId ?? null,
    attemptId: err?.attempt?.attemptId || null,
    contestId: err?.attempt?.contestId ?? null,
  };
}

function reqInfo(req) {
  const rawUrl = String(req.originalUrl || req.url || '/');
  let pathname = rawUrl;
  let params = new URLSearchParams();
  try {
    const u = new URL(rawUrl, 'http://local');
    pathname = u.pathname;
    params = u.searchParams;
  } catch (e) { /* 保持原样 */ }
  const action = params.get('action') || (req.body && typeof req.body === 'object' ? req.body.action : '') || '';
  return { pathname, action: String(action), params, method: String(req.method || 'GET').toUpperCase() };
}

/** 决定这条 API 在 active 期间的处理方式：skip=不查锁；allow=放行；scoped=放行但 handler 要过滤；deny=拒绝 */
export function apiLockDecision(req, user) {
  if (!user || isAdminRole(user.role)) return { mode: 'skip' };
  const { pathname, action, method } = reqInfo(req);
  if (!pathname.startsWith('/api/')) return { mode: 'skip' }; // 只拦 API；页面由前端 guard
  if (pathname === '/api/virtual-contest' || pathname === '/api/virtual-contest-admin') return { mode: 'skip' };
  if (pathname === '/api/auth' || pathname === '/api/login') return { mode: 'skip' };
  if (pathname === '/api/heartbeat' || pathname === '/api/preferences') return { mode: 'skip' };
  if (pathname === '/api/token' && method === 'GET') return { mode: 'skip' };
  if (pathname === '/api/updates' && method === 'GET') return { mode: 'skip' };

  if (pathname === '/api/users') {
    if (method === 'GET' && ['profile', 'pfp', 'stats', 'preload'].includes(action)) {
      return { mode: 'scoped' };
    }
    return { mode: 'deny' };
  }
  if (pathname === '/api/problem') {
    if (method === 'GET' && action === 'page') return { mode: 'scoped' };
    return { mode: 'deny' };
  }
  if (pathname === '/api/stats') {
    return method === 'GET' ? { mode: 'scoped' } : { mode: 'deny' };
  }
  if (pathname === '/api/submissions') {
    if (method === 'GET' && (action === 'detail' || !action)) return { mode: 'scoped' };
    return { mode: 'deny' };
  }
  return { mode: 'deny' };
}

/**
 * verifyToken 每成功解析一个会话就调用。请求内缓存，避免同一请求多次 verifyToken 重复查库。
 * 有活跃 attempt 时把 { attemptId, contestId, snapshotProblemIds, ... } 挂到 req.virtualLock。
 */
export async function attachVirtualLock(req, user) {
  if (!req || !user) return null;
  if (Object.prototype.hasOwnProperty.call(req, '__mojVirtualLock')) return req.__mojVirtualLock;

  const decision = apiLockDecision(req, user);
  if (decision.mode === 'skip') {
    req.__mojVirtualLock = null;
    return null;
  }

  const db = await connectToDatabase();
  const now = new Date();
  const attempt = await getLiveAttempt(db, user.username, now);
  if (!attempt) {
    req.__mojVirtualLock = null;
    return null;
  }

  const { pathname, action, params, method } = reqInfo(req);

  if (decision.mode === 'deny') {
    throw new VirtualLockedError(attempt);
  }

  // scoped 的额外校验
  if (pathname === '/api/problem') {
    const id = String(params.get('id') || '').trim();
    if (!id || !attemptProblemIds(attempt).includes(id)) {
      throw new VirtualLockedError(attempt, 'This problem is not part of the active virtual contest');
    }
  }
  if (pathname === '/api/users' && action === 'profile') {
    const target = String(params.get('username') || '').trim();
    if (target && target !== user.username) {
      throw new VirtualLockedError(attempt, 'Profiles of other users are not available during a virtual contest');
    }
  }

  const lock = {
    attemptId: attempt.attemptId,
    contestId: attempt.contestId,
    username: attempt.username,
    status: attempt.status,
    startedAt: attempt.startedAt,
    deadlineAt: attempt.deadlineAt,
    snapshotProblemIds: attemptProblemIds(attempt),
    contestName: attempt.contestSnapshot?.name || '',
  };
  req.virtualLock = lock;
  req.__mojVirtualLock = lock;
  return lock;
}
