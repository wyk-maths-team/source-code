// dev/map-layers/draw-mo.mjs —— MO 地图地形 / 装饰（18 章，每章独立地貌主题）
// ─────────────────────────────────────────────────────────────────────────────
// 网格：18 章 × 144 地形列 × 128 地形行（1 地图格 = 8×8 地形像素，每格 2px）
// 字符：base64 字母表，第 i 个字符 = window.MAP_PALETTE[i]
// 运行：node dev/map-layers/draw-mo.mjs
// 产物：assets/map/terrain-mo.js（2592×128）、assets/map/decor-mo.js（324×16）
import fs from 'node:fs';
import vm from 'node:vm';

const PALETTE = [
  '#5aa84f','#63b556','#6ec25f','#57a04b','#4e9444','#67ba59','#71c463','#4b8d41', // 0-7   草
  '#d9c07a','#e2cb8a','#cfb36c','#e8d49b','#c4a760','#d5ba74',                     // 8-13  沙
  '#8f7fb8','#9b8ac2','#8474ac','#a695cc','#7b6ba2','#8b7bb4',                     // 14-19 暮紫
  '#6d7482','#787f8d','#636a78','#838a98','#5a616e','#707785',                     // 20-25 空洞灰
  '#2b2f3a','#333846','#242833','#3b4150','#1e222b','#2f3440',                     // 26-31 深渊
  '#3f5c74','#476680','#385368','#50708c','#324b5e','#435f78',                     // 32-37 星河
  '#6b4a2f','#75533a','#5f4029','#7f5c40','#573a25','#6f4e33',                     // 38-43 交汇棕
  '#2b6fa8','#245c8e','#3f86c4','#1d4c76',                                          // 44-47 水
  '#173a5c','#122e48','#0f2438','#1a4463',                                          // 48-51 深水
  '#ffd45e','#c0392b','#e8dcc0','#9b5bff',                                          // 52-55 强调
  '#9aa0ad','#5c6272','#eef4fb','#e0b74a','#b08a25','#140b26','#7b4fd6','#402a78'  // 56-63 岩/雪/金/紫
];
const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const CH = 18, CW = 144, W = CH * CW, H = 128;
const DECO_W = CH * 18, DECO_H = 16;   // 324 列 = G.COLS（18 章 × 18 格）

// ── 画布 ─────────────────────────────────────────────────────────────────────
const grid = Array.from({ length: H }, () => new Uint8Array(W));
const inb = (x, y) => x >= 0 && x < W && y >= 0 && y < H;
const get = (x, y) => (inb(x, y) ? grid[y][x] : -1);
const set = (x, y, v) => { if (inb(x, y)) grid[y][x] = v; };
const rect = (x, y, w, h, v) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) set(x + i, y + j, v); };
const frame = (x, y, w, h, v) => {
  for (let i = 0; i < w; i++) { set(x + i, y, v); set(x + i, y + h - 1, v); }
  for (let j = 0; j < h; j++) { set(x, y + j, v); set(x + w - 1, y + j, v); }
};
const hline = (x1, x2, y, v) => { for (let x = Math.min(x1, x2); x <= Math.max(x1, x2); x++) set(x, y, v); };
const vline = (x, y1, y2, v) => { for (let y = Math.min(y1, y2); y <= Math.max(y1, y2); y++) set(x, y, v); };
const seg = (x1, y1, x2, y2, v) => {
  const n = Math.max(1, Math.abs(x2 - x1), Math.abs(y2 - y1));
  for (let i = 0; i <= n; i++) { const t = i / n; set(Math.round(x1 + (x2 - x1) * t), Math.round(y1 + (y2 - y1) * t), v); }
};
const band = (x1, y1, x2, y2, w, v) => {
  const L = Math.hypot(x2 - x1, y2 - y1) || 1;
  const nx = -(y2 - y1) / L, ny = (x2 - x1) / L;
  const n = Math.max(1, Math.abs(x2 - x1), Math.abs(y2 - y1));
  for (let i = 0; i <= n; i++) {
    const t = i / n, cx = x1 + (x2 - x1) * t, cy = y1 + (y2 - y1) * t;
    for (let k = -w / 2; k <= w / 2; k += 0.5) set(Math.round(cx + nx * k), Math.round(cy + ny * k), v);
  }
};
const ellipse = (cx, cy, rx0, ry0, v, fill) => {
  const rx = Math.max(1, Math.round(rx0)), ry = Math.max(1, Math.round(ry0));
  cx = Math.round(cx); cy = Math.round(cy);
  for (let y = -ry; y <= ry; y++) for (let x = -rx; x <= rx; x++) {
    const d = (x * x) / (rx * rx) + (y * y) / (ry * ry);
    if (d <= 1 && (fill || d > 0.72)) set(cx + x, cy + y, v);
  }
};
const arc = (cx, cy, rx, ry, a0, a1, v) => {
  const steps = Math.max(12, Math.round(Math.abs(a1 - a0) * Math.max(rx, ry) * 0.7));
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (a1 - a0) * (i / steps);
    set(Math.round(cx + Math.cos(a) * rx), Math.round(cy + Math.sin(a) * ry), v);
  }
};
const arcThick = (cx, cy, rx, ry, a0, a1, v, t) => {
  const steps = Math.max(24, Math.round(Math.abs(a1 - a0) * Math.max(rx, ry) * 0.8));
  for (let i = 0; i <= steps; i++) {
    const a = a0 + (a1 - a0) * (i / steps);
    const x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * ry;
    for (let k = -t; k <= t; k++) set(Math.round(x + Math.cos(a) * k), Math.round(y + Math.sin(a) * k), v);
  }
};
const BAYER = [[0,8,2,10],[12,4,14,6],[3,11,1,9],[15,7,13,5]];
const bay = (x, y) => (BAYER[y & 3][x & 3] + 0.5) / 16;
const hash2 = (a, b, s = 0) => {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(s | 0, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
};

// ── 基础地表：3 色 Bayer 渐变 + 手绘簇点（解析式，无随机噪点，可重复） ──────
function ground(x0, o) {
  const f = o.freq || 0.05;
  for (let y = 0; y < H; y++) for (let x = 0; x < CW; x++) {
    const bx = x >> 2, by = y >> 2;   // 4×4 地形像素 = 8×8 屏幕像素的色块
    const n = Math.sin(bx * f * 4 + Math.sin(by * f * 5.2 + x0 * 0.09) * 2.1)
            + Math.sin(by * f * 4.6 + Math.sin(bx * f * 3.7) * 1.8);
    let v = o.mid;
    if (n > 0.55) v = o.hi;
    else if (n < -0.62) v = o.lo;
    const h = hash2(x, y, x0 + 9);
    if (h % 131 === 0) v = o.hi;
    else if (h % 173 === 0) v = o.lo;
    if (o.dot != null && h % 331 === 0) v = o.dot;
    set(x0 + x, y, v);
  }
  const n = o.speckN || 150;
  for (let i = 0; i < n; i++) {
    const x = hash2(i, 7, x0 + 11) % CW, y = 2 + hash2(i, 11, x0 + 13) % (H - 4);
    const cur = get(x0 + x, y);
    if (cur !== o.mid && cur !== o.lo) continue;
    if (o.speck === 'tuft') {
      set(x0 + x, y, o.hi); set(x0 + x, y - 1, o.hi);
      if (i % 3 === 0) set(x0 + x + 1, y + 1, o.lo);
    } else if (o.speck === 'pebble') {
      set(x0 + x, y, o.lo); set(x0 + x + 1, y, o.hi);
    } else {
      set(x0 + x, y, o.hi);
      if (i % 4 === 0) set(x0 + x, y - 1, o.mid);
    }
  }
}

// ── 复用 / 扩展现有绘制函数 ───────────────────────────────────────────────────
const MTN = { lit: 56, dark: 57, edge: 26, snow: 58, shadow: 26 };
const ICE = { lit: 58, dark: 56, edge: 35, snow: 54, shadow: 36 };

// 山峰：阶梯式三角形，左右受光不同，雪线与暗描边（保留原 mountains 的骨架，加层次）
function peak(x, base, h, half, c) {
  for (let dy = 0; dy < h; dy++) {
    const t = dy / Math.max(1, h - 1);
    const hw = Math.max(1, Math.round(half * Math.pow(1 - t, 1.28)));
    for (let dx = -hw; dx <= hw; dx++) {
      let v = dx < 0 ? c.lit : c.dark;
      if (dx === -hw || dx === hw) v = c.edge;
      if (dy > h * 0.78 && dy < h * 0.95) v = c.snow;
      set(x + dx, base - dy, v);
    }
  }
  for (let i = 0; i < 7; i++) set(x - half + 3 + i * Math.floor((half * 2) / 7), base + 1, c.shadow);
  for (let i = 0; i < 5; i++) set(x - half + 4 + i * 7, base + 2, c.edge);
}
function mountains(x0) {
  peak(x0 + 24, 66, 46, 22, MTN);
  peak(x0 + 56, 70, 28, 15, MTN);
  peak(x0 + 8, 74, 20, 11, MTN);
}

// 湖：岸边草、深浅三层水、波光（保留原 lake 的分层，改为中心可调）
function lake(x0, cx, cy, rx, ry, bank = 3) {
  ellipse(x0 + cx, cy, rx + 2, ry + 1, bank, true);
  ellipse(x0 + cx, cy, rx, ry, 44, true);
  ellipse(x0 + cx, cy, rx - 5, ry - 3, 45, true);
  ellipse(x0 + cx, cy, Math.max(2, rx - 13), Math.max(1, ry - 6), 46, true);
  const n = Math.max(3, Math.round(rx / 7));
  for (let i = 0; i < n; i++) {
    const px = x0 + cx - rx + 6 + Math.round((i * (rx * 2 - 12)) / n);
    const py = cy - Math.round(ry * 0.5) + (i % 3) * 3;
    set(px, py, 47);
    if (i % 2) set(px + 1, py, 47);
    if (i % 4 === 1) set(px - 1, py + 1, 47);
  }
  ellipse(x0 + cx, cy - ry + 1, Math.max(2, rx - 8), 1, 47, true);
}

// 峡谷：横向深谷，四层岩壁 + 上下崖沿（扩展原 canyon）
function canyonBand(x0, yTop, h) {
  rect(x0, yTop, CW, h, 26);
  rect(x0, yTop + 3, CW, h - 6, 29);
  rect(x0, yTop + 7, CW, h - 14, 30);
  for (let y = yTop + 5; y < yTop + h - 4; y += 6) hline(x0 + 6, x0 + CW - 7, y, 28);
  hline(x0, x0 + CW - 1, yTop - 1, 23);
  hline(x0, x0 + CW - 1, yTop, 25);
  hline(x0, x0 + CW - 1, yTop + h - 1, 23);
  hline(x0, x0 + CW - 1, yTop + h, 24);
}

// 漩涡：三层同心 + 螺旋臂（扩展原 vortex，换成可辨的旋臂纹理）
function vortexShape(cx, cy, r) {
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    const d = Math.hypot(x, y), a = Math.atan2(y, x);
    if (d > r) continue;
    if (d < r * 0.14) { set(cx + x, cy + y, 61); continue; }
    const spiral = Math.sin(a * 3 + d * 0.5);
    const bandI = Math.floor(d / 4.5) % 2;
    let v = spiral > 0 ? (bandI ? 62 : 55) : (bandI ? 63 : 62);
    if (d > r - 2) v = 32;
    if (d > r * 0.9 && d < r - 2) v = 36;
    set(cx + x, cy + y, v);
  }
}

