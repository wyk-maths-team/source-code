import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const js = fs.readFileSync(new URL('../assets/js/problems-list.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../assets/css/problems.css', import.meta.url), 'utf8');
const api = fs.readFileSync(new URL('../api/problem.js', import.meta.url), 'utf8');
test('problems quick categories are the two requested contest groups', () => {
  assert.match(js, /title: 'Local Contests'/);
  assert.match(js, /title: 'External Contests'/);
  assert.doesNotMatch(js, /title: 'Learn'/);
  assert.doesNotMatch(js, /title: 'Exercises'/);
  for (const tag of ['HKMHASC','HKMO','IMO Prelim','MathConceptition','CHSML','CMO','CTST']) assert.ok(js.includes("name: '" + tag + "'"));
});
test('problems list normalizes unrated difficulty and renders em dash safely', () => {
  assert.match(js, /function normalizeProblem/);
  assert.match(js, /diffDisplay = '—'/);
  assert.match(js, /rawDiff !== null && rawDiff !== undefined/);
});
test('problems list exposes URL-backed quick filters and AND/OR tag mode', () => {
  assert.match(js, /class="quick-filter-btn/);
  assert.match(js, /difficultyFilterSelect/);
  assert.match(js, /tagModeBtn/);
  assert.match(js, /params\.set\('tagMode'/);
  assert.match(js, /stateFilter/);
});
test('problems pagination shows a six-page window', () => {
  assert.match(js, /const PAGE_WINDOW = 6/);
  assert.match(js, /start \+ PAGE_WINDOW - 1/);
});
test('problems page has safe render fallback and responsive styles', () => {
  assert.match(js, /function renderSafely/);
  assert.match(js, /Problem list could not be displayed/);
  assert.match(css, /position: sticky/);
  assert.match(css, /@media \(max-width: 640px\)/);
});
test('catalog API accepts conditional ETag and catalog alias', () => {
  assert.match(api, /req\.query\.catalog === '1'/);
  assert.match(api, /if-none-match/);
  assert.match(api, /res\.status\(304\)\.end\(\)/);
});test('contest filters are mutually exclusive and top Bookmarked link is removed', () => {
  assert.match(js, /const CONTEST_TAGS = new Set\(/);
  for (const tag of ['HKMHASC','HKMO','IMO Prelim','MathConceptition','CHSML','CMO','CTST']) {
    assert.ok(js.includes("'" + tag + "'"));
  }
  assert.match(js, /for \(const other of CONTEST_TAGS\) if \(other !== tag\) activeTags.delete\(other\)/);
  assert.doesNotMatch(js, /<a href="\/problems\/bookmarked"/);
});
test('eight-character problem IDs stay on a single line while longer IDs can wrap', () => {
  assert.match(js, /String\(prob\.id\)\.length > 8 \? ' long-id' : ''/);
  assert.match(css, /\.col-id\.long-id\s*\{[^}]*white-space: normal/s);
  assert.match(css, /\.col-id\s*\{[^}]*width: 112px;[^}]*white-space: nowrap/s);
});
