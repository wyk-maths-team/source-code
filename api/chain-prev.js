// api/chain-prev.js
//
//   GET ?id=MO18FI03
//     -> { success, hasPrev, prevId, solved, answer, block }
//
// 上一题的答案只在服务端核实 userstats 通过后才下发；前端拿不到就等于没做过。

import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { wrapHandler } from '../lib/errors.js';
import { checkChainPrev, chainPart } from '../lib/chain.js';

async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ success: false, message: 'Method not allowed' });

  const id = String(req.query?.id || '').trim().toUpperCase();
  if (!id) return res.status(400).json({ success: false, message: 'Missing id' });
  if (!chainPart(id)) return res.status(200).json({ success: true, hasPrev: false, prevId: null, solved: false, answer: null });

  const user = await verifyToken(req);
  const db = await connectToDatabase();
  const out = await checkChainPrev(db, user?.username || null, id);

  return res.status(200).json({ success: true, ...out });
}

export default wrapHandler(handler, { gate: false });
