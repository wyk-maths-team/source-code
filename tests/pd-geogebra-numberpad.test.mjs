// Regression tests for the student math numberpad (always shown with Text input) + admin GeoGebra SVG upload flow.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('problem API does not judge numberpad need and never exposes answer fields', () => {
  const api = read('api/problem.js');
  assert.ok(!api.includes('needsMathKeypad'), 'server-side numberpad classifier must be gone');
  assert.ok(!api.includes('answer-input'), 'obsolete classifier import must be gone');
  assert.ok(!api.includes('numberpad'), 'page API must not carry a numberpad flag');
  assert.match(api, /const \{ ans, logic, exact, exactAns, _id, \.\.\.safeProblem \} = problem;/);
  assert.equal(fs.existsSync(path.join(ROOT, 'lib/answer-input.js')), false, 'classifier library should be deleted');
});

test('problem detail page always renders the keypad host and reads no numberpad flag', () => {
  const pd = read('assets/js/pd-script.js');
  assert.ok(pd.includes('<div class="wb-numberpad" id="wbNumberpad" role="group" aria-label="Math input keypad"></div>'), 'keypad host must not be hidden');
  assert.match(pd, /<div class="wb-answer-field" id="wbAnswerField">[\s\S]{0,300}<span class="wb-fake-caret" id="wbFakeCaret" aria-hidden="true" hidden><\/span>/);
  assert.ok(!pd.includes('numberpad:'), 'no numberpad field stored in cache / loaded from API');
  assert.ok(!pd.includes('syncNumberpadUi'), 'no conditional sync helper');
  assert.ok(!pd.includes('apiData.numberpad') && !pd.includes('problem.numberpad') && !pd.includes('cached.numberpad'));
  const html = read('problems/[id].html');
  assert.ok(html.includes('/assets/js/pd-numberpad.js'), 'pd-numberpad.js must be loaded on the problem page');
});