// 浮石台：顶面 + 侧壁 + 底部锥（扩展原 slabs）
function slab(x, y, w) {
  // 顶面草皮
  rect(x, y, w, 3, 0);
  rect(x + 3, y, w - 6, 2, 1);
  // 岩体
  rect(x, y + 3, w, 5, 23);
  rect(x + 2, y + 8, w - 4, 4, 24);
  // 底部锥（悬空）
  for (let i = 0; i < 5; i++) rect(x + 3 + i * 2, y + 12 + i, Math.max(1, w - 6 - i * 4), 1, 26);
  hline(x + 1, x + w - 2, y + 3, 20);
  hline(x + 3, x + w - 4, y + 8, 26);
  hline(x + 2, x + w - 3, y - 1, 2);
}
function slabs(x0) {
  slab(x0 + 16, 28, 42);
  slab(x0 + 88, 34, 32);
  slab(x0 + 44, 96, 44);
}

// 雪丘：三层白/灰（扩展原 snow）
function snowMound(cx, cy, rx, ry) {
  ellipse(cx, cy, rx, ry, 56, true);
  ellipse(cx, cy - 1, rx - 3, ry - 2, 58, true);
  ellipse(cx, cy - 3, Math.max(2, rx - 9), Math.max(1, ry - 5), 54, true);
  hline(cx - rx + 3, cx + rx - 4, cy + ry - 1, 35);
}

