// tests/ranklist-layout.test.mjs
// 浏览器回归：真实 ranklist 页面 + 本地 mock API + Playwright WebKit/Chromium。
// 不连接生产数据库、不需要真实账号；覆盖无手势冷启动、iPad/iPhone 横竖屏、目录后台重校验。
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { webkit, chromium, devices } from 'playwright';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROBE = 'layout_test_user';
const ROWS = 176;
const SCHOOL = { id: 'wyk', name: 'Wah Yan College, Kowloon', nameZh: '九龍華仁書院', logo: '' };
const SCHOOL_ALT = { id: 'other', name: 'Another Very Long Partner School Name For Layout', nameZh: '另一間學校', logo: '' };
const serverState = { directoryCalls: 0, directoryCompleted: 0, leaderboardStarts: [], delayDirectoryMs: 0 };

function makeDirectory(revision = 'rev-layout-1', displayPrefix = 'Display') {
  const users = Array.from({ length: ROWS }, (_, i) => ({
    username: i === 0 ? 'chris' : 'WYK24' + String(i).padStart(3, '0'),
    displayName: i === 0 ? 'Chris' : `${displayPrefix} Student ${i} With A Long Name`,
    realName: 'Test ' + i, schoolId: (i > 0 && i % 3 === 0) ? SCHOOL_ALT.id : SCHOOL.id,
  }));
  return { success: true, revision, users, schools: [SCHOOL, SCHOOL_ALT] };
}
function makeLeaderboard() {
  return { success: true, leaderboard: Array.from({ length: ROWS }, (_, i) => ({
    username: i === 0 ? 'chris' : 'WYK24' + String(i).padStart(3, '0'),
    rank: i + 1, solves: Math.max(1, 900 - i * 4), rating: 3200 - i * 6,
    tokens: (ROWS - i) * 1_234_567, tierColor: '#337ab7', tierGlow: 'rgba(51,122,183,.3)', online: i % 5 === 0,
  })) };
}
async function startMockServer() {
  const app = express(); app.use(express.json());
  app.use('/api', async (req, res) => {
    const sp = req.query; const action = sp.action;
    if (req.path === '/users' && action === 'directory') {
      serverState.directoryCalls++;
      if (serverState.delayDirectoryMs) await new Promise(r => setTimeout(r, serverState.delayDirectoryMs));
      serverState.directoryCompleted++;
      return res.json(makeDirectory(sp.rev || 'rev-layout-1'));
    }
    if (req.path === '/users' && action === 'leaderboard') {
      serverState.leaderboardStarts.push(Date.now()); return res.json(makeLeaderboard());
    }
    if (req.path === '/problem') return res.json({ success: true, version: 1, problems: [], allTags: [] });
    if (req.path === '/pk') return res.json({ success: true, rooms: [] });
    if (req.path === '/pk-bet') return res.json({ success: true, rooms: [] });
    if (req.path === '/heartbeat') return res.json({ success: true });
    if (req.path === '/token') return res.json({ success: true, daily: 5000, global: 5000, tokens: { daily: 5000, global: 5000 } });
    if (req.path === '/users' && action === 'pfp') return res.json({ success: true, users: {}, images: {} });
    return res.json({ success: true });
  });
  app.use(express.static(ROOT, { extensions: ['html'] }));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  return { server, base: 'http://127.0.0.1:' + server.address().port };
}
function fakeAuthToken() {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return enc({ alg: 'none', typ: 'JWT' }) + '.' + enc({ username: PROBE, role: 'student', exp: Math.floor(Date.now() / 1000) + 3600 }) + '.sig';
}
async function openBoard(browser, contextOptions, base, init = {}) {
  const ctx = await browser.newContext(contextOptions);
  await ctx.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  const page = await ctx.newPage(); const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  await page.addInitScript(({ token, cacheKey, cached }) => {
    localStorage.setItem('auth_token', token);
    if (cacheKey && cached) localStorage.setItem(cacheKey, JSON.stringify(cached));
  }, { token: fakeAuthToken(), ...init });
  await page.goto(base + '/ranklist.html', { waitUntil: 'domcontentloaded', timeout: 30000 });
  return { ctx, page, pageErrors };
}
const waitForBoard = (page, rows = ROWS) => page.waitForFunction((n) => {
  const b = document.querySelector('#refreshBtn'); return document.querySelectorAll('#leaderboardBody .user-link').length === n && b && !b.classList.contains('spinning');
}, rows, { timeout: 20000 });
const layout = (page) => page.evaluate(() => {
  const q = s => document.querySelector(s), qa = s => [...document.querySelectorAll(s)];
  const wrap = q('.leaderboard-container .table-responsive'); const wr = wrap.getBoundingClientRect(); const table = q('.leaderboard-container .submissions-table');
  const rows = qa('#leaderboardBody tr'); const first = rows[0]; const cells = first ? [...first.children].map(td => { const r = td.getBoundingClientRect(); const c = getComputedStyle(td); return { x: r.x, right: r.right, width: r.width, text: td.innerText.replace(/\s+/g, ' ').trim(), visible: c.display === 'table-cell' && c.visibility === 'visible' && c.opacity === '1' }; }) : [];
  const squeezedBadges = qa('#leaderboardBody .user-rating').filter(e => e.getBoundingClientRect().width + 0.5 < e.scrollWidth).length;
  const overflowCells = []; for (const tr of rows) for (const td of tr.children) { if (getComputedStyle(td).overflow === 'hidden') continue; if (td.scrollWidth > td.clientWidth + 1) overflowCells.push(td.innerText.trim().slice(0, 30)); }
  const lastPills = qa('#leaderboardBody .rank-pill'); const lastPill = lastPills[lastPills.length - 1];
  return { vw: innerWidth, docOverflow: document.documentElement.scrollWidth - innerWidth, wrapCW: wrap.clientWidth, wrapSW: wrap.scrollWidth, tableLayout: getComputedStyle(table).tableLayout, rows: rows.length, userLinks: qa('#leaderboardBody .user-link').length, schoolLinks: qa('#leaderboardBody .lb-school-link').length, dashes: qa('#leaderboardBody .lb-school-none').length, ranks: lastPills.length, ratings: qa('#leaderboardBody .user-rating').length, lastRank: lastPill && lastPill.textContent.trim(), squeezedBadges, overflowCells: overflowCells.slice(0, 5), allInWrap: cells.every(c => c.visible && c.right <= wr.right + 1), firstCells: cells.map(c => ({ text: c.text, width: Math.round(c.width) })), schoolText: first ? first.children[2]?.innerText.trim() : '' };
});

