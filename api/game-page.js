// api/game-page.js
//
// /game 的页面改由服务端返回。
// 原来的四个前端文件（game.html / game.css / game-map.js / game.js）已从仓库移除，
// 内容保存在 lib/game-shell.js（base64），这里拼成一份完整 HTML 直接下发。
//
// 只保留与服务器交互的接口，它们都还在：
//   /api/game-map、/api/game-progress、/api/chain-prev、/api/problem、
//   /api/submit、/api/steps-grade、/api/users、/api/token …
//
// 路由：vercel.json 把 /game 与 /game.html 重写到本函数。

import { SHELL } from '../lib/game-shell.js';
import { ASSET_HASHES, BUILD_VERSION } from '../lib/asset-versions.js';

const dec = (s) => Buffer.from(s, 'base64').toString('utf8');

let cached = null;

function build() {
  if (cached) return cached;

  const html = dec(SHELL.gameHtml);
  const css = dec(SHELL.gameCss);
  const mapJs = dec(SHELL.gameMapJs);
  const js = dec(SHELL.gameJs);

  // 用函数式 replace：CSS/JS 里的 $& 、$' 之类不能被当成替换模式
  const out = html
    .replace(/<link[^>]*href="\/assets\/css\/game\.css[^"]*"[^>]*>/i, () => '<style>\n' + css + '\n</style>')
    .replace(/<script[^>]*src="\/assets\/js\/pages\/game-map\.js[^"]*"[^>]*><\/script>/i, () => '<script>\n' + mapJs + '\n</script>')
    .replace(/<script[^>]*src="\/assets\/js\/pages\/game\.js[^"]*"[^>]*><\/script>/i, () => '<script>\n' + js + '\n</script>')
    .replace(/window\.__BUILD_V='[^']*'/, () => "window.__BUILD_V='" + BUILD_VERSION + "'")
    // 共享资源（core/api.js、auth.js …）逐个使用自己的内容 hash，与静态页同一套 manifest。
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