// ── 新增手绘元素 ─────────────────────────────────────────────────────────────
function treeDot(x, y) {
  rect(x - 2, y - 3, 5, 4, 4);
  rect(x - 1, y - 4, 3, 2, 2);
  set(x - 2, y - 2, 6);
  set(x + 1, y - 3, 7);
  rect(x, y + 1, 1, 2, 38);
}
function riverBand(x0, y, cx, half) {
  for (let dx = -half; dx <= half; dx++) {
    const ax = Math.abs(dx);
    let v = 46;
    if (ax >= half - 1) v = 3;
    else if (ax >= half - 4) v = 44;
    else if (ax >= half - 7) v = 45;
    set(x0 + Math.round(cx) + dx, y, v);
  }
}
function column(x, baseY, w, h) {
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) {
    let v = dx === 0 ? 22 : dx === 1 ? 23 : dx === w - 1 ? 26 : 21;
    if (dx === Math.floor(w / 2)) v = 20;
    set(x + dx, baseY - dy, v);
  }
  hline(x - 4, x + w + 4, baseY + 1, 26);
  rect(x, baseY - h, Math.max(2, Math.floor(w / 2)), 1, 9);
  set(x + 1, baseY - h + 1, 12);
  set(x + Math.floor(w / 2), baseY - h + 1, 26);
}
function sunDisc(cx, cy, r) {
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
    const d = Math.hypot(x, y);
    if (d > r) continue;
    set(cx + x, cy + y, d > r - 2 ? 59 : d > r - 4 ? 52 : 54);
  }
  for (let a = 0; a < 12; a++) {
    const an = (a * Math.PI) / 6;
    for (let k = r + 2; k < r + 7; k++) set(cx + Math.round(Math.cos(an) * k), cy + Math.round(Math.sin(an) * k), 59);
  }
  set(cx - 2, cy - 2, 58);
  set(cx - 1, cy - 2, 58);
}
function pillar(x, baseY, w, h) {
  for (let dy = 0; dy < h; dy++) for (let dx = 0; dx < w; dx++) {
    let v = dx === 0 ? 26 : dx === 1 ? 18 : dx === w - 1 ? 20 : 15;
    if (dx === w - 2) v = 16;
    set(x + dx, baseY - dy, v);
  }
  rect(x - 2, baseY - h - 2, w + 4, 3, 17);
  frame(x - 2, baseY - h - 2, w + 4, 3, 19);
  for (let k = 8; k < h; k += 12) hline(x + 1, x + w - 2, baseY - k, 16);
  hline(x - 4, x + w + 4, baseY + 1, 26);
}
function crystal3(x, y) {
  rect(x - 2, y - 6, 3, 7, 63);
  rect(x + 1, y - 4, 2, 5, 62);
  set(x - 1, y - 7, 55); set(x + 2, y - 5, 55);
  hline(x - 3, x + 4, y + 1, 61);
}
function vertBridge(cx, yTop, yBot, w) {
  const x0b = cx - Math.floor(w / 2);
  for (let y = yTop; y <= yBot; y++) {
    rect(x0b, y, w, 1, y % 3 === 0 ? 38 : 40);
    set(x0b, y, 52);
    set(x0b + w - 1, y, 52);
    if (y % 5 === 0) hline(x0b + 1, x0b + w - 2, y, 26);
  }
  vline(x0b - 4, yTop, yBot, 54);
  vline(x0b + w + 3, yTop, yBot, 54);
  for (let y = yTop; y <= yBot; y += 6) {
    set(x0b - 4, y, 52); set(x0b - 5, y, 52);
    set(x0b + w + 3, y, 52); set(x0b + w + 4, y, 52);
  }
  rect(x0b + 2, yTop - 2, 3, 4, 26);
  rect(x0b + 2, yBot - 1, 3, 4, 26);
}
function lavaBand(x1, y1, x2, y2, w) {
  band(x1, y1, x2, y2, w, 53);
  band(x1, y1, x2, y2, Math.max(1, w - 3), 52);
  band(x1, y1, x2, y2, Math.max(1, w - 5), 59);
  for (let i = 0; i < 6; i++) {
    const t = (i + 0.5) / 6;
    set(Math.round(x1 + (x2 - x1) * t), Math.round(y1 + (y2 - y1) * t) - 2, 60);
  }
}
function discBrush(x, y, r, v) {
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
    if (dx * dx + dy * dy <= r * r + r) set(x + dx, y + dy, v);
  }
}
// 熔岩流：暗褐外缘 → 暗红 → 亮金 → 高光，圆笔刷保证折线处平滑
function lavaStroke(pts, r) {
  for (const layer of [[r + 1, 53], [r, 52], [Math.max(1, r - 1), 59], [0, 52]]) {
    const rr = layer[0], v = layer[1];
    for (let i = 0; i < pts.length - 1; i++) {
      const x1 = pts[i][0], y1 = pts[i][1], x2 = pts[i + 1][0], y2 = pts[i + 1][1];
      const n = Math.max(2, Math.round(Math.hypot(x2 - x1, y2 - y1)));
      for (let s = 0; s <= n; s++) {
        const t = s / n;
        discBrush(Math.round(x1 + (x2 - x1) * t), Math.round(y1 + (y2 - y1) * t), rr, v);
      }
    }
  }
  for (let i = 0; i < 8; i++) {
    const k = Math.floor(i * (pts.length - 1) / 8);
    const p = pts[k];
    set(p[0] + (i % 3) - 1, p[1] - 2, 59);
  }
}
function volcanoCone(cx, base, h, half) {
  for (let dy = 0; dy < h; dy++) {
    const t = dy / h;
    const hw = Math.max(2, Math.round(half * Math.pow(1 - t, 1.15)));
    for (let dx = -hw; dx <= hw; dx++) {
      let v = dx < 0 ? 31 : 29;
      if (dx > hw * 0.55) v = 28;
      if (dx === -hw || dx === hw) v = 56;
      set(cx + dx, base - dy, v);
    }
    if (dy % 7 === 0 && hw > 5) { set(cx - hw + 2, base - dy, 56); set(cx + hw - 2, base - dy, 56); }
  }
  const rimY = base - h + 3;
  ellipse(cx, rimY, 15, 6, 61, true);
  ellipse(cx, rimY, 11, 4, 60, true);
  ellipse(cx, rimY, 6, 2, 53, true);
  set(cx, rimY, 52);
  arc(cx, rimY, 16, 7, Math.PI, Math.PI * 2, 56);
}
function obsidian(x, baseY) {
  for (let dy = 0; dy < 26; dy++) {
    const w = 3 + Math.floor(dy / 9);
    for (let dx = -w; dx <= w; dx++) set(x + dx, baseY - dy, dx < 0 ? 30 : 26);
  }
  set(x, baseY - 26, 57);
  hline(x - 5, x + 5, baseY + 1, 28);
}
function sakura(x, baseY, r) {
  rect(x - 1, baseY - 22, 3, 22, 38);
  rect(x - 1, baseY - 22, 1, 22, 41);
  seg(x, baseY - 16, x - r, baseY - 26, 40);
  seg(x, baseY - 18, x + Math.round(r * 0.9), baseY - 28, 40);
  const cy = baseY - 34;
  const puffs = [[-r * 0.55, 2, r * 0.6], [r * 0.5, 0, r * 0.55], [0, -r * 0.45, r * 0.65], [0, r * 0.1, r * 0.7]];
  for (const p of puffs) ellipse(x + p[0], cy + p[1], p[2], p[2] * 0.8, 16, true);
  for (const p of puffs) ellipse(x + p[0], cy + p[1] - 1, p[2] - 2, p[2] * 0.8 - 2, 17, true);
  for (const p of puffs) ellipse(x + p[0] - 1, cy + p[1] - 2, p[2] * 0.32, p[2] * 0.24, 54, true);
  for (let i = 0; i < 7; i++) set(x - r + 3 + i * 4, cy + 6 + (i % 3), 54);
}
function lantern(x, y) {
  rect(x - 5, y + 10, 11, 2, 56);
  rect(x - 3, y + 8, 7, 2, 57);
  rect(x - 4, y + 2, 9, 6, 54);
  rect(x - 2, y + 3, 5, 4, 52);
  set(x, y + 4, 58);
  rect(x - 1, y - 1, 3, 3, 56);
}
function saltSpire(x, baseY, w, h) {
  for (let dy = 0; dy < h; dy++) {
    const hw = Math.max(0, Math.round(w * (1 - dy / h)));
    for (let dx = -hw; dx <= hw; dx++) set(x + dx, baseY - dy, dx < 0 ? 58 : 56);
    if (hw > 0) set(x, baseY - dy, 54);
  }
  hline(x - w - 2, x + w + 2, baseY + 1, 12);
}
function bigShroom(x, baseY, r) {
  rect(x - 3, baseY - 24, 7, 24, 54);
  rect(x - 3, baseY - 24, 2, 24, 11);
  const cy = baseY - 30;
  for (let y = -r; y <= r * 0.5; y++) for (let k = -r; k <= r; k++) {
    const d = (k * k) / (r * r) + (y * y) / (r * r * 0.55);
    if (d > 1) continue;
    let v = 53;
    if (d > 0.8) v = 55;
    if (y > r * 0.22) v = 38;
    set(x + k, cy + y, v);
  }
  for (let i = 0; i < 4; i++) set(x - r + 3 + i * 5, cy - 4 + (i % 2) * 3, 54);
  hline(x - r - 1, x + r + 1, cy + Math.round(r * 0.5) + 1, 55);
}
function bambooStalk(x, baseY, h) {
  for (let y = baseY; y > baseY - h; y--) {
    const k = baseY - y, seg = k % 11;
    set(x, y, 2);
    set(x + 1, y, 4);
    if (h > 36) set(x + 2, y, 7);
    if (seg === 0) { set(x - 1, y, 7); set(x + 2, y, 7); }
    if (seg === 4) { set(x + 3, y, 5); set(x + 4, y - 1, 5); }
    if (seg === 7) { set(x - 2, y, 5); set(x - 3, y - 1, 5); }
  }
  hline(x - 3, x + 3, baseY + 1, 7);
}
function iceSpire(x, baseY, w, h) {
  for (let dy = 0; dy < h; dy++) {
    const hw = Math.max(0, Math.round(w * (1 - dy / h)));
    for (let dx = -hw; dx <= hw; dx++) set(x + dx, baseY - dy, dx < 0 ? 58 : 35);
    if (hw > 0) set(x, baseY - dy, 56);
  }
  hline(x - w - 3, x + w + 3, baseY + 1, 36);
}
function ruinBlock(x, y, w, h) {
  rect(x, y, w, h, 22);
  frame(x, y, w, h, 20);
  for (let j = 4; j < h - 2; j += 4) hline(x + 2, x + w - 3, y + j, 24);
  for (let i = 5; i < w - 3; i += 7) vline(x + i, y + 3, y + h - 3, 24);
  for (let i = 0; i < w; i += 5) rect(x + i, y - 2, 4, 2, 22);
  seg(x + 2, y + h - 2, x + w - 4, y + h + 4, 20);
  set(x + 1, y + 1, 56);
}
function tower(x, y, w, h) {
  rect(x, y, w, h, 24);
  frame(x, y, w, h, 20);
  for (let j = 6; j < h - 4; j += 8) {
    for (let i = 4; i < w - 4; i += 6) rect(x + i, y + j, 3, 4, 26);
  }
  rect(x - 2, y - 3, w + 4, 3, 22);
  frame(x - 2, y - 3, w + 4, 3, 20);
  for (let i = 0; i < w + 4; i += 4) set(x - 2 + i, y - 4, 24);
}
function fountain(cx, cy, rx, ry) {
  ellipse(cx, cy, rx + 2, ry + 1, 56, true);
  ellipse(cx, cy, rx, ry, 57, true);
  ellipse(cx, cy, rx - 4, ry - 2, 47, true);
  ellipse(cx, cy, 3, 2, 51, true);
  set(cx, cy - ry - 2, 58);
}
function coralFan(x, y, r) {
  for (let a = -1.1; a <= 1.1; a += 0.28) {
    const ex = x + Math.round(Math.sin(a) * r), ey = y - Math.round(Math.cos(a) * r);
    seg(x, y, ex, ey, 55);
    set(ex, ey, 54);
    if (Math.abs(a) > 0.5) set(ex + 1, ey + 1, 52);
  }
  hline(x - 2, x + 2, y + 1, 53);
}
function cloudBank(cx, cy, rx, ry) {
  const parts = [[-0.62, 0.08, 0.42, 0.5], [0.6, 0.06, 0.4, 0.46], [0, 0, 0.62, 0.6], [-0.3, -0.42, 0.34, 0.42], [0.28, -0.36, 0.3, 0.36]];
  for (const p of parts) ellipse(cx + rx * p[0], cy + ry * (p[1] + 0.22), rx * p[2], ry * p[3], 17, true);
  for (const p of parts) ellipse(cx + rx * p[0], cy + ry * p[1], rx * p[2], ry * p[3], 54, true);
  for (const p of parts) ellipse(cx + rx * p[0] - rx * 0.08, cy + ry * p[1] - ry * 0.16, rx * p[2] * 0.68, ry * p[3] * 0.5, 58, true);
}
function skyIsland(cx, cy, w) {
  ellipse(cx, cy, w, 5, 0, true);
  ellipse(cx, cy - 1, w - 4, 3, 1, true);
  for (let d = 0; d < w * 0.95; d++) {
    const hw = Math.max(0, Math.round(w * (1 - d / (w * 0.95))));
    for (let dx = -hw; dx <= hw; dx++) set(cx + dx, cy + d, dx < 0 ? 56 : 57);
    if (hw > 0) set(cx, cy + d, 35);
  }
  hline(cx - w, cx + w, cy + 1, 24);
}

