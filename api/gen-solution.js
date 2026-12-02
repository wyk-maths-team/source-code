// api/gen-solution.js —— 為一份已生成的卷子寫解答（marking scheme）
//
// 三種用法：
//   POST /api/gen-solution                        { paper | paperId, numbers?, format?: "json" }
//   POST /api/gen-solution                        { paperId, background: true }
//        → 202 { jobId, subscribe } ，進度走 /api/gen-paper?job=<id>
//   POST /api/gen-solution?format=pdf             { paper | paperId }
//        → application/pdf
//
// 生成完會把解答寫回 genpapers 文檔的 ms 欄位，列表頁靠它決定顯示「Gen ans」還是「Regen ans」。
import { applyRateLimit } from '../lib/rateLimit.js';
import { verifyToken } from '../lib/auth.js';
import { wrapHandler } from '../lib/errors.js';
import { askDeepSeekAPI } from '../lib/deepseek-api.js';
import { waitUntil } from '@vercel/functions';
import { createJob, patchJob, setProgress, finishJob, failJob } from '../lib/gen-job.js';
import {
  solutionSystemPrompt, buildSolutionPrompt, parseSolution, validateSolution, sumMarks,
} from '../lib/solution-spec.js';

export const config = {
  maxDuration: 300,
  memory: 1024,
  includeFiles: ['node_modules/katex/dist/**'],
};

const CONCURRENCY = 5;
const MAX_TOKENS = 3600;
const MAX_ATTEMPTS = 2;

async function solveOne(question, system) {
  let lastErr = null;
  let best = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const r = await askDeepSeekAPI(buildSolutionPrompt(question), {
        system,
        maxTokens: MAX_TOKENS,
        timeoutMs: 200000,
      });
      const sol = parseSolution(r);
      sol.no = String(question.no);
      const problems = validateSolution(sol, question);
      if (!problems.length) return { sol, problems: [], usage: r.usage || null };
      lastErr = problems;
      if (!best || problems.length < validateSolution(best, question).length) best = sol;
    } catch (e) {
      lastErr = [String(e && e.message || e)];
    }
  }
  if (best) return { sol: best, problems: lastErr || [], usage: null };
  return { sol: { no: String(question.no), total: 0, steps: [] }, problems: lastErr || ['failed'], usage: null };
}

async function pool(tasks, limit) {
  const out = new Array(tasks.length);
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const i = cursor++;
      out[i] = await tasks[i]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return out;
}

/** 併發解完整份卷；onProgress 用來餵後台任務的進度 */
export async function generateSolutions(paper, body = {}, onProgress) {
  const want = Array.isArray(body.numbers) && body.numbers.length
    ? new Set(body.numbers.map(String))
    : null;
  const targets = paper.questions.filter((q) => !want || want.has(String(q.no)));
  const system = solutionSystemPrompt();

  let done = 0;
  const results = await pool(targets.map((q) => async () => {
    const r = await solveOne(q, system);
    done++;
    if (onProgress) {
      onProgress({
        stage: 'solve', done, total: targets.length,
        pc: Math.round((done / targets.length) * 100), items: String(q.no),
      });
    }
    return r;
  }), CONCURRENCY);

  const solutions = results.map((r) => ({
    no: r.sol.no,
    total: sumMarks(r.sol.steps) || Number(String(r.sol.total || '').replace(/\D/g, '')) || 0,
    steps: r.sol.steps,
  }));
  const warnings = [];
  const usage = { prompt: 0, completion: 0, total: 0, cached: 0, miss: 0 };
  results.forEach((r, i) => {
    if (r.problems && r.problems.length) {
      warnings.push(`Q${solutions[i].no}: ${r.problems.slice(0, 2).join('; ')}`);
    }
    if (r.usage) for (const k of Object.keys(usage)) usage[k] += Number(r.usage[k]) || 0;
  });

  return { solutions, warnings, usage };
}

async function saveMs(db, paperId, solutions, user) {
  const { ObjectId } = await import('mongodb');
  await db.collection('genpapers').updateOne(
    { _id: new ObjectId(String(paperId)) },
    { $set: { ms: { solutions, generatedAt: new Date(), by: user } } }
  );
}

