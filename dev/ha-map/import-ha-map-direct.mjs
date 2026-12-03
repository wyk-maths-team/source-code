// tools/import-ha-map-direct.mjs —— 直连 Mongo 写入 HA 地图（与 API 写入等价）
import fs from 'node:fs';
import { MongoClient } from 'mongodb';

const plan = JSON.parse(fs.readFileSync('C:/moj/temp/ha-plan.json', 'utf8'));
const c = new MongoClient(process.env.MONGODB_URI);
await c.connect();
const db = c.db(process.env.MONGODB_DB || 'wyk_math');
const steles = db.collection('game_steles');
const links = db.collection('game_links');

const now = Date.now();
let created = 0, updated = 0, placed = 0, linked = 0;

for (const s of plan.steles) {
  const doc = {
    id: s.id,
    problems: s.problems,
    description: s.description,
    x: s.x,
    y: s.y,
    solved: 0,
    updatedAt: now,
  };
  const r = await steles.updateOne({ id: s.id }, { $set: doc, $setOnInsert: { createdAt: now } }, { upsert: true });
  if (r.upsertedCount) created++; else updated++;
  placed++;
}

// 先清掉这些新碑之间可能残留的连线，再重建
const ids = plan.steles.map(s => s.id);
await links.deleteMany({ a: { $in: ids }, b: { $in: ids } });
for (const l of plan.links) {
  await links.insertOne({ a: l.a, b: l.b, createdAt: now });
  linked++;
}

const total = await steles.countDocuments({ id: { $in: ids } });
const withPos = await steles.countDocuments({ id: { $in: ids }, x: { $ne: null } });
console.log(JSON.stringify({ created, updated, placed, linked, total, withPos }, null, 1));
await c.close();
