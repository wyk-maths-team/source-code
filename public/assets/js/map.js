// assets/js/map.js —— 游戏地图主逻辑（从 map.html 分离）

(function () {
'use strict';
var G = window.GP, PX = 3;

// iOS Safari：标签栏/工具栏折叠时会允许整页上下拖动（body overflow:hidden 在触屏下不生效），
// 这里只放行真正的滚动容器，其余纵向拖动一律拦掉。
(function blockPagePan() {
  document.addEventListener('touchmove', function (e) {
    if (e.touches && e.touches.length > 1) { if (e.cancelable) e.preventDefault(); return; }
    var t = e.target;
    while (t && t !== document.documentElement) {
      var st = window.getComputedStyle(t);
      var oy = st.overflowY;
      if ((oy === 'auto' || oy === 'scroll') && t.scrollHeight > t.clientHeight + 1) return;
      t = t.parentElement;
    }
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
})();

// iOS Safari 会把双指手势升级成"整站页面缩放"，导致离开地图后全站卡在放大状态。
// 这里明确拦截页面级手势，双指动作只交给地图自己的 pinch 逻辑。
(function () {
  function block(e) { if (e.cancelable) e.preventDefault(); }
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (t) {
    document.addEventListener(t, block, { passive: false });
  });
  document.addEventListener('touchmove', function (e) {
    if (e.touches && e.touches.length > 1 && e.cancelable) e.preventDefault();
  }, { passive: false });
  // 离开页面时把可能被改动的全局样式恢复，避免影响后续页面
  window.addEventListener('pagehide', function () {
    try {
      document.documentElement.style.overflow = '';
      document.body.style.overflow = '';
      document.body.style.touchAction = '';
    } catch (err) {}
  });
})();
function currentMapKey() {
  var q = '';
  try { q = (new URLSearchParams(location.search).get('map') || '').toUpperCase(); } catch (e) {}
  if (q === 'MO') return 'MO';
  var v = String(location.hash || '').replace(/^#/, '').toUpperCase();
  return v === 'MO' ? 'MO' : 'HA';
}
var MAP_KEY = currentMapKey();
window.addEventListener('hashchange', function () {
  var v = String(location.hash || '').replace(/^#/, '').toUpperCase();
  if (v && v !== 'HA' && v !== 'MO') { location.replace('/hall'); return; }
  var k = currentMapKey();
  if (k === MAP_KEY) return;
  location.replace('/map?map=' + k + '#' + k);
});
var S = { steles: [], starts: [], links: [], config: [], claims: [], user: null, draw: [], energy: 0, quests: [], daily: null, shop: null, submissionAnswerLock: false };
var current = null, currentProblem = null;
var BUSY = new Set();
function busy(k) { if (BUSY.has(k)) return true; BUSY.add(k); return false; }
function unbusy(k) { BUSY.delete(k); }

var cv = document.getElementById('map');
var g = null;

// 画布内部固定 3 倍渲染，尺寸交给 CSS（保持宽高比、铺满高度）
var PXCSS = 3;   // 每个格子实际占用的 CSS 像素
var ZOOM = 1;    // 手指双指缩放倍数
var ZOOM_MIN = 0.8, ZOOM_MAX = 2.2;
var focusDone = false;
function fitScale() {
  var sc = document.getElementById('scroll');
  var availH = Math.max(140, sc.clientHeight || window.innerHeight);
  // 内部渲染倍率：放大时提高分辨率，避免糊
  var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  var smallScreen = Math.min(window.innerWidth, window.innerHeight) < 900;
  var basePx = (coarse || smallScreen) ? 2 : 3;
  var want = Math.max(basePx, Math.min(5, Math.ceil(basePx * Math.max(1, ZOOM))));
  // iOS 单个 canvas 面积上限约 16.7MP，超了画布会直接画不出来；再给内存留裕量，压到 8MP 以内。
  // MO 图 COLS=324，PX=3 就是 11.9MP（46MB），PX=5 会到 33MP —— 这里兜住。
  var BUDGET = 8e6;
  while (want > 1 && G.COLS * G.ROWS * 256 * want * want > BUDGET) want--;
  PX = want;
  var cw = G.COLS * G.T * PX, chh = G.ROWS * G.T * PX;
  if (cv.width !== cw || cv.height !== chh) { cv.width = cw; cv.height = chh; }

  PXCSS = (availH / (G.ROWS * G.T)) * ZOOM;
  if (!isFinite(PXCSS) || PXCSS < 0.25) PXCSS = 3;
  cv.style.width = Math.round(G.COLS * G.T * PXCSS) + 'px';
  cv.style.height = Math.round(G.ROWS * G.T * PXCSS) + 'px';
  g = G.makeCtx(cv, PX);
  return true;
}

// 滚动时让顶部章节栏跟着走（只做 DOM 高亮，绝不触发画布重绘）
(function bindRailFollow() {
  var sc = document.getElementById('scroll');
  var rail = document.getElementById('rail');
  if (!sc || !rail) return;
  var lastCh = 0, raf = 0;
  function sync() {
    raf = 0;
    var cx = ((sc.scrollLeft || 0) + sc.clientWidth / 2) / (PXCSS || 1);
    var ch = chapterOfX(cx);
    if (ch === lastCh) return;
    lastCh = ch;
    var chips = rail.querySelectorAll('.chip');
    if (chips.length !== G.CHAPTERS.length) return;
    Array.prototype.forEach.call(chips, function (b, i) { b.classList.toggle('on', i === ch - 1); });
    // 章节栏不自动滚动，只同步高亮
  }
  sc.addEventListener('scroll', function () { if (!raf) raf = requestAnimationFrame(sync); }, { passive: true });
})();

// 静态层已覆盖整张地图，滚动只移动视口，无需重绘（避免大位图重复 drawImage）

fitScale();
function placed() { return S.steles.filter(function (s) { return s.x !== null && s.x !== undefined; }); }
function focusCurrent() {
  if (focusDone) return;
  var sc = document.getElementById('scroll');
  var list = placed();
  if (!list.length) return;
  focusDone = true;
  var pool = list.filter(function (n) {
    var total = (n.problems || []).length;
    return total && (n.solved || 0) < total && isUnlocked(n);
  }).sort(function (a, b) { return a.x - b.x || a.y - b.y; });
  var target = pool[0] || null;
  if (!target) target = list[0];
  var x = target.x * G.T * PXCSS;
  sc.scrollLeft = Math.max(0, x - sc.clientWidth * 0.35);
  if (sc.scrollHeight > sc.clientHeight + 4) {
    sc.scrollTop = Math.max(0, target.y * G.T * PXCSS - sc.clientHeight / 2);
  }
}

function chapterOfX(x) { return Math.max(1, Math.min(G.CHAPTERS.length, Math.floor(x / G.CHW) + 1)); }
function hasMark(n) { return (n.solved || 0) >= 1; }
function predecessors(id) {
  // 普通连接无向；gate 连接有向（a 是源，b 是目标）
  return S.links.map(function (l) {
    if (l.a === id) return { id: l.b, type: l.type || 'normal', dir: 'out' };
    if (l.b === id) return { id: l.a, type: l.type || 'normal', dir: 'in' };
    return null;
  }).filter(Boolean);
}

function gateSourceIds() {
  var set = {};
  (S.links || []).forEach(function (l) { if ((l.type || 'normal') === 'gate') set[l.a] = true; });
  return set;
}
function onStartTile(n) {
  return (S.starts || []).some(function (p) { return p.x === n.x && p.y === n.y; });
}
function isUnlocked(n) {
  if (onStartTile(n)) return true;          // 起点石碑永远可打（新账号的入口）
  if (n.__forced) return true;              // 死锁兜底
  var preds = predecessors(n.id);
  if (!preds.length) return true;
  // 无向关系 → 只要邻接石碑中有一座已通过即可
  // 被多座魔王水晶瞄准时：必须所有源头都满星才算解锁
  var gates = preds.filter(function (p) { return p.type === 'gate' && p.dir === 'in'; });
  if (gates.length) {
    return gates.every(function (p) {
      var q = S.steles.filter(function (s) { return s.id === p.id; })[0];
      if (!q) return false;
      var total = (q.problems || []).length;
      return total > 0 && (q.solved || 0) >= total;
    });
  }
  return preds.some(function (p) {
    var q = S.steles.filter(function (s) { return s.id === p.id; })[0];
    return q ? hasMark(q) : false;
  });
}

function chapterCfg(n) {
  var c = S.config.filter(function (v) { return v.chapter === n; })[0] || {};
  var steps = (Array.isArray(c.steps) && c.steps.length) ? c.steps : [3, 3, 3, 3, 3, 3];
  var rewards = Array.isArray(c.rewards) ? c.rewards : [];
  var thresholds = [], acc = 0;
  steps.forEach(function (s) { acc += s; thresholds.push(acc); });
  return { steps: steps, rewards: rewards, thresholds: thresholds };
}
function chapterStars(n) {
  var list = placed().filter(function (s) { return chapterOfX(s.x) === n; });
  var total = list.length * 3, got = 0;
  list.forEach(function (s) { got += G.starsOf(s.solved || 0, (s.problems || []).length); });
  return { got: got, total: total };
}
function chapterMarks(n) {
  return placed().filter(function (s) { return chapterOfX(s.x) === n; })
    .reduce(function (a, s) { return a + (s.solved || 0); }, 0);
}

function token() { try { return localStorage.getItem('auth_token') || ''; } catch (e) { return ''; } }
function api(action, method, body) {
  var t = token();
  var headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (t) headers['Authorization'] = 'Bearer ' + t;
  return fetch('/api/game-db?action=' + action + '&map=' + MAP_KEY, {
    method: method || 'GET', headers: headers, body: body ? JSON.stringify(body) : undefined
  }).then(function (r) {
    if (r.status === 401) showSignin();
    return r.json().catch(function () { return {}; }).then(function (d) {
      return { ok: r.ok, status: r.status, data: d || {} };
    });
  });
}
// Targeted answer-lookup shield: cache only this user's currently doable, uncleared map questions.
// Submission list/detail pages read the same-origin localStorage cache for the signed-in username.
function syncSubmissionAnswerLock() {
  var lock = window.MojMapAnswerLock;
  if (!lock || !S || !S.user || !S.user.username) return;
  try {
    lock.writeMapSnapshot(S.user.username, MAP_KEY, S.submissionAnswerLock === true,
      { steles: S.steles || [], starts: S.starts || [], links: S.links || [] }, window.localStorage);
  } catch (e) {}
}

function showSignin() { var v = document.getElementById('signinVeil'); if (v) v.classList.add('on'); }

function syncHud() {
  var tk = document.getElementById('cTok');
  if (tk) tk.textContent = (S.token || 0).toLocaleString('en-US');
  var ne = document.getElementById('cNodes'); if (ne) ne.textContent = placed().length;
  var me2 = document.getElementById('cMarks'); if (me2) me2.textContent = placed().reduce(function (a, s) { return a + (s.solved || 0); }, 0);
  var un = (S.user && S.user.username) || 'PLAYER';
  var ue = document.getElementById('cUser'); if (ue) ue.textContent = un;
  var fe = document.getElementById('cFace'); if (fe) fe.textContent = un.slice(0, 1).toUpperCase();
  var re = document.getElementById('cRate'); if (re) re.textContent = (S.rating || 0).toLocaleString('en-US');
  var en = document.getElementById('cEnergy'); if (en) en.textContent = (S.energy || 0).toLocaleString('en-US');
  var ce = document.getElementById('cEnergyChip'); if (ce) ce.classList.toggle('low', (S.energy || 0) < 4);
  var ab = document.getElementById('adminBtn');
  if (ab) {
    var role = (S.user && S.user.role) || '';
    ab.style.display = (role === 'admin' || role === 'root') ? '' : 'none';
  }
}

function refresh() {
  return api('state').then(function (r) {
    if (r.ok) {
      S = {
        steles: r.data.steles || [], starts: r.data.starts || [], links: r.data.links || [],
        config: r.data.config || [], claims: r.data.claims || [], user: r.data.user || null,
        draw: r.data.draw || [],
        token: r.data.token || 0, rating: r.data.rating || 0,
        energy: Number(r.data.energy) || 0, quests: r.data.quests || [], daily: r.data.daily || null, shop: r.data.shop || null,
        submissionAnswerLock: r.data.submissionAnswerLock === true
      };
      syncSubmissionAnswerLock();
    }
    // 局部更新：道路/水晶数量变了才重建静态层，否则只重画动态层
    var sig = MAP_KEY + '|' +
      ((S && S.steles) || []).map(function (n) { return n.id + ':' + (n.solved || 0); }).join(',') + '|' +
      ((S && S.draw) || []).map(function (st) { return st.id; }).join(',');
    if (sig !== staticSig) { staticSig = sig; markStaticDirty(); }

    var chs = (r.ok && r.data && Array.isArray(r.data.chapters)) ? r.data.chapters : null;
    if (chs && chs.length && G.setChapters) {
      G.setChapters(chs);
      TERRAIN_CV = null;
      buildRail();
      fitScale();
      startReveal();
      var chapterLabel = document.querySelector('.hud .who small');
      if (chapterLabel) chapterLabel.textContent = G.CHAPTERS.length + ' CHAPTERS';
    }
    renderDevilShop(); // refresh
    markRewardDirty();
    draw(); hotspots(); drawReward(); syncHud(); focusCurrent();
  });
}

function drawHallPortal() {
  var S = 2 * G.T, ox = 0, oy = 0, cx = ox + S / 2, cy = oy + S / 2;
  var R = 13;
  // 外圈石框
  for (var dy = -R - 2; dy <= R + 2; dy++) {
    var w = Math.round(Math.sqrt(Math.max(0, (R + 2) * (R + 2) - dy * dy)));
    if (!w) continue;
    if (Math.abs(dy) >= R - 1) {
      G.rect(g, cx - w, cy + dy, w * 2, 1, '#6b5a3a');
      G.rect(g, cx - w, cy + dy, w, 1, '#8a7449');
    }
  }
  // 内部漩涡
  for (var d2 = -R; d2 <= R; d2++) {
    var w2 = Math.round(Math.sqrt(Math.max(0, R * R - d2 * d2)));
    if (!w2) continue;
    var col = d2 < -6 ? '#2b2a6b' : d2 < 0 ? '#4b3fae' : d2 < 6 ? '#6a5cff' : '#8f86ff';
    G.rect(g, cx - w2, cy + d2, w2 * 2, 1, col);
  }
  // 旋臂
  var arms = [[-6,-6,3],[2,-7,2],[-7,2,2],[5,5,3],[-3,6,2],[6,-2,2]];
  arms.forEach(function (a, i) {
    G.rect(g, cx + a[0], cy + a[1], a[2], 1, i % 2 ? '#cfc7ff' : '#eae6ff');
  });
  // 中心亮核
  G.rect(g, cx - 2, cy - 2, 4, 4, '#ffffff');
  G.rect(g, cx - 1, cy - 1, 2, 2, '#ffffff');
  // 外发光
  G.rect(g, cx - 1, cy - R - 3, 2, 2, 'rgba(150,130,255,.5)');
}

// ═════════ 天气粒子层：视口大小的固定画布（不再覆盖整张地图） ═════════
// 原来 #fx 与地图同尺寸（MO 10k×512），每帧整块清屏+重画并把整张画布一起滚动，
// iPad 上非常吃亏。现在只覆盖 .scroll 的可见区域，粒子用地图坐标，靠偏移跟随滚动。
var FX = { started: false, parts: [], bolt: null, nextBolt: 0, last: 0, raf: 0, geom: null };
var FX_VEILS = ['steleVeil', 'cardVeil', 'lootVeil', 'shopVeil', 'helpVeil', 'signinVeil'];

function startWeather() {
  if (FX.started) return;
  FX.started = true;
  var fx = document.getElementById('fx');
  var sc = document.getElementById('scroll');
  var mapCv = document.getElementById('map');
  if (!fx || !sc || !mapCv) return;

  // 挂到 body 下：否则会被 #mapbox 的 will-change/transform 当成定位容器，
  // 还会被当成那张 12k 宽地图的一部分一起滚动。
  if (fx.parentNode !== document.body) document.body.appendChild(fx);

  var c = fx.getContext('2d');
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce) { fx.style.display = 'none'; return; }

  var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  var minFrame = coarse ? 33 : 16;   // 触屏 30fps
  var lastPaint = 0;
  var dpr = 0;
  var geom = { w: 0, h: 0, left: 0, top: 0 };
  FX.geom = geom;

  function syncGeom() {
    var r = sc.getBoundingClientRect();
    var w = Math.max(1, Math.round(r.width));
    var h = Math.max(1, Math.round(r.height));
    var d = Math.min(2, window.devicePixelRatio || 1);   // 上限 2 倍，省填充率
    if (geom.w !== w || geom.h !== h || dpr !== d) {
      geom.w = w; geom.h = h; dpr = d;
      fx.style.width = w + 'px'; fx.style.height = h + 'px';
      fx.width = Math.round(w * d);
      fx.height = Math.round(h * d);
      c.setTransform(d, 0, 0, d, 0, 0);
    }
    if (geom.left !== r.left || geom.top !== r.top) {
      geom.left = r.left; geom.top = r.top;
      fx.style.left = r.left + 'px'; fx.style.top = r.top + 'px';
    }
  }
  syncGeom();
  window.addEventListener('resize', syncGeom);

  function panelOpen() {
    for (var i = 0; i < FX_VEILS.length; i++) {
      var v = document.getElementById(FX_VEILS[i]);
      if (v && v.classList.contains('on')) return true;
    }
    return false;
  }
  function stepPx() { return G.T * (PXCSS || 1); }        // 一格 = 多少 CSS px
  function mapH() { return Math.round(G.ROWS * G.T * (PXCSS || 1)); }

  // 粒子坐标用「地图 CSS 坐标」，滚动时靠 ox/oy 换算到屏幕
  function spawn() {
    var MP = stepPx();
    var vx0 = sc.scrollLeft - 8, vx1 = vx0 + geom.w;
    var chW = G.CHW * MP;
    var cA = Math.max(1, Math.min(G.CHAPTERS.length, Math.floor(vx0 / chW) + 1));
    var cB = Math.max(1, Math.min(G.CHAPTERS.length, Math.floor(vx1 / chW) + 1));
    var cix = cA + Math.floor(Math.random() * (cB - cA + 1));
    var b0 = (cix - 1) * chW, b1 = b0 + chW;
    var sx0 = Math.max(b0, vx0 - 20), sx1 = Math.min(b1, vx1 + 20);
    if (sx1 <= sx0) { sx0 = b0; sx1 = b1; }
    var kind = (cix - 1) % 7;
    var p = {
      ci: cix, kind: kind, r: 1,
      x: sx0 + Math.random() * (sx1 - sx0),
      y: Math.random() * mapH(),
      vx: 0, vy: 0
    };
    if (kind === 0) { p.kind = 'firefly'; p.vy = -3 - Math.random() * 4; p.vx = (Math.random() - .5) * 7; p.r = .9 + Math.random() * .7; p.ph = Math.random() * 6.28; }
    else if (kind === 1) { p.kind = 'sand'; p.vx = 70 + Math.random() * 110; p.vy = 3 + Math.random() * 7; p.len = 4 + Math.random() * 8; }
    else if (kind === 2) { p.kind = 'ember'; p.vy = -7 - Math.random() * 11; p.vx = (Math.random() - .5) * 5; p.r = .8; }
    else if (kind === 3) { p.kind = 'void'; p.vy = -5 - Math.random() * 8; p.vx = (Math.random() - .5) * 4; p.r = 1; }
    else if (kind === 4) { p.kind = 'ash'; p.vy = 8 + Math.random() * 13; p.vx = (Math.random() - .5) * 6; p.r = .7 + Math.random() * .5; }
    else if (kind === 5) { p.kind = 'star'; p.vy = -2 - Math.random() * 3; p.vx = (Math.random() - .5) * 5; p.r = .7; p.ph = Math.random() * 6.28; }
    else { p.kind = 'snow'; p.vy = 6 + Math.random() * 11; p.vx = (Math.random() - .5) * 9; p.r = .6 + Math.random() * .7; }
    FX.parts.push(p);
  }

  function paint(t) {
    var h = geom.h, MH = mapH();
    var ox = 8 - sc.scrollLeft;
    // 地图比视口高时 flex 会按顶部对齐（安全对齐），否则垂直居中
    var oy = (MH > h ? 0 : (h - MH) / 2) - (sc.scrollTop || 0);
    var vx0 = -ox, vx1 = vx0 + geom.w;
    c.clearRect(0, 0, geom.w, h);
    var dt = Math.min(0.05, (t - (FX.last || t)) / 1000);
    FX.last = t;

    var want = Math.min(coarse ? 80 : 150, Math.round(geom.w / (coarse ? 26 : 13)));
    for (var i = FX.parts.length - 1; i >= 0; i--) {
      var q = FX.parts[i];
      if (q.x < vx0 - 90 || q.x > vx1 + 90 || q.y < -90 || q.y > MH + 90) FX.parts.splice(i, 1);
    }
    while (FX.parts.length < want) spawn();

    for (var j = FX.parts.length - 1; j >= 0; j--) {
      var p = FX.parts[j];
      p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.y < -60) { p.y = MH + 60; p.x = vx0 + Math.random() * geom.w; }
      else if (p.y > MH + 60) { p.y = -60; p.x = vx0 + Math.random() * geom.w; }
      var sx = p.x + ox, sy = p.y + oy;
      if (sx < -30 || sx > geom.w + 30) continue;
      if (p.kind === 'sand') {
        c.strokeStyle = 'rgba(238,208,132,.62)'; c.lineWidth = 1;
        c.beginPath(); c.moveTo(sx, sy); c.lineTo(sx - p.len, sy - 1); c.stroke();
      } else if (p.kind === 'firefly') {
        var fl = 0.35 + 0.65 * Math.abs(Math.sin(t * 0.003 + p.ph));
        c.globalAlpha = fl; c.fillStyle = '#ffe98a'; c.fillRect(sx, sy, p.r * 2, p.r * 2);
        c.globalAlpha = fl * 0.25; c.fillStyle = '#ffd45e'; c.fillRect(sx - p.r * 2, sy - p.r * 2, p.r * 6, p.r * 6);
      } else if (p.kind === 'snow') {
        c.fillStyle = 'rgba(235,245,255,.85)'; c.fillRect(sx, sy, p.r, p.r);
      } else if (p.kind === 'ash') {
        c.fillStyle = 'rgba(190,180,170,.55)'; c.fillRect(sx, sy, p.r, p.r);
      } else if (p.kind === 'void') {
        c.fillStyle = 'rgba(170,110,255,.85)'; c.fillRect(sx, sy, p.r, p.r);
        c.globalAlpha = 0.2; c.fillStyle = '#9b5bff'; c.fillRect(sx - p.r * 2, sy - p.r * 2, p.r * 6, p.r * 6);
      } else if (p.kind === 'star') {
        var tw = 0.4 + 0.6 * Math.abs(Math.sin(t * 0.002 + p.ph));
        c.globalAlpha = tw; c.fillStyle = 'rgba(190,230,255,.9)'; c.fillRect(sx, sy, p.r, p.r);
      } else {
        c.fillStyle = p.kind === 'ember' ? 'rgba(255,170,90,.75)' : 'rgba(200,220,255,.6)';
        c.fillRect(sx, sy, p.r, p.r);
      }
      c.globalAlpha = 1;
    }

    // 闪电：只在视口内随机落下
    if (!FX.bolt || t - FX.bolt.t > 260) {
      if (t > FX.nextBolt) {
        FX.bolt = { t: t, x: vx0 + Math.random() * geom.w };
        FX.nextBolt = t + 2400 + Math.random() * 3200;
      } else { FX.bolt = null; }
    }
    if (FX.bolt) {
      var age = (t - FX.bolt.t) / 260;
      c.globalAlpha = 0.10 * (1 - age); c.fillStyle = '#cfe4ff';
      c.fillRect(0, 0, geom.w, h);
      c.globalAlpha = 1 - age; c.strokeStyle = '#eaf4ff'; c.lineWidth = 2;
      c.beginPath();
      var bx = FX.bolt.x + ox, by = 0; c.moveTo(bx, by);
      for (var s = 0; s < 6; s++) { bx += (Math.random() - .5) * 26; by += h * 0.15; c.lineTo(bx, by); }
      c.stroke(); c.globalAlpha = 1;
    }
  }

  function loop(t) {
    if (panelOpen()) { FX.raf = requestAnimationFrame(loop); return; }   // 面板打开时暂停绘制
    syncGeom();
    if (t - lastPaint >= minFrame) { lastPaint = t; paint(t); }
    FX.raf = requestAnimationFrame(loop);
  }
  FX.raf = requestAnimationFrame(loop);
}

var TERRAIN_CV = null;
var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function buildTerrain() {
  var rows = MAP_KEY === 'MO' ? (window.MAP_TERRAIN_MO || []) : (window.MAP_TERRAIN || []);
  var opts = MAP_KEY === 'MO' ? { noise: 0.05, grad: 0.05 } : { noise: 0.09, grad: 0.09 };
  TERRAIN_CV = G.terrainCanvas(rows, window.MAP_PALETTE || [], 2, opts);
}

var REVEAL = { on: false, t0: 0, dur: 460, blocks: [] };

function buildRevealBlocks() {
  var BW = 32, BH = 32;
  var cols = Math.ceil(cv.width / BW), rows = Math.ceil(cv.height / BH);
  var arr = [];
  for (var y = 0; y < rows; y++) for (var x = 0; x < cols; x++) arr.push([x * BW, y * BH]);
  for (var i = arr.length - 1; i > 0; i--) {
    var j = (Math.random() * (i + 1)) | 0;
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  REVEAL.blocks = arr;
}

function drawDevilPass(ctx, ox, oy, s) {
  // 16×16 像素：紫色卡片 + 金边 + 恶魔角 + 眼睛
  var PX0 = s / 16;
  function px(x, y, w, hh, c) { ctx.fillStyle = c; ctx.fillRect(ox + x * PX0, oy + y * PX0, w * PX0, hh * PX0); }
  px(2, 3, 12, 11, '#1a1030');        // 卡底
  px(2, 3, 12, 1, '#7b4fd6');         // 上边
  px(2, 13, 12, 1, '#4a2e86');        // 下边
  px(2, 3, 1, 11, '#7b4fd6');
  px(13, 3, 1, 11, '#4a2e86');
  px(4, 5, 8, 6, '#2a1a4a');          // 内框
  // 恶魔角
  px(4, 2, 1, 2, '#e0b74a'); px(5, 1, 1, 2, '#ffd45e');
  px(11, 2, 1, 2, '#e0b74a'); px(10, 1, 1, 2, '#ffd45e');
  // 眼睛
  px(6, 7, 2, 2, '#ff5f6d'); px(9, 7, 2, 2, '#ff5f6d');
  px(6, 7, 1, 1, '#ffd0d4'); px(9, 7, 1, 1, '#ffd0d4');
  // 底部符文
  px(5, 11, 1, 1, '#ffd45e'); px(7, 11, 2, 1, '#ffd45e'); px(10, 11, 1, 1, '#ffd45e');
}

function startReveal() {
  // 入场像素动画已移除，直接绘制
  REVEAL.on = false;
  draw();
  return;

  buildRevealBlocks();
  REVEAL.on = true;
  REVEAL.t0 = performance.now();
  var fxLayer = document.getElementById('fx');
  if (fxLayer) fxLayer.style.opacity = '0';
  (function tick() {
    var k = (performance.now() - REVEAL.t0) / REVEAL.dur;
    draw();
    if (k < 1) { requestAnimationFrame(tick); return; }
    REVEAL.on = false;
    if (fxLayer) fxLayer.style.opacity = '';
    draw(); hotspots(); drawReward();
  })();
}

function paintReveal(k) {
  g.fillStyle = '#05080f';
  g.fillRect(0, 0, cv.width, cv.height);
  var n = Math.ceil(REVEAL.blocks.length * k);
  for (var i = 0; i < n; i++) {
    var b = REVEAL.blocks[i];
    g.drawImage(TERRAIN_CV, b[0], b[1], 32, 32, b[0], b[1], 32, 32);
  }
}

var dynSteles = {};   // 正在播放解锁演出的水晶：从静态层剔除，逐帧动态绘制
var STATIC_CV = null, staticDirty = true, staticSig = '', scrollRaf = 0;

function markStaticDirty() { staticDirty = true; }

var DETAIL_SETS = {
  meadow: 'TtBfFbS', orchard: 'TYbHHf', dusk: 'DRCd', hollow: 'DCRm', abyss: 'CRDd',
  span: 'RCSL', crossing: 'RCLS', forest: 'TtTB', desert: 'RcRs', snow: 'Rr', cave: 'CRD'
};

function hash2(x, y) {
  var h = (x * 73856093) ^ (y * 19349663);
  h = (h ^ (h >> 13)) * 1274126177;
  return (h ^ (h >> 16)) >>> 0;
}

function drawGroundDetail() {
  var decoRows = MAP_KEY === 'MO' ? (window.MAP_DECOR_MO || []) : (window.MAP_DECOR || []);
  var occ = {};
  placed().forEach(function (n) { occ[n.x + ',' + n.y] = 1; });
  (S.draw || []).forEach(function (st) {
    (st.p || []).forEach(function (q) {
      var tx = Math.floor(q[0]), ty = Math.floor(q[1]);
      for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) occ[(tx + dx) + ',' + (ty + dy)] = 1;
    });
  });
  for (var ty = 0; ty < G.ROWS; ty++) {
    var drow = decoRows[ty] || '';
    for (var tx = 0; tx < G.COLS; tx++) {
      var sym = drow.charAt(tx);
      if (sym && sym !== '.') continue;                 // 已有手工装饰
      if (occ[tx + ',' + ty]) continue;                 // 水晶或道路
      var h = hash2(tx, ty);
      if (h % 9 !== 0) continue;                        // 密度约 1/9 格
      var chObj = G.chapterOf(tx);
      var th = (chObj && chObj.theme) || 'meadow';
      var set = DETAIL_SETS[th] || DETAIL_SETS.meadow;
      var pick = set.charAt(h % set.length);
      G.deco(g, th, pick, tx * G.T, ty * G.T);
    }
  }
}

function buildStatic() {
  if (!STATIC_CV) STATIC_CV = document.createElement('canvas');
  if (STATIC_CV.width !== cv.width || STATIC_CV.height !== cv.height) {
    STATIC_CV.width = cv.width; STATIC_CV.height = cv.height;
  }
  var sg = G.makeCtx(STATIC_CV, PX);
  sg.imageSmoothingEnabled = false;
  sg.clearRect(0, 0, cv.width, cv.height);
  var real = g;
  g = sg;
  try {
    g.drawImage(TERRAIN_CV, 0, 0, cv.width, cv.height);
    for (var gx = 0; gx <= G.COLS; gx++) {
      var lineC = (gx % G.CHW === 0) ? 'rgba(0,0,0,.28)' : 'rgba(255,255,255,.045)';
      G.rect(g, gx * G.T, 0, 1, G.ROWS * G.T, lineC);
    }
    for (var gy = 0; gy <= G.ROWS; gy++) G.rect(g, 0, gy * G.T, G.COLS * G.T, 1, 'rgba(255,255,255,.045)');
    var occ = {};
    placed().forEach(function (n) { occ[n.x + ',' + n.y] = 1; });
    var decoRows = MAP_KEY === 'MO' ? (window.MAP_DECOR_MO || []) : (window.MAP_DECOR || []);
    for (var ty = 0; ty < G.ROWS; ty++) {
      var drow = decoRows[ty] || '';
      for (var tx = 0; tx < G.COLS; tx++) {
        var sym = drow.charAt(tx);
        if (!sym || sym === '.' || occ[tx + ',' + ty]) continue;
        var chO = G.chapterOf(tx);
        G.deco(g, (chO && chO.theme) || 'meadow', sym, tx * G.T, ty * G.T);
      }
    }
    drawGroundDetail();
    (S.draw || []).forEach(function (st) { G.paintStroke(g, st); });
    if (typeof drawHallPortal === 'function') drawHallPortal();
    if (typeof drawShopIcon === 'function') drawShopIcon();
    (S.starts || []).forEach(function (pt) {
      if (!placed().some(function (n) { return n.x === pt.x && n.y === pt.y; })) G.plusMark(g, pt.x * G.T, pt.y * G.T);
    });
    var gs = gateSourceIds();
    placed().forEach(function (n) {
      if (dynSteles[n.id]) return;          // 演出中的水晶交给动态层
      var isGate = !!gs[n.id];
      G.stele(g, { x: n.x, y: n.y, label: n.id, problems: n.problems, solved: n.solved || 0,
        locked: !isUnlocked(n), unlock: n.unlock || 0, big: isGate, gateBase: isGate });
    });
  } finally {
    g = real;
  }
  staticDirty = false;
}

function visibleRange() {
  var sc = document.getElementById('scroll');
  var k = PXCSS || 1;
  var x0 = Math.max(0, (sc.scrollLeft || 0) / k - 96);
  var x1 = x0 + (sc.clientWidth || window.innerWidth) / k + 192;
  return [x0, x1];
}

function draw() {
  if (!g) fitScale();
  if (!TERRAIN_CV) buildTerrain();
  g.imageSmoothingEnabled = false;
  if (REVEAL.on) {
    paintReveal(Math.min(1, (performance.now() - REVEAL.t0) / REVEAL.dur));
    return;
  }
  var liveSig = MAP_KEY + '|' + placed().map(function (n) { return n.id + ':' + (n.solved || 0); }).join(',');
  if (liveSig !== staticSig) { staticSig = liveSig; staticDirty = true; }
  if (staticDirty) buildStatic();
  g.drawImage(STATIC_CV, 0, 0, cv.width, cv.height);

  ensurePlayable();

  Object.keys(dynSteles).forEach(function (id) {
    var n = placed().filter(function (q) { return q.id === id; })[0];
    if (!n) { delete dynSteles[id]; return; }
    var isGate = !!gateSourceIds()[id];
    G.stele(g, { x: n.x, y: n.y, label: n.id, problems: n.problems, solved: n.solved || 0,
      locked: !isUnlocked(n), unlock: n.unlock || 0, big: isGate, gateBase: isGate });
  });
  drawUnlockFx();
  startWeather();
}

// ═════════ 解锁演出：蓝色射线 6s + 锁碎裂 + 渐变成蓝 ═════════
var unlockFx = [], lazerFx = [], unlockRaf = 0, unlockLastFrame = 0;

function unlockIdSet() {
  return placed().filter(function (n) { return isUnlocked(n); }).map(function (n) { return n.id; });
}

var ITEMS = { devilpass: 0 }, shopMode = 'shop', shopQty = 1;

  function fmtK(n){
    n = Math.round(n);
    if (n >= 1000000) { var v = n / 1000000; return (Math.round(v * 100) / 100) + 'M'; }
    return Math.round(n / 1000) + 'K';
  }
  function fmtClock(ms){
    ms = Math.max(0, ms | 0);
    var h = Math.floor(ms / 3600000), mi = Math.floor(ms % 3600000 / 60000), se = Math.floor(ms % 60000 / 1000);
    return (h ? h + ':' : '') + ('0' + mi).slice(-2) + ':' + ('0' + se).slice(-2);
  }
  function renderDevilShop(){
    var box = document.getElementById('devilTiers');
    var shop = S.shop;
    if (!box || !shop) return;
    var html = '';
    (shop.tiers || []).forEach(function (t) {
      html += '<button class="shopBuy" data-buy-n="' + t.n + '">' +
        '<span class="qty">×' + t.n + '</span>' +
        '<span class="price">' + fmtK(t.total) + '</span>' +
        '<em class="anchor">' + fmtK((shop.anchor || 300000) * t.n) + '</em></button>';
    });
    var f = shop.flash || {};
    html += '<div class="flashBar' + (f.active ? ' on' : '') + '">' +
      (f.active ? 'FLASH 15% OFF · ENDS IN <b id="flashClock">' + fmtClock(f.endsInMs) + '</b>'
                : 'FLASH SALE IN <b id="flashClock">' + fmtClock(f.nextInMs) + '</b>') + '</div>';
    box.innerHTML = html;
  }
  function passPop(n){
    var old = document.getElementById('passPop'); if (old) old.remove();
    var show = Math.min(n, 30);
    var cols = Math.min(10, Math.max(1, Math.ceil(Math.sqrt(show))));
    var box = document.createElement('div');
    box.id = 'passPop'; box.className = 'passPop';
    box.style.gridTemplateColumns = 'repeat(' + cols + ', 44px)';
    document.body.appendChild(box);
    for (var i = 0; i < show; i++) {
      (function (i) {
        var c = document.createElement('canvas');
        c.width = 64; c.height = 64;
        try { drawDevilPass(c.getContext('2d'), 0, 0, 64); } catch (e) {}
        box.appendChild(c);
        setTimeout(function () { c.classList.add('in'); }, i * 55);
      })(i);
    }
    setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, 900 + show * 55);
  }

function syncShop() {
  var a = document.getElementById('devilHave'); if (a) a.textContent = ITEMS.devilpass;
  var b = document.getElementById('useHave'); if (b) b.textContent = ITEMS.devilpass;
  var c = document.getElementById('useQty'); if (c) c.textContent = shopQty;
  renderDevilShop();
  var d = document.getElementById('shopDevil'); if (d) d.style.display = shopMode === 'use' ? 'none' : 'flex';
  var e = document.getElementById('useRow'); if (e) e.style.display = shopMode === 'use' ? 'flex' : 'none';
  var t = document.getElementById('shopTitle'); if (t) t.textContent = shopMode === 'use' ? 'DEVIL PASS' : 'SHOP';
  var q = document.getElementById('useQty'); if (q) q.textContent = shopQty;
}

function loadItems() {
  api('items').then(function (r) {
    if (r.ok && r.data && r.data.items) ITEMS.devilpass = r.data.items.devilpass || 0;
    syncShop();
  });
}

function openShop(mode) {
  shopMode = mode || 'shop';
  shopQty = 1;
  var v = document.getElementById('shopVeil');
  if (!v) return;
  v.classList.add('on');
  syncShop();
  loadItems();
}

// 通行证使用动画：逐张从虚空出现 → 飞向目标 → 消失
window.__playPassAnimation = function (list, fail) { return playPassAnimation(list, fail); };

function shatterPass(c) {
  var layer = document.getElementById('passLayer');
  if (!layer || !c) return;
  var lr = layer.getBoundingClientRect();
  var r = c.getBoundingClientRect();
  var bx = r.left - lr.left, by = r.top - lr.top;
  for (var i = 0; i < 9; i++) {
    var sh = document.createElement('canvas');
    sh.width = 64; sh.height = 64;
    try { drawDevilPass(sh.getContext('2d'), 0, 0, 64); } catch (e) {}
    sh.style.cssText = 'position:absolute;width:11px;height:11px;image-rendering:pixelated;' +
      'left:' + bx + 'px;top:' + by + 'px;opacity:1;transition:all .55s cubic-bezier(.2,.8,.3,1);' +
      'filter:drop-shadow(0 0 6px rgba(255,80,80,.8))';
    layer.appendChild(sh);
    (function (el) {
      requestAnimationFrame(function () {
        el.style.left = (bx + (Math.random() * 160 - 80)) + 'px';
        el.style.top = (by + (Math.random() * 140 - 40)) + 'px';
        el.style.opacity = '0';
        el.style.transform = 'rotate(' + ((Math.random() * 540) | 0) + 'deg) scale(.5)';
      });
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 700);
    })(sh);
  }
  if (c.parentNode) c.parentNode.removeChild(c);
}

function playPassAnimation(list, fail) {
  var layer = document.getElementById('passLayer');
  if (!layer) {
    layer = document.createElement('div');
    layer.id = 'passLayer';
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:60';
    document.body.appendChild(layer);
  }
  var detailOpen = document.getElementById('steleVeil').classList.contains('on');
  var cvBig = document.getElementById('bigStele');
  var baseX = innerWidth / 2, baseY = detailOpen ? innerHeight * 0.45 : innerHeight * 0.5;
  list.forEach(function (it, idx) {
    setTimeout(function () {
      var c = document.createElement('canvas');
      c.width = 64; c.height = 64;
      drawDevilPass(c.getContext('2d'), 0, 0, 64);
      c.style.cssText = 'position:absolute;width:44px;height:44px;image-rendering:pixelated;z-index:2;' +
        'left:' + (baseX - 22) + 'px;top:-70px;opacity:0;' +
        'filter:drop-shadow(0 0 14px rgba(170,90,255,.95));transition:all .62s cubic-bezier(.25,.9,.3,1)';
      layer.appendChild(c);

      // 详情页打开时：飞向该题对应的珠子
      var target = { x: baseX + (Math.random() - 0.5) * 220, y: baseY + (Math.random() - 0.5) * 90 };
      if (detailOpen && cvBig && window.__bigBeads) {
        var bead = null;
        for (var bi = 0; bi < window.__bigBeads.length; bi++) {
          if (window.__bigBeads[bi].pid === it.pid) { bead = window.__bigBeads[bi]; break; }
        }
        if (bead) {
          var br = cvBig.getBoundingClientRect();
          target = {
            x: br.left + bead.x * (br.width / cvBig.width),
            y: br.top + bead.y * (br.height / cvBig.height)
          };
        }
      }
      requestAnimationFrame(function () {
        c.style.opacity = '1';
        c.style.left = (target.x - 22) + 'px';
        c.style.top = (target.y - 22) + 'px';
        c.style.transform = 'rotate(' + (Math.random() * 30 - 15) + 'deg) scale(1.05)';
      });
      // 命中：珠子爆金光
      setTimeout(function () {
        if (fail) {
          // 失败：原地抽搐 → 珠子闪红环 → 通行证碎成渣
          ballLoop.failPid = it.pid || null; ballLoop.failAt = performance.now();
          var jx = parseFloat(c.style.left) || 0, jy = parseFloat(c.style.top) || 0, jn = 0;
          var jt = setInterval(function () {
            jn++;
            c.style.left = (jx + (Math.random() * 12 - 6)) + 'px';
            c.style.top = (jy + (Math.random() * 12 - 6)) + 'px';
            c.style.opacity = jn % 2 ? '1' : '.35';
            c.style.filter = 'drop-shadow(0 0 10px rgba(255,70,70,.95))';
            if (jn >= 9) {
              clearInterval(jt);
              if (detailOpen && it.pid) { ballLoop.popPid = it.pid; ballLoop.popAt = performance.now(); }
              shatterPass(c);
            }
          }, 55);
        } else {
          c.style.opacity = '0';
          c.style.transform = 'scale(.35) rotate(120deg)';
          if (detailOpen && it.pid) { ballLoop.popPid = it.pid; ballLoop.popAt = performance.now(); }
        }
      }, 640);
      setTimeout(function () { if (c.parentNode) c.parentNode.removeChild(c); }, 1000);
    }, idx * 340);
  });
}

function animatePassUnlocks(beforeIds, touchedSteleIds) {
  var after = unlockIdSet();
  var fresh = after.filter(function (id) { return beforeIds.indexOf(id) < 0; });
  if (fresh.length) {
    var src = placed().filter(function (n) { return touchedSteleIds.indexOf(n.id) >= 0; })[0] || placed()[0];
    var fxBefore = after.filter(function (id) { return beforeIds.indexOf(id) >= 0; });
    if (src) triggerUnlockFx(src, fxBefore);
  }
  // 因通行证而满星的碑：发射激光
  touchedSteleIds.forEach(function (id) {
    var n = placed().filter(function (q) { return q.id === id; })[0];
    if (!n) return;
    var total = (n.problems || []).length;
    if (total && (n.solved || 0) >= total) pushLazer(n.x * G.T + 8, n.y * G.T + 5.5);
  });
}

function closeAllVeils() {
  // 题卡（cardVeil）交给 shatterCard 播碎裂动画，这里不碰
  ['steleVeil', 'helpVeil', 'shopVeil'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.classList.remove('on');
  });
}

