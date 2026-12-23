#!/usr/bin/env node
// Migrate static images/problems/{jpg,jpeg,png} references in problems collection to their new .webp equivalents.
import fs from 'node:fs'; import path from 'node:path'; import dotenv from 'dotenv'; import { MongoClient } from 'mongodb';
dotenv.config({ path: ['.env.local', '.env'], override: false });
const APPLY = process.argv.includes('--apply');
const report = JSON.parse(fs.readFileSync('tmp/problems-webp/conversion-report.json', 'utf8'));
const valid = new Set(report.files.map(x => x.webp.replace(/\.webp$/i, ''))); // stems by exact source stem
const prefix = 'https://cdn.jsdelivr.net/gh/wyk-math-team/static@main/images/problems/';
const re = new RegExp('https://cdn\\.jsdelivr\\.net/gh/wyk-math-team/static@main/images/problems/([^"\'\\s<>?]+)\\.(?:jpe?g|png)', 'gi');
function transform(v) {
  if (typeof v === 'string') {
    let count = 0; let missing = [];
    const out = v.replace(re, (m, rawBase, tail) => {
      let base; try { base = decodeURIComponent(rawBase); } catch { base = rawBase; }
      // valid stems may be uppercase/case-sensitive; map case-insensitively as a safety net
      if (!valid.has(base)) {
        const lower = [...valid].find(x => x.toLowerCase() === base.toLowerCase());
        if (!lower) { missing.push(base); return m; }
        base = lower;
      }
      count++; return prefix + encodeURIComponent(base) + '.webp';
    });
    return { value: out, changed: out !== v, count, missing };
  }
  if (Array.isArray(v)) {
    let changed = false, count = 0, missing = []; const arr = v.map(x => { const r = transform(x); changed ||= r.changed; count += r.count || 0; if (r.missing) missing.push(...r.missing); return r.value; });
    return { value: arr, changed, count, missing };
  }
  if (v && typeof v === 'object' && !(v instanceof Date) && !(v.constructor && v.constructor.name === 'ObjectId')) {
    let changed = false, count = 0, missing = []; const obj = {};
    for (const [k, x] of Object.entries(v)) { const r = transform(x); changed ||= r.changed; count += r.count || 0; if (r.missing) missing.push(...r.missing); obj[k] = r.value; }
    return { value: obj, changed, count, missing };
  }
  return { value: v, changed: false, count: 0, missing: [] };
}
const client = new MongoClient(process.env.MONGODB_URI); await client.connect(); const db = client.db(process.env.MONGODB_DB || 'wyk_math');
const docs = await db.collection('problems').find({}).toArray();
const updates = [], changedDocs = []; let totalReplacements = 0; const missingSet = new Set(); const fields = {};
for (const doc of docs) {
  const set = {}; let changed = false;
  for (const [k, v] of Object.entries(doc)) {
    if (k === '_id') continue; const r = transform(v);
    if (r.missing && r.missing.length) r.missing.forEach(x => missingSet.add(x));
    if (r.changed) { set[k] = r.value; changed = true; totalReplacements += r.count; fields[k] = (fields[k] || 0) + r.count; }
  }
  if (changed) { updates.push({ updateOne: { filter: { _id: doc._id }, update: { $set: set } } }); changedDocs.push(doc); }
}
const summary = { totalProblems: docs.length, changedDocs: changedDocs.length, totalReplacements, fields, missingSourceImages: [...missingSet] };
console.log(JSON.stringify(summary, null, 1));
if (missingSet.size) { console.error('ABORT: some referenced images have no converted WebP'); process.exit(2); }
if (!APPLY) { console.log('(dry run; add --apply)'); await client.close(); process.exit(0); }
const bdir = 'data/mathconceptition/backups'; fs.mkdirSync(bdir, { recursive: true }); const stamp = new Date().toISOString().replace(/[:.]/g, '-');
fs.writeFileSync(path.join(bdir, stamp + '-problems-before-webp-refs.json'), JSON.stringify(changedDocs, null, 1));
let modified = 0; for (let i = 0; i < updates.length; i += 100) { const r = await db.collection('problems').bulkWrite(updates.slice(i, i + 100), { ordered: false }); modified += r.modifiedCount || 0; }
await db.collection('metadata').updateOne({ _key: 'problemsVersion' }, { $set: { version: Date.now(), updatedAt: new Date(), reason: 'problems-images-webp-migration' } }, { upsert: true });
console.log(JSON.stringify({ applied: updates.length, modified, backup: path.join(bdir, stamp + '-problems-before-webp-refs.json') }));
await client.close();
