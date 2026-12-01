// api/gen-papers.js —— 生成的模拟卷：列表 / 详情 / 编辑 / 删除 / 下载
//
// GET  ?action=list            学生与管理员都能看（学生只见 public 的）
// GET  ?action=one&id=<id>     单份详情
// POST ?action=update          管理员改 name / paper（只动这两样）
// POST ?action=delete         管理员软删（deleted: true）
// POST ?action=download       下载 PDF，扣 100000 token

import { ObjectId } from 'mongodb';
import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { wrapHandler } from '../lib/errors.js';
import { consumeTokens, getTokenBalance } from '../lib/token.js';
import { renderPaperPdf } from './render-paper.js';
import { pdfCacheEnabled, pdfPublicId, uploadPdf, attachmentUrl } from '../lib/pdf-cache.js';

export const config = { maxDuration: 300, memory: 1024, includeFiles: ['node_modules/katex/dist/**'] };

const DOWNLOAD_COST = 100_000;

function toId(v) {
  try { return new ObjectId(String(v)); } catch { return null; }
}

async function handler(req, res) {
  const decoded = await verifyToken(req);
  if (!decoded) return res.status(401).json({ success: false, message: 'Unauthorized' });
  const isAdmin = decoded.role === 'admin' || decoded.role === 'root';
  const username = decoded.username;
  req.user = { username, role: decoded.role };

  const action = String((req.query && req.query.action) || (req.body && req.body.action) || 'list');
  const db = await connectToDatabase();
  const col = db.collection('genpapers');

  // ── 列表 ──
  if (action === 'list') {
    const q = { deleted: { $ne: true } };
    if (!isAdmin) q.public = true;
    const rows = await col.find(q, {
      projection: { name: 1, createdAt: 1, updatedAt: 1, 'paper.meta': 1, downloads: 1, public: 1, createdBy: 1 },
    }).sort({ createdAt: -1 }).limit(200).toArray();
    return res.status(200).json({
      success: true,
      papers: rows.map((r) => ({
        id: String(r._id),
        name: r.name,
        meta: r.paper && r.paper.meta,
        questionCount: (r.paper && r.paper.questions && r.paper.questions.length) || 0,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        downloads: r.downloads || 0,
        public: r.public !== false,
        createdBy: r.createdBy,
      })),
      cost: DOWNLOAD_COST,
    });
  }

  // ── 详情 ──
  if (action === 'one') {
    const id = toId((req.query && req.query.id) || (req.body && req.body.id));
    if (!id) return res.status(400).json({ success: false, message: 'Bad id' });
    const r = await col.findOne({ _id: id, deleted: { $ne: true } });
    if (!r) return res.status(404).json({ success: false, message: 'Not found' });
    if (!isAdmin && r.public === false) return res.status(403).json({ success: false, message: 'Forbidden' });
    return res.status(200).json({
      success: true,
      id: String(r._id),
      name: r.name,
      paper: r.paper,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      downloads: r.downloads || 0,
      cost: DOWNLOAD_COST,
    });
  }

  // ── 编辑（管理员）──
  if (action === 'update') {
    if (!isAdmin) return res.status(403).json({ success: false, message: 'Admin only' });
    const body = req.body || {};
    const id = toId(body.id);
    if (!id) return res.status(400).json({ success: false, message: 'Bad id' });
    const upd = { updatedAt: new Date() };
    if (typeof body.name === 'string') upd.name = body.name.slice(0, 200);
    if (body.paper && typeof body.paper === 'object') upd.paper = body.paper;
    if (typeof body.public === 'boolean') upd.public = body.public;
    const r = await col.updateOne({ _id: id, deleted: { $ne: true } }, { $set: upd });
    return res.status(200).json({ success: true, modified: r.modifiedCount });
  }

  // ── 删除（管理员，软删）──
  if (action === 'delete') {
    if (!isAdmin) return res.status(403).json({ success: false, message: 'Admin only' });
    const id = toId((req.body && req.body.id) || (req.query && req.query.id));
    if (!id) return res.status(400).json({ success: false, message: 'Bad id' });
    const r = await col.updateOne({ _id: id }, { $set: { deleted: true, updatedAt: new Date() } });
    return res.status(200).json({ success: true, modified: r.modifiedCount });
  }

  // ── 下载（每次 100k token）──
  if (action === 'download') {
    const id = toId((req.body && req.body.id) || (req.query && req.query.id));
    if (!id) return res.status(400).json({ success: false, message: 'Bad id' });
    const row = await col.findOne({ _id: id, deleted: { $ne: true } });
    if (!row) return res.status(404).json({ success: false, message: 'Not found' });
    if (!isAdmin && row.public === false) return res.status(403).json({ success: false, message: 'Forbidden' });

    if (!isAdmin) {
      const bal = await getTokenBalance(db, username);
      const have = Number(bal && (bal.daily + bal.global)) || 0;
      if (have < DOWNLOAD_COST) {
        return res.status(402).json({
          success: false,
          code: 'NEED_TOKENS',
          message: 'Downloading a paper costs ' + DOWNLOAD_COST + ' tokens',
          have,
          need: DOWNLOAD_COST,
        });
      }
      await consumeTokens(db, username, DOWNLOAD_COST);
    }

    // 已经有渲染好的 PDF 就直接跳过去，函数里只剩一次计数
    if (row.pdfUrl && row.pdfPublicId) {
      await col.updateOne({ _id: id }, { $inc: { downloads: 1 } });
      res.setHeader('Cache-Control', 'no-store');
      return res.redirect(302, attachmentUrl(row.pdfUrl, row.name));
    }

    const { pdf } = await renderPaperPdf(row.paper, {});

    // 渲染完顺手存一份，下次不用再起 Chromium
    if (pdfCacheEnabled()) {
      try {
        const pid = pdfPublicId(String(row._id), row.paper);
        const url = await uploadPdf(pdf, pid);
        await col.updateOne({ _id: id }, { $set: { pdfUrl: url, pdfPublicId: pid, pdfCachedAt: new Date() } });
      } catch (e) {
        console.error('[gen-papers] pdf cache failed', e && e.message);
      }
    }

    await col.updateOne({ _id: id }, { $inc: { downloads: 1 } });
    const safe = String(row.name || 'paper').replace(/[^\w\-\u4e00-\u9fa5 ]+/g, '').trim() || 'paper';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="' + safe + '.pdf"');
    return res.status(200).send(pdf);
  }

  return res.status(400).json({ success: false, message: 'Unknown action' });
}

export default wrapHandler(handler);