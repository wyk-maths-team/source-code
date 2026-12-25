// api/pk-bet.js
//
// PK 下注模式（3 题 / 30 分钟 / 奖池结算）
//
// 流程：
//   1. invite   — 发起方输入 stake（≥10000），立即从余额扣除，进入奖池
//   2. accept   — 接受方扣除 stake，抽 3 题，开赛，抽 1% 手续费
//   3. submit   — 交卷（每题可重复提交，只保留最后一次）
//   4. room     — 查房间（含剩余时间、双方已交卷情况）
//   5. settle   — 30 分钟到点后结算，写永久结果
//   6. result   — 读结算结果（永久页）
//
// 分数：每题 timeFactor × 难度² × 判定得分；timeFactor = 1.5 + 3×剩余时间占比^1.5（4.5 → 1.5）
// 总分：三题之和
//
// 结算：奖池 = pool - floor(pool * 1%)
//   弱者得  prize * ratio_weak * F
//   强者得  prize * (1 - ratio_weak * F)
//   F 为弱者补助比例（≥1，且受 1/ratio_weak 上限约束，保证强者为正）

import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { auditLog } from '../lib/audit.js';
import crypto from 'crypto';
import { wrapHandler } from '../lib/errors.js';
// token 的加减退统一走 lib/wallet.js，别在这里再写一份
// 注意：下注只能用 deductGlobalOnly —— 不能用 deductTokens（它会先扣 daily，
// 而奖金进 global，等于每天白送一次「每日额度换永久资产」）。
import { PK_BET_RULES, poolForStake, scoreSubmissions, computeSettlement, targetDifficultyForRatings } from '../lib/pk-bet-domain.js';

const MIN_STAKE = PK_BET_RULES.minStake;
const DURATION_MS = PK_BET_RULES.durationSec * 1000;
const INVITE_TTL_MS = PK_BET_RULES.inviteTtlMs;
const PROBLEM_COUNT = PK_BET_RULES.problemCount;

// PK 只能出这三类题：HA（HKMHASC）、IP（IMO Prelim）、MO（compulsory）。
// 其它题集（HX 华夏杯、CH sml 等）不进 PK 池。
export const PK_ALLOWED_PREFIXES = ['HA', 'IP', 'MO'];

/** 题目 id 是否允许出现在 PK 里（按前缀判断） */
export function isPkEligibleProblem(id) {
  const s = String(id || '').toUpperCase();
  return PK_ALLOWED_PREFIXES.some((p) => s.startsWith(p));
}

function genId(prefix, len = 8) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  const buf = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) s += chars[buf[i] % chars.length];
  return prefix + s;
}

// token 的加/减/退一律走 lib/wallet.js（见顶部 import）。
// 这里不再保留本地副本 —— 之前 daily→global 的洗钱口子就是两份实现各自演化出来的。

// 由 rating 推目标难度：沿用 token-hub 的映射，保持全站一把尺


// rating 走 lib/userRating.js 的物化缓存（O(1)），不再每次重算 O(n log n)
async function computeRating(db, username) {
  const { getUserRating } = await import('../lib/userRating.js');
  const r = await getUserRating(db, username);
  return r.rating;
}

