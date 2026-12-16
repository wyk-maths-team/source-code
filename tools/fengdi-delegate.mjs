#!/usr/bin/env node
// tools/fengdi-delegate.mjs — direct Fengdi API one-shot worker.
// --api responses (default): Responses API SSE; gateway hides reasoning text and only reports reasoning_tokens.
// --api chat [--show-reasoning]: OpenAI-compatible chat SSE; deltas expose readable reasoning for live observation.
// Text-only helper. Use native DSH subagent provider 'fengdi-local' for autonomous workspace edits.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: [path.join(ROOT, '.env.local'), path.join(ROOT, '.env')], override: false, quiet: true });
const DEFAULT_BASE = 'https://api.fengdiai.com/v1';
const DEFAULT_MODEL = 'deepseek-4.1flash-local';
const DEFAULT_EFFORT = 'high';

function usage(code = 0) {
  const text = [
    'Usage: node tools/fengdi-delegate.mjs (--plan FILE | --prompt TEXT) [options]',
    '',
    'Options:',
    '  --plan FILE                 Markdown plan/task brief to delegate.',
    '  --prompt TEXT               Inline prompt instead of a plan file.',
    '  --file PATH                 Attach a workspace text file as extra context (repeatable).',
    '  --model ID                  Model id. Default: deepseek-4.1flash-local.',
    '                              Use deepseek-4.1flash-local-ultra for deeper coding work.',
    '  --effort high|max           Reasoning effort. Default: high (these models reject lower levels).',
    '  --api responses|chat        responses (default): Responses API. chat: /chat/completions SSE;',
    '                              only chat mode streams readable reasoning for these models.',
    '  --show-reasoning            Use chat mode if --api omitted, and stream reasoning deltas to stderr live.',
    '  --reasoning-out FILE        Save chat-mode reasoning transcript. Default: <out>.reasoning.md.',
    '  --instructions TEXT         Optional system/developer instructions.',
    '  --instructions-file FILE    Load instructions from a file.',
    '  --previous-response-id ID   Continue a previous Responses API conversation (responses mode only).',
    '  --max-output-tokens N       Output token limit, default 16384.',
    '  --timeout-ms N              Request timeout, default 600000.',
    '  --out FILE                  Save final answer text to FILE. Default: tmp/fengdi/<id>.md.',
    '  --print                     Also print final answer text to stdout.',
    '  --verbose                   Report SSE events with elapsed time to stderr.',
    '  --help                      Show this help.',
  ].join('\n');
  (code ? console.error : console.log)(text);
  process.exit(code);
}
function fail(message) { console.error('fengdi-delegate: ' + message); process.exit(1); }
function take(argv, i, name) { if (i + 1 >= argv.length) fail(name + ' requires a value'); return argv[i + 1]; }
const args = process.argv.slice(2);
const opts = { files: [], api: '', apiExplicit: false, model: DEFAULT_MODEL, effort: DEFAULT_EFFORT, maxOutputTokens: 16384, timeoutMs: 600000, instructions: '', plan: '', prompt: '', out: '', previous: '', print: false, verbose: false, showReasoning: false, reasoningOut: '' };
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--help' || a === '-h') usage(0);
  else if (a === '--plan') { opts.plan = take(args, i, a); i++; }
  else if (a === '--prompt') { opts.prompt = take(args, i, a); i++; }
  else if (a === '--file') { opts.files.push(take(args, i, a)); i++; }
  else if (a === '--model') { opts.model = take(args, i, a); i++; }
  else if (a === '--effort') { opts.effort = take(args, i, a); i++; }
  else if (a === '--api') { opts.api = take(args, i, a).toLowerCase(); opts.apiExplicit = true; i++; }
  else if (a === '--show-reasoning') opts.showReasoning = true;
  else if (a === '--reasoning-out') { opts.reasoningOut = take(args, i, a); i++; }
  else if (a === '--instructions') { opts.instructions = take(args, i, a); i++; }
  else if (a === '--instructions-file') { opts.instructions = fs.readFileSync(path.resolve(take(args, i, a)), 'utf8'); i++; }
  else if (a === '--previous-response-id') { opts.previous = take(args, i, a); i++; }
  else if (a === '--max-output-tokens') { opts.maxOutputTokens = Number(take(args, i, a)); i++; }
  else if (a === '--timeout-ms') { opts.timeoutMs = Number(take(args, i, a)); i++; }
  else if (a === '--out') { opts.out = take(args, i, a); i++; }
  else if (a === '--print') opts.print = true;
  else if (a === '--verbose') opts.verbose = true;
  else fail('unknown argument ' + a);
}
if (!opts.api) opts.api = opts.showReasoning ? 'chat' : 'responses';
if (!['responses', 'chat'].includes(opts.api)) fail('--api must be responses or chat');
if (opts.api === 'responses' && (opts.showReasoning || opts.reasoningOut)) fail('readable reasoning streaming is only exposed by chat mode; use --api chat --show-reasoning');
if (opts.api === 'chat' && opts.previous) fail('--previous-response-id is only available in responses mode');
if (!['high', 'max'].includes(opts.effort)) fail('reasoning effort must be high or max for Fengdi DeepSeek local models');
if (!Number.isInteger(opts.maxOutputTokens) || opts.maxOutputTokens < 1 || opts.maxOutputTokens > 65536) fail('--max-output-tokens must be an integer in 1..65536');
if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs < 1000) fail('--timeout-ms must be >= 1000');
let promptParts = [];
if (opts.plan) promptParts.push(fs.readFileSync(path.resolve(ROOT, opts.plan), 'utf8'));
if (opts.prompt) promptParts.push(opts.prompt);
if (!promptParts.length) fail('provide --plan FILE or --prompt TEXT');
let prompt = promptParts.join('\n\n');
for (const file of opts.files) {
  const abs = path.resolve(ROOT, file); const stat = fs.statSync(abs);
  if (!stat.isFile()) fail('attachment is not a file: ' + file);
  if (stat.size > 1024 * 1024) fail('attachment larger than 1 MiB: ' + file);
  prompt += '\n\n===== ATTACHED FILE: ' + file.replace(/\\/g, '/') + ' =====\n' + fs.readFileSync(abs, 'utf8') + '\n===== END ATTACHED FILE =====';
}
const key = process.env.FENGDI_API_KEY;
if (!key) fail('FENGDI_API_KEY is not set (process environment or project .env)');
const base = String(process.env.FENGDI_BASE_URL || DEFAULT_BASE).replace(/\/+$/, '');
const instructions = opts.instructions || (
  'You are a rigorous senior coding assistant assisting another agent that owns the repository and final integration. ' +
  'Follow the provided plan faithfully. Distinguish observed facts from assumptions. ' +
  'You are a text-only worker in this direct API mode: do not claim to have modified or executed anything; return concrete code/patch guidance and checks.'
);
const reqBody = opts.api === 'chat'
  ? {
      model: opts.model,
      messages: [{ role: 'system', content: instructions }, { role: 'user', content: prompt }],
      reasoning_effort: opts.effort,
      max_tokens: opts.maxOutputTokens,
      stream: true,
      stream_options: { include_usage: true },
    }
  : {
      model: opts.model,
      instructions,
      input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }] }],
      reasoning: { effort: opts.effort },
      max_output_tokens: opts.maxOutputTokens,
      stream: true,
    };
