// dev/map-layers/draw-map.mjs —— 手绘地形（显式形状，无随机噪点）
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
  '#9aa0ad','#5c6272','#eef4fb','#e0b74a','#b08a25','#140b26','#7b4fd6','#402a78'
];
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const W = 1008, H = 128, CHW = 144;       // 每章 144 列（288px / 2px）

const grid = Array.from({ length: H }, () => new Array(W).fill(0));
const set = (x, y, v) => { if (x >= 0 && x < W && y >= 0 && y < H) grid[y][x] = v; };
const rect = (x, y, w, h, v) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(x + i, y + j, v); };
const frame = (x, y, w, h, v) => { for (let i = 0; i < w; i++) { set(x + i, y, v); set(x + i, y + h - 1, v); } for (let j = 0; j < h; j++) { set(x, y + j, v); set(x + w - 1, y + j, v); } };
const ellipse = (cx, cy, rx0, ry0, v, fill) => {
  const rx = Math.max(1, Math.round(rx0)), ry = Math.max(1, Math.round(ry0));
  cx = Math.round(cx); cy = Math.round(cy);
  for (let y = -ry; y <= ry; y++) for (let x = -rx; x <= rx; x++) {
    const d = (x * x) / (rx * rx) + (y * y) / (ry * ry);
    if (d <= 1 && (fill || d > 0.72)) set(cx + x, cy + y, v);
  }
};
const line = (x0, y0, x1, y1, v, thick) => {
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    for (let t = 0; t < (thick || 1); t++) set(x0 + t, y0, v);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x0 += sx; }
    if (e2 < dx) { err += dx; y0 += sy; }
  }
};

// ── 平涂底色（手绘分区，不是噪点）──
const base = [0, 8, 14, 20, 26, 32, 38];
for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) grid[r][c] = base[Math.min(6, Math.floor(c / CHW))];

// 手放的大色块（每章 2–3 块，形状为矩形/椭圆）
rect(0, 0, 40, 128, 1); ellipse(120, 40, 26, 18, 2, true); ellipse(60, 96, 30, 16, 6, true);
ellipse(200, 30, 30, 18, 9, true); ellipse(230, 96, 34, 20, 10, true);
ellipse(330, 40, 60, 24, 15, true); ellipse(390, 96, 50, 22, 17, true);
ellipse(480, 50, 50, 26, 21, true); ellipse(530, 100, 46, 20, 23, true);
ellipse(620, 40, 46, 26, 27, true); ellipse(660, 100, 40, 22, 28, true);
ellipse(770, 34, 56, 24, 33, true); ellipse(820, 104, 50, 22, 34, true);
ellipse(920, 40, 50, 24, 39, true); ellipse(960, 100, 44, 22, 40, true);

// 章界
for (let ch = 1; ch < 7; ch++) rect(ch * CHW - 2, 0, 3, H, 26);

// ── 第一章河流（手控折线，竖向）──
const RIVER = [[74, 0], [70, 18], [66, 34], [70, 52], [76, 70], [80, 88], [76, 106], [72, 127]];
function riverAt(y) {
  for (let i = 0; i < RIVER.length - 1; i++) {
    const [x0, y0] = RIVER[i], [x1, y1] = RIVER[i + 1];
    if (y >= y0 && y <= y1) return x0 + (x1 - x0) * ((y - y0) / Math.max(1, y1 - y0));
  }
  return RIVER[RIVER.length - 1][0];
}
for (let y = 0; y < H; y++) {
  const cx = Math.round(riverAt(y));
  for (let dx = -8; dx <= 8; dx++) {
    const x = cx + dx;
    if (x < 2 || x > CHW - 2) continue;
    let v;
    if (Math.abs(dx) >= 7) v = 4;                 // 河岸
    else if (Math.abs(dx) >= 5) v = 45;
    else v = (y % 7 === 0 && Math.abs(dx) < 4) ? 46 : 44;
    set(x, y, v);
  }
}

