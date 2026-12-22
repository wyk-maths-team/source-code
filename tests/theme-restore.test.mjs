// Regression coverage: dark themes (Dark + Sci-Fi) must survive the authenticated settings restore
// without briefly dropping to light, and the theme switch must flip the whole page in one frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(p, 'utf8');

test('auth.js restoreSettings keeps both dark and scifi themes instead of stripping scifi', () => {
  const src = read('assets/js/auth.js');
  const start = src.indexOf('function restoreSettings()');
  const end = src.indexOf('window.isLoggedIn = isLoggedIn', start);
  assert.ok(start >= 0 && end > start, 'restoreSettings block exists');
  const block = src.slice(start, end);
  assert.ok(block.includes("if (savedTheme === 'dark' || savedTheme === 'scifi') {"), 'scifi is in the allowed dark theme set');
  assert.ok(block.includes("document.documentElement.setAttribute('data-theme', savedTheme);"), 'restores the saved theme value, not a hard-coded dark');
  assert.ok(!block.includes("if (savedTheme === 'dark') {"), 'old dark-only branch is gone');
  // app.js (the later restore pass) must agree with this whitelist.
  const app = read('assets/js/app.js');
  assert.ok(app.includes("if (savedTheme === 'dark' || savedTheme === 'scifi') {"), 'app.js uses the same whitelist');
});

test('theme switching is atomic: no body-only background/color fade over instantly-switched surfaces', () => {
  const css = read('assets/css/styles.css');
  assert.ok(!/body\s*\{[^}]*transition:\s*background\s+\.2s\s+ease\s*,\s*color\s+\.2s\s+ease/.test(css), 'body no longer lags behind the semantic tokens during a theme flip');
  assert.match(css, /html\s*\{\s*background:\s*var\(--content-bg\);\s*\}/, 'html paints the theme page background');
  for (const theme of ['dark', 'scifi']) {
    assert.ok(css.includes(':root[data-theme="' + theme + '"] {'), theme + ' token block exists');
  }
});

test('shipped performance bundle is rebuilt from the fixed auth source', () => {
  const loader = read('assets/js/bundle-loader.js');
  const m = /var BUNDLE_BODY = '([^']+)'/.exec(loader);
  assert.ok(m, 'loader names the body bundle');
  const file = 'assets/js/' + m[1];
  assert.ok(fs.existsSync(file), 'body bundle referenced by loader exists: ' + file);
  const bundle = fs.readFileSync(file, 'utf8');
  assert.ok(bundle.includes("if (savedTheme === 'dark' || savedTheme === 'scifi') {"), 'bundle contains the fixed restore branch');
  assert.ok(!bundle.includes("if (savedTheme === 'dark') {\n    document.documentElement.setAttribute('data-theme', 'dark');"), 'bundle no longer contains the dark-only restore branch');
});