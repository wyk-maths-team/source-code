#!/usr/bin/env node
// Aggregate independent DeepSeek Flash role outputs into consensus problem_vectors.
// Usage: node tools/apply-consensus-vectors.mjs            # dry report + write data/skills-v2/consensus-vectors.json
//        node tools/apply-consensus-vectors.mjs --apply    # update production problem_vectors (backs up first)
import fs from 'node:fs'; import path from 'node:path'; import dotenv from 'dotenv'; import { MongoClient } from 'mongodb';
dotenv.config({ path: ['.env.local', '.env'], override: false });
const ROOT = process.cwd(); const RAW = path.join(ROOT, 'data/skills-v2/raw/classify'); const OUT = path.join(ROOT, 'data/skills-v2');
const APPLY = process.argv.includes('--apply');
const client = new MongoClient(process.env.MONGODB_URI); await client.connect(); const db = client.db(process.env.MONGODB_DB || 'wyk_math');
const skills = await db.collection('skills').find({ status: { $ne: 'retired' } }).toArray(); const parents = new Set(skills.map(s => s.parent).filter(Boolean));
const leafIds = new Set(skills.filter(s => !parents.has(s.id)).map(s => s.id));
const leaves = skills.filter(s => leafIds.has(s.id)); const skillParent = new Map(skills.map(s => [s.id, s.parent]));
const files = fs.existsSync(RAW) ? fs.readdirSync(RAW).filter(f => f.endsWith('.jsonl')).sort() : [];
const byProblem = new Map(); const errors = [];
for (const file of files) {
  const model = file.replace(/\.jsonl$/, ''); const last = new Map();
  for (const line of fs.readFileSync(path.join(RAW, file), 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue; let x; try { x = JSON.parse(line); } catch { continue; }
    if (!x || !x.problemId) continue;
    if (x.ok && x.result && Array.isArray(x.result.skills)) last.set(String(x.problemId), x); else if (!x.ok) errors.push({ model, problemId: String(x.problemId), error: x.error });
  }
  for (const [pid, x] of last) { if (!byProblem.has(pid)) byProblem.set(pid, []); byProblem.get(pid).push({ model, ...x }); }
}
const problemIds = [...byProblem.keys()];
const probs = problemIds.length ? await db.collection('problems').find({ id: { $in: problemIds } }, { projection: { _id: 0, id: 1, tags: 1, difficulty: 1, public: 1 } }).toArray() : [];
const byId = new Map(probs.map(p => [String(p.id), p]));
const now = new Date(); const docs = []; const report = { generatedAt: now.toISOString(), models: files.map(f => f.replace(/\.jsonl$/, '')), problemsAggregated: 0, problemsMissingMeta: 0, avgSkills: 0, minSkills: null, maxSkills: null, skillUsage: {}, lowConsensusFallbacks: 0, unresolvedSuggestions: 0, responseHistogram: {}, emptyConsensus: 0 };
for (const pid of problemIds.sort()) {
  const p = byId.get(pid); if (!p) { report.problemsMissingMeta++; continue; }
  const responses = byProblem.get(pid); const validModels = new Set(); const votes = new Map(); const suggestions = new Map();
  for (const x of responses) {
    if (!x.result || !Array.isArray(x.result.skills)) continue; if (validModels.has(x.model)) continue; validModels.add(x.model);
    for (const s of x.result.skills) {
      const id = String(s.id || ''); if (!leafIds.has(id)) continue;
      const v = votes.get(id) || { models: [], depths: [], confidences: [] };
      v.models.push(x.model); v.depths.push(Math.max(1, Math.min(3, Math.round(Number(s.depth) || 1)))); v.confidences.push(Math.max(0, Math.min(1, Number(s.confidence ?? 0.8)))); votes.set(id, v);
    }
    for (const ns of (x.result.new_suggestions || [])) { if (!ns || !ns.id) continue; const k=ns.id; const e=suggestions.get(k)||{id:ns.id,name:ns.name,description:ns.description||'',parents:new Set(),models:new Set(),count:0}; e.count++; e.models.add(x.model); if(ns.parent)e.parents.add(ns.parent); suggestions.set(k,e); }
  }
  const N = validModels.size; report.responseHistogram[N] = (report.responseHistogram[N] || 0) + 1; const minVotes = Math.max(2, Math.ceil(N * 0.75));
  let chosen = [...votes.entries()].map(([id, v]) => { const avgDepth = v.depths.reduce((a,b)=>a+b,0)/v.depths.length; const avgConf = v.confidences.reduce((a,b)=>a+b,0)/v.confidences.length; return { id, support: v.models.length, models: v.models.sort(), depth: Math.max(1, Math.min(3, Math.round(avgDepth))), confidence: +(avgConf * (v.models.length / Math.max(1, N))).toFixed(3), rawConfidence: +avgConf.toFixed(3) }; }).sort((a,b)=>b.support-a.support||b.confidence-a.confidence||b.depth-a.depth);
  let picked = chosen.filter(x => x.support >= minVotes).slice(0, 8);
  if (!picked.length && chosen.length) { report.lowConsensusFallbacks++; picked = chosen.slice(0, 1); }
  if (!picked.length) report.emptyConsensus++;
  const skillsOut = picked.map(x => x.id); const depths = {}; const confidence = {}; const support = {}; const modelSupport = {};
  for (const x of picked) { depths[x.id] = x.depth; confidence[x.id] = x.confidence; support[x.id] = x.support; modelSupport[x.id] = x.models; report.skillUsage[x.id] = (report.skillUsage[x.id] || 0) + 1; }
  docs.push({ problemId: pid, skills: skillsOut, depths, confidence, support, modelSupport, modelVotes: N, models: [...validModels].sort(), tags: p.tags || [], difficulty: Number(p.difficulty) || 0, public: p.public !== false, source: 'llm-consensus', model: 'deepseek-flash', consensus: { method: 'multi-role-majority', votesRequired: minVotes, validResponses: N, taxonomyVersion: '2026.12-consensus-v2', generatedAt: now }, reviewSuggestions: [...suggestions.values()].map(s=>({id:s.id,name:s.name,description:s.description,parents:[...s.parents],support:s.count,models:[...s.models]})), updatedAt: now });
  report.problemsAggregated++; report.avgSkills += skillsOut.length; report.minSkills = report.minSkills === null ? skillsOut.length : Math.min(report.minSkills, skillsOut.length); report.maxSkills = Math.max(report.maxSkills || 0, skillsOut.length); report.unresolvedSuggestions += suggestions.size;
}
report.avgSkills = +(report.avgSkills / Math.max(1, report.problemsAggregated)).toFixed(2);
report.failedRawLines = errors.length;
report.topSkills = Object.entries(report.skillUsage).sort((a,b)=>b[1]-a[1]).slice(0,30);
fs.writeFileSync(path.join(OUT, 'consensus-vectors.json'), JSON.stringify({ report, vectors: docs }, null, 1));
fs.writeFileSync(path.join(OUT, 'consensus-report.json'), JSON.stringify(report, null, 1));
console.log(JSON.stringify({ ...report, topSkills: report.topSkills.slice(0, 15) }, null, 1));
if (APPLY) {
  const existing = await db.collection('problem_vectors').find({ problemId: { $in: docs.map(d => d.problemId) } }).toArray();
  const bdir = path.join(OUT, 'backups'); fs.mkdirSync(bdir, { recursive: true }); const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(bdir, stamp + '-problem_vectors-before-consensus.json'), JSON.stringify(existing, null, 1));
  await db.collection('problem_vectors').createIndex({ problemId: 1 }, { unique: true });
  const ops = docs.map(d => ({ updateOne: { filter: { problemId: d.problemId }, update: { $set: d }, upsert: true } }));
  let modified = 0, upserted = 0;
  for (let i = 0; i < ops.length; i += 300) { const r = await db.collection('problem_vectors').bulkWrite(ops.slice(i, i + 300), { ordered: false }); modified += r.modifiedCount || 0; upserted += r.upsertedCount || 0; }
  console.log(JSON.stringify({ applied: docs.length, modified, upserted, backup: path.relative(ROOT, bdir) }));
}
await client.close();