// ── 第一章：高山（三重，带描边与雪顶）──
// 手写轮廓：每行（从山脚往上）左右半宽，单位=格（2px）
const MTN_PROFILES = [
  { cx: 30, base: 118, L: [30,29,28,27,25,24,22,21,19,18,16,15,13,12,11,10,9,8,7,6,5,5,4,4,3,3,2,2,2,1],
                     R: [34,33,32,30,29,27,26,24,23,21,20,18,17,15,14,13,12,11,10,9,8,7,6,6,5,4,4,3,3,2] },
  { cx: 108, base: 122, L: [34,33,31,30,28,27,25,24,22,21,19,18,16,15,13,12,11,10,9,8,7,6,5,5,4,3,3,2,2,2,1,1],
                      R: [30,29,28,26,25,23,22,20,19,17,16,14,13,12,11,10,9,8,7,6,5,5,4,4,3,3,2,2,2,1,1,1] }
];

function mountain(cfg) {
  const chStart = 2, chEnd = CHW - 2;
  const { cx, base, L, R } = cfg;
  const H = L.length;
  for (let i = 0; i < H; i++) {
    const y = base - i;
    const left = cx - L[i], right = cx + R[i];
    for (let x = left; x <= right; x++) {
      if (x < chStart || x > chEnd) continue;
      const row = grid[y]; if (!row) continue;
      if (row[x] >= 44 && row[x] <= 51) continue;         // 不盖河流
      let v = x < cx - 1 ? 56 : x > cx + 1 ? 57 : 24;
      if (x === left || x === right) v = 26;              // 轮廓
      // 雪帽：顶部 5 行，边界锯齿
      if (i >= H - 5) {
        const jag = (x + i) % 4 === 0;
        if (!jag || i >= H - 3) v = 58;
        if (x === left || x === right) v = 26;
      }
      set(x, y, v);
    }
  }
  // 山脊暗线（峰顶向下 8 行）
  for (let i = H - 1; i >= H - 9; i--) {
    const x = cx - 1;
    if (grid[base - i] && grid[base - i][x] === 56) set(x, base - i, 57);
  }
  // 山脚投影
  for (let x = Math.max(chStart, cx - L[0]); x <= Math.min(chEnd, cx + R[0]); x++) {
    const row = grid[base + 1]; if (!row) continue;
    if (row[x] >= 44 && row[x] <= 51) continue;
    set(x, base + 1, 26);
  }
}

MTN_PROFILES.forEach(mountain);

// ── 第二章：金字塔 + 沙丘 + 流沙 ──
function pyramid(cx, baseY, hgt, half) {
  for (let dy = 0; dy < hgt; dy++) {
    const hw = Math.round(half * (1 - dy / hgt));
    for (let dx = -hw; dx <= hw; dx++) {
      // 左亮面 / 右暗面，中间一条棱线
      let v = dx < 0 ? 59 : dx === 0 ? 52 : 60;
      if (dx === -hw || dx === hw) v = 41;
      set(cx + dx, baseY - dy, v);
    }
    // 每 7 行一道砖缝（只画右面）
    if (dy % 7 === 0) for (let dx = 1; dx <= hw; dx++) set(cx + dx, baseY - dy, 41);
  }
  // 基座
  rect(cx - half - 2, baseY + 1, half * 2 + 4, 3, 41);
  rect(cx - half, baseY + 1, half * 2, 1, 52);
  // 门洞
  rect(cx - 3, baseY - 8, 6, 8, 41);
  rect(cx - 2, baseY - 7, 4, 7, 40);
}
pyramid(184, 106, 54, 36);
pyramid(238, 114, 38, 24);
function dune(cx, cy, rx, ry) {
  ellipse(cx, cy, rx, ry, 10, false);
  ellipse(cx, cy + 2, rx - 3, ry - 3, 9, false);
}
dune(160, 40, 26, 12); dune(214, 84, 22, 10);
function quicksand(cx, cy, r) {
  ellipse(cx, cy, r, r * 0.7, 13, true);
  ellipse(cx, cy, Math.round(r * 0.72), Math.round(r * 0.5), 11, true);
  ellipse(cx, cy, Math.round(r * 0.42), Math.round(r * 0.3), 12, true);
  ellipse(cx, cy, Math.round(r * 0.16), Math.round(r * 0.12), 41, true);
}
quicksand(168, 70, 16); quicksand(232, 36, 12);

