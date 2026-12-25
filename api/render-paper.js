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

// Chromium 需要較大記憶體。includeFiles 只在 vercel.json 的 functions 裡設定——
// 寫在這個 config 物件裡時 Vercel 認不出「這是個函數」，整支檔案會被跳過，
// 於是 functions 的 glob 就報 unused_function。
export const config = {
  maxDuration: 300,
  memory: 1024,
};

const RENDER_TIMEOUT_MS = 120_000;

/**
 * 渲染器只允許「純文件」：所有非 data: 的請求（file://、http(s)、ftp、ws…）
 * 一律中止，避免任何注入/遠端資源把本機檔案或內網資訊帶出去。
 * 配合 lib/paper-html.js 的嚴格轉義 + CSP，形成兩層防線。
 */
async function lockDownPage(page) {
  await page.route('**/*', (route) => {
    let url = '';
    try { url = route.request().url(); } catch { /* ignore */ }
    if (/^data:/i.test(url)) return route.continue().catch(() => {});
    return route.abort('blockedbyclient').catch(() => {});
  });
  page.on('dialog', (d) => { d.dismiss().catch(() => {}); });
}

/**
 * Vercel 用 @sparticuz/chromium 带的二进制，本机用 playwright 自带的 Chromium。
 *
 * 之前这里 catch 掉所有错误再往下走，线上就会报
 *   "Executable doesn't exist at ~/.cache/ms-playwright/..."
 * 看不出真正的原因。现在把第一次失败的信息带上。
 */
async function launchBrowser() {
  const onServerless = !!(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

  let sparticuzErr = null;
  try {
    const sparticuz = await import('@sparticuz/chromium');
    const pw = await import('playwright-core');
    const chromium = sparticuz.default || sparticuz;
    return await pw.chromium.launch({
      args: [...(chromium.args || []), '--font-render-hinting=none'],
      executablePath: await chromium.executablePath(),
      headless: true,
    });
  } catch (e) {
    sparticuzErr = e;
  }

  // 无服务器环境没有本地 Chromium，别让 playwright 去 ~/.cache 找
  if (onServerless) {
    throw new Error(
      'serverless Chromium unavailable: ' +
      String(sparticuzErr && sparticuzErr.message || sparticuzErr).slice(0, 300)
    );
  }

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
    await lockDownPage(page);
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

/**
 * 解答（marking scheme）→ PDF。與卷子共用同一套 Chromium 啟動與 DSE 版式資源。
 * @param {object} paper      題目卷
 * @param {Array}  solutions  [{ no, total, steps:[{t,m,n}] }]
 */
export async function renderSolutionPdf(paper, solutions, opts = {}) {
  if (!Array.isArray(solutions) || !solutions.length) throw new Error('solutions is empty');
  const { renderSolutionHTML } = await import('../lib/solution-html.js');
  const html = renderSolutionHTML(paper, solutions, opts);

  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width: 1240, height: 1754 } });
    await lockDownPage(page);
    page.setDefaultTimeout(RENDER_TIMEOUT_MS);
    await page.setContent(html, { waitUntil: 'load', timeout: RENDER_TIMEOUT_MS });
    await page.waitForFunction(() => document.body.dataset.ready === '1', { timeout: RENDER_TIMEOUT_MS });

    const pdf = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
    });

    const meta = (paper && paper.meta) || {};
    return { pdf: Buffer.from(pdf), code: (meta.code || 'paper') + '-MS' };
  } finally {
    await browser.close();
  }
}

/** RFC 5987 檔名（支援中文/空格） */function contentDisposition(name, inline) {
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
  return doc || null;
}

async function handler(req, res) {
  if (!(await applyRateLimit(req, res))) return;
  if (req.method === 'OPTIONS') return res.status(200).end();

  const decoded = await verifyToken(req);
  if (!decoded) return res.status(401).json({ success: false, message: 'Unauthorized' });
  const isAdmin = decoded.role === 'admin' || decoded.role === 'root';

  const inline = String(req.query.inline || (req.body && req.body.inline) || '') === '1';

  let paper = null;
  let source = '';

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const paperId = req.query.id || body.paperId;

  try {
    if (body.paper && Array.isArray(body.paper.questions)) {
      // 任意 paper JSON 只有管理員可以送進來渲染；學生只能渲染已存檔的公開試卷。
      if (!isAdmin) {
        return res.status(403).json({ success: false, message: 'Admin only for ad-hoc papers; use ?id= of a stored paper' });
      }
      paper = body.paper;
      source = 'body';
    } else if (paperId) {
      const doc = await loadPaperFromDb(paperId);
      if (!doc || doc.deleted === true) {
        return res.status(404).json({ success: false, message: 'Paper not found' });
      }
      if (!isAdmin && doc.public === false) {
        return res.status(403).json({ success: false, message: 'Forbidden' });
      }
      paper = doc.paper;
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
      ...(isAdmin ? { detail: String(err && err.message ? err.message : err).slice(0, 300) } : {}),
    });
  }
}

export default wrapHandler(handler);
