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
import { pdfCacheEnabled, pdfPublicId, uploadPdf, signedDownloadUrl } from '../lib/pdf-cache.js';

export const config = { maxDuration: 300, memory: 1024 };

const DOWNLOAD_COST = 100_000;

/** 探一下 URL 能不能取。HEAD 被拒就退回一字节的 GET。 */
async function probeUrl(url) {
  try {
    const h = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(6000) });
    if (h.ok) return true;
  } catch (e) { /* 往下试 GET */ }
  try {
    const g = await fetch(url, { method: 'GET', headers: { Range: 'bytes=0-0' }, signal: AbortSignal.timeout(6000) });
    return g.ok || g.status === 206;
  } catch (e) {
    return false;
  }
}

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
      projection: {
        name: 1, createdAt: 1, updatedAt: 1, 'paper.meta': 1, downloads: 1, public: 1, createdBy: 1,
        'ms.generatedAt': 1, 'ms.solutions': 1,
      },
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
        hasMs: !!(r.ms && r.ms.solutions && r.ms.solutions.length),
        msAt: (r.ms && r.ms.generatedAt) || null,
        msCount: (r.ms && r.ms.solutions && r.ms.solutions.length) || 0,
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
      public: r.public !== false,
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
    let touched = false;

    if (typeof body.name === 'string' && body.name.trim()) {
      upd.name = body.name.trim().slice(0, 200);
      touched = true;
    }
    if (typeof body.public === 'boolean') {
      upd.public = body.public;
      touched = true;
    }
    // meta 只允许改这几个展示字段，不让它顺手把 questions 冲掉
    if (body.meta && typeof body.meta === 'object') {
      const cur = await col.findOne({ _id: id }, { projection: { 'paper.meta': 1 } });
      const meta = Object.assign({}, (cur && cur.paper && cur.paper.meta) || {});
      for (const k of ['title', 'code', 'set', 'year', 'session1']) {
        if (body.meta[k] !== undefined) meta[k] = body.meta[k];
      }
      upd['paper.meta'] = meta;
      touched = true;
    }
    // 整份 paper 换掉（极少用），但必须带 questions，否则当没传
    if (body.paper && typeof body.paper === 'object' && Array.isArray(body.paper.questions)) {
      upd.paper = body.paper;
      touched = true;
    }

    if (!touched) {
      return res.status(400).json({ success: false, message: 'Nothing to update' });
    }

    // 任何一次编辑都让已渲染的 PDF 作废：下一次下载重新渲染，不碰 AI。
    // Cloudinary 的 public_id 里已经带了 questions 的指纹，但改名字不会让指纹变，
    // 所以这里显式把指针清掉，避免下载到旧标题的版本。
    const r = await col.updateOne(
      { _id: id, deleted: { $ne: true } },
      { $set: upd, $unset: { pdfUrl: '', pdfPublicId: '', pdfCachedAt: '', pdfBlob: '', pdfBytes: '' } }
    );
    return res.status(200).json({ success: true, modified: r.modifiedCount, pdfInvalidated: true });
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

    // 第一优先：Cloudinary 上已经渲染好的那份。先探一次，拿不到才动手渲染——
    // 这个账号现在拒绝交付 PDF，所以探测这一步不能省，否则学生拿到的是 CDN 的 401。
    if (row.pdfPublicId) {
      const signed = signedDownloadUrl(row.pdfPublicId, row.name);
      if (signed && await probeUrl(signed)) {
        await col.updateOne({ _id: id }, { $inc: { downloads: 1 } });
        res.setHeader('Cache-Control', 'no-store');
        return res.redirect(302, signed);
      }
    }

    // Cloudinary 没有或者已经不可用：现场渲染。渲染完再试着传一次，
    // 传不上去也不影响本次下载，反正绝不往 Mongo 里塞二进制。
    const { pdf } = await renderPaperPdf(row.paper, {});

    if (pdfCacheEnabled()) {
      try {
        const pid = pdfPublicId(String(row._id), row.paper);
        const url = await uploadPdf(pdf, pid);
        await col.updateOne({ _id: id }, {
          $set: { pdfUrl: url, pdfPublicId: pid, pdfCachedAt: new Date() },
          $unset: { pdfBlob: '', pdfBytes: '' },
        });
      } catch (e) {
        console.error('[gen-papers] cloudinary upload failed', e && e.message);
        await col.updateOne({ _id: id }, { $unset: { pdfUrl: '', pdfPublicId: '' } }).catch(() => {});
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