// ── 18 章主题 ────────────────────────────────────────────────────────────────
const CHAPTERS = [
  {
    key: 'meadow', name: '草原河湾',
    landmarks: ['左侧雪峰群', '纵向蜿蜒河', '左下湖湾', '河岸树林'],
    draw(x0) {
      mountains(x0);
      for (let y = 0; y < H; y++) {
        const cx = 104 + Math.sin(y * 0.035 + 0.4) * 16 + Math.sin(y * 0.013) * 8;
        riverBand(x0, y, cx, 11);
        if (y % 9 === 0) { set(x0 + Math.round(cx) - 4, y, 47); set(x0 + Math.round(cx) - 3, y, 47); }
        if (y % 14 === 5) { set(x0 + Math.round(cx) + 2, y, 47); set(x0 + Math.round(cx) + 3, y, 47); }
      }
      lake(x0, 36, 106, 26, 12);
      [[18, 78], [26, 72], [34, 82], [120, 34], [128, 40], [136, 32], [112, 118], [122, 122]]
        .forEach(([x, y]) => treeDot(x0 + x, y));
      hline(x0 + 2, x0 + 60, 92, 6);
    }
  },
  {
    key: 'dune', name: '沙丘遗迹',
    landmarks: ['四道流动沙脊', '断裂石柱阵', '半埋日轮', '遗落地砖'],
    draw(x0) {
      for (let k = 0; k < 4; k++) {
        const baseY = 20 + k * 28;
        for (let x = 0; x < CW; x++) {
          const y = Math.round(baseY + Math.sin(x * 0.041 + k * 2.1) * 8 + Math.cos(x * 0.014 + k) * 4);
          set(x0 + x, y - 1, 8);
          set(x0 + x, y, 12);
          set(x0 + x, y + 1, 11);
          if ((x + k * 7) % 11 === 0) set(x0 + x, y - 2, 10);
        }
      }
      column(x0 + 18, 92, 7, 40);
      column(x0 + 48, 104, 8, 26);
      column(x0 + 100, 96, 7, 32);
      column(x0 + 128, 108, 6, 20);
      sunDisc(x0 + 74, 106, 14);
      for (let i = 0; i < 6; i++) hline(x0 + 8 + i, x0 + 42, 62 + i, 12);
      hline(x0 + 60, x0 + 104, 40, 10);
    }
  },
  {
    key: 'dusk', name: '暮色石林',
    landmarks: ['石柱林（8 根）', '暮色天幕+星点', '石林湖', '柱底紫晶'],
    draw(x0) {
      for (let y = 0; y < 40; y++) {
        hline(x0, x0 + CW - 1, y, y < 10 ? 14 : y < 22 ? 16 : 18);
        if (y % 6 === 2) for (let x = (y * 11) % 19; x < CW; x += 27) set(x0 + x, y, 58);
      }
      [[10, 7, 76], [24, 6, 54], [38, 9, 90], [56, 7, 66], [72, 10, 100], [90, 7, 74], [108, 8, 58], [130, 7, 40]]
        .forEach(([x, w, h]) => pillar(x0 + x, 124, w, h));
      lake(x0, 74, 104, 28, 8);
      crystal3(x0 + 64, 112);
      crystal3(x0 + 34, 92);
      crystal3(x0 + 112, 96);
    }
  },
  {
    key: 'hollow', name: '空洞峡谷',
    landmarks: ['横向深谷', '跨谷木桥', '上下台地', '谷底暗河'],
    draw(x0) {
      // 峡谷：四层谷壁 + 崖沿高光（只画谷带，保留台地纹理）
      rect(x0, 44, CW, 44, 26);
      rect(x0, 47, CW, 38, 29);
      rect(x0, 51, CW, 30, 30);
      for (let y = 44; y < 88; y++) {
        const step = (y - 44) % 6;
        set(x0 + 6 + (step === 0 ? 1 : 0), y, 28);
        set(x0 + CW - 8 - (step === 0 ? 1 : 0), y, 28);
        if (step === 2) { set(x0 + 12, y, 25); set(x0 + CW - 13, y, 25); }
      }
      hline(x0, x0 + CW - 1, 42, 23);
      hline(x0, x0 + CW - 1, 43, 21);
      hline(x0, x0 + CW - 1, 88, 23);
      hline(x0, x0 + CW - 1, 89, 21);
      // 谷底暗河
      for (let x = 0; x < CW; x++) {
        const y = 76 + Math.round(Math.sin(x * 0.05) * 2);
        set(x0 + x, y, 32);
        set(x0 + x, y + 1, 36);
      }
      // 跨谷木桥
      vertBridge(x0 + 68, 38, 94, 16);
      // 谷壁落石
      for (let i = 0; i < 10; i++) {
        const x = 10 + (i * 37) % 120, y = 50 + (i * 23) % 32;
        set(x0 + x, y, 26); set(x0 + x + 1, y, 24);
      }
    }
  },
  {
    key: 'abyss', name: '深渊漩涡',
    landmarks: ['巨型漩涡', '悬空石环', '漂浮灯火', '星屑'],
    draw(x0) {
      vortexShape(x0 + 78, 64, 42);
      arc(x0 + 78, 64, 58, 42, Math.PI * 1.06, Math.PI * 1.94, 30);
      arc(x0 + 78, 64, 52, 37, Math.PI * 1.12, Math.PI * 1.88, 24);
      arc(x0 + 78, 64, 58, 42, Math.PI * 0.06, Math.PI * 0.94, 30);
      [[18, 22], [126, 36], [22, 110], [118, 106]].forEach(([x, y]) => {
        ellipse(x0 + x, y, 3, 2, 52, true);
        set(x0 + x, y - 1, 58);
      });
      for (let i = 0; i < 44; i++) set(x0 + hash2(i, 4, 21) % CW, hash2(i, 8, 23) % H, i % 5 === 0 ? 52 : 58);
    }
  },
  {
    key: 'star', name: '星桥浮石',
    landmarks: ['三块浮石台', '斜跨星桥', '星云团', '星屑'],
    draw(x0) {
      // 星云：稀疏星尘 + 两道弧
      for (let i = 0; i < 46; i++) {
        const a = i * 0.62, r = 26 + (i % 6) * 7;
        set(x0 + 72 + Math.round(Math.cos(a) * r), 62 + Math.round(Math.sin(a) * r * 0.55), i % 3 ? 62 : 55);
      }
      arc(x0 + 72, 62, 46, 26, Math.PI * 0.15, Math.PI * 0.85, 63);
      arc(x0 + 72, 62, 52, 30, Math.PI * 1.1, Math.PI * 1.9, 63);
      // 浮石台
      slab(x0 + 12, 26, 46);
      slab(x0 + 94, 28, 34);
      slab(x0 + 42, 100, 48);
      // 星桥（斜跨，带桥板与扶手）
      const bx1 = x0 + 26, by1 = 44, bx2 = x0 + 118, by2 = 74;
      band(bx1, by1, bx2, by2, 7, 38);
      band(bx1, by1, bx2, by2, 5, 52);
      band(bx1, by1, bx2, by2, 3, 54);
      for (let i = 0; i <= 22; i++) {
        const t = i / 22;
        const px = Math.round(bx1 + (bx2 - bx1) * t), py = Math.round(by1 + (by2 - by1) * t);
        if (i % 2 === 0) { set(px, py - 3, 58); set(px, py + 2, 26); }
        if (i % 5 === 0) { set(px, py - 4, 52); set(px, py + 3, 52); }
      }
      // 星点（避开桥与浮石）
      for (let i = 0; i < 44; i++) {
        const x = hash2(i, 6, 71) % CW, y = hash2(i, 9, 73) % H;
        if (Math.abs(y - (44 + (x - 26) * 0.32)) < 10) continue;
        set(x0 + x, y, i % 6 === 0 ? 52 : 58);
      }
    }
  },
  {
    key: 'snow', name: '雪原断桥',
    landmarks: ['雪丘群', '冻湖', '断裂木桥', '枯树'],
    draw(x0) {
      // 雪丘（3 处，层叠轮廓）
      snowMound(x0 + 30, 40, 30, 10);
      snowMound(x0 + 118, 26, 26, 9);
      snowMound(x0 + 44, 112, 28, 9);
      // 雪原短脊（不密，带缺口）
      for (let i = 0; i < 5; i++) {
        const by = 10 + i * 24;
        for (let x = 0; x < CW; x++) {
          const y = Math.round(by + Math.sin(x * 0.03 + i * 1.3) * 2.5);
          if (Math.sin(x * 0.07 + i) > 0.25) set(x0 + x, y, 57);
          if (Math.sin(x * 0.05 + i * 2) > 0.7) set(x0 + x, y + 1, 56);
        }
      }
      // 冻湖
      ellipse(x0 + 72, 78, 40, 16, 35, true);
      ellipse(x0 + 72, 78, 34, 13, 47, true);
      ellipse(x0 + 72, 78, 20, 8, 48, true);
      // 冰裂纹：短折线，不横穿
      for (let i = 0; i < 5; i++) {
        let x = 48 + i * 11, y = 70 + (i % 3) * 4;
        for (let s = 0; s < 4; s++) { set(x0 + x, y, 58); x += 2; y += (s % 2) ? 2 : 1; }
      }
      // 断桥（跨湖，中段断开）
      vertBridge(x0 + 72, 0, 44, 14);
      vertBridge(x0 + 72, 104, 127, 14);
      for (let i = 0; i < 9; i++) set(x0 + 68 + i, 45 + i, 54);
      for (let i = 0; i < 9; i++) set(x0 + 80 - i, 103 - i, 54);
      // 枯树
      [[20, 100], [128, 44], [44, 120], [104, 30]].forEach(([x, y]) => {
        rect(x0 + x, y - 20, 2, 20, 42);
        rect(x0 + x, y - 20, 1, 20, 38);
        seg(x0 + x, y - 16, x0 + x - 6, y - 24, 42);
        seg(x0 + x + 1, y - 18, x0 + x + 7, y - 26, 42);
        seg(x0 + x, y - 10, x0 + x - 4, y - 14, 42);
      });
    }
  },
  {
    key: 'volcano', name: '火山熔岩',
    landmarks: ['火山锥+火山口', '两股熔岩河', '烟柱', '黑曜石柱'],
    draw(x0) {
      volcanoCone(x0 + 46, 118, 80, 46);
      lavaStroke([[x0 + 46, 42], [x0 + 53, 50], [x0 + 58, 60], [x0 + 56, 70], [x0 + 48, 78], [x0 + 38, 86], [x0 + 26, 94], [x0 + 14, 100]], 3);
      lavaStroke([[x0 + 56, 70], [x0 + 68, 78], [x0 + 84, 86], [x0 + 102, 94], [x0 + 122, 102]], 2);
      lavaStroke([[x0 + 46, 42], [x0 + 38, 52], [x0 + 34, 62], [x0 + 28, 74], [x0 + 18, 84], [x0 + 8, 92]], 2);
      for (let y = 32; y >= 0; y--) {
        const t = (32 - y) / 32;
        const w = 1 + t * 7;
        const cx2 = 46 + Math.sin(y * 0.3) * 3;
        for (let dx = -Math.round(w); dx <= Math.round(w); dx += 2) {
          if ((y + dx + 99) % 3 === 0) set(x0 + Math.round(cx2) + dx, y, 22);
        }
      }
      obsidian(x0 + 14, 112);
      obsidian(x0 + 128, 102);
    }
  },
  {
    key: 'sakura', name: '樱花林',
    landmarks: ['五株樱树', '花瓣溪', '石灯笼', '落瓣地'],
    draw(x0) {
      for (let x = 0; x < CW; x++) {
        const y = 112 - x * 0.62 + Math.sin(x * 0.09) * 6;
        for (let dy = -5; dy <= 5; dy++) {
          const v = Math.abs(dy) >= 4 ? 3 : Math.abs(dy) >= 2 ? 44 : 46;
          set(x0 + x, Math.round(y) + dy, v);
        }
      }
      [[24, 104, 12], [50, 70, 10], [92, 116, 13], [118, 60, 11], [136, 96, 9]]
        .forEach(([x, y, r]) => sakura(x0 + x, y, r));
      for (let i = 0; i < 64; i++) {
        const x = hash2(i, 3, 41) % CW, y = hash2(i, 9, 43) % H;
        if (get(x0 + x, y) === 1 || get(x0 + x, y) === 2) set(x0 + x, y, 17);
      }
      lantern(x0 + 74, 86);
    }
  },
  {
    key: 'salt', name: '盐湖',
    landmarks: ['镜面盐湖', '盐岛', '盐晶柱', '盐壳龟裂'],
    draw(x0) {
      // 盐壳龟裂（避开湖面）
      for (let k = 0; k < 7; k++) {
        let x = 6 + k * 20, y = 8 + (k % 3) * 30;
        for (let s = 0; s < 14; s++) {
          if (Math.hypot(x - 62, y - 78) > 56) set(x0 + x, y, 12);
          x += 2; y += (s % 2) ? 2 : 1;
        }
      }
      // 盐湖：盐岸 → 浅水 → 深处
      ellipse(x0 + 62, 78, 50, 24, 58, true);
      ellipse(x0 + 62, 78, 45, 20, 46, true);
      ellipse(x0 + 62, 78, 34, 14, 35, true);
      ellipse(x0 + 62, 74, 22, 7, 47, true);
      ellipse(x0 + 46, 88, 8, 4, 54, true);
      ellipse(x0 + 82, 70, 6, 3, 54, true);
      for (let i = 0; i < 5; i++) { set(x0 + 44 + i * 8, 84 - (i % 2) * 3, 58); set(x0 + 45 + i * 8, 84 - (i % 2) * 3, 58); }
      // 盐晶柱
      saltSpire(x0 + 118, 108, 5, 36);
      saltSpire(x0 + 130, 116, 4, 22);
      saltSpire(x0 + 20, 40, 4, 24);
      saltSpire(x0 + 8, 96, 3, 18);
      // 盐滩纹理
      for (let y = 8; y < H; y += 13) hline(x0 + 4, x0 + 139, y, 11);
    }
  },
  {
    key: 'shroom', name: '蘑菇林',
    landmarks: ['三株巨菇', '荧光溪', '孢子雾', '小菇群'],
    draw(x0) {
      bigShroom(x0 + 32, 104, 17);
      bigShroom(x0 + 88, 56, 13);
      bigShroom(x0 + 116, 112, 10);
      bigShroom(x0 + 16, 40, 8);
      for (let y = 0; y < H; y++) {
        const cx = 66 + Math.sin(y * 0.06) * 10;
        for (let dx = -4; dx <= 4; dx++) set(x0 + Math.round(cx) + dx, y, Math.abs(dx) >= 3 ? 32 : 46);
        if (y % 9 === 0) set(x0 + Math.round(cx), y, 58);
      }
      [[20, 76], [24, 82], [110, 88], [118, 94], [50, 30], [96, 100]]
        .forEach(([x, y]) => { rect(x0 + x, y, 3, 5, 54); rect(x0 + x - 2, y - 2, 7, 3, 53); });
      for (let i = 0; i < 52; i++) {
        const x = hash2(i, 5, 61) % CW, y = hash2(i, 11, 63) % H;
        if (get(x0 + x, y) === 4 || get(x0 + x, y) === 5) set(x0 + x, y, 17);
      }
    }
  },
  {
    key: 'glacier', name: '冰川',
    landmarks: ['阶梯冰川舌', '冰洞', '冰裂隙', '冰塔'],
    draw(x0) {
      // 冰舌：弯曲的阶梯层叠
      for (let y = 2; y < 118; y += 5) {
        const cx = 6 + y * 0.44 + Math.sin(y * 0.055) * 8;
        const w = Math.max(6, Math.min(26 + y * 0.24 + Math.round(Math.sin(y * 0.31) * 5), CW - cx - 4));
        rect(x0 + Math.round(cx), y, Math.round(w), 4, 58);
        hline(x0 + Math.round(cx), x0 + Math.round(cx + w) - 1, y, 35);
        hline(x0 + Math.round(cx), x0 + Math.round(cx + w) - 1, y + 4, 56);
        for (let i = 0; i < w - 3; i += 6) set(x0 + Math.round(cx) + i, y + 3, 56);
        if (y % 15 === 0) vline(x0 + Math.round(cx) + 3, y, y + 4, 35);
        if (y % 20 === 10) { set(x0 + Math.round(cx + w) - 2, y + 1, 35); set(x0 + Math.round(cx + w) - 3, y + 1, 35); }
      }
      // 冰洞
      ellipse(x0 + 100, 86, 20, 13, 47, true);
      ellipse(x0 + 100, 86, 15, 9, 51, true);
      ellipse(x0 + 100, 90, 8, 5, 48, true);
      ellipse(x0 + 100, 92, 4, 3, 61, true);
      arc(x0 + 100, 86, 21, 14, Math.PI * 0.15, Math.PI * 0.85, 56);
      // 裂隙
      for (let k = 0; k < 4; k++) {
        let x = 16 + k * 32, y = 100 + (k % 2) * 10;
        for (let s = 0; s < 10; s++) { set(x0 + x, y, 32); set(x0 + x, y + 1, 36); x += s % 3 ? 2 : 1; y += 2; }
      }
      iceSpire(x0 + 20, 122, 6, 30);
      iceSpire(x0 + 124, 120, 5, 24);
    }
  },
  {
    key: 'bamboo', name: '竹海',
    landmarks: ['十四株竹林', '竹间溪涧', '石阶', '竹叶地'],
    draw(x0) {
      for (let y = 0; y < H; y++) {
        const cx = 104 + Math.sin(y * 0.03 + 1) * 14;
        for (let dx = -6; dx <= 6; dx++) set(x0 + Math.round(cx) + dx, y, Math.abs(dx) >= 5 ? 3 : Math.abs(dx) >= 3 ? 44 : 45);
        if (y % 12 === 0) set(x0 + Math.round(cx) - 2, y, 47);
      }
      [[10, 120, 52], [15, 100, 40], [22, 124, 60], [38, 118, 48], [43, 96, 34],
       [56, 124, 64], [62, 104, 42], [80, 120, 56], [86, 98, 38], [96, 124, 60],
       [116, 118, 50], [122, 96, 36], [132, 122, 58], [138, 104, 44]]
        .forEach(([x, b, h]) => bambooStalk(x0 + x, b, h));
      for (let k = 0; k < 6; k++) rect(x0 + 14 + k * 7, 76 - k * 5, 10, 4, k % 2 ? 57 : 56);
    }
  },
  {
    key: 'ruins', name: '废都',
    landmarks: ['十字街道', '残破街区', '高塔', '干涸喷泉'],
    draw(x0) {
      // 石板街道（十字 + 边街）
      rect(x0, 56, CW, 10, 24);
      rect(x0 + 1, 57, CW - 2, 8, 23);
      rect(x0, 108, CW, 8, 24);
      rect(x0 + 1, 109, CW - 2, 6, 23);
      rect(x0 + 30, 0, 9, H, 24);
      rect(x0 + 31, 0, 7, H, 23);
      rect(x0 + 100, 0, 9, H, 24);
      rect(x0 + 101, 0, 7, H, 23);
      for (let x = 4; x < CW; x += 8) { vline(x0 + x, 57, 64, 20); vline(x0 + x, 109, 115, 20); }
      // 残破街区
      ruinBlock(x0 + 6, 20, 20, 30);
      ruinBlock(x0 + 46, 16, 26, 36);
      ruinBlock(x0 + 114, 24, 22, 26);
      ruinBlock(x0 + 10, 72, 16, 26);
      ruinBlock(x0 + 114, 74, 22, 26);
      ruinBlock(x0 + 44, 120, 22, 7);
      // 高塔（顶部残破）
      tower(x0 + 64, 18, 24, 64);
      rect(x0 + 66, 12, 6, 6, 22);
      rect(x0 + 76, 10, 8, 8, 20);
      // 干涸喷泉
      fountain(x0 + 74, 86, 12, 6);
      // 碎石堆
      for (let i = 0; i < 40; i++) {
        const x = hash2(i, 2, 31) % CW, y = hash2(i, 7, 33) % H;
        if (get(x0 + x, y) === 22 || get(x0 + x, y) === 21) {
          set(x0 + x, y, 56);
          if (i % 3 === 0) set(x0 + x + 1, y, 57);
        }
      }
    }
  },
  {
    key: 'swamp', name: '沼泽',
    landmarks: ['三条水道', '枯树群', '浮萍', '泥雾'],
    draw(x0) {
      for (const [cy, sd] of [[32, 1.2], [68, 2.6], [104, 4.0]]) {
        for (let x = 0; x < CW; x++) {
          const y = cy + Math.sin(x * 0.05 + sd) * 8 + Math.sin(x * 0.017 + sd * 2) * 5;
          for (let dy = -7; dy <= 7; dy++) {
            const v = Math.abs(dy) > 6 ? 40 : Math.abs(dy) > 4 ? 51 : Math.abs(dy) <= 1 ? 32 : 49;
            set(x0 + x, Math.round(y) + dy, v);
          }
          if ((x + sd * 10) % 23 < 2) set(x0 + x, Math.round(y) - 2, 51);
        }
      }
      [[22, 86], [56, 50], [96, 88], [124, 56], [78, 22]]
        .forEach(([x, y]) => {
          rect(x0 + x, y - 24, 2, 24, 42);
          rect(x0 + x, y - 24, 1, 24, 38);
          seg(x0 + x, y - 20, x0 + x - 6, y - 26, 42);
          seg(x0 + x + 1, y - 22, x0 + x + 7, y - 28, 42);
          set(x0 + x, y - 26, 26);
        });
      for (let i = 0; i < 34; i++) set(x0 + hash2(i, 12, 91) % CW, hash2(i, 13, 93) % H, 2);
      for (let i = 0; i < 26; i++) set(x0 + hash2(i, 14, 95) % CW, 40 + hash2(i, 15, 97) % 46, 17);
    }
  },
  {
    key: 'reef', name: '珊瑚礁',
    landmarks: ['环形礁湖', '沙洲', '珊瑚丛', '气泡'],
    draw(x0) {
      const cx = x0 + 72, cy = 64;
      // 礁环：四段弧 + 缺口
      const segs = [[0.2, 1.2, 46], [1.45, 2.45, 43], [2.75, 3.85, 47], [4.15, 5.5, 44]];
      for (const s of segs) {
        arcThick(cx, cy, s[2], s[2] * 0.72, s[0], s[1], 53, 3);
        arcThick(cx, cy, s[2], s[2] * 0.72, s[0], s[1], 55, 1);
        arcThick(cx, cy, s[2] - 4, s[2] * 0.72 - 3, s[0], s[1], 54, 1);
      }
      // 沙洲
      ellipse(cx, cy, 24, 17, 11, true);
      ellipse(cx + 2, cy - 2, 18, 12, 9, true);
      for (let i = 0; i < 14; i++) set(cx - 18 + (i * 7) % 36, cy - 10 + (i * 5) % 20, 12);
      // 珊瑚丛
      [[18, 24], [34, 42], [122, 32], [112, 100], [22, 100], [72, 14], [136, 74]].forEach(([x, y]) => coralFan(x0 + x, y, 9));
      // 气泡
      for (let i = 0; i < 26; i++) {
        const x = hash2(i, 16, 111) % CW, y = hash2(i, 17, 113) % H;
        if (Math.hypot(x - 72, y - 64) < 42) continue;
        set(x0 + x, y, 58);
      }
      // 水纹
      for (let y = 14; y < H; y += 18) {
        for (let x = 8; x < 136; x += 9) set(x0 + x + (y % 7), y, 46);
      }
    }
  },
  {
    key: 'cloud', name: '云海',
    landmarks: ['五团云层', '两座浮空岛', '云海地平线', '天光'],
    draw(x0) {
      cloudBank(x0 + 26, 30, 42, 13);
      cloudBank(x0 + 102, 22, 34, 11);
      cloudBank(x0 + 72, 62, 46, 15);
      cloudBank(x0 + 36, 100, 38, 13);
      cloudBank(x0 + 116, 92, 30, 11);
      skyIsland(x0 + 52, 80, 28);
      skyIsland(x0 + 120, 120, 18);
      for (let i = 0; i < 36; i++) set(x0 + hash2(i, 18, 121) % CW, hash2(i, 19, 123) % 60, i % 4 ? 58 : 52);
      hline(x0 + 2, x0 + 141, 124, 54);
    }
  },
  {
    key: 'altar', name: '终末祭坛',
    landmarks: ['三层祭坛环', '四角尖塔', '星门弧', '祭坛台阶'],
    draw(x0) {
      // 底部台阶
      rect(x0 + 22, 110, 100, 7, 56);
      rect(x0 + 30, 105, 84, 5, 57);
      rect(x0 + 40, 101, 64, 4, 56);
      // 祭坛环（外 → 内）
      ellipse(x0 + 72, 68, 46, 32, 63, true);
      ellipse(x0 + 72, 68, 40, 27, 62, true);
      // 放射刻线
      for (let a = 0; a < 24; a++) {
        const an = (a * Math.PI) / 12;
        seg(x0 + 72 + Math.round(Math.cos(an) * 14), 68 + Math.round(Math.sin(an) * 10),
            x0 + 72 + Math.round(Math.cos(an) * 38), 68 + Math.round(Math.sin(an) * 26), 63);
      }
      ellipse(x0 + 72, 68, 26, 18, 55, true);
      ellipse(x0 + 72, 68, 12, 8, 52, true);
      ellipse(x0 + 72, 68, 6, 4, 59, true);
      // 四柱（带顶）
      [[32, 104], [112, 104], [32, 44], [112, 44]].forEach(([x, y]) => {
        rect(x0 + x - 4, y - 34, 9, 34, 56);
        rect(x0 + x - 4, y - 34, 2, 34, 57);
        rect(x0 + x - 3, y - 38, 7, 4, 57);
        rect(x0 + x - 2, y - 42, 5, 4, 56);
        set(x0 + x, y - 43, 55);
      });
      // 中心光柱
      for (let y = 40; y >= 2; y--) {
        const t = (40 - y) / 38;
        const w = 1 + Math.round(t * 3);
        for (let dx = -w; dx <= w; dx++) set(x0 + 72 + dx, y, Math.abs(dx) <= 1 ? 58 : 52);
        if (y % 5 === 0) { set(x0 + 72 - w - 2, y, 52); set(x0 + 72 + w + 2, y, 52); }
      }
      // 星点
      for (let i = 0; i < 34; i++) {
        const x = hash2(i, 22, 131) % CW, y = hash2(i, 23, 133) % H;
        if (Math.hypot(x - 72, y - 68) < 50) continue;
        set(x0 + x, y, i % 3 ? 58 : 55);
      }
    }
  }
];

