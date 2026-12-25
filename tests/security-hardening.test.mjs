// 2026-12-25 安全修复回归：题解 XSS、Cloudinary 任意文件读取、render-paper 注入、
// PK-Bet 事务 fail-open、bot 权限、学校隔离 helper。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { sanitizeHTML } from '../lib/sanitize.js';
import { validateImageDataUrl } from '../lib/cloudinary.js';
import { renderPaperHTML } from '../lib/paper-html.js';
import { withTransaction } from '../api/pk-bet.js';
import {
  canManageMember, canViewMemberData, schoolScopeValues, listSchoolUsernames,
  effectiveSchoolId,
} from '../lib/schools.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lz8W8QAAAABJRU5ErkJggg==';

// ───────────────────────── 题解 stored XSS ─────────────────────────
test('sanitizeHTML: newline/tab/control-char/entity obfuscated javascript: hrefs are stripped', () => {
  const payloads = [
    'java\nscript:alert(1)',
    'java\rscript:alert(1)',
    'java\tscript:alert(1)',
    '\u0001javascript:alert(1)',
    '  JaVaScRiPt:alert(1)',
    'javascript&colon;alert(1)',
    '&#106;avascript:alert(1)',
    '&#x6a;avascript:alert(1)',
    'vbscript:msgbox(1)',
    'data:text/html;base64,PHNjcmlwdD4=',
  ];
  for (const p of payloads) {
    const out = sanitizeHTML(`<a href="${p}">click</a>`);
    assert.ok(!/\shref=/.test(out), `href should be dropped for ${JSON.stringify(p)} → ${out}`);
    assert.ok(out.includes('click'));
    assert.ok(out.includes('rel="noopener noreferrer"'));
  }
});