function unlockRepaint(durationMs) {
  var until = performance.now() + (durationMs || 3200);
  (function tick() {
    if (performance.now() > until) return;
    markStaticDirty(); draw();
    setTimeout(tick, 320);
  })();
}

function triggerUnlockFx(source, beforeIds) {
  closeAllVeils();
  var after = unlockIdSet();
  after.forEach(function (id) {
    if (beforeIds.indexOf(id) >= 0) return;
    var t = placed().filter(function (n) { return n.id === id; })[0];
    if (!t) return;
    var shards = [];
    for (var i = 0; i < 6; i++) {
      shards.push({ a: (Math.PI * 2 * i) / 6 + Math.random() * 0.5, s: 10 + Math.random() * 16, sz: 1 + Math.floor(Math.random() * 2) });
    }
    dynSteles[id] = true;
    unlockFx.push({
      toId: id,
      from: { x: source.x, y: source.y },
      to: { x: t.x, y: t.y },
      t0: performance.now(),
      dur: 6000,
      shards: shards,
    });
  });
  var had = unlockFx.length > 0;
  if (had) { markStaticDirty(); draw(); startUnlockLoop(); }
  return had;
}

function startUnlockLoop() {
  if (unlockRaf) return;
  function tick() {
    if (!unlockFx.length) { unlockRaf = 0; draw(); hotspots(); return; }
    var now = performance.now();
    if (now - unlockLastFrame >= 33) { unlockLastFrame = now; draw(); }
    unlockRaf = requestAnimationFrame(tick);
  }
  unlockRaf = requestAnimationFrame(tick);
}

