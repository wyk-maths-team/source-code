// Regression guards for problem-detail loading stability + local-token-first access UI.
// (Browser-measured CLS / interaction evidence lives in work/pd_perf/*, outside the repo.)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const html = read('problems/[id].html');
const pd = read('assets/js/pd-script.js');
const extras = read('assets/js/pd-extras.js');
const solution = read('assets/js/pd-solution.js');
const tutor = read('assets/js/tutor.js');
const tutorCss = read('assets/css/tutor.css');
const pdCss = read('assets/css/pd.css');
const scratch = read('assets/js/pd-scratchpad.js');
const validate = read('assets/js/pd-validate.js');

test('problem page no longer loads tutor/mathjs/html2canvas/xpdf in the parse-critical path', () => {
  assert.doesNotMatch(html, /<link[^>]+tutor\.css/);
  assert.doesNotMatch(html, /<script[^>]+tutor\.js/);
  assert.doesNotMatch(html, /mathjs\/11\.8\.0\/math\.min\.js/);
  assert.doesNotMatch(html, /html2canvas\/1\.4\.1\/html2canvas\.min\.js/);
  assert.doesNotMatch(html, /xpdf-viewer/);
  // validate CSS must be in <head> so the admin-only Validate bar is styled on first paint (no late 20px growth).
  const head = html.slice(0, html.indexOf('</head>'));
  assert.match(head, /pd-validate\.css/);
});

test('admin controls and solution tab are rendered from local token / cached state on first paint', () => {
  assert.match(pd, /function getAuthRole\(\)/);
  assert.match(pd, /const isAdminNow = isAdminRole\(\);/);
  assert.match(pd, /const canSeeSolutions = state === 'passed' \|\| isAdminNow;/);
  assert.match(pd, /const editHtml = isAdminNow/);
  assert.match(pd, /const validateHtml = isAdminNow/);
  assert.match(pd, /id="detailEditBtn">\$\{editHtml\}<\/span>/);
  assert.match(pd, /\$\{validateHtml\}/);
  assert.match(pd, /id="pdValidateBtn"/);
  assert.match(pd, /id="pdvOut" hidden/);
  // Cached-state branch passes cachedState into buildPageHTML.
  assert.match(pd, /state: cachedState,/);
});

