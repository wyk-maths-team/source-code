// api/gen-paper.js —— 管理員生成一份 HKDSE M2 模擬卷（JSON）
//
// 流程：參數 → 抽題計劃 → 分批叫 DeepSeek → 校驗/修補 → 回傳 { meta, questions }
// 本檔不含扣費；扣費請在 verifyToken 之後按 usage 接上（usage 已一併回傳）。
//
// POST body:
// {
//   count: 13,                 // 題數（全選範圍時鎖死 13，最多 20）
//   topics: ["binomial", ...], // 勾選範圍；空陣列或全選 → 全範圍
//   difficulty: 0..4,
//   divergence: 0..100,
//   withExamples: true,        // 是否附難度樣例（附了發散性會降低）
//   year: 2026, set: "Set 1", paperCode: "2026-DSE-MATH-EP(M2)"
// }

import crypto from 'node:crypto';
import { connectToDatabase } from './_db.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { verifyToken } from '../lib/auth.js';
import { wrapHandler } from '../lib/errors.js';
import { askDeepSeekAPI, askDeepSeekStream } from '../lib/deepseek-api.js';
import {
  normalizeRequest,
  planPaper,
  buildBatchPrompt,
  systemPrompt,
  parseModelJson,
  validatePaper,
  validateQuestion,
  lintQuestion,
  MIN_QUESTIONS,
  MAX_QUESTIONS,
  LOCKED_COUNT,
} from '../lib/paper-spec.js';

export const config = { maxDuration: 300 };

const CONCURRENCY = 3;          // 同時打幾批 DeepSeek
const BATCH_A = 4;              // Section A 每批題數
const BATCH_B = 2;              // Section B 每批題數（長題，token 多）
const MAX_ATTEMPTS = 3;
const DEFAULT_PAPER_NAME = 'WYK Math Team-AI Generated';

/** 依部別切批 */
function chunkPlan(plan) {
  const batches = [];
  const push = (items) => { if (items.length) batches.push(items); };
  const a = plan.filter((q) => q.section === 'A');
  const b = plan.filter((q) => q.section === 'B');
  for (let i = 0; i < a.length; i += BATCH_A) push(a.slice(i, i + BATCH_A));
  for (let i = 0; i < b.length; i += BATCH_B) push(b.slice(i, i + BATCH_B));
  return batches;
}

/** 叫一次 DeepSeek，回傳該批題目（可能少於要求） */
async function runBatch(items, req, log, onDelta) {
  let lastErr = null;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const t0 = Date.now();
    try {
      const opts = {
        system: systemPrompt(req.withExamples),
        maxTokens: items.length >= 3 ? 120000 : 80000,
        timeoutMs: 300_000,
        model: process.env.PAPER_MODEL || 'deepseek-flash',
        effort: 'high',
      };
      if (onDelta) opts.onDelta = onDelta;
      const r = onDelta
        ? await askDeepSeekStream(buildBatchPrompt(items, req), opts)
        : await askDeepSeekAPI(buildBatchPrompt(items, req), opts);
      const data = parseModelJson(r.content);
      const qs = (data.questions || []).filter(Boolean);
      if (!qs.length) throw new Error('empty questions');
      // 用計劃裡的主題/難度覆寫模型自報值，避免它偷換題型
      const fixed = qs.map((q, i) => {
        const planItem = items[i] || items[items.length - 1];
        return {
          ...q,
          no: planItem.no,
          topic: planItem.topic,
          level: planItem.level,
          section: planItem.section,
          extra: planItem.section === 'B' ? 1 : 0,
        };
      });
      return { questions: fixed, usage: r.usage || null, ms: Date.now() - t0, attempt };
    } catch (e) {
      lastErr = e;
      log.push(`batch ${items.map((x) => x.no).join(',')} attempt ${attempt}: ${String(e.message).slice(0, 140)}`);
      if (attempt < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, 1200 * attempt));
    }
  }
  throw lastErr || new Error('batch failed');
}