var lazerCv = null, lazerCtx = null, lazerRaf = 0;

function pushLazer(x, y) {
  // x,y 是地图虚拟像素坐标（非格坐标）
  lazerFx.push({ x: x, y: y, t0: performance.now(), dur: 2400 });
  startLazerLoop();
}

function startLazerLoop() {
  if (lazerRaf) return;
  function tick() {
    paintLazer();
    if (!lazerFx.length) { lazerRaf = 0; return; }
    lazerRaf = requestAnimationFrame(tick);
  }
  lazerRaf = requestAnimationFrame(tick);
}

function ensureLazerCanvas() {
  if (lazerCv) return;
  lazerCv = document.createElement('canvas');
  lazerCv.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:24';
  document.body.appendChild(lazerCv);
  lazerCtx = lazerCv.getContext('2d');
}

function paintLazer() {
  if (!lazerFx.length) {
    if (lazerCtx) { var d = window.devicePixelRatio || 1; lazerCtx.clearRect(0, 0, lazerCv.width / d, lazerCv.height / d); }
    return;
  }
  ensureLazerCanvas();
  var dpr = window.devicePixelRatio || 1;
  var W = window.innerWidth, H = window.innerHeight;
  if (lazerCv.width !== Math.round(W * dpr) || lazerCv.height !== Math.round(H * dpr)) {
    lazerCv.width = Math.round(W * dpr);
    lazerCv.height = Math.round(H * dpr);
  }
  lazerCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  lazerCtx.clearRect(0, 0, W, H);
  var rect = cv.getBoundingClientRect();
  var pxcss = rect.width / (G.COLS * G.T);
  var now = performance.now();
  for (var i = lazerFx.length - 1; i >= 0; i--) {
    var L = lazerFx[i];
    var p2 = (now - L.t0) / L.dur;
    if (p2 >= 1) { lazerFx.splice(i, 1); continue; }
    var sx = rect.left + L.x * pxcss;
    var sy = rect.top + L.y * pxcss;
    var unit = Math.max(1, pxcss);
    var w = Math.max(3, 13 * (1 - p2 * 0.5)) * unit;
    var a = (1 - p2) * (1 - p2);
    var grad = lazerCtx.createLinearGradient(sx, sy, sx, -60);
    grad.addColorStop(0, 'rgba(215,245,255,' + (0.95 * a) + ')');
    grad.addColorStop(0.45, 'rgba(140,215,255,' + (0.55 * a) + ')');
    grad.addColorStop(1, 'rgba(110,190,255,0)');
    lazerCtx.fillStyle = grad;
    lazerCtx.fillRect(sx - w / 2, -60, w, sy + 60);
    lazerCtx.fillStyle = 'rgba(255,255,255,' + (0.9 * a) + ')';
    lazerCtx.fillRect(sx - Math.max(1, w * 0.18), -60, Math.max(2, w * 0.36), sy + 60);
    var flash = Math.max(0, 1 - p2 * 3.2);
    if (flash > 0) {
      var r = 22 * unit * (1 + p2 * 0.8);
      var g2 = lazerCtx.createRadialGradient(sx, sy, 0, sx, sy, r);
      g2.addColorStop(0, 'rgba(255,255,255,' + (0.75 * flash) + ')');
      g2.addColorStop(0.5, 'rgba(160,225,255,' + (0.35 * flash) + ')');
      g2.addColorStop(1, 'rgba(140,215,255,0)');
      lazerCtx.fillStyle = g2;
      lazerCtx.beginPath(); lazerCtx.arc(sx, sy, r, 0, 6.2832); lazerCtx.fill();
    }
  }
}