// 按目标难度在附近抽 3 道 public 题，尽量不重复
// CHAIN_WARNING 的题在判题链路上有问题（见主站），一律不抽
// players：参赛双方的 username，用于排除「双方任一人已经 AC 过」的题。
// 否则先做过这题的一方没法再交（主站会判定 alreadyAC），等于白送 0 分。
async function pickProblems(db, targetDiff, players) {
  const band = 1.2;
  const lo = Math.max(1, targetDiff - band);
  const hi = Math.min(10, targetDiff + band);
  // 只允许 HA / IP / MO 开头
  const prefixFilter = { id: { $regex: '^(' + PK_ALLOWED_PREFIXES.join('|') + ')' } };
  const baseFilter = { public: true, tags: { $ne: 'CHAIN_WARNING' }, ...prefixFilter };

  // 先把双方已 AC 的题号取出来（states.pid === 'passed'）
  let solved = new Set();
  if (Array.isArray(players) && players.length) {
    const stats = await db.collection('userstats').find(
      { username: { $in: players } },
      { projection: { states: 1, _id: 0 } }
    ).toArray();
    for (const s of stats) {
      for (const [pid, st] of Object.entries(s.states || {})) {
        if (st === 'passed') solved.add(pid);
      }
    }
  }

  async function fetchPool(filter, limit) {
    let cur = db.collection('problems').find(filter, { projection: { id: 1, difficulty: 1, _id: 0 } });
    if (limit) cur = cur.limit(limit);
    const rows = await cur.toArray();
    return solved.size ? rows.filter(p => !solved.has(p.id)) : rows;
  }

  let pool = await fetchPool({ ...baseFilter, difficulty: { $gte: lo, $lte: hi } });

  // 附近题目不够就逐步放宽
  if (pool.length < PROBLEM_COUNT) {
    pool = await fetchPool({
      ...baseFilter,
      difficulty: { $gte: Math.max(1, lo - 1.5), $lte: Math.min(10, hi + 1.5) },
    });
  }
  if (pool.length < PROBLEM_COUNT) {
    pool = await fetchPool(baseFilter, 500);
  }
  if (pool.length === 0) return null;

  // 打乱后按难度距离排序，取最接近目标的 3 道互不相同
  for (let i = pool.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  pool.sort((a, b) => Math.abs(a.difficulty - targetDiff) - Math.abs(b.difficulty - targetDiff));

  const picked = [];
  const used = new Set();
  for (const p of pool) {
    if (used.has(p.id)) continue;
    used.add(p.id);
    picked.push(p);
    if (picked.length === PROBLEM_COUNT) break;
  }
  return picked.length === PROBLEM_COUNT ? picked : null;
}

function opt(session, extra = {}) { return session ? { ...extra, session } : extra; }

/** Multi-document money changes run in a MongoDB transaction. Atlas is a replica
 * set; if a transaction cannot be started we FAIL CLOSED (503) rather than silently
 * running the callback without a session. The old fn(null) fallback turned
 * every debit/credit into separate non-atomic writes and let concurrent accepts
 * double-debit the same stake. */
async function withTransaction(db, fn) {
  const client = db && db.client;
  if (!client || typeof client.startSession !== 'function') {
    const err = new Error('PK transactions unavailable: no MongoClient session support');
    err.pkTransactionUnavailable = true;
    throw err;
  }
  const session = client.startSession();
  try {
    let out;
    await session.withTransaction(async () => { out = await fn(session); }, {
      readConcern: { level: 'snapshot' },
      writeConcern: { w: 'majority' },
    });
    return out;
  } finally { await session.endSession(); }
}

async function recordLedger(db, session, entry) {
  await db.collection('pk_bet_ledger').insertOne({ ...entry, createdAt: new Date() }, opt(session));
}

async function handler(req, res) {
  if (!(await applyRateLimit(req, res))) return;
  const decoded = await verifyToken(req);
  if (!decoded) return res.status(401).json({ success: false, message: 'Unauthorized' });

  const db = await connectToDatabase();
  const username = decoded.username;
  const action = req.query.action;

  if (action === 'invite') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const { to, stake } = req.body || {};
    const amount = Math.round(Number(stake));
    if (typeof to !== 'string' || !to || to === username) return res.status(400).json({ success: false, message: 'Invalid target' });
    if (!Number.isSafeInteger(amount) || amount < MIN_STAKE) {
      return res.status(400).json({ success: false, message: 'Minimum stake is ' + MIN_STAKE + ' whole tokens' });
    }

    const now = new Date();
    await expireDueInvites(db, { user: username, now });
    const inviteId = genId('PKB');
    const out = await withTransaction(db, async (session) => {
      const target = await db.collection('users').findOne(
        { username: to }, opt(session, { projection: { username: 1, banned: 1, role: 1, displayName: 1 } })
      );
      if (!target || target.banned) return { error: [404, 'User not found'] };
      const pending = await db.collection('pk_bet_invitations').findOne({
        status: 'pending', expiresAt: { $gt: now }, $or: [{ from: username }, { to: username }],
      }, opt(session, { projection: { _id: 0, id: 1 } }));
      if (pending) return { error: [409, 'You already have a pending PK invite', pending.id] };

      const me = await db.collection('users').findOne({ username }, opt(session, { projection: { token: 1, displayName: 1 } }));
      const have = Number(me?.token?.global) || 0;
      // Debit + invitation + ledger commit together, or not at all.
      const paid = await db.collection('users').updateOne(
        { username, 'token.global': { $gte: amount } },
        { $inc: { 'token.global': -amount } }, opt(session)
      );
      if (paid.modifiedCount !== 1) return { error: [400, 'Not enough permanent tokens: you need ' + amount.toLocaleString() + ' but have ' + have.toLocaleString() + '. ', 'INSUFFICIENT_TOKENS', have] };

      const invite = {
        id: inviteId, from: username, fromDisplay: decoded.displayName || me.displayName || username,
        to, toDisplay: target.displayName || to, stake: amount, taken: { daily: 0, global: amount },
        status: 'pending', createdAt: now, expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
      };
      await db.collection('pk_bet_invitations').insertOne(invite, opt(session));
      await recordLedger(db, session, { _id: 'invite:' + inviteId + ':stake', kind: 'invite_stake', inviteId, username, amount: -amount });
      return { invite };
    });
    if (out.error) {
      const [code, message, flag, have] = out.error;
      return res.status(code).json({ success: false, message, ...(flag === 'INSUFFICIENT_TOKENS' ? { code: flag, need: amount, have } : flag ? { inviteId: flag } : {}) });
    }
    const invite = out.invite;
    await db.collection('messages').insertOne({
      username: to, from: username, kind: 'pk-invite', inviteId: invite.id, stake: amount, read: false, createdAt: now,
    }).catch(() => {});
    await auditLog(db, 'pk_bet_invite', { inviteId: invite.id, to, stake: amount }, username, 'info').catch(() => {});
    return res.status(200).json({ success: true, invite });
  }

  // ── 接受邀请：抢占邀请、扣费、抽题、开赛在同一事务内完成 ──
  if (action === 'accept') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const { inviteId } = req.body || {};
    if (!inviteId || typeof inviteId !== 'string') return res.status(400).json({ success: false, message: 'Missing inviteId' });

    const pre = await db.collection('pk_bet_invitations').findOne({ id: inviteId });
    if (!pre) return res.status(404).json({ success: false, message: 'Invitation not found' });
    if (pre.to !== username) return res.status(403).json({ success: false, message: 'Not yours' });
    if (pre.status === 'accepted' && pre.roomId) return res.status(200).json({ success: true, roomId: pre.roomId, alreadyAccepted: true });
    if (pre.status !== 'pending') return res.status(409).json({ success: false, message: 'Already ' + pre.status });
    if (new Date(pre.expiresAt) <= new Date()) {
      await refundInvite(db, pre, 'expired');
      return res.status(410).json({ success: false, message: 'Expired' });
    }

    const [rA, rB] = await Promise.all([computeRating(db, pre.from), computeRating(db, username)]);
    const targetDiff = targetDifficultyForRatings(rA, rB);
    const picked = await pickProblems(db, targetDiff, [pre.from, username]);
    if (!picked) return res.status(400).json({ success: false, message: 'No suitable problems available right now. Try again later.' });

    let out;
    try {
      out = await withTransaction(db, async (session) => {
        const invite = await db.collection('pk_bet_invitations').findOne({ id: inviteId }, opt(session));
        if (!invite) return { error: [404, 'Invitation not found'] };
        if (invite.to !== username) return { error: [403, 'Not yours'] };
        if (invite.status === 'accepted' && invite.roomId) return { roomId: invite.roomId, alreadyAccepted: true };
        if (invite.status !== 'pending') return { error: [409, 'Already ' + invite.status] };
        const now = new Date();
        if (new Date(invite.expiresAt) <= now) return { expired: true };

        // 1) 先原子抢占邀请：只有仍为 pending 时才能写入 accepted + roomId。
        //    并发的第二个事务会在这里写冲突并重试，重试时读到 accepted 直接返回同一房间，
        //    不会走到扣款；不依赖「先扣钱再改状态」的顺序碰运气。
        const roomId = genId('PKB');
        const accepted = await db.collection('pk_bet_invitations').updateOne(
          { id: inviteId, status: 'pending' },
          { $set: { status: 'accepted', roomId, acceptedAt: now } },
          opt(session)
        );
        if (accepted.modifiedCount !== 1) { const e = new Error('INVITE_STATE_CHANGED'); e.pkConflict = true; throw e; }

        // 2) 抢占成功后才扣接受方的 stake。余额不足时抛错回滚上面的抢占。
        const me = await db.collection('users').findOne({ username }, opt(session, { projection: { token: 1, displayName: 1 } }));
        const myTokens = Number(me?.token?.global) || 0;
        const paid = await db.collection('users').updateOne(
          { username, 'token.global': { $gte: invite.stake } }, { $inc: { 'token.global': -invite.stake } }, opt(session)
        );
        if (paid.modifiedCount !== 1) {
          const e = new Error('INSUFFICIENT_TOKENS');
          e.pkInsufficient = { stake: invite.stake, have: myTokens };
          throw e;
        }

        const { pool, fee, prize } = poolForStake(invite.stake);
        await db.collection('pk_bet_rooms').insertOne({
          id: roomId,
          players: [
            { username: invite.from, displayName: invite.fromDisplay, rating: rA, stake: invite.stake },
            { username, displayName: decoded.displayName || me.displayName || username, rating: rB, stake: invite.stake },
          ],
          pool, fee, prize, feeRate: PK_BET_RULES.feeRate, rulesVersion: PK_BET_RULES.version,
          problemIds: picked.map(p => p.id), problemDifficulties: picked.map(p => p.difficulty),
          targetDifficulty: targetDiff, startAt: now, endAt: new Date(now.getTime() + DURATION_MS),
          status: 'active', createdAt: now,
        }, opt(session));
        await recordLedger(db, session, { _id: 'invite:' + inviteId + ':match', kind: 'match_stake', inviteId, roomId, username, amount: -invite.stake });
        return { roomId, pool, fee };
      });
    } catch (e) {
      if (e && e.pkConflict) return res.status(409).json({ success: false, message: 'Invitation state changed, retry' });
      if (e && e.pkInsufficient) {
        const { stake, have } = e.pkInsufficient;
        return res.status(400).json({
          success: false,
          message: 'Not enough permanent tokens to match this stake: need ' + stake.toLocaleString() + ', you have ' + have.toLocaleString() + '.',
          code: 'INSUFFICIENT_TOKENS', need: stake, have,
        });
      }
      throw e;
    }
    if (out.expired) { await refundInvite(db, pre, 'expired'); return res.status(410).json({ success: false, message: 'Expired' }); }
    if (out.error) {
      const [code, message, flag, have] = out.error;
      return res.status(code).json({ success: false, message, ...(flag === 'INSUFFICIENT_TOKENS' ? { code: flag, need: pre.stake, have } : {}) });
    }
    if (!out.alreadyAccepted) {
      await db.collection('messages').insertOne({ username: pre.from, from: username, kind: 'pk-accept', roomId: out.roomId, read: false, createdAt: new Date() }).catch(() => {});
      await auditLog(db, 'pk_bet_accept', { inviteId, roomId: out.roomId, pool: out.pool, fee: out.fee }, username, 'info').catch(() => {});
    }
    return res.status(200).json({ success: true, roomId: out.roomId, alreadyAccepted: !!out.alreadyAccepted });
  }

  // ── 房间内独立提交已废弃 ──
  // 学生现在直接在 /problems/:id 正常作答，PK 只统计窗口期内的提交记录。
  if (action === 'submit') {
    return res.status(410).json({
      success: false,
      code: 'SUBMIT_REMOVED',
      message: 'In-room submission was removed. Answer on /problems/:id — submissions made during the window count automatically.',
    });
  }

  // ── 房间状态（含是否该结算） ──
  if (action === 'room') {
    const roomId = req.query.roomId;
    if (!roomId) return res.status(400).json({ success: false, message: 'Missing roomId' });
    const room = await db.collection('pk_bet_rooms').findOne({ id: roomId });
    if (!room) return res.status(404).json({ success: false, message: 'Room not found' });
    // 任何人都可以进来观战；玩家自己多一个 isPlayer 标记
    const isPlayer = room.players.some(p => p.username === username);

    // 到点自动结算一次
    if (room.status === 'active' && new Date() > new Date(room.endAt)) {
      const settled = await settleRoom(db, room);
      return res.status(200).json({
        success: true, room: settled.room, result: settled.result,
        you: username, isPlayer, spectator: !isPlayer,
      });
    }

    // 进度直接读主站提交记录（见 collectAttempts）
    const attempts = await collectAttempts(db, room);

    // 题面随房间一起下发；ans 绝不下发，否则前端能直接看到答案
    const probs = await db.collection('problems').find(
      { id: { $in: room.problemIds } },
      { projection: { id: 1, statement: 1, difficulty: 1, name: 1, _id: 0 } }
    ).toArray();
    const probMap = Object.fromEntries(probs.map(p => [p.id, p]));
    const problems = room.problemIds.map(id => probMap[id] || { id, statement: '(missing)', difficulty: null });

    return res.status(200).json({
      success: true,
      room: publicRoom(room),
      problems,
      attempts,
      you: username,
      isPlayer,
      spectator: !isPlayer,
      serverNow: new Date().toISOString(),
    });
  }

  // ── 读取结算结果（永久） ──
  if (action === 'result') {
    const resultId = req.query.resultId || req.query.roomId;
    if (!resultId) return res.status(400).json({ success: false, message: 'Missing resultId' });
    const result = await db.collection('pk_bet_results').findOne(
      { $or: [{ id: String(resultId) }, { roomId: String(resultId) }] },
      { projection: { _id: 0 } }
    );
    if (!result) return res.status(404).json({ success: false, message: 'Result not found' });
    return res.status(200).json({ success: true, result });
  }

  // ── 主动结算（通常由 room 自动触发） ──
  // ── 宣布结束（双方都按了就提前结算） ──
  // 再按一次等于撤销自己的 ready。endRequestedBy 用 $addToSet / $pull 维护。
  if (action === 'ready-end') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const { roomId, cancel } = req.body || {};
    if (!roomId) return res.status(400).json({ success: false, message: 'Missing roomId', code: 'MISSING_PARAM' });

    const room = await db.collection('pk_bet_rooms').findOne({ id: roomId });
    if (!room) return res.status(404).json({ success: false, message: 'Room not found', code: 'ROOM_NOT_FOUND' });
    if (!room.players.some(p => p.username === username)) {
      return res.status(403).json({ success: false, message: 'Not a player', code: 'NOT_PLAYER' });
    }

    // 已经结束：直接给结果，前端据此跳转
    if (room.status !== 'active') {
      const existing = await db.collection('pk_bet_results').findOne({ roomId }, { projection: { _id: 0 } });
      return res.status(200).json({ success: true, settled: true, result: existing });
    }

    // 时间本来就到了：不用等双方，直接结算
    if (new Date() > new Date(room.endAt)) {
      const settled = await settleRoom(db, room);
      return res.status(200).json({ success: true, settled: true, result: settled.result });
    }

    if (cancel) {
      await db.collection('pk_bet_rooms').updateOne({ id: roomId }, { $pull: { endRequestedBy: username } });
    } else {
      await db.collection('pk_bet_rooms').updateOne({ id: roomId }, { $addToSet: { endRequestedBy: username } });
    }

    const fresh = await db.collection('pk_bet_rooms').findOne({ id: roomId });
    const ready = fresh.endRequestedBy || [];
    const bothReady = fresh.players.every(p => ready.includes(p.username));

    if (bothReady) {
      // 提前把 endAt 收到现在，settleRoom 的 collectAttempts 就只会统计到此刻
      const now = new Date();
      await db.collection('pk_bet_rooms').updateOne(
        { id: roomId },
        { $set: { endAt: now, endedEarly: true } }
      );
      const settled = await settleRoom(db, { ...fresh, endAt: now, endedEarly: true });
      return res.status(200).json({ success: true, settled: true, result: settled.result });
    }

    return res.status(200).json({ success: true, settled: false, endRequestedBy: ready });
  }

  if (action === 'settle') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const { roomId } = req.body || {};
    if (!roomId) return res.status(400).json({ success: false, message: 'Missing roomId' });
    const room = await db.collection('pk_bet_rooms').findOne({ id: roomId });
    if (!room) return res.status(404).json({ success: false, message: 'Room not found' });
    if (!room.players.some(p => p.username === username)) {
      return res.status(403).json({ success: false, message: 'Not a player' });
    }
    if (room.status !== 'active') {
      const existing = await db.collection('pk_bet_results').findOne({ roomId }, { projection: { _id: 0 } });
      return res.status(200).json({ success: true, result: existing });
    }
    if (new Date() < new Date(room.endAt)) {
      return res.status(409).json({ success: false, message: 'Contest still running' });
    }
    const settled = await settleRoom(db, room);
    return res.status(200).json({ success: true, result: settled.result });
  }

  // ── 取消邀请（未接受） ──
  if (action === 'cancel') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const { inviteId } = req.body || {};
    const invite = await db.collection('pk_bet_invitations').findOne({ id: inviteId });
    if (!invite) return res.status(404).json({ success: false, message: 'Not found' });
    if (invite.from !== username) return res.status(403).json({ success: false, message: 'Not yours' });
    if (invite.status !== 'pending') return res.status(409).json({ success: false, message: `Already ${invite.status}` });
    await refundInvite(db, invite, 'cancelled');
    return res.status(200).json({ success: true });
  }

  // ── 拒绝（退款给发起方） ──
  if (action === 'decline') {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const { inviteId } = req.body || {};
    const invite = await db.collection('pk_bet_invitations').findOne({ id: inviteId });
    if (!invite) return res.status(404).json({ success: false, message: 'Not found' });
    if (invite.to !== username) return res.status(403).json({ success: false, message: 'Not yours' });
    if (invite.status !== 'pending') return res.status(409).json({ success: false, message: `Already ${invite.status}` });
    await refundInvite(db, invite, 'declined');
    return res.status(200).json({ success: true });
  }

  // ── 查单个邀请（分享链接落地页用） ──
  if (action === 'invite-status') {
    const inviteId = req.query.inviteId;
    if (!inviteId) return res.status(400).json({ success: false, message: 'Missing inviteId', code: 'MISSING_PARAM' });
    const invite = await db.collection('pk_bet_invitations').findOne(
      { id: String(inviteId) }, { projection: { _id: 0 } }
    );
    if (!invite) {
      return res.status(404).json({ success: false, message: 'Invitation not found', code: 'INVITE_NOT_FOUND' });
    }
    if (invite.from !== username && invite.to !== username) {
      return res.status(403).json({ success: false, message: 'This invitation is not yours', code: 'NOT_PARTICIPANT' });
    }
    if (invite.status === 'pending' && new Date(invite.expiresAt) <= new Date()) {
      await refundInvite(db, invite, 'expired');
      const settledInvite = await db.collection('pk_bet_invitations').findOne({ id: String(inviteId) }, { projection: { _id: 0 } });
      return res.status(200).json({ success: true, invite: settledInvite });
    }
    return res.status(200).json({ success: true, invite });
  }

  // ── 我发出的全部挑战（含历史） ──
  if (action === 'outgoing') {
    const now = new Date();
    // 过期处理必须逐张原子退款，不能只改状态。
    await expireDueInvites(db, { user: username, now });

    const invites = await db.collection('pk_bet_invitations')
      .find({ from: username }, { sort: { createdAt: -1 }, limit: 100, projection: { _id: 0 } })
      .toArray();

    // 每个邀请带上房间/结果 id，方便前端直接跳
    const roomIds = invites.filter(i => i.roomId).map(i => i.roomId);
    let roomMap = {};
    if (roomIds.length) {
      const rooms = await db.collection('pk_bet_rooms')
        .find({ id: { $in: roomIds } }, { projection: { id: 1, resultId: 1, status: 1, _id: 0 } })
        .toArray();
      roomMap = Object.fromEntries(rooms.map(r => [r.id, r]));
    }

    const items = invites.map(i => {
      const room = i.roomId ? roomMap[i.roomId] : null;
      return {
        id: i.id,
        to: i.to,
        toDisplay: i.toDisplay,
        stake: i.stake,
        status: i.status,
        createdAt: i.createdAt,
        expiresAt: i.expiresAt,
        roomId: i.roomId || null,
        resultId: room ? room.resultId || null : null,
        canCancel: i.status === 'pending' && new Date(i.expiresAt) > now,
      };
    });

    return res.status(200).json({ success: true, invites: items, serverNow: now.toISOString() });
  }

  // ── 待处理的邀请（给全局通知用） ──
  if (action === 'pending') {
    const now = new Date();
    await expireDueInvites(db, { user: username, now });
    const incoming = await db.collection('pk_bet_invitations').findOne(
      { to: username, status: 'pending', expiresAt: { $gt: now } },
      { sort: { createdAt: -1 }, projection: { _id: 0 } }
    );
    const outgoing = await db.collection('pk_bet_invitations').findOne(
      { from: username, status: 'pending', expiresAt: { $gt: now } },
      { sort: { createdAt: -1 }, projection: { _id: 0 } }
    );
    return res.status(200).json({ success: true, incoming: incoming || null, outgoing: outgoing || null, serverNow: now.toISOString() });
  }

  return res.status(400).json({ success: false, message: 'Unknown action' });
}