/** 有限併發 */
async function runPool(tasks, limit) {
  const results = new Array(tasks.length);
  let cursor = 0;
  async function worker() {
    while (cursor < tasks.length) {
      const i = cursor++;
      results[i] = await tasks[i]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

/**
 * 純生成邏輯（不涉 HTTP，方便測試與之後復用）
 * @returns {{paper:object, usage:object, plan:Array, warnings:string[], log:string[]}}
 */
export async function generatePaper(body, onDelta) {
  const req = normalizeRequest(body || {});
  const { meta, plan } = planPaper(req);
  const log = [];
  const warnings = [];

  const batches = chunkPlan(plan);
  const usage = { prompt: 0, completion: 0, total: 0, cached: 0, miss: 0 };

  const results = await runPool(
    batches.map((items) => () => runBatch(items, req, log, onDelta)),
    CONCURRENCY
  );

  let questions = [];
  for (const r of results) {
    questions.push(...r.questions);
    if (r.usage) {
      for (const k of Object.keys(usage)) usage[k] += Number(r.usage[k]) || 0;
    }
  }

  // 依題號排序並補齊
  questions.sort((x, y) => Number(x.no) - Number(y.no));

  // 校驗；不合格的題目單獨重生成一次
  const byNo = new Map(questions.map((q) => [String(q.no), q]));
  const bad = [];
  for (const item of plan) {
    const q = byNo.get(item.no);
    const problems = q ? validateQuestion(q) : ['missing'];
    if (problems.length) bad.push({ item, problems });
  }

  if (bad.length) {
    log.push(`repairing ${bad.length} item(s): ${bad.map((b) => b.item.no).join(',')}`);
    const repairs = await runPool(
      bad.map(({ item }) => () => runBatch([item], req, log, onDelta).then((r) => r.questions[0]).catch(() => null)),
      2
    );
    bad.forEach(({ item }, i) => {
      const fixedQ = repairs[i];
      if (fixedQ && validateQuestion(fixedQ).length === 0) {
        byNo.set(item.no, fixedQ);
      } else {
        warnings.push(`Q${item.no} failed validation and could not be repaired`);
      }
    });
  }

  questions = plan
    .map((item) => byNo.get(item.no))
    .filter(Boolean);

  const paper = {
    meta: {
      ...meta,
      title: 'WYK Math Team-AI Generated',
      year: req.year,
      code: req.paperCode || `${req.year}-DSE-MATH-EP(M2)`,
      set: req.set || '',
      source: 'HONG KONG EXAMINATIONS AND ASSESSMENT AUTHORITY',
      exam: 'HONG KONG DIPLOMA OF SECONDARY EDUCATION EXAMINATION',
      generator: 'api/gen-paper',
    },
    questions,
  };

  const paperProblems = validatePaper(questions, plan);
  if (paperProblems.length) warnings.push(...paperProblems);

  // 版面層提醒：斜槓分數、非 $ 定界符、中文殘留
  for (const q of questions) {
    for (const m of lintQuestion(q)) warnings.push(`Q${q.no}: ${m}`);
  }

  return { paper, usage, plan, warnings, log, request: req };
}

// ─────────────── 缓存与持久化 ───────────────
// 同一组参数再点一次生成，直接回上一次的结果，不再烧 token。
// 缓存键只看影响题目内容的参数；管理员起的名字和时间戳不进键。
function cacheKeyOf(req) {
  const norm = {
    count: req.count,
    topics: [...(req.topics || [])].sort(),
    difficulty: req.difficulty,
    divergence: req.divergence,
    withExamples: !!req.withExamples,
    year: req.year,
    set: req.set || '',
    paperCode: req.paperCode || '',
  };
  return crypto.createHash('sha1').update(JSON.stringify(norm)).digest('hex');
}

async function savePaper(db, { name, cacheKey, paper, usage, request, createdBy }) {
  const now = new Date();
  const doc = {
    name: name || DEFAULT_PAPER_NAME,
    cacheKey,
    request,
    paper,
    usage: usage || null,
    createdBy,
    createdAt: now,
    updatedAt: now,
    public: true,
    downloads: 0,
  };
  const r = await db.collection('genpapers').insertOne(doc);
  return { ...doc, _id: r.insertedId };
}

async function handler(req, res) {
  if (!(await applyRateLimit(req, res))) return;
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, message: 'Method not allowed' });
  }

  const decoded = await verifyToken(req);
  if (!decoded) return res.status(401).json({ success: false, message: 'Unauthorized' });
  const isAdmin = decoded.role === 'admin' || decoded.role === 'root';
  if (!isAdmin) return res.status(403).json({ success: false, message: 'Admin only' });
  req.user = { username: decoded.username, role: decoded.role };

  const body = req.body && typeof req.body === 'object' ? req.body : {};

  // 基本參數檢查（細節在 normalizeRequest 內夾住）
  const count = Number(body.count);
  if (Number.isFinite(count) && (count < MIN_QUESTIONS || count > MAX_QUESTIONS)) {
    return res.status(400).json({
      success: false,
      message: `count must be between ${MIN_QUESTIONS} and ${MAX_QUESTIONS}`,
    });
  }
  const topics = Array.isArray(body.topics) ? body.topics : [];
  if (topics.length && topics.length !== 13 && Number.isFinite(count) && count === LOCKED_COUNT) {
    // 允許，但提醒：非全選時 13 題仍可
  }

  const wantsStream = body.stream === true || (req.query && req.query.stream === '1');

  // ── 流式：先把 AI 的思考过程推过去，最后再补一条 result ──
  if (wantsStream) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    // JSON.stringify 抛错时也要给前端一条能读的消息，否则只剩 "chars is not defined" 这种
    // 内部错误名，看不出是发消息这一步挂的还是生成挂的。
    const send = (obj) => {
      let line;
      try {
        line = JSON.stringify(obj);
      } catch (e) {
        try { res.write('data: ' + JSON.stringify({ type: 'error', message: 'serialize failed: ' + String(e && e.message) }) + '\n\n'); } catch (_) {}
        return;
      }
      try { res.write('data: ' + line + '\n\n'); } catch (e) {}
    };
    const done = () => { try { res.write('event: end\ndata: {}\n\n'); res.end(); } catch (e) {} };

    const dbS = await connectToDatabase();
    const normS = normalizeRequest(body);
    const keyS = cacheKeyOf(normS);

    if (body.force !== true) {
      const hit = await dbS.collection('genpapers').findOne({ cacheKey: keyS, deleted: { $ne: true } });
      if (hit) {
        send({ type: 'cached', id: String(hit._id), name: hit.name });
        send({ type: 'result', success: true, cached: true, id: String(hit._id), name: hit.name, paper: hit.paper, meta: hit.paper && hit.paper.meta });
        return done();
      }
    }

    // 单次生成最多转发这么多 reasoning 字符。三批并发时 reasoning 加起来能到几十万，
    // 全推过去浏览器就算有环形缓冲也要处理很久。超出部分丢弃。
    const MAX_REASONING_CHARS = 60000;
    const MAX_CONTENT_CHARS = 40000;
    let rChars = 0;
    let cChars = 0;
    let trimmed = false;

    // 模型一次可能吐一个字符，逐条转发等于给浏览器灌几十万个小 SSE 帧。
    // 攒够 GROUP 个字符（或遇到换行）再发，帧数掉一个量级。
    const GROUP = 100;
    let rBuf = '';
    let cBuf = '';
    const flushReasoning = () => {
      if (!rBuf) return;
      send({ type: 'reasoning', text: rBuf });
      rBuf = '';
    };
    const flushContent = () => {
      if (!cBuf) return;
      send({ type: 'content', text: cBuf });
      cBuf = '';
    };

    try {
      const out = await generatePaper(body, (d) => {
        if (d.type === 'reasoning') {
          if (rChars >= MAX_REASONING_CHARS) { trimmed = true; return; }
          rChars += d.text.length;
          rBuf += d.text;
          if (rBuf.length >= GROUP || rBuf.includes('\n')) flushReasoning();
        } else if (d.type === 'content') {
          if (cChars >= MAX_CONTENT_CHARS) { trimmed = true; return; }
          cChars += d.text.length;
          cBuf += d.text;
          if (cBuf.length >= GROUP || cBuf.includes('\n')) flushContent();
        }
      });
      flushReasoning();
      flushContent();
      if (trimmed) send({ type: 'trimmed', reasoningChars: rChars, contentChars: cChars });
      const saved = await savePaper(dbS, {
        name: body.name,
        cacheKey: keyS,
        paper: out.paper,
        usage: out.usage,
        request: out.request || normS,
        createdBy: req.user.username,
      });
      send({
        type: 'result', success: true, cached: false,
        id: String(saved._id), name: saved.name,
        paper: out.paper, meta: out.paper.meta,
        warnings: out.warnings || [], usage: out.usage, reasoningChars: rChars,
      });
    } catch (err) {
      console.error('[gen-paper:stream]', err);
      send({ type: 'error', message: String(err && err.message || err).slice(0, 300) });
    }
    return done();
  }

  const db = await connectToDatabase();

  // 先规范化一次，缓存键和生成用的是同一组参数
  const normReq = normalizeRequest(body);
  const key = cacheKeyOf(normReq);
  const force = body.force === true;          // 管理员可强制重新生成

  if (!force) {
    const hit = await db.collection('genpapers').findOne({ cacheKey: key, deleted: { $ne: true } });
    if (hit) {
      return res.status(200).json({
        success: true,
        cached: true,
        id: String(hit._id),
        name: hit.name,
        paper: hit.paper,
        meta: hit.paper && hit.paper.meta,
        usage: null,
        warnings: [],
        request: hit.request,
      });
    }
  }

  try {
    const out = await generatePaper(body);
    const saved = await savePaper(db, {
      name: body.name,
      cacheKey: key,
      paper: out.paper,
      usage: out.usage,
      request: out.request || normReq,
      createdBy: req.user.username,
    });

    // TODO(扣費)：用 out.usage 走 lib/token.js 的 consumeTokens，
    //             與 api/paper.js 的 markCostFor 同一套公式（cached + 50×miss + 200×out）。
    return res.status(200).json({
      success: true,
      cached: false,
      id: String(saved._id),
      name: saved.name,
      paper: out.paper,
      meta: out.paper.meta,
      usage: out.usage,
      warnings: out.warnings,
      log: out.log,
      request: out.request,
    });
  } catch (err) {
    console.error('[gen-paper]', err);
    return res.status(502).json({
      success: false,
      message: 'Generation failed',
      detail: String(err && err.message ? err.message : err).slice(0, 300),
    });
  }
}

export default wrapHandler(handler);
