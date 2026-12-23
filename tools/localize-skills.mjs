#!/usr/bin/env node
// Rewrite existing skill descriptions into concise English using DeepSeek Flash only.
import fs from 'node:fs'; import path from 'node:path'; import dotenv from 'dotenv'; import { MongoClient } from 'mongodb';
import { askDeepSeekAPI } from '../lib/deepseek-api.js';
dotenv.config({ path: ['.env.local', '.env'], override: false });
const OUT = path.join(process.cwd(), 'data/skills-v2/taxonomy/existing-en.json'); fs.mkdirSync(path.dirname(OUT), { recursive: true });
const c = new MongoClient(process.env.MONGODB_URI); await c.connect(); const db = c.db(process.env.MONGODB_DB || 'wyk_math');
const skills = await db.collection('skills').find({}).sort({ id: 1 }).toArray(); await c.close();
let result = {}; try { result = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch {}
const CHUNK = 20, CONC = 4;
const chunks = []; for (let i = 0; i < skills.length; i += CHUNK) chunks.push(skills.slice(i, i + CHUNK));
const queue = chunks.map((items, idx) => ({ idx, items })).filter(x => x.items.some(s => !result[s.id]));
let cursor = 0, done = 0, failed = 0;
function extractJson(text) { let raw = String(text || '').trim(); const s = raw.indexOf('{'), e = raw.lastIndexOf('}'); if (s >= 0 && e > s) raw = raw.slice(s, e + 1); try { return JSON.parse(raw); } catch { return null; } }
async function worker() {
  while (true) {
    const at = cursor++; if (at >= queue.length) break; const { idx, items } = queue[at];
    const prompt = [
      'You are an expert mathematics curriculum editor. Rewrite every skill description below into clear, concise, natural English.',
      'Keep the mathematical meaning exact. Maximum 240 characters each. No markdown, no newlines inside description.',
      'Return JSON only: {"items":[{"id":"exact.skill.id","name":"English display name","description":"English description"}]}',
      'Preserve the exact id strings and include every id once. Prefer a clean Title Case name (expanding acronyms only when unambiguous).',
      '',
      ...items.map(s => '- id: ' + s.id + '\n  current name: ' + ((s.name && (s.name.en || s.name.zh)) || '') + '\n  current description: ' + String(s.description || '').replace(/\s+/g, ' ').slice(0, 600)),
    ].join('\n');
    let ok = false;
    for (let attempt = 1; attempt <= 4 && !ok; attempt++) {
      try {
        const out = await askDeepSeekAPI(prompt, { effort: 'low', timeoutMs: 90000, maxTokens: 4000, jsonMode: true });
        const obj = extractJson(out.content); if (!obj || !Array.isArray(obj.items)) throw new Error('bad JSON');
        const byId = new Map(obj.items.map(x => [String(x.id), x]));
        for (const s of items) {
          const x = byId.get(s.id); if (!x || !x.description) continue;
          result[s.id] = { name: String(x.name || (s.name && s.name.en) || s.id).trim().slice(0, 120), description: String(x.description).replace(/\s+/g, ' ').trim().slice(0, 400) };
        }
        ok = true;
      } catch (e) { if (attempt === 4) { failed++; console.error('[chunk ' + idx + '] failed: ' + e.message); } else await new Promise(r => setTimeout(r, 800 * attempt)); }
    }
    if (ok) { done++; fs.writeFileSync(OUT, JSON.stringify(result, null, 1)); if (done % 2 === 0 || done === queue.length) console.log('localized chunks ' + done + '/' + queue.length + ' skills=' + Object.keys(result).length); }
  }
}
await Promise.all(Array.from({ length: Math.min(CONC, queue.length) }, worker));
fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
console.log('DONE skills=' + Object.keys(result).length + ' total=' + skills.length + ' failedChunks=' + failed);