// ── 第三章：石柱林 + 暮色湖 ──
function monolith(cx, baseY, w, hgt) {
  rect(cx, baseY - hgt, w, hgt, 16);
  rect(cx, baseY - hgt, 2, hgt, 14);
  rect(cx + w - 2, baseY - hgt, 2, hgt, 18);
  frame(cx - 1, baseY - hgt - 1, w + 2, hgt + 1, 18);
  rect(cx - 2, baseY + 1, w + 4, 2, 27);
}
monolith(310, 120, 12, 62);
monolith(336, 122, 8, 40);
monolith(392, 118, 14, 74);
monolith(418, 122, 9, 34);
ellipse(356, 52, 34, 12, 32, true);
ellipse(356, 52, 28, 9, 48, true);
ellipse(356, 52, 16, 5, 44, true);

// ── 第四章：峡谷 + 裂缝 ──
function canyon(x, y, w, h) {
  rect(x, y, w, h, 23);            // 谷肩（亮）
  rect(x + 1, y + 1, w - 2, h - 2, 25);
  rect(x + 2, y + 2, w - 4, h - 4, 26);   // 崖壁
  rect(x + 4, y + 4, w - 8, h - 8, 28);   // 谷底阴影
  rect(x + 4, y + 4, w - 8, 2, 29);       // 谷底亮面
  rect(x, y, w, 1, 24);                   // 顶沿高光
  rect(x, y + h - 1, w, 1, 21);           // 底沿
}
canyon(448, 38, 116, 20);
canyon(448, 92, 116, 18);
canyon(494, 58, 16, 34);
function crack(x, y, len) {
  let cx = x, cy = y;
  for (let i = 0; i < len; i++) {
    cx += (i % 5 < 3 ? 1 : -1); cy += 1;
    set(cx, cy, 29); set(cx + 1, cy, 29);
    if (i % 6 === 0) set(cx, cy + 1, 55);
  }
}
crack(440, 24, 34); crack(520, 20, 44); crack(556, 66, 30); crack(470, 74, 26);

// ── 第五章：漩涡黑洞 ──
function vortex(cx, cy, r) {
  ellipse(cx, cy, r, r, 63, true);
  ellipse(cx, cy, Math.round(r * 0.72), Math.round(r * 0.72), 62, true);
  ellipse(cx, cy, Math.round(r * 0.42), Math.round(r * 0.42), 63, true);
  ellipse(cx, cy, Math.round(r * 0.18), Math.round(r * 0.18), 61, true);
  for (let a = 0; a < 300; a += 6) {
    const rad = (a / 300) * r * 0.95;
    const th = a * Math.PI / 42;
    set(Math.round(cx + Math.cos(th) * rad), Math.round(cy + Math.sin(th) * rad), 62);
  }
}
vortex(632, 56, 30);
vortex(688, 98, 20);

// ── 第六章：浮空石板 + 星点 ──
function slab(x, y, w) {
  rect(x, y, w, 10, 23);
  rect(x + 2, y, w - 4, 3, 24);
  rect(x + 3, y + 10, w - 6, 2, 26);
  frame(x, y, w, 10, 33);
}
slab(742, 34, 34); slab(796, 66, 28); slab(824, 30, 22);
[[766, 52], [806, 48], [840, 44], [776, 88], [848, 92], [820, 74]].forEach(function (q) { set(q[0], q[1], 52); set(q[0] + 1, q[1], 53); });