function drawUnlockFx() {
  if (!unlockFx.length) return;
  var now = performance.now();
  for (var i = unlockFx.length - 1; i >= 0; i--) {
    var fx = unlockFx[i];
    var p = (now - fx.t0) / fx.dur;
    var target = placed().filter(function (q) { return q.id === fx.toId; })[0];
    if (p >= 1) {
      if (target) target.unlock = 0;
      delete dynSteles[fx.toId];
      markStaticDirty();
      unlockFx.splice(i, 1);
      // 完全解锁：向天发射水晶大小的激光
      // 以水晶绘制的实际中心为准（水晶底座中心在 y+5.5 而非格中心）
      var tn = placed().filter(function (q) { return q.id === fx.toId; })[0];
      var lx = (tn ? tn.x : fx.to.x) * G.T + 8;
      var ly = (tn ? tn.y : fx.to.y) * G.T + 5.5;
      pushLazer(lx, ly);
      continue;
    }
    if (target) target.unlock = Math.min(1, Math.pow(p, 0.65));

    var ax = fx.from.x * G.T + 8, ay = fx.from.y * G.T + 8;
    var bx = fx.to.x * G.T + 8, by = fx.to.y * G.T + 8;
    var fade = p < 0.82 ? 1 : Math.max(0, 1 - (p - 0.82) / 0.18);

    // 射线主体（像素方块步进，带轻微抖动）
    var dist = Math.hypot(bx - ax, by - ay);
    var steps = Math.max(24, Math.min(220, Math.round(dist / 2.5)));
    for (var k = 0; k <= steps; k++) {
      var q = k / steps;
      var wob = Math.sin(q * 22 + now / 130) * 1.2;
      var px2 = ax + (bx - ax) * q + wob;
      var py2 = ay + (by - ay) * q + Math.cos(q * 18 + now / 160) * 1.2;
      var core = q > 0.12 && q < 0.92;
      G.rect(g, px2 - 2.5, py2 - 2.5, 5, 5, 'rgba(110,195,255,' + (0.22 * fade) + ')');
      G.rect(g, px2 - 1.5, py2 - 1.5, 3.5, 3.5, 'rgba(140,212,255,' + (0.68 * fade) + ')');
      if (core) G.rect(g, px2 - 1, py2 - 1, 2, 2, 'rgba(240,252,255,' + (0.95 * fade) + ')');
    }
    // 流动亮点
    for (var m = 0; m < 3; m++) {
      var t2 = ((now / 900) + m / 3) % 1;
      var lx = ax + (bx - ax) * t2, ly = ay + (by - ay) * t2;
      G.rect(g, lx - 1, ly - 1, 3, 3, 'rgba(255,255,255,' + (0.9 * fade) + ')');
      G.rect(g, lx - 3, ly - 3, 7, 7, 'rgba(120,200,255,' + (0.18 * fade) + ')');
    }
    // 目标端光晕
    var pulse = 0.5 + 0.5 * Math.sin(now / 180);
    G.rect(g, bx - 9, by - 9, 18, 18, 'rgba(120,200,255,' + (0.12 + 0.1 * pulse) * fade + ')');

    // 锁碎片（前 1.6 秒）
    var el = now - fx.t0;
    if (el < 1600) {
      var k2 = el / 1600;
      var alpha = Math.max(0, 1 - k2);
      fx.shards.forEach(function (s) {
        var r = k2 * s.s * 2.2;
        var sx = bx + Math.cos(s.a) * r;
        var sy = by - 4 + Math.sin(s.a) * r + k2 * k2 * 18;
        G.rect(g, sx, sy, s.sz + 1, s.sz + 1, 'rgba(226,232,242,' + alpha.toFixed(2) + ')');
        G.rect(g, sx, sy, s.sz, s.sz, 'rgba(255,255,255,' + (alpha * 0.7).toFixed(2) + ')');
      });
    }
  }
}

function drawShopIcon() {
  var x = 1 * G.T, y = 14 * G.T, S = 2 * G.T;
  G.rect(g, x, y, S, S, 'rgba(12,8,26,.92)');
  G.rect(g, x, y, S, 2, '#7b4fd6');
  G.rect(g, x, y + S - 2, S, 2, '#8c6ff0');
  var cx2 = x + S / 2;
  G.rect(g, cx2 - 9, y + 8, 18, 4, '#b8860b');      // 遮阳棚
  G.rect(g, cx2 - 8, y + 12, 16, 9, '#2a1a4a');     // 柜台
  G.rect(g, cx2 - 8, y + 12, 16, 1, '#7b4fd6');
  G.rect(g, cx2 - 4, y + 15, 8, 5, '#ffd43b');      // 金币
  G.rect(g, cx2 - 2, y + 16, 4, 2, '#fff2b8');
  G.rect(g, cx2 - 8, y + 22, 16, 2, '#4a2e86');
}

var lastEnsure = 0;
function ensurePlayable() {
  var now = performance.now();
  if (now - lastEnsure < 800) return;
  lastEnsure = now;
  var list = placed();
  list.forEach(function (n) { n.__forced = false; });
  var open = list.filter(function (n) {
    var total = (n.problems || []).length;
    return total && (n.solved || 0) < total && isUnlocked(n);
  });
  if (open.length) return;
  var next = list.filter(function (n) {
    var total = (n.problems || []).length;
    return total && (n.solved || 0) < total;
  }).sort(function (a, b) { return a.x - b.x || a.y - b.y; })[0];
  if (next) {
    next.__forced = true;
    setTimeout(function () { toast('NO PATH · UNLOCKED ' + next.id); }, 400);
  }
}

function hotspots() {
  ensurePlayable();
  var host = document.getElementById('hits');
  host.innerHTML = '';
  var hall = document.createElement('div');
  hall.className = 'hot hall';
  hall.style.left = '0px';
  hall.style.top = '0px';
  hall.style.width = (2 * G.T) * PXCSS + 'px';
  hall.style.height = (2 * G.T) * PXCSS + 'px';
  hall.title = 'RETURN TO HALL';
  hall.onclick = function () { location.href = '/hall'; };
  host.appendChild(hall);

  var shopHot = document.createElement('div');
  shopHot.className = 'hot shop';
  shopHot.style.left = (1 * G.T) * PXCSS + 'px';
  shopHot.style.top = (14 * G.T) * PXCSS + 'px';
  shopHot.style.width = (2 * G.T) * PXCSS + 'px';
  shopHot.style.height = (2 * G.T) * PXCSS + 'px';
  shopHot.title = 'SHOP';
  shopHot.onclick = function () { openShop('shop'); };
  host.appendChild(shopHot);

  placed().forEach(function (n) {
    var d = document.createElement('div');
    d.className = 'hot';
    d.style.left = (n.x * G.T) * PXCSS + 'px';
    d.style.top = (n.y * G.T - 10) * PXCSS + 'px';
    d.style.width = 16 * PXCSS + 'px';
    d.style.height = 30 * PXCSS + 'px';
    if (isUnlocked(n)) d.onclick = function () { openStele(n); };
    else { d.style.cursor = 'not-allowed'; d.onclick = function () { toast('LOCKED · CLEAR PREVIOUS STELE'); }; }
    host.appendChild(d);
  });
}

var CH_COLORS = ['#63c46f', '#e0a83f', '#a07bff', '#7fb0ff', '#2fd3b0', '#8fa3bd', '#c07bff'];
var lastCh = 0, chFxTimer = 0;

function playChapterFx(ch) {
  var bar = document.getElementById('rBar');
  if (!bar) return;
  bar.style.setProperty('--chc', CH_COLORS[(ch - 1) % CH_COLORS.length] || '#ffd45e');
  var ghost = document.getElementById('rGhost');
  if (ghost) ghost.textContent = ('0' + ch).slice(-2);
  bar.classList.remove('swap');
  void bar.offsetWidth;
  Array.prototype.forEach.call(bar.querySelectorAll('.chest'), function (el, i) {
    el.style.animationDelay = (70 + i * 40) + 'ms';
  });
  bar.classList.add('swap');
  clearTimeout(chFxTimer);
  chFxTimer = setTimeout(function () { bar.classList.remove('swap'); }, 720);
}

// 章节进度条 / 宝箱：只在「章节切换」或「数据变动」时重建。
// 滚动时会高频调用 drawReward，所以这里必须能几乎零成本地提前返回。
var rewardCh = 0;
function markRewardDirty() { rewardCh = 0; }

function drawReward() {
  var sl = document.getElementById('scroll');
  if (!sl) return;
  var mid = sl.scrollLeft + sl.clientWidth / 2;
  var ch = chapterOfX(Math.floor(mid / (G.T * PXCSS)));
  if (ch === rewardCh) return;                 // 同一章内滚动：无事可做
  if (lastCh && lastCh !== ch) playChapterFx(ch);
  var chap = G.CHAPTERS[ch - 1];
  var cfg = chapterCfg(ch);
  var ths = cfg.thresholds, rewards = cfg.rewards;
  var cs = chapterStars(ch);
  var got = cs.got, total = cs.total;
  var last = ths[ths.length - 1] || 0;
  var maxStars = Math.max(last, total, 1);

  document.getElementById('rNow').innerHTML = 'CHAPTER ' + ch + '<b>' + chap.name + '</b>';
  var railBtns = document.querySelectorAll('#rail .chip');
  if (railBtns.length === G.CHAPTERS.length && railBtns[0].classList.contains('on') !== (ch === 1)) {
    Array.prototype.forEach.call(railBtns, function (b, i) { b.classList.toggle('on', i === ch - 1); });
  } else if (railBtns.length === G.CHAPTERS.length) {
    var curOn = -1;
    Array.prototype.forEach.call(railBtns, function (b, i) { if (b.classList.contains('on')) curOn = i; });
    if (curOn !== ch - 1) Array.prototype.forEach.call(railBtns, function (b, i) { b.classList.toggle('on', i === ch - 1); });
  }
  document.getElementById('rStep').innerHTML = '<i class="fa-solid fa-star"></i> ' + got + ' / ' + total;
  document.getElementById('rFill').style.width = Math.min(100, got / maxStars * 100) + '%';

  var track = document.getElementById('rTrack');
  Array.prototype.slice.call(track.querySelectorAll('.chest')).forEach(function (e) { e.remove(); });

  if (!lastCh) {
    var bar0 = document.getElementById('rBar');
    if (bar0) bar0.style.setProperty('--chc', CH_COLORS[(ch - 1) % CH_COLORS.length] || '#ffd45e');
  }
  lastCh = ch;

  ths.forEach(function (need, idx) {
    var claimed = S.claims.some(function (c) { return c.chapter === ch && c.index === idx; });
    var ready = !claimed && got >= need;
    var el = document.createElement('div');
    el.className = 'chest ' + (claimed ? 'opened' : (ready ? 'ready' : 'locked'));
    el.style.left = 'calc(22px + (100% - 44px) * ' + (need / maxStars).toFixed(4) + ')';
    el.title = 'chest ' + (idx + 1) + ' @ ' + need + ' stars';
    var cnv = document.createElement('canvas');
    drawChest(cnv, claimed, ready);
    var label = document.createElement('small');
    label.innerHTML = claimed ? 'OPENED' : (ready ? 'OPEN' : '<i class="fa-solid fa-star"></i> ' + need);
    el.appendChild(cnv); el.appendChild(label);
    if (ready) el.onclick = function () { claimChest(ch, idx, el); };
    track.appendChild(el);
  });
  rewardCh = ch;
}

function fmtTokens(n) {
  n = Number(n) || 0;
  if (n >= 1000000) return (n / 1000000).toFixed(n % 1000000 ? 1 : 0) + 'M';
  if (n >= 1000) return (n / 1000).toFixed(n % 1000 ? 1 : 0) + 'K';
  return String(n);
}

function drawChest(cnv, opened, ready) {
  var P = 2;
  cnv.width = 16 * P; cnv.height = 14 * P;
  var c = cnv.getContext('2d');
  c.imageSmoothingEnabled = false;
  function p(x, y, w, h, col) { c.fillStyle = col; c.fillRect(x * P, y * P, w * P, h * P); }
  var body = opened ? '#2f6b3c' : (ready ? '#7a4a22' : '#3a4152');
  var top = opened ? '#3f9b4c' : (ready ? '#a9642c' : '#4a5364');
  p(2, 3, 12, 8, body); p(2, 3, 12, 2, top); p(2, 10, 12, 1, '#241a12');
  p(6, 5, 4, 3, opened ? '#7ee29a' : (ready ? '#ffd43b' : '#2a3140'));
  p(1, 4, 1, 6, '#241a12'); p(14, 4, 1, 6, '#241a12');
}


// ═════════ 宝箱开箱特效：原石飞向顶部 token ═════════
var gemImg = new Image(); gemImg.src = '/assets/img/ys.png';
var gemFx = null, gemCtx = null, gemParticles = [], gemRaf = 0;

function ensureGemCanvas() {
  if (gemFx) return;
  gemFx = document.createElement('canvas');
  gemFx.id = 'gemFx';
  gemFx.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:25';
  document.body.appendChild(gemFx);
  gemCtx = gemFx.getContext('2d');
  gemFx.width = Math.round(innerWidth * (window.devicePixelRatio || 1));
  gemFx.height = Math.round(innerHeight * (window.devicePixelRatio || 1));
  gemCtx.setTransform(window.devicePixelRatio || 1, 0, 0, window.devicePixelRatio || 1, 0, 0);
}

function gemLoop() {
  if (!gemCtx) return;
  var dpr = window.devicePixelRatio || 1;
  gemCtx.clearRect(0, 0, gemFx.width / dpr, gemFx.height / dpr);
  var now = performance.now();
  var alive = [];
  for (var i = 0; i < gemParticles.length; i++) {
    var q = gemParticles[i];
    var t = (now - q.t0) / q.dur;
    if (t < 0) { alive.push(q); continue; }
    if (t >= 1) continue;
    var e = t * t * (3 - 2 * t);
    var x = (1 - e) * (1 - e) * q.x0 + 2 * (1 - e) * e * q.cx + e * e * q.x1;
    var y = (1 - e) * (1 - e) * q.y0 + 2 * (1 - e) * e * q.cy + e * e * q.y1;
    var sz = q.size * (1 - e * 0.55);
    gemCtx.save();
    gemCtx.globalAlpha = t < 0.85 ? 1 : (1 - t) / 0.15;
    gemCtx.translate(x, y);
    gemCtx.rotate(q.spin * t);
    if (gemImg.complete && gemImg.naturalWidth) {
      gemCtx.drawImage(gemImg, -sz / 2, -sz / 2, sz, sz);
    } else {
      gemCtx.fillStyle = '#bfe6ff';
      gemCtx.fillRect(-sz / 3, -sz / 3, sz * 2 / 3, sz * 2 / 3);
    }
    gemCtx.restore();
    alive.push(q);
  }
  gemParticles = alive;
  if (gemParticles.length) gemRaf = requestAnimationFrame(gemLoop);
  else { gemRaf = 0; gemCtx.clearRect(0, 0, gemFx.width / dpr, gemFx.height / dpr); }
}

function gemBurst(amount, fromEl) {
  ensureGemCanvas();
  var target = document.getElementById('cTok');
  if (!target || !fromEl) return;
  var fr = fromEl.getBoundingClientRect();
  var tr = target.getBoundingClientRect();
  var sx = fr.left + fr.width / 2, sy = fr.top + fr.height / 2;
  var tx = tr.left + tr.width / 2, ty = tr.top + tr.height / 2;
  var count = Math.max(24, Math.min(110, Math.round(30 + Math.log10(Math.max(1, amount)) * 14)));
  var now = performance.now();
  for (var i = 0; i < count; i++) {
    var ang = Math.random() * Math.PI * 2;
    var rad = 10 + Math.random() * 52;
    gemParticles.push({
      x0: sx + Math.cos(ang) * rad,
      y0: sy + Math.sin(ang) * rad * 0.7,
      cx: (sx + tx) / 2 + (Math.random() - 0.5) * 240,
      cy: Math.min(sy, ty) - 80 - Math.random() * 140,
      x1: tx + (Math.random() - 0.5) * 16,
      y1: ty + (Math.random() - 0.5) * 10,
      size: 10 + Math.random() * 10,
      spin: (Math.random() - 0.5) * 8,
      t0: now + Math.random() * 320,
      dur: 620 + Math.random() * 520,
    });
  }
  if (!gemRaf) gemRaf = requestAnimationFrame(gemLoop);
}

var pendingLoot = null;

function showLoot(reward, slots, crit) {
  var v = document.getElementById('lootVeil');
  var grid = document.getElementById('lootGrid');
  var amtEl = document.getElementById('lootAmt');
  var list = (slots && slots.length) ? slots : [{ kind: 'token', value: reward }];
  var critTotal = Math.max(0, Math.min(5, Number(crit) || 0));
  var critLeft = critTotal;
  var shown = 0, delay = 0;

  // 把暴击次数随机摊到若干 token 格上，避免光晕永远在第一个
  var tokenIdx = [];
  list.forEach(function (slot, i) { if (slot.kind !== 'pass') tokenIdx.push(i); });
  for (var si = tokenIdx.length - 1; si > 0; si--) {
    var sj = Math.floor(Math.random() * (si + 1));
    var tmp = tokenIdx[si]; tokenIdx[si] = tokenIdx[sj]; tokenIdx[sj] = tmp;
  }
  var critAt = {};
  tokenIdx.slice(0, Math.min(critTotal, tokenIdx.length)).forEach(function (ix) { critAt[ix] = true; });

  grid.innerHTML = '';
  amtEl.textContent = '+0';
  amtEl.classList.remove('critBump');

  list.forEach(function (slot, slotIndex) {
    delay += 90;
    setTimeout(function () {
      var cell = document.createElement('div');
      cell.className = 'lootCell';

      if (slot.kind === 'pass') {
        // 魔王通行证：先出乱码，再闪光，最后覆盖成通行证
        cell.innerHTML = '<span class="lootGlitch">▓▓▓</span>';
        grid.appendChild(cell);
        setTimeout(function () {
          cell.classList.add('lootFlash');
          setTimeout(function () {
            var c = document.createElement('canvas');
            c.width = 64; c.height = 64;
            cell.innerHTML = '';
            cell.appendChild(c);
            drawDevilPass(c.getContext('2d'), 0, 0, 64);
            cell.classList.remove('lootFlash');
            cell.classList.add('lootPassOn');
          }, 280);
        }, 560);
      } else {
        var val = Number(slot.value) || 0;
        cell.innerHTML = '<img src="/assets/img/ys.png" alt=""><span>' + fmtTokens(val) + '</span>';
        grid.appendChild(cell);
        shown += val;
        amtEl.textContent = '+' + fmtTokens(shown * Math.pow(2, (Number(crit) || 0) - critLeft));

        // 暴击：在这些随机选中的格子上停顿 + 呼吸一次，面板数字翻倍
        if (critAt[slotIndex] && critLeft > 0) {
          critLeft--;
          setTimeout(function () {
            cell.classList.add('lootCrit');
            amtEl.classList.add('critBump');
            setTimeout(function () {
              cell.classList.remove('lootCrit');
              cell.classList.add('lootCritDone');   // 暴击过的原石：常驻金色光晕
              amtEl.classList.remove('critBump');
            }, 560);
          }, 220);
        }
      }
    }, delay);
  });

  setTimeout(function () { amtEl.textContent = '+' + fmtTokens(reward); }, delay + 420);
  var rangeEl = document.getElementById('lootRange');
  if (rangeEl) rangeEl.textContent = '';   // 描述文字全部移除，只留「点击关闭」
  v.classList.add('on');
}

