// Regression coverage for the Book1 course renderer, extracted problems and geek UI refinements.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(p, 'utf8');
const has = (haystack, needle, why) => assert.ok(haystack.includes(needle), why || ('missing: ' + needle));

test('processed Book1 reader is compact, lazy-loads GitHub WebP figures and keeps 221 problem slots', () => {
  const html = read('assets/course/book1.html');
  const manifest = JSON.parse(read('assets/course/book1-manifest.json'));
  const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map(m => m[0]);
  assert.equal(imgs.length, manifest.visibleFiguresInReader);
  assert.equal(imgs.length, 18, 'worked solutions removed; only figures outside problem regions stay in reader');
  for (const tag of imgs) {
    assert.match(tag, /src="https:\/\/cdn\.jsdelivr\.net\/gh\/wyk-math-team\/static@main\/images\/course\/book1\/figures\/[A-Za-z0-9_.-]+\.webp"/);
    assert.match(tag, /\bloading="lazy"/); assert.match(tag, /\bdecoding="async"/);
  }
  assert.ok(!html.includes('assets/figures'));
  assert.ok(!/book1\/figures\/[^"']+\.png/.test(html));
  const ids = [...html.matchAll(/<div\b[^>]*\bid="(B\d+C\d+Q\d+)"/g)].map(m => m[1]);
  assert.equal(ids.length, 221); assert.equal(new Set(ids).size, 221);
  assert.ok(ids.includes('B01C001Q01') && ids.includes('B01C002Q148') && ids.includes('B01C003Q43'));
});

test('Book1 figure accounting: every image is either visible, question-owned, or hidden with a solution', () => {
  const m = JSON.parse(read('assets/course/book1-manifest.json'));
  assert.equal(m.sourceFigures, 341);
  assert.equal(m.movedIntoProblems, 90);
  assert.equal(m.hiddenSolutionFigures, 233);
  assert.equal(m.visibleFiguresInReader + m.movedIntoProblems + m.hiddenSolutionFigures, m.sourceFigures);
  assert.equal(m.problems, 221); assert.equal(m.hints, 374);
  assert.equal(Object.keys(m.statementFiguresByProblem).length, 90);
  assert.deepEqual(m.statementFiguresByProblem.B01C001Q16, ['1-7']);
  assert.deepEqual(m.statementFiguresByProblem.B01C002Q04, ['2-5']);
  // Auxiliary construction figure 2-6 stays with the hidden solution instead of leaking into the question.
  assert.ok(!m.statementFiguresByProblem.B01C002Q04.includes('2-6'));
  const extracted = JSON.parse(read('data/book1/extracted-problems.json'));
  assert.equal(extracted.length, 221);
  assert.ok(extracted.every(p => p.ans && p.ans.trim().length > 0));
  assert.equal(extracted.filter(p => p.exact !== '').length, 59);
  assert.ok(extracted.every(p => Array.isArray(p.hints)));
  const q4 = extracted.find(p => p.id === 'B01C002Q04');
  assert.ok(q4.statement.includes('figures/fig-2-5.webp'));
  assert.ok(q4.ans.includes('figures/fig-2-6.webp'));
  assert.ok(!q4.statement.includes('fig-2-6.webp'));
});

test('course API carries book format metadata and extracts id-based problem placeholders', () => {
  const api = read('api/course.js');
  has(api, "format: course.format === 'book' ? 'book' : 'plain'");
  has(api, "format: c.format === 'book' ? 'book' : 'plain'");
  has(api, 'const bookRe = /<div\\b[^>]*\\bid\\s*=\\s*["\'](B\\d+C\\d+Q\\d+)["\'][^>]*>\\s*<\\/div>/gi;');
  has(api, 'if (body.format !== undefined)');
  has(api, "book: course.format === 'book' && course.book");
});

test('course renderer caches problems per document and implements book cleanup, TOC links and animated accordions', () => {
  const js = read('assets/js/pages/course.js');
  has(js, 'const courseProblemCache = new Map();');
  has(js, "API.get('/api/problem?action=page&id='");
  assert.equal((js.match(/action=page&id=/g) || []).length, 1, 'single cached problem fetch site');
  has(js, 'problem = await loadCourseProblem(pid);');
  has(js, 'function deferImages(container)');
  has(js, "img.setAttribute('loading', 'lazy')");
  has(js, "const isBook = c.format === 'book';");
  has(js, 'function prepareBookReader(contentEl)');
  has(js, "if (title === '内容简介' || title === '前言' || title === '目录')");
  has(js, "details.className = 'book-accordion'");
  has(js, "nav.className = 'book-toc'");
  has(js, "a.href = '#' + item.id; a.dataset.target = item.id;");
  has(js, 'animateBookAccordion(details, true, animate)');
  has(js, "body.animate([");
  has(js, "window.addEventListener('hashchange', window.__courseHashHandler)");
  has(js, 'if (!isBook) {');
  has(js, 'renderProblemIndex(c);');
  has(js, 'renderCourseDrawPad(c);');
  has(js, 'Book reader keeps every problem inline at its original place only');
  has(js, 'ph.replaceWith(card);');
  assert.ok(!js.includes('class="course-console"'), 'obvious command-line bar removed');
});

test('course Draw opens shared full-screen scratchpad with statement and submits sketch', () => {
  const js = read('assets/js/pages/course.js');
  has(js, 'function openInlineScratchpad(problem, pid, card, statusEl)');
  has(js, 'function loadCourseScratchpad()');
  has(js, '/assets/js/pd-scratchpad.js');
  has(js, 'external: true');
  has(js, 'statementHtml: problem.statement');
  has(js, 'closeOnSuccess: true');
  has(js, "API.post('/api/submit', { problemId: pid, type: 'image', image: imageData })");
  has(js, "if (b.dataset.mode === 'draw')");
  has(js, 'openInlineScratchpad(problem, pid, card, statusEl);');
  const pad = read('assets/js/pd-scratchpad.js');
  has(pad, "let activeContext = null;");
  has(pad, "window.PDScratchpad = { open: openScratchpad, close: close };");
  has(pad, "const external = !!(opts && typeof opts === 'object' && opts.external === true);");
  has(pad, 'if (activeContext && activeContext.onSubmit)');
  has(pad, 'if (!isProblemDetailPage()) return;');
  has(pad, 'function close(skipSave)');
});

test('geek course stylesheet: removed CLI bar, softened radii, token-only, accordion/TOC/inline states', () => {
  const css = read('assets/css/course.css');
  const noComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.equal((noComments.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) || []).length, 0, 'course.css must use semantic tokens only');
  assert.ok(!css.includes('.course-console'));
  has(css, '.track-card {');
  has(css, 'border-radius: 6px;');
  has(css, '.book-toc {');
  has(css, '.book-accordion {');
  has(css, '.book-accordion__summary {');
  has(css, '.ba-toggle::before { content: "+"; }');
  has(css, 'scroll-margin-top: 86px;');
  has(css, '.course-content--book figure img {');
  has(css, 'background: var(--ck-terminal-bg);');
  has(css, 'prefers-reduced-motion');
  const html = read('course.html');
  const styleEnd = html.indexOf('</style>');
  const link = html.indexOf('/assets/css/course.css');
  assert.ok(link > styleEnd && link < html.indexOf('</head>'), 'geek overrides load after legacy inline rules');
});
