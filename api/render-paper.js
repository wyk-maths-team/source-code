// api/render-paper.js —— 試卷 JSON → A4 PDF（直接下載）
//
// 用法
//   POST /api/render-paper            body = { paper } 或 { paperId }
//   GET  /api/render-paper?id=<id>    從 genpapers 集合讀取後渲染
//   附加 &inline=1 則在瀏覽器內預覽（Content-Disposition: inline）
//
// 版面由 lib/paper-html.js 產生，用 Chromium 列印，與 DSE 卷一致。

import { applyRateLimit } from '../lib/rateLimit.js';
import { verifyToken } from '../lib/auth.js';
import { wrapHandler } from '../lib/errors.js';
import { renderPaperHTML } from '../lib/paper-html.js';

// Chromium 需要較大記憶體；includeFiles 讓 KaTeX 的 CSS/字體進到函數包裡
export const config = {
  maxDuration: 300,
  memory: 1024,
  includeFiles: ['node_modules/katex/dist/**'],
};

const RENDER_TIMEOUT_MS = 120_000;

/** Vercel 用 @sparticuz/chromium，本機/容器用 playwright 自帶的 Chromium */
async function launchBrowser() {
  // 1) Serverless（Vercel）：chromium 二進位由 @sparticuz/chromium 提供
  try {
    const sparticuz = await import('@sparticuz/chromium');
    const pw = await import('playwright-core');
    const chromium = sparticuz.default || sparticuz;
    return await pw.chromium.launch({
      args: [...(chromium.args || []), '--font-render-hinting=none'],
      executablePath: await chromium.executablePath(),
      headless: true,
    });
  } catch { /* 沒裝就往下走 */ }

  // 2) 本機 / 長駐容器：playwright 自帶 Chromium
  const { chromium } = await import('playwright');
  return chromium.launch({ args: ['--font-render-hinting=none'] });
}

/**
 * 純渲染邏輯（方便測試與之後復用）
 * @param {object} paper 試卷 JSON
 * @param {{withCover?:boolean, withFormulas?:boolean}} [opts]
 * @returns {Promise<{pdf:Buffer, pages:number, code:string}>}
 */
export async function renderPaperPdf(paper, opts = {}) {
  if (!paper || !Array.isArray(paper.questions) || !paper.questions.length) {
    throw new Error('paper.questions is empty');
  }
  const html = renderPaperHTML(paper, opts);

  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1240, height: 1754 } });
    page.setDefaultTimeout(RENDER_TIMEOUT_MS);
    await page.setContent(html, { waitUntil: 'load', timeout: RENDER_TIMEOUT_MS });
    // 等分頁 JS 把 body[data-ready] 標上
    await page.waitForFunction(() => document.body.dataset.ready === '1', { timeout: RENDER_TIMEOUT_MS });
    const pages = await page.evaluate(() => document.querySelectorAll('.page').length);

    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
    });

    const code = (paper.meta && paper.meta.code) || 'paper';
    return { pdf: Buffer.from(pdf), pages, code };
  } finally {
    await browser.close();
  }
}

/** RFC 5987 檔名（支援中文/空格） */
function contentDisposition(name, inline) {
  const ascii = name.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const utf8 = encodeURIComponent(name);
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${utf8}`;
}

function fileNameFor(paper) {
  const meta = (paper && paper.meta) || {};
  const code = String(meta.code || 'HKDSE-M2').replace(/[\\/:*?"<>|]/g, '-');
  const set = String(meta.set || '').trim().replace(/[\\/:*?"<>|]/g, '-');
  return set ? `${code} ${set}.pdf` : `${code}.pdf`;
}

async function loadPaperFromDb(id) {
  // 生成卷存這裡；欄位約定：{ _id, owner, paper, createdAt }
  const { connectToDatabase } = await import('./_db.js');
  const db = await connectToDatabase();
  const doc = await db.collection('genpapers').findOne({ _id: String(id) });
  return doc ? doc.paper : null;
}

async function handler(req, res) {
  if (!(await applyRateLimit(req, res))) return;
  if (req.method === 'OPTIONS') return res.status(200).end();

  const decoded = await verifyToken(req);
  if (!decoded) return res.status(401).json({ success: false, message: 'Unauthorized' });

  const inline = String(req.query.inline || (req.body && req.body.inline) || '') === '1';

  let paper = null;
  let source = '';

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const paperId = req.query.id || body.paperId;

  try {
    if (body.paper && Array.isArray(body.paper.questions)) {
      paper = body.paper;
      source = 'body';
    } else if (paperId) {
      paper = await loadPaperFromDb(paperId);
      source = 'db';
    }

    if (!paper) {
      return res.status(400).json({
        success: false,
        message: 'Provide { paper } in the body, or ?id= of a stored paper',
      });
    }

    const t0 = Date.now();
    const { pdf, pages } = await renderPaperPdf(paper, {
      withCover: body.withCover !== false,
      withFormulas: body.withFormulas !== false,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', contentDisposition(fileNameFor(paper), inline));
    res.setHeader('X-Paper-Pages', String(pages));
    res.setHeader('X-Paper-Source', source);
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.setHeader('X-Render-Ms', String(Date.now() - t0));
    return res.status(200).send(pdf);
  } catch (err) {
    console.error('[render-paper]', err);
    return res.status(500).json({
      success: false,
      message: 'Render failed',
      detail: String(err && err.message ? err.message : err).slice(0, 300),
    });
  }
}

export default wrapHandler(handler);
