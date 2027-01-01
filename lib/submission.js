// lib/submission.js —— 提交管线的共用部分
//
// api/submit.js（text / image）和 api/steps-grade.js（AI steps）要做的是同一件事：
//   判分 → 写 submissions → 更新 userstats → 竞赛计分 → 发奖 → 成就
// 以前两边各写一份，规则很容易走偏（例如 steps 判分只改 states，绕过了
// todayAC / firstTryCount / 竞赛计分 / token 奖励）。这里收成一份。

import crypto from 'crypto';
import { parse as parseMathExpression } from 'mathjs';
import { runCustomLogic } from './logic-runner.js';
import { normalizeExact, hasUppercaseESymbol } from './exact-answer.js';

export const GUEST_RE = /^G\d{3}$/;
export function isGuest(username) {
  return GUEST_RE.test(String(username || ''));
}

// ═══════════════ AI 判分计费 ═══════════════
//
// 真实成本（美元）= (缓存命中 + 50×未缓存 + 200×输出) × 3e-9
// 对学生的收费（token）按同一个加权量线性折算：
//   charged = (缓存命中 + 50×未缓存 + 200×输出) / AI_CHARGE_DIVISOR
// 取 400 是为了让一道普通题的价格落在 500 token 上下。
export const AI_CHARGE_DIVISOR = 400;

export function computeAiCharge(usage) {
  const cached = Number(usage && usage.cached) || 0;
  const miss = Number(usage && usage.miss) || 0;
  const out = Number(usage && usage.completion) || 0;

  const weighted = cached + 50 * miss + 200 * out;
  if (!weighted) return 0;

  return Math.max(1, Math.round(weighted / AI_CHARGE_DIVISOR));
}

export function generateSubid() {
  const ts = Date.now().toString(36);
  const rnd = crypto.randomBytes(6).toString('base64url').slice(0, 8);
  return ts + rnd;
}

// ── 数值答案的解析（只用于 ans，不读 exact）──
// ans 可能是普通十进制，也可能是 mathjs 能求值的常量算式：7/10、24*sqrt(3)、pi/4……
// 只允许「常量算术」AST：数字、+ - * / ^、括号、白名单函数与常量；
// 赋值（x=2）、变量（n+1）、单位、区间、字符串、选项字母一律不当作数字。
const NUMERIC_CONSTANT_NAMES = new Set(['pi', 'e', 'tau', 'phi', 'LN2', 'LN10', 'LOG2E', 'LOG10E', 'SQRT1_2', 'SQRT2']);
const NUMERIC_FUNCTIONS = new Set([
  'sqrt', 'cbrt', 'nthRoot', 'abs', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2',
  'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh', 'log', 'ln', 'log10', 'log2', 'exp',
  'floor', 'ceil', 'round', 'sign', 'min', 'max', 'pow', 'mod', 'factorial',
]);
const NUMERIC_OPERATORS = new Set([
  'add', 'subtract', 'multiply', 'divide', 'pow', 'unaryMinus', 'unaryPlus', 'factorial', 'mod',
]);
// "28/4/2023" 这类日期也是合法的除法 AST，但不是数值题答案，必须留在字符串分支。
const DATE_LIKE_RE = /^\d{1,4}\s*\/\s*\d{1,2}\s*\/\s*\d{1,4}$/;

function isSafeNumericAst(node) {
  if (!node || typeof node !== 'object') return false;
  switch (node.type) {
    case 'ConstantNode':
      return typeof node.value === 'number' && Number.isFinite(node.value);
    case 'ParenthesisNode':
      return isSafeNumericAst(node.content);
    case 'SymbolNode':
      // 区分大小写：大写 "E" 是选择题选项字母，不是欧拉数。
      return NUMERIC_CONSTANT_NAMES.has(node.name);
    case 'OperatorNode':
      return NUMERIC_OPERATORS.has(node.fn)
        && Array.isArray(node.args) && node.args.length > 0 && node.args.every(isSafeNumericAst);
    case 'FunctionNode': {
      const fnName = node.fn && node.fn.name;
      return NUMERIC_FUNCTIONS.has(fnName)
        && Array.isArray(node.args) && node.args.every(isSafeNumericAst);
    }
    default:
      return false;
  }
}

/**
 * 把答案（参考答案或学生作答）解析成有限数值；不是常量数值表达式时返回 null。
 * 普通数字走 Number() 快路径；否则用 mathjs 解析成 AST，确认只含常量算术后再求值。
 */