const GROUNDS = [
  { mode: 'grass', hi: 2,  mid: 1,  lo: 3,  dot: 6,  freq: 0.048, speck: 'tuft',   speckN: 190 },
  { mode: 'dune',  hi: 11, mid: 9,  lo: 13, dot: 10, freq: 0.040, speck: 'flake',  speckN: 150 },
  { mode: 'rock',  hi: 17, mid: 15, lo: 19, dot: 14, freq: 0.046, speck: 'pebble', speckN: 140 },
  { mode: 'rock',  hi: 23, mid: 21, lo: 22, dot: 20, freq: 0.048, speck: 'pebble', speckN: 150 },
  { mode: 'void',  hi: 29, mid: 27, lo: 28, dot: 32, freq: 0.038, speck: 'flake',  speckN: 90 },
  { mode: 'void',  hi: 35, mid: 33, lo: 34, dot: 32, freq: 0.038, speck: 'flake',  speckN: 100 },
  { mode: 'snow',  hi: 58, mid: 56, lo: 57, dot: 54, freq: 0.052, speck: 'flake',  speckN: 130 },
  { mode: 'ash',   hi: 31, mid: 29, lo: 28, dot: 26, freq: 0.050, speck: 'pebble', speckN: 120 },
  { mode: 'grass', hi: 2,  mid: 1,  lo: 3,  dot: 17, freq: 0.048, speck: 'tuft',   speckN: 180 },
  { mode: 'salt',  hi: 11, mid: 54, lo: 8,  dot: 9,  freq: 0.044, speck: 'flake',  speckN: 160 },
  { mode: 'moss',  hi: 5,  mid: 4,  lo: 3,  dot: 2,  freq: 0.050, speck: 'tuft',   speckN: 170 },
  { mode: 'snow',  hi: 58, mid: 57, lo: 56, dot: 35, freq: 0.050, speck: 'flake',  speckN: 120 },
  { mode: 'grass', hi: 2,  mid: 3,  lo: 7,  dot: 1,  freq: 0.050, speck: 'tuft',   speckN: 200 },
  { mode: 'rock',  hi: 21, mid: 22, lo: 24, dot: 20, freq: 0.050, speck: 'pebble', speckN: 150 },
  { mode: 'mud',   hi: 4,  mid: 3,  lo: 7,  dot: 40, freq: 0.048, speck: 'tuft',   speckN: 150 },
  { mode: 'water', hi: 46, mid: 44, lo: 45, dot: 47, freq: 0.050, speck: 'flake',  speckN: 110 },
  { mode: 'cloud', hi: 34, mid: 33, lo: 36, dot: 35, freq: 0.045, speck: 'flake',  speckN: 80 },
  { mode: 'void',  hi: 30, mid: 28, lo: 61, dot: 62, freq: 0.040, speck: 'flake',  speckN: 100 }
];

