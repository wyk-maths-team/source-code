// common.js — long map: 7 chapters, 3 road styles, steles, trees, rules
window.GP = (function () {
  const T = 16, ROWS = 16, CHW = 18;
  let CHAPTERS = [
    { n:1, name:'MEADOW',   theme:'soft1',   road:'dirt'   },
    { n:2, name:'ORCHARD',  theme:'soft2',   road:'dirt'   },
    { n:3, name:'DUSK',     theme:'soft3',   road:'dirt'   },
    { n:4, name:'HOLLOW',   theme:'dark1',   road:'stone'  },
    { n:5, name:'ABYSS',    theme:'dark2',   road:'stone'  },
    { n:6, name:'SPAN',     theme:'bridge1', road:'bridge' },
    { n:7, name:'CROSSING', theme:'bridge2', road:'bridge' },
  ];
  let COLS = CHAPTERS.length * CHW;

  // 按地图配置重建章节（HA 7 章 / MO 任意章），主题循环使用已有配色
  const THEME_ORDER = ['soft1','soft2','soft3','dark1','dark2','bridge1','bridge2'];
  function setChapters(list) {
    if (!Array.isArray(list) || !list.length) return;
    const NAME_POOL = ['MEADOW','ORCHARD','DUSK','HOLLOW','ABYSS','SPAN','CROSSING',
      'FROST','EMBER','MIST','RIDGE','VALE','PEAK','DUNE','GROVE','SPIRE','REEF','CREST','GLADE','MARCH'];
    CHAPTERS = list.map(function (it, i) {
      const theme = it.theme || THEME_ORDER[i % THEME_ORDER.length];
      let nm = it && it.name != null ? String(it.name).trim() : '';
      if (!nm || /^\d+$/.test(nm)) nm = NAME_POOL[i % NAME_POOL.length];
      return { n: i + 1, name: nm.toUpperCase(), theme: theme, road: it.road || 'dirt' };
    });
    COLS = CHAPTERS.length * CHW;
    if (window.GP) { window.GP.CHAPTERS = CHAPTERS; window.GP.COLS = COLS; }
  }

  const THEMES = {
    soft1:  { g:['#7fbf7a','#74b370','#8ac986'], tuft:'#a8d9a0', tree:['#4f9b52','#6fbf6a','#2f6b34'], trunk:'#6b4a2a' },
    soft2:  { g:['#c8b878','#bfae6e','#d3c484'], tuft:'#e6d79c', tree:['#8f9f4a','#aebb5c','#5f6b2c'], trunk:'#6b4a2a' },
    soft3:  { g:['#a99bd0','#9e8fc7','#b6a9dc'], tuft:'#cfc4ee', tree:['#6f6299','#8a7cb8','#463c66'], trunk:'#4a3a56' },
    dark1:  { g:['#4a5060','#434958','#525968'], tuft:'#6c748a', tree:['#3a4152','#4a5364','#232936'], trunk:'#2a2f3a' },
    dark2:  { g:['#40364f','#392f47','#493d5a'], tuft:'#6a5a80', tree:['#332a40','#463a58','#1f1a26'], trunk:'#2a2130' },
    bridge1:{ g:['#2f4a52','#2a434b','#36545d'], tuft:'#5f8a92', tree:['#2a4a44','#3b6159','#182c2a'], trunk:'#22332f' },
    bridge2:{ g:['#4a3630','#42302b','#54403a'], tuft:'#8a6a5c', tree:['#40302a','#553f36','#241a16'], trunk:'#2a1c18' },
  };

  const P = {
    stone:'#3a4152', stoneHi:'#8b93a6', stoneDk:'#232936',
    steel:'#475569', steelHi:'#94a3b8',
    gold:'#ffd43b', goldD:'#b8860b', goldL:'#fff2b8', paper:'#ffedd5',
    dirt:'#8a7452', dirtD:'#5f4f37', dirtL:'#a9926a',
    slab:'#4a5162', slabD:'#2c313d', slabL:'#6b7488',
    plank:'#6b543b', plankD:'#423224', plankL:'#8d7150', rope:'#a9854c',
  };

  const KEY = 'gp.map.v1';
  const blank = () => ({ v:1, nextId:1, nodes:[], links:[], starts: DEFAULT_STARTS.map(p => ({x:p.x,y:p.y})) });
  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!s || s.v !== 1 || !Array.isArray(s.nodes)) return blank();
      if (!Array.isArray(s.starts) || !s.starts.length) s.starts = DEFAULT_STARTS.map(p => ({x:p.x,y:p.y}));
      if (!Array.isArray(s.links)) s.links = [];
      return s;
    } catch (e) { return blank(); }
  }
  const save = s => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} };
  const reset = () => save(blank());

  const DEFAULT_STARTS = [{x:1,y:5},{x:2,y:5},{x:1,y:6},{x:2,y:6}];
  const dist = (a,b) => Math.hypot(a.x-b.x, a.y-b.y);
  const inChapter = x => Math.max(1, Math.min(CHAPTERS.length, Math.floor(x / CHW) + 1));
  const chapterOf = x => CHAPTERS[inChapter(x) - 1];

  function checkPlace(s, x, y) {
    if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return 'OUT OF BOUNDS';
    if (s.nodes.some(n => n.x === x && n.y === y)) return 'OCCUPIED';
    const starts = s.starts || DEFAULT_STARTS;
    const onStart = starts.some(p => p.x === x && p.y === y);
    if (!s.nodes.length) return onStart ? '' : 'FIRST STELE MUST BE ON A START';
    if (!s.nodes.some(n => dist(n, {x,y}) <= 7.0001)) return 'TOO FAR — WITHIN 7 OF A STELE';
    if (s.nodes.some(n => dist(n, {x,y}) < 5 - 1e-9)) return 'TOO CLOSE — MIN 5 TILES';
    return '';
  }
  function checkLink(s, a, b) {
    if (a === b) return 'PICK A DIFFERENT STELE';
    if (s.links.some(l => (l.a===a&&l.b===b)||(l.a===b&&l.b===a))) return 'ALREADY LINKED';
    const A = s.nodes.find(n => n.id===a), B = s.nodes.find(n => n.id===b);
    if (!A || !B) return 'STELE NOT FOUND';
    if (dist(A,B) > 8.0001) return 'TOO LONG — MAX 8 TILES';
    return '';
  }
  const marks = (solved,total) => (!total||!solved) ? 0 : (solved>=total ? 3 : Math.min(2, Math.ceil(3*solved/total)));

  const makeCtx = (cv, px) => { const g = cv.getContext('2d'); g.imageSmoothingEnabled = false; g.__px = px; return g; };
  const rect = (g,x,y,w,h,c) => { const px = g.__px; g.fillStyle = c; g.fillRect(Math.round(x*px), Math.round(y*px), w*px, h*px); };

  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function terrainCanvas(rows, palette, cell, opts) {
    opts = opts || {};
    const noise = Number(opts.noise) || 0;
    const grad = Number(opts.grad) || 0;
    const cols = rows[0] ? rows[0].length : 0;
    const wPx = cols * cell, hPx = rows.length * cell;
    const cv = document.createElement('canvas');
    cv.width = wPx; cv.height = hPx;
    const ct = cv.getContext('2d');
    const img = ct.createImageData(wPx, hPx), data = img.data;
    for (let r = 0; r < rows.length; r++) {
      const line = rows[r];
      for (let q = 0; q < line.length; q++) {
        const idx = B64.indexOf(line.charAt(q));
        if (idx < 0) continue;
        const hex = palette[idx]; if (!hex) continue;
        let R = parseInt(hex.slice(1,3),16), Gg = parseInt(hex.slice(3,5),16), Bb = parseInt(hex.slice(5,7),16);
        if (noise || grad) {
          const nz = (((q * 37 + r * 91) % 23) - 11) / 110 * noise;      // 确定性噪声
          const k = 1 + nz + (grad ? ((q / Math.max(1, cols)) - 0.5) * grad : 0);
          R = Math.max(0, Math.min(255, Math.round(R * k)));
          Gg = Math.max(0, Math.min(255, Math.round(Gg * k)));
          Bb = Math.max(0, Math.min(255, Math.round(Bb * k)));
        }
        for (let dy = 0; dy < cell; dy++) {
          const Y = r*cell + dy; if (Y >= hPx) break;
          for (let dx = 0; dx < cell; dx++) {
            const X = q*cell + dx; if (X >= wPx) break;
            const o = (Y*wPx + X)*4;
            data[o]=R; data[o+1]=Gg; data[o+2]=Bb; data[o+3]=255;
          }
        }
      }
    }
    ct.putImageData(img, 0, 0);
    return cv;
  }

  function ground(g, theme, x0, y0, cols, rows) {
    const th = THEMES[theme];
    for (let ty=0; ty<rows; ty++) for (let tx=0; tx<cols; tx++) {
      const n = ((tx*7 + ty*13) + (x0*3 + y0*5)) % 23;
      rect(g, x0+tx*T, y0+ty*T, T, T, n<4?th.g[2]:(n<11?th.g[1]:th.g[0]));
      const k = (tx*31 + ty*17) % 19;
      if (k === 3) { rect(g, x0+tx*T+4, y0+ty*T+10, 1, 3, th.tuft); rect(g, x0+tx*T+5, y0+ty*T+11, 1, 2, th.tuft); }
      if (k === 11) { rect(g, x0+tx*T+11, y0+ty*T+5, 1, 2, th.tuft); }
    }
  }

  function roadTile(g, style, x, y, mask) {
    const cx = x + T/2, cy = y + T/2, H = 5;
    const fill = style==='dirt' ? P.dirt : (style==='stone' ? P.slab : P.plank);
    rect(g, cx-H, cy-H, H*2, H*2, fill);
    if (mask & 1) rect(g, cx-H, y, H*2, cy-H-y, fill);
    if (mask & 4) rect(g, cx-H, cy+H, H*2, y+T-cy-H, fill);
    if (mask & 8) rect(g, x, cy-H, cx-H-x, H*2, fill);
    if (mask & 2) rect(g, cx+H, cy-H, x+T-cx-H, H*2, fill);

    if (style === 'dirt') {
      rect(g, cx-3, cy-1, 2, 1, P.dirtL);
      rect(g, cx+1, cy+1, 1, 1, P.dirtD);
    } else if (style === 'stone') {
      rect(g, cx-H, cy-H, H*2, 1, P.slabD);
      rect(g, cx-H, cy+H-1, H*2, 1, P.slabD);
      rect(g, cx+1, cy-2, 1, 4, P.slabD);
      rect(g, cx-3, cy+1, 2, 1, P.slabL);
    } else {
      const w = 12;
      for (let i = -w/2+1; i < w/2; i += 4) rect(g, cx+i, cy-w/2, 1, w, P.plankD);
      rect(g, cx-w/2, cy-w/2-1, w, 1, P.rope);
      rect(g, cx-w/2, cy+w/2, w, 1, P.rope);
    }
  }

  // 手绘路：按格子坐标画粗线（stroke = {p:[[x,y],...], s:'dirt'|'stone'|'plank', w:格数})
  const STROKE_COLORS = {
    dirt:  { f:'#8a7452', d:'#5f4f37', l:'#a9926a' },   // 土路
    stone: { f:'#5a6274', d:'#3a4152', l:'#7d8798' },   // 石板
    plank: { f:'#6b543b', d:'#463629', l:'#8d7150' },   // 木板
    brick: { f:'#9a5b45', d:'#6b3c2c', l:'#c07a5e' },   // 红砖
    sand:  { f:'#c9b073', d:'#9a8352', l:'#e0c98f' },   // 细沙
    ice:   { f:'#8fc7e8', d:'#5b93b8', l:'#cbe8f7' },   // 冰面
    cobble:{ f:'#6d6a63', d:'#484640', l:'#948f86' },   // 卵石
    wood:  { f:'#7a5a38', d:'#4e371f', l:'#a17c4e' },   // 原木
    lava:  { f:'#9c2f1c', d:'#511509', l:'#ff9a3c' },   // 熔岩
    gold:  { f:'#c9a227', d:'#6f5510', l:'#ffe9a8' },   // 金砖
    vine:  { f:'#4f7a3a', d:'#2c4520', l:'#86c46e' }    // 藤蔓
  };
  function paintStroke(g, st) {
    if (!st || !Array.isArray(st.p) || st.p.length < 2) return;
    const col = STROKE_COLORS[st.s] || STROKE_COLORS.dirt;
    const w = Math.max(0.25, Math.min(4, Number(st.w) || 0.5));
    const px = g.__px || 1;
    const pts = st.p.map(q => [q[0] * T * px, q[1] * T * px]);
    g.save();
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
    // 描边（暗）
    g.strokeStyle = col.d;
    g.lineWidth = w * T * px + Math.max(2, px * 1.5);
    g.stroke();
    // 路面
    g.strokeStyle = col.f;
    g.lineWidth = w * T * px;
    g.stroke();
    // 高光
    g.globalAlpha = 0.45;
    g.strokeStyle = col.l;
    g.lineWidth = Math.max(1, w * T * px * 0.22);
    g.stroke();
    g.globalAlpha = 1;

    // 各样式专属纹理
    const step = Math.max(1, Math.round(3 * px));
    const drawDots = (color, size, gap, alpha) => {
      g.globalAlpha = alpha;
      g.fillStyle = color;
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
        const d = Math.hypot(bx - ax, by - ay);
        const n = Math.max(1, Math.floor(d / (gap * px)));
        for (let k = 0; k < n; k++) {
          const t = (k + 0.5) / n;
          const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
          if (i * 7 + k * 13 % 5 === 0) continue;
          g.fillRect(x - size * px / 2, y - size * px / 2, size * px, size * px);
        }
      }
      g.globalAlpha = 1;
    };
    const jitter = (x, y, amp) => [x + Math.sin(x * 0.7 + y * 1.3) * amp * px, y + Math.cos(x * 1.1 - y * 0.5) * amp * px];

    if (st.s === 'cobble') {
      drawDots(col.l, 1, 4, 0.35);
      drawDots(col.d, 1, 5, 0.3);
    } else if (st.s === 'wood') {
      g.globalAlpha = 0.5; g.strokeStyle = col.d;
      g.lineWidth = Math.max(1, px);
      for (let o = -1; o <= 1; o += 2) {
        g.beginPath();
        for (let i = 0; i < pts.length; i++) {
          const [x, y] = pts[i];
          const dx = w * T * px * 0.28 * o;
          if (i === 0) g.moveTo(x, y + dx); else g.lineTo(x, y + dx);
        }
        g.stroke();
      }
      g.globalAlpha = 1;
    } else if (st.s === 'lava') {
      drawDots(col.l, 1, 3, 0.55);
      drawDots('#ffe6a8', 1, 7, 0.5);
    } else if (st.s === 'gold') {
      drawDots(col.l, 1, 5, 0.6);
    } else if (st.s === 'vine') {
      g.globalAlpha = 0.7; g.fillStyle = col.l;
      for (let i = 0; i < pts.length; i += 2) {
        const [x, y] = jitter(pts[i][0], pts[i][1], w * 7);
        g.fillRect(x - px, y - px, px * 2, px * 2);
      }
      g.globalAlpha = 1;
    }
    g.restore();
  }

  function pave(g, style, A, B) {
    const ax = Math.floor(A.x), ay = Math.floor(A.y), bx = Math.floor(B.x), by = Math.floor(B.y);
    const cells = [];
    for (let x=Math.min(ax,bx); x<=Math.max(ax,bx); x++) cells.push([x, ay]);
    for (let y=Math.min(ay,by); y<=Math.max(ay,by); y++) if (y !== ay) cells.push([bx, y]);
    const set = new Set(cells.map(c => c[0]+','+c[1]));
    cells.forEach(([x,y]) => {
      let m = 0;
      if (set.has(x+','+(y-1))) m |= 1;
      if (set.has((x+1)+','+y)) m |= 2;
      if (set.has(x+','+(y+1))) m |= 4;
      if (set.has((x-1)+','+y)) m |= 8;
      roadTile(g, style, x*T, y*T, m);
    });
  }

  function scratches(g, x, y, on) {
    for (let i=0;i<3;i++) {
      const sx = x + i*4;
      rect(g, sx-1, y-1, 5, 4, '#0b1018');
      rect(g, sx, y, 3, 2, '#111826');
      if (i < on) { rect(g, sx, y, 3, 2, P.gold); rect(g, sx, y, 1, 2, P.goldL); }
      else { rect(g, sx, y, 3, 2, '#1b2434'); rect(g, sx, y, 1, 2, '#2c3648'); }
    }
  }


  const FONT = {
    '0':['111','101','101','101','111'],'1':['010','110','010','010','111'],
    '2':['111','001','111','100','111'],'3':['111','001','111','001','111'],
    '4':['101','101','111','001','001'],'5':['111','100','111','001','111'],
    '6':['111','100','111','101','111'],'7':['111','001','010','010','010'],
    '8':['111','101','111','101','111'],'9':['111','101','111','001','111']
  };
  function glyph(g, s, x, y, c) {
    let cx = x;
    for (const ch of s) {
      const m = FONT[ch]; if (!m) { cx += 4; continue; }
      for (let r=0;r<5;r++) for (let k=0;k<3;k++) if (m[r][k]==='1') rect(g, cx+k, y+r, 1, 1, c);
      cx += 4;
    }
  }

  // 星级：未通关最多 2 星，通关才是 3 星
  function starsOf(solved, total) {
    var t = total || 0, s = solved || 0;
    if (!t || s <= 0) return 0;
    if (s >= t) return 3;
    return Math.min(2, Math.ceil(3 * s / t));
  }

  const mixHex = (a, b, t) => {
    const pa = [parseInt(a.slice(1,3),16), parseInt(a.slice(3,5),16), parseInt(a.slice(5,7),16)];
    const pb = [parseInt(b.slice(1,3),16), parseInt(b.slice(3,5),16), parseInt(b.slice(5,7),16)];
    const m = pa.map((v,i) => Math.round(v + (pb[i]-v)*t));
    return 'rgb(' + m[0] + ',' + m[1] + ',' + m[2] + ')';
  };

  function lockGlyph(g, x, y, alpha) {
    if (alpha <= 0.02) return;
    const body = 'rgba(226,232,242,' + alpha.toFixed(2) + ')';
    const dark = 'rgba(18,24,34,' + alpha.toFixed(2) + ')';
    rect(g, x, y, 5, 4, body);
    rect(g, x + 1, y - 2, 3, 2, body);
    rect(g, x + 2, y - 1, 1, 1, dark);
    rect(g, x + 2, y + 1, 1, 2, dark);
  }

  function stele(g, n) {
    // 16x16：环形基座 + 宝珠，头顶三颗星表示进度
    const x = n.x * T, y = n.y * T;
    const big = !!n.big;                       // gate 源水晶：更大
    const gateBase = !!n.gateBase;             // 红黑底座
    const mk = starsOf(n.solved || 0, (n.problems || []).length);
    const un = Math.max(0, Math.min(1, n.unlock || 0));
    const locked = !!n.locked && un <= 0.001;
    const perfect = mk === 3 && !locked;
    const tint = (lk, ul) => (un > 0 && n.locked ? mixHex(lk, ul, un) : (locked ? lk : ul));

    if (gateBase) {
      rect(g, x+1, y+15, 14, 1, '#2a0c0c');
      rect(g, x+0, y+14, 16, 1, '#5a1414');
      rect(g, x+1, y+13, 14, 1, '#8c1f1f');
      rect(g, x+3, y+12, 10, 1, '#c0342a');
      rect(g, x+4, y+11, 8, 1, 'rgba(0,0,0,.35)');
    } else {
      rect(g, x+2, y+15, 12, 1, tint('#5c4a10', '#6f6047'));
      rect(g, x+1, y+14, 14, 1, tint('#8a6f18', '#b9a37a'));
      rect(g, x+2, y+13, 12, 1, tint('#c9a227', '#d8c9a6'));
      rect(g, x+4, y+12, 8, 1, tint('#e0bb3c', '#efe2c8'));
    }
    rect(g, x+4, y+11, 8, 1, 'rgba(0,0,0,.25)');

    // 水晶球配色：上亮下深 + 边缘反光
    const g1   = tint('#5a6474', '#c7e4ff');   // 顶部亮面
    const g2   = tint('#3a4354', '#5fa4ef');   // 上半球
    const g3   = tint('#262d3a', '#1d4b8c');   // 下半球
    const g4   = tint('#171c25', '#12305c');   // 底部
    const rim  = tint('#0d1016', '#08142a');
    const hi   = tint('#aab4c6', '#ffffff');
    const spk  = tint('#e6ecf5', '#ffffff');
    const glint= tint('#6f7c92', '#9ed0ff');   // 底部反光
    const cx = x + 8, cy = y + (big ? 5 : 6);
    const R0 = big ? 7 : 5;                    // 球半径

    for (let dy = -R0; dy <= R0; dy++) {
      const w = Math.round(Math.sqrt(Math.max(0, R0*R0 - dy*dy)));
      if (!w) continue;
      // 上亮下深三段渐变，模拟玻璃球
      const col = dy <= -2 ? g1 : dy <= 1 ? g2 : dy <= 3 ? g3 : g4;
      rect(g, cx - w, cy + dy, w * 2, 1, col);
      // 左缘提亮、右缘压暗，做出体积
      rect(g, cx - w, cy + dy, Math.max(1, Math.round(w * 0.45)), 1, dy <= 1 ? g1 : g2);
      rect(g, cx + w - 1, cy + dy, 1, 1, rim);
      rect(g, cx - w, cy + dy, 1, 1, rim);
    }
    // 主高光（左上）与次级反光（右下）
    rect(g, cx - 3, cy - 3, 3, 2, hi);
    rect(g, cx - 4, cy - 2, 1, 2, hi);
    rect(g, cx - 2, cy - 4, 2, 1, spk);
    rect(g, cx + 1, cy + 3, 3, 1, glint);
    rect(g, cx + 3, cy + 2, 1, 1, glint);
    // 球下柔光
    rect(g, cx - 3, cy + 6, 6, 1, locked ? 'rgba(120,130,150,.25)' : 'rgba(110,180,255,.25)');

    const lbl = String(n.label).replace(/^\D+/, '').slice(0, 2) || String(n.label).slice(0, 2);
    if (lbl) {
      const lx0 = cx - Math.floor((lbl.length * 4 - 1) / 2), ly0 = cy + 1;
      glyph(g, lbl, lx0 + 1, ly0 + 1, 'rgba(4,10,20,.55)');          // 暗描边
      glyph(g, lbl, lx0, ly0, locked ? '#cfd8e6' : '#ffffff');        // 白字
    }

    if (n.locked && un < 0.6) lockGlyph(g, cx + 5, cy - 3, 1 - un / 0.6);

    if (perfect) {
      rect(g, x+1, y+14, 14, 1, '#ffd45e');
      rect(g, x+2, y+13, 12, 1, '#ffe9a8');
    }

    const star = ['00100','01110','11111','01110','01010'];
    const xs = [x + 1, x + 6, x + 11];
    for (let i = 0; i < 3; i++) {
      const on = i < mk;
      const fill = on ? '#ffd45e' : 'rgba(8,14,24,.28)';
      const top  = on ? '#fff3b0' : fill;
      const edge = on ? 'rgba(4,8,14,.45)' : 'rgba(190,200,215,.55)';
      for (let r = 0; r < 5; r++) for (let k = 0; k < 5; k++) {
        if (star[r][k] !== '1') continue;
        for (let dr = -1; dr <= 1; dr++) for (let dk = -1; dk <= 1; dk++) {
          const rr = r + dr, kk = k + dk;
          const solid = rr >= 0 && rr < 5 && kk >= 0 && kk < 5 && star[rr][kk] === '1';
          if (!solid) rect(g, xs[i] + kk, y - 6 + rr, 1, 1, edge);
        }
      }
      for (let r = 0; r < 5; r++) for (let k = 0; k < 5; k++) {
        if (star[r][k] === '1') rect(g, xs[i] + k, y - 6 + r, 1, 1, (r <= 1 && k === 2) ? top : fill);
      }
    }

    if (locked) {
      const lx = x + 12, ly = y + 2;
      rect(g, lx + 1, ly, 3, 1, '#e0bb3c');
      rect(g, lx, ly + 1, 1, 1, '#e0bb3c'); rect(g, lx + 4, ly + 1, 1, 1, '#e0bb3c');
      rect(g, lx, ly + 2, 5, 4, '#c9a227');
      rect(g, lx, ly + 2, 5, 1, '#ffd45e');
      rect(g, lx + 2, ly + 3, 1, 1, '#3a2c05');
    }
  }


  // ── 装饰物 ──
  function flower(g, th, x, y, v) {
    const T2 = THEMES[th];
    const stem = T2.tree[0];
    rect(g, x + 7, y + 10, 1, 5, stem);
    const petal = v ? '#ffd45e' : '#f7a1c4';
    const core = v ? '#fff3b0' : '#ffe6f0';
    rect(g, x + 5, y + 8, 2, 2, petal); rect(g, x + 9, y + 8, 2, 2, petal);
    rect(g, x + 7, y + 6, 2, 2, petal); rect(g, x + 7, y + 11, 2, 2, petal);
    rect(g, x + 7, y + 8, 2, 2, core);
    rect(g, x + 4, y + 12, 1, 3, stem); rect(g, x + 11, y + 12, 1, 2, stem);
  }

  function mushroom(g, th, x, y) {
    rect(g, x + 7, y + 10, 2, 5, '#e8dcc0');
    rect(g, x + 5, y + 7, 6, 3, '#c0392b');
    rect(g, x + 5, y + 7, 6, 1, '#e74c3c');
    rect(g, x + 6, y + 8, 1, 1, '#ffe6e0'); rect(g, x + 9, y + 9, 1, 1, '#ffe6e0');
  }

  function fence(g, th, x, y) {
    const wood = '#8a6a42', dark = '#5c452a';
    rect(g, x + 2, y + 9, 12, 1, wood);
    rect(g, x + 2, y + 12, 12, 1, dark);
    for (let i = 0; i < 3; i++) {
      rect(g, x + 3 + i * 5, y + 6, 2, 9, wood);
      rect(g, x + 3 + i * 5, y + 6, 2, 1, '#a8834f');
    }
  }

  function lantern(g, th, x, y) {
    rect(g, x + 7, y + 4, 1, 3, '#5c452a');
    rect(g, x + 5, y + 7, 5, 6, '#3a2c1c');
    rect(g, x + 6, y + 8, 3, 4, '#ffd45e');
    rect(g, x + 7, y + 9, 1, 2, '#fff3b0');
    rect(g, x + 6, y + 13, 3, 1, '#5c452a');
    g.globalAlpha = 0.18; rect(g, x + 3, y + 5, 9, 10, '#ffd45e'); g.globalAlpha = 1;
  }

  function stump(g, th, x, y) {
    rect(g, x + 4, y + 9, 7, 5, '#6b4a2f');
    rect(g, x + 4, y + 9, 7, 1, '#a8834f');
    rect(g, x + 5, y + 10, 5, 2, '#8a6a42');
    rect(g, x + 2, y + 13, 11, 1, 'rgba(0,0,0,.25)');
  }

  function crystal(g, th, x, y) {
    const glow = th >= 5 ? '#9b7bff' : '#6ee7ff';
    rect(g, x + 6, y + 5, 3, 9, 'rgba(20,30,60,.6)');
    rect(g, x + 6, y + 6, 3, 7, glow);
    rect(g, x + 7, y + 6, 1, 5, '#ffffff');
    rect(g, x + 4, y + 11, 7, 2, 'rgba(0,0,0,.25)');
    g.globalAlpha = 0.16; rect(g, x + 3, y + 4, 10, 12, glow); g.globalAlpha = 1;
  }

  function reed(g, th, x, y) {
    for (let i = 0; i < 4; i++) {
      const h = 5 + (i % 3) * 2;
      rect(g, x + 4 + i * 3, y + 15 - h, 1, h, '#5f8f4a');
      rect(g, x + 4 + i * 3, y + 15 - h, 1, 2, '#8fbf6a');
    }
  }

  function bush(g, th, x, y) {
    const t = THEMES[th].tree;
    rect(g, x + 3, y + 9, 10, 5, t[1]);
    rect(g, x + 4, y + 7, 8, 3, t[0]);
    rect(g, x + 5, y + 6, 6, 2, t[1]);
    rect(g, x + 6, y + 8, 1, 1, '#e74c3c');
    rect(g, x + 10, y + 10, 1, 1, '#e74c3c');
  }

  function deadTree(g, th, x, y) {
    rect(g, x + 7, y + 4, 2, 11, '#5c5148');
    rect(g, x + 7, y + 4, 1, 11, '#7b6e60');
    rect(g, x + 4, y + 6, 3, 1, '#5c5148');
    rect(g, x + 3, y + 4, 1, 3, '#5c5148');
    rect(g, x + 9, y + 8, 3, 1, '#5c5148');
    rect(g, x + 11, y + 6, 1, 3, '#5c5148');
    rect(g, x + 5, y + 15, 7, 1, 'rgba(0,0,0,.25)');
  }

  function sign(g, th, x, y) {
    rect(g, x + 7, y + 8, 2, 8, '#6b4a2f');
    rect(g, x + 3, y + 5, 11, 5, '#a8834f');
    rect(g, x + 3, y + 5, 11, 1, '#c9a267');
    rect(g, x + 5, y + 7, 6, 1, '#5c452a');
    rect(g, x + 5, y + 8, 4, 1, '#5c452a');
  }

  function campfire(g, th, x, y) {
    rect(g, x + 2, y + 12, 12, 2, '#7b6e60');
    rect(g, x + 4, y + 13, 2, 1, '#5c5148');
    rect(g, x + 10, y + 13, 2, 1, '#5c5148');
    rect(g, x + 6, y + 8, 4, 5, '#e8622c');
    rect(g, x + 7, y + 6, 2, 4, '#ffb347');
    rect(g, x + 7, y + 7, 1, 2, '#fff3b0');
    rect(g, x + 4, y + 10, 8, 1, '#8a6a42');
    g.globalAlpha = 0.2; rect(g, x + 3, y + 4, 10, 10, '#ffb347'); g.globalAlpha = 1;
  }

  function skull(g, th, x, y) {
    rect(g, x + 5, y + 8, 6, 5, '#e8e2d0');
    rect(g, x + 6, y + 6, 4, 2, '#e8e2d0');
    rect(g, x + 6, y + 9, 1, 2, '#2b2b2b');
    rect(g, x + 9, y + 9, 1, 2, '#2b2b2b');
    rect(g, x + 7, y + 12, 2, 1, '#cfc7b4');
  }

  function pumpkin(g, th, x, y) {
    rect(g, x + 4, y + 8, 8, 6, '#e8842c');
    rect(g, x + 3, y + 9, 10, 4, '#f59a3e');
    rect(g, x + 6, y + 9, 1, 4, '#c96a1c');
    rect(g, x + 9, y + 9, 1, 4, '#c96a1c');
    rect(g, x + 7, y + 6, 2, 2, '#4f7a2a');
    rect(g, x + 6, y + 10, 1, 1, '#3a2505');
    rect(g, x + 9, y + 10, 1, 1, '#3a2505');
  }

  function haystack(g, th, x, y) {
    rect(g, x + 4, y + 9, 9, 5, '#d8b25a');
    rect(g, x + 5, y + 7, 7, 3, '#e8c76a');
    rect(g, x + 6, y + 6, 5, 2, '#f0d581');
    rect(g, x + 5, y + 11, 7, 1, '#b8933f');
    rect(g, x + 7, y + 7, 1, 2, '#b8933f');
    rect(g, x + 9, y + 8, 1, 2, '#b8933f');
  }

  // ── 地形特征 ──
  // 竖向河流：从地图顶部流到底部（只穿过自己那一章）
  function river(g, x0, w, h, amp) {
    var cx = x0 + w * 0.52;
    for (var y = 0; y < h; y++) {
      var x = cx + Math.sin(y * 0.018) * amp + Math.sin(y * 0.0065 + 1.7) * amp * 1.5;
      rect(g, x - 15, y, 2, 1, '#4a7a3c');            // 左岸
      rect(g, x - 13, y, 26, 1, '#2b6fa8');           // 水面
      rect(g, x - 9, y, 18, 1, '#245c8e');            // 深水
      rect(g, x + 13, y, 3, 1, '#4a7a3c');            // 右岸
      rect(g, x - 15, y, 30, 1, 'rgba(0,0,0,0)');
      if (y % 9 === 0) rect(g, x - 7, y, 9, 1, 'rgba(150,215,255,.55)');
      if (y % 14 === 5) rect(g, x + 1, y, 5, 1, 'rgba(150,215,255,.35)');
    }
  }

  function cracks(g, x0, w, y0, h, seed) {
    var n = 6;
    for (var k = 0; k < n; k++) {
      var sx = x0 + 16 + ((seed * (k + 3) * 37) % (w - 32));
      var sy = y0 + 10 + ((seed * (k + 5) * 53) % Math.max(20, h - 90));
      var px = sx, py = sy;
      for (var s = 0; s < 30; s++) {
        var dx = ((seed >> (s % 9)) & 1) ? 2 : -2;
        px += dx; py += 2;
        rect(g, px, py, 1, 2, '#0a0512');
        if (s % 3 === 0) rect(g, px + (dx > 0 ? 1 : -1), py, 1, 1, 'rgba(165,105,255,.85)');
        if (s % 9 === 4) rect(g, px + (dx > 0 ? -3 : 2), py + 3, 1, 3, '#0a0512');
      }
      g.globalAlpha = 0.13;
      rect(g, sx - 14, sy - 6, 30, 68, '#9b5bff');
      g.globalAlpha = 1;
    }
  }

  function deco(g, th, sym, x, y) {
    switch (sym) {
      case 'T': tree(g, th, x, y, 0); break;
      case 't': tree(g, th, x, y, 1); break;
      case 'Y': tree(g, th, x, y, 2); break;
      case 'R': rock(g, th, x, y); break;
      case 'f': flower(g, th, x, y, 0); break;
      case 'F': flower(g, th, x, y, 1); break;
      case 'm': mushroom(g, th, x, y); break;
      case 'H': fence(g, th, x, y); break;
      case 'L': lantern(g, th, x, y); break;
      case 'S': stump(g, th, x, y); break;
      case 'C': crystal(g, th, x, y); break;
      case 'W': reed(g, th, x, y); break;
      case 'B': bush(g, th, x, y); break;
      case 'D': deadTree(g, th, x, y); break;
      case 'P': sign(g, th, x, y); break;
      case 'A': campfire(g, th, x, y); break;
      case 'K': skull(g, th, x, y); break;
      case 'G': pumpkin(g, th, x, y); break;
      case 'E': haystack(g, th, x, y); break;
      default: break;
    }
  }

  function prop(g, th, x, y, r) {
    switch (r) {
      case 7:  tree(g, th, x, y, 0); break;
      case 19: tree(g, th, x, y, 1); break;
      case 31: tree(g, th, x, y, 2); break;
      case 43: rock(g, th, x, y); break;
      case 53: flower(g, th, x, y, 0); break;
      case 59: flower(g, th, x, y, 1); break;
      case 61: mushroom(g, th, x, y); break;
      case 67: fence(g, th, x, y); break;
      case 71: lantern(g, th, x, y); break;
      case 73: stump(g, th, x, y); break;
      case 79: crystal(g, th, x, y); break;
      case 83: reed(g, th, x, y); break;
      case 89: bush(g, th, x, y); break;
      case 91: deadTree(g, th, x, y); break;
      case 97: sign(g, th, x, y); break;
      case 101: campfire(g, th, x, y); break;
      case 103: skull(g, th, x, y); break;
      case 107: pumpkin(g, th, x, y); break;
      case 109: haystack(g, th, x, y); break;
      default: break;
    }
  }

  function tree(g, theme, x, y, variant) {
    const th = THEMES[theme], t = th.tree, tr = th.trunk;
    rect(g, x+6, y+11, 3, 5, tr);
    if (variant === 0) {
      rect(g, x+2, y+5, 12, 7, t[0]); rect(g, x+3, y+4, 10, 2, t[1]);
      rect(g, x+4, y+6, 3, 2, t[2]); rect(g, x+9, y+8, 3, 2, t[2]);
    } else if (variant === 1) {
      rect(g, x+3, y+3, 9, 9, t[0]); rect(g, x+4, y+2, 7, 2, t[1]);
      rect(g, x+5, y+5, 3, 3, t[2]);
    } else {
      rect(g, x+1, y+6, 14, 5, t[0]); rect(g, x+2, y+5, 12, 2, t[1]);
      rect(g, x+5, y+7, 2, 2, t[2]);
    }
  }
  function rock(g, theme, x, y) {
    const th = THEMES[theme];
    rect(g, x+5, y+9, 7, 4, th.tree[2]);
    rect(g, x+6, y+8, 5, 2, th.tuft);
  }
  function plusMark(g, x, y) {
    const c = '#d8d2c2', d = 'rgba(0,0,0,.45)';
    rect(g, x+4, y+7, 8, 2, d); rect(g, x+7, y+4, 2, 8, d);
    rect(g, x+4, y+6, 8, 2, c); rect(g, x+6, y+4, 2, 8, c);
  }

  return { T, ROWS, CHW, COLS, starsOf, prop, deco, river, cracks, terrainCanvas, paintStroke, CHAPTERS, THEMES, P, KEY, setChapters,
    blank, load, save, reset, DEFAULT_STARTS, INITIAL: DEFAULT_STARTS, dist, inChapter, chapterOf,
    checkPlace, checkLink, marks,
    makeCtx, rect, ground, pave, roadTile, stele, scratches, glyph, tree, rock, plusMark };
})();
