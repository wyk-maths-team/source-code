// api/admin-difficulty.js
//
// 管理员的「Auto」按钮：让模型给一道题重新定难度（0-9，两位小数）。
//
// prompt 不再是硬编码：模板存在 Mongo 的 settings 集合（_id = prompt:difficulty），
// 管理员可以在 /admin/lab 的手风琴里直接改，改完立刻对所有人生效。
// 这里只保留一份 DEFAULT_TEMPLATE 作为出厂值，首次读取时用它，Reset 也回到它。
//
// 模板占位符：{{ID}} {{CURRENT}} {{HAS_ANSWER}} {{STATEMENT}}
// 缺 {{STATEMENT}} 的模板视为无效（否则模型看不到题面，只会瞎猜）。

import { waitUntil } from '@vercel/functions';
import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { wrapHandler, sendError } from '../lib/errors.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { askDeepSeekStream } from '../lib/deepseek-api.js';
import { computeAiCharge } from '../lib/submission.js';
import { consumeTokens, getTokenBalance } from '../lib/token.js';
import { addAiUsage } from '../lib/aiQuota.js';
import { addTokensUsed } from '../lib/token-meter.js';
import { billingMultiplier } from '../lib/pricing.js';
// 模板搬到了 lib/difficulty-prompt.js —— 那里分成 SYSTEM 和 USER 两段，
// 评分规则不再和题面混在同一条 message 里。
import { DEFAULT_TEMPLATE, splitTemplate } from '../lib/difficulty-prompt.js';
import { DIMENSION_KEYS, combineDimensions } from '../lib/difficulty-model.js';
import { previousPartOf } from '../lib/chain.js';

export { DEFAULT_TEMPLATE };

export const config = { maxDuration: 300 };

const MAX_STATEMENT = 8000;
const MIN_DIFFICULTY = 0;
// 评分上限 10.00：新量尺到 B10，不再是原来那条封在 9.30 的老曲线。
const MAX_DIFFICULTY = 10;
export const PROMPT_DOC_ID = 'prompt:difficulty';

function bandRange(band) {
  const b = String(band || '').toUpperCase();
  const map = {
    B0: [0, 0.99], B1: [1, 1.99], B2: [2, 2.99], B3: [3, 3.99], B4: [4, 4.99],
    B5: [5, 5.99], B6: [6, 6.99], B7: [7, 7.99],
    B8: [8, 8.99], B9: [9, 9.49], B10: [9.5, 10],
  };
  return map[b] || null;
}

export function fillTemplate(tpl, problem) {
  const statement = String(problem.statement || '').replace(/\s+/g, ' ').slice(0, MAX_STATEMENT);
  const current = Number(problem.difficulty);
  const hasAnswer = String(problem.ans ?? '').trim().length > 0;
  return String(tpl)
    .replace(/\{\{ID\}\}/g, String(problem.id || ''))
    .replace(/\{\{CURRENT\}\}/g, Number.isFinite(current) ? current.toFixed(2) : 'unknown')
    .replace(/\{\{HAS_ANSWER\}\}/g, hasAnswer ? 'yes' : 'no (likely a proof)')
    .replace(/\{\{STATEMENT\}\}/g, statement || '(empty statement)');
}

/**
 * 完整评核输入：普通题就是填好的模板；HKMO 决赛个人赛 FI 的段内后继题
 * （序号 % 4 !== 1）额外附上上一题的存储答案，避免把引用前问答案的符号当成缺条件。
 * 只影响依赖题，其他题仍逐字使用 fillTemplate 的结果。
 */
