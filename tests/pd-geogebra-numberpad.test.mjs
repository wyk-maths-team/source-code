// Regression tests for the student math numberpad + admin GeoGebra SVG upload flow.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isPlainNumericAnswer, needsMathKeypad } from '../lib/answer-input.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('numberpad classifier: integers and plain decimals need no pad; symbolic exact answers do', () => {
  for (const v of ['5', '-12', '0', '0.5', '-2.50', '.5', '1.', '3.14e-2']) {
    assert.equal(isPlainNumericAnswer(v), true, 'expected plain numeric: ' + v);
    assert.equal(needsMathKeypad({ exact: v }), false, 'no keypad for ' + v);
  }
  for (const v of ['1/128', '24*sqrt(3)', '(sqrt(5)-1)/2', 'pi/4', '2^3', 'sqrt(2)']) {
    assert.equal(needsMathKeypad({ exact: v }), true, 'keypad expected for ' + v);
  }
  assert.equal(needsMathKeypad({ exact: '', ans: '5' }), false);
  assert.equal(needsMathKeypad({ exact: '', ans: '3.464102' }), false);
  assert.equal(needsMathKeypad({ exact: '', ans: 'sqrt(2)' }), true);
  assert.equal(needsMathKeypad({}), false);
  assert.equal(needsMathKeypad({ exactAns: '1/128' }), true);
  assert.equal(needsMathKeypad({ exactAns: '0.125' }), false);
  assert.equal(isPlainNumericAnswer(5), true);
  assert.equal(isPlainNumericAnswer(0.5), true);
});

test('problem page API derives numberpad server-side and does not expose ans / exact / logic', () => {
  const api = read('api/problem.js');
  assert.match(api, /import \{ needsMathKeypad \} from '\.\.\/lib\/answer-input\.js';/);
  assert.match(api, /const numberpad = needsMathKeypad\(problem\);/);
  assert.match(api, /const \{ ans, logic, exact, exactAns, _id, \.\.\.safeProblem \} = problem;/);
  assert.match(api, /favorited,\s*numberpad\s*\}\);/);
});

test('problem detail page renders the keypad host, caches the flag and synchronises it after the API', () => {
  const pd = read('assets/js/pd-script.js');
  assert.match(pd, /id="wbNumberpad" role="group" aria-label="Math input keypad" hidden/);
  assert.match(pd, /numberpad: problem\.numberpad === true,/);
  assert.match(pd, /numberpad: apiData\.numberpad === true,/);
  assert.match(pd, /numberpad: cached\.numberpad === true,/);
  assert.match(pd, /function syncNumberpadUi\(\) \{[\s\S]{0,220}pad\.hidden = !\(S\.problem && S\.problem\.numberpad === true\);/);
  assert.match(pd, /const problem = pageData\.problem;\s*problem\.numberpad = pageData\.numberpad === true;/);
  assert.match(pd, /const pageData = await loadPageData\(\);/);
  const html = read('problems/[id].html');
  assert.ok(html.includes('/assets/js/pd-numberpad.js'), 'pd-numberpad.js must be loaded on the problem page');
});

test('numberpad module inserts mathjs syntax with caret handling and real input events', () => {
  const np = read('assets/js/pd-numberpad.js');
  for (const key of ["insert: 'sqrt()', caretBack: 1", "insert: 'pi'", "insert: '*'", "insert: '/'", "action: 'backspace'", "action: 'clear'", "action: 'left'", "action: 'right'"]) {
    assert.ok(np.includes(key), 'missing keypad spec: ' + key);
  }
  assert.match(np, /input\.dispatchEvent\(new Event\('input', \{ bubbles: true \}\)\)/);
  assert.match(np, /const wasFocused = document\.activeElement === input;/);
  assert.match(np, /e\.target\.closest\('#wbNumberpad button'\)/);
  const css = read('assets/css/pd.css');
  assert.match(css, /\.wb-numberpad\[hidden\] \{ display: none; \}/);
  assert.match(css, /\.wbn-grid \{[\s\S]{0,200}repeat\(5, minmax\(0, 1fr\)\)/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{ \.wbn-key \{ transition: none; \} \}/);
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