test('syncAccessUi removes validate/edit/solution/discussion when token or server state does not allow them', () => {
  assert.match(pd, /function syncAccessUi\(\) \{/);
  assert.match(pd, /if \(!admin\) \{[\s\S]{0,160}querySelectorAll\('\.pdv-bar, #pdValidateBtn'\)\.forEach\(\(el\) => el\.remove\(\)\)/);
  assert.match(pd, /if \(!admin\) editHolder\.innerHTML = '';/);
  assert.match(pd, /const allowSolution = admin \|\| S\.userStates\[problemId\] === 'passed';/);
  assert.match(pd, /else if \(!allowSolution && tab\) \{/);
  assert.match(pd, /if \(wb && typeof wb\.setMode === 'function' && \(wasActive \|\| wb\.mode === 'solution'\)\)/);
  assert.match(pd, /if \(!allowSolution\) \{[\s\S]{0,160}discussionToggleArea/);
  // Reconciliation runs after page API data and once more after extras init.
  assert.match(pd, /setCachedState\(problemId, pageData\.state \|\| 'not_started'\);[\s\S]{0,4000}try \{ syncAccessUi\(\); \} catch \(e\) \{\}/);
  assert.match(pd, /if \(window\.PD\.extras\) \{[\s\S]{0,220}try \{ await window\.PD\.extras\.init\(\); \}[\s\S]{0,260}try \{ syncAccessUi\(\); \} catch \(e\) \{\}/);
  // Submissions that change the state also reconcile.
  assert.match(pd, /function setProblemState\(pid, state\) \{[\s\S]{0,360}syncAccessUi\(\)/);
});

test('pd-validate only wires the pre-rendered admin button (no blind 1200ms insertion)', () => {
  assert.doesNotMatch(validate, /setTimeout\(mount, 1200\)/);
  assert.match(validate, /function isAdminToken\(\)/);
  // HttpOnly Cookie 会话：角色来自非敏感资料缓存 / 服务端回填，不再本地解 JWT。
  assert.match(validate, /return !!u && \(u\.role === 'admin' \|\| u\.role === 'root'\);/);
  assert.match(validate, /document\.getElementById\('pdValidateBtn'\)/);
  assert.match(validate, /document\.getElementById\('pdvOut'\)/);
  assert.match(validate, /addEventListener\('pd:page-rendered', wire\)/);
  assert.match(validate, /fetch\('\/api\/validate'/);
});

test('statement is revealed only after KaTeX, images and fonts settle; hints/discussion wait for it', () => {
  assert.match(pd, /stmt\.classList\.add\('pd-statement-pending'\)/);
  assert.match(pd, /await Promise\.all\(\[\s*gateWait,\s*waitForImages\(stmt, 5000\),\s*waitForDocumentFonts\(7000\),\s*\]\)/);
  assert.match(pd, /function waitForDocumentFonts\(maxMs = 7000\)/);
  assert.match(pd, /whenStatementReady: \(\) => _statementReady/);
  assert.match(pd, /notifyHintsSettled/);
  assert.match(pdCss, /\.statement-content\.pd-statement-pending > \* \{ visibility: hidden; \}/);
  assert.match(pdCss, /prefers-reduced-motion: reduce/);
  assert.match(solution, /async function loadHints\(\) \{[\s\S]{0,1300}window\.PD\.whenStatementReady/);
  assert.match(solution, /finally \{\s*settled\(\);?\s*\}/);
  assert.match(solution, /addEventListener\('pd:page-rendered'/);
  assert.match(extras, /PD\.whenStatementReady/);
  assert.match(extras, /PD\.whenHintsSettled/);
  assert.match(pd, /function buildSkeletonHTML\(\)/);
  assert.match(pdCss, /\.pd-skeleton \{/);
});

test('late-insert CLS sources (Prev/Next, Scratchpad, edit) no longer move already-rendered buttons', () => {
  assert.match(pdCss, /#navButtons \{ min-width: 131px; \}/);
  assert.match(pd, /id="scratchpadBtn"/);
  assert.match(pd, /id="submissionsBtn"/);
  assert.match(scratch, /const existing = document\.getElementById\('scratchpadBtn'\);/);
  assert.match(scratch, /existing\.dataset\.spBound !== '1'[\s\S]{0,160}addEventListener\('click', open\)/);
  assert.match(scratch, /function open\(\) \{\s*ensureCss\(\);/);
  assert.doesNotMatch(extras, /if \(isAdmin\) \{ const el = document\.getElementById\('detailEditBtn'\)/);
  // Tab clicks are delegated so a Solution tab added/removed by reconciliation still works.
  assert.match(extras, /const tabList = document\.querySelector\('\.wb-tabs'\);/);
  assert.match(extras, /tabList\.addEventListener\('click'/);
});

test('tutor is lazy: static launcher only, assets and info/history requests happen after click', () => {
  assert.match(pd, /id="mojTutorFab"/);
  assert.match(pd, /e\.target\.closest\('#mojTutorFab'\)/);
  assert.match(pd, /loadCssOnce\('\/assets\/css\/tutor\.css' \+ assetV\(\)\)/);
  assert.match(pd, /loadScript\('\/assets\/js\/tutor\.js' \+ assetV\(\)\)/);
  assert.match(pd, /class="moj-tutor-fab" id="mojTutorFab"/);
  assert.match(pdCss, /\.moj-tutor-fab \{/);
  assert.match(tutor, /var fab = document\.getElementById\('mojTutorFab'\);/);
  assert.match(tutor, /if \(window\.__mojTutorAutoOpen\) \{\s*window\.__mojTutorAutoOpen = false;\s*fab\.click\(\);/);
  assert.match(tutor, /window\.__mojTutorUnavailable/);
  // html2canvas is now requested only when statement-as-image is enabled.
  assert.match(pd, /loadScript\('https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/html2canvas\/1\.4\.1\/html2canvas\.min\.js'\)/);
});

test('tutor thinking dots breathe smoothly and the typing node turns into the reply bubble in place', () => {
  assert.match(tutorCss, /\.moj-tutor-typing span \{[\s\S]{0,400}animation: mojTutorThink 1\.4s infinite ease-in-out;/);
  assert.match(tutorCss, /@keyframes mojTutorThink \{[\s\S]{0,200}transform: scale\(\.86\);[\s\S]{0,120}transform: scale\(1\);/);
  assert.doesNotMatch(tutorCss, /mojTutorBlink/);
  assert.doesNotMatch(tutorCss, /translateY\(-2px\)/);
  assert.match(tutorCss, /min-height: calc\(18px \+ 2px \+ 1\.55em\)/);
  assert.match(tutor, /streamNode = typing;\s*streamNode\._isTyping = true;/);
  assert.match(tutor, /if \(streamNode\._isTyping\) \{\s*streamNode\.className = 'moj-tutor-msg tutor';/);
  assert.match(tutor, /if \(typing !== streamNode && typing\.parentNode\) typing\.remove\(\);/);
});