test('numberpad module inserts mathjs syntax with caret handling and keeps the input directly editable', () => {
  const np = read('assets/js/pd-numberpad.js');
  for (const key of ["insert: 'sqrt()', caretBack: 1", "insert: 'pi'", "insert: '*'", "insert: '/'", "action: 'backspace'", "action: 'clear'", "action: 'left'", "action: 'right'"]) {
    assert.ok(np.includes(key), 'missing keypad spec: ' + key);
  }
  assert.match(np, /input\.dispatchEvent\(new Event\('input', \{ bubbles: true \}\)\)/);
  assert.match(np, /const wasFocused = document\.activeElement === input;/);
  assert.match(np, /e\.target\.closest\('#wbNumberpad button'\)/);
  assert.ok(np.includes('The input stays freely editable'));
  assert.ok(!np.includes('disabled = true'));
  assert.match(np, /function updateFakeCaret\(\)/);
  assert.match(np, /function scheduleCaret\(\)/);
  assert.match(np, /function setupFakeCaret\(\)/);
  assert.match(np, /caret\.style\.left =/);
  assert.match(np, /caret\.style\.top =/);
  assert.match(np, /caret\.style\.height =/);
  assert.match(np, /input\.classList\.add\('wbn-fake-caret'\)/);
  assert.match(np, /document\.addEventListener\('selectionchange', scheduleCaret\)/);
  assert.match(np, /new MutationObserver\(scheduleCaret\)/);
  assert.match(np, /input\.scrollLeft = scroll/);
  assert.match(np, /try \{ input\.setSelectionRange\(p, p\); \} catch \(e\) \{\}\s*updateFakeCaret\(\);/);
  const css = read('assets/css/pd.css');
  assert.ok(!css.includes('.wb-numberpad[hidden]'));
  assert.match(css, /\.wbn-grid \{[\s\S]{0,200}repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.wbn-key \{ transition: none; \} \}/);
  assert.match(css, /\.wb-fake-caret \{[\s\S]{0,600}width: 2\.5px;[\s\S]{0,500}animation: wbFakeCaretBlink/);
  assert.match(css, /#answerInput\.wbn-fake-caret \{ caret-color: transparent; \}/);
  assert.match(css, /@keyframes wbFakeCaretBlink/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.wb-fake-caret \{ animation: none; opacity: 1; \}/);
  assert.match(css, /\.wb-fake-caret\[hidden\] \{ display: none; \}/);
  assert.match(css, /\.wb-caret-measure \{/);
  const extras = read('assets/js/pd-extras.js');
  assert.ok(extras.includes('pi|e|tau|phi'));
  assert.ok(extras.includes('sqrt|sin|cos|tan|log|ln|exp|pi|e|tau|phi|abs'));
  assert.ok(extras.includes('return false;'));
});

test('GeoGebra editor is lazy, mounted in the problem editor and wired to upload SVG and insert an img', () => {
  const js = read('assets/js/pages/admin-editproblem-geogebra.js');
  assert.match(js, /var DEPLOY_URL = 'https:\/\/www\.geogebra\.org\/apps\/deployggb\.js';/);
  assert.match(js, /state\.applet = new window\.GGBApplet\(params, true\);/);
  assert.match(js, /appName: 'classic'/);
  assert.match(js, /exportSVG/);
  assert.match(js, /state\.api\.exportSVG\(function \(svg\)/);
  assert.match(js, /'data:image\/svg\+xml;base64,' \+ btoa\(binary\)/);
  assert.match(js, /action=adminUploadImage', 'POST'/);
  assert.match(js, /image: dataUrl,\s*problemId: state\.problemId/);
  assert.match(js, /alt="GeoGebra diagram" loading="lazy"/);
  assert.match(js, /data-ggb-background=.*fill="#ffffff"/);
  assert.match(js, /text\.replace\(\/<script\[\\s\\S\]\*\?<\\\/script>\/gi, ''\)/);
  const html = read('admin/editproblem.html');
  const scriptIdx = html.indexOf('/assets/js/pages/admin-editproblem-geogebra.js');
  assert.ok(scriptIdx > 0 && scriptIdx < html.indexOf('/assets/js/pages/admin-editproblem.js'), 'GeoGebra module must load before the editor script');
  const editor = read('assets/js/pages/admin-editproblem.js');
  assert.match(editor, /window\.MojGeogebraEditor\.mount\(\{ problemId: problem\.id \|\| problemId, textarea \}\);/);
  const css = read('assets/css/editproblem.css');
  assert.match(css, /\.ggb-modal\[hidden\] \{ display: none; \}/);
  assert.match(css, /\.ggb-host \{/);
  assert.match(css, /z-index: 13000;/);
});

test('adminUploadImage accepts svg+xml data URLs with strict validation', () => {
  const api = read('api/problem.js');
  assert.match(api, /\(png\|jpe\?g\|gif\|webp\|svg\\\+xml\);base64,/);
  assert.match(api, /Invalid image data URL \(PNG, JPEG, GIF, WebP or SVG base64\)/);
});

test('GitHub upload helper stores SVG data URLs as .svg files with base64 content', async () => {
  const oldEnv = { token: process.env.GITHUB_IMAGES_TOKEN, owner: process.env.GITHUB_IMAGES_OWNER, repo: process.env.GITHUB_IMAGES_REPO, branch: process.env.GITHUB_IMAGES_BRANCH };
  const oldFetch = globalThis.fetch;
  const calls = [];
  process.env.GITHUB_IMAGES_TOKEN = 'unit-test-token';
  process.env.GITHUB_IMAGES_OWNER = 'wyk-test';
  process.env.GITHUB_IMAGES_REPO = 'resources';
  process.env.GITHUB_IMAGES_BRANCH = 'main';
  globalThis.fetch = async (url, opts) => {
    calls.push({ url: String(url), method: (opts && opts.method) || 'GET', body: opts && opts.body });
    if (!opts || !opts.method || opts.method === 'GET') return { ok: true, json: async () => ({ tree: [{ path: 'images/problems/GGUNIT-1.svg' }] }) };
    return { ok: true, json: async () => ({}) };
  };
  try {
    const { uploadNumberedImage } = await import('../lib/github-upload.js');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><circle cx="10" cy="5" r="4"/></svg>';
    const dataUrl = 'data:image/svg+xml;base64,' + Buffer.from(svg, 'utf8').toString('base64');
    const url = await uploadNumberedImage(dataUrl, { folder: 'images/problems', baseName: 'GGUNIT' });
    assert.equal(url, 'https://cdn.jsdelivr.net/gh/wyk-test/resources@main/images/problems/GGUNIT-2.svg');
    const put = calls.find((c) => c.method === 'PUT');
    assert.ok(put, 'should PUT the new file');
    assert.ok(put.url.endsWith('/contents/images/problems/GGUNIT-2.svg'));
    const body = JSON.parse(put.body);
    assert.equal(body.branch, 'main');
    assert.equal(Buffer.from(body.content, 'base64').toString('utf8'), svg);
    assert.equal(body.message, 'upload: images/problems/GGUNIT-2.svg');
  } finally {
    globalThis.fetch = oldFetch;
    for (const [k, env] of [['GITHUB_IMAGES_TOKEN', 'token'], ['GITHUB_IMAGES_OWNER', 'owner'], ['GITHUB_IMAGES_REPO', 'repo'], ['GITHUB_IMAGES_BRANCH', 'branch']]) {
      if (oldEnv[env] === undefined) delete process.env[k]; else process.env[k] = oldEnv[env];
    }
  }
});

test('GeoGebra toolbar exposes persisted grid, axes, snapping, undo/redo and reset controls', () => {
  const js = read('assets/js/pages/admin-editproblem-geogebra.js');
  const css = read('assets/css/editproblem.css');
  assert.match(js, /PREFS_KEY = 'moj_ggb_view_prefs_v1'/);
  for (const action of ['grid', 'axes', 'undo', 'redo', 'view']) {
    assert.match(js, new RegExp('data-ggb-action="' + action + '"'));
  }
  assert.match(js, /data-ggb-control="capture"/);
  assert.match(js, /api\.setGridVisible\(1, show\)/);
  assert.match(js, /api\.setAxesVisible\(1, show, show, false\)/);
  assert.match(js, /api\.setPointCapture\(1, n\)/);
  assert.match(js, /\[0, 1, 2, 3\]\.indexOf\(n\)/);
  assert.match(js, /api\.undo\(\)/);
  assert.match(js, /api\.redo\(\)/);
  assert.match(js, /api\.setCoordSystem\(-10, 10, -10, 10\)/);
  assert.match(js, /localStorage\.setItem\(PREFS_KEY/);
  assert.match(js, /aria-pressed/);
  assert.match(css, /\.ggb-toolbar \{/);
  assert.match(css, /\.ggb-tool\[aria-pressed="true"\] \{/);
  assert.match(css, /\.ggb-snap-control select \{/);
  assert.match(css, /flex-wrap: nowrap; overflow-x: auto/);
});
