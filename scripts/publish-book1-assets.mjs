#!/usr/bin/env node
// Publish optimized data/book1/assets-webp/** (pixel-identical lossless WebP) to the same GitHub static repo used for problem images.
// Uses Git Data API to create one atomic commit (341 files -> 1 commit), then emits tmp/book1-asset-urls.json.
// Usage: node scripts/publish-book1-assets.mjs [--dry]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const DRY = process.argv.includes('--dry');
function readEnv(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim(); if (!t || t.startsWith('#') || !t.includes('=')) continue;
    const i = t.indexOf('='); out[t.slice(0, i).trim()] = t.slice(i + 1).trim().replace(/^["']|["']$/g, '');
  }
  return out;
}
const env = { ...readEnv(path.join(ROOT, '.env')), ...readEnv(path.join(ROOT, '.env.local')), ...process.env };
const token = env.GITHUB_IMAGES_TOKEN || env.GITHUB_TOKEN;
const owner = env.GITHUB_IMAGES_OWNER || env.GITHUB_OWNER;
const repo = env.GITHUB_IMAGES_REPO || env.GITHUB_REPO;
const branch = env.GITHUB_IMAGES_BRANCH || env.GITHUB_BRANCH || 'main';
if (!token || !owner || !repo) throw new Error('Missing GitHub static repo configuration');
const API = 'https://api.github.com';
const HEADERS = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'User-Agent': 'wyk-book1-import', 'X-GitHub-Api-Version': '2022-11-28' };
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function gh(method, p, body, tries = 9) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try { res = await fetch(API + p, { method, headers: { ...HEADERS, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }); }
    catch (e) { if (attempt >= tries) throw e; await sleep(300 * 2 ** attempt); continue; }
    const text = await res.text(); let data = null; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (res.ok) return data;
    const secondary = res.status === 403 && /secondary rate limit|abuse detection/i.test(text);
    if ((res.status === 429 || res.status >= 500 || secondary) && attempt < tries) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : (secondary ? 60000 * attempt : 500 * 2 ** attempt);
      console.log('  GitHub throttled (' + res.status + '), waiting ' + Math.ceil(wait / 1000) + 's before retry ' + (attempt + 1) + '/' + tries);
      await sleep(wait); continue;
    }
    throw new Error(method + ' ' + p + ' -> HTTP ' + res.status + ': ' + String(text).slice(0, 300));
  }
}
function blobSha(buf) { return crypto.createHash('sha1').update('blob ' + buf.length + '\0').update(buf).digest('hex'); }
const assetRoot = path.join(ROOT, 'data/book1/assets-webp');
const files = [];
(function walk(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (/\.webp$/i.test(e.name)) files.push(p); } })(assetRoot);
files.sort();
const remoteDir = 'images/course/book1';
const planned = files.map(file => ({ file, rel: path.relative(assetRoot, file).split(path.sep).join('/'), remote: remoteDir + '/' + path.relative(assetRoot, file).split(path.sep).join('/') }));
console.log('static repo', owner + '/' + repo + '@' + branch, '| local assets', planned.length);
if (DRY) { console.log('would publish', planned.length, 'files to', remoteDir + '/'); process.exit(0); }

const ref = await gh('GET', '/repos/' + owner + '/' + repo + '/git/ref/heads/' + encodeURIComponent(branch));
const parentSha = ref.object.sha;
const parentCommit = await gh('GET', '/repos/' + owner + '/' + repo + '/git/commits/' + parentSha);
const treeData = await gh('GET', '/repos/' + owner + '/' + repo + '/git/trees/' + parentCommit.tree.sha + '?recursive=1');
if (treeData.truncated) throw new Error('Remote tree unexpectedly truncated');
const existing = new Map((treeData.tree || []).map(x => [x.path, x.sha]));
const cacheFile = path.join(ROOT, 'tmp/book1-blob-cache.json');
let blobCache = {}; try { blobCache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch {}
const changed = [];
let skipped = 0, done = 0;
async function worker(queue) { while (queue.length) { const item = queue.shift(); const buf = fs.readFileSync(item.file); const localSha = blobSha(buf); if (existing.get(item.remote) === localSha) { item.sha = localSha; skipped++; } else if (blobCache[localSha]) { item.sha = blobCache[localSha]; changed.push(item); } else { const blob = await gh('POST', '/repos/' + owner + '/' + repo + '/git/blobs', { content: buf.toString('base64'), encoding: 'base64' }); item.sha = blob.sha; changed.push(item); blobCache[localSha] = blob.sha; fs.writeFileSync(cacheFile, JSON.stringify(blobCache)); await sleep(180); } done++; if (done % 20 === 0 || done === planned.length) console.log('  prepared', done + '/' + planned.length); } }
const queue = [...planned];
await Promise.all(Array.from({ length: 2 }, () => worker(queue)));
console.log('blobs ready | uploaded', changed.length, 'unchanged', skipped);
if (changed.length) {
  const apiPrefix = '/repos/' + owner + '/' + repo + '/git/trees';
  // Append full-path entries in 100-file layers on the real root tree. Each layer is based on the
  // previous returned tree sha, avoiding GitHub's single-large-tree 422 while keeping one commit.
  let rootTreeSha = parentCommit.tree.sha;
  for (let i = 0; i < planned.length; i += 100) {
    const entries = planned.slice(i, i + 100).map(x => ({ path: x.remote, mode: '100644', type: 'blob', sha: x.sha }));
    const layer = await gh('POST', apiPrefix, { base_tree: rootTreeSha, tree: entries });
    rootTreeSha = layer.sha;
  }
  const tree = { sha: rootTreeSha };
  const commit = await gh('POST', '/repos/' + owner + '/' + repo + '/git/commits', { message: 'feat(course): add Book1 geometry figures (' + planned.length + ' optimized WebP assets)', tree: tree.sha, parents: [parentSha] });
  // Compare-and-swap ref update: if another writer moved the branch, fail safely rather than overwrite it.
  await gh('PATCH', '/repos/' + owner + '/' + repo + '/git/refs/heads/' + encodeURIComponent(branch), { sha: commit.sha, force: false });
  console.log('published commit', commit.sha);
} else console.log('nothing to publish; remote already matches');
const urls = {};
for (const x of planned) urls[x.rel.replace(/^figures\//, '')] = 'https://cdn.jsdelivr.net/gh/' + owner + '/' + repo + '@' + branch + '/' + x.remote;
fs.mkdirSync(path.join(ROOT, 'tmp'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'tmp/book1-asset-urls.json'), JSON.stringify(urls, null, 2));
console.log('wrote URL map', Object.keys(urls).length);