// 把未接受的邀请退款给发起方，并把状态落定
/** Atomically refund one pending invitation. Replays are no-ops. */
async function refundInvite(db, invite, status, now = new Date()) {
  return withTransaction(db, async (session) => {
    const fresh = await db.collection('pk_bet_invitations').findOne({ id: invite.id }, opt(session));
    if (!fresh || fresh.status !== 'pending') return { refunded: false, status: fresh ? fresh.status : 'missing' };
    const changed = await db.collection('pk_bet_invitations').updateOne(
      { id: fresh.id, status: 'pending' },
      { $set: { status, [status + 'At']: now, refundedAt: now } }, opt(session)
    );
    if (changed.modifiedCount !== 1) return { refunded: false, status: status };
    const amount = Math.max(0, Math.round(Number(fresh.taken && fresh.taken.global) || 0));
    if (amount > 0) {
      const credited = await db.collection('users').updateOne({ username: fresh.from }, { $inc: { 'token.global': amount } }, opt(session));
      if (credited.matchedCount !== 1) throw new Error('REFUND_TARGET_MISSING: ' + fresh.from);
      await recordLedger(db, session, { _id: 'invite:' + fresh.id + ':refund', kind: 'invite_refund', inviteId: fresh.id, username: fresh.from, amount, reason: status });
    }
    return { refunded: true, amount };
  });
}