function tokenDelta(delta) {
  var el = document.getElementById('cTok');
  if (!el || delta <= 0) return;
  var r = el.getBoundingClientRect();
  var d = document.createElement('div');
  d.className = 'tokDelta';
  d.textContent = '+' + Math.round(delta).toLocaleString();
  d.style.left = (r.left + r.width / 2) + 'px';
  d.style.top = (r.top - 4) + 'px';
  document.body.appendChild(d);
  setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 1500);
}

function animateToken(from, to, ms, delta) {
  var el = document.getElementById('cTok');
  if (!el) return;
  tokenDelta(delta || (to - from));
  var t0 = performance.now();
  (function step() {
    var k = Math.min(1, (performance.now() - t0) / ms);
    var e = 1 - Math.pow(1 - k, 3);
    var v = Math.round(from + (to - from) * e);
    el.textContent = k < 1 ? v.toLocaleString() : fmtTokens(to);
    if (k < 1) requestAnimationFrame(step);
  })();
}

function claimChest(ch, idx, chestEl) {
  if (busy('claim:' + ch + ':' + idx)) return;
  api('claim', 'POST', { chapter: ch, index: idx }).then(function (r) {
    unbusy('claim:' + ch + ':' + idx);
    if (!r.ok) { toast(r.data.error || 'CANNOT OPEN'); return; }
    var reward = r.data.reward || 0;
    S.claims.push({ chapter: ch, index: idx, user: (S.user && S.user.username) || '', reward: reward });
    var before = S.token || 0;
    if (reward > 0) {
      S.token = before + reward;
      pendingLoot = { reward: reward, before: before };
      showLoot(reward, r.data.slots, r.data.crit);
    }
    markRewardDirty();
    drawReward();
    if (reward <= 0) toast('CHEST OPENED');
  });
}

var DRAW = {
'0':['111','101','101','101','111'],'1':['010','110','010','010','111'],'2':['111','001','111','100','111'],
'3':['111','001','111','001','111'],'4':['101','101','111','001','001'],'5':['111','100','111','001','111'],
'6':['111','100','111','101','111'],'7':['111','001','010','010','010'],'8':['111','101','111','101','111'],
'9':['111','101','111','001','111'],'A':['111','101','111','101','101'],'B':['110','101','110','101','110'],
'C':['111','100','100','100','111'],'D':['110','101','101','101','110'],'E':['111','100','111','100','111'],
'F':['111','100','110','100','100'],'G':['111','100','101','101','111'],'H':['101','101','111','101','101'],
'I':['111','010','010','010','111'],'J':['001','001','001','101','111'],'K':['101','101','110','101','101'],
'L':['100','100','100','100','111'],'M':['101','111','111','101','101'],'N':['101','111','111','111','101'],
'O':['111','101','101','101','111'],'P':['111','101','111','100','100'],'Q':['111','101','101','111','011'],
'R':['111','101','111','110','101'],'S':['111','100','111','001','111'],'T':['111','010','010','010','010'],
'U':['101','101','101','101','111'],'V':['101','101','101','101','010'],'W':['101','101','111','111','101'],
'X':['101','101','010','101','101'],'Y':['101','101','010','010','010'],'Z':['111','001','010','100','111']
};

function drawText(cnv, text, scale, color) {
  var W = (text.length * 4 - 1) * scale;
  cnv.width = W + 2; cnv.height = 5 * scale + 2;
  var c = cnv.getContext('2d');
  c.imageSmoothingEnabled = false;
  var x = 1;
  Array.prototype.forEach.call(text, function (ch) {
    var m = DRAW[ch];
    if (!m) { x += 4 * scale; return; }
    for (var r = 0; r < 5; r++) for (var k = 0; k < 3; k++) if (m[r][k] === '1') {
      c.fillStyle = color; c.fillRect(x + k * scale, 1 + r * scale, scale, scale);
    }
    x += 4 * scale;
  });
}

function applySteleBackdrop(n) {
  var dl = document.querySelector('#steleVeil .dl');
  if (!dl) return;
  var ch = Math.max(1, Math.min(G.CHAPTERS.length, chapterOfX(n.x)));
  var idx = MAP_KEY === 'HA' ? ch : 7 + ch;          // HA 1-7，MO 8-25
  var num = (idx < 10 ? '0' : '') + idx;
  var url = '/assets/bg/ch-' + num + '-2x.webp';
  dl.style.backgroundImage =
    'linear-gradient(rgba(5,8,14,.18), rgba(5,8,14,.62)), url(' + url + ')';
  // 同一章里，位置不同的水晶看到插画的不同局部
  var chStart = (ch - 1) * G.CHW;
  var relX = (n.x - chStart) / Math.max(1, G.CHW);
  var relY = n.y / Math.max(1, G.ROWS);
  relX = Math.min(1, Math.max(0, relX));
  relY = Math.min(1, Math.max(0, relY));
  dl.style.backgroundSize = 'auto 190%';
  dl.style.backgroundPosition = Math.round(relX * 100) + '% ' + Math.round(relY * 100) + '%';
}

var bigCv = document.getElementById('bigStele');
function drawBig(n) {
  applySteleBackdrop(n);
  var P2 = 10, c = bigCv.getContext('2d');
  bigCv.width = 270; bigCv.height = 330;
  c.imageSmoothingEnabled = false;
  function p(x, y, w, h, col) { c.fillStyle = col; c.fillRect(Math.round(x * P2), Math.round(y * P2), w * P2, h * P2); }
  var C = G.P, mk = G.marks(n.solved || 0, (n.problems || []).length);
  p(2, 26, 24, 2, 'rgba(0,0,0,.45)'); p(3, 21, 22, 5, C.steel); p(3, 21, 22, 1, C.steelHi);
  p(4, 5, 20, 16, C.stone); p(4, 5, 20, 1, C.stoneHi); p(23, 5, 1, 16, '#2a3140'); p(5, 4, 18, 1, '#4b5468');
  p(8, 6, 12, 5, C.stoneDk); p(8, 6, 12, 1, '#00000099');
  var label = String(n.id).slice(0, 4), w = label.length * 4 - 1, x = 13 - Math.floor(w / 2);
  Array.prototype.forEach.call(label, function (ch) {
    var m = DRAW[ch] || DRAW['0'];
    for (var r = 0; r < 5; r++) for (var k = 0; k < 3; k++) if (m[r][k] === '1') p(x + k, 7 + r, 1, 1, C.paper);
    x += 4;
  });
  for (var i = 0; i < 3; i++) {
    var sx = 9 + i * 4;
    p(sx - 1, 12, 5, 6, '#0b1018'); p(sx, 13, 3, 4, '#111826');
    if (i < mk) { p(sx, 13, 3, 4, C.gold); p(sx, 13, 1, 4, C.goldL); }
    else { p(sx, 13, 3, 4, '#1b2434'); p(sx, 13, 1, 4, '#2c3648'); }
  }
  p(5, 18, 3, 2, '#2d6b38');
}

bigCv.addEventListener('click', function (e) {
  if (!current) return;
  var r = bigCv.getBoundingClientRect();
  var x = (e.clientX - r.left) / r.width * bigCv.width;
  var y = (e.clientY - r.top) / r.height * bigCv.height;
  var cx = bigCv.width / 2, cy = bigCv.height * 0.54;
  if (Math.hypot(x - cx, y - cy) < 44 && gateSourceIds()[current.id]) openShop('use');
});

function stageOf(k, n) {
  if (!n || k <= 0) return 0;
  if (k >= n) return 4;
  if (n === 1) return 0;
  var T = {
    2: [2],
    3: [1, 2],
    4: [1, 2, 3],
    5: [1, 2, 2, 3],
    6: [1, 2, 2, 3, 3]
  };
  var t = T[n];
  if (t) return t[Math.min(k, t.length) - 1];
  return 1 + Math.floor(3 * k / n);
}

function mixHex(a, b, k) {
  k = Math.max(0, Math.min(1, k));
  var pa = [parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16)];
  var pb = [parseInt(b.slice(1, 3), 16), parseInt(b.slice(3, 5), 16), parseInt(b.slice(5, 7), 16)];
  return 'rgb(' + Math.round(pa[0] + (pb[0] - pa[0]) * k) + ',' + Math.round(pa[1] + (pb[1] - pa[1]) * k) + ',' + Math.round(pa[2] + (pb[2] - pa[2]) * k) + ')';
}

var ballLoop = { raf: 0, popPid: null, popAt: 0, failPid: null, failAt: 0, ringPopPid: null, ringPopAt: 0 };

