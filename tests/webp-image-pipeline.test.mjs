import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
test('admin problem uploads compress to WebP instead of JPEG', () => {
  for (const file of ['assets/js/pages/admin-editproblem.js','assets/js/pages/admin-newproblem.js']) {
    const src = read(file);
    assert.match(src, /toDataURL\(['"]image\/webp['"], quality\)/);
    assert.doesNotMatch(src, /toDataURL\(['"]image\/jpeg['"], quality\)/);
  }
});
test('GitHub image pipeline accepts WebP and derives .webp extension', () => {
  const gh = read('lib/github-upload.js');
  assert.match(gh, /\['jpg', 'png', 'gif', 'webp', 'svg'\]/);
  const api = read('api/problem.js');
  assert.ok(api.includes('webp'), 'adminUploadImage should accept WebP');
});
test('WebP reference migration tool preserves only project problem URLs', () => {
  const mig = read('tools/migrate-problem-images-webp-refs.mjs');
  assert.match(mig, /images\/problems/);
  assert.match(mig, /problems-images-webp-migration/);
  assert.match(mig, /missingSourceImages/);
});