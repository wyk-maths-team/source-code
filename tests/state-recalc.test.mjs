import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { deriveStatesByUser } from '../lib/state-recalc.js';
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
test('state recomputation mirrors submission transitions', () => {
  const map = deriveStatesByUser([
    { username: 'u', problemId: 'P1', status: 'WA' },
    { username: 'u', problemId: 'P1', status: 'SE' },
    { username: 'u', problemId: 'P2', status: 'PS50' },
    { username: 'u', problemId: 'P2', status: 'AC' },
    { username: 'u', problemId: 'P2', status: 'WA' },
    { username: 'u', problemId: 'P3', status: 'AC' },
    { username: 'u', problemId: 'P3', status: 'V00' },
    { username: 'u', problemId: 'P4', status: 'SE' },
    { username: 'u', problemId: 'OLD', status: 'AC' },
    { username: 'v', problemId: 'P5' }, // legacy record: unmarked legacy answer counts as WA
  ], new Set(['P1','P2','P3','P4','P5']));
  assert.deepEqual(map.get('u'), { P1: 'failed', P2: 'passed', P3: 'passed' });
  assert.deepEqual(map.get('v'), { P5: 'failed' });
});
test('Recalculate admin page exposes one solve-sync button and a five-minute function', () => {
  const html = read('admin/recalculate.html');
  assert.equal((html.match(/<button\b/gi) || []).length, 1);
  assert.match(html, /id="recalcSolvesBtn"[^>]*>sync solves with submissions</i);
  const cfg = JSON.parse(read('vercel.json'));
  assert.equal(cfg.functions['api/admin-recalculate*'].maxDuration, 300);
  assert.ok(cfg.rewrites.some(r => r.source === '/admin/recalculate' && r.destination === '/admin/recalculate.html'));
  // 全站重算只允许 root（学校管理员不能触发跨校维护）。
  assert.match(read('api/admin-recalculate.js'), /!decoded \|\| decoded\.role !== 'root'/);
});
test('state sync clears materialized rating caches when a user changes', () => {
  const src = read('lib/state-recalc.js');
  assert.match(src, /\$unset: \{ rating: '', ratingMeta: '', ratingSolvedCount: '', ratingUpdatedAt: '' \}/);
  assert.match(read('api/admin-recalculate.js'), /invalidateAllUserRatingCache\(\)/);
});
