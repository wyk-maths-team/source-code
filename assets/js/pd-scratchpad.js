// assets/js/pd-scratchpad.js —— 题目详情页的草稿板（Scratchpad）
//
// 在 Submissions 按钮左边加一个按钮，点开后是一个盖住整页的画板：
//   顶栏：题目 id - 名称 + 关闭
//   正文：题干
//   底部：提交按钮 + 状态
// 画布是点阵纸，支持 4 档笔粗、6 种颜色、撤销、清空。
//
// 提交不走自己的接口：把画布导出成 base64 塞进工作台的 photo 面板，
// 再触发原本的 Submit，让图片批改走和拍照上传完全相同的路径。

(function () {
  'use strict';

  const COLORS = ['#111827', '#dc2626', '#2563eb', '#16a34a', '#d97706', '#7c3aed'];
  const WIDTHS = [2, 4, 7, 11];

  let root = null;
  let canvas = null;
  let ctx = null;
  let pad = null;          // { strokes, active, color, width, erase }
  let dpr = 1;
  let activeContext = null; // external caller context (e.g. Course inline Draw); null = normal detail page

  // ── 草稿：按题目存到 localStorage，关掉画板/刷新后还能接上 ──
  const DRAFT_PREFIX = 'pd_scratchpad:';

  function currentPid() {
    const el = document.getElementById('detailProblemName');
    const txt = el ? el.textContent.trim() : '';
    const m = /^([A-Za-z0-9_-]+)/.exec(txt);
    return m ? m[1] : '';
  }

  function draftKey() {
    if (activeContext && activeContext.draftKey) return activeContext.draftKey;
    const pid = currentPid();
    return pid ? DRAFT_PREFIX + pid : '';
  }

  function saveDraft() {
    const key = draftKey();
    if (!key || !pad || !canvas) return;
    // PadStore 负责量化编码：主存 IndexedDB，失败才退回 localStorage
    if (window.PadStore) PadStore.save(key, pad.strokes);
  }

  /** 同步读 localStorage 兜底副本，先让画面有东西 */
  function loadDraftSync() {
    const key = draftKey();
    if (!key || !window.PadStore) return [];
    const r = PadStore.loadSync(key);
    return r.found ? r.strokes : [];
  }

  /** 异步读主数据（IndexedDB） */
  async function loadDraft() {
    const key = draftKey();
    if (!key || !window.PadStore) return [];
    return PadStore.load(key);
  }

  function clearDraft() {
    const key = draftKey();
    if (key && window.PadStore) PadStore.remove(key);
  }

  function el(tag, cls, html) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (html != null) n.innerHTML = html;
    return n;
  }

  function buildDom() {
    root = el('div', 'sp-overlay');
    root.innerHTML =
      '<div class="sp-panel">' +
        '<div class="sp-head">' +
          '<div class="sp-title" id="spTitle"></div>' +
          '<button type="button" class="sp-close" id="spClose" title="Close"><i class="fas fa-times"></i></button>' +
        '</div>' +
        '<div class="sp-statement" id="spStatement"></div>' +
        '<div class="sp-tools">' +
          '<span class="sp-colors" id="spColors"></span>' +
          '<span class="sp-widths" id="spWidths"></span>' +
          '<span class="sp-gap"></span>' +
          '<button type="button" class="sp-tool" id="spUndo" title="Undo"><i class="fas fa-rotate-left"></i></button>' +
          '<button type="button" class="sp-tool" id="spClear" title="Clear"><i class="fas fa-trash"></i></button>' +
        '</div>' +
        '<div class="sp-canvas-wrap"><canvas id="spCanvas"></canvas></div>' +
        '<div class="sp-foot">' +
          '<span class="sp-status" id="spStatus"></span>' +
          '<button type="button" class="sp-submit" id="spSubmit"><i class="fas fa-paper-plane"></i> Submit drawing</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(root);

    canvas = root.querySelector('#spCanvas');
    ctx = canvas.getContext('2d');
    // actives: pointerId -> 正在画的那一笔，多根手指各自独立
    pad = { strokes: [], actives: new Map(), color: COLORS[0], width: WIDTHS[1], erase: false };

    // 颜色
    const colorsBox = root.querySelector('#spColors');
    COLORS.forEach((c, i) => {
      const b = el('button', 'sp-color' + (i === 0 ? ' on' : ''));
      b.type = 'button';
      b.style.background = c;
      b.dataset.color = c;
      b.addEventListener('click', () => {
        pad.color = c;
        pad.erase = false;
        colorsBox.querySelectorAll('.sp-color').forEach((o) => o.classList.toggle('on', o === b));
      });
      colorsBox.appendChild(b);
    });

    // 粗细
    const widthsBox = root.querySelector('#spWidths');
    WIDTHS.forEach((w, i) => {
      const b = el('button', 'sp-width' + (i === 1 ? ' on' : ''));
      b.type = 'button';
      b.dataset.width = String(w);
      b.innerHTML = '<span style="width:' + Math.min(16, w + 4) + 'px;height:' + Math.min(16, w + 4) + 'px"></span>';
      b.addEventListener('click', () => {
        pad.width = w;
        widthsBox.querySelectorAll('.sp-width').forEach((o) => o.classList.toggle('on', o === b));
      });
      widthsBox.appendChild(b);
    });

    root.querySelector('#spClose').addEventListener('click', close);
    root.addEventListener('click', (e) => { if (e.target === root) close(); });
    root.querySelector('#spUndo').addEventListener('click', () => {
      if (pad.actives.size) { pad.actives.clear(); redraw(); saveDraft(); return; }
      pad.strokes.pop();
      redraw();
      saveDraft();
    });
    root.querySelector('#spClear').addEventListener('click', () => {
      pad.strokes = [];
      pad.actives.clear();
      redraw();
      clearDraft();
    });
    root.querySelector('#spSubmit').addEventListener('click', submitDrawing);

    bindDrawing();
  }

  function fit() {
    if (!canvas) return;
    const box = canvas.parentElement;
    const w = box.clientWidth || 600;
    const h = box.clientHeight || 400;
    dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    canvas.style.width = w + 'px';
    canvas.style.height = h + 'px';
    redraw();
  }

  function paintBase() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // 均匀小点
    const step = 22 * dpr;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.32)';
    const r = Math.max(1.2, dpr * 1.2);
    for (let y = step; y < canvas.height; y += step) {
      for (let x = step; x < canvas.width; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.scale(dpr, dpr);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }

  function strokePath(st) {
    if (!st.points.length) return;
    ctx.strokeStyle = st.color;
    ctx.lineWidth = st.width;
    ctx.beginPath();
    const p0 = st.points[0];
    ctx.moveTo(p0.x, p0.y);
    if (st.points.length === 1) { ctx.lineTo(p0.x + 0.1, p0.y + 0.1); }
    else for (let i = 1; i < st.points.length; i++) ctx.lineTo(st.points[i].x, st.points[i].y);
    ctx.stroke();
  }

  function redraw() {
    if (!ctx) return;
    paintBase();
    for (const st of pad.strokes) strokePath(st);
    for (const st of pad.actives.values()) strokePath(st);
  }

  function pos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function bindDrawing() {
    canvas.addEventListener('pointerdown', (e) => {
      try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
      // 每个 pointerId 一笔：多指同时画互不干扰
      pad.actives.set(e.pointerId, { color: pad.color, width: pad.width, points: [pos(e)] });
      e.preventDefault();
    });
    canvas.addEventListener('pointermove', (e) => {
      const st = pad.actives.get(e.pointerId);
      if (!st) return;
      st.points.push(pos(e));
      redraw();
      e.preventDefault();
    });
    const end = (e) => {
      const st = pad.actives.get(e.pointerId);
      if (!st) return;
      if (st.points.length) pad.strokes.push(st);
      pad.actives.delete(e.pointerId);
      try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
      redraw();
      saveDraft();
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('pointerleave', (e) => {
      // 手指滑出画布时不要把这一笔丢掉
      const st = pad.actives.get(e.pointerId);
      if (st && e.buttons === 0) end(e);
    });
  }

  /** Open the same scratchpad on the problem detail page (no options) or as a
   * reusable overlay for another caller such as Course's inline Draw button. */
  function openScratchpad(opts) {
    ensureCss();
    if (!root) buildDom();
    const external = !!(opts && typeof opts === 'object' && opts.external === true);
    if (external) {
      const key = opts.pid ? DRAFT_PREFIX + opts.pid : (opts.draftKey || '');
      activeContext = { draftKey: key, onSubmit: typeof opts.onSubmit === 'function' ? opts.onSubmit : null, closeOnSuccess: opts.closeOnSuccess === true };
      root.querySelector('#spTitle').textContent = opts.title || 'Scratchpad';
      root.querySelector('#spStatement').innerHTML = opts.statementHtml || '';
      if (typeof opts.renderMath === 'function') { try { opts.renderMath(root.querySelector('#spStatement')); } catch (e) {} }
      else { try { if (window.PD && PD.renderMath) PD.renderMath(root.querySelector('#spStatement')); } catch (e) {} }
    } else {
      activeContext = null;
      const titleEl = document.getElementById('detailProblemName');
      root.querySelector('#spTitle').textContent = titleEl ? titleEl.textContent.trim() : 'Scratchpad';
      const stmtEl = document.getElementById('statementContent');
      root.querySelector('#spStatement').innerHTML = stmtEl ? stmtEl.innerHTML : '';
      try { if (window.PD && PD.renderMath) PD.renderMath(root.querySelector('#spStatement')); } catch (e) {}
    }

    root.querySelector('#spStatus').textContent = '';
    root.style.display = 'flex';
    document.body.style.overflow = 'hidden';

    // 恢复这道题上次没交出去的笔迹
    pad.strokes = [];
    pad.actives.clear();
    setTimeout(async () => {
      fit();
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      let draft = loadDraftSync();
      if (!draft.length) draft = await loadDraft();   // 主数据在 IndexedDB
      if (draft.length) {
        pad.strokes = draft;
        redraw();
      }
    }, 30);
  }

  // Detail-page entrypoint (kept parameterless for its existing click listeners and CLS tests).
  function open() {
    ensureCss();
    return openScratchpad(arguments[0]);
  }

  function close(skipSave) {
    // DOM event listeners pass an Event here; only the explicit internal boolean skips saving.
    if (skipSave !== true) saveDraft();
    if (root) root.style.display = 'none';
    document.body.style.overflow = '';
  }

  // 把画布塞进工作台的 photo 面板，再触发原本的提交
  function submitDrawing() {
    const status = root.querySelector('#spStatus');
    const btn = root.querySelector('#spSubmit');

    // 有没有画东西：检查像素里有没有非白点
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let inked = false;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 245 || data[i + 1] < 245 || data[i + 2] < 245) { inked = true; break; }
    }
    if (!inked) { status.textContent = 'Draw something first'; return; }

    const imageData = canvas.toDataURL('image/jpeg', 0.9);

    // External caller (Course inline Draw): hand the sketch to its own submit pipeline.
    if (activeContext && activeContext.onSubmit) {
      btn.disabled = true;
      status.textContent = 'Submitting…';
      Promise.resolve().then(() => activeContext.onSubmit(imageData)).then(() => {
        clearDraft(); pad.strokes = []; pad.actives.clear(); redraw();
        btn.disabled = false; status.textContent = 'Submitted';
        if (activeContext.closeOnSuccess) close(true);
      }).catch((err) => {
        btn.disabled = false;
        status.textContent = (err && err.message) || 'Submit failed';
      });
      return;
    }

    const wb = window.__PD_EXTRAS__ && window.__PD_EXTRAS__.workbench;
    const checkBtn = document.getElementById('checkAnswerBtn');
    if (!wb || !checkBtn) { status.textContent = 'Workbench not ready — reload the page'; return; }

    // 贴到 photo 面板
    wb.imageData = imageData;
    const previewImg = document.getElementById('imagePreview');
    const preview = document.getElementById('wbPhotoPreview');
    const dropzone = document.getElementById('wbDropzone');
    if (previewImg) previewImg.src = imageData;
    if (preview) preview.hidden = false;
    if (dropzone) dropzone.hidden = true;
    wb.setMode('photo');

    // 交出去了就不留草稿，下次打开是干净的
    clearDraft();

    btn.disabled = true;
    status.textContent = 'Submitting…';

    // 把页面上工作台的状态变化同步到覆盖层的状态行
    const statusBox = document.getElementById('wbStatus');
    const sync = () => {
      if (statusBox && statusBox.textContent) status.textContent = statusBox.textContent.slice(0, 160);
    };
    let observer = null;
    if (statusBox && window.MutationObserver) {
      observer = new MutationObserver(sync);
      observer.observe(statusBox, { childList: true, characterData: true, subtree: true });
    }

    checkBtn.click();

    // 提交结束（按钮重新可点）后停掉观察
    const stop = setInterval(() => {
      sync();
      if (!checkBtn.disabled || btn.disabled === false) { /* noop */ }
      if (!checkBtn.disabled) {
        clearInterval(stop);
        if (observer) observer.disconnect();
        btn.disabled = false;
        if (!status.textContent || status.textContent === 'Submitting…') status.textContent = 'Submitted';
      }
    }, 800);
    setTimeout(() => {
      clearInterval(stop);
      if (observer) observer.disconnect();
      btn.disabled = false;
    }, 180000);
  }

  function ensureCss() {
    if (document.getElementById('spCss')) return;
    const l = document.createElement('link');
    l.id = 'spCss';
    l.rel = 'stylesheet';
    l.href = '/assets/css/pd-scratchpad.css' + (window.__assetV ? window.__assetV('/assets/css/pd-scratchpad.css') : '');
    document.head.appendChild(l);
  }

  function mount() {
    ensureCss();   // 先把隱藏畫板的樣式載好，點開時不會先看到無樣式的閃動
    // 題目頁的 Scratchpad 按鈕由 pd-script 首幀直接輸出（避免晚到插入推開 Submit 等按鈕）；
    // 這裡只綁定點擊。舊頁面 / 兼容路徑仍在找不到按鈕時補建。
    const existing = document.getElementById('scratchpadBtn');
    if (existing) {
      if (existing.dataset.spBound !== '1') {
        existing.dataset.spBound = '1';
        existing.addEventListener('click', open);
      }
      return;
    }
    const btn = document.getElementById('submissionsBtn');
    if (!btn) return;
    const sp = el('button', 'wb-btn-secondary', '<i class="fas fa-tablet-screen-button"></i> Scratchpad');
    sp.type = 'button';
    sp.id = 'scratchpadBtn';
    sp.title = 'Open a full-screen scratchpad';
    sp.dataset.spBound = '1';
    sp.addEventListener('click', open);
    btn.parentNode.insertBefore(sp, btn);
  }

  window.addEventListener('resize', () => {
    if (root && root.style.display === 'flex') fit();
  });

  // Exposed for Course's inline Draw button and other pages that provide their own problem context.
  window.PDScratchpad = { open: openScratchpad, close: close };

  function isProblemDetailPage() {
    return !!(document.getElementById('detailProblemName') || document.getElementById('statementContent') || document.getElementById('checkAnswerBtn'));
  }

  // 题目正文是异步渲染的，按钮不一定立刻在。只在题目详情页自动挂载；其他页面按需调用 PDScratchpad.open。
  function waitAndMount() {
    if (!isProblemDetailPage()) return;
    mount();
    if (!document.getElementById('scratchpadBtn')) setTimeout(waitAndMount, 300);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', waitAndMount);
  } else {
    waitAndMount();
  }
  // 换题（SPA 式重渲染）时按钮会被重建，再补几次（仅详情页）。
  if (isProblemDetailPage()) { setTimeout(waitAndMount, 1200); setTimeout(waitAndMount, 3000); }
})();