// ── 第七章：雪原 + 断桥 ──
function snowfield(cx, cy, rx, ry) {
  ellipse(cx, cy, rx, ry, 47, true);
  ellipse(cx, cy, rx - 3, ry - 3, 58, true);
  ellipse(cx, cy, rx - 10, ry - 5, 47, true);
  ellipse(cx, cy, rx - 13, ry - 7, 58, true);
}
snowfield(906, 40, 34, 15);
snowfield(972, 100, 30, 13);
ellipse(946, 62, 20, 8, 45, true);
ellipse(946, 62, 14, 5, 47, true);
for (let i = 0; i < 7; i++) rect(898 + i * 12, 84 + (i % 2) * 2, 8, 5, i % 3 === 2 ? 41 : 39);

// ── 装饰（手放，非随机）──
const DECOR = Array.from({ length: 16 }, () => new Array(126).fill('.'));
const put = (tx, ty, s) => { if (tx >= 0 && tx < 126 && ty >= 0 && ty < 16) DECOR[ty][tx] = s; };
// 第一章：山口两侧松林、河畔小花
[[3,2,'T'],[5,3,'t'],[7,2,'T'],[4,9,'Y'],[6,10,'t'],[2,13,'T'],[9,12,'B'],[8,6,'f'],[10,7,'F'],[11,4,'D'],[12,11,'H'],[13,8,'L'],[14,13,'S'],[15,5,'m'],[16,9,'E']].forEach(function (q) { put(q[0], q[1], q[2]); });
// 第二章：绿洲与商队残迹
[[20,4,'T'],[21,12,'T'],[22,6,'B'],[23,9,'P'],[24,3,'K'],[25,13,'E'],[26,7,'G'],[27,10,'A'],[28,5,'S'],[19,8,'C']].forEach(function (q) { put(q[0], q[1], q[2]); });
// 第三章：石柱旁的枯木
[[36,3,'D'],[38,11,'D'],[40,6,'Y'],[42,13,'m'],[43,4,'L'],[44,9,'B'],[45,2,'f'],[46,12,'F'],[47,7,'K'],[34,12,'C']].forEach(function (q) { put(q[0], q[1], q[2]); });
// 第四章：峡谷口的营地
[[56,4,'A'],[57,11,'A'],[58,7,'P'],[60,13,'K'],[61,3,'D'],[62,9,'R'],[63,12,'H'],[64,5,'S'],[55,8,'B']].forEach(function (q) { put(q[0], q[1], q[2]); });
// 第五章：虚空浮石
[[74,3,'R'],[76,11,'C'],[78,6,'C'],[80,13,'R'],[82,4,'W'],[83,9,'B'],[85,12,'K'],[86,6,'L'],[88,2,'R']].forEach(function (q) { put(q[0], q[1], q[2]); });
// 第六章：星桥
[[93,4,'L'],[95,11,'L'],[97,6,'C'],[99,13,'R'],[101,3,'W'],[103,9,'F'],[104,5,'E'],[106,12,'S'],[107,7,'B']].forEach(function (q) { put(q[0], q[1], q[2]); });
// 第七章：雪原
[[113,4,'D'],[115,11,'S'],[117,6,'T'],[119,13,'T'],[121,3,'D'],[122,9,'H'],[123,5,'K'],[124,12,'E'],[125,7,'P'],[112,8,'B']].forEach(function (q) { put(q[0], q[1], q[2]); });

const rows = grid.map(r => r.map(i => ALPHA[i]).join(''));
const outT = '// 手绘地形覆盖层（dev/map-layers/draw-map.mjs）：1008×128，每格 2px\n' +
  'window.MAP_PALETTE = ' + JSON.stringify(PALETTE) + ';\n' +
  'window.MAP_TERRAIN = [\n' + rows.map(r => '  "' + r + '"').join(',\n') + '\n];\n';
fs.writeFileSync('assets/map/terrain.js', outT);
const outD = '// 手绘装饰层 126×16\nwindow.MAP_DECOR = [\n' + DECOR.map(r => '  "' + r.join('') + '"').join(',\n') + '\n];\n';
fs.writeFileSync('assets/map/decor.js', outD);
console.log(JSON.stringify({ terrain: outT.length, decor: outD.length }));
