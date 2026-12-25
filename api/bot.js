// api/bot.js
//
// 转发一次对话到 wykpybot（独立的 Vercel 项目，跑 Hugging Face 的 pyBot）。
//
//   POST /api/bot  { text }  ->  { success, reply, module, seconds }
//
// 为什么中间隔一层：
//   1. 浏览器不该拿到 PYBOT_TOKEN —— 那是服务间共享密钥
//   2. 只有登录的管理员能玩，用 OJ 自己的 JWT 判
//   3. pyBot 单轮要 20-30 秒（它不是模型，是 528 个模块逐个跑规则），
//      需要把超时和错误话术收在这里，而不是让前端干等
//
// 没有记忆：每次请求都是空 memory，pyBot 不记得上一句。
// This module is not frequently used, thus disabled, newbie no need maintain this stupid thing, I made this stupid thing when I was really bored.

import { verifyToken } from '../lib/auth.js';
import { wrapHandler, sendError } from '../lib/errors.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { askDeepSeekAPI } from '../lib/deepseek-api.js';

const TIMEOUT_MS = 70_000;

async function handler(req, res) {
  if (req.method !== 'POST') return sendError(req, res, 'BAD_REQUEST', 'Method not allowed');

  const user = await verifyToken(req);
  if (!user) return sendError(req, res, 'UNAUTHORIZED', 'Unauthorized');
  // 管理员专用：bot 会消耗服务端 DeepSeek 额度 / 转发到带 PYBOT_TOKEN 的上游，
  // 任何学生 JWT 都不应能调用。不要再次注释掉这一行。
  if (!['admin', 'root'].includes(user.role)) return sendError(req, res, 'FORBIDDEN', 'Admin only');

  if (!(await applyRateLimit(req, res, { name: 'bot', key: 'u:' + user.username, max: 20, windowMs: 60_000, banMs: 60_000 }))) return;


  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const text = String(body.text || '').trim();
  if (!text) return sendError(req, res, 'BAD_REQUEST', 'Missing text');
  if (text.length > 2000) return sendError(req, res, 'BAD_REQUEST', 'Keep it under 2000 characters');

  const model = String(body.model || 'pybot');

  // 直连 DeepSeek：没有上下文、没有系统提示词，就是这一句话进去、一段文字出来。
  // 和 pybot 并列放，是为了对比「规则拼出来的回答」和「模型生成的回答」差在哪。
  if (model === 'deepseek-flash') {
    const t0 = Date.now();
    try {
      const out = await askDeepSeekAPI(text, { effort: 'none', timeoutMs: 60_000 });
      return res.status(200).json({
        success: true,
        reply: String(out.content || '').trim(),
        module: 'deepseek-flash',
        seconds: Math.round((Date.now() - t0) / 100) / 10,
        elapsedMs: Date.now() - t0,
      });
    } catch (e) {
      return res.status(200).json({
        success: false,
        message: 'DeepSeek failed: ' + String((e && e.message) || e).slice(0, 200),
        elapsedMs: Date.now() - t0,
      });
    }
  }

  const base = process.env.PYBOT_URL;
  const token = process.env.PYBOT_TOKEN;
  if (!base || !token) {
    return sendError(req, res, 'NOT_CONFIGURED', 'PYBOT_URL / PYBOT_TOKEN are not set');
  }

  const started = Date.now();
  let upstream;
  try {
    upstream = await fetch(base.replace(/\/$/, '') + '/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + token,
      },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (e) {
    const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return res.status(200).json({
      success: false,
      message: timedOut
        ? 'PyBot took longer than ' + Math.round(TIMEOUT_MS / 1000) + 's. It runs on a cold Vercel function and has to load half a million lines of Python first — try again, the next call is faster.'
        : 'Could not reach PyBot: ' + String((e && e.message) || e).slice(0, 120),
      elapsedMs: Date.now() - started,
    });
  }

  const raw = await upstream.text();
  let data = null;
  try { data = JSON.parse(raw); } catch (e) { data = null; }

  if (!upstream.ok || !data) {
    return res.status(200).json({
      success: false,
      message: 'PyBot returned ' + upstream.status + ': ' + raw.slice(0, 200),
      elapsedMs: Date.now() - started,
    });
  }

  return res.status(200).json({
    success: !!data.success,
    reply: data.reply || '',
    module: data.module || '',
    seconds: data.seconds || 0,
    message: data.message || '',
    elapsedMs: Date.now() - started,
  });
}

export default wrapHandler(handler, { gate: false });
export const config = { maxDuration: 300 };