// ── 绘制地形 ─────────────────────────────────────────────────────────────────
for (let ci = 0; ci < CHAPTERS.length; ci++) {
  const x0 = ci * CW;
  ground(x0, GROUNDS[ci]);
  CHAPTERS[ci].draw(x0);
}

// ── 章间过渡：边界 12 列有序抖动互换 + 断续石脊，避免硬切 ────────────────────
(function blendSeams() {
  // 章界：内层 20 列的邻章色渗透 + 5% 碎石，最后一道暗色岩缝
  const B = 10;
  for (let k = 1; k < CH; k++) {
    const x = k * CW;
    const L = GROUNDS[k - 1], R = GROUNDS[k];
    const isG = (xx, y, g) => {
      const v = grid[y][xx];
      return v === g.hi || v === g.mid || v === g.lo || v === g.dot;
    };
    for (let i = 1; i <= B; i++) {
      const p = 0.34 * (1 - (i - 0.5) / B);
      for (let y = 0; y < H; y++) {
        const xl = x - i, xr = x + i - 1;
        if (isG(xl, y, L)) {
          const t = bay(xl, y);
          if (t < p) grid[y][xl] = R.mid;
          else if (t > 0.95) grid[y][xl] = 57;
        }
        if (isG(xr, y, R)) {
          const t = bay(xr, y);
          if (t < p) grid[y][xr] = L.mid;
          else if (t > 0.95) grid[y][xr] = 56;
        }
      }
    }
    for (let y = 0; y < H; y++) {
      const h = hash2(y, k, 77);
      set(x - 1, y, h % 5 < 3 ? L.lo : R.lo);
      set(x, y, h % 5 < 3 ? R.lo : L.lo);
    }
  }
})();

