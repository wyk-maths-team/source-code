// lib/pk-bet-domain.js —— pure PK betting rules, scoring and payout math.
// No database or clock access: callers pass timestamps and balances so every
// economic rule can be replayed and tested deterministically.
import { parseStatus } from './submission-status.js';

export const PK_BET_RULES = Object.freeze({
  version: 2,
  minStake: 10000,
  feeRate: 0.01,
  durationSec: 1800,
  inviteTtlMs: 10 * 60 * 1000,
  problemCount: 3,
  // Real target-6 rooms were dominated by 0–0 draws: cap the generated
  // target at difficulty 5 so elite matches stay decisive and reachable.
  maxTargetDifficulty: 5,
});

/** Weighted pair rating → target problem difficulty (lower rating carries 75%). */
export function targetDifficultyForRatings(rA, rB, rules = PK_BET_RULES) {
  const a = Number(rA) || 1000, b = Number(rB) || 1000;
  const effective = (0.5 * Math.max(a, b) + 1.5 * Math.min(a, b)) / 2;
  const mapped = Math.floor((effective - 1000) / 300) + 2;
  return Math.max(1, Math.min(10, rules.maxTargetDifficulty, mapped));
}

const VALID_VERDICT = /^(AC|WA|PS\d{1,2}|V\d{1,2})$/;

/** Each player's price to enter; fee is floored in whole tokens. */
export function poolForStake(stake) {
  const s = Number(stake);
  if (!Number.isSafeInteger(s) || s <= 0) throw new RangeError('Invalid stake');
  const pool = s * 2;
  const fee = Math.floor(pool * PK_BET_RULES.feeRate);
  return { pool, fee, prize: pool - fee };
}

/**
 * "Last submission per problem" means the latest recorded verdict of ANY kind
 * (AC/WA/PS/V). System errors and still-pending submissions are not a player
 * answer and never erase an earlier verdict.
 */
export function scoreSubmissions(room, submissions) {
  const latest = new Map();
  for (const sub of submissions || []) {
    const status = String(sub.status || '').trim().toUpperCase();
    if (!VALID_VERDICT.test(status)) continue; // pending, SE, unknown
    const key = sub.username + '|' + sub.problemId;
    const ts = new Date(sub.timestamp).getTime();
    if (!Number.isFinite(ts)) continue;
    const prev = latest.get(key);
    const subId = sub._id == null ? '' : String(sub._id);
    if (!prev || ts > prev.ts || (ts === prev.ts && subId >= prev.subId)) {
      latest.set(key, { sub, ts, subId, status });
    }
  }
  const start = new Date(room.startAt).getTime();
  const out = [];
  for (const [, row] of latest) {
    const { sub, ts, status } = row;
    const parsed = parseStatus(status);
    // Clamp by elapsed duration; early-finish uses the same 1800s scoring horizon.
    const timeSec = Math.max(1, Math.min(PK_BET_RULES.durationSec, Math.floor((ts - start) / 1000) + 1));
    const pidIdx = (room.problemIds || []).indexOf(sub.problemId);
    const diff = Number((room.problemDifficulties || [])[pidIdx]) || 2;
    const remain = Math.max(0, Math.min(1, 1 - timeSec / PK_BET_RULES.durationSec));
    const timeFactor = parsed.score > 0 ? 1.5 + 3 * Math.pow(remain, 1.5) : 0;
    const weighted = Math.round(timeFactor * diff * diff * parsed.score);
    out.push({
      username: sub.username, problemId: sub.problemId,
      status, verdict: parsed.verdict, score: parsed.score,
      timeSec, difficulty: diff, timeFactor, weighted,
      submittedAt: new Date(ts),
    });
  }
  out.sort((a, b) => a.username.localeCompare(b.username) || a.problemId.localeCompare(b.problemId));
  return out;
}

/** Token-balance subsidy. PK only stakes permanent (global) tokens, so F only
 * looks at permanent balances; daily quotas must not make a player look rich. */
export function subsidyFactor(strongGlobal, weakGlobal, ratioWeak) {
  const st = Math.max(0, Number(strongGlobal) || 0);
  const wt = Math.max(0, Number(weakGlobal) || 0);
  const denom = st + wt;
  const gap = denom > 0 ? (st - wt) / denom : 0;
  let F = 1 + 0.25 * Math.max(0, gap);
  if (ratioWeak > 0) F = Math.min(F, 0.99 / ratioWeak);
  return Math.max(1, Math.min(1.25, F));
}

/** Pure settlement. balances = permanent token balances keyed by username. */
export function computeSettlement(room, attempts, balances = {}) {
  const [pA, pB] = room.players;
  const scoreOf = (username) => {
    const per = attempts.filter(a => a.username === username);
    return { total: per.reduce((sum, a) => sum + (Number(a.weighted) || 0), 0), per };
  };
  const a = scoreOf(pA.username), b = scoreOf(pB.username);
  const grand = a.total + b.total;
  const ratioA = grand > 0 ? a.total / grand : 0.5;
  const ratioB = grand > 0 ? b.total / grand : 0.5;
  const isDraw = a.total === b.total;
  let weakIdx;
  if (!isDraw) weakIdx = a.total < b.total ? 0 : 1;
  else weakIdx = pA.rating <= pB.rating ? 0 : 1;
  const weakP = room.players[weakIdx], strongP = room.players[1 - weakIdx];
  const ratioWeak = weakIdx === 0 ? ratioA : ratioB;
  const strongGlobal = Math.max(0, Number(balances[strongP.username]) || 0);
  const weakGlobal = Math.max(0, Number(balances[weakP.username]) || 0);
  const F = subsidyFactor(strongGlobal, weakGlobal, ratioWeak);
  const prize = Math.max(0, Math.round(Number(room.prize) || 0));
  let weakPrize = Math.round(prize * ratioWeak * F);
  let strongPrize = prize - weakPrize;
  if (strongPrize < 0) { weakPrize = Math.round(prize * ratioWeak); strongPrize = prize - weakPrize; }
  strongPrize += prize - (weakPrize + strongPrize);
  return { a, b, ratioA, ratioB, isDraw, weakIdx, strongIdx: 1 - weakIdx, F, weakPrize, strongPrize, prize };
}
