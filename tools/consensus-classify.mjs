#!/usr/bin/env node
// Accuracy-first multi-model consensus classification pipeline for the WYK problem knowledge database.
// Usage examples:
//   node tools/consensus-classify.mjs --phase=discover --regex=^MC --limit=20 --models=ds-pro,gpt52,gpt51t,gemini25,qwen37,mistral --per=3
//   node tools/consensus-classify.mjs --phase=classify --regex=^MC26S417$ --models=ds-pro,gpt52 --per=2
// Raw per-model JSONL checkpoints live under data/skills-v2/raw/<phase>/ and are resumable.
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { MongoClient } from 'mongodb';

dotenv.config({ path: ['.env.local', '.env'], override: false });
const ROOT = process.cwd();
const BASE = path.join(ROOT, 'data', 'skills-v2');
const arg = (name, dflt = '') => { const p = process.argv.find(x => x.startsWith('--' + name + '=')); return p ? p.slice(name.length + 3) : dflt; };
const PHASE = arg('phase', 'classify');
if (!['discover', 'classify'].includes(PHASE)) { console.error('phase must be discover|classify'); process.exit(1); }
const REGEX = arg('regex', ''), LIMIT = Number(arg('limit', '0')) || 0, SAMPLE = Number(arg('sample', '0')) || 0;
const PER_MODEL_CONCURRENCY = Math.max(1, Number(arg('per', '4')) || 4);
const RETRIES = Math.max(1, Number(arg('retries', '5')) || 5);
const ONLY_IDS = arg('ids', '') ? new Set(arg('ids', '').split(',').map(s => s.trim()).filter(Boolean)) : null;

const MODEL_DEFS = {
  'flash-a': { provider: 'deepseek', model: 'deepseek-flash', effort: 'high', seed: 101, label: 'Flash theorem/structure auditor', role: 'You are a rigorous theorem-and-structure auditor. Enumerate every explicitly or implicitly used theorem, including elementary facts, and spot missing atomic knowledge points.' },
  'flash-b': { provider: 'deepseek', model: 'deepseek-flash', effort: 'high', seed: 202, label: 'Flash competition solver', role: 'You are a strong competition solver. Reconstruct the cleanest complete solution in your head, then list each distinct knowledge point the proof actually relies on.' },
  'flash-c': { provider: 'deepseek', model: 'deepseek-flash', effort: 'high', seed: 303, label: 'Flash taxonomy editor', role: 'You are a curriculum taxonomy editor. Prefer precise atomic skills, distinguish techniques from named theorems, and merge near-synonyms mentally before answering.' },
  'flash-d': { provider: 'deepseek', model: 'deepseek-flash', effort: 'high', seed: 404, label: 'Flash foundational-skills reviewer', role: 'You are a foundations reviewer. Pay special attention to basic school theorems and short lemmas that experts apply silently, such as median length, angle bisector, Pythagorean, similar-triangle ratios, and angle-sum facts.' },
  'flash-e': { provider: 'deepseek', model: 'deepseek-flash', effort: 'high', seed: 505, label: 'Flash independent verifier', role: 'You are an independent verifier. Use a different solution route when possible and verify that every chosen knowledge point is genuinely necessary, not merely present in the wording.' },
  'flash-low-a': { provider: 'deepseek', model: 'deepseek-flash', effort: 'low', seed: 1101, label: 'Flash fast reviewer A', role: 'You are a careful mathematics curriculum reviewer. Identify the atomic skills genuinely used.' },
  'flash-low-b': { provider: 'deepseek', model: 'deepseek-flash', effort: 'low', seed: 1202, label: 'Flash fast reviewer B', role: 'You are a competition coach. List the distinct theorems and techniques needed for a clean solution.' },
  'flash-low-c': { provider: 'deepseek', model: 'deepseek-flash', effort: 'low', seed: 1303, label: 'Flash fast reviewer C', role: 'You are a taxonomy editor. Choose precise leaf skills and basic facts when genuinely used.' },
  'flash-low-d': { provider: 'deepseek', model: 'deepseek-flash', effort: 'low', seed: 1404, label: 'Flash fast reviewer D', role: 'You are a second independent solver. Use a different route and verify necessary knowledge points.' },
  'flash-low-e': { provider: 'deepseek', model: 'deepseek-flash', effort: 'low', seed: 1505, label: 'Flash fast reviewer E', role: 'You audit the solution for missing elementary theorems or hidden technique assumptions.' },
};
const DEFAULT_MODELS = ['flash-a', 'flash-b', 'flash-c', 'flash-d', 'flash-e'];
const models = (arg('models', '') ? arg('models').split(',') : DEFAULT_MODELS).map(s => s.trim()).filter(Boolean);
for (const m of models) if (!MODEL_DEFS[m]) { console.error('Unknown model key: ' + m); process.exit(1); }

