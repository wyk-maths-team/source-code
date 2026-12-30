// lib/solution-images.js
//
// 题解附图存 GitHub 私有仓库（默认 moj-solution-images），不进 public repo / CDN。
// 读取走 GitHub Contents API（和 lib/hint-images.js 同一套做法），
// 由 api/solution-image.js 做鉴权代理：客户端只拿到字节，看不到仓库地址。
//
// 环境变量（可选，未设时回落到 images/GITHUB_* 同名变量）：
//   GITHUB_SOLUTION_IMAGES_TOKEN / _OWNER / _REPO / _BRANCH
//   _REPO 默认 'moj-solution-images'

const GITHUB_API = 'https://api.github.com';

function config() {
  const token = process.env.GITHUB_SOLUTION_IMAGES_TOKEN || process.env.GITHUB_IMAGES_TOKEN || process.env.GITHUB_TOKEN;
  const owner = process.env.GITHUB_SOLUTION_IMAGES_OWNER || process.env.GITHUB_IMAGES_OWNER || process.env.GITHUB_OWNER;
  const repo = process.env.GITHUB_SOLUTION_IMAGES_REPO || 'moj-solution-images';
  const branch = process.env.GITHUB_SOLUTION_IMAGES_BRANCH || 'main';
  if (!token || !owner) throw new Error('GitHub solution-images storage not configured');
  return { token, owner, repo, branch };
}

// 只认「<problemId>-solimg-<n>.webp」，不接受路径 / 其他扩展名
const FILE_RE = /^[A-Za-z0-9]+-solimg-\d+\.webp$/;

export function isValidSolutionImage(name) {
  return FILE_RE.test(String(name || ''));
}

async function gh(url, opts, token) {
  const tries = 3;
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    try {
      return await fetch(url, {
        ...opts,
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'moj-solutions',
          ...(opts && opts.headers),
        },
        signal: AbortSignal.timeout(25_000),
      });
    } catch (e) {
      lastErr = e;
      if (i < tries - 1) await new Promise(r => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw lastErr || new Error('GitHub request failed');
}

function pathOf(file) {
  return `solutions/${file}`;
}

/**
 * 读一张题解附图。用 Contents API（私有仓库 raw 需要额外鉴权，API 返回 base64 更稳）。
 * @param {string} file 形如 AMC12A202601-solimg-1.webp
 * @returns {Promise<{file:string, buffer:Buffer, sha:string, size:number}|null>}
 */
export async function getSolutionImage(file) {
  if (!isValidSolutionImage(file)) throw new Error('Invalid solution image filename');
  const { token, owner, repo, branch } = config();
  const url = `${GITHUB_API}/repos/${owner}/${repo}/contents/${pathOf(file)}?ref=${encodeURIComponent(branch)}`;
  const res = await gh(url, {}, token);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub read failed: ${res.status}`);
  const body = await res.json();
  if (!body.content) return null;
  return {
    file,
    buffer: Buffer.from(body.content, body.encoding === 'base64' ? 'base64' : 'utf8'),
    sha: body.sha,
    size: body.size,
  };
}
