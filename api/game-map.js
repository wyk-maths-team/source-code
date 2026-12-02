// api/game-map.js
//
// /game 的关卡树：公开读取，管理员写入。
//
//   GET  /api/game-map?track=HA        → 整张图（缺省时回落到出厂地图）
//   POST /api/game-map  { track, chapters }  → 管理员保存（覆盖式）
//
// 存的是一整份文档（_id = track），因为地图很小、整体编辑，没必要拆表。

import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { wrapHandler, sendError } from '../lib/errors.js';
import { defaultMap, sanitizeMap, TRACKS } from '../lib/game-map.js';

const COLLECTION = 'game_map';

async function readMap(db, track) {
  const doc = await db.collection(COLLECTION).findOne({ _id: track });
  if (!doc) return defaultMap(track);
  return { track: doc._id, chapters: doc.chapters || [], updatedAt: doc.updatedAt || null };
}

export default wrapHandler(async (req, res) => {
  const db = await connectToDatabase();

  if (req.method === 'GET') {
    const track = String(req.query.track || 'HA').toUpperCase();
    if (!TRACKS.includes(track)) return sendError(res, 400, 'Unknown track');
    const map = await readMap(db, track);
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ success: true, ...map });
  }

  if (req.method === 'POST') {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const decoded = await verifyToken(token);
    if (!decoded || (decoded.role !== 'root' && decoded.role !== 'admin')) {
      return sendError(res, 403, 'Admin only');
    }

    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const track = String(body.track || '').toUpperCase();
    if (!TRACKS.includes(track)) return sendError(res, 400, 'Unknown track');

    const clean = sanitizeMap({ chapters: body.chapters }, track);
    await db.collection(COLLECTION).updateOne(
      { _id: track },
      { $set: { chapters: clean.chapters, updatedAt: clean.updatedAt } },
      { upsert: true }
    );
    return res.status(200).json({ success: true, ...clean });
  }

  return sendError(res, 405, 'Method not allowed');
});
