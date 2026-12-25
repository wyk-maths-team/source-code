// Regression coverage for B-only batch statements and the Course versioned IndexedDB cache.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(p, 'utf8');
const has = (s, n, why) => assert.ok(s.includes(n), why || ('missing: ' + n));

test('problem API supports multi-id statements only for B-prefixed problems and returns problemsVersion', () => {
  const api = read('api/problem.js');
  has(api, "if (req.query.withStatement === '1') {");
  has(api, "if (!idArray.every(id => /^B/.test(id))) {");
  has(api, "message: 'statement is only available for B-prefixed problems'");
  has(api, "if (idArray.length > 500) {");
  has(api, "projection: { _id: 0, ans: 0, logic: 0, exact: 0, exactAns: 0 }");
  has(api, "db.collection('metadata').findOne({ _key: 'problemsVersion' }");
  has(api, "return res.status(200).json({ success: true, version: meta ? meta.version || 0 : 0, problems });");
  has(api, "p.statement = filterInnerImages(p.statement, canSeeInner);");
  has(api, "if (withStatement && !/^B/.test(String(p.id))) delete p.statement;");
  has(api, "const problems = await fetchProblemsWithSolves(db, filter, sortBy, order);", 'legacy favorites path must remain without statements');
  assert.ok(api.indexOf("if (req.query.withStatement === '1')") < api.indexOf("const problems = await fetchProblemsWithSolves(db, filter, sortBy, order);"));
});

test('course prefetches all B problems into IndexedDB and reuses cache when problemsVersion matches', () => {
  const js = read('assets/js/pages/course.js');
  has(js, "const COURSE_CACHE_DB = 'wyk_course_problems';");
  has(js, "const COURSE_CACHE_STORE = 'courses';");
  has(js, 'window.indexedDB.open(COURSE_CACHE_DB, 1)');
  has(js, "function prepareCourseProblemCache(track, id, pids) {");
  has(js, "API.get('/api/problem?checkVersion=1')");
  has(js, "'/api/problem?ids=' + encodeURIComponent(ids.join(',')) + '&withStatement=1'");
  has(js, 'await courseCacheGet(key)');
  has(js, 'await courseCachePut(key, { version: version, idsKey: idsKey, problems: map, savedAt: Date.now() })');
  has(js, "if (serverVersion === null || Number(cached.version) === serverVersion) {");
  has(js, 'hydrateCourseProblemCache(cached.problems, ids);');
  has(js, 'if (isBook) courseProblemCacheReady = prepareCourseProblemCache(track, id, pids);');
  has(js, 'return courseProblemCacheReady.catch(function () {}).then(function () {');
  has(js, "API.get('/api/problem?action=page&id=' + encodeURIComponent(pid))", 'single-problem fallback for cache misses');
});

test('original book removes contact paragraphs, links TOC entries, and simplifies exercise chrome and locked hints', () => {
  const js = read('assets/js/pages/course.js');
  const css = read('assets/css/course.css');
  has(js, 'function hasContactInfo(text) {');
  has(js, "if (tag === 'P' && hasContactInfo(node.textContent)) return;");
  has(js, "tocTargets.set(normTocKey(title), current.id);");
  has(js, "a.className = 'orig-toc__link';");
  has(js, "li.insertBefore(a, li.firstChild);");
  has(css, '.course-content--original .orig-toc__link {');
  has(js, "const originalBook = !!card.closest('.course-content--original');");
  has(js, "const badge = originalBook");
  assert.ok(js.includes("const simpleLabel = '提示' + chineseHintNumber(i + 1);"));
  has(js, "const unlockText = free ? '【免费查看】' : '【解锁：' + (Number(h.price) || 0) + '】';");
  has(js, "'<i class=\"fas ' + (free ? 'fa-lock-open' : 'fa-lock') + '\" aria-hidden=\"true\"></i>'");
  has(css, '.course-content--original .ip-hint-buy.ip-hint-buy--row {');
  has(css, '.course-content--original .ip-hint-unlock {');
  const book = read('assets/course/book1.html');
  assert.ok(!/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(book), 'no email contact details remain in Book1 source');
  assert.ok(!book.includes('88254888') && !book.includes('88254052'), 'no phone contact details remain in Book1 source');
});