if (opts.api === 'responses' && opts.previous) reqBody.previous_response_id = opts.previous;
const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
const started = Date.now();
let res;
try {
  res = await fetch(base + (opts.api === 'chat' ? '/chat/completions' : '/responses'), {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json', 'Accept': 'text/event-stream' },
    body: JSON.stringify(reqBody),
    signal: controller.signal,
  });
} catch (e) { clearTimeout(timer); fail(e.name === 'AbortError' ? 'request timed out after ' + opts.timeoutMs + ' ms' : 'network error: ' + e.message); }
const traceId = res.headers.get('x-culopc-trace-id') || '';
if (!res.ok) {
  let raw = ''; try { raw = await res.text(); } catch {}
  let detail = raw.slice(0, 800);
  try { const j = JSON.parse(raw); const er = j.error || j; detail = (er.message || raw) + (er.code ? ' [' + er.code + ']' : ''); } catch {}
  clearTimeout(timer);
  fail('HTTP ' + res.status + (traceId ? ' trace=' + traceId : '') + ': ' + detail.replaceAll(key, '[redacted]'));
}
let text = ''; let reasoning = ''; let reasoningChunks = 0; let reasoningPrinted = false; let eventCount = 0;
function onReasoning(chunk) {
  if (!chunk) return;
  reasoning += chunk; reasoningChunks++;
  if (opts.showReasoning) {
    if (!reasoningPrinted) { process.stderr.write('[reasoning]\n'); reasoningPrinted = true; }
    process.stderr.write(chunk);
  }
}
async function consume(block) {
  let event = 'message'; const dataLines = [];
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (!dataLines.length) return;
  const data = dataLines.join('\n'); if (data === '[DONE]') return;
  let j; try { j = JSON.parse(data); } catch { return; }
  eventCount++;
  if (opts.api === 'responses') {
    if (opts.verbose) console.error('[sse +' + (Date.now() - started) + 'ms] ' + event);
    const type = j.type || event;
    if (type === 'response.output_text.delta') { if (typeof j.delta === 'string') text += j.delta; }
    else if (type === 'response.completed') { state.finalResp = j.response || j; }
    else if (type === 'response.failed') { state.lastError = (j.response && j.response.error) || j.error || { message: 'response.failed' }; }
    else if (type === 'error') { state.lastError = j.error || j; }
  } else {
    if (j.error) { state.lastError = j.error || j; return; }
    if (j.id) state.responseId = j.id;
    if (j.model) state.modelUsed = j.model;
    if (j.usage) state.usage = j.usage;
    const choice = j.choices && j.choices[0];
    const delta = (choice && choice.delta) || {};
    const r = typeof delta.reasoning === 'string' ? delta.reasoning : typeof delta.reasoning_content === 'string' ? delta.reasoning_content : typeof delta.reasoning_text === 'string' ? delta.reasoning_text : '';
    if (opts.verbose) console.error('[sse +' + (Date.now() - started) + 'ms] delta fields=' + Object.keys(delta).join(',') + (r ? ' [+reasoning ' + r.length + ' chars]' : '') + (typeof delta.content === 'string' && delta.content ? ' [+content ' + delta.content.length + ' chars]' : ''));
    onReasoning(r);
    if (typeof delta.content === 'string') text += delta.content;
    if (choice && choice.finish_reason) state.finishReason = choice.finish_reason;
  }
}
const state = { finalResp: null, lastError: null, responseId: '', modelUsed: '', usage: null, finishReason: '' };
try {
  const reader = res.body.getReader(); const decoder = new TextDecoder(); let buffer = '';
  while (true) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value || new Uint8Array(), { stream: !done });
    let m; while ((m = /\r?\n\r?\n/.exec(buffer))) { await consume(buffer.slice(0, m.index)); buffer = buffer.slice(m.index + m[0].length); }
    if (done) { if (buffer.trim()) await consume(buffer); break; }
  }
} catch (e) { clearTimeout(timer); fail(e.name === 'AbortError' ? 'stream timed out after ' + opts.timeoutMs + ' ms' : 'stream error: ' + e.message); }
clearTimeout(timer);
if (reasoningPrinted) process.stderr.write('\n[/reasoning]\n');
if (state.lastError) fail('API error' + (traceId ? ' trace=' + traceId : '') + ': ' + String(state.lastError.message || JSON.stringify(state.lastError)).slice(0, 800));
let finalResp = state.finalResp;
if (opts.api === 'responses') {
  if (finalResp && finalResp.error) fail('response failed' + (traceId ? ' trace=' + traceId : '') + ': ' + String(finalResp.error.message || JSON.stringify(finalResp.error)).slice(0, 800));
  if (!finalResp) fail('SSE ended without response.completed' + (traceId ? ' trace=' + traceId : ''));
  if (!text) for (const item of finalResp.output || []) for (const part of item.content || []) if (part.type === 'output_text' && typeof part.text === 'string') text += part.text;
  if (!text.trim()) fail('completed response contained no output_text' + (traceId ? ' trace=' + traceId : '') + ' status=' + String(finalResp.status || 'unknown'));
} else if (!text.trim()) {
  fail('chat stream completed without assistant content' + (traceId ? ' trace=' + traceId : ''));
}
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const outPath = path.resolve(ROOT, opts.out || path.join('tmp', 'fengdi', stamp + '-' + crypto.randomBytes(3).toString('hex') + '.md'));
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, text.endsWith('\n') ? text : text + '\n', 'utf8');
let reasoningFile = null;
if (opts.api === 'chat' && reasoning) {
  const rPath = opts.reasoningOut ? path.resolve(ROOT, opts.reasoningOut) : outPath.replace(/\.md$/i, '') + '.reasoning.md';
  fs.mkdirSync(path.dirname(rPath), { recursive: true });
  fs.writeFileSync(rPath, reasoning.endsWith('\n') ? reasoning : reasoning + '\n', 'utf8');
  reasoningFile = path.relative(ROOT, rPath).replace(/\\/g, '/');
}
const usage_ = (opts.api === 'chat' ? state.usage : finalResp.usage) || {};
const summary = {
  ok: true, api: opts.api, model: (opts.api === 'chat' ? state.modelUsed : finalResp.model) || opts.model, requestedModel: opts.model, effort: opts.effort,
  responseId: (opts.api === 'chat' ? state.responseId : finalResp.id) || '', traceId,
  status: opts.api === 'chat' ? (state.finishReason || 'completed') : (finalResp.status || ''), durationMs: Date.now() - started, textChars: text.length,
  reasoningChars: reasoning.length, reasoningChunks, reasoningFile,
  outputFile: path.relative(ROOT, outPath).replace(/\\/g, '/'),
  usage: { inputTokens: usage_.input_tokens ?? usage_.prompt_tokens ?? null, outputTokens: usage_.output_tokens ?? usage_.completion_tokens ?? null, reasoningTokens: usage_?.output_tokens_details?.reasoning_tokens ?? usage_?.completion_tokens_details?.reasoning_tokens ?? null, totalTokens: usage_.total_tokens ?? null }, events: eventCount,
};
console.log(JSON.stringify(summary));
if (opts.print) process.stdout.write(text + (text.endsWith('\n') ? '' : '\n'));
