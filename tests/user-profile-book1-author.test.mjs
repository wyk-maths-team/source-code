// Regression coverage: /users/:username must not synthesize a profile for a missing account;
// Book1 importer keeps root as author and never resets ratings/progress on re-import.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(p, 'utf8');

test('profile API returns 404 for a missing users document before building any profile data', () => {
  const src = read('api/users.js');
  const start = src.indexOf("if (action === 'profile') {");
  assert.ok(start >= 0, 'profile action exists');
  const end = src.indexOf("if (action === 'favorite')", start);
  assert.ok(end > start, 'profile block boundary');
  const block = src.slice(start, end);
  const lookup = block.indexOf("await db.collection('users').findOne(");
  const guard = block.indexOf("if (!user) return res.status(404).json({ success: false, message: 'User not found' });");
  const cache = block.indexOf('getPublicProblems');
  const rating = block.indexOf('getUserRating');
  assert.ok(lookup > 0, 'looks up the real users document');
  assert.ok(guard > lookup, '404 guard follows the lookup');
  assert.ok(cache > guard, 'no problem-bank work before existence is established');
  assert.ok(rating > guard, 'no rating work before existence is established');
});

test('profile page surfaces the API reason and never calls renderProfile on failure', () => {
  const js = read('assets/js/pages/user.js');
  assert.ok(js.includes("return { success: false, message: (err && err.message) || 'Failed to load profile.' };") , 'loadProfile preserves the 404 message');
  assert.ok(js.includes("const reason = (data && data.message) || 'Failed to load profile.';"), 'init reads the failure reason');
  assert.ok(js.includes('mainContainer.innerHTML = `<div class="error-msg">${escapeHtml(reason)}</div>`;'), 'error is rendered safely');
  const init = js.slice(js.lastIndexOf('(async function init()'));
  assert.ok(init.includes('if (!data || !data.success)'), 'failure is checked before render');
  assert.ok(init.indexOf('return;') < init.indexOf('renderProfile(data);'), 'failed load returns before renderProfile');
});

test('Book1 importer authors problems as root and keeps rating/progress fields insert-only', () => {
  const src = read('scripts/import-book1.mjs');
  assert.ok(src.includes("postby: 'root', pb: 'root', source: 'book1', sourceOrder: index + 1"), 'root is the imported author');
  assert.ok(!src.includes("postby: 'book1'"), 'no stale book1 author default');
  assert.ok(src.includes('$set: { ...syncFields, updatedAt: now }'), 're-import syncs only authored content');
  assert.ok(src.includes('$setOnInsert: { createdAt: now, difficulty, difficultyUpdatedAt, difficultyUpdatedBy, solves }'), 'difficulty and solves are insert-only defaults');
  assert.ok(src.includes('const { difficulty, difficultyUpdatedAt, difficultyUpdatedBy, solves, ...syncFields } = doc;'), 'guarded fields are stripped from $set');
});