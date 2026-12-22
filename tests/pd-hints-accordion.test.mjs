// Regression coverage: purchasable hints and the collapsible answer area belong to Course inline problems.
// The normal /problems/:id detail page keeps its original always-visible workbench.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(p, 'utf8');

test('problem detail page has no Course green triangle / answer accordion', () => {
  const pd = read('assets/js/pd-script.js');
  const extras = read('assets/js/pd-extras.js');
  const css = read('assets/css/pd.css');
  assert.ok(!pd.includes('answerToggleBtn'));
  assert.ok(!pd.includes('enhanceProblemLayout'));
  assert.ok(!pd.includes('pd-answer-accordion'));
  assert.ok(!extras.includes('answerAccordionBody'));
  assert.ok(extras.includes("const container = document.getElementById('splitContainer');"), 'timer stays on original detail target');
  assert.ok(!css.includes('.pd-answer-toggle'));
  assert.ok(!css.includes('.pd-answer-accordion'));
});

test('Course inline cards are statement → hints → collapsed answer accordion with far-right green triangle', () => {
  const js = read('assets/js/pages/course.js');
  const css = read('assets/css/course.css');
  assert.ok(js.includes('function setInlineAnswerOpen(card, open, opts)'));
  assert.ok(js.includes("ans.classList.toggle('is-open', isOpen)") && js.includes("body.setAttribute('inert', '')"), 'collapsed body is inert');
  const tpl = js.slice(js.indexOf('const answerId = inlineAnswerId(pid);'), js.indexOf('// Hints are always shown'));
  const iStmt = tpl.indexOf('class="ip-statement"');
  const iToggle = tpl.indexOf('class="ip-answer-toggle"', iStmt);
  const iHints = tpl.indexOf('class="ip-hints"');
  const iAnswer = tpl.indexOf('class="ip-answer is-collapsed"');
  const iModes = tpl.indexOf('class="ip-modes"');
  const iSubmit = tpl.indexOf('class="ip-submit"');
  assert.ok(iStmt >= 0 && iToggle > iStmt && iHints > iToggle && iAnswer > iHints && iModes > iAnswer && iSubmit > iModes, 'DOM order: statement(toggle) → hints → collapsed answer');
  assert.ok(tpl.includes('class="ip-answer__body" inert aria-hidden="true"'), 'answer body starts inert + aria-hidden');
  assert.ok(tpl.includes('aria-controls="${answerId}"') && tpl.includes('class="ip-answer-toggle__tri"'), 'toggle controls answer body');
  assert.ok(js.includes('loadInlineHints(card, pid);') && js.includes('setInlineAnswerOpen(card, false);'), 'hints load and accordion starts closed');
  assert.ok(js.includes('inlineAnswerBody(card).insertAdjacentHTML') && js.includes('inlineAnswerBody(card).appendChild(box)'), 'grading results stay inside accordion body');
  assert.ok(css.includes('.ip-answer-toggle {') && css.includes('color: var(--color-success);') && css.includes('border-left: 17px solid currentColor;'), 'green play triangle');
  assert.ok(css.includes('.ip-answer {') && css.includes('grid-template-rows: 0fr;') && css.includes('.ip-answer.is-open {') && css.includes('grid-template-rows: 1fr;'), 'accordion collapse/expand animation');
  assert.ok(css.includes(".ip-answer-toggle[aria-expanded=\"true\"] .ip-answer-toggle__tri") && css.includes('prefers-reduced-motion'), 'open rotation and reduced-motion fallback');
  assert.ok(css.includes('.ip-statement { position: relative; padding-right: 56px; }'), 'triangle sits at far right without overlapping statement text');
});

test('Course inline hints are always listed, priced 1000 server-side, and bought inline', () => {
  const js = read('assets/js/pages/course.js');
  const api = read('api/hint.js');
  assert.ok(js.includes('async function loadInlineHints(card, pid)') && js.includes("API.get('/api/hint?problemId='"), 'inline hints use the paid hints API');
  assert.ok(js.includes("API.post('/api/hint', { problemId: pid, hintId: hintId })"), 'unlock posts to hint API');
  assert.ok(js.includes("'Unlock · ' + fmtHintPrice(h.price) + ' tokens'"), 'locked hint shows token price');
  assert.ok(js.includes("No hints for this problem yet.") && js.includes('ip-hints-empty'), 'empty state still renders Hints section');
  assert.ok(js.includes("updateTopbarTokens(tok.daily, tok.global)"), 'topbar balance refreshes after purchase');
  assert.ok(js.includes("hint.appendChild(body);") && js.includes('renderMath(body);'), 'purchased hint revealed inline with math rendering');
  assert.match(api, /export const HINT_PRICE = 1000;/);
  assert.ok(api.includes('price: HINT_PRICE') && !api.includes('Math.max(0, Math.round(Number(h.price) || 0))'));
  assert.ok(api.includes('if (hint.price > 0 && !solved)') && api.includes('price: solved ? 0 : hint.price'));
  const imp = read('scripts/import-book1.mjs'); assert.ok(imp.includes('price: 1000'));
  const detail = read('assets/js/pd-solution.js');
  assert.ok(detail.includes('updateTopbarTokens(tok.daily, tok.global)'), 'detail hint purchase also refreshes balance');
  assert.ok(detail.includes('No hints for this problem yet.'), 'detail hints keep explicit empty state');
});