function openStele(n) {
  applySteleBackdrop(n);
  if (!isUnlocked(n)) { toast('LOCKED · CLEAR PREVIOUS STELE'); return; }
  current = n;
  document.getElementById('steleVeil').classList.add('on');
  document.getElementById('dTitle').textContent = 'STELE ' + n.id;

  var cv2 = document.getElementById('bigStele');
  var W = 460, H = 470;
  cv2.width = W; cv2.height = H;
  var c = cv2.getContext('2d');
  var isGate = !!gateSourceIds()[n.id];
  var cx = W / 2, cy = H * 0.54, R = isGate ? 168 : 150;
  var list = n.problems || [];
  var A0 = 160, A1 = 380, N = list.length;

  var pts = [];
  window.__bigBeads = null;
  for (var i = 0; i < N; i++) {
    var ang = (N === 1 ? 270 : A0 + (A1 - A0) * i / (N - 1)) * Math.PI / 180;
    pts.push({ x: cx + Math.cos(ang) * R, y: cy + Math.sin(ang) * R, pid: list[i], r: 17 });
  }

  window.__bigBeads = pts;
  function isCleared(pid) {
    var cl = Array.isArray(n.cleared) ? n.cleared : list.slice(0, n.solved || 0);
    return cl.indexOf(pid) >= 0;
  }

  function paint(t) {
    var clearedList = Array.isArray(n.cleared) ? n.cleared : list.slice(0, n.solved || 0);
    var done = clearedList.length, tot = list.length || 1;
    var st = Math.min(1, done / tot);
    var stage = stageOf(done, tot);
    document.getElementById('dCount').textContent = done + ' / ' + list.length;
    c.clearRect(0, 0, W, H);

    // 外层光晕
    var auraR = R * (1.26 + st * 0.55);
    var aura = c.createRadialGradient(cx, cy, R * 0.5, cx, cy, auraR);
    aura.addColorStop(0, 'rgba(255,212,94,' + (0.012 + st * 0.3).toFixed(3) + ')');
    aura.addColorStop(1, 'rgba(255,212,94,0)');
    c.fillStyle = aura;
    c.beginPath(); c.arc(cx, cy, auraR, 0, 6.2832); c.fill();

    // 满级光柱
    if (stage === 4) {
      var beam = c.createLinearGradient(cx, 0, cx, cy - R * 0.4);
      beam.addColorStop(0, 'rgba(255,240,190,0)');
      beam.addColorStop(1, 'rgba(255,240,190,.30)');
      c.fillStyle = beam;
      c.beginPath(); c.moveTo(cx - 22, 0); c.lineTo(cx + 22, 0); c.lineTo(cx + 54, cy - R * 0.4); c.lineTo(cx - 54, cy - R * 0.4); c.closePath(); c.fill();
    }

    // 满级：球后金色光环
    if (stage === 4) {
      var halo = c.createRadialGradient(cx, cy, R * 0.8, cx, cy, R * 1.5);
      halo.addColorStop(0, 'rgba(255,214,120,.22)');
      halo.addColorStop(1, 'rgba(255,214,120,0)');
      c.fillStyle = halo;
      c.beginPath(); c.arc(cx, cy, R * 1.5, 0, 6.2832); c.fill();
      c.globalAlpha = 0.5;
      c.lineWidth = 2; c.strokeStyle = 'rgba(255,226,150,.75)';
      c.beginPath(); c.arc(cx, cy, R + 18, 0, 6.2832); c.stroke();
      c.globalAlpha = 1;
    }

    // ── 底座：三层石阶，半径均大于球体 ──
    var bY = cy + R - 18;
    c.fillStyle = 'rgba(0,0,0,.45)';
    c.beginPath(); c.ellipse(cx, bY + 62, R * 1.38, 22, 0, 0, Math.PI * 2); c.fill();

    c.fillStyle = isGate ? '#160808' : '#221d29';
    c.beginPath(); c.ellipse(cx, bY + 62, R * 1.34, 34, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = isGate ? mixHex('#2a0d0e', '#4a1010', st) : mixHex('#2c2533', '#3a3220', st);
    c.beginPath(); c.ellipse(cx, bY + 50, R * 1.30, 32, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = isGate ? mixHex('#3a1214', '#6a1a1a', st) : mixHex('#3b3345', '#54452a', st);
    c.beginPath(); c.ellipse(cx, bY + 34, R * 1.25, 30, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = isGate ? mixHex('#4a1618', '#8c2222', st) : mixHex('#4c4358', '#6b5733', st);
    c.beginPath(); c.ellipse(cx, bY + 18, R * 1.19, 28, 0, 0, Math.PI * 2); c.fill();

    // 顶沿
    c.fillStyle = isGate ? mixHex('#5a1a1c', '#a82e2e', st) : mixHex('#6d6478', '#9a7c44', st);
    c.beginPath(); c.ellipse(cx, bY, R * 1.14, 26, 0, 0, Math.PI * 2); c.fill();
    c.fillStyle = isGate ? mixHex('#6f2224', '#c84040', st) : mixHex('#8a8090', '#c9a25a', st);
    c.beginPath(); c.ellipse(cx, bY - 4, R * 1.14, 22, 0, 0, Math.PI * 2); c.fill();

    // 顶沿环
    c.lineWidth = 2;
    c.strokeStyle = isGate ? 'rgba(255,110,96,.95)' : mixHex('rgba(190,175,140,.35)', 'rgba(255,220,130,.95)', st);
    c.beginPath(); c.ellipse(cx, bY - 4, R * 1.14, 22, 0, 0, Math.PI * 2); c.stroke();

    // 中层装饰线
    c.lineWidth = 1.4;
    c.globalAlpha = 0.45 + st * 0.4;
    c.strokeStyle = isGate ? 'rgba(255,120,100,.8)' : mixHex('#b7a077', '#ffd45e', st);
    c.beginPath(); c.ellipse(cx, bY + 34, R * 1.25, 30, 0, 0.15, Math.PI - 0.15); c.stroke();
    c.globalAlpha = 1;

    // 球体
    var g1 = c.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
    g1.addColorStop(0, '#ffffff');
    g1.addColorStop(0.26, mixHex('#8fa3bb', '#f6feff', st));
    g1.addColorStop(0.62, mixHex('#2f4665', '#4fb2e6', st));
    g1.addColorStop(1, mixHex('#0f1d33', '#0c3550', st));
    c.beginPath(); c.arc(cx, cy, R, 0, Math.PI * 2); c.fillStyle = g1; c.fill();
    c.lineWidth = 3;
    c.strokeStyle = stage === 4 ? '#ffe9a8' : (st > 0 ? 'rgba(130,195,240,.8)' : 'rgba(8,20,42,.9)');
    c.stroke();

    // 魔王裂缝（画在球体之上）
    var allDone = (() => { var cl = Array.isArray(n.cleared) ? n.cleared : list.slice(0, n.solved || 0); return cl.length >= list.length; })();
    if (isGate && !allDone) {
      c.save();
      c.translate(cx, cy);
      c.fillStyle = 'rgba(4,2,10,.94)';
      c.beginPath();
      c.moveTo(-5, -R * 0.62);
      c.lineTo(6, -R * 0.28);
      c.lineTo(-3, -R * 0.06);
      c.lineTo(7, R * 0.2);
      c.lineTo(-2, R * 0.5);
      c.lineTo(3, R * 0.66);
      c.lineTo(-9, R * 0.5);
      c.lineTo(1, R * 0.18);
      c.lineTo(-8, -R * 0.02);
      c.lineTo(2, -R * 0.3);
      c.closePath();
      c.fill();
      c.strokeStyle = 'rgba(255,110,96,.55)'; c.lineWidth = 1.5; c.stroke();
      // 金色 +
      c.fillStyle = '#ffd45e';
      c.fillRect(-8, -2, 16, 4);
      c.fillRect(-2, -8, 4, 16);
      c.fillStyle = '#fff2b8';
      c.fillRect(-2, -2, 4, 4);
      c.restore();
    }

    // 底座前唇（压在球体下缘）
    c.lineWidth = 7;
    c.strokeStyle = mixHex('#8a8090', '#c9a25a', st);
    c.beginPath(); c.ellipse(cx, bY - 4, R * 1.14, 22, 0, 0.05, Math.PI - 0.05); c.stroke();
    c.lineWidth = 2;
    c.strokeStyle = mixHex('rgba(190,175,140,.30)', 'rgba(255,220,130,.9)', st);
    c.beginPath(); c.ellipse(cx, bY - 1, R * 1.14, 22, 0, 0.05, Math.PI - 0.05); c.stroke();

    // 底座宝石 ×3
    for (var gi = 0; gi < 3; gi++) {
      var gx = cx + (gi - 1) * 62, gy = bY + 40;
      var litG = done >= Math.round((gi + 1) * tot / 3);
      c.fillStyle = litG ? '#ffd45e' : '#2e2836';
      c.beginPath(); c.moveTo(gx, gy - 7); c.lineTo(gx + 7, gy); c.lineTo(gx, gy + 7); c.lineTo(gx - 7, gy); c.closePath(); c.fill();
      c.lineWidth = 1.5;
      c.strokeStyle = litG ? '#fff3b0' : 'rgba(140,130,110,.45)';
      c.stroke();
      if (litG) {
        c.globalAlpha = .3; c.fillStyle = '#ffd45e';
        c.beginPath(); c.arc(gx, gy, 12, 0, 6.28); c.fill(); c.globalAlpha = 1;
      }
    }

    // 内部星云
    for (var s2 = 0; s2 < 3; s2++) {
      var ang2 = t * 0.00018 * (s2 + 1) + s2 * 2.1;
      var nx = cx + Math.cos(ang2) * R * 0.34, ny = cy + Math.sin(ang2 * 1.2) * R * 0.3;
      var ng = c.createRadialGradient(nx, ny, 1, nx, ny, R * (0.5 + s2 * 0.12));
      ng.addColorStop(0, 'rgba(160,220,255,' + (0.03 + st * 0.22).toFixed(3) + ')');
      ng.addColorStop(1, 'rgba(160,220,255,0)');
      c.fillStyle = ng; c.fillRect(cx - R, cy - R, R * 2, R * 2);
    }

    // 上升光尘
    var motes = Math.round(st * 26);
    for (var mi = 0; mi < motes; mi++) {
      var mAng = mi * 2.399 + t * 0.00035;
      var mRad = R * (0.16 + ((mi * 7) % 17) / 17 * 0.7);
      var rise = ((t * 0.02 + mi * 37) % 220) / 220;
      var mx = cx + Math.cos(mAng) * mRad;
      var my = cy + R * 0.85 - rise * R * 1.7;
      c.globalAlpha = Math.sin(Math.PI * rise) * (0.4 + st * 0.6);
      c.fillStyle = stage >= 3 ? '#ffe9a8' : '#bfe9ff';
      c.fillRect(mx, my, 2, 2);
      c.globalAlpha = 1;
    }

    // 能量环
    if (stage >= 2) {
      var sp1 = t * 0.0022;
      c.lineWidth = 3; c.strokeStyle = 'rgba(180,240,255,.92)';
      c.beginPath(); c.arc(cx, cy, R * 0.62, sp1, sp1 + 2.1); c.stroke();
      c.beginPath(); c.arc(cx, cy, R * 0.62, sp1 + Math.PI, sp1 + Math.PI + 2.1); c.stroke();
    }
    if (stage >= 3) {
      var sp2 = -t * 0.0031;
      c.lineWidth = 2.2; c.strokeStyle = 'rgba(255,230,160,.95)';
      c.beginPath(); c.arc(cx, cy, R * 0.8, sp2, sp2 + 1.5); c.stroke();
      c.beginPath(); c.arc(cx, cy, R * 0.8, sp2 + Math.PI, sp2 + Math.PI + 1.5); c.stroke();
      for (var si = 0; si < 6; si++) {
        var sa = sp2 * 1.6 + si * 1.047;
        c.globalAlpha = .85; c.fillStyle = '#fff3b0';
        c.fillRect(cx + Math.cos(sa) * R * 0.8 - 1, cy + Math.sin(sa) * R * 0.8 - 1, 3, 3);
        c.globalAlpha = 1;
      }
    }

    // 满级环绕火花
    if (stage === 4) {
      for (var fi = 0; fi < 12; fi++) {
        var fa = t * 0.0011 + fi * 0.5236;
        var fr = R + 16 + Math.sin(t * 0.002 + fi) * 6;
        c.globalAlpha = 0.5 + 0.5 * Math.abs(Math.sin(t * 0.002 + fi));
        c.fillStyle = fi % 2 ? '#fff3b0' : '#ffd45e';
        c.fillRect(cx + Math.cos(fa) * fr - 1, cy + Math.sin(fa) * fr - 1, 3, 3);
        c.globalAlpha = 1;
      }
    }

    // 表面裂纹（未满时可见，随进度淡出）
    if (st < 0.999) {
      c.globalAlpha = 0.5 * (1 - st);
      c.strokeStyle = '#0b1220'; c.lineWidth = 1.2;
      [[-0.55, -0.5], [0.42, -0.34], [-0.24, 0.38], [0.58, 0.44]].forEach(function (d, k) {
        var x0 = cx + d[0] * R * 0.72, y0 = cy + d[1] * R * 0.72;
        c.beginPath(); c.moveTo(x0, y0);
        for (var q = 0; q < 4; q++) { x0 += (k % 2 ? 7 : -6); y0 += 9; c.lineTo(x0, y0); }
        c.stroke();
      });
      c.globalAlpha = 1;
    }

    // 符文刻度
    for (var ri = 0; ri < 6; ri++) {
      var ra = (150 + ri * 48) * Math.PI / 180;
      var rx = cx + Math.cos(ra) * (R + 13), ry = cy + Math.sin(ra) * (R + 13);
      var litTick = ri < done;
      c.fillStyle = litTick ? '#ffd45e' : 'rgba(120,150,190,.35)';
      var sz = litTick ? 5 : 4;
      c.fillRect(rx - sz / 2, ry - sz / 2, sz, sz);
    }

    // 题点
    var _pc = Array.isArray(n.passCleared) ? n.passCleared : [];
    var _up = Array.isArray(n.upsolved) ? n.upsolved : [];
    pts.forEach(function (q, idx) {
      var isDone = clearedList.indexOf(q.pid) >= 0;
      var passOnly = _pc.indexOf(q.pid) >= 0 && _up.indexOf(q.pid) < 0;
      var pop = (ballLoop.popPid === q.pid && t - ballLoop.popAt < 700)
        ? 1 + 0.55 * (1 - (t - ballLoop.popAt) / 700) : 1;
      if (ballLoop.failPid === q.pid && (t - ballLoop.failAt) < 1000) {
        var _ph = Math.min(1, (t - ballLoop.failAt) / 1000);
        c.save();
        c.strokeStyle = 'rgba(255,64,64,' + (0.9 * (1 - _ph)).toFixed(2) + ')';
        c.lineWidth = 3;
        c.beginPath(); c.arc(q.x, q.y, 20 + _ph * 26, 0, Math.PI * 2); c.stroke();
        c.strokeStyle = 'rgba(255,180,180,' + (0.5 * (1 - _ph)).toFixed(2) + ')';
        c.lineWidth = 1;
        c.beginPath(); c.arc(q.x, q.y, 14 + _ph * 18, 0, Math.PI * 2); c.stroke();
        c.restore();
      }
      if (ballLoop.ringPopPid === q.pid && (t - ballLoop.ringPopAt) < 560) {
        var _rk = Math.min(1, (t - ballLoop.ringPopAt) / 560);
        c.save();
        c.strokeStyle = 'rgba(' + Math.round(170 + 85 * _rk) + ',' + Math.round(110 + 102 * _rk) + ',255,' + (1 - _rk).toFixed(2) + ')';
        c.lineWidth = 3 * (1 - _rk) + 0.6;
        c.beginPath(); c.arc(q.x, q.y, 22 + _rk * 26, 0, Math.PI * 2); c.stroke();
        c.strokeStyle = 'rgba(255,212,94,' + (0.75 * (1 - _rk)).toFixed(2) + ')';
        c.lineWidth = 1.5;
        c.beginPath(); c.arc(q.x, q.y, 16 + _rk * 46, 0, Math.PI * 2); c.stroke();
        c.restore();
      }
      if (passOnly) {
        // UPSOLVE 可重做：紫色脉动环
        var pu = 0.55 + 0.35 * Math.sin(t / 260 + idx);
        c.save();
        c.strokeStyle = 'rgba(170,110,255,' + pu.toFixed(2) + ')';
        c.lineWidth = 2;
        c.setLineDash([4, 3]);
        c.beginPath(); c.arc(q.x, q.y, 22, 0, Math.PI * 2); c.stroke();
        c.restore();
      }
      if (isDone) {
        var glow = c.createRadialGradient(q.x, q.y, 2, q.x, q.y, 40);
        glow.addColorStop(0, 'rgba(255,212,94,.55)');
        glow.addColorStop(1, 'rgba(255,212,94,0)');
        c.fillStyle = glow;
        c.beginPath(); c.arc(q.x, q.y, 40, 0, Math.PI * 2); c.fill();
        var sp = t * 0.0045;
        c.lineWidth = 3; c.strokeStyle = '#ffd45e';
        c.beginPath(); c.arc(q.x, q.y, 21 * pop, sp, sp + 1.75); c.stroke();
        c.beginPath(); c.arc(q.x, q.y, 21 * pop, sp + Math.PI, sp + Math.PI + 1.75); c.stroke();
        c.lineWidth = 1.6; c.strokeStyle = 'rgba(255,243,176,.85)';
        c.beginPath(); c.arc(q.x, q.y, 26 * pop, -sp * 1.5, -sp * 1.5 + 1.1); c.stroke();
        c.beginPath(); c.arc(q.x, q.y, 15 * pop, 0, Math.PI * 2);
        c.fillStyle = '#ffd45e'; c.fill();
        c.lineWidth = 2.5; c.strokeStyle = '#fff3b0'; c.stroke();
      } else {
        c.beginPath(); c.arc(q.x, q.y, 20, 0, Math.PI * 2);
        c.fillStyle = 'rgba(10,18,32,.55)'; c.fill();
        c.beginPath(); c.arc(q.x, q.y, 14, 0, Math.PI * 2);
        c.fillStyle = '#0e1a2c'; c.fill();
        c.lineWidth = 2.5; c.strokeStyle = 'rgba(150,175,210,.85)'; c.stroke();
      }
      c.fillStyle = isDone ? '#3a2505' : '#cfe0ff';
      c.font = 'bold ' + Math.round(14 * pop) + 'px Consolas, monospace';
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(String(idx + 1), q.x, q.y + 1);
    });
  }

  cv2.onclick = function (e) {
    var r = cv2.getBoundingClientRect();
    var mx = (e.clientX - r.left) * (W / r.width), my = (e.clientY - r.top) * (H / r.height);
    var hit = r.width < 420 ? Math.max(34, 30 * (460 / r.width)) : 22;   // 小屏按屏幕 30px 放大命中半径
    var best = null, bestD = 1e9;
    pts.forEach(function (q) {
      var d = Math.hypot(mx - q.x, my - q.y);
      if (d <= hit && d < bestD) { best = q; bestD = d; }
    });
    if (best) openCard(n, best.pid, isCleared(best.pid));
  };
  cv2.onmousemove = function (e) {
    var r = cv2.getBoundingClientRect();
    var mx = (e.clientX - r.left) * (W / r.width), my = (e.clientY - r.top) * (H / r.height);
    var near = pts.some(function (q) { return Math.hypot(mx - q.x, my - q.y) <= 22; });
    cv2.style.cursor = near ? 'pointer' : 'default';
  };

  cancelAnimationFrame(ballLoop.raf);
  function loop(t) {
    if (!document.getElementById('steleVeil').classList.contains('on')) { ballLoop.raf = 0; return; }
    paint(t || performance.now());
    ballLoop.raf = requestAnimationFrame(loop);
  }
  ballLoop.raf = requestAnimationFrame(loop);

  var host = document.getElementById('dRows');
  host.innerHTML = '';
  if (n.description) {
    var d = document.createElement('div');
    d.className = 'desc';
    d.textContent = n.description;
    host.appendChild(d);
    try {
      renderMathInElement(d, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '\\[', right: '\\]', display: true },
          { left: '\\(', right: '\\)', display: false },
          { left: '$', right: '$', display: false }
        ], throwOnError: false
      });
    } catch (e) {}
  }
}

// ═════════ 题卡：通用记账 + TEXT 预览 + STEPS 提交 ═════════
var cardMode = 'text';

function markSolved(stele, pid, answer) {
  var beforeUnlock = unlockIdSet();
  if (!stele.cleared) stele.cleared = (stele.problems || []).slice(0, stele.solved || 0);
  var wasCleared = stele.cleared.indexOf(pid) >= 0;
  if (!wasCleared) stele.cleared.push(pid);
  stele.solved = stele.cleared.length;
  syncSubmissionAnswerLock(); // winning this task removes it from X immediately (rolled back below on failure)
  ballLoop.popPid = pid; ballLoop.popAt = performance.now();
  // 通行证代过的题：自己 AC 后紫环立即消失（乐观更新），并炸一圈紫金色的环
  var markedUpsolve = false;
  if (stele.passCleared && stele.passCleared.indexOf(pid) >= 0
      && (!stele.upsolved || stele.upsolved.indexOf(pid) < 0)) {
    if (!stele.upsolved) stele.upsolved = [];
    stele.upsolved.push(pid);
    markedUpsolve = true;
    ballLoop.ringPopPid = pid; ballLoop.ringPopAt = performance.now();
  }
  function rollback() {
    // 只撤回本次乐观加上的部分：重做已 AC 的题失败时，不能把原本的 cleared 也删掉。
    if (!wasCleared) {
      var i = (stele.cleared || []).indexOf(pid);
      if (i >= 0) stele.cleared.splice(i, 1);
    }
    if (markedUpsolve && stele.upsolved) {
      var j = stele.upsolved.indexOf(pid);
      if (j >= 0) stele.upsolved.splice(j, 1);
    }
    stele.solved = (stele.cleared || []).length;
    syncSubmissionAnswerLock();
    if (ballLoop.ringPopPid === pid) ballLoop.ringPopPid = null;
    markRewardDirty(); syncHud(); draw(); hotspots(); drawReward();
  }
  markRewardDirty(); syncHud(); draw(); hotspots(); drawReward();
  var hadUnlockFx = triggerUnlockFx(stele, beforeUnlock);
  shatterCard();
  // 没有解锁演出时，碎裂结束后回到这座水晶的详情页
  if (!hadUnlockFx) {
    setTimeout(function () { if (!unlockFx.length) openStele(stele); }, 640);
  }
  toast('AC · STELE ' + stele.solved + ' / ' + (stele.problems || []).length);
  api('solve', 'POST', { id: stele.id, problemId: pid, answer: answer }).then(function (adv) {
    var d = (adv && adv.data) || {};
    if (typeof d.energy === 'number') S.energy = d.energy;
    if (!adv || !adv.ok || !d.passed) {
      rollback();
      if (d.error === 'NO_ENERGY') {
        openEnergyGate(d.need || 1, d.have || 0);
      } else {
        toast('NOT SAVED · ' + (d.error || d.message || ('HTTP ' + (adv && adv.status))));
      }
      return;
    }
    if (d.cleared) stele.cleared = d.cleared;
    stele.solved = d.solved;
    syncSubmissionAnswerLock();
    if (d.refundPass) {
      ITEMS.devilpass = (ITEMS.devilpass || 0) + 1;
      syncShop();
      var rslots = [];
      for (var ri = 0; ri < 10; ri++) rslots.push({ kind: ri === 4 ? 'pass' : 'token', value: 0 });
      setTimeout(function () { showLoot(0, rslots, 0); }, 700);
      toast('UPSOLVE · DEVIL PASS RETURNED');
    }
    markRewardDirty(); syncHud(); draw(); hotspots(); drawReward();
  }, function () {
    rollback();
    toast('SYNC FAILED · NOT SAVED');
  });
}

