// common.js — long map: 7 chapters, 3 road styles, steles, trees, rules
window.GP = (function () {
  const T = 16, ROWS = 16, CHW = 18;
  const CHAPTERS = [
    { n:1, name:'MEADOW',   theme:'soft1',   road:'dirt'   },
    { n:2, name:'ORCHARD',  theme:'soft2',   road:'dirt'   },
    { n:3, name:'DUSK',     theme:'soft3',   road:'dirt'   },
    { n:4, name:'HOLLOW',   theme:'dark1',   road:'stone'  },
    { n:5, name:'ABYSS',    theme:'dark2',   road:'stone'  },
    { n:6, name:'SPAN',     theme:'bridge1', road:'bridge' },
    { n:7, name:'CROSSING', theme:'bridge2', road:'bridge' },
  ];
  const COLS = CHAPTERS.length * CHW;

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

  function stele(g, n) {
    // 水平居中：底座 16px 正好铺满一格，主体 14px 左右各留 1px
    const x = n.x * T, y = n.y * T - 2;
    const mk = marks(n.solved||0, (n.problems||[]).length);
    const perfect = mk === 3, locked = !!n.locked;

    const steel   = locked ? '#333b49' : (perfect ? P.goldD : P.steel);
    const steelHi = locked ? '#4a5464' : (perfect ? P.gold  : P.steelHi);
    const stone   = locked ? '#39414f' : (perfect ? '#4a5468' : P.stone);
    const stoneHi = locked ? '#525c6e' : (perfect ? P.gold  : P.stoneHi);
    const plate   = locked ? '#202836' : P.stoneDk;

    rect(g, x, y+18, 16, 2, 'rgba(0,0,0,.42)');
    rect(g, x, y+15, 16, 4, steel);
    rect(g, x, y+15, 16, 1, steelHi);
    rect(g, x+1, y+4, 14, 11, stone);
    rect(g, x+1, y+4, 14, 1, stoneHi);
    rect(g, x+14, y+4, 1, 11, '#2a3140');
    rect(g, x+2, y+3, 12, 1, locked ? '#3f4756' : '#4b5468');
    rect(g, x+3, y+5, 10, 4, plate);

    const lbl = String(n.label).slice(0, 2);
    glyph(g, lbl, x + 4 + (2 - lbl.length) * 2, y + 6, locked ? '#8792a6' : P.paper);
    scratches(g, x+2, y+12, locked ? 0 : mk);

    if (perfect && !locked) {
      rect(g, x+1, y+2, 14, 1, P.gold); rect(g, x+1, y+3, 14, 1, P.goldD);
      rect(g, x+1, y+4, 1, 11, P.gold); rect(g, x+14, y+4, 1, 11, P.gold);
    }

    if (locked) {
      // 暗化 + 斜纹
      rect(g, x, y+2, 16, 18, 'rgba(6,10,18,.5)');
      for (let i = 0; i < 5; i++) rect(g, x + i*4, y+17 - i*3, 3, 1, 'rgba(140,152,172,.22)');
      // 明显的大锁：挂在石碑上方
      const lx = x + 3, ly = y - 8;
      rect(g, lx+2, ly, 6, 1, '#8e99ad');
      rect(g, lx+1, ly+1, 1, 3, '#8e99ad'); rect(g, lx+8, ly+1, 1, 3, '#8e99ad');
      rect(g, lx, ly+4, 10, 7, '#c9a227');
      rect(g, lx, ly+4, 10, 1, '#ffd45e');
      rect(g, lx, ly+10, 10, 1, '#8a6f18');
      rect(g, lx+4, ly+6, 2, 3, '#3a2c05');
      rect(g, lx+4, ly+9, 2, 1, '#3a2c05');
      // 格子四角标记，强调“这个格子被锁住”
      rect(g, x-1, y+1, 3, 1, '#c9a227'); rect(g, x-1, y+1, 1, 3, '#c9a227');
      rect(g, x+14, y+1, 3, 1, '#c9a227'); rect(g, x+16, y+1, 1, 3, '#c9a227');
      rect(g, x-1, y+17, 3, 1, '#c9a227'); rect(g, x-1, y+15, 1, 3, '#c9a227');
      rect(g, x+14, y+17, 3, 1, '#c9a227'); rect(g, x+16, y+15, 1, 3, '#c9a227');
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

  return { T, ROWS, CHW, COLS, CHAPTERS, THEMES, P, KEY,
    blank, load, save, reset, DEFAULT_STARTS, INITIAL: DEFAULT_STARTS, dist, inChapter, chapterOf,
    checkPlace, checkLink, marks,
    makeCtx, rect, ground, pave, roadTile, stele, scratches, glyph, tree, rock, plusMark };
})();