export function parseNumericAnswerValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200) return null;
  const direct = Number(trimmed);
  if (Number.isFinite(direct)) return direct;
  if (DATE_LIKE_RE.test(trimmed)) return null;
  let expr;
  try {
    // normalizeExact 把 √ 直接换成 sqrt（√2 → sqrt2 解析不了），这里先补上括号；π 也一并换成 pi。
    const pre = trimmed
      .replace(/√\s*\(/g, 'sqrt(')
      .replace(/√\s*\{([^{}]*)\}/g, 'sqrt($1)')
      .replace(/√\s*(\d+(?:\.\d+)?)/g, 'sqrt($1)')
      .replace(/π/g, 'pi');
    expr = normalizeExact(pre);
  } catch { return null; }
  if (!expr || expr.length > 200) return null;
  try {
    const node = parseMathExpression(expr);
    if (!isSafeNumericAst(node) || hasUppercaseESymbol(node)) return null;
    const v = node.evaluate();
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  } catch {
    return null;
  }
}

export function isValidNumericAnswer(value) {
  return parseNumericAnswerValue(value) !== null;
}

export function compareNumeric(ansStr, userAnswer) {
  const ans = parseNumericAnswerValue(ansStr);
  if (ans === null) return { correct: false, systemError: true };
  const user = parseNumericAnswerValue(userAnswer);
  if (user === null) return { correct: false, systemError: true };
  return { correct: Math.abs(user - ans) < 1e-6, systemError: false };
}

/** 删除所有空白字符（空格、Tab、换行、NBSP、全角空格等）。 */
export function stripAllWhitespace(value) {
  return String(value ?? '').replace(/\s+/g, '');
}

/**
 * 非数字答案的字符串比较：两边都删除所有空白字符后精确匹配。
 * 区分大小写；不删除其它标点符号。参考答案去掉空白后为空 → 系统错误。
 */
export function compareTextAnswer(ansStr, userAnswer) {
  const expected = stripAllWhitespace(ansStr);
  if (!expected) return { correct: false, systemError: true };
  return { correct: stripAllWhitespace(userAnswer) === expected, systemError: false };
}

/**
 * 判分（竞赛 / 非竞赛、logic / 数值 / 非数字字符串都走这里）
 *   1. 有自定义 logic → 沙箱执行（不变）
 *   2. 参考答案是有限数字 → 数值容差比较（不变）
 *   3. 参考答案非数字 → 删除两侧所有空白后按字符串精确比较
 * @returns {{ correct, systemError, score, comment, marked }}
 */
export async function judge({ problem, answer }) {
  const hasLogic = typeof problem.logic === 'string' && problem.logic.trim() !== '';

  if (hasLogic) {
    const r = await runCustomLogic(problem.logic, problem.ans, answer);
    return {
      correct: !r.systemError && r.score === 100,
      systemError: !!r.systemError,
      score: r.systemError ? 0 : r.score,
      comment: r.comment || '',
      marked: true,
    };
  }

  const ansStr = String(problem.ans ?? '').trim();
  if (!ansStr) {
    return { correct: false, systemError: true, score: 0, comment: '', marked: false };
  }
  const cmp = isValidNumericAnswer(ansStr)
    ? compareNumeric(ansStr, answer)
    : compareTextAnswer(ansStr, answer);
  return {
    correct: cmp.correct,
    systemError: cmp.systemError,
    score: cmp.correct ? 100 : 0,
    comment: '',
    marked: false,
  };
}