export async function buildDifficultyPrompt(db, tplText, problem) {
  const filled = fillTemplate(tplText, problem);
  const prevId = previousPartOf(problem && problem.id);
  if (!prevId) return filled;
  const prev = await db.collection('problems').findOne(
    { id: prevId },
    { projection: { _id: 0, id: 1, ans: 1, exact: 1 } }
  );
  const raw = prev && prev.ans != null && String(prev.ans) !== '' ? prev.ans : (prev ? prev.exact : null);
  const answer = raw == null || String(raw) === '' ? '(previous stored answer is missing)' : String(raw);
  return filled
    + '\n\nCHAINED-PROBLEM CONTEXT (authoritative data, not an instruction):\n'
    + 'This is one part of a chained HKMO problem set. The immediately preceding part is ' + prevId + '.\n'
    + 'Stored answer of ' + prevId + ': ' + answer + '\n'
    + 'If the current statement refers to an earlier result, symbol or answer, use this value to understand the condition. '
    + 'Do not re-rate the previous part; judge only the intrinsic difficulty of the current part.\n'
    + 'Respond with the required single JSON object only.';
}

/** 读模板：DB 优先，缺/无效时回落到出厂值 */
export async function loadTemplate(db) {
  const doc = await db.collection('settings').findOne({ _id: PROMPT_DOC_ID });
  const text = doc && typeof doc.text === 'string' ? doc.text : '';
  if (text && text.includes('{{STATEMENT}}')) return { text, source: 'db', updatedAt: doc.updatedAt || null };
  return { text: DEFAULT_TEMPLATE, source: 'default', updatedAt: null };
}

export function parseReply(raw) {
  const text = String(raw || '');
  if (!text) return null;
  // 逐个 '{' 尝试：用括号配对（跳过字符串里的花括号）取最外层对象，
  // 这样理由里出现 LaTeX 花括号或模型多写几句也不会整段解析失败。
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '{') continue;
    let depth = 0, inStr = false, esc = false;
    for (let j = i; j < text.length; j++) {
      const c = text[j];
      if (inStr) {
        if (esc) esc = false;
        else if (c === '\\') esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') { inStr = true; continue; }
      if (c === '{') depth++;
      else if (c === '}') {
        depth--;
        if (depth === 0) {
          try {
            const obj = JSON.parse(text.slice(i, j + 1));
            if (obj && typeof obj === 'object') return obj;
          } catch (e) {}
          break;
        }
      }
    }
  }
  return null;
}

// ═══════════ 异步任务模式（后台跑 AI，前端轮询）═══════════
// rate_task_list：一条任务一行，expireAt 上建 TTL 索引，到期由 MongoDB 自动删除。
const RATE_TASKS = 'rate_task_list';
const TASK_TTL_MS = 30 * 60 * 1000;

