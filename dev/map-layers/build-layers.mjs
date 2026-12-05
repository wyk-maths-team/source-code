// dev/map-layers/build-layers.mjs —— 生成 assets/map/terrain.js 与 decor.js
import fs from 'node:fs';

const PALETTE = [
  '#5aa84f','#63b556','#6ec25f','#57a04b','#4e9444','#67ba59','#71c463','#4b8d41',
  '#d9c07a','#e2cb8a','#cfb36c','#e8d49b','#c4a760','#d5ba74',
  '#8f7fb8','#9b8ac2','#8474ac','#a695cc','#7b6ba2','#8b7bb4',
  '#6d7482','#787f8d','#636a78','#838a98','#5a616e','#707785',
  '#2b2f3a','#333846','#242833','#3b4150','#1e222b','#2f3440',
  '#3f5c74','#476680','#385368','#50708c','#324b5e','#435f78',
  '#6b4a2f','#75533a','#5f4029','#7f5c40','#573a25','#6f4e33',
  '#2b6fa8','#245c8e','#3f86c4','#1d4c76',
  '#173a5c','#122e48','#0f2438','#1a4463',
  '#ffd45e','#c0392b','#e8dcc0','#9b5bff',
  '#8d8d99','#5b5b66','#e8eef5','#c9a227','#8a6b1f','#1a1030','#6a3fb5','#3b2f6b'
];
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const CELL = 2, W = 1008, H = 128, CH_TILES = 18, T = 16;
const X0 = (ch) => ch * CH_TILES * T / CELL;   // 章起始列
const hash = (x, y, s = 0) => {
  let h = (x * 374761393) ^ (y * 668265263) ^ (s * 2246822519);
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0);
};
const shades = [
  [0,1,2,3,4,5,6,7], [8,9,10,11,12,13], [14,15,16,17,18,19], [20,21,22,23,24,25],
  [26,27,28,29,30,31], [32,33,34,35,36,37], [38,39,40,41,42,43]
];

const grid = Array.from({ length: H }, () => new Array(W).fill(0));
const set = (x, y, v) => { if (x >= 0 && x < W && y >= 0 && y < H) grid[y][x] = v; };
const rect = (x, y, w, h, v) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(x + i, y + j, v); };

// ── 基础地表 ──
for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) {
  const vx = c * CELL, vy = r * CELL;
  const chap = Math.min(6, Math.floor(vx / (CH_TILES * T)));
  const sh = shades[chap];
  const patch = hash(Math.floor(c / 8), Math.floor(r / 8), 17);
  let idx = sh[patch % sh.length];
  if (hash(c, r, 41) % 9 === 0) idx = sh[(patch + 3) % sh.length];
  if (chap > 0 && (c % 144) < 3) idx = sh[sh.length - 1];
  if (chap === 0) {
    const cx = 288 * 0.52 + Math.sin(vy * 0.018) * 20 + Math.sin(vy * 0.0065 + 1.7) * 30;
    const d = Math.abs(vx - cx);
    if (d < 13) idx = [44,45,46,47][hash(Math.floor(c / 3), Math.floor(r / 3), 7) % 4];
    else if (d < 17) idx = 3;
  }
  grid[r][c] = idx;
}

// ── 第一章：高山 ──
function mountain(cx, baseY, hgt, half) {
  for (let dy = 0; dy < hgt; dy++) {
    const hw = Math.round(half * (1 - dy / hgt));
    for (let dx = -hw; dx <= hw; dx++) {
      const snow = dy > hgt * 0.72;
      const v = snow ? 58 : (dx <= 0 ? 56 : 57);
      set(cx + dx, baseY - dy, v);
    }
  }
  for (let dx = -half; dx <= half; dx++) set(cx + dx, baseY + 1, 26);
}
mountain(X0(0) + 42, 112, 62, 34);
mountain(X0(0) + 84, 118, 78, 40);
mountain(X0(0) + 120, 108, 48, 26);

// ── 第二章：金字塔 + 流沙 ──
function pyramid(cx, baseY, hgt, half) {
  for (let dy = 0; dy < hgt; dy++) {
    const hw = Math.round(half * (1 - dy / hgt));
    for (let dx = -hw; dx <= hw; dx++) set(cx + dx, baseY - dy, dx < 0 ? 60 : 59);
  }
  for (let dx = -half - 2; dx <= half + 2; dx++) set(cx + dx, baseY + 1, 41);
}
pyramid(X0(1) + 44, 104, 44, 32);
pyramid(X0(1) + 96, 112, 34, 24);
function quicksand(cx, cy, r) {
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    const d = Math.hypot(x, y);
    if (d > r) continue;
    const ring = Math.floor(d / 2.6) % 2;
    set(cx + x, cy + y, d > r - 2 ? 13 : (ring ? 12 : 11));
  }
}
quicksand(X0(1) + 24, 44, 15);
quicksand(X0(1) + 78, 78, 12);
quicksand(X0(1) + 118, 36, 10);