const sleep = ms => new Promise(r => setTimeout(r, ms));
function stripHtml(s) {
  return String(s || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<img[^>]*>/gi, ' [FIGURE PROVIDED IN ORIGINAL QUESTION] ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
const FENCE = String.fromCharCode(96).repeat(3);
function extractJson(text) {
  let raw = String(text || '').trim();
  raw = raw.replace(new RegExp('^' + FENCE + '(?:json)?\\s*', 'i'), '').replace(new RegExp(FENCE + '\\s*$'), '').trim();
  const start = raw.indexOf('{'), end = raw.lastIndexOf('}');
  if (start >= 0 && end > start) raw = raw.slice(start, end + 1);
  try { return JSON.parse(raw); } catch { return null; }
}
async function ask(def, system, user, maxTokens) {
  const url = (process.env.DEEPSEEK_API_BASE || 'https://api.deepseek.com') + '/chat/completions';
  const key = process.env.DEEPSEEK_API_KEY;
  if (!key) throw new Error('Missing DEEPSEEK_API_KEY');
  const body = { model: 'deepseek-flash', messages: [{ role: 'system', content: system + '\nYOUR ROLE: ' + def.role }, { role: 'user', content: user }], stream: false, max_tokens: maxTokens };
  if (def.effort) body.reasoning_effort = def.effort;
  if (Number.isFinite(def.seed)) body.seed = def.seed;
  for (let attempt = 1; attempt <= RETRIES; attempt++) {
    try {
      const res = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(180000) });
      const text = await res.text();
      if (!res.ok) {
        if ([429, 500, 502, 503, 504].includes(res.status) && attempt < RETRIES) { await sleep(Math.min(45000, 1200 * 2 ** attempt + Math.random() * 700)); continue; }
        const err = new Error('deepseek-flash HTTP ' + res.status + ': ' + text.slice(0, 160)); err.status = res.status; throw err;
      }
      const data = JSON.parse(text); const msg = data?.choices?.[0]?.message; let content = msg?.content;
      if (Array.isArray(content)) content = content.map(x => x?.text || x?.content || '').join('');
      if (!content && msg?.reasoning_content) content = msg.reasoning_content;
      if (!content) throw new Error('Empty content from deepseek-flash');
      return { content: String(content), usage: data.usage || {} };
    } catch (e) {
      if (attempt >= RETRIES) throw e;
      if (e.status && ![408, 409, 425, 429, 500, 502, 503, 504].includes(e.status)) throw e;
      await sleep(Math.min(30000, 800 * 2 ** attempt + Math.random() * 500));
    }
  }
}

function leafSkills(skills) { const parents = new Set(skills.map(s => s.parent).filter(Boolean)); return skills.filter(s => s.status !== 'retired' && s.id && !parents.has(s.id)); }
function fmtTaxonomy(leaves) { return leaves.map(s => { const name = (s.name && (s.name.en || s.name.zh)) || ''; const desc = String(s.description || '').replace(/\s+/g, ' ').trim().slice(0, 220); return '- ' + s.id + ' | ' + name + (desc ? ' | ' + desc : ''); }).join('\n'); }

const SYSTEM_DISCOVER = [
  'You are an expert mathematics olympiad curriculum taxonomist and problem solver.',
  'Read a mathematics problem and independently identify the exact knowledge points required to solve it.',
  'Existing skill ids are provided for reuse. You may ALSO propose genuinely missing atomic knowledge points, including elementary or trivial facts/theorems that strong solvers use implicitly (for example median length theorem / Apollonius theorem, angle bisector theorem, exterior angle theorem, Pythagorean theorem, triangle midsegment theorem, polygon interior-angle sum, area of trapezoid, sum of cubes). Do not omit a real knowledge point merely because it is basic.',
  'A knowledge point must be an atomic, teachable theorem, definition, formula, or technique. Do not create vague umbrella labels or restate the problem.',
  'Return valid JSON only. No prose, no markdown fences.'
].join('\n');
const SYSTEM_CLASSIFY = [
  'You are a meticulous mathematics olympiad curriculum classifier.',
  'Read the problem and select ONLY the leaf skill ids from the provided taxonomy that are genuinely required for a clean solution.',
  'Include both advanced techniques and elementary/trivial theorems actually used (e.g. median length theorem, Pythagorean theorem, angle bisector theorem, polygon angle-sum) when they correspond to a leaf.',
  'Do not add tangential skills, answer-format skills, or broad parent topics. Prefer precise depth estimates.',
  'Return valid JSON only. No prose, no markdown fences.'
].join('\n');

