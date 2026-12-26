// api/game-admin-page.js
//
// /admin/game 的编辑器页面改由服务端返回。
// 原来的 admin/game.html 与 assets/js/pages/admin-game.js 已从仓库移除，
// 内容保存在 lib/game-shell.js（base64）。
//
// 共享脚本（ui/net/api/page/auth/app/topbar/sidebar/styles.css）不属于 /game 专属，
// 仍然走静态资源；只有编辑器自己的那份 JS 被内联。
//
// 路由：vercel.json 把 /admin/game 与 /admin/game.html 重写到本函数。

import { SHELL } from '../lib/game-shell.js';
import { ASSET_HASHES, BUILD_VERSION } from '../lib/asset-versions.js';

const dec = (s) => Buffer.from(s, 'base64').toString('utf8');

let cached = null;

function build() {
  if (cached) return cached;

  const html = dec(SHELL.adminHtml);
  const js = dec(SHELL.adminJs);

  const out = html
    .replace(/<script[^>]*src="\/assets\/js\/pages\/admin-game\.js[^"]*"[^>]*><\/script>/i, () => '<script>\n' + js + '\n</script>')
    .replace(/window\.__BUILD_V='[^']*'/, () => "window.__BUILD_V='" + BUILD_VERSION + "'")
    .replace(/((?:src|href)=["'])(\/assets\/(?:js|css)\/[^"'?#]+)(?:\?v=[0-9a-f]{8})?(["'])/g,
      (m, pre, url, post) => pre + url + (ASSET_HASHES[url] ? '?v=' + ASSET_HASHES[url] : '') + post);

  cached = out;
  return cached;
}

export default function handler(req, res) {
  const html = build();
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, must-revalidate');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
  return res.status(200).send(html);
}