// ── 第三章：石柱林 + 暮色湖 ──
function monolith(cx, baseY, w, hgt) {
  for (let dy = 0; dy < hgt; dy++) for (let dx = 0; dx < w; dx++) {
    const v = dx === 0 ? 14 : (dx === w - 1 ? 18 : 16);
    set(cx + dx, baseY - dy, v);
  }
  rect(cx - 2, baseY + 1, w + 4, 2, 27);
}
[0, 30, 58, 84, 112].forEach(function (off, i) { monolith(X0(2) + 12 + off, 120, 8 + (i % 2) * 4, 34 + (i % 3) * 14); });
for (let y = -12; y <= 12; y++) for (let x = -40; x <= 40; x++) {
  const d = (x * x) / (40 * 40) + (y * y) / (12 * 12);
  if (d > 1) continue;
  set(X0(2) + 70 + x, 52 + y, d > 0.82 ? 32 : (d > 0.6 ? 48 : 44));
}

// ── 第四章：峡谷 ──
function canyon(x, y, w, h) {
  rect(x, y, w, h, 26);
  rect(x, y, w, 2, 23);
  rect(x, y + h - 2, w, 2, 25);
}
canyon(X0(3) + 8, 44, 128, 12);
canyon(X0(3) + 8, 96, 128, 12);
canyon(X0(3) + 62, 44, 12, 64);
canyon(X0(3) + 108, 56, 10, 40);

// ── 第五章：漩涡 / 黑洞 ──
function vortex(cx, cy, r) {
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    const d = Math.hypot(x, y), a = Math.atan2(y, x);
    if (d > r) continue;
    if (d < r * 0.22) { set(cx + x, cy + y, 61); continue; }
    const band = Math.floor((d - r * 0.22) / (r * 0.18)) % 2;
    const tw = Math.sin(a * 2 + d * 0.5);
    set(cx + x, cy + y, tw > 0.35 ? (band ? 63 : 62) : (band ? 62 : 63));
  }
}
vortex(X0(4) + 46, 56, 30);
vortex(X0(4) + 100, 96, 21);

// ── 第六章：浮空石板 + 星轨 ──
function slab(x, y, w) {
  rect(x, y, w, 10, 23);
  rect(x, y, w, 2, 24);
  rect(x + 2, y + 11, w - 4, 3, 26);
}
slab(X0(5) + 18, 34, 40);
slab(X0(5) + 70, 62, 34);
slab(X0(5) + 104, 28, 26);
for (let i = 0; i < 90; i++) {
  const x = X0(5) + (hash(i, 5, 71) % 140), y = (hash(i, 9, 73) % 120);
  set(x, y, i % 3 ? 33 : 53);
}

// ── 第七章：雪原 + 断桥 ──
function snowPatch(cx, cy, rx, ry) {
  for (let y = -ry; y <= ry; y++) for (let x = -rx; x <= rx; x++) {
    const d = (x * x) / (rx * rx) + (y * y) / (ry * ry);
    if (d > 1) continue;
    set(cx + x, cy + y, d > 0.7 ? 47 : 58);
  }
}
snowPatch(X0(6) + 36, 40, 34, 14);
snowPatch(X0(6) + 96, 100, 40, 16);
for (let y = 18; y < 96; y += 10) {
  rect(X0(6) + 64, y, 22, 4, y % 20 === 8 ? 41 : 39);
}

// ── 第四章/第五章：裂缝（并入地形）──
for (const ch of [3, 4]) {
  for (let k = 0; k < 7; k++) {
    let cx = X0(ch) + 8 + ((9137 * (k + 3) * 37) % 128);
    let cy = 6 + ((9137 * (k + 5) * 53) % 70);
    for (let s = 0; s < 48; s++) {
      cx += (hash(k, s, 3) % 2) ? 1 : -1; cy += 1;
      set(cx, cy, 29); set(cx, cy + 1, 29);
      if (s % 4 === 0) set(cx, cy + 2, 55);
    }
  }
}

// ── 导出 ──
const rows = grid.map(r => r.map(i => ALPHA[i]).join(''));
const outTerrain = '// 自动生成（dev/map-layers/build-layers.mjs）：地形覆盖层 1008×128，每格 2px\n' +
  'window.MAP_PALETTE = ' + JSON.stringify(PALETTE) + ';\n' +
  'window.MAP_TERRAIN = [\n' + rows.map(r => '  "' + r + '"').join(',\n') + '\n];\n';
fs.writeFileSync('assets/map/terrain.js', outTerrain);

// ── 装饰层 ──
const DECOR_CHARS = ['T','t','Y','R','f','F','m','H','L','S','C','W','B','D','P','A','K','G','E'];
const decor = [];
for (let ty = 0; ty < 16; ty++) {
  let line = '';
  for (let tx = 0; tx < 126; tx++) {
    const h = hash(tx, ty, 97) % 100;
    line += h < 7 ? DECOR_CHARS[hash(tx, ty, 131) % DECOR_CHARS.length] : '.';
  }
  decor.push(line);
}
const outDecor = '// 自动生成：地表装饰层 126×16\nwindow.MAP_DECOR = [\n' + decor.map(r => '  "' + r + '"').join(',\n') + '\n];\n';
fs.writeFileSync('assets/map/decor.js', outDecor);
console.log(JSON.stringify({ terrain: outTerrain.length, decor: outDecor.length }));
