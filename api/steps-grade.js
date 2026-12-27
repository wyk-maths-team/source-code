// api/steps-grade.js
import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { auditLog } from '../lib/audit.js';
import { askDeepSeekAPI } from '../lib/deepseek-api.js';
//import { askClaude } from '../lib/temp/claude-api.js';
import { buildStepsPrompt, buildM0Prompt, snapM0Score, formatReferenceAnswer } from '../lib/grade-prompt.js';
import { getModelChain, getModelInfo, pickThinkingEffort, pickEffortForProblem } from '../lib/model-router.js';
import { effortForDifficulty, effortForLegacyDifficulty } from '../lib/thinking.js';
import crypto from 'crypto';
import { wrapHandler } from '../lib/errors.js';
import {
  saveStepsModelResult,
  finalizeStepsGradingTask,
  stepsSubidForTask,
  computeStepsCharge,
} from '../lib/steps-grading-finalizer.js';
import {
  GIVE_UP_MESSAGE,
  AUTH_FAIL_MESSAGE,
  RETRY_DELAY_MS,
  DEADLINE_MS,
  MIN_ATTEMPT_MS,
  remainingMs,
  sleep,
  markTaskFailed,
} from '../lib/ai-fallback.js';
import { durationByDifficulty } from '../lib/grading-history.js';

const MAX_STEPS_LEN = 10000;
const TASK_TTL_MS   = 30 * 60_000;
const MAX_TOKEN_CONSUMPTION=120000;
function genTaskId() { return 'SGT' + crypto.randomBytes(8).toString('hex'); }

// ══════════ 预期耗时 ══════════
// 前端用它把进度条按真实节奏推进。这是全站共享的统计值，与具体某次批改无关，
// 所以进程内缓存 10 分钟 —— 每次批改都去聚合一遍 grading_history 没有意义。
let _etaCache = { at: 0, rows: null };
const ETA_TTL_MS = 10 * 60_000;
// 样本少于这个数就不给结论：两三条的 p50 不叫 p50。
const ETA_MIN_SAMPLES = 5;

async function getEta(db, difficulty) {
  const now = Date.now();
  if (!_etaCache.rows || now - _etaCache.at > ETA_TTL_MS) {
    try {
      _etaCache = { at: now, rows: await durationByDifficulty(db, { days: 30 }) };
    } catch {
      return null;                      // 统计失败不该影响批改本身
    }
  }

  const d = Math.round(Number(difficulty) || 0);
  const hit = (_etaCache.rows || []).find(r => r.difficulty === d);
  if (!hit || hit.n < ETA_MIN_SAMPLES) return null;

  return { difficulty: d, p50Ms: hit.p50Ms, p90Ms: hit.p90Ms, n: hit.n };
}

function cleanStatementForAI(raw) {
  let s = String(raw || '');
  return s.trim();
}

function escapeControlCharsInJsonStrings(str) {
  let out = '', inString = false, escaped = false;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i], code = str.charCodeAt(i);
    if (escaped) { out += ch; escaped = false; continue; }
    if (ch === '\\') { out += ch; escaped = true; continue; }
    if (ch === '"') { inString = !inString; out += ch; continue; }
    if (inString && code < 0x20) {
      switch (ch) {
        case '\n': out += '\\n'; break; case '\r': out += '\\r'; break; case '\t': out += '\\t'; break;
        default: out += '\\u' + code.toString(16).padStart(4, '0');
      }
      continue;
    }
    out += ch;
  }
  return out;
}

