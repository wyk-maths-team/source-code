#!/usr/bin/env node
// Apply the Flash-localized taxonomy and synthesized 59 new knowledge points. Backs up DB documents first.
import fs from 'node:fs'; import path from 'node:path'; import dotenv from 'dotenv'; import { MongoClient } from 'mongodb';
dotenv.config({ path: ['.env.local', '.env'], override: false });
const ROOT = process.cwd(); const TAX = path.join(ROOT, 'data/skills-v2/taxonomy');
const localized = JSON.parse(fs.readFileSync(path.join(TAX, 'existing-en.json'), 'utf8'));
const additions = JSON.parse(fs.readFileSync(path.join(TAX, 'additions.json'), 'utf8'));
const client = new MongoClient(process.env.MONGODB_URI); await client.connect(); const db = client.db(process.env.MONGODB_DB || 'wyk_math');
const [skills, vectors, edges] = await Promise.all([db.collection('skills').find({}).toArray(), db.collection('problem_vectors').find({}).toArray(), db.collection('skill_edges').find({}).toArray()]);
const stamp = new Date().toISOString().replace(/[:.]/g, '-'); const bak = path.join(ROOT, 'data/skills-v2/backups', stamp); fs.mkdirSync(bak, { recursive: true });
fs.writeFileSync(path.join(bak, 'skills.json'), JSON.stringify(skills, null, 1)); fs.writeFileSync(path.join(bak, 'problem_vectors.json'), JSON.stringify(vectors, null, 1)); fs.writeFileSync(path.join(bak, 'skill_edges.json'), JSON.stringify(edges, null, 1));
const ids = new Set(skills.map(s => s.id)); const existingById = new Map(skills.map(s => [s.id, s]));
for (const a of additions) { if (ids.has(a.id)) { const old = existingById.get(a.id); if (!old || old.taxonomyVersion !== '2026.12-consensus-v2') throw new Error('duplicate id ' + a.id); } else ids.add(a.id); }
for (const a of additions) if (a.parent && !ids.has(a.parent)) throw new Error('missing parent ' + a.parent);
const now = new Date();
let updated = 0;
for (const s of skills) {
  const en = localized[s.id]; if (!en) continue;
  const set = { description: en.description, 'name.en': en.name, status: 'active', language: 'en', taxonomyVersion: '2026.12-consensus-v2', updatedAt: now };
  await db.collection('skills').updateOne({ id: s.id }, { $set: set }); updated++;
}
for (const a of additions) {
  const level = a.parent.split('.').length + 1;
  await db.collection('skills').updateOne({ id: a.id }, { $set: { id: a.id, name: { en: a.name }, parent: a.parent, level, description: a.description, kind: a.kind || 'concept', aliases: a.aliases || [], status: 'active', language: 'en', source: 'consensus-v2', taxonomyVersion: '2026.12-consensus-v2', updatedAt: now }, $setOnInsert: { createdAt: now } }, { upsert: true });
}
const after = await db.collection('skills').find({ status: { $ne: 'retired' } }).sort({ id: 1 }).toArray();
const parents = new Set(after.map(s => s.parent).filter(Boolean)); const leaves = after.filter(s => !parents.has(s.id));
fs.writeFileSync(path.join(TAX, 'final-taxonomy.json'), JSON.stringify({ version: '2026.12-consensus-v2', generatedAt: now.toISOString(), total: after.length, leaves: leaves.length, skills: after }, null, 1));
console.log(JSON.stringify({ backup: path.relative(ROOT, bak), existingUpdated: updated, added: additions.length, totalActive: after.length, leaves: leaves.length }));
await client.close();
