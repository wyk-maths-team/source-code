// api/charge.js —— 用 token 換「思考時間」
//
// 規則：
//   - 每 10,000 token 換 1 分鐘（基礎）
//   - 購買時間時，第 N 次兌換乘上 0.9^N，越換越少（沿用原邏輯）
//   - 時間存在 users.charge = { seconds, count }
//   - reduce 是遊玩扣時 API：呼叫要求 X 秒，實際扣費 = X × (1 + growthRate(T_before))，成功後 T++
//   - 兩次 reduce 相隔超過 S=5 分鐘，下一次呼叫前 T 重設為 0，所以該次 growth=0、實扣=X 且扣後 T=1
//   - 動態倍率可令實扣為小數秒（例如要求 60s、T_before=1 → 66s），不再向上取整
// A stupid module, you don't need to know what's happening here.
import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { wrapHandler } from '../lib/errors.js';
import { getTokenBalance } from '../lib/token.js';
import { CHARGE_COOLDOWN_MS, nextChargeQuote, roundCharge } from '../lib/charge-pricing.js';

const COST_PER_MINUTE = 10000;
const DECAY = 0.9;

function readCharge(user) {
  const c = user?.charge || {};
  return {
    seconds: Math.max(0, Number(c.seconds) || 0),
    count: Math.max(0, Number(c.count) || 0),
    playTime: Math.max(0, Math.floor(Number(c.playTime) || 0)),
    lastReduceAt: c.lastReduceAt || null,
  };
}

function snapshot(user, global, now = Date.now()) {
  const c = readCharge(user);
  const quote = nextChargeQuote(c, now);
  return {
    seconds: c.seconds,
    count: c.count,
    global,
    costPerMinute: COST_PER_MINUTE,
    nextMultiplier: Math.pow(DECAY, c.count),
    nextSeconds: 60 * Math.pow(DECAY, c.count),
    playTime: quote.tBefore,
    nextT: quote.tAfter,
    nextCostMinutes: quote.costMinutes,
    nextCostSeconds: quote.costSeconds,
    nextGrowthRate: quote.growthRate,
    nextChargeMultiplier: quote.multiplier,
    cooldownMs: CHARGE_COOLDOWN_MS,
    cooldownRemainingMs: quote.cooldownRemainingMs,
  };
}

async function handler(req, res) {
  if (!(await applyRateLimit(req, res))) return;

  const user = await verifyToken(req);
  if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

  const db = await connectToDatabase();
  const users = db.collection('users');
  const username = user.username;

  try {
    if (req.method === 'GET') {
      const [doc, balance] = await Promise.all([
        users.findOne({ username }, { projection: { charge: 1 } }),
        getTokenBalance(db, username),
      ]);
      return res.status(200).json({ success: true, ...snapshot(doc, balance.global) });
    }

    if (req.method !== 'POST') {
      return res.status(405).json({ success: false, message: 'Method not allowed' });
    }

    const body = req.body || {};

    // 兌換時間
    if (body.action === 'buy') {
      const tokens = Math.floor(Number(body.tokens) / COST_PER_MINUTE) * COST_PER_MINUTE;
      if (!Number.isFinite(tokens) || tokens < COST_PER_MINUTE) {
        return res.status(400).json({ success: false, message: 'Need at least ' + COST_PER_MINUTE + ' tokens' });
      }

      const balance = await getTokenBalance(db, username);
      if (balance.global < tokens) {
        return res.status(400).json({ success: false, message: 'Not enough global tokens', global: balance.global });
      }

      const doc = await users.findOne({ username }, { projection: { charge: 1 } });
      const c = readCharge(doc);

      const minutes = (tokens / COST_PER_MINUTE) * Math.pow(DECAY, c.count);
      const addedSeconds = minutes * 60;
      const nextSeconds = c.seconds + addedSeconds;

      // 樂觀鎖：global 餘額沒變才扣，避免連點重複扣
      const upd = await users.updateOne(
        { username, 'token.global': balance.global },
        {
          $inc: { 'token.global': -tokens },
          $set: { 'charge.seconds': nextSeconds, 'charge.count': c.count },
        }
      );
      if (!upd || upd.modifiedCount === 0) {
        return res.status(409).json({ success: false, message: 'Balance changed, please retry' });
      }

      const fresh = await users.findOne({ username }, { projection: { charge: 1 } });
      return res.status(200).json({
        success: true,
        message: '+' + Math.round(addedSeconds) + 's',
        addedSeconds,
        ...snapshot(fresh, balance.global - tokens),
      });
    }

    // 遊玩扣時：呼叫要求 X 秒，實際扣費 = X × (1 + growthRate(T_before))，成功後 T++。
    // T_before 是冷卻期間累積的遊玩次數；超過 S=5 分鐘未呼叫則重設，首呼叫 T_before=0。
    if (body.action === 'reduce') {
      // 保留原 API 的 minutes 欄位；只移除向上取整，允許小數分鐘（例如 0.5 = 30 秒）。
      const requestedMinutes = Number(body.minutes);
      if (!Number.isFinite(requestedMinutes) || requestedMinutes <= 0) {
        return res.status(400).json({ success: false, message: 'Minutes must be positive' });
      }
      const requestedSeconds = roundCharge(requestedMinutes * 60, 6);
      if (requestedSeconds <= 0) {
        return res.status(400).json({ success: false, message: 'Requested duration is too small' });
      }
      const doc = await users.findOne({ username }, { projection: { charge: 1 } });
      const c = readCharge(doc);
      const now = Date.now();
      const quote = nextChargeQuote(c, now, requestedSeconds);
      // 實扣 = X × (1 + growthRate(T_before))，可為小數秒；不可再 Math.ceil 成整數。
      const delta = quote.costSeconds;

      if (delta > c.seconds + 1e-6) {
        return res.status(400).json({
          success: false,
          message: 'Not enough time',
          seconds: c.seconds,
          requestedSeconds: quote.requestedSeconds,
          requiredSeconds: delta,
          requiredMinutes: quote.costMinutes,
          growthRate: quote.growthRate,
          multiplier: quote.multiplier,
          playTime: quote.tBefore,
        });
      }

      const nextSeconds = Math.max(0, roundCharge(c.seconds - delta, 6));
      const upd = await users.updateOne(
        { username, 'charge.seconds': c.seconds },
        { $set: {
          'charge.seconds': nextSeconds,
          'charge.playTime': quote.tAfter,
          'charge.lastReduceAt': new Date(now),
        } }
      );
      if (!upd || upd.modifiedCount === 0) {
        return res.status(409).json({ success: false, message: 'Time changed, please retry' });
      }

      const [fresh, balance] = await Promise.all([
        users.findOne({ username }, { projection: { charge: 1 } }),
        getTokenBalance(db, username),
      ]);
      return res.status(200).json({
        success: true,
        message: '-' + quote.costMinutes + ' min',
        removedSeconds: delta,
        requestedSeconds: quote.requestedSeconds,
        chargedMinutes: quote.costMinutes,
        growthRate: quote.growthRate,
        multiplier: quote.multiplier,
        tBefore: quote.tBefore,
        tAfter: quote.tAfter,
        cooldownReset: quote.reset && quote.storedT > 0,
        ...snapshot(fresh, balance.global, now),   // 要把 global 一起帶回去，否則前端會把餘額覆蓋成 null
      });
    }

    return res.status(400).json({ success: false, message: 'Unknown action' });
  } catch (err) {
    console.error('[charge]', err);
    return res.status(500).json({ success: false, message: 'Internal server error' });
  }
}

export default wrapHandler(handler);
