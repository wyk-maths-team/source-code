// api/game-progress.js
//
// /game 的通关进度与宝箱结算。进度必须落服务端，否则开箱就是白送 token。
//
//   GET  ?track=HA                → { cleared:[], claimed:[], stars, chests:[] }
//   POST { track, pid }           → 记一道题为「在游戏里通过过」（服务端核 userstats）
//   POST { action:'claim', track, chapterId, chestId } → 原子占位后才发 token

import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { wrapHandler, sendError } from '../lib/errors.js';
import { addTokens } from '../lib/wallet.js';
import { TRACKS } from '../lib/game-map.js';

const COLL = 'game_progress';

function starsOfProblems(list, cleared) {
  if (!list.length) return 0;
  const solved = list.filter((p) => cleared.includes(p)).length;
  if (!solved) return 0;
  if (solved >= list.length) return 3;
  return Math.min(3, Math.ceil((3 * solved) / list.length));
}

function chapterStars(chapter, cleared) {
  let total = 0;
  for (const n of chapter.nodes || []) {
    if (n.type !== 'problem') continue;
    total += starsOfProblems(n.problems || [], cleared);
  }
  return total;
}

function chestList(chapter, stars) {
  const c = chapter.chest || {};
  const out = [];
  const every = Number(c.every) || 0;
  const count = Number(c.count) || 0;
  if (every > 0) {
    for (let k = 1; k <= count; k++) {
      const at = every * k;
      out.push({ id: chapter.id + ':c' + k, at, tokens: Number(c.tokens) || 0, ready: stars >= at });
    }
  }
  const totalStars = (chapter.nodes || []).filter((n) => n.type === 'problem').length * 3;
  const finalAt = c.finalAt == null ? totalStars : Number(c.finalAt);
  if (finalAt > 0) {
    out.push({ id: chapter.id + ':final', at: finalAt, tokens: Number(c.finalTokens) || 0, ready: stars >= finalAt, final: true });
  }
  return out;
}

export default wrapHandler(async (req, res) => {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  const decoded = await verifyToken(token);
  if (!decoded || !decoded.username) return sendError(res, 401, 'Sign in required');
  const username = decoded.username;

  const db = await connectToDatabase();
  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
  const track = String((req.method === 'GET' ? req.query.track : body.track) || 'HA').toUpperCase();
  if (!TRACKS.includes(track)) return sendError(res, 400, 'Unknown track');

  const mapDoc = await db.collection('game_map').findOne({ _id: track });
  const chapters = (mapDoc && mapDoc.chapters) || [];
  const prog = (await db.collection(COLL).findOne({ username, track })) || { cleared: [], claimed: [] };

  if (req.method === 'GET') {
    const chapter = chapters[0] || { id: 'ch1', nodes: [], chest: {} };
    const stars = chapterStars(chapter, prog.cleared);
    return res.status(200).json({
      success: true, track, cleared: prog.cleared, claimed: prog.claimed,
      stars, chests: chestList(chapter, stars),
    });
  }

  if (req.method !== 'POST') return sendError(res, 405, 'Method not allowed');

  // ── 记一道题通过 ──
  if (!body.action) {
    const pid = String(body.pid || '').toUpperCase();
    if (!pid) return sendError(res, 400, 'Missing pid');
    const stats = await db.collection('userstats').findOne({ username }, { projection: { states: 1 } });
    if (stats?.states?.[pid] !== 'passed') return sendError(res, 403, 'Not passed on the main judge');
    await db.collection(COLL).updateOne(
      { username, track },
      { $addToSet: { cleared: pid }, $setOnInsert: { claimed: [] } },
      { upsert: true }
    );
    return res.status(200).json({ success: true, pid });
  }

  // ── 开箱 ──
  if (body.action === 'claim') {
    const chapterId = String(body.chapterId || '');
    const chestId = String(body.chestId || '');
    const chapter = chapters.find((c) => c.id === chapterId);
    if (!chapter) return sendError(res, 404, 'Chapter not found');
    const stars = chapterStars(chapter, prog.cleared);
    const chest = chestList(chapter, stars).find((c) => c.id === chestId);
    if (!chest) return sendError(res, 404, 'Chest not found');
    if (!chest.ready) return sendError(res, 403, 'Not enough stars');
    if ((prog.claimed || []).includes(chestId)) return sendError(res, 409, 'Already claimed');

    // 先保证进度文档存在（否则下面的条件更新匹配不到）
    await db.collection(COLL).updateOne(
      { username, track },
      { $setOnInsert: { cleared: [], claimed: [] } },
      { upsert: true }
    );

    // 原子占位：只有把 chestId 推进 claimed 的那一个请求能继续发币
    const claim = await db.collection(COLL).findOneAndUpdate(
      { username, track, claimed: { $ne: chestId } },
      { $addToSet: { claimed: chestId } },
      { returnDocument: 'before' }
    );
    const won = claim && (claim.value !== null && claim.value !== undefined || claim.lastErrorObject?.updatedExisting);
    if (!won) return sendError(res, 409, 'Already claimed');

    const tokenInc = Number(chest.tokens) || 0;
    if (tokenInc > 0) {
      await db.collection('users').updateOne(
        { username },
        { $inc: { 'token.global': tokenInc } }
      );
    }
    const after = await db.collection(COLL).findOne({ username, track });
    return res.status(200).json({ success: true, chestId, tokens: tokenInc, claimed: after?.claimed || [] });
  }

  return sendError(res, 400, 'Unknown action');
});
