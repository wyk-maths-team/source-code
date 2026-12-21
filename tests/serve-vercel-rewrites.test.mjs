// tools/serve.mjs page rewrites must be generated from vercel.json (same order, clean URLs, dynamic params, 404 preserved).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function titleOf(file) {
  const html = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

test('serve.mjs generates page rewrites from vercel.json and serves clean URLs + dynamic params', { timeout: 45000 }, async () => {
  // Independent expectation from the manifest: HTML destinations only, no API, no global catch-all.
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
  const expected = new Set();
  for (const rule of manifest.rewrites || []) {
    if (!rule || typeof rule.source !== 'string' || typeof rule.destination !== 'string') continue;
    let dest = rule.destination.trim();
    if (!dest.startsWith('/')) dest = '/' + dest;
    const cleanDest = dest.split(/[?#]/)[0];
    if (!/\.html?$/i.test(cleanDest)) continue;
    if (cleanDest === '/api' || cleanDest.startsWith('/api/')) continue;
    if (rule.source === '/(.*)' || rule.source === '/:path*') continue;
    expected.add(rule.source + ' ' + cleanDest);
  }
  assert.ok(expected.size >= 100, 'vercel.json should expose the full page rewrite set, got ' + expected.size);

  const port = await freePort();
  const child = spawn(process.execPath, ['tools/serve.mjs', String(port)], {
    cwd: ROOT,
    env: { ...process.env, SERVE_NO_RELOAD: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  let stdout = '', stderr = '';
  child.stdout.on('data', (d) => { stdout += String(d); });
  child.stderr.on('data', (d) => { stderr += String(d); });
  const base = 'http://127.0.0.1:' + port;

  try {
    let up = false;
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw new Error('serve.mjs exited early: ' + child.exitCode + ' ' + stderr.slice(0, 500));
      try { const r = await fetch(base + '/index.html'); if (r.ok) { up = true; break; } } catch (e) {}
      await sleep(100);
    }
    assert.equal(up, true, 'serve.mjs did not start: ' + stderr.slice(0, 500));
    for (let i = 0; i < 30 && !stdout.includes('page rewrites:'); i++) await sleep(50);
    assert.match(stdout, new RegExp('page rewrites: ' + expected.size + ' generated from vercel\\.json'));

    const get = async (route) => {
      const res = await fetch(base + route, { redirect: 'manual' });
      return { status: res.status, type: res.headers.get('content-type') || '', text: await res.text() };
    };

    // Routes spanning dynamic params, literal clean URLs, destination without leading slash, and the old hardcoded list.
    const cases = [
      ['/tokens', 'token-hub.html'],
      ['/tokens/', 'token-hub.html'],
      ['/course/ALG-Y9', 'course.html'],
      ['/course/ALG-Y9/lesson-1', 'course.html'],
      ['/course/papers/ALG-Y9/2025', 'course.html'],
      ['/admin/problems/HA0012', 'admin/editproblem.html'],
      ['/admin/users/alice', 'admin/edituser.html'],
      ['/admin/course/42', 'admin/editcourse.html'],
      ['/admin/paper/ALG-Y9/2025', 'admin/editpaper.html'],
      ['/admin/paper/ALG-Y9/2025/questions', 'admin/paperquestions.html'],
      ['/admin/pkproblems/P1', 'admin/editpkproblem.html'],
      ['/contest/2025', 'contest/[id].html'],
      ['/contest/2025/results', 'contestresults.html'],
      ['/submissions/user/alice', 'submissions.html'],
      ['/submissions/school/42', 'submissions.html'],
      ['/submissions/problem/HA0012', 'submissions.html'],
      ['/submissions/SUB123/detail', 'submissions/detail.html'],
      ['/organizations/42', 'organizations.html'],
      ['/privacy', 'privacy.html'],
      ['/settings/extra', 'extra.html'],
      ['/os', 'mobile/index.html'],
      ['/backup', 'backup.html'],
      ['/map', 'map.html'],
      ['/problems/bookmarked', 'problems/bookmark.html'],
      ['/problems/HA0012', 'problems/[id].html'],
      ['/problems', 'problems.html'],
      ['/users/edit', 'editpassword.html'],
      ['/users/alice', 'user.html'],
      ['/leaderboard', 'ranklist.html'],
      ['/feedback', 'reports.html'],
      ['/reports', 'admin/webreports.html'],
      ['/pk/waiting', 'pk-waiting.html'],
      ['/pk-bet-invite', 'pk-invite.html'],
      ['/eeeee.html', '404.html'],
      ['/login', 'login.html'],
    ];
    for (const [route, file] of cases) {
      const title = titleOf(file);
      assert.ok(title, 'missing <title> in fixture ' + file);
      const r = await get(route);
      assert.equal(r.status, 200, route + ' should be 200');
      assert.match(r.type, /text\/html/i, route + ' should be HTML');
      assert.ok(r.text.includes(title), route + ' should serve ' + file + ' (expected title: ' + title + ')');
    }

    // Global catch-all (/(.*) -> /404.html) is intentionally not applied to the page table, so unknown paths stay real 404s.
    const missing = await get('/definitely-not-a-rewrite-xyz');
    assert.equal(missing.status, 404);
    assert.ok(missing.text.includes('Not found:'));
    const missingAsset = await get('/assets/js/__definitely_missing__.js');
    assert.equal(missingAsset.status, 404, 'missing static assets must not be turned into the HTML 404 page');
    const missingDeep = await get('/course/ALG-Y9/lesson-1/extra/segments');
    assert.equal(missingDeep.status, 404, 'dynamic rewrite must not match extra path segments');
  } finally {
    if (child.exitCode === null) {
      child.kill();
      await Promise.race([once(child, 'exit').catch(() => {}), sleep(2500)]);
      if (child.exitCode === null) { try { child.kill('SIGKILL'); } catch (e) {} }
    }
  }
});