function buildDiscoverUser(q, leaves) {
  return ['EXISTING LEAF SKILLS (id | English name | description)', fmtTaxonomy(leaves), '', 'PROBLEM METADATA', 'id: ' + q.id + '\ndifficulty: ' + (q.difficulty ?? 'unrated') + '\ntags: ' + (q.tags || []).join(', '), 'PROBLEM TEXT', stripHtml(q.statement).slice(0, 7000), '', 'TASK',
    '1) Select up to 6 existing leaf ids actually needed (depth 1 routine, 2 nontrivial use/combination, 3 crux).',
    '2) Propose up to 6 genuinely missing atomic knowledge points used by this problem. For each give a canonical lower.kebab.dot id under an existing root (algebra, geometry, number-theory, combinatorics, discrete, misc), an English display name, concise English description, parent (existing node id), kind (theorem|technique|concept), and depth (1-3). Only propose when existing leaves do not capture it. Basic facts/theorems are allowed and encouraged when genuinely used.',
    'OUTPUT JSON SCHEMA: {"existing":[{"id":"existing.leaf.id","depth":2}],"new":[{"id":"geometry.plane.median-length-theorem","name":"Median Length Theorem (Apollonius Theorem)","description":"For a triangle with median m_a to side a: b^2+c^2=2m_a^2+a^2/2.","parent":"geometry.plane.triangle","kind":"theorem","depth":2}]}'
  ].join('\n');
}
function normalizeDiscover(obj, allowedIds) {
  const existing = [], seen = new Set();
  for (const item of Array.isArray(obj?.existing) ? obj.existing : []) { const id = String(item?.id || '').trim(); if (!allowedIds.has(id) || seen.has(id)) continue; seen.add(id); existing.push({ id, depth: Math.max(1, Math.min(3, Math.round(Number(item.depth) || 1))) }); if (existing.length >= 8) break; }
  const newItems = [];
  for (const item of Array.isArray(obj?.new) ? obj.new : []) { let id = String(item?.id || '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').replace(/\.+/g, '.'); if (!id || !id.includes('.') || allowedIds.has(id)) continue; const name = String(item?.name || '').trim(); if (!name) continue; const parent = String(item?.parent || '').trim() || null; const kind = ['theorem','technique','concept'].includes(item?.kind) ? item.kind : 'concept'; newItems.push({ id, name: name.slice(0, 160), description: String(item?.description || '').trim().slice(0, 500), parent, kind, depth: Math.max(1, Math.min(3, Math.round(Number(item.depth) || 1))) }); if (newItems.length >= 8) break; }
  return { existing, new: newItems };
}
function normalizeClassify(obj, allowedIds) {
  const skills = [], seen = new Set();
  for (const item of Array.isArray(obj?.skills) ? obj.skills : []) { const id = String(item?.id || '').trim(); if (!allowedIds.has(id) || seen.has(id)) continue; seen.add(id); skills.push({ id, depth: Math.max(1, Math.min(3, Math.round(Number(item.depth) || 1))), confidence: +Math.max(0, Math.min(1, Number(item.confidence ?? 0.8))).toFixed(3) }); if (skills.length >= 10) break; }
  const newSuggestions = [];
  for (const item of Array.isArray(obj?.new_suggestions) ? obj.new_suggestions : []) { const id = String(item?.id || '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/\.+/g, '.'); const name = String(item?.name || '').trim(); if (id && name) newSuggestions.push({ id, name: name.slice(0, 160), description: String(item?.description || '').slice(0, 300), parent: item?.parent || null, kind: ['theorem','technique','concept'].includes(item?.kind) ? item.kind : 'concept' }); if (newSuggestions.length >= 4) break; }
  return { skills, new_suggestions: newSuggestions };
}

const client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 20000 });
await client.connect();
const db = client.db(process.env.MONGODB_DB || 'wyk_math');
const allSkills = await db.collection('skills').find({ status: { $ne: 'retired' } }).sort({ id: 1 }).toArray();
const leaves = leafSkills(allSkills); const allowed = new Set(leaves.map(s => s.id));
console.log('[taxonomy] active=' + allSkills.length + ' leaves=' + leaves.length + ' models=' + models.join(','));
const filter = {};
if (REGEX) filter.id = new RegExp(REGEX);
if (ONLY_IDS) filter.id = { $in: [...ONLY_IDS] };
let problems = await db.collection('problems').find(filter, { projection: { _id: 0, id: 1, statement: 1, difficulty: 1, tags: 1, name: 1 } }).sort({ id: 1 }).toArray();
problems = problems.filter(p => stripHtml(p.statement).length > 0);
if (SAMPLE > 0 && problems.length > SAMPLE) { const picked = []; const seenIdx = new Set(); for (let i = 0; i < SAMPLE; i++) { const idx = Math.round(i * (problems.length - 1) / (SAMPLE - 1)); if (!seenIdx.has(idx)) { seenIdx.add(idx); picked.push(problems[idx]); } } problems = picked; }
if (LIMIT > 0) problems = problems.slice(0, LIMIT);
console.log('[problems] selected=' + problems.length + (REGEX ? ' regex=' + REGEX : ''));
if (!problems.length) { await client.close(); process.exit(0); }
const dir = path.join(BASE, 'raw', PHASE); fs.mkdirSync(dir, { recursive: true });
async function runModel(key) {
  const def = MODEL_DEFS[key]; const file = path.join(dir, key + '.jsonl'); const done = new Set();
  if (fs.existsSync(file)) for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) { if (!line.trim()) continue; try { const x = JSON.parse(line); if (x && x.ok && x.problemId) done.add(String(x.problemId)); } catch {} }
  const todo = problems.filter(p => !done.has(String(p.id)));
  console.log('[' + key + '] done=' + done.size + ' todo=' + todo.length);
  if (!todo.length) return;
  const system = PHASE === 'discover' ? SYSTEM_DISCOVER : SYSTEM_CLASSIFY; const maxTokens = PHASE === 'discover' ? 8000 : 12000;
  let cursor = 0, ok = 0, failed = 0, tokens = 0;
  async function worker() {
    while (true) {
      const at = cursor++; if (at >= todo.length) break; const q = todo[at];
      const user = PHASE === 'discover' ? buildDiscoverUser(q, leaves) : ['LEAF SKILL TAXONOMY (id | English name | description)', fmtTaxonomy(leaves), '', 'PROBLEM', 'id: ' + q.id + '\ndifficulty: ' + (q.difficulty ?? 'unrated') + '\ntags: ' + (q.tags || []).join(', '), stripHtml(q.statement).slice(0, 7000), '', 'TASK', 'Select 1 to 8 leaf ids truly needed to solve the problem. Include elementary/trivial theorems only if represented by a leaf id and genuinely used. Assign depth: 1 routine, 2 nontrivial/combination, 3 core crux. confidence 0..1.', 'If a clearly important atomic knowledge point is missing from the taxonomy, list it in new_suggestions (do not invent ids inside skills).', 'OUTPUT JSON SCHEMA: {"skills":[{"id":"exact.leaf.id","depth":2,"confidence":0.93}],"new_suggestions":[]}'].join('\n');
      let parsed = null, lastErr = null, usage = null;
      for (let j = 1; j <= 3 && !parsed; j++) { try { const out = await ask(def, system, user, maxTokens); usage = out.usage || {}; const obj = extractJson(out.content); if (obj) parsed = PHASE === 'discover' ? normalizeDiscover(obj, allowed) : normalizeClassify(obj, allowed); if (!parsed) lastErr = 'JSON parse failed: ' + out.content.slice(0, 160).replace(/\s+/g, ' '); } catch (e) { lastErr = String(e.message || e); if (e.status === 401 || e.status === 402) break; } }
      const total = Number(usage?.total_tokens || usage?.total || 0); tokens += total;
      if (parsed) { ok++; fs.appendFileSync(file, JSON.stringify({ ok: true, problemId: String(q.id), model: key, modelId: 'deepseek-flash', at: new Date().toISOString(), usage: { prompt: Number(usage?.prompt_tokens || 0), completion: Number(usage?.completion_tokens || 0), total }, result: parsed }) + '\n'); }
      else { failed++; fs.appendFileSync(file, JSON.stringify({ ok: false, problemId: String(q.id), model: key, modelId: 'deepseek-flash', at: new Date().toISOString(), error: String(lastErr || 'failed').slice(0, 300) }) + '\n'); }
      if ((ok + failed) % 25 === 0 || ok + failed === todo.length) console.log('[' + key + '] ' + (ok + failed) + '/' + todo.length + ' ok=' + ok + ' failed=' + failed + ' tokens=' + tokens);
    }
  }
  await Promise.all(Array.from({ length: Math.min(PER_MODEL_CONCURRENCY, todo.length) }, worker));
  console.log('[' + key + '] COMPLETE ok=' + ok + ' failed=' + failed + ' tokens=' + tokens);
}
await Promise.all(models.map(runModel));
await client.close();