/** Lazily settle refunds for expired invitations. No read path ever flips a
 * status without returning the stake. Scoped to the caller's invitations. */
async function expireDueInvites(db, { user = null, now = new Date() } = {}) {
  const filter = { status: 'pending', expiresAt: { $lte: now } };
  if (user) filter.$or = [{ from: user }, { to: user }];
  const rows = await db.collection('pk_bet_invitations').find(filter, { projection: { _id: 0, id: 1, taken: 1, from: 1 }, limit: 100 }).toArray();
  for (const row of rows) {
    try { await refundInvite(db, row, 'expired', now); }
    catch (e) { console.error('[pk-bet] expire refund failed', row.id, e.message); }
  }
}

function publicRoom(room) {
  return {
    id: room.id,
    players: room.players.map(p => ({ username: p.username, displayName: p.displayName, rating: p.rating, stake: p.stake })),
    pool: room.pool,
    fee: room.fee,
    prize: room.prize,
    problemIds: room.problemIds,
    problemDifficulties: room.problemDifficulties,
    targetDifficulty: room.targetDifficulty,
    startAt: room.startAt,
    endAt: room.endAt,
    status: room.status,
    endRequestedBy: room.endRequestedBy || [],
    endedEarly: !!room.endedEarly,
  };
}

// 从主站 submissions 收集 PK 窗口内每 (玩家, 题) 的最后一次有效判定。
// “最后一次”包含 AC/WA/PS/V；SE 和未批改（无 status）不算玩家作答。
async function collectAttempts(db, room, session = null) {
  const subs = await db.collection('submissions').find({
    username: { $in: room.players.map(p => p.username) },
    problemId: { $in: room.problemIds },
    timestamp: { $gte: new Date(room.startAt), $lte: new Date(room.endAt) },
    status: { $exists: true },
  }, opt(session, { projection: { _id: 1, username: 1, problemId: 1, timestamp: 1, status: 1 } })).toArray();
  return scoreSubmissions(room, subs);
}

