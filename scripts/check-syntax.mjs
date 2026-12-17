#!/usr/bin/env node
// 全仓语法闸门：检查工作区中所有受追踪/未被忽略的 JS，以及关键 JSON 配置。
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let listed = '';
try {
  const out = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.js', '*.mjs', '*.cjs'], { cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (out.status !== 0) throw new Error(out.stderr || 'git ls-files failed');
  listed = out.stdout;
} catch (err) {
  console.error('[check-syntax] cannot list files:', err.message); process.exit(1);
}
const files = [...new Set(listed.split('\0').filter(Boolean).map(f => f.replace(/\\/g, '/')))].filter(f => {
  if (!/\.(?:js|mjs|cjs)$/i.test(f)) return false;
  if (/(^|\/)(?:node_modules|\.git|private|tmp|tmp2|\.backup|coverage|test-results)(\/|$)/.test(f)) return false;
  const p = path.join(root, f); return existsSync(p) && statSync(p).isFile();
});
const failures = [];
for (const f of files) {
  const r = spawnSync(process.execPath, ['--check', path.join(root, f)], { cwd: root, encoding: 'utf8', timeout: 30000 });
  if (r.status !== 0) failures.push({ file: f, output: (r.stderr || r.stdout || '').trim().split(/\r?\n/).slice(0, 8).join('\n') });
}
for (const jf of ['package.json', 'vercel.json']) {
  const p = path.join(root, jf); if (!existsSync(p)) continue;
  try { JSON.parse(readFileSync(p, 'utf8')); } catch (e) { failures.push({ file: jf, output: e.message }); }
}
if (failures.length) {
  console.error(`[check-syntax] FAILED (${failures.length}):`);
  for (const x of failures) console.error(`\n${x.file}\n${x.output}`);
  process.exit(1);
}
console.log(`[check-syntax] OK: ${files.length} JS files + JSON configs`);