// ── 装饰层：按章主题成簇分布（确定性 LCG，非网格） ────────────────────────────
const DECO_SETS = [
  { pool: ['T', 't', 'Y', 'B', 'f', 'F', 'E', 'H', 'W'], core: 'T', density: 0.075 },
  { pool: ['R', 'D', 'S', 'P', 'K', 'C'], core: 'R', density: 0.055 },
  { pool: ['R', 'C', 'D', 'S', 'L', 'T'], core: 'R', density: 0.06 },
  { pool: ['R', 'K', 'P', 'L', 'D', 'C'], core: 'R', density: 0.05 },
  { pool: ['C', 'K', 'R', 'D', 'L'], core: 'C', density: 0.055 },
  { pool: ['C', 'L', 'R', 'T', 'B'], core: 'C', density: 0.06 },
  { pool: ['D', 'R', 'K', 'S', 'C'], core: 'D', density: 0.052 },
  { pool: ['R', 'D', 'K', 'C', 'S'], core: 'R', density: 0.05 },
  { pool: ['T', 't', 'f', 'F', 'B', 'L', 'Y'], core: 'T', density: 0.085 },
  { pool: ['R', 'S', 'C', 'W', 'K'], core: 'R', density: 0.05 },
  { pool: ['m', 'B', 'f', 'T', 'S'], core: 'm', density: 0.085 },
  { pool: ['C', 'R', 'D', 'S'], core: 'C', density: 0.052 },
  { pool: ['T', 'Y', 'B', 'f', 'W', 'S'], core: 'T', density: 0.075 },
  { pool: ['R', 'D', 'P', 'L', 'K', 'H'], core: 'R', density: 0.06 },
  { pool: ['W', 'D', 'm', 'B', 'S', 'K'], core: 'W', density: 0.07 },
  { pool: ['C', 'R', 'W', 'B'], core: 'C', density: 0.055 },
  { pool: ['T', 'B', 'L', 'C'], core: 'T', density: 0.052 },
  { pool: ['C', 'L', 'K', 'R', 'P', 'A'], core: 'C', density: 0.06 }
];
const DECOR = Array.from({ length: DECO_H }, () => new Array(DECO_W).fill('.'));
const decoCount = new Array(CH).fill(0);
// 装饰只落在地面（水面/熔岩/桥面等不落），保证“水上不长树”
function canDecor(ci, gx, gy) {
  const g = GROUNDS[ci];
  const reef = CHAPTERS[ci].key === 'reef';
  let ok = 0, total = 0;
  for (let dy = 0; dy < 8; dy += 4) for (let dx = 0; dx < 8; dx += 4) {
    const v = grid[gy * 8 + dy][ci * CW + gx * 8 + dx];
    total++;
    if (v === g.hi || v === g.mid || v === g.lo || v === g.dot) ok++;
    else if (reef && (v === 44 || v === 45 || v === 46 || v === 48 || v === 35)) ok++;
  }
  return ok >= total * 0.5;
}
(function makeDecor() {
  let seed = 0x5eed1234;
  const rnd = () => {
    seed ^= seed << 13; seed >>>= 0;
    seed ^= seed >>> 17;
    seed ^= seed << 5; seed >>>= 0;
    return seed / 4294967296;
  };
  const pickSym = (cfg, x, y, centers) => {
    let d = 1e9;
    for (const c of centers) d = Math.min(d, Math.hypot(x - c[0], y - c[1]));
    if (d <= 2.6) return cfg.core;
    return cfg.pool[Math.floor(rnd() * cfg.pool.length)];
  };
  for (let ci = 0; ci < CH; ci++) {
    const cfg = DECO_SETS[ci], c0 = ci * 18;
    const want = Math.round(288 * cfg.density);
    const cells = new Map();
    const centers = [];
    const nCl = 2 + Math.floor(rnd() * 2);
    for (let c = 0; c < nCl; c++) {
      const cx = 2 + Math.floor(rnd() * 14);
      const cy = 1 + Math.floor(rnd() * 13);
      centers.push([cx, cy]);
      const n = 4 + Math.floor(rnd() * 4);
      for (let k = 0; k < n; k++) {
        const x = Math.max(0, Math.min(17, cx + Math.round((rnd() - 0.5) * 5)));
        const y = Math.max(0, Math.min(15, cy + Math.round((rnd() - 0.5) * 5)));
        if (!canDecor(ci, x, y)) continue;
        cells.set(x + ',' + y, pickSym(cfg, x, y, centers));
      }
    }
    let guard = 0;
    while (cells.size < want && guard++ < 2500) {
      const x = Math.floor(rnd() * 18), y = Math.floor(rnd() * 16);
      if (cells.has(x + ',' + y) || !canDecor(ci, x, y)) continue;
      cells.set(x + ',' + y, pickSym(cfg, x, y, centers));
    }
    for (const kv of cells) {
      const xy = kv[0].split(',');
      DECOR[Number(xy[1])][c0 + Number(xy[0])] = kv[1];
    }
    decoCount[ci] = cells.size;
  }
})();