// 安全的四则/函数表达式求值（不走 eval）
function evalExpr(src) {
  var s = String(src || '')
    .replace(/\s+/g, '')
    .replace(/×/g, '*').replace(/÷/g, '/').replace(/−/g, '-')
    .replace(/π/g, 'pi').replace(/√/g, 'sqrt');
  if (!s) return null;
  var i = 0;
  function fail() { throw 0; }
  function peek() { return s.charAt(i); }
  var CONST = { pi: Math.PI, e: Math.E, tau: Math.PI * 2 };
  var FN = {
    sqrt: Math.sqrt, abs: Math.abs, exp: Math.exp,
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    asin: Math.asin, acos: Math.acos, atan: Math.atan,
    ln: Math.log, log: Math.log10, log2: Math.log2,
    floor: Math.floor, ceil: Math.ceil, round: Math.round
  };
  function num() {
    var st = i;
    while (i < s.length && /[0-9.]/.test(s.charAt(i))) i++;
    if (st === i) fail();
    return parseFloat(s.slice(st, i));
  }
  function ident() {
    var st = i;
    while (i < s.length && /[a-zA-Z]/.test(s.charAt(i))) i++;
    return s.slice(st, i).toLowerCase();
  }
  function primary() {
    var c = peek();
    if (c === '(') { i++; var v = expr(); if (peek() !== ')') fail(); i++; return v; }
    if (c === '-') { i++; return -primary(); }
    if (c === '+') { i++; return primary(); }
    if (/[0-9.]/.test(c)) return num();
    var name = ident();
    if (!name) fail();
    if (Object.prototype.hasOwnProperty.call(CONST, name)) return CONST[name];
    if (Object.prototype.hasOwnProperty.call(FN, name)) {
      var arg;
      if (peek() === '(') { i++; arg = expr(); if (peek() !== ')') fail(); i++; }
      else arg = primary();
      return FN[name](arg);
    }
    fail();
  }
  function power() {
    var base = primary();
    if (peek() === '^') { i++; return Math.pow(base, power()); }
    return base;
  }
  function term() {
    var v = power();
    for (;;) {
      var c = peek();
      if (c === '*') { i++; v *= power(); }
      else if (c === '/') { i++; v /= power(); }
      else if (c === '%') { i++; v %= power(); }
      else if (/[0-9.(a-zA-Z]/.test(c)) { v *= power(); }   // 隐式乘法：2pi、3(4)
      else break;
    }
    return v;
  }
  function expr() {
    var v = term();
    for (;;) {
      var c = peek();
      if (c === '+') { i++; v += term(); }
      else if (c === '-') { i++; v -= term(); }
      else break;
    }
    return v;
  }
  try {
    var out = expr();
    if (i !== s.length) return null;
    return isFinite(out) ? out : null;
  } catch (e) { return null; }
}

function fmtNum(v) {
  if (Number.isInteger(v)) return String(v);
  if (Math.abs(v) >= 1e9 || (Math.abs(v) < 1e-6 && v !== 0)) return v.toExponential(6);
  return String(Math.round(v * 1e9) / 1e9);
}

function updatePreview() {
  var box = document.getElementById('cardPreview');
  if (!box) return;
  if (cardMode !== 'text') { box.textContent = ''; box.classList.remove('bad'); return; }
  var raw = (document.getElementById('cardInput').value || '').trim();
  if (!raw) { box.textContent = ''; box.classList.remove('bad'); return; }
  var v = evalExpr(raw);
  if (v === null) { box.textContent = '= (无法解析)'; box.classList.add('bad'); }
  else { box.textContent = '≈ ' + fmtNum(v); box.classList.remove('bad'); }
}

function setCardMode(m) {
  cardMode = m;
  var isText = m === 'text';
  document.getElementById('ctText').classList.toggle('on', isText);
  document.getElementById('ctSteps').classList.toggle('on', !isText);
  document.getElementById('cfText').style.display = isText ? 'flex' : 'none';
  document.getElementById('cfSteps').style.display = isText ? 'none' : 'flex';
  updatePreview();
}

function pollStepsGrade(taskId) {
  return new Promise(function (resolve, reject) {
    var tries = 0;
    function next() {
      if (++tries > 60) return reject(new Error('Grading is taking too long'));
      setTimeout(function () {
        fetch('/api/steps-grade?taskId=' + encodeURIComponent(taskId), { headers: tokenHeader() })
          .then(function (r) { return r.json(); })
          .then(function (d) {
            if (!d || !d.success) return next();
            if (d.status === 'done') return resolve(d);
            if (d.status === 'error') return reject(new Error(d.message || 'GRADING FAILED'));
            next();
          }).catch(next);
      }, 2000);
    }
    next();
  });
}

function doSubmitSteps(btn) {
  if (!currentProblem) return Promise.resolve();
  // if (currentProblem.cleared) { toast('ALREADY CLEARED'); return Promise.resolve(); }
  var steps = (document.getElementById('cardSteps').value || '').trim();
  var msg = document.getElementById('cardMsg');
  if (!steps) { toast('WRITE YOUR STEPS'); return Promise.resolve(); }
  var stele = currentProblem.stele, pid = currentProblem.pid;
  var t0 = Date.now();
  msg.textContent = 'AI GRADING… 0s';
  btn.disabled = true;
  var tick = setInterval(function () {
    msg.textContent = 'AI GRADING… ' + Math.round((Date.now() - t0) / 1000) + 's';
  }, 1000);
  return fetch('/api/steps-grade', {
    method: 'POST',
    headers: tokenHeader(),
    body: JSON.stringify({ problemId: pid, steps: steps })
  })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { s: r.status, d: d }; }); })
    .then(function (res) {
      clearInterval(tick);
      var d = res.d || {};
      if (d.success && d.status === 'processing' && d.taskId) {
        msg.textContent = 'SAVING RESULT…';
        return pollStepsGrade(d.taskId).then(function (done) { d = done; });
      }
      if (!d.success || d.status === 'error') {
        msg.textContent = d.message || 'GRADING FAILED';
        return;
      }
      var sc = d.result && typeof d.result.score === 'number' ? d.result.score : null;
      var cm = (d.result && d.result.comment) || '';
      if (sc === 100) {
        msg.textContent = 'AC · ' + (cm || 'SOLVED');
        markSolved(stele, pid, steps);
      } else {
        msg.textContent = (sc === null ? '' : sc + '/100 · ') + (cm || 'NOT ENOUGH');
      }
    })
    .catch(function () { clearInterval(tick); msg.textContent = 'GRADING FAILED · TRY AGAIN'; })
    .then(function () { btn.disabled = false; });
}

function loadPrevAnswer(pid) {
  var mm = /^MO\d{2}FI(\d{1,2})$/.exec(String(pid || '').toUpperCase());
  if (mm && (Number(mm[1]) % 4) === 1) { var b0 = document.getElementById('prevAnswerBox'); if (b0) b0.innerHTML = ''; return; }
  var box = document.getElementById('prevAnswerBox');
  if (!box) return;
  box.innerHTML = '';
  if (!/^MO\d{2}FI\d{1,2}$/i.test(String(pid || ''))) return;
  api('prev-answer&id=' + encodeURIComponent(pid)).then(function (r) {
    var prev = r.ok && r.data && r.data.prev;
    if (!prev || !prev.ans) return;
    box.innerHTML = '<div class="prevAns"><b>PREVIOUS ANSWER · ' + prev.id + '</b><span>' + prev.ans + '</span></div>';
  });
}

function openCard(stele, pid, cleared) {
  // 能量不足 4：任何题目都不让开，直接引导购买
  if ((S.energy || 0) < 4) { openEnergyGate(4, S.energy || 0); return; }
  currentProblem = { stele: stele, pid: pid, cleared: !!cleared };
  var card = document.getElementById('cardEl');
  if (cleared) card.classList.add('pass'); else card.classList.remove('pass');
  document.getElementById('cardTitle').textContent = pid + ' · ' + stele.id;
  var body = document.getElementById('cardBody');
  body.innerHTML = '<div style="color:#94a3b8">LOADING…</div>';
  document.getElementById('cardMsg').textContent = cleared ? 'ALREADY CLEARED · YOU CAN SUBMIT AGAIN' : '';
  document.getElementById('cardInput').value = '';
  document.getElementById('cardInput').disabled = false;
  document.getElementById('cardGo').textContent = 'SUBMIT';
  document.getElementById('cardSteps').value = '';
  document.getElementById('cardSteps').disabled = false;
  document.getElementById('cardGoSteps').textContent = 'SUBMIT';
  document.getElementById('cardPreview').textContent = '';
  setCardMode('text');
  document.getElementById('cardVeil').classList.add('on');

  api('problem&id=' + encodeURIComponent(pid)).then(function (r) {
    if (!r.ok) { body.innerHTML = '<div style="color:#ff9db0">' + (r.data.error || 'CANNOT LOAD') + '</div>'; return; }
    var p = r.data.problem;
    body.innerHTML = '<div class="pname">' + (p.name || p.id) +
      (p.difficulty ? ' <span class="diff"><i class="fa-solid fa-flag"></i> ' + p.difficulty + '</span>' : '') + '</div>' +
      '<div class="stmt">' + (p.statement || '<i style="color:#94a3b8">NO STATEMENT</i>') + '</div>' +
      '<div id="prevAnswerBox"></div>';
    loadPrevAnswer(pid);
    try {
      renderMathInElement(body, {
        delimiters: [
          { left: '$$', right: '$$', display: true },
          { left: '\\[', right: '\\]', display: true },
          { left: '\\(', right: '\\)', display: false },
          { left: '$', right: '$', display: false }
        ], throwOnError: false
      });
    } catch (e) {}
  });
}

function tokenHeader() {
  var t = '';
  try { t = localStorage.getItem('auth_token') || ''; } catch (e) {}
  return t ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t } : { 'Content-Type': 'application/json' };
}

function shatterCard() {
  var el = document.getElementById('cardEl');
  var veil = document.getElementById('cardVeil');
  if (!el || !veil) return;
  var r = el.getBoundingClientRect();
  var cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(r.width));
  cv.height = Math.max(1, Math.round(r.height));
  cv.style.cssText = 'position:fixed;left:' + r.left + 'px;top:' + r.top + 'px;width:' + r.width + 'px;height:' + r.height +
    'px;z-index:70;pointer-events:none;image-rendering:pixelated';
  document.body.appendChild(cv);
  var c = cv.getContext('2d');
  var W = cv.width, H = cv.height;
  var cols = ['#0b1320', '#0f2a1a', '#1d4a2c', '#3f9b4c', '#7fd88f', '#ffd45e', '#e8f0ff'];
  var shards = [], nx = 10, ny = 7;
  for (var i = 0; i < nx; i++) for (var j = 0; j < ny; j++) {
    shards.push({
      x: (i + 0.5) * W / nx, y: (j + 0.5) * H / ny,
      w: W / nx * (0.72 + Math.random() * 0.26), h: H / ny * (0.72 + Math.random() * 0.26),
      vx: (Math.random() - 0.5) * 220, vy: -90 - Math.random() * 140,
      rot: (Math.random() - 0.5) * 0.8, vr: (Math.random() - 0.5) * 7,
      col: cols[(i * 3 + j) % cols.length]
    });
  }
  el.style.transition = 'transform .6s cubic-bezier(.4,0,.95,.5), opacity .6s';
  el.style.transform = 'translateY(62vh) rotate(8deg) scale(.86)';
  el.style.opacity = '0';
  var t0 = performance.now();
  function tick(t) {
    var k = Math.min(1, (t - t0) / 600);
    var dt = k * 0.95;
    c.clearRect(0, 0, W, H);
    shards.forEach(function (s) {
      var x = s.x + s.vx * dt;
      var y = s.y + s.vy * dt + 1100 * dt * dt;
      c.save();
      c.translate(x, y); c.rotate(s.rot + s.vr * dt);
      c.globalAlpha = 1 - k * k;
      c.fillStyle = s.col;
      c.fillRect(-s.w / 2, -s.h / 2, s.w, s.h);
      c.restore();
    });
    if (k < 1) { requestAnimationFrame(tick); return; }
    if (cv.parentNode) cv.parentNode.removeChild(cv);
    veil.classList.remove('on');
    el.style.transition = ''; el.style.transform = ''; el.style.opacity = '';
    el.classList.remove('pass');
    var inp = document.getElementById('cardInput');
    if (inp) { inp.value = ''; inp.disabled = false; }
    var go = document.getElementById('cardGo');
    if (go) go.textContent = 'SUBMIT';
    var msg = document.getElementById('cardMsg');
    if (msg) msg.textContent = '';
  }
  requestAnimationFrame(tick);
}

function submitValue(raw) {
  var v = String(raw || '').trim();
  if (!v) return v;
  // 纯数值（含科学计数）原样提交
  if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(v)) return v;
  var ev = null;
  try { ev = evalExpr(v); } catch (e) { ev = null; }
  if (ev !== null && isFinite(ev)) return Number(ev).toFixed(6);
  return v;
}

function doSubmit(goBtn) {
  if (!currentProblem) return Promise.resolve();
  // if (currentProblem.cleared) { toast('ALREADY CLEARED'); return Promise.resolve(); }
  var answer = submitValue(document.getElementById('cardInput').value);
  if (!answer) { toast('TYPE AN ANSWER'); return Promise.resolve(); }
  var msg = document.getElementById('cardMsg');
  msg.textContent = 'SUBMITTING…';
  var pid = currentProblem.pid, sid = currentProblem.stele.id;
  var stele = currentProblem.stele;

  // 1) 原版提交接口：submissions / userstats / 竞赛 / 成就 按正式流程入库
  return fetch('/api/submit', {
    method: 'POST',
    headers: tokenHeader(),
    body: JSON.stringify({ problemId: pid, answer: answer, type: 'text' })
  })
    .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { s: r.status, d: d }; }); })
    .then(function (res) {
      var d = res.d || {};
      if (d.status !== 'AC') {
        msg.textContent = d.comment || d.message || (res.s === 429 ? 'TOO MANY SUBMISSIONS' : 'NOT CORRECT');
        return null;
      }
      // 2) AC：立刻本地记账 + 碎裂，石碑同步放后台
      markSolved(stele, pid, answer);
      return null;
    })
    .catch(function () {
      // 提交接口异常：退回服务端判题，保证不会卡住玩家
      return api('solve', 'POST', { id: sid, problemId: pid, answer: answer }).then(function (adv) {
        if (adv.data && adv.data.passed) {
      if (adv.data.refundPass) {
        ITEMS.devilpass = (ITEMS.devilpass || 0) + 1;
        syncShop();
        var rslots = [];
        for (var ri = 0; ri < 10; ri++) rslots.push({ kind: ri === 4 ? 'pass' : 'token', value: 0 });
        setTimeout(function () { showLoot(0, rslots, 0); }, 700);
        toast('UPSOLVE · DEVIL PASS RETURNED');
      }
          if (!stele.cleared) stele.cleared = [];
          if (stele.cleared.indexOf(pid) < 0) stele.cleared.push(pid);
          stele.solved = adv.data.solved;
          syncSubmissionAnswerLock();
          ballLoop.popPid = pid; ballLoop.popAt = performance.now();
          markRewardDirty(); syncHud(); draw(); hotspots(); drawReward();
          shatterCard();
        } else {
          msg.textContent = (adv.data && adv.data.error) || 'SUBMIT FAILED';
        }
      });
    });
}

var REFRESH_CD = 30000;
var refreshAt = 0;
try { refreshAt = Number(sessionStorage.getItem('mapRefreshAt') || 0) || 0; } catch (e) {}

var refreshTimer = 0;
function tickRefresh() {
  var btn = document.getElementById('refreshBtn');
  if (!btn) return;
  var left = Math.ceil((refreshAt - Date.now()) / 1000);
  if (left > 0) {
    btn.disabled = true; btn.textContent = '⟳ ' + left;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(tickRefresh, 250);   // 只在冷却期间轮询
  } else {
    btn.disabled = false; btn.textContent = '⟳';
  }
}