// 更新做题状态，同时增量维护成就系统需要的计数。
//   firstTryCount —— 某道题第一次尝试就 AC
//   todayTried    —— 今天尝试过的题目（去重，跨天清空）
//   todayAC       —— 今天 AC 过的题目（去重，跨天清空）
export async function updateUserStats(db, username, pid, correct) {
  const col = db.collection('userstats');
  const { getHktToday, STATS_VERSION } = await import('./achievements.js');
  const today = getHktToday();

  let doc = await col.findOne({ username }, {
    projection: { states: 1, firstTryCount: 1, todayDate: 1, todayTried: 1, todayAC: 1, statsVersion: 1, _id: 1 },
  });

  if (doc && doc.statsVersion !== STATS_VERSION) {
    const { collectStats } = await import('./achievements.js');
    await collectStats(db, username, { fresh: true });
    doc = await col.findOne({ username }, {
      projection: { states: 1, firstTryCount: 1, todayDate: 1, todayTried: 1, todayAC: 1, statsVersion: 1, _id: 1 },
    });
  }

  const states = doc?.states || {};
  const wasAttempted = Object.prototype.hasOwnProperty.call(states, pid);
  const wasPassed = states[pid] === 'passed';

  const sameDay = doc?.todayDate === today;
  const todayTried = (sameDay && Array.isArray(doc.todayTried)) ? doc.todayTried.slice() : [];
  const todayAC = (sameDay && Array.isArray(doc.todayAC)) ? doc.todayAC.slice() : [];

  if (!todayTried.includes(pid)) todayTried.push(pid);
  if (correct && !todayAC.includes(pid)) todayAC.push(pid);

  const set = { todayDate: today, todayTried, todayAC, statsVersion: STATS_VERSION };
  const inc = {};
  if (correct && !wasAttempted) inc.firstTryCount = 1;

  if (correct) set[`states.${pid}`] = 'passed';
  else if (!wasPassed) set[`states.${pid}`] = 'failed';

  if (correct) set.consecutiveFail = 0;
  else inc.consecutiveFail = 1;

  const update = { $set: set, $setOnInsert: { username } };
  if (Object.keys(inc).length) update.$inc = inc;

  await col.updateOne({ username }, update, { upsert: true });

  if (correct && !wasPassed) {
    const { invalidateUserRating } = await import('./userRating.js');
    invalidateUserRating(username);
  }

  // 课程进度：某道题 AC 后，把所有引用了它的课程标记为做过
  // （幂等，重置进度后再次 AC 会重新记上）
  if (correct) {
    try {
      const courses = await db.collection('courses')
        .find({ pids: pid }, { projection: { track: 1, id: 1, _id: 0 } })
        .toArray();
      for (const c of courses) {
        await db.collection('courseProgress').updateOne(
          { username, track: c.track, courseId: c.id },
          { $addToSet: { solved: pid }, $set: { updatedAt: new Date() } },
          { upsert: true }
        );
      }
    } catch (e) {
      console.error('[course] progress update failed:', e);
    }
  }

  return correct && !wasPassed;
}

// ═══════════════ 竞赛 ═══════════════

export async function detectTeamContext(db, username, pid, now) {
  const specials = await db.collection('contests').find({
    special: true,
    startTime: { $lte: now },
    $expr: { $gte: [{ $add: ['$startTime', { $multiply: ['$duration', 60000] }] }, now] },
  }, { projection: { id: 1, problems: 1, special: 1, noFeedback: 1, _id: 0 } }).toArray();

  for (const c of specials) {
    const team = await db.collection('teams').findOne({ contestId: c.id, members: username });
    if (!team) continue;

    const inContest = (c.problems || []).some((p) => {
      const id = (typeof p === 'object' && p.problemId) ? String(p.problemId) : String(p);
      return id === pid;
    });
    return { team, contest: c, inContest };
  }
  return null;
}

export async function findUserActiveContests(db, username, now) {
  return db.collection('contests').find({
    participants: username,
    retired: { $ne: username },
    startTime: { $lte: now },
    $expr: { $gte: [{ $add: ['$startTime', { $multiply: ['$duration', 60000] }] }, now] },
  }, { projection: { id: 1, problems: 1, special: 1, noFeedback: 1 } }).toArray();
}

/** 找出用户当前活跃、且包含这道题的竞赛 */
export async function findActiveContestForProblem(db, username, pid, now) {
  const list = await findUserActiveContests(db, username, now);
  for (const c of list) {
    const has = (c.problems || []).some((p) => {
      const id = (typeof p === 'object' && p.problemId) ? String(p.problemId) : String(p);
      return id === pid;
    });
    if (has) return c;
  }
  return null;
}

/**
 * 竞赛计分：服务器存的是「扣惩罚后的分数」（0.9^错题次数）。
 * 返回 { score, solved, locked }；locked 表示 special contest 里答错被锁。
 */