// 结算：读房间、算分、写账本、发奖、写结果、关房，全部在一个事务中提交。
// 任一步失败会整体回滚，不会留下只发了一人的奖金或永久 settling 的房间。
async function settleRoom(db, roomInput) {
  const outcome = await withTransaction(db, async (session) => {
    const fresh = await db.collection('pk_bet_rooms').findOne({ id: roomInput.id }, opt(session));
    if (!fresh) return { room: roomInput, result: null, missing: true };
    if (fresh.status === 'settled') {
      const existing = await db.collection('pk_bet_results').findOne({ roomId: fresh.id }, opt(session, { projection: { _id: 0 } }));
      return { room: fresh, result: existing, alreadySettled: true };
    }
    if (fresh.status !== 'active') return { room: fresh, result: null, busy: true };
    if (new Date(fresh.endAt) > new Date()) return { room: fresh, result: null, notDue: true };

    const claimed = await db.collection('pk_bet_rooms').updateOne(
      { id: fresh.id, status: 'active' }, { $set: { status: 'settling', settlementStartedAt: new Date() } }, opt(session)
    );
    if (claimed.modifiedCount !== 1) { const e = new Error('ROOM_SETTLE_CONFLICT'); e.preferRetry = true; throw e; }

    const attempts = await collectAttempts(db, fresh, session);
    const names = fresh.players.map(p => p.username);
    const users = await db.collection('users').find({ username: { $in: names } }, opt(session, { projection: { username: 1, 'token.global': 1 } })).toArray();
    // Subsidy is based on permanent balances only: daily quota cannot stake or be paid out.
    const balances = Object.fromEntries(users.map(u => [u.username, Number(u.token?.global) || 0]));
    const calc = computeSettlement(fresh, attempts, balances);
    const [pA, pB] = fresh.players;
    const prizeFor = [calc.weakIdx === 0 ? calc.weakPrize : calc.strongPrize, calc.weakIdx === 0 ? calc.strongPrize : calc.weakPrize];
    const result = {
      id: genId('PKR'), roomId: fresh.id, rulesVersion: fresh.rulesVersion || PK_BET_RULES.version,
      feeRate: Number.isFinite(Number(fresh.feeRate)) ? Number(fresh.feeRate) : PK_BET_RULES.feeRate,
      durationSec: PK_BET_RULES.durationSec, problemIds: fresh.problemIds, problemDifficulties: fresh.problemDifficulties,
      targetDifficulty: fresh.targetDifficulty, startAt: fresh.startAt, endAt: fresh.endAt,
      pool: fresh.pool, fee: fresh.fee, prize: fresh.prize, subsidyFactor: Number(calc.F.toFixed(4)),
      ratioWeak: Number((calc.weakIdx === 0 ? calc.ratioA : calc.ratioB).toFixed(6)), isDraw: calc.isDraw,
      players: [pA, pB].map((p, i) => {
        const score = i === 0 ? calc.a : calc.b;
        return {
          username: p.username, displayName: p.displayName, rating: p.rating, stake: p.stake,
          totalScore: score.total,
          attempts: score.per.map(a => ({ problemId: a.problemId, status: a.status, verdict: a.verdict, score: a.score, timeSec: a.timeSec, difficulty: a.difficulty, timeFactor: a.timeFactor, weighted: a.weighted })),
          prize: prizeFor[i], net: prizeFor[i] - p.stake,
          role: i === calc.weakIdx ? 'weak' : 'strong',
          winner: !calc.isDraw && i === calc.strongIdx,
        };
      }),
      createdAt: new Date(),
    };
    await db.collection('pk_bet_results').insertOne(result, opt(session));
    await recordLedger(db, session, { _id: 'room:' + fresh.id + ':fee', kind: 'fee_retained', roomId: fresh.id, username: null, amount: fresh.fee });
    for (let i = 0; i < result.players.length; i++) {
      const payment = result.players[i];
      const amount = prizeFor[i];
      await recordLedger(db, session, { _id: 'room:' + fresh.id + ':payout:' + payment.username, kind: 'payout', roomId: fresh.id, username: payment.username, amount });
      if (amount > 0) {
        const credited = await db.collection('users').updateOne({ username: payment.username }, { $inc: { 'token.global': amount } }, opt(session));
        if (credited.matchedCount !== 1) throw new Error('PAYOUT_TARGET_MISSING: ' + payment.username);
      }
    }
    await db.collection('pk_bet_rooms').updateOne({ id: fresh.id, status: 'settling' }, { $set: { status: 'settled', settledAt: new Date(), resultId: result.id } }, opt(session));
    return { room: { ...fresh, status: 'settled', resultId: result.id }, result };
  });

  if (outcome.alreadySettled || outcome.missing || outcome.busy || outcome.notDue) return outcome;
  const { result } = outcome;
  await auditLog(db, 'pk_bet_settle', { roomId: result.roomId, resultId: result.id, prize: result.prize, isDraw: result.isDraw, players: result.players.map(p => ({ username: p.username, prize: p.prize, net: p.net })) }, 'system', 'info').catch(() => {});
  try {
    const { runPostSubmit } = await import('../lib/submission.js');
    for (const p of result.players) await runPostSubmit(db, p.username, { trigger: 'pk' }).catch(() => {});
  } catch (e) { /* achievement checks are best-effort, settlement is already durable */ }
  return outcome;
}

export { settleRoom, refundInvite, expireDueInvites, withTransaction };

export default wrapHandler(async (req, res) => {
  try {
    return await handler(req, res);
  } catch (e) {
    if (e && e.pkTransactionUnavailable) {
      return res.status(503).json({
        success: false,
        code: 'TRANSACTIONS_UNAVAILABLE',
        message: 'PK token operations are temporarily unavailable; nothing was charged. Please retry later.',
      });
    }
    throw e;
  }
});
