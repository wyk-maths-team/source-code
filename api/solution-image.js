// api/solution-image.js
//
// 题解附图的唯一出口（图片在私有仓库 moj-solution-images，用 GitHub Contents API 读）。
// 规则和 GET /api/solution 一致：
//   1. 必须登录
//   2. 必须已 AC 该题（admin / root 例外）
//   3. 文件名必须是该题的 {problemId}-solimg-N.webp，只回字节，不回仓库地址

import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { wrapHandler } from '../lib/errors.js';
import { guestBlockedFromProblem } from '../lib/guestGuard.js';
import { getSolutionImage, isValidSolutionImage } from '../lib/solution-images.js';

function isAdmin(user) {
  return !!user && (user.role === 'admin' || user.role === 'root');
}

async function hasSolved(db, username, problemId) {
  const stats = await db.collection('userstats').findOne(
    { username },
    { projection: { [`states.${problemId}`]: 1 } }
  );
  return stats?.states?.[problemId] === 'passed';
}

async function handler(req, res) {
  if (!(await applyRateLimit(req, res))) return;
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, message: 'Method not allowed' });
  }

  const user = await verifyToken(req);
  if (!user) return res.status(401).json({ success: false, message: 'Unauthorized' });

  const problemId = String(req.query.problemId || '').trim();
  const file = String(req.query.file || '').trim();
  if (!problemId || !file) {
    return res.status(400).json({ success: false, message: 'Missing problemId or file' });
  }
  if (!/^[A-Za-z0-9]+$/.test(problemId) || !isValidSolutionImage(file) || !file.startsWith(problemId + '-solimg-')) {
    return res.status(400).json({ success: false, message: 'Invalid image name' });
  }

  if (guestBlockedFromProblem({ username: user.username, role: user.role }, problemId)) {
    return res.status(404).json({ success: false, message: 'Problem not found' });
  }

  const db = await connectToDatabase();
  const problem = await db.collection('problems').findOne({ id: problemId }, { projection: { _id: 1 } });
  if (!problem) return res.status(404).json({ success: false, message: 'Problem not found' });

  const solved = isAdmin(user) || await hasSolved(db, user.username, problemId);
  if (!solved) {
    return res.status(403).json({ success: false, message: 'Solve this problem first to view solutions' });
  }

  let img;
  try {
    img = await getSolutionImage(file);
  } catch (e) {
    console.error('[solution-image] storage read failed:', e && e.message);
    return res.status(502).json({ success: false, message: 'Image storage unavailable' });
  }
  if (!img) return res.status(404).json({ success: false, message: 'Image not found' });

  res.setHeader('Content-Type', 'image/webp');
  res.setHeader('Content-Length', String(img.buffer.length));
  res.setHeader('Cache-Control', 'private, max-age=600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).send(img.buffer);
}

export default wrapHandler(handler, { gate: false });
