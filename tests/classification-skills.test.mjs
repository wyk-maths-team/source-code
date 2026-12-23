import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
test('admin classification stats report full scope and cookie-based API calls', () => {
  const api = read('api/classify.js');
  const ui = read('assets/js/pages/classification.js');
  assert.match(api, /total: candidates\.length/);
  assert.match(api, /classified: candidates\.length - pending/);
  assert.match(ui, /API\.post\('\/api\/classify'/);
  assert.doesNotMatch(ui, /Authorization: 'Bearer ' \+ token\(\)/);
  assert.match(ui, /if \(mode\(\) === 'regex'\) statBody\.regex/);
});
test('My Skills and student profile prefer English metadata', () => {
  const skills = read('assets/js/pages/my-skills.js');
  const profile = read('lib/student-profile.js');
  assert.match(skills, /return n\.en \|\| n\.zh/);
  assert.match(skills, /name\.en \|\| name\.zh/);
  assert.match(profile, /return name\.en \|\| name\.zh/);
  assert.match(read('skills.html'), /Search skills/);
});
test('consensus classification pipeline is Flash-only and resumable', () => {
  const tool = read('tools/consensus-classify.mjs');
  assert.doesNotMatch(tool, /ai-gateway\.vercel\.sh/);
  assert.doesNotMatch(tool, /deepseek-v4-pro/);
  assert.match(tool, /model: 'deepseek-flash'/);
  assert.match(tool, /done\.has\(String\(p\.id\)\)/);
  assert.match(read('tools/apply-consensus-vectors.mjs'), /multi-role-majority/);
});