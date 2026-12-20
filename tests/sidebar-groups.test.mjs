// Sidebar group/independent-collapse regression guards for the merged study + submissions + help navigation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const sidebar = read('assets/js/sidebar.js');
const app = read('assets/js/app.js');
const css = read('assets/css/styles.css');

test('sidebar final top-level order: Problems, Submissions, Leaderboard, Game Map, Study Materials, Contests, Settings, Messages, Tokens, Help', () => {
  const html = sidebar.slice(sidebar.indexOf('const sidebarHTML ='), sidebar.indexOf('sidebar.innerHTML = sidebarHTML;'));
  const markers = ['> Problems<', "renderSidebarGroup('submissions')", '> Leaderboard<', '> Game Map<', "renderSidebarGroup('study')", '> Contests<', '> Settings<', '> Messages<', '> Tokens<', "renderSidebarGroup('help')"];
  let last = -1;
  for (const marker of markers) {
    const at = html.indexOf(marker);
    assert.ok(at > last, 'expected in order: ' + marker);
    last = at;
  }
  for (const legacy of ['Your Submissions</a>', 'School Submissions</a>', 'All Submissions</a>', 'fx-course', 'renderExtraNav']) {
    assert.ok(!html.includes(legacy), 'legacy top-level entry should be gone: ' + legacy);
  }
});

test('three groups contain exactly the requested cards and hrefs', () => {
  assert.match(sidebar, /label: 'Submissions',[\s\S]{0,700}label: 'Your Submissions'[\s\S]{0,300}label: 'School Submissions'[\s\S]{0,300}label: 'All Submissions'/);
  assert.match(sidebar, /label: 'Study Materials',[\s\S]{0,800}extraNavItem\('genpapers'\)[\s\S]{0,250}label: 'Course'[\s\S]{0,250}label: 'Homework'[\s\S]{0,250}label: 'Resources'[\s\S]{0,250}label: 'My Skills'/);
  assert.match(sidebar, /label: 'Help',[\s\S]{0,600}label: 'Credits'[\s\S]{0,250}label: 'Guides'[\s\S]{0,250}extraNavItem\('reports'\)/);
  assert.match(sidebar, /href: '\/genpapers', page: 'genpapers'/);
  assert.match(sidebar, /href: '\/feedback', page: 'reports'/);
  assert.match(sidebar, /href: '\/credits', page: 'credits'/);
  assert.match(sidebar, /href: '\/guide', page: 'guide'/);
});

test('groups toggle independently: multiple can stay open, closing one leaves siblings open', () => {
  assert.match(sidebar, /class="sidebar-link sidebar-group-toggle" data-group-toggle="' \+ key \+ '" aria-expanded="false"/);
  assert.match(sidebar, /class="sidebar-group-panel" id="' \+ panelId \+ '" inert aria-hidden="true"/);
  assert.match(sidebar, /class="sidebar-group-panel-inner"/);
  assert.match(sidebar, /function setGroupOpen\(group, open\) \{[\s\S]{0,900}group\.classList\.toggle\('open', next\);[\s\S]{0,260}panel\.removeAttribute\('inert'\)[\s\S]{0,260}panel\.setAttribute\('inert', ''\)/);
  assert.match(sidebar, /function toggleGroup\(group\) \{\s*setGroupOpen\(group, !group\.classList\.contains\('open'\)\);\s*\}/);
  // No accordion-style sibling closing.
  assert.ok(!sidebar.includes('setGroupOpen(g, false)'));
  assert.ok(!sidebar.includes('panel.hidden = !open'));
  assert.match(sidebar, /activeToggle\.classList\.add\('has-active-child'\)/);
  assert.match(sidebar, /const links = sidebar\.querySelectorAll\('a\.sidebar-link'\);/);
  assert.match(app, /document\.querySelectorAll\('a\.sidebar-link'\)/);
});

test('opening uses a smooth grid-row + opacity + card slide animation, with reduced-motion fallback', () => {
  assert.match(css, /\.sidebar-group-panel \{[\s\S]{0,420}display: grid;[\s\S]{0,160}grid-template-rows: 0fr;[\s\S]{0,260}transition: grid-template-rows \.28s cubic-bezier\(\.22, \.8, \.3, 1\), opacity \.2s ease, visibility 0s linear \.28s;/);
  assert.match(css, /\.sidebar-group\.open > \.sidebar-group-panel \{[\s\S]{0,200}grid-template-rows: 1fr;[\s\S]{0,260}visibility: visible;/);
  assert.match(css, /\.sidebar-group-panel-inner \{ min-height: 0; overflow: hidden; \}/);
  assert.match(css, /\.sidebar-cards \{[\s\S]{0,280}transform: translateY\(-4px\);[\s\S]{0,160}transition: transform \.28s cubic-bezier\(\.22, \.8, \.3, 1\);/);
  assert.match(css, /\.sidebar-group\.open \.sidebar-cards \{ transform: translateY\(0\); \}/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*\.sidebar-group-chevron,\s*\.sidebar-group-panel,\s*\.sidebar-cards \{ transition: none; \}\s*\}/);
  assert.match(css, /\.sidebar-group-toggle\[aria-expanded="true"\] \.sidebar-group-chevron \{ transform: rotate\(180deg\)/);
  assert.match(css, /\.sidebar-group-panel \.sidebar-card\.sidebar-link \{/);
});

test('course attention effect is fully removed', () => {
  for (const gone of ['fx-course', 'courseSheen', 'courseIconBob', '--color-course-sheen', '--color-course-icon', '--color-course-glint', '--color-course-text']) {
    assert.ok(!css.includes(gone), 'styles.css should not contain ' + gone);
    assert.ok(!sidebar.includes(gone), 'sidebar.js should not contain ' + gone);
  }
});