test('排行榜 WebKit/Chromium 多设备无手势加载：全列可见、无内部横向溢出、目录变更后自动刷新', async () => {
  if (process.env.PLAYWRIGHT_SKIP_BROWSER_TESTS === '1') return;
  const { server, base } = await startMockServer(); let wk, cr;
  try {
    wk = await webkit.launch(); cr = await chromium.launch();
    const profiles = [
      ['iPad (gen 11) landscape', devices['iPad (gen 11) landscape'], wk],
      ['iPad (gen 7) landscape', devices['iPad (gen 7) landscape'], wk],
      ['iPad Pro 11', devices['iPad Pro 11'], wk],
      ['iPhone 14', devices['iPhone 14'], wk],
      ['Desktop Chromium', { viewport: { width: 1280, height: 900 } }, cr],
    ];
    for (const [name, options, browser] of profiles) {
      serverState.delayDirectoryMs = 0;
      const { ctx, page, pageErrors } = await openBoard(browser, options, base);
      try {
        await waitForBoard(page); await page.waitForTimeout(250);
        const m = await layout(page);
        assert.deepEqual(pageErrors, [], name + ' page errors');
        assert.equal(m.rows, ROWS, name + ' rows'); assert.equal(m.userLinks, ROWS, name + ' user links');
        assert.equal(m.schoolLinks, ROWS, name + ' school links'); assert.equal(m.dashes, 0, name + ' schools hydrated');
        assert.equal(m.ranks, ROWS, name + ' ranks'); assert.equal(m.ratings, ROWS, name + ' ratings'); assert.equal(m.lastRank, String(ROWS), name + ' last rank');
        assert.equal(m.tableLayout, 'fixed', name + ' table layout'); assert.equal(m.wrapSW, m.wrapCW, name + ' internal horizontal scroll');
        assert.ok(m.docOverflow <= 0, name + ' page overflow ' + m.docOverflow); if (name !== 'Desktop Chromium') assert.ok(m.wrapCW <= 730, name + ' should exercise narrow board: ' + m.wrapCW);
        assert.equal(m.allInWrap, true, name + ' all columns inside wrapper: ' + JSON.stringify(m.firstCells));
        assert.equal(m.squeezedBadges, 0, name + ' squeezed badges'); assert.equal(m.overflowCells.length, 0, name + ' overflowing cells: ' + m.overflowCells.join(','));
      } finally { await ctx.close(); }
    }

    // 目录接口很慢时，排名/分数已经先渲染；目录返回后只补全学校，不需要手势或重新加载。
    serverState.delayDirectoryMs = 2500; serverState.directoryCompleted = 0;
    const slow = await openBoard(wk, devices['iPad Pro 11'], base);
    try {
      await waitForBoard(slow.page);
      const early = await layout(slow.page);
      assert.deepEqual(slow.pageErrors, []); assert.equal(early.rows, ROWS); assert.equal(early.ranks, ROWS);
      assert.equal(early.schoolLinks, 0, 'directory still pending -> school fallback first'); assert.equal(early.dashes, ROWS);
      assert.equal(serverState.directoryCompleted, 0, 'leaderboard must not wait for slow directory');
      await slow.page.waitForFunction((n) => document.querySelectorAll('#leaderboardBody .lb-school-link').length === n, ROWS, { timeout: 15000 });
      const complete = await layout(slow.page); assert.equal(complete.dashes, 0); assert.equal(complete.schoolLinks, ROWS); assert.equal(complete.wrapSW, complete.wrapCW);
    } finally { await slow.ctx.close(); serverState.delayDirectoryMs = 0; }

    // 已有当天缓存：首屏立即使用缓存，后台 revalidate 发现新 revision 后无需手势自动更新学校名。
    const hkDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const cacheKey = 'userDirectoryCache_v1:' + hkDate;
    const cached = { version: 1, date: hkDate, savedAt: Date.now(), revision: 'rev-layout-0',
      users: Array.from({ length: ROWS }, (_, i) => [i === 0 ? 'chris' : 'WYK24' + String(i).padStart(3, '0'), i === 0 ? 'Chris Old' : `Old Student ${i}`, '', (i > 0 && i % 3 === 0) ? SCHOOL_ALT.id : SCHOOL.id]),
      schools: [[SCHOOL.id, 'Old Cached School Name', '', ''], [SCHOOL_ALT.id, SCHOOL_ALT.name, '', '']] };
    serverState.directoryCalls = 0;
    const stale = await openBoard(wk, devices['iPad Pro 11'], base, { cacheKey, cached });
    try {
      await waitForBoard(stale.page);
      await stale.page.waitForFunction((expected) => document.querySelector('#leaderboardBody .lb-school-link')?.innerText.includes(expected), 'Wah Yan College', { timeout: 10000 });
      const m = await layout(stale.page);
      assert.deepEqual(stale.pageErrors, []); assert.equal(m.wrapSW, m.wrapCW); assert.equal(m.schoolLinks, ROWS); assert.equal(m.dashes, 0);
      assert.ok(m.schoolText.includes(SCHOOL.name), 'revalidated revision should replace cached school name: ' + m.schoolText);
      assert.ok(serverState.directoryCalls >= 1, 'revalidation should hit directory API');
      const raw = await stale.page.evaluate((k) => JSON.parse(localStorage.getItem(k)), cacheKey);
      assert.equal(raw.revision, 'rev-layout-1'); assert.equal(raw.schools[0][1], SCHOOL.name);
    } finally { await stale.ctx.close(); }
  } finally {
    if (wk) await wk.close().catch(() => {}); if (cr) await cr.close().catch(() => {}); server.close();
  }
});
