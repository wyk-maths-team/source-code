// Regression coverage: problem details show Hints between statement and a collapsed answer accordion;
// every hint costs exactly 1000 tokens until solved, and revealed hints stay inline in the list.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(p, 'utf8');

test('problem detail layout is statement → hints → collapsible answer accordion with a green play triangle', () => {
  const pd = read('assets/js/pd-script.js');
  const css = read('assets/css/pd.css');
  assert.ok(pd.includes('function enhanceProblemLayout()'));
  assert.ok(pd.includes("header.after(split)"), 'statement moves directly under header');
  assert.ok(pd.includes('shell.insertBefore(hints, split.nextSibling)'), 'hints sit directly after statement');
  assert.ok(pd.includes("acc.id = 'answerAccordion'") && pd.includes("body.id = 'answerAccordionBody'"), 'workbench is wrapped in accordion body');
  assert.ok(pd.includes('body.appendChild(wb)') && pd.includes("acc.className = 'pd-answer-accordion is-collapsed'"), 'answer area collapsed in initial DOM');
  assert.ok(pd.includes("btn.className = 'pd-answer-toggle'") && pd.includes("btn.setAttribute('aria-controls', 'answerAccordionBody')"), 'toggle is accessible and tied to accordion body');
  assert.ok(pd.includes('setAnswerExpanded(false)') && pd.includes("body.setAttribute('inert', '')") && pd.includes("btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false')"), 'collapsed controls are inert and state is mirrored to aria-expanded');
  assert.ok(pd.includes('enhanceProblemLayout();\n        renderStatement(cached.statement'), 'cached render also gets accordion layout');
  assert.ok(pd.includes('enhanceProblemLayout();\n        renderStatement(problem.statement'), 'fresh render gets accordion layout');
  assert.ok(css.includes('.pd-answer-accordion {') && css.includes('grid-template-rows: 0fr;') && css.includes('.pd-answer-accordion.is-open {') && css.includes('grid-template-rows: 1fr;'), 'CSS collapse/expand animation');
  assert.ok(css.includes("border-left: 17px solid currentColor;") && css.includes('.pd-answer-toggle') && css.includes('color: var(--color-success);'), 'green play triangle at statement far right');
  assert.ok(css.includes(".pd-answer-toggle[aria-expanded=\"true\"] .pd-answer-toggle__tri") && css.includes('prefers-reduced-motion'), 'open rotation + reduced-motion fallback');
  const extras = read('assets/js/pd-extras.js');
  assert.ok(extras.includes("document.getElementById('answerAccordionBody') || document.getElementById('splitContainer')"), 'timer lives inside answer accordion');
});

test('every problem renders a Hints section and each hint costs exactly 1000 until solved', () => {
  const api = read('api/hint.js');
  const ui = read('assets/js/pd-solution.js');
  assert.match(api, /export const HINT_PRICE = 1000;/);
  assert.match(api, /out\.push\(\{ id: String\(h\.id \|\| 'h' \+ \(i \+ 1\)\), content, price: HINT_PRICE, order: i, image \}\);/);
  assert.ok(!api.includes('Math.max(0, Math.round(Number(h.price) || 0))'), 'stored per-problem price no longer controls sale price');
  assert.ok(api.includes('if (hint.price > 0 && !solved)') && api.includes('price: solved ? 0 : hint.price'), 'existing solved-free rule kept, unsolved charged fixed price');
  assert.ok(ui.includes("sec.style.display = '';") && ui.includes("class=\"hints-empty\"") && ui.includes('No hints for this problem yet.'), 'section visible even for empty hint lists');
  assert.ok(ui.includes("'Unlock · ' + fmt(h.price) + ' tokens'"), 'locked hint shows its token price');
  assert.ok(ui.includes('updateTopbarTokens(tok.daily, tok.global)'), 'balance refreshes after purchase');
  const imp = read('scripts/import-book1.mjs');
  assert.ok(imp.includes("price: 1000"), 'Book1 re-import keeps the new default hint price');
});