test('sanitizeHTML: legitimate links and raster data images survive', () => {
  assert.match(sanitizeHTML('<a href="https://example.com/a?b=1">x</a>'), /href="https:\/\/example\.com\/a\?b=1"/);
  assert.match(sanitizeHTML('<a href="/problems/1#hint">x</a>'), /href="\/problems\/1#hint"/);
  assert.match(sanitizeHTML(`<img src="${TINY_PNG}" alt="ok">`), /src="data:image\/png;base64,/);
});

test('sanitizeHTML: SVG / text/html data URLs and CSS url() are rejected', () => {
  const svg = sanitizeHTML('<img src="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=">');
  assert.ok(!/src=/.test(svg));
  const css = sanitizeHTML('<div style="background:url(javascript:alert(1));color:red">x</div>');
  assert.ok(!/url\(/i.test(css));
});

test('solution list sanitizes stored content on read (legacy rows)', () => {
  const src = read('api/solution.js');
  assert.match(src, /content:\s*sanitizeHTML\(String\(r\.content \|\| ''\)\)/);
  assert.match(src, /content:\s*sanitizeHTML\(raw\)/);
});

// ───────────────────────── Cloudinary 任意本地文件读取 ─────────────────────────
test('validateImageDataUrl accepts canonical raster data URLs and normalizes them', () => {
  const r = validateImageDataUrl(TINY_PNG);
  assert.equal(r.mime, 'png');
  assert.equal(r.dataUrl, TINY_PNG);
  const jpg = 'data:image/jpg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]).toString('base64');
  assert.equal(validateImageDataUrl(jpg).mime, 'jpeg');
});

test('validateImageDataUrl rejects local paths, URLs and non-raster data URLs', () => {
  for (const bad of [
    '/etc/passwd', 'C:\\Windows\\win.ini', '../../.env', 'file:///etc/passwd',
    'https://example.com/a.png', '//evil.example/a.png',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'data:text/html;base64,PHNjcmlwdD4=',
    'data:image/png;base64,AAAA',                       // 声明 png 但 magic 不符
    'data:image/png;base64,aGVsbG8=',                   // hello，不是图片
    'data:image/png;base64,' + 'A'.repeat(6000000),     // 超长（同时 magic 不符）
  ]) {
    assert.throws(() => validateImageDataUrl(bad), (e) => e.code === 'INVALID_IMAGE', `should reject ${String(bad).slice(0, 40)}`);
  }
});

test('validateImageDataUrl enforces decoded size limit', () => {
  const ok = validateImageDataUrl(TINY_PNG, { maxBytes: 100 });
  assert.ok(ok.buffer.length > 10 && ok.buffer.length <= 100);
  assert.throws(() => validateImageDataUrl(TINY_PNG, { maxBytes: 10 }), (e) => e.code === 'INVALID_IMAGE');
});

test('cloudinary.uploadImage never forwards raw strings to the uploader', () => {
  const src = read('lib/cloudinary.js');
  assert.match(src, /const img = validateImageDataUrl\(base64Data\)/);
  assert.match(src, /cloudinary\.uploader\.upload\(img\.dataUrl/);
  assert.ok(!/uploader\.upload\(base64Data/.test(src));
});

test('wallpaper endpoint maps INVALID_IMAGE to 400 and does not echo raw errors', () => {
  const src = read('api/status.js');
  assert.match(src, /err\.code === 'INVALID_IMAGE'/);
  assert.ok(!/Upload failed: ' \+ err\.message/.test(src));
});

// ───────────────────────── render-paper 注入 ─────────────────────────
test('renderPaperHTML escapes </script> in every script-embedded value', () => {
  const html = renderPaperHTML({
    meta: { title: '</title><script>window.__PWN=1</script>', code: 'X</script><script>window.__PWN=1</script>', extraPages: 1e6 },
    questions: [{ no: '1', statement: ['hi'], marks: 1 }],
  }, {});
  assert.ok(!/<script>window\.__PWN/.test(html));
  assert.match(html, /window\.__PAPER_CODE__ = "X\\u003c\/script\\u003e/);
  // 1e309 → Infinity → 必须夹到上限 50，而不是让分页循环跑到超时
  assert.match(html, /window\.__EXTRA_PAGES__ = 50;/);
  const inf = renderPaperHTML({ meta: { code: 'C', extraPages: '1e309' }, questions: [{ no: '1', statement: ['x'] }] }, {});
  assert.match(inf, /window\.__EXTRA_PAGES__ = 0;/);
});

test('renderPaperHTML escapes figure attributes and only allows http(s)/raster data images', () => {
  const html = renderPaperHTML({
    meta: { code: 'SAFE' },
    questions: [{
      no: '1', statement: ['q'], marks: 1, extra: 999,
      figures: [
        { src: 'x" onerror="window.__PWN=2' },
        { src: 'file:///etc/passwd' },
        { src: 'data:image/svg+xml;base64,PHN2Zz4=' },
        { src: 'https://cdn.example.com/fig.png', w: 300 },
        { src: TINY_PNG },
      ],
    }],
  }, {});
  assert.ok(!/onerror="window/.test(html));
  assert.ok(!html.includes('file:///etc/passwd'));
  assert.ok(!html.includes('svg+xml'));
  assert.match(html, /<img src="https:\/\/cdn\.example\.com\/fig\.png" style="width:300px;max-width:100%"/);
  assert.ok(html.includes(`src="${TINY_PNG}"`));
  assert.match(html, /data-extra="50"/);
});

test('renderPaperHTML ships a restrictive CSP; code is HTML-escaped in the pagination script', () => {
  const html = renderPaperHTML({ meta: { code: 'C' }, questions: [{ no: '1', statement: ['x'] }] }, {});
  assert.match(html, /http-equiv="Content-Security-Policy"/);
  assert.match(html, /default-src 'none'/);
  assert.match(html, /frame-src|default-src 'none'/);
  assert.ok(html.includes('escHtml(CODE)'));
  assert.ok(!html.includes("' + CODE + '-'"));
});

test('render-paper gates ad-hoc papers to admins, checks stored-paper visibility and locks down requests', () => {
  const src = read('api/render-paper.js');
  assert.match(src, /if \(!isAdmin\) \{\s*return res\.status\(403\)/);
  assert.match(src, /doc\.public === false/);
  assert.match(src, /route\.abort\('blockedbyclient'\)/);
  assert.match(src, /\/\^data:\/i\.test\(url\)/);
  assert.ok(!/detail: String\(err/.test(src.slice(src.indexOf('} catch (err) {', src.indexOf('async function handler')))) || /isAdmin \? \{ detail:/.test(src));
});

// ───────────────────────── PK-Bet 事务 fail-open ─────────────────────────
test('withTransaction fails closed when no MongoClient session is available', async () => {
  let ran = false;
  await assert.rejects(
    () => withTransaction({}, async () => { ran = true; return 'charged'; }),
    (e) => e.pkTransactionUnavailable === true
  );
  await assert.rejects(
    () => withTransaction({ client: {} }, async () => { ran = true; }),
    (e) => e.pkTransactionUnavailable === true
  );
  assert.equal(ran, false, 'callback must never run without a session');
});

test('withTransaction passes a real session to the callback and closes it', async () => {
  const seen = [];
  let ended = false;
  const session = {
    id: 'sess-1',
    async withTransaction(cb, opts) { seen.push(opts); await cb(); },
    async endSession() { ended = true; },
  };
  const db = { client: { startSession: () => session } };
  let received = null;
  const out = await withTransaction(db, async (s) => { received = s; return 42; });
  assert.equal(out, 42);
  assert.equal(received, session);
  assert.equal(ended, true);
  assert.deepEqual(seen[0].writeConcern, { w: 'majority' });
});

test('pk-bet accept claims the invitation before debiting and has no fn(null) fallback', () => {
  const src = read('api/pk-bet.js');
  assert.ok(!/return fn\(null\)/.test(src));
  const accept = src.slice(src.indexOf("if (action === 'accept')"), src.indexOf("if (action === 'submit')"));
  const claimAt = accept.indexOf("status: 'accepted', roomId, acceptedAt: now");
  const debitAt = accept.indexOf("$inc: { 'token.global': -invite.stake }");
  assert.ok(claimAt > 0 && debitAt > 0 && claimAt < debitAt, 'claim must precede debit');
  assert.match(accept, /\{ id: inviteId, status: 'pending' \}/);
  assert.match(accept, /e\.pkInsufficient = /);
});

// ───────────────────────── bot 权限 ─────────────────────────
test('api/bot.js enforces admin/root before doing any work', () => {
  const src = read('api/bot.js');
  assert.match(src, /^\s*if \(!\[['"]admin['"],\s*['"]root['"]\]\.includes\(user\.role\)\) return sendError\(req, res, 'FORBIDDEN', 'Admin only'\);/m);
  assert.ok(!/^\s*\/\/\s*if \(!\[['"]admin['"].*Admin only/.test(src), 'role check must not be commented out');
  const roleAt = src.indexOf('includes(user.role)');
  const firstModelAt = src.indexOf("if (model === 'deepseek-flash')");
  const upstreamAt = src.indexOf('PYBOT_URL');
  assert.ok(roleAt > 0 && roleAt < firstModelAt && roleAt < upstreamAt);
});

// ───────────────────────── 学校隔离 ─────────────────────────
const root = { username: 'boss', role: 'root', schoolId: 'wyk' };
const wykAdmin = { username: 'wa', role: 'admin', schoolId: 'wyk' };
const abcAdmin = { username: 'aa', role: 'admin', schoolId: 'abc' };
const wykStudent = { username: 'ws', role: 'student', schoolId: 'wyk' };
const legacyStudent = { username: 'old', role: 'student' };          // 无 schoolId → WYK
const abcStudent = { username: 'as', role: 'student', schoolId: 'abc' };

test('canViewMemberData / canManageMember confine school admins to their own students', () => {
  assert.equal(canViewMemberData(wykAdmin, wykStudent), true);
  assert.equal(canViewMemberData(wykAdmin, legacyStudent), true);
  assert.equal(canViewMemberData(wykAdmin, abcStudent), false);
  assert.equal(canViewMemberData(abcAdmin, wykStudent), false);
  assert.equal(canViewMemberData(abcAdmin, abcStudent), true);
  assert.equal(canViewMemberData(root, abcStudent), true);
  assert.equal(canViewMemberData(wykAdmin, abcAdmin), false);
  assert.equal(canViewMemberData(wykStudent, wykStudent), false);
  assert.equal(canViewMemberData(wykAdmin, null), false);

  assert.equal(canManageMember(abcAdmin, wykStudent), false);
  assert.equal(canManageMember(wykAdmin, abcStudent), false);
  assert.equal(canManageMember(wykAdmin, legacyStudent), true);
  assert.equal(canManageMember(root, abcStudent), true);
});

test('schoolScopeValues uses WYK legacy defaults only for WYK', () => {
  assert.equal(schoolScopeValues(root), null);
  assert.deepEqual(schoolScopeValues(wykAdmin), ['wyk', null, '']);
  assert.deepEqual(schoolScopeValues(abcAdmin), ['abc']);
  assert.deepEqual(schoolScopeValues(wykStudent), []);
  assert.equal(effectiveSchoolId(legacyStudent), 'wyk');
});

test('listSchoolUsernames asks Mongo only for the actor school (incl. legacy missing schoolId for WYK)', async () => {
  const calls = [];
  const db = {
    collection(name) {
      assert.equal(name, 'users');
      return {
        find(filter, opts) {
          calls.push({ filter, opts });
          return { toArray: async () => [{ username: 'a' }, { username: 'b' }, { username: '' }] };
        },
      };
    },
  };
  assert.deepEqual(await listSchoolUsernames(db, abcAdmin), ['a', 'b']);
  assert.deepEqual(calls[0].filter, { schoolId: { $in: ['abc'] } });
  assert.equal(await listSchoolUsernames(db, root), null);
  await listSchoolUsernames(db, wykAdmin);
  assert.deepEqual(calls[1].filter, { schoolId: { $in: ['wyk', null, ''] } });
  assert.deepEqual(await listSchoolUsernames(db, wykStudent), []);
});

test('submissions admin endpoints apply school scoping on read and write', () => {
  const src = read('api/submissions.js');
  // detail
  assert.match(src, /const adminInScope = decoded\.role === 'root'/);
  assert.match(src, /isAdmin: viewerIsAdmin/);
  // write actions (flag / rejudge / delete / admin DELETE / admin PUT)
  assert.ok((src.match(/if \(!\(await canWriteOwner\(db, decoded, [^)]+\)\)\)/g) || []).length >= 5);
  // admin list
  assert.match(src, /if \(!targetUser\) filter\.username = \{ \$in: scopedNames \}/);
  assert.match(src, /\.\.\.\(scopedNames !== null \? \{ username: \{ \$in: scopedNames \} \} : \{\}\)/);
  // adminReports / resolveReport
  assert.match(src, /filter\.submissionOwner = \{ \$in: scopedNames \}/);
  assert.match(src, /canReadOwner\(db, decoded, report\.submissionOwner\)/);
  // student-facing "All Submissions" path intentionally untouched: no school filter for non-admin.
  assert.match(src, /const isAllMode = all === '1'/);
});

test('token balances and grading history are school-scoped; global maintenance is root-only', () => {
  const tokens = read('api/admin-tokens.js');
  assert.match(tokens, /if \(decoded\.role !== 'root'\) \{\s*const names = \(await listSchoolUsernames\(db, decoded\)\) \|\| \[\];\s*conds\.push\(\{ username: \{ \$in: names \} \}\);/);
  const grading = read('api/admin-grading.js');
  assert.match(grading, /async function listHistory\(db, req, limit, allowedNames = null\)/);
  assert.match(grading, /async function listQueue\(db, req, limit, allowedNames = null\)/);
  assert.match(grading, /if \(allowedNames !== null\) \{\s*if \(filter\.username\)/);
  assert.match(grading, /if \(user\.role !== 'root'\) \{\s*return res\.status\(403\)\.json\(\{ success: false, message: 'Root only' \}\)/);
  assert.match(grading, /const scopeMatch = allowedNames === null \? \{\} : \{ username: \{ \$in: allowedNames \} \}/);
  for (const f of ['api/admin.js', 'api/admin-balance.js', 'api/admin-recalculate.js']) {
    assert.match(read(f), /Root only/);
  }
  assert.match(read('api/admin.js'), /Admins can only mark students in their own school/);
  assert.match(read('api/admin.js'), /Only root can broadcast to all users/);
  assert.match(read('api/admin-pkproblem.js'), /decoded\.role !== 'root'/);
  assert.match(read('api/admin-lab.js'), /全局 AI 批改\/难度 prompt 只由 root 维护/);
});

test('homework: admins only list/assign/manage students of their own school', () => {
  const api = read('api/homework.js');
  // 可指派名单（含 token 余额）
  assert.match(api, /可指派名单 \+ token 余额只列本校成员/);
  assert.match(api, /filter\.username = \{ \$in: names \}/);
  // 布置 / 编辑：目标必须是本校学生
  assert.match(api, /Admins can only assign students in their own school/);
  assert.match(api, /Admins can only manage assignments for students in their own school/);
  // 查看单份功课：必须同校
  assert.match(api, /Admins can only access assignments from their own school/);
  // 手动结算遍历全站 → root only
  assert.match(api, /if \(user\.role !== 'root'\) return sendError\(req, res, 'FORBIDDEN', 'Root only'\)/);
  // 数据层也不允许非创建者改别人的功课
  assert.match(read('lib/homework.js'), /if \(actor && hw\.createdBy !== actor\) throw new Error\('Not your assignment'\)/);
});