function parseReply(raw) {
  if (!raw) return null;
  let s = String(raw).replace(/[\uFEFF\u200B-\u200D\u2028\u2029]/g, '').replace(/[\u201C\u201D]/g, '"').replace(/\uFF1A/g, ':').replace(/\uFF0C/g, ',').replace(/\uFF5B/g, '{').replace(/\uFF5D/g, '}').trim();
  s = s.replace(/^```(?:json|JSON)?\s*/i, '').replace(/\s*```\s*$/i, '').trim();
  const first = s.indexOf('{'), last = s.lastIndexOf('}');
  if (first === -1 || last === -1 || last <= first) return null;
  let jsonStr = escapeControlCharsInJsonStrings(s.slice(first, last + 1)).replace(/,(\s*[}\]])/g, '$1');
  try {
    const parsed = JSON.parse(jsonStr);
    if (parsed && typeof parsed.comment === 'string') parsed.comment = parsed.comment.replace(/[ \t]+/g, ' ').trim();
    return parsed;
  } catch { return null; }
}

async function tryOneModel({ modelKey, prompt, effort, budgetMs }) {
  const info = getModelInfo(modelKey);
  const t0 = Date.now();
  // budgetMs 是这次批改剩下的时间。第二轮重试时它可能已经很薄，
  // 不把单模型的超时压下来，claude 那 280 秒的默认值会直接吃穿整个函数。
  const clampTo = (base) => Math.max(5_000, Math.min(base, Number(budgetMs) || base));
  let reply;
  if (info.provider === 'claude') {
    reply = await askClaude(prompt, { model: modelKey, timeoutMs: clampTo(280_000), maxTokens: 8192 });
  } else if (info.provider === 'deepseek') {
    reply = await askDeepSeekAPI(prompt, { model: info.id, timeoutMs: clampTo(50_000), effort, maxTokens: MAX_TOKEN_CONSUMPTION });
  } else throw new Error(`Unknown provider`);

  const elapsed = Date.now() - t0;
  const parsed = parseReply(reply.content || reply); // 兼容新版返回对象
  
  let scoreNum = NaN;
  if (parsed) { const v = parsed.score ?? parsed.Score; scoreNum = typeof v === 'number' ? v : Number(v); }
  if (!parsed || !Number.isFinite(scoreNum)) { const err = new Error('JSON parse failed'); err.parseFailed = true; throw err; }

  return {
    score: Math.max(0, Math.min(100, Math.round(scoreNum))),
    comment: String(parsed.comment || '').slice(0, 3000),
    elapsed,
    tokenUsage: reply.usage?.total || 0,
    usage: reply.usage || null,
    rawReply: reply.content || reply,
    modelKey,
  };
}

async function handler(req, res) {
  if (!(await applyRateLimit(req, res))) return;
  const decoded = await verifyToken(req);
  if (!decoded) return res.status(401).json({ success: false, message: 'Unauthorized' });
  const db = await connectToDatabase();

  if (req.method === 'POST') return handleCreate(req, res, db, decoded);
  if (req.method === 'GET')  return handlePoll(req, res, db, decoded);
  return res.status(405).json({ success: false, message: 'Method not allowed' });
}