async function handler(req, res) {
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ success: false, message: 'Method not allowed' });

  const decoded = await verifyToken(req);
  if (!decoded) return res.status(401).json({ success: false, message: 'Unauthorized' });
  const isAdmin = decoded.role === 'admin' || decoded.role === 'root';
  if (!isAdmin) return res.status(403).json({ success: false, message: 'Admin only' });

  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const { connectToDatabase } = await import('./_db.js');
  const db = await connectToDatabase();

  let paper = body.paper;
  if (!paper && body.paperId) {
    const { ObjectId } = await import('mongodb');
    const doc = await db.collection('genpapers').findOne({ _id: new ObjectId(String(body.paperId)) });
    if (!doc) return res.status(404).json({ success: false, message: 'Paper not found' });
    paper = doc.paper;
    // 已有解答且沒強制重做 → 直接用現成的（但要求 PDF 時仍要渲染後回 PDF）
    if (!body.force && doc.ms && doc.ms.solutions && doc.ms.solutions.length) {
      if (String(req.query.format || body.format || '') === 'pdf') {
        const { renderSolutionPdf } = await import('./render-paper.js');
        const out = await renderSolutionPdf(doc.paper, doc.ms.solutions, {
          title: body.title || 'MARKING SCHEME',
          subtitle: body.subtitle || '',
        });
        const nm = `${out.code}.pdf`;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition',
          `attachment; filename="${nm.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(nm)}`);
        return res.status(200).send(out.pdf);
      }
      return res.status(200).json({
        success: true, cached: true, solutions: doc.ms.solutions, warnings: [],
        generatedAt: doc.ms.generatedAt,
      });
    }
  }

  if (!paper || !Array.isArray(paper.questions) || !paper.questions.length) {
    return res.status(400).json({ success: false, message: 'paper.questions is required' });
  }

  // ── 後台任務：立刻返回 jobId，進度走 /api/gen-paper?job= ──
  if (body.background === true) {
    const jobId = await createJob(db, {
      request: { paperId: body.paperId || null, numbers: body.numbers || null },
      cacheKey: null,
      createdBy: decoded.username,
    });

    const runJob = async () => {
      const d2 = await connectToDatabase();
      try {
        await patchJob(d2, jobId, { status: 'running' });
        const out = await generateSolutions(paper, body, (p) => {
          setProgress(d2, jobId, p).catch(() => {});
        });
        if (body.paperId) await saveMs(d2, body.paperId, out.solutions, decoded.username);
        await finishJob(d2, jobId, {
          solutions: out.solutions, usage: out.usage, warnings: out.warnings,
        });
        await patchJob(d2, jobId, { msId: body.paperId || null });
      } catch (e) {
        console.error('[gen-solution:job]', e);
        await failJob(d2, jobId, e && e.message);
      }
    };

    try { waitUntil(runJob()); } catch (e) { runJob(); }

    return res.status(202).json({
      success: true, jobId, subscribe: `/api/gen-paper?job=${jobId}`,
    });
  }

  const t0 = Date.now();
  const out = await generateSolutions(paper, body);

  if (body.paperId) {
    try { await saveMs(db, body.paperId, out.solutions, decoded.username); }
    catch (e) { out.warnings.push('saving ms failed: ' + String(e && e.message || e).slice(0, 120)); }
  }

  if (String(req.query.format || body.format || '') === 'pdf') {
    const { renderSolutionPdf } = await import('./render-paper.js');
    const { pdf, code } = await renderSolutionPdf(paper, out.solutions, {
      title: body.title || 'MARKING SCHEME',
      subtitle: body.subtitle || '',
    });
    const name = `${code}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition',
      `attachment; filename="${name.replace(/[^\x20-\x7E]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    return res.status(200).send(pdf);
  }

  return res.status(200).json({
    success: true, solutions: out.solutions, warnings: out.warnings,
    usage: out.usage, elapsedMs: Date.now() - t0,
  });
}

/** 題目被改過（重新生成過）就視為舊解答 */
async function isStale(doc) {
  const gen = doc.ms && doc.ms.generatedAt ? new Date(doc.ms.generatedAt).getTime() : 0;
  const upd = doc.updatedAt ? new Date(doc.updatedAt).getTime() : 0;
  return gen > 0 && upd > gen + 1000;
}

export default wrapHandler(handler);