// ── 导出 ─────────────────────────────────────────────────────────────────────
const rows = grid.map(r => Array.from(r, i => ALPHA[i]).join(''));
const outT = '// 自动生成（dev/map-layers/draw-mo.mjs）：MO 地形 18 章 × 144 列 × 128 行，每格 2px\n'
  + 'window.MAP_TERRAIN_MO = [\n' + rows.map(r => '  "' + r + '"').join(',\n') + '\n];\n';
const outD = '// 自动生成（dev/map-layers/draw-mo.mjs）：MO 装饰层 324×16（每章 18 列）\n'
  + 'window.MAP_DECOR_MO = [\n' + DECOR.map(r => '  "' + r.join('') + '"').join(',\n') + '\n];\n';
const ROOT = new URL('../../', import.meta.url);
fs.writeFileSync(new URL('assets/map/terrain-mo.js', ROOT), outT);
fs.writeFileSync(new URL('assets/map/decor-mo.js', ROOT), outD);

// ── 自检（vm 按浏览器方式加载两个产物 + 字符分布比较） ───────────────────────
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(outT, ctx, { timeout: 4000 });
vm.runInContext(outD, ctx, { timeout: 4000 });
const T = ctx.window.MAP_TERRAIN_MO, D = ctx.window.MAP_DECOR_MO;
const okRows = T.length === H && T.every(r => r.length === W);
const okChars = T.every(r => r.split('').every(c => ALPHA.indexOf(c) >= 0));
const okDeco = D.length === DECO_H && D.every(r => r.length === DECO_W);
const fnv = s => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return (h >>> 0).toString(16).padStart(8, '0');
};
const hist = [];
for (let i = 0; i < CH; i++) {
  const h = new Float64Array(64);
  for (let y = 0; y < H; y++) for (let x = 0; x < CW; x++) h[grid[y][i * CW + x]] += 1;
  for (let k = 0; k < 64; k++) h[k] /= (CW * H);
  hist.push(h);
}
const cos = (a, b) => { let d = 0; for (let k = 0; k < 64; k++) d += a[k] * b[k]; return d; };

let dup95 = 0, dup85 = 0, pairs = 0, sum = 0, maxS = -1, mi = 0, mj = 1;
for (let i = 0; i < CH; i++) for (let j = i + 1; j < CH; j++) {
  const s = cos(hist[i], hist[j]);
  pairs++; sum += s;
  if (s >= 0.95) dup95++;
  if (s >= 0.85) dup85++;
  if (s > maxS) { maxS = s; mi = i; mj = j; }
}
const hashes = Array.from({ length: CH }, (_, i) => fnv(rows[0].slice(i * CW, (i + 1) * CW)));
const tBytes = Buffer.byteLength(outT), dBytes = Buffer.byteLength(outD);

const report = [];
report.push('=== MO 地形 / 装饰 生成报告 ===');
report.push('文件  assets/map/terrain-mo.js  ' + tBytes + ' 字节 · ' + T.length + ' 行 × ' + T[0].length + ' 列 · 字符集 ' + (okChars ? 'OK' : 'FAIL'));
report.push('文件  assets/map/decor-mo.js    ' + dBytes + ' 字节 · ' + D.length + ' 行 × ' + D[0].length + ' 列（每章 18 列，对齐 G.COLS=324）');
report.push('');
report.push('章  主题         主色（前 3）                 与下一章不同度   装饰密度    地标');
for (let i = 0; i < CH; i++) {
  const h = hist[i];
  const idx = Array.from(h.keys()).sort((a, b) => h[b] - h[a]).slice(0, 3);
  const top = idx.map(k => ALPHA[k] + ':' + (h[k] * 100).toFixed(0) + '%').join(' ');
  const diff = i < CH - 1 ? (1 - cos(h, hist[i + 1])).toFixed(3) : '  -  ';
  const dens = (decoCount[i] / 288 * 100).toFixed(1) + '%';
  report.push(String(i + 1).padStart(2, '0') + '  ' + CHAPTERS[i].name + '  ' + top.padEnd(28, ' ') + '  ' + String(diff).padStart(8) + '   ' + dens.padStart(6) + '   ' + CHAPTERS[i].landmarks.join(' / '));
}
report.push('');
report.push('两两余弦相似度：均值 ' + (sum / pairs).toFixed(3) + '，最高 ' + maxS.toFixed(3) + '（CH' + (mi + 1) + ' vs CH' + (mj + 1) + '）');
report.push('相似度 >= 0.95 的章对：' + dup95 + ' / ' + pairs + '；>= 0.85 的章对：' + dup85 + ' / ' + pairs);
report.push('不重复率（1 - 重复对/总对，阈值 0.95）：' + ((1 - dup95 / pairs) * 100).toFixed(1) + '%');
report.push('结构自检：行数/列长 ' + (okRows ? 'OK' : 'FAIL') + '，装饰层 ' + (okDeco ? 'OK' : 'FAIL') + '，18 章哈希 ' + hashes.join(','));
console.log(report.join('\n'));
console.log(JSON.stringify({ terrain: tBytes, decor: dBytes, cols: W, rows: rows.length, chapters: CH }));