async function handleCreate(req, res, db, decoded) {
  const { problemId, steps } = req.body || {};
  if (!problemId || !steps || !steps.trim()) return res.status(400).json({ success: false, message: 'Missing or empty steps' });
  if (steps.trim().length > MAX_STEPS_LEN) return res.status(400).json({ success: false, message: 'Steps too long' });

  // ══════════ 流式进度 ══════════
  // 一次批改要挂几十秒。以前浏览器只能盯着 "Waiting (37s)"，既看不出是在跑
  // 还是卡死了，也看不出模型已经换了第二个 —— 于是学生重新点提交，
  // 多扣一次 token、多写一条 submission。
  //
  // 这里在同一个端点上按 Accept 分流：要 SSE 的给事件流，不要的仍然拿
  // 一次性 JSON（course.js、mobile 走的是后者，行为完全不变）。
  //
  // 客户端断开后批改必须继续 —— submissions 要写、token 要扣，
  // 所以 streamClosed 只关推送，不中止业务。
  const wantsStream = String(req.headers.accept || '').includes('text/event-stream');
  const startedAt = Date.now();
  let streamOpen = false, streamClosed = false, hbTimer = null;

  function emit(event, data) {
    if (!streamOpen || streamClosed) return;
    try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }
    catch { streamClosed = true; }
  }

  function stage(id, label, extra) {
    emit('stage', Object.assign({ id, label, elapsedMs: Date.now() - startedAt }, extra || {}));
  }

  function openStream() {
    if (!wantsStream || streamOpen) return;
    streamOpen = true;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',      // 不关掉中间层缓冲，事件会被攒到最后一起发
    });
    // 模型那一段可能几十秒没有任何事件，没心跳会被中间层当成空闲连接掐掉
    hbTimer = setInterval(() => emit('ping', { t: Date.now() }), 15000);
    if (hbTimer.unref) hbTimer.unref();
    req.on('close', () => { streamClosed = true; });
    res.on('close', () => { streamClosed = true; });
  }

  function closeStream() {
    if (hbTimer) { clearInterval(hbTimer); hbTimer = null; }
    if (!streamOpen || streamClosed) return;
    try { res.end(); } catch { /* 已断开 */ }
  }

  /** 统一出口：流式发事件，非流式发 JSON */
  function respond(status, body) {
    const isError = status >= 400 || (body && body.success === false);
    if (streamOpen) {
      if (!streamClosed) emit(isError ? 'error' : 'result', Object.assign({ status }, body));
      closeStream();
      return;
    }
    return res.status(status).json(body);
  }

  openStream();
  stage('authorize', 'Checking your account…');
  stage('problem', 'Loading the problem…');

  let problem = await db.collection('problems').findOne({ id: String(problemId) }, { projection: { id: 1, statement: 1, ans: 1, difficulty: 1, tags: 1 } });

  // PDF 课程里的框允许用尚未建档的 ID：显式传 autoCreate 时现建一条占位题。
  // statement 用前端传来的该页文字，参考答案留空（AI 只能评推理质量）。
  //
  // 只有管理员能这么建题。之前任何登录用户只要塞一个 autoCreate:true 就能
  // 凭空造一条公开题目（statement 还是自己写的），等于把题库对所有学生开放写入。
  if (!problem) {
    const { autoCreate, statementHint } = req.body || {};
    const pid = String(problemId);
    const isAdmin = decoded.role === 'admin' || decoded.role === 'root';
    if (!autoCreate || !isAdmin || !/^[A-Za-z][A-Za-z0-9_-]{1,39}$/.test(pid)) {
      return respond(404, { success: false, message: 'Problem not found' });
    }
    const existing = await db.collection('problems').findOne({ id: pid }, { projection: { id: 1 } });
    if (!existing) {
      const doc = {
        id: pid,
        name: 'PDF 练习 ' + pid,
        statement: String(statementHint || '').slice(0, 4000) || '(PDF 页面 ' + pid + ')',
        ans: '',
        difficulty: 3,
        tags: ['PDF'],
        public: true,
        autoCreated: true,
        createdAt: new Date(),
        createdBy: decoded.username,
      };
      await db.collection('problems').insertOne(doc).catch(() => {});
      problem = await db.collection('problems').findOne({ id: pid }, { projection: { id: 1, statement: 1, ans: 1, difficulty: 1, tags: 1 } });
    } else {
      problem = await db.collection('problems').findOne({ id: pid }, { projection: { id: 1, statement: 1, ans: 1, difficulty: 1, tags: 1 } });
    }
    if (!problem) return respond(404, { success: false, message: 'Problem not found' });
  }
  // no-feedback 竞赛进行中：AI steps 会立刻给出分数/反馈，直接拒绝
  {
    try {
      const nowC = new Date();
      const { findActiveContestForProblem, detectTeamContext } = await import('../lib/submission.js');
      let nfContest = await findActiveContestForProblem(db, decoded.username, String(problemId), nowC);
      if (!nfContest) {
        const tc = await detectTeamContext(db, decoded.username, String(problemId), nowC);
        if (tc && tc.inContest) nfContest = tc.contest;
      }
      if (nfContest && nfContest.noFeedback === true) {
        return respond(400, {
          success: false,
          message: 'This contest is running in no-feedback mode. AI steps grading is unavailable until the contest ends.',
        });
      }
    } catch (e) {
      console.error('[steps-grade] no-feedback guard failed:', e && e.message);
    }
  }
  // 每日 AI 额度（rating > 2200 豁免）
  stage('quota', "Checking today's AI quota…");
  const { checkAiQuota, addAiUsage } = await import('../lib/aiQuota.js');
  const quota = await checkAiQuota(db, decoded.username).catch(() => ({ allowed: true }));
  if (!quota.allowed) {
    return respond(429, {
      success: false,
      code: 'DAILY_AI_LIMIT',
      message: quota.message,
      used: quota.used,
      limit: quota.limit,
    });
  }

    //  前置余额校验
  // 门槛 = 一次判题的大致最低消耗（不是最终扣费额）
  //   真正的扣费在判分结束后按 AI 返回的 usage 结算
  const tokenCost = Math.max(3000, Math.round((Number(problem.difficulty) || 1) * 1000));
  const { getTokenBalance } = await import('../lib/token.js');
  stage('tokens', 'Checking your token balance…');
  const currentToken = await getTokenBalance(db, decoded.username);
  const available = (currentToken.daily || 0) + (currentToken.global || 0);

  if (available < tokenCost) {
    return respond(400, {
      success: false,
      message: `Insufficient tokens. You need at least ${tokenCost.toLocaleString()} to run AI grading, but only have ${available.toLocaleString()}. Please solve easier problems to earn tokens.`
    });
  }
  const taskId = genTaskId();
  const now = new Date();
  // const tokenCost = (problem.difficulty >= 5) ? 30000 : 3000; // 预计成本

  // 写入任务记录
  stage('prepare', 'Building the grading prompt…');
  // 不 await：ETA 是为了让进度条好看，不值得在主路径上多等一次聚合。
  // 查不到就保持前端的 20 秒兜底，界面照样能走。
  getEta(db, problem.difficulty)
    .then(eta => { if (eta) emit('eta', eta); })
    .catch(() => {});
  await db.collection('steps_grading_tasks').insertOne({
    taskId, username: decoded.username, problemId: String(problemId), steps: steps.trim(),
    status: 'pending', handledBy: null, difficulty: Number(problem.difficulty) || 0,
    createdAt: now, expiresAt: new Date(now.getTime() + TASK_TTL_MS),
    schoolId: decoded.schoolId || 'wyk',
  });

  // Root 用户跳过后端 API，交给你本地的 Bridge
  // if (decoded.role === 'root') {
  //   return res.status(202).json({ success: true, taskId, handledBy: 'bridge' });
  // }

  // 非 Root：同步执行 API
  const chain = getModelChain(problem.difficulty);
  const errors = [];
  const statement = cleanStatementForAI(problem.statement);
  // M0 题库：走轻量 prompt，省 token，只给三档分
  const isM0 = Array.isArray(problem.tags) && problem.tags.includes('M0');
  // 有 exact 就把精确式一起给模型：库里 ans 是 "%.6f" 的产物，
  // 只给 3.464102 的话，学生写 2√3 可能被判成不同答案。
  const refAnswer = formatReferenceAnswer(problem);
  const prompt = isM0
    ? buildM0Prompt({ statement, reference_answer: refAnswer, student_steps: steps.trim() })
    : buildStepsPrompt({
        statement,
        reference_answer: refAnswer,
        student_steps: steps.trim(),
        difficulty: problem.difficulty,        // 评分尺度按难度分档
      });
  // 主站题按难度分级：1-2 low，3-6 high，7-9 max；
  // M0 等特殊题库沿用旧阈值，不跟主站一起变。
  const effort = isM0
    ? effortForLegacyDifficulty(problem && problem.difficulty)
    : effortForDifficulty(problem && problem.difficulty);

  // 两轮：模型链跑一遍，全部失败就把整条链再跑一遍。
  // 不再交给本地 grader —— 它只会在几分钟后给出同样的结果，
  // 而学生已经关掉页面了。
  const ATTEMPTS = 2;
  let authRejected = false;

  for (let pass = 0; pass < ATTEMPTS; pass++) {
    if (pass > 0) {
      stage('retry', 'The grader did not answer — trying the whole chain once more…', { pass: pass + 1, total: ATTEMPTS });
      await sleep(RETRY_DELAY_MS);
    }

    for (let mi = 0; mi < chain.length; mi++) {
      const modelKey = chain[mi];

      // 剩余时间不够开一次调用了：别再试，直接落到下面的放弃分支
      const budget = remainingMs(startedAt);
      if (budget < MIN_ATTEMPT_MS) {
        errors.push(`${modelKey}#${pass + 1}: skipped (only ${Math.max(0, Math.round(budget / 1000))}s left)`);
        continue;
      }

      try {
        stage('model', `Grading with ${modelKey}…`, {
          model: modelKey, attempt: mi + 1, total: chain.length, pass: pass + 1,
        });
        // 给写库/扣费留 8 秒，剩下的才是模型可用的时间
        const result = await tryOneModel({ modelKey, prompt, effort, budgetMs: Math.max(MIN_ATTEMPT_MS, budget - 8_000) });
        if (isM0) result.score = snapM0Score(result.score);
        const finalScore = result.score;
        const subid = stepsSubidForTask(taskId);
        const { charged, peak } = computeStepsCharge(result, tokenCost);

        // 只把模型调用/解析放在重试 try 内。结果落库失败只重试保存同一份结果，
        // 绝不重新调用模型；后续收尾由幂等 finalizer 独立负责。
        let saved = false;
        let saveError = null;
        for (let saveAttempt = 0; saveAttempt < 3 && !saved; saveAttempt++) {
          try {
            await saveStepsModelResult(db, taskId, {
              result, modelKey, elapsedMs: result.elapsed, rawReply: result.rawReply,
              subid, charge: charged, peak,
            });
            saved = true;
          } catch (err) {
            saveError = err;
            if (saveAttempt < 2) await sleep(150 * (saveAttempt + 1));
          }
        }
        if (!saved) {
          const msg = String((saveError && saveError.message) || saveError || 'result save failed').slice(0, 200);
          console.error('[steps-grade] result save failed for', taskId, msg);
          await markTaskFailed(db, taskId, [...errors, 'result save: ' + msg], { apiAttempts: ATTEMPTS });
          return respond(200, {
            success: false, status: 'error', code: 'RESULT_SAVE_FAILED',
            message: 'Grading finished, but the result could not be saved. Please try again.',
            taskId,
          });
        }

        stage('save', 'Recording your result…');
        let finalized;
        try {
          finalized = await finalizeStepsGradingTask(db, taskId);
        } catch (err) {
          // 模型结果已经持久化，下一轮轮询（或租约过期后的重试）会继续收尾，不再重算。
          console.error('[steps-grade] finalize deferred for', taskId, String((err && err.message) || err).slice(0, 200));
          return respond(200, {
            success: true, status: 'processing', taskId,
            message: 'Grading finished; saving your result is still in progress.',
          });
        }

        if (finalized && finalized.kind === 'done' && finalized.status === 'done') {
          auditLog(db, 'steps_grade', { problemId, score: finalScore, taskId, model: modelKey, handledBy: 'api', warnings: finalized.warnings || [] }, decoded.username, 'info').catch(() => {});
          return respond(200, {
            success: true, status: 'done', result: finalized.result, subid: finalized.subid || subid,
            tokens: finalized.tokens, charged: finalized.charged ?? charged, peak: finalized.peak ?? peak,
            contestScore: finalized.contestScore ?? null, warnings: finalized.warnings || [],
          });
        }
        return respond(200, {
          success: true, status: 'processing', taskId,
          message: 'Grading finished; saving your result is still in progress.',
        });

    } catch (err) {
      const msg = String(err.message || err).slice(0, 200);
      errors.push(`${modelKey}#${pass + 1}: ${msg}`);

      const isLastModel = mi === chain.length - 1;
      const isLastPass = pass === ATTEMPTS - 1;
      // 本轮最后一个模型失败、且还有下一轮时，这条可以省掉 ——
      // 下一轮开头那句 "trying the whole chain once more" 已经说明了
      if (!(isLastModel && !isLastPass)) {
        stage('retry',
          isLastPass ? `${modelKey} did not answer`
            : `${modelKey} did not answer, trying the next model…`,
          { model: modelKey, error: msg, attempt: mi + 1, total: chain.length, pass: pass + 1 });
      }

      // 401/402/403 这类：不是"忙"，是"这条路走不通"，重试没有意义
      if (err.permanent) { authRejected = true; break; }
    }
    }

    if (authRejected) break;
  }

  // 两轮都失败：收尾并明确告知，不再交给本地 grader。
  // 必须把 task 标成 error —— bridge 只扫 pending，留一个 pending
  // 等于把已经放弃的任务重新排进队列。
  const detail = await markTaskFailed(db, taskId, errors, { apiAttempts: ATTEMPTS });
  console.warn(`[steps-grade] gave up on ${taskId} after ${ATTEMPTS} passes: ${detail}`);

  return respond(200, {
    success: false,
    status: 'error',
    code: 'AI_UNAVAILABLE',
    message: authRejected ? AUTH_FAIL_MESSAGE : GIVE_UP_MESSAGE,
    attempts: ATTEMPTS,
  });
}

// handlePoll：给 root / bridge / 旧客户端兜底。
// done 任务统一交给幂等 finalizer；同步路径与轮询路径不会重复结算。
async function handlePoll(req, res, db, decoded) {
  const { taskId } = req.query;
  if (!taskId) return res.status(400).json({ success: false, message: 'Missing taskId' });

  const task = await db.collection('steps_grading_tasks').findOne({ taskId });
  if (!task) return res.status(404).json({ success: false, message: 'Task not found' });
  if (task.username !== decoded.username && decoded.role !== 'admin' && decoded.role !== 'root') return res.status(403).json({ success: false });

  if (task.status === 'pending' || task.status === 'processing') {
    return res.status(200).json({ success: true, status: task.status, handledBy: task.handledBy || null });
  }
  if (task.status === 'error') return res.status(200).json({ success: true, status: 'error', message: task.error || 'Grading failed' });

  if (task.status === 'done') {
    let outcome;
    try {
      outcome = await finalizeStepsGradingTask(db, taskId);
    } catch (err) {
      console.error('[steps-grade] poll finalize deferred for', taskId, String((err && err.message) || err).slice(0, 200));
      return res.status(200).json({ success: true, status: 'processing', taskId });
    }
    if (outcome && outcome.kind === 'done') {
      return res.status(200).json({
        success: true, status: 'done', result: outcome.result, subid: outcome.subid || null,
        tokens: outcome.tokens, charged: outcome.charged, peak: outcome.peak,
        contestScore: outcome.contestScore ?? null, warnings: outcome.warnings || [],
      });
    }
    if (outcome && outcome.kind === 'error') return res.status(200).json({ success: true, status: 'error', message: task.error || 'Grading failed' });
    return res.status(200).json({ success: true, status: 'processing', taskId });
  }
  return res.status(200).json({ success: true, status: 'unknown' });
}

export const config = { maxDuration: 300, regions: ['hkg1'] };

// AI 批改可能跑几十秒：不参与并发闸门，否则会占着槽位饿死普通请求。
// 连接池上限（lib/mongo.js）仍然管着它的连接数，这里只是不排队。
export default wrapHandler(handler, { gate: false });