// 滚轮/拖拽平移（无滚动条）
function bindPan() {
  var sc = document.getElementById('scroll');
  if (!sc || sc.__panBound) return;
  sc.__panBound = true;

  function clampZ(z) { return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z)); }

  // 以锚点为基准缩放（Ctrl/⌘ + 滚轮）
  function applyZoom(next, anchorX) {
    next = clampZ(next);
    if (Math.abs(next - ZOOM) < 0.001) return;
    var vx = (sc.scrollLeft + anchorX) / PXCSS;
    ZOOM = next;
    fitScale(); draw(); hotspots(); drawReward();
    sc.scrollLeft = Math.max(0, vx * PXCSS - anchorX);
  }

  sc.addEventListener('wheel', function (e) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      var r = sc.getBoundingClientRect();
      applyZoom(ZOOM * (e.deltaY > 0 ? 0.9 : 1.1), e.clientX - r.left);
      return;
    }
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { sc.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });

  var pts = new Map();
  var pinch = null, lastK = 1;
  var down = false, startX = 0, startY = 0, startSL = 0, startST = 0, moved = 0;

  function dist() { var a = Array.from(pts.values()); return Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); }
  function midX() { var a = Array.from(pts.values()); return (a[0].x + a[1].x) / 2; }

  sc.addEventListener('pointerdown', function (e) {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      pinch = { d0: Math.max(1, dist()), z0: ZOOM, mid: midX(), sl0: sc.scrollLeft };
      lastK = 1; down = false; moved = 0;
    } else if (pts.size === 1) {
      down = true; moved = 0;
      startX = e.clientX; startY = e.clientY;
      startSL = sc.scrollLeft; startST = sc.scrollTop;
    }
  });

  sc.addEventListener('pointermove', function (e) {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size >= 2) {
      lastK = Math.max(0.3, Math.min(3, dist() / pinch.d0));
      document.getElementById('mapbox').style.transform = 'scale(' + lastK.toFixed(3) + ')';
      return;
    }
    if (!down) return;
    var dx = e.clientX - startX, dy = e.clientY - startY;
    moved = Math.max(moved, Math.abs(dx), Math.abs(dy));
    if (moved > 4) { sc.scrollLeft = startSL - dx; sc.scrollTop = startST - dy; }
  });

  function finish(e) {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pinch && pts.size < 2) {
      var box = document.getElementById('mapbox');
      box.style.transform = '';
      var r = sc.getBoundingClientRect();
      var anchorX = pinch.mid - r.left;
      var vx = (pinch.sl0 + anchorX) / PXCSS;
      ZOOM = clampZ(pinch.z0 * lastK);
      pinch = null; lastK = 1;
      fitScale(); draw(); hotspots(); drawReward();
      sc.scrollLeft = Math.max(0, vx * PXCSS - anchorX);
    }
    if (pts.size === 0) down = false;
  }
  var lastT = 0, lastX = 0, lastY = 0, vx = 0, vy = 0, glideRaf = 0;
  sc.addEventListener('pointerup', finish);
  sc.addEventListener('pointercancel', finish);
  sc.addEventListener('pointerleave', finish);

  // 拖动惯性
  sc.addEventListener('pointermove', function (e) {
    if (!down) return;
    var now = performance.now();
    if (lastT && now - lastT > 0 && now - lastT < 90) {
      vx = (e.clientX - lastX) / (now - lastT);
      vy = (e.clientY - lastY) / (now - lastT);
    }
    lastT = now; lastX = e.clientX; lastY = e.clientY;
  }, { passive: true });

  sc.addEventListener('pointerup', function () {
    lastT = 0;
    if (Math.abs(vx) < 0.15 && Math.abs(vy) < 0.15) return;
    cancelAnimationFrame(glideRaf);
    var gx = -vx * 16, gy = -vy * 16;   // 每帧位移（px）
    (function glide() {
      gx *= 0.92; gy *= 0.92;
      if (Math.abs(gx) < 0.4 && Math.abs(gy) < 0.4) return;
      sc.scrollLeft += gx;
      sc.scrollTop += gy;
      glideRaf = requestAnimationFrame(glide);
    })();
    vx = 0; vy = 0;
  }, { passive: true });

  // 双击：1× <i class="fa-solid fa-left-right"></i> 2× 缩放（水晶球热区除外）
  var lastTap = 0, tapX = 0, tapY = 0;
  sc.addEventListener('pointerup', function (e) {
    if (moved > 8) { lastTap = 0; return; }
    if (e.target && e.target.closest && e.target.closest('.hot')) return;
    var now = Date.now();
    if (now - lastTap < 340 && Math.hypot(e.clientX - tapX, e.clientY - tapY) < 46) {
      var r = sc.getBoundingClientRect();
      applyZoom(ZOOM < 1.6 ? 2 : 1, e.clientX - r.left);
      lastTap = 0;
    } else { lastTap = now; tapX = e.clientX; tapY = e.clientY; }
  });

  // 拖动之后不要顺带点开水晶球
  sc.addEventListener('click', function (e) {
    if (moved > 8) { e.stopPropagation(); e.preventDefault(); moved = 0; }
  }, true);
}

function buildRail() {
  var rail = document.getElementById('rail');
  if (!rail) return;
  rail.innerHTML = '';
  G.CHAPTERS.forEach(function (ch, i) {
    var b = document.createElement('button');
    b.className = 'chip' + (i === 0 ? ' on' : '');
    b.textContent = 'CH' + ch.n + ' ' + ch.name;
    b.onclick = function () {
      Array.prototype.forEach.call(rail.querySelectorAll('.chip'), function (x) { x.classList.remove('on'); });
      b.classList.add('on');
      document.getElementById('scroll').scrollLeft = i * G.CHW * G.T * PXCSS - 8;
      drawReward();
    };
    rail.appendChild(b);
  });
}

function buyEnergy(times) {
  times = times || 1;
  api('buyEnergy', 'POST', { n: times }).then(function (r) {
    if (!r.ok) { toast(r.data.error === 'NOT ENOUGH TOKEN' ? 'NOT ENOUGH TOKEN' : (r.data.error || 'BUY FAILED')); return; }
    S.energy = r.data.energy; if (typeof r.data.token === 'number') S.token = r.data.token;
    syncHud();
    toast('+' + r.data.gained + ' ENERGY');
    if (document.getElementById('energyVeil').classList.contains('on')) {
      document.getElementById('energyVeil').classList.remove('on');
    }
  });
}

function openEnergyGate(need, have) {
  var body = document.getElementById('energyBody');
  var head = document.getElementById('energyHead');
  if (head) {
    if(have<need)
      head.textContent='Not enough energy!';
    else
      head.textContent='Buy 120 energy?';
  }
  if (body) {
    body.innerHTML =
      '<div style="font-size:10px;line-height:1.7;color:var(--mist)">' +
      'You need at least <b style="color:#7fd4ff">' + need + ' <i class="fa-solid fa-bolt"></i></b> to start this problem.<br>' +
      'Current energy: <b style="color:' + (have > 0 ? '#7fd4ff' : '#ff8b82') + '">' + have + ' <i class="fa-solid fa-bolt"></i></b>' +
      '</div>' +
      '<button class="qbuy" id="buyEnergyBtn" style="display:inline-flex;align-items:center;justify-content:center;gap:6px;line-height:1;">' +
  '50000 <img class="gem" src="/assets/img/ys.png" alt="" style="display:block;height:1.1em;width:auto;">' +
'</button>';
    var bb = document.getElementById('buyEnergyBtn');
    if (bb) bb.onclick = function () { buyEnergy(1); };
  }
  document.getElementById('energyVeil').classList.add('on');
}

function bind() {
  document.getElementById('adminBtn').onclick = function () { location.href = '/map-admin'; };
  document.getElementById('refreshBtn').onclick = function () {
    if (Date.now() < refreshAt) return;
    refreshAt = Date.now() + REFRESH_CD;
    try { sessionStorage.setItem('mapRefreshAt', String(refreshAt)); } catch (e) {}
    tickRefresh();
    toast('RELOADING…');
    refresh().then(function () { toast('MAP RELOADED'); });
  };
  tickRefresh();
  bindPan();
  document.getElementById('helpBtn').onclick = function () {
    var v = document.getElementById('helpVeil');
    v.classList.add('on');
    Array.prototype.forEach.call(v.querySelectorAll('.help .m'), function (el) {
      if (el.dataset.done) return;
      try { katex.render(el.dataset.tex, el, { displayMode: el.dataset.display === '1', throwOnError: false }); el.dataset.done = '1'; } catch (e) {}
    });
  };
  document.getElementById('helpX').onclick = function () { document.getElementById('helpVeil').classList.remove('on'); };
  document.getElementById('helpVeil').onclick = function (e) { if (e.target.id === 'helpVeil') e.currentTarget.classList.remove('on'); };
  document.getElementById('lootVeil').onclick = function () {
    var v = document.getElementById('lootVeil');
    if (!v.classList.contains('on')) return;
    var slot = document.getElementById('lootSlot') || document.getElementById('lootGrid') || document.getElementById('lootAmt');
    var rect = slot.getBoundingClientRect();
    v.classList.remove('on');
    if (!pendingLoot) return;
    var reward = pendingLoot.reward, beforeToken = pendingLoot.before;
    pendingLoot = null;
    gemBurst(reward, { getBoundingClientRect: function () { return rect; } });
    animateToken(beforeToken, S.token || beforeToken, 1100, reward);
    toast('+' + fmtTokens(reward) + ' TOKEN');
  };

  document.getElementById('shopX').onclick = function () { document.getElementById('shopVeil').classList.remove('on'); };
  document.getElementById('shopVeil').onclick = function (e) { if (e.target.id === 'shopVeil') this.classList.remove('on'); };
  // 事件委托：按钮随价格重渲染，静态绑定会丢
  document.addEventListener('click', function (e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-buy-n]') : null;
    if (!btn || btn.disabled) return;
    e.preventDefault();
    var n = Number(btn.getAttribute('data-buy-n')) || 1;
    btn.disabled = true;
    api('buy', 'POST', { item: 'devilpass', n: n }).then(function (r) {
      btn.disabled = false;
      if (!r.ok) { toast(r.data.error || 'BUY FAILED'); return; }
      ITEMS.devilpass = r.data.count || 0;
      if (typeof r.data.token === 'number') S.token = r.data.token;
      syncShop(); syncHud();
      passPop(n);
      toast('BOUGHT ' + n + ' DEVIL PASS · ' + fmtTokens(r.data.spent));
    }, function () { btn.disabled = false; });
  });
  document.getElementById('useMinus').onclick = function () { shopQty = 1; syncShop(); };
  document.getElementById('usePlus').onclick = function () { shopQty = Math.min(Math.max(1, ITEMS.devilpass), shopQty + 1); syncShop(); };
  // 魔王通行证一次只能用一张：数量控件锁死
  ['useMinus','usePlus'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) { el.disabled = true; el.style.opacity = '.35'; el.style.pointerEvents = 'none'; }
  });
  var __passQtyLocked = true;
  var __uq = document.getElementById('useQty');
  if (__uq) __uq.textContent = '1';

  document.getElementById('useGo').onclick = function () {
    var n = shopQty;
    var useBody = { item: 'devilpass', n: n };
    if (shopMode === 'use' && current && gateSourceIds()[current.id]) useBody.steleId = current.id;
    api('use', 'POST', useBody).then(function (r) {
      if (!r.ok) return toast(r.data.error || 'USE FAILED');
      ITEMS.devilpass = r.data.left || 0;
      shopQty = 1;
      syncShop();
      document.getElementById('shopVeil').classList.remove('on');
       // 只关商店面板；水晶球保持打开，让用户看着通行证飞进珠子
      var clearedList = r.data.cleared || [];
      var touched = [];
      clearedList.forEach(function (c) { if (touched.indexOf(c.steleId) < 0) touched.push(c.steleId); });
      var beforeIds = unlockIdSet();
        var keepId = current ? current.id : null;
       if (r.data.failed) {
         // 失败：只飞这一张，抽搐 → 珠子闪红 → 碎裂
         var at = r.data.attempt ? [{ pid: r.data.attempt.pid, steleId: r.data.attempt.steleId }] : [];
         playPassAnimation(at, true);
         toast('PASS BROKEN · ' + Math.round((r.data.chance || 0) * 100) + '% RISK');
         setTimeout(function () { refresh(); }, 1500);
         return;
       }
       playPassAnimation(clearedList);
      var _spread = {};
       clearedList.forEach(function (c) { _spread[c.steleId] = 1; });
       var _stelCount = Object.keys(_spread).length;
       toast('USED ' + (r.data.used || 0) + ' PASS' + (_stelCount > 1 ? ' · ' + _stelCount + ' STELES' : ''));
      setTimeout(function () {
         refresh().then(function () {
           animatePassUnlocks(beforeIds, touched);
           // 弹窗还开着就重绘当前水晶球：珠子点亮、进度更新
           if (keepId && document.getElementById('steleVeil').classList.contains('on')) {
             var n2 = placed().filter(function (q) { return q.id === keepId; })[0];
             if (n2) openStele(n2);
           }
         });
      }, 1200);
    });
  };
  // ── Energy / Daily Quests ──
  var __energyWired = true;
  function openQuest(){ drawQuests(); document.getElementById('questVeil').classList.add('on'); }
  function drawQuests(){
    var box = document.getElementById('questList');
    if (!box) return;
    var qs = S.quests || [];
    box.innerHTML = qs.map(function (q) {
      var pct = q.target ? Math.round(100 * Math.min(1, (q.progress || 0) / q.target)) : (q.claimed ? 100 : 100);
      var stateTxt = q.claimed ? 'CLAIMED' : (q.ready ? 'READY' : (q.target ? (q.progress || 0) + '/' + q.target : ''));
      return '<div class="qrow' + (q.claimed ? ' done' : '') + '">' +
        '<div class="qi"><i class="fa-solid ' + (q.id === 'freeEnergy' ? 'fa-bolt' : 'fa-star') + '"></i></div>' +
        '<div class="qt">' + q.label + '<small>' + q.reward + '</small>' +
          (q.target ? '<div class="qbar"><i style="width:' + pct + '%"></i></div>' : '') +
        '</div>' +
        '<div class="qg">' + stateTxt + '</div>' +
        '<button class="btn" data-quest="' + q.id + '"' + (q.ready ? '' : ' disabled') + '>' +
          (q.claimed ? '<i class="fa-solid fa-check"></i>' : 'CLAIM') + '</button>' +
      '</div>';
    }).join('') || '<div style="color:var(--mist);font-size:10px">NO QUESTS TODAY</div>';
    box.querySelectorAll('[data-quest]').forEach(function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-quest');
        b.disabled = true;
        api('claimQuest', 'POST', { id: id }).then(function (r) {
          if (!r.ok) { toast(r.data.error || 'CLAIM FAILED'); b.disabled = false; return; }
          if (typeof r.data.energy === 'number') S.energy = r.data.energy;
          if (typeof r.data.token === 'number') { var bf = S.token; S.token = r.data.token; animateToken(bf, S.token, 900, r.data.token - bf); }
          toast('CLAIMED · +' + (r.data.gained || 0));
          refresh().then(function () { syncHud(); drawQuests(); });
        }, function () { b.disabled = false; });
      };
    });
  }

  var qb = document.getElementById('questsBtn'); if (qb) qb.onclick = openQuest;
  var qx = document.getElementById('questX'); if (qx) qx.onclick = function () { document.getElementById('questVeil').classList.remove('on'); };
  var qv = document.getElementById('questVeil'); if (qv) qv.onclick = function (e) { if (e.target === qv) qv.classList.remove('on'); };
  var ex = document.getElementById('energyX'); if (ex) ex.onclick = function () { document.getElementById('energyVeil').classList.remove('on'); };
  var ev = document.getElementById('energyVeil'); if (ev) ev.onclick = function (e) { if (e.target === ev) ev.classList.remove('on'); };
  var ec = document.getElementById('cEnergyChip');
  if (ec) ec.onclick = function () { openEnergyGate(4, S.energy || 0); };

  // 折扣倒计时：每 30 秒本地重算一次（价格仍以服务端为准，下单时再取）
  var __flashTick = true;
  setInterval(function () {
    var f = S.shop && S.shop.flash; if (!f) return;
    var t = document.getElementById('flashClock'); if (!t) return;
    if (f.active) { f.endsInMs = Math.max(0, (f.endsInMs || 0) - 30000); t.textContent = fmtClock(f.endsInMs); }
    else { f.nextInMs = Math.max(0, (f.nextInMs || 0) - 30000); t.textContent = fmtClock(f.nextInMs); }
  }, 30000);

  document.getElementById('steleX').onclick = function () { document.getElementById('steleVeil').classList.remove('on'); };
  document.getElementById('steleVeil').onclick = function (e) { if (e.target.id === 'steleVeil') e.currentTarget.classList.remove('on'); };
  document.getElementById('cardX').onclick = function () { document.getElementById('cardVeil').classList.remove('on'); };
  document.getElementById('cardVeil').onclick = function (e) { if (e.target.id === 'cardVeil') e.currentTarget.classList.remove('on'); };
  document.getElementById('ctText').onclick = function () { setCardMode('text'); };
  document.getElementById('ctSteps').onclick = function () { setCardMode('steps'); };
  document.getElementById('cardInput').addEventListener('input', updatePreview);
  document.getElementById('cardGoSteps').onclick = function () {
    if (busy('substeps')) return;
    var b = this;
    doSubmitSteps(b).then(function () { unbusy('substeps'); }, function () { unbusy('substeps'); });
  };
  document.getElementById('cardGo').onclick = function () {
    if (busy('submit')) return;
    var btn = document.getElementById('cardGo');
    btn.disabled = true;
    doSubmit(btn).then(function () { unbusy('submit'); btn.disabled = false; },
                       function () { unbusy('submit'); btn.disabled = false; });
  };
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') Array.prototype.forEach.call(document.querySelectorAll('.veil'), function (v) { v.classList.remove('on'); });
  });

  buildRail();
  // 滚动：合并到每帧一次，且 drawReward 在章节未变时直接返回
  var rewardRaf = 0;
  document.getElementById('scroll').addEventListener('scroll', function () {
    if (rewardRaf) return;
    rewardRaf = requestAnimationFrame(function () { rewardRaf = 0; drawReward(); });
  }, { passive: true });

  var rz = null;
  window.addEventListener('resize', function () {
    clearTimeout(rz);
    rz = setTimeout(function () {
      if (fitScale()) { draw(); hotspots(); drawReward(); }
    }, 80);
  });
}

var toastTimer = null;
function toast(m) {
  var t = document.getElementById('toast');
  t.textContent = m; t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.classList.remove('on'); }, 1600);
}

bind();
var di = document.getElementById('devilIcon');
if (di) drawDevilPass(di.getContext('2d'), 0, 0, 64);
refresh();
requestAnimationFrame(function () {
  fitScale(); draw(); hotspots(); drawReward(); focusCurrent();
});
})();