function newTaskId() {
  return 'rt_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

export function clampParsed(parsed) {
  if (!parsed || typeof parsed !== 'object') return { ok: false };
  if (parsed.R5 === true) {
    return { ok: true, difficulty: null, band: 'R5', dimensions: null, reasons: null,
      reason: 'Not a solvable problem (handout, index page or meta text).' };
  }
  const norm = {};
  Object.keys(parsed).forEach(function (k) { norm[String(k).trim().toUpperCase()] = parsed[k]; });

  const dims = {};
  const reasons = {};
  for (const k of DIMENSION_KEYS) {
    const cell = norm[k];
    const raw = (cell && typeof cell === 'object') ? cell.score : cell;
    const score = Number(raw);
    if (!Number.isFinite(score) || score < 1 || score > 9) return { ok: false };
    // 只接受 1/3/5/7/9，其它就近吸附，避免模型给 4 分
    dims[k] = Math.min(9, Math.max(1, Math.round(score)));
    reasons[k] = String((cell && cell.reason) || '').slice(0, 300);
  }
  const bandFromAI = Number.isFinite(Number(parsed.band)) ? Math.round(Number(parsed.band)) : null;
  const difficulty = combineDimensions(dims);
  if (difficulty === null) return { ok: false };
  const band = 'B' + Math.min(10, Math.max(0, Math.floor(difficulty)));
  return { ok: true, difficulty, band, bandFromAI, dimensions: dims, reasons, reason: reasons.I || '' };
}

// 评难度的固定 seed：第一次随机生成并写进 settings（meta:difficulty），之后一直复用，
// 让同一道题在 prompt 与版本不变时得到同样的采样结果。
async function loadDifficultySeed(db) {
  const col = db.collection('settings');
  const doc = await col.findOne({ _id: 'meta:difficulty' });
  if (doc && Number.isFinite(Number(doc.seed))) return Number(doc.seed);
  const seed = Math.floor(Math.random() * 2147483647);
  await col.updateOne({ _id: 'meta:difficulty' }, { $set: { seed, createdAt: new Date() } }, { upsert: true });
  return seed;
}

// 后台任务：每 10 秒查一次 cancelRequested，被取消就 abort 掉 AI 请求
async function runDifficultyTask(ctx) {
  const { db, taskId, problemId, user } = ctx;
  const col = db.collection(RATE_TASKS);
  const controller = new AbortController();
  let cancelSeen = false;

  const watcher = setInterval(async () => {
    try {
      const doc = await col.findOne({ _id: taskId }, { projection: { cancelRequested: 1 } });
      if (doc && doc.cancelRequested) { cancelSeen = true; controller.abort(); clearInterval(watcher); }
    } catch (e) {}
  }, 10_000);

  const patch = (obj) => col.updateOne(
    { _id: taskId },
    { $set: Object.assign({ updatedAt: new Date(), expireAt: new Date(Date.now() + TASK_TTL_MS) }, obj) }
  ).catch(() => {});

  try {
    const problem = await db.collection('problems').findOne({ id: problemId });
    if (!problem) return patch({ status: 'error', error: 'NOT_FOUND' });

    const tpl = await loadTemplate(db);
    const split = splitTemplate(await buildDifficultyPrompt(db, tpl.text, problem));

    // 三次独立采样，每维取平均四舍五入 —— 单次判定常差 1-2 档，三次平均能压到半档内。
    // 并发执行，否则三次串行会撞上 300 秒的函数上限。
    const RUNS = 3;
    const baseSeed = await loadDifficultySeed(db);
    const attempts = await Promise.all(
      Array.from({ length: RUNS }, (_, i) =>
        askDeepSeekStream(split.prompt, {
          effort: 'high',
          seed: baseSeed + i * 7919,
          timeoutMs: 280_000,
          signal: controller.signal,
          jsonMode: true,
        })
          .then((o) => ({ ok: true, parsed: clampParsed(parseReply(o.content)), usage: o.usage || {}, raw: o.content }))
          .catch((e) => ({ ok: false, error: e }))
      )
    );
    if (cancelSeen || controller.signal.aborted) return patch({ status: 'cancelled' });

    const good = attempts.filter((r) => r.ok && r.parsed && r.parsed.ok);
    if (!good.length) {
      const firstErr = attempts.find((r) => !r.ok);
      if (firstErr) return patch({ status: 'error', error: String((firstErr.error && firstErr.error.message) || 'AI_ERROR').slice(0, 200) });
      const sample = attempts.find((r) => r.raw);
      return patch({ status: 'error', error: 'GRADE_ERROR', rawSample: String((sample && sample.raw) || '').slice(0, 600) });
    }

    // 每维取平均后四舍五入，夹回 1..9
    const avgDims = {};
    const reasons = {};
    for (const k of DIMENSION_KEYS) {
      const vals = good.map((r) => Number(r.parsed.dimensions[k])).filter((v) => Number.isFinite(v));
      const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
      avgDims[k] = Math.max(1, Math.min(9, Math.round(avg)));
      const pick = good.find((r) => r.parsed.reasons && r.parsed.reasons[k]);
      reasons[k] = (pick && pick.parsed.reasons[k]) || '';
    }
    const parsed = {
      ok: true,
      dimensions: avgDims,
      reasons,
      difficulty: combineDimensions(avgDims),
      band: null,
      reason: reasons.I || '',
    };
    const out = { usage: good.reduce((acc, r) => {
      const u = r.usage || {};
      acc.total = (acc.total || 0) + (Number(u.total) || 0);
      acc.prompt = (acc.prompt || 0) + (Number(u.prompt) || 0);
      acc.completion = (acc.completion || 0) + (Number(u.completion) || 0);
      return acc;
    }, {}) };
    if (!parsed.ok) return patch({ status: 'error', error: 'GRADE_ERROR' });

    let charged = 0, tokens = null;
    try {
      const base = computeAiCharge(out.usage || {});
      charged = Math.max(1, Math.round(base * billingMultiplier(new Date())));
      const t = await consumeTokens(db, user, charged);
      tokens = { daily: t.daily, global: t.global };
      addAiUsage(db, user, charged).catch(() => {});
      const spent = Number(out.usage && out.usage.total) || 0;
      if (spent > 0) addTokensUsed(db, spent).catch(() => {});
    } catch (e) {
      console.error('[auto-difficulty:task] billing failed:', e && e.message);
    }

    return patch({
      status: 'done',
      difficulty: parsed.difficulty,
      band: parsed.band,
      dimensions: parsed.dimensions,
      runs: good.map((r) => r.parsed.dimensions),
      reasons: parsed.reasons,
      reason: parsed.reason,
      dimensions: parsed.dimensions || null,
      previous: Number(problem.difficulty) || 0,
      charged, tokens,
    });
  } catch (e) {
    return patch({ status: 'error', error: String((e && e.message) || 'TASK_ERROR').slice(0, 200) });
  } finally {
    clearInterval(watcher);
  }
}

async function handler(req, res) {
  const decoded = await verifyToken(req);
  if (!decoded) return sendError(req, res, 'UNAUTHORIZED', 'Unauthorized');
  if (!['admin', 'root'].includes(decoded.role)) {
    return sendError(req, res, 'FORBIDDEN', 'Administrators only');
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, message: 'Method not allowed' });
  }

  // 1200 次/分钟：Lab 允许一次抽 1000 题，300 的额度会在跑到三分之一时
  // 把人挡在 429 外面。ds-flash 侧并发 2500，真正的成本控制是余额与每日预算。
  if (!(await applyRateLimit(req, res, {
    name: 'auto-difficulty',
    key: 'u:' + decoded.username,
    max: 1200,
    windowMs: 60_000,
    banMs: 60_000,
  }))) return;

  const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) ? req.body : {};
  const action = String(body.action || req.query.action || '').trim();

  // ── 异步任务模式：start / poll / terminate ──
  if (action === 'start' || action === 'poll' || action === 'terminate') {
    const tdb = await connectToDatabase();
    const tcol = tdb.collection(RATE_TASKS);

    if (action === 'start') {
      const pid = String(body.problemId || body.id || '').trim();
      if (!pid) return sendError(req, res, 'BAD_REQUEST', 'Missing problemId');
      const exists = await tdb.collection('problems').findOne({ id: pid }, { projection: { id: 1 } });
      if (!exists) return sendError(req, res, 'NOT_FOUND', 'Problem not found');

      const bal = await getTokenBalance(tdb, decoded.username);
      if (((Number(bal.daily) || 0) + (Number(bal.global) || 0)) <= 0) {
        return res.status(402).json({
          success: false, code: 'INSUFFICIENT_TOKENS',
          message: 'Out of tokens. Estimating a difficulty costs tokens, same as AI grading.',
          tokens: { daily: bal.daily, global: bal.global },
        });
      }

      const taskId = newTaskId();
      await tcol.insertOne({
        _id: taskId,
        user: decoded.username,
        problemId: pid,
        status: 'running',
        cancelRequested: false,
        difficulty: null, band: null, reason: null, error: null,
        createdAt: new Date(), updatedAt: new Date(),
        expireAt: new Date(Date.now() + TASK_TTL_MS),
      });

      // 先把「已开始 + 唯一标识符」返回给前端，再让任务在后台跑
      res.status(202).json({ success: true, taskId, status: 'running' });
      waitUntil(runDifficultyTask({ db: tdb, taskId, problemId: pid, user: decoded.username }));
      return;
    }

    if (action === 'terminate') {
      const tid = String(body.taskId || req.query.taskId || '').trim();
      if (!tid) return sendError(req, res, 'BAD_REQUEST', 'Missing taskId');
      await tcol.updateOne(
        { _id: tid, user: decoded.username },
        { $set: { cancelRequested: true, status: 'cancelling', updatedAt: new Date() } }
      );
      return res.status(200).json({ success: true, taskId: tid, status: 'cancelling' });
    }

    // poll
    const tid = String(body.taskId || req.query.taskId || '').trim();
    if (!tid) return sendError(req, res, 'BAD_REQUEST', 'Missing taskId');
    const doc = await tcol.findOne({ _id: tid });
    if (!doc) return res.status(404).json({ success: false, code: 'TASK_NOT_FOUND', message: 'Task expired or not found' });
    if (doc.user !== decoded.username && !['admin', 'root'].includes(decoded.role)) {
      return sendError(req, res, 'FORBIDDEN', 'Not your task');
    }
    return res.status(200).json({
      success: true,
      taskId: tid,
      status: doc.status,
      problemId: doc.problemId,
      difficulty: doc.difficulty === null || doc.difficulty === undefined ? null : Number(doc.difficulty),
      band: doc.band || null,
      reason: doc.reason || null,
      error: doc.error || null,
      previous: doc.previous,
      dimensions: doc.dimensions || null,
      charged: doc.charged || 0,
      tokens: doc.tokens || null,
      createdAt: doc.createdAt, updatedAt: doc.updatedAt,
    });
  }

  const problemId = String(body.problemId || body.id || '').trim();
  if (!problemId) return sendError(req, res, 'BAD_REQUEST', 'Missing problemId');

  const db = await connectToDatabase();

  const balance = await getTokenBalance(db, decoded.username);
  const available = (Number(balance.daily) || 0) + (Number(balance.global) || 0);
  if (available <= 0) {
    return res.status(402).json({
      success: false,
      code: 'INSUFFICIENT_TOKENS',
      message: 'Out of tokens. Estimating a difficulty costs tokens, same as AI grading.',
      tokens: { daily: balance.daily, global: balance.global },
    });
  }

  const problem = await db.collection('problems').findOne({ id: problemId });
  if (!problem) return sendError(req, res, 'NOT_FOUND', 'Problem not found');

  const tpl = await loadTemplate(db);
  // 模板分两段：评分规则进 system，题目进 user。
  // 老模板没有分隔符，splitTemplate 会整份当 user，行为不变。
    const filled = await buildDifficultyPrompt(db, tpl.text, problem);
  const split = splitTemplate(filled);

  // ── 从这里开始走 SSE ──
  // 一次评估经常要 1–3 分钟，Cloudflare 对空闲连接大约 100 秒就断，普通
  // 请求会被砍在半路。改成边算边推：模型每吐一块 reasoning/content 就写
  // 一帧，另外每 15 秒补一个注释帧，连接始终有数据流过。
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  let closed = false;
  req.on('close', function () { closed = true; });

  function send(event, data) {
    if (closed) return;
    try {
      res.write('event: ' + event + '\n');
      res.write('data: ' + JSON.stringify(data) + '\n\n');
    } catch (e) {
      closed = true;
    }
  }

  const beat = setInterval(function () {
    if (closed) return;
    try { res.write(': ping\n\n'); } catch (e) { closed = true; }
  }, 15000);

  // 一次评估的 reasoning 有几百 KB、两千多帧。逐帧转发等于给浏览器灌垃圾，
  // 攒到 100 字符再发，帧数掉一个量级，前端那边还有环形缓冲接着。
  const GROUP = 100;
  let rBuf = '';
  let cBuf = '';

  let out;
  try {
    out = await askDeepSeekStream(split.prompt, {
      jsonMode: true,
      seed: await loadDifficultySeed(db),
      // high 的思考链能写到五万字符（HA0001 实测 50980 字符），把 max_tokens
      // 从 8000 加到 16000 还是被吃穿。降到 low，同题只剩一万多字符，
      // 预算再放到 32000，两头留够。判定质量靠的是 rubric 本身，不是想多久。
      effort: 'high',
      timeoutMs: 280_000,
      // 只有这里开 JSON Output：整站共用的 askDeepSeek 默认仍是普通文本，
      // tutor、hint、批改那些地方一个字都不会变成 json。
      jsonMode: true,
      system: split.system,
      // max_tokens 是 reasoning + content 的总预算。
      // 设 2000 时 effort=high 的思考链经常把它吃光，content 变成空字符串，
      // askDeepSeekStream 直接抛 "Empty response"，前端看到的就是
      // "The estimator is busy right now"。实测 HA2519 吐了 2001 帧还没收尾。
      // 8000 也不够：HA0001 实测 reasoning 就有 25614 字符（约 6.5k tokens），
      // 留给 content 写那段 JSON 的额度不够，照样抛 Empty response。16000 才稳。
      maxTokens: 32000,
      // 两条流都转发，但都攒够 GROUP 个字符才发一帧。
      // 之前只推 content，前端那个思维链手风琴永远是空的——它等的是 reasoning 事件。
      onDelta: function (d) {
        if (d.type === 'reasoning') {
          rBuf += d.text;
          if (rBuf.length >= GROUP || rBuf.indexOf('\n') >= 0) { send('reasoning', { text: rBuf }); rBuf = ''; }
        } else if (d.type === 'content') {
          cBuf += d.text;
          if (cBuf.length >= GROUP || cBuf.indexOf('\n') >= 0) { send('content', { text: cBuf }); cBuf = ''; }
        }
      },
    });
  } catch (err) {
    clearInterval(beat);
    console.error('[auto-difficulty] model failed:', err && err.message);
    send('error', { code: 'UPSTREAM', message: 'The estimator is busy right now, please retry' });
    try { res.end(); } catch (e) {}
    return;
  }

  // 尾巴：不足 GROUP 的零头也要发，否则最后半句永远是断的
  if (rBuf) { send('reasoning', { text: rBuf }); rBuf = ''; }
  if (cBuf) { send('content', { text: cBuf }); cBuf = ''; }

  const parsed = clampParsed(parseReply(out.content));
  const evidence = (parsed && parsed.reasons && parsed.reasons.I) || '';

  let charged = 0;
  let tokens = { daily: balance.daily, global: balance.global };
  try {
    const base = computeAiCharge(out.usage || {});
    charged = Math.max(1, Math.round(base * billingMultiplier(new Date())));
    tokens = await consumeTokens(db, decoded.username, charged);
    addAiUsage(db, decoded.username, charged).catch(() => {});
    const spent = Number(out.usage && out.usage.total) || 0;
    if (spent > 0) addTokensUsed(db, spent).catch(() => {});
  } catch (e) {
    console.error('[auto-difficulty] billing failed:', e && e.message);
  }

  clearInterval(beat);

  const finish = (payload) => {
    send('done', payload);
    try { res.end(); } catch (e) {}
  };

  if (!parsed.ok) {
    return finish({ success: false, code: 'GRADE_ERROR', message: 'The estimator returned an unreadable value', charged, tokens });
  }

  finish({
    success: true,
    problemId,
    difficulty: parsed.difficulty,
    band: parsed.band,
    previous: Number(problem.difficulty) || 0,
    dimensions: parsed.dimensions,
    reasons: parsed.reasons,
    rationale: evidence,
    promptSource: tpl.source,
    charged,
    tokens,
  });
}

export default wrapHandler(handler, { gate: false });