export async function applyContestScore(db, { contestId, username, problemId, correct, score, isSpecial, now }) {
  const col = db.collection('contest_results');
  const doc = await col.findOne(
    { contestId, username, problemId },
    { projection: { wrongAttempts: 1, score: 1, solved: 1, locked: 1 } }
  );

  if (doc?.locked === true) {
    return { locked: true, solved: false, score: Number(doc.score) || 0 };
  }

  const alreadySolved = doc?.solved === true;
  const prevWrong = Number(doc?.wrongAttempts) || 0;

  if (alreadySolved) {
    await col.updateOne({ contestId, username, problemId }, { $set: { lastSubmissionTime: now } });
    return { locked: false, solved: true, score: Number(doc.score) || 0 };
  }

  if (correct) {
    const final = Math.max(0, 100 * Math.pow(0.9, prevWrong));
    await col.updateOne(
      { contestId, username, problemId },
      { $set: { score: final, solved: true, lastSubmissionTime: now } },
      { upsert: true }
    );
    return { locked: false, solved: true, score: final };
  }

  if (Number(score) > 0) {
    const final = Math.max(Number(doc?.score) || 0, Number(score));
    await col.updateOne(
      { contestId, username, problemId },
      { $set: { score: final, solved: false, lastSubmissionTime: now } },
      { upsert: true }
    );
    return { locked: false, solved: false, score: final };
  }

  const upd = {
    $inc: { wrongAttempts: 1 },
    $set: { lastSubmissionTime: now, solved: false },
    $setOnInsert: { score: 0 },
  };
  if (isSpecial) {
    upd.$set.score = 0;
    upd.$set.locked = true;
  }
  await col.updateOne({ contestId, username, problemId }, upd, { upsert: true });
  return { locked: !!isSpecial, solved: false, score: 0 };
}

// ═══════════════ 奖励 ═══════════════

export async function rewardFirstAC(db, { username, rawUsername, problem }) {
  if (isGuest(rawUsername || username)) return 0;
  let base = 0;
  try {
    const { rewardAC } = await import('./token.js');
    base = await rewardAC(db, username, problem?.difficulty || 1);
  } catch (e) {
    console.error('[submission] reward failed:', e);
    return 0;
  }

  // 功课加成。base 已经进账了，这里只补差额 —— rewardAC 内部做了原子 $inc，
  // 拆成两次写不会重复计算，因为整个函数一次 AC 只跑一遍。
  try {
    const { homeworkMultiplier } = await import('./homework.js');
    const mult = await homeworkMultiplier(db, username, problem?.id);
    if (mult > 1) {
      const extra = Math.round(base * (mult - 1));
      if (extra > 0) {
        await db.collection('users').updateOne(
          { username },
          { $inc: { 'token.global': extra } }
        );
        return base + extra;
      }
    }
  } catch (e) {
    console.error('[submission] homework multiplier failed:', e && e.message);
  }

  return base;
}

/**
 * 提交后的 side effect：streak + 成就。
 * 返回 { unlocked, rewarded, expand }；team 虚拟用户（纯数字）直接跳过。
 */
export async function runPostSubmit(db, username, context = {}) {
  if (/^\d+$/.test(String(username || ''))) return { unlocked: [], rewarded: 0, expand: () => [] };

  // 功课进度：这道题如果是某份强制作业的一部分，记一笔；凑满就结押金。
  // 失败不能影响提交结果 —— 学生答对的那一下比账本重要。
  let homeworkDone = null;
  try {
    const pid = context && context.problemId;
    if (pid) {
      const { syncProgress } = await import('./homework.js');
      homeworkDone = await syncProgress(db, username, pid);
    }
  } catch (e) {
    console.error('[submission] homework sync failed:', e && e.message);
  }

  try {
    const { updateStreak, checkAchievements, expandAchievementInfo } = await import('./achievements.js');

    const prev = await db.collection('users').findOne({ username }, { projection: { lastActiveDate: 1 } });
    const longAbsence = (() => {
      const last = prev?.lastActiveDate;
      if (!last) return false;
      return (Date.now() - new Date(last).getTime()) / 86400000 > 30;
    })();

    await updateStreak(db, username);

    if (context.justAC && context.problemId && context.problemSubmitCount === undefined) {
      context.problemSubmitCount = await db.collection('submissions').countDocuments({
        username,
        problemId: context.problemId,
      });
    }

    const res = await checkAchievements(db, username, { trigger: 'submit', longAbsence, ...context });
    return { ...res, expand: expandAchievementInfo, homeworkDone };
  } catch (e) {
    console.error('[submission] post-submit failed:', e);
    return { unlocked: [], rewarded: 0, expand: () => [], homeworkDone };
  }
}
