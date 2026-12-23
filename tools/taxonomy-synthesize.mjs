#!/usr/bin/env node
// Collect, cluster and summarize knowledge-point suggestions from consensus discovery checkpoints.
import fs from 'node:fs'; import path from 'node:path'; import dotenv from 'dotenv'; import { MongoClient } from 'mongodb';
dotenv.config({ path: ['.env.local', '.env'], override: false });
const ROOT = process.cwd(); const RAW = path.join(ROOT, 'data/skills-v2/raw/discover'); const OUT = path.join(ROOT, 'data/skills-v2/taxonomy'); fs.mkdirSync(OUT, { recursive: true });
const c = new MongoClient(process.env.MONGODB_URI); await c.connect(); const db = c.db(process.env.MONGODB_DB || 'wyk_math');
const existing = await db.collection('skills').find({}).sort({id:1}).toArray(); await c.close();
const existingIds = new Set(existing.map(s => s.id));
const parents = new Set(existing.map(s => s.parent).filter(Boolean));
const leaves = existing.filter(s => !parents.has(s.id));
fs.writeFileSync(path.join(OUT, 'existing-skills.json'), JSON.stringify(existing, null, 1));

function norm(s) { return String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
function nameKey(name) { return norm(name).split(' ').filter(w => !['theorem','theorem:','formula','identity','principle','law','rule','property','method','technique','concept','relation','and','of','the','a','an','for','with','in'].includes(w)).join(' '); }
const byId = new Map(); const byName = new Map(); let records = 0;
const files = fs.existsSync(RAW) ? fs.readdirSync(RAW).filter(f => f.endsWith('.jsonl')).sort() : [];
for (const f of files) {
  for (const line of fs.readFileSync(path.join(RAW, f), 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue; let x; try { x = JSON.parse(line); } catch { continue; }
    if (!x.ok || !x.result || !Array.isArray(x.result.new)) continue; records++;
    for (const n of x.result.new) {
      if (!n || !n.id || !n.name || existingIds.has(n.id)) continue;
      const key = norm(n.id);
      const e = byId.get(key) || { key, ids: new Map(), names: new Map(), descriptions: new Map(), parents: new Map(), kinds: new Map(), models: new Set(), problems: new Set(), count: 0 };
      e.count++; e.models.add(x.model || f); e.problems.add(x.problemId);
      e.ids.set(n.id, (e.ids.get(n.id) || 0) + 1);
      e.names.set(n.name, (e.names.get(n.name) || 0) + 1);
      if (n.description) e.descriptions.set(n.description, (e.descriptions.get(n.description) || 0) + 1);
      if (n.parent) e.parents.set(n.parent, (e.parents.get(n.parent) || 0) + 1);
      if (n.kind) e.kinds.set(n.kind, (e.kinds.get(n.kind) || 0) + 1);
      byId.set(key, e);
    }
  }
}
function top(map, n = 1) { return [...map.entries()].sort((a,b) => b[1]-a[1]).slice(0,n).map(x => x[0]); }
const clusters = [...byId.values()].map(e => ({
  key: e.key, count: e.count, problems: e.problems.size, models: [...e.models],
  id: top(e.ids), name: top(e.names), descriptions: top(e.descriptions, 2), parent: top(e.parents), kind: top(e.kinds),
  score: e.count * 2 + e.problems.size + e.models.length,
})).sort((a,b) => b.score - a.score || b.count - a.count);
// Merge exact normalized-name duplicates into a single candidate view.
const nameGroups = new Map();
for (const c of clusters) {
  const nk = nameKey(c.name[0] || '');
  if (!nk) continue;
  const g = nameGroups.get(nk) || { key: nk, displayName: c.name[0], ids: new Map(), descriptions: new Map(), parents: new Map(), kinds: new Map(), models: new Set(), problems: new Set(), count: 0 };
  g.count += c.count; c.models.forEach(m=>g.models.add(m)); c.problems.forEach?.(()=>{}); // keep cluster-level problem count conservative
  for (const id of c.id) g.ids.set(id, 1);
  c.name.forEach(n => g.displayName = n);
  c.descriptions.forEach(d => g.descriptions.set(d, 1));
  c.parent.forEach(p => g.parents.set(p, 1));
  c.kind.forEach(k => g.kinds.set(k, 1));
  g.problems = Math.max(g.problems || 0, c.problems);
  nameGroups.set(nk, g);
}
const grouped = [...nameGroups.values()].map(g => ({ key: g.key, name: g.displayName, ids: [...g.ids.keys()], descriptions: [...g.descriptions.keys()].slice(0,2), parents: [...g.parents.keys()].slice(0,3), kinds: [...g.kinds.keys()], models: g.models.size, problems: g.problems, count: g.count })).sort((a,b)=>b.count-a.count||b.problems-a.problems);
fs.writeFileSync(path.join(OUT, 'candidates-raw.json'), JSON.stringify(clusters, null, 1));
fs.writeFileSync(path.join(OUT, 'candidates-grouped.json'), JSON.stringify(grouped, null, 1));
console.log('files=' + files.length + ' discoveryRecords=' + records + ' uniqueIdClusters=' + clusters.length + ' nameClusters=' + grouped.length);
console.log('--- TOP 120 candidates (count | problems | models | suggested name | canonical ids | parents) ---');
for (const g of grouped.slice(0, 120)) console.log([g.count, g.problems, g.models, g.name, g.ids.slice(0,2).join(' / '), g.parents.slice(0,2).join(',')].join(' | '));
