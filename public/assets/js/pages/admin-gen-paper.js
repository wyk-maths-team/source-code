// assets/js/pages/admin-gen-paper.js —— 管理员生成 M2 模拟卷
// 生成成功立刻触发一次下载；同一组参数命中缓存时不再烧 token。

(function () {
  'use strict';

  var user = getCurrentUser();
  if (!isLoggedIn() || (user.role !== 'admin' && user.role !== 'root')) {
    window.location.href = '/index.html';
    return;
  }

  var main = document.getElementById('mainContent');

  function authHeaders() {
    var t = (typeof getToken === 'function') ? getToken() : (localStorage.getItem('auth_token') || '');
    return t ? { 'Authorization': 'Bearer ' + t } : {};
  }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  var TOPICS = [["first-principles","Differentiation from first principles"],["binomial","Binomial theorem"],["induction","Mathematical induction"],["trigonometry","Trigonometric identities and equations"],["integration-technique","Techniques of integration"],["definite-integral","Definite integrals and symmetry"],["area-volume","Areas and volumes of revolution"],["related-rates","Related rates and optimisation"],["rational-functions","Rational functions and curve sketching"],["matrices","Matrices"],["systems","Systems of linear equations"],["vectors","Vectors"],["modelling","Modelling and cross-topic"]];

  var topicBoxes = TOPICS.map(function (t) {
    return '<label class="gp-topic"><input type="checkbox" value="' + t[0] + '" checked> ' + esc(t[1]) + '</label>';
  }).join('');

  main.innerHTML = [
    '<div class="gp-wrap">',
    '  <div class="gp-header">',
    '    <h1><i class="fas fa-wand-magic-sparkles"></i> Paper generator</h1>',
    '    <p class="gp-lead">HKDSE M2 mock. Generation writes a paper into the library; you can rename or edit it afterwards.</p>',
    '  </div>',
    '',
    '  <section class="gp-card">',
    '    <div class="gp-row">',
    '      <label for="gpName">Paper name</label>',
    '      <input type="text" id="gpName" maxlength="120" placeholder="2026 Mock &middot; Set A">',
    '    </div>',
    '    <div class="gp-grid">',
    '      <div class="gp-row"><label for="gpCount">Questions</label>',
    '        <input type="number" id="gpCount" min="5" max="20" step="1" value="13"></div>',
    '      <div class="gp-row"><label for="gpYear">Year</label>',
    '        <input type="number" id="gpYear" min="2000" max="2100" value="2026"></div>',
    '      <div class="gp-row"><label for="gpSet">Set</label>',
    '        <input type="text" id="gpSet" maxlength="40" placeholder="Set 1"></div>',
    '    </div>',
    '',
    '    <div class="gp-row">',
    '      <label for="gpDifficulty">Difficulty <span id="gpDiffLabel">2</span></label>',
    '      <input type="range" id="gpDifficulty" min="0" max="4" step="1" value="2">',
    '      <div class="gp-hint">0 easiest &middot; 4 hardest (Section B all semi-out-of-syllabus)</div>',
    '    </div>',
    '',
    '    <div class="gp-row">',
    '      <label for="gpDivergence">Divergence <span id="gpDivLabel">40</span></label>',
    '      <input type="range" id="gpDivergence" min="0" max="100" step="5" value="40">',
    '      <div class="gp-hint">Higher values make papers less like each other.</div>',
    '    </div>',
    '',
    '    <div class="gp-row">',
    '      <label class="gp-check"><input type="checkbox" id="gpExamples" checked> Attach difficulty samples (lowers divergence)</label>',
    '    </div>',
    '    <div class="gp-row">',
    '      <label class="gp-check"><input type="checkbox" id="gpStream" checked> Stream the reasoning (SSE)</label>',
    '      <div class="gp-hint">Off: wait for the whole paper, no live output.</div>',
    '    </div>',
    '    <div class="gp-row">',
    '      <label class="gp-check"><input type="checkbox" id="gpForce"> Force regenerate, ignore cache</label>',
    '    </div>',
    '',
    '    <div class="gp-row">',
    '      <label>Topics</label>',
    '      <div class="gp-topics">' + topicBoxes + '</div>',
    '    </div>',
    '',
    '    <div class="gp-actions">',
    '      <button id="gpGo" class="gp-btn"><i class="fas fa-bolt"></i> Generate</button>',
    '      <button id="gpGoCached" class="gp-btn gp-btn-ghost"><i class="fas fa-database"></i> Try cache first</button>',
    '    </div>',
    '    <div id="gpStatus" class="gp-status"></div>',
    '    <div id="gpProg" class="gp-prog" style="display:none">',
    '      <div class="gp-prog-bar" id="gpProgBar"></div>',
    '      <div class="gp-prog-text" id="gpProgText"></div>',
    '    </div>',
    '    <div class="gp-think-wrap" style="display:none">',
    '      <div class="gp-think-head"><i class="fas fa-brain"></i> Reasoning stream</div>',
    '      <pre id="gpThink" class="gp-think"></pre>',
    '    </div>',
    '  </section>',
    '',
    '  <section class="gp-card gp-result" id="gpResult" style="display:none"></section>',
    '</div>',
  ].join('');

  var dEl = document.getElementById('gpDifficulty');
  var vEl = document.getElementById('gpDivergence');
  dEl.addEventListener('input', function () { document.getElementById('gpDiffLabel').textContent = dEl.value; });
  vEl.addEventListener('input', function () { document.getElementById('gpDivLabel').textContent = vEl.value; });

  var statusEl = document.getElementById('gpStatus');
  var resultEl = document.getElementById('gpResult');
  var busy = false;

  // ── 思维链：环形缓冲 + 帧节流 ──
  // 模型一路流下来会有几万条 delta，直接 textContent += 会让 DOM 无限增长。
  // 这里只留最后 MAX_LINES 行，每帧最多刷一次，滚动位置跟着走。
  var MAX_LINES = 240;
  var thinkLines = [];
  var thinkPending = '';
  var thinkScheduled = false;
  var thinkEl = null;

  function attachThink(el) { thinkEl = el; thinkLines = []; thinkPending = ''; if (el) el.textContent = ''; }

  function thinkFlush() {
    thinkScheduled = false;
    if (!thinkEl) return;
    if (thinkPending) {
      var parts = thinkPending.split('\n');
      if (parts.length === 1) {
        // 没有换行就续在最后一行上
        if (thinkLines.length) thinkLines[thinkLines.length - 1] += parts[0];
        else thinkLines.push(parts[0]);
      } else {
        if (thinkLines.length) thinkLines[thinkLines.length - 1] += parts[0];
        for (var k = 1; k < parts.length; k++) thinkLines.push(parts[k]);
      }
      thinkPending = '';
      if (thinkLines.length > MAX_LINES) thinkLines.splice(0, thinkLines.length - MAX_LINES);
      var atBottom = thinkEl.scrollHeight - thinkEl.scrollTop - thinkEl.clientHeight < 40;
      thinkEl.textContent = thinkLines.join('\n');
      if (atBottom) thinkEl.scrollTop = thinkEl.scrollHeight;
    }
  }

  function thinkPush(text) {
    thinkPending += text;
    if (!thinkScheduled) {
      thinkScheduled = true;
      requestAnimationFrame(thinkFlush);
    }
  }
  function setStatus(html, kind) {
    statusEl.className = 'gp-status' + (kind ? ' gp-status-' + kind : '');
    statusEl.innerHTML = html;
  }

  function collect(force) {
    var picked = [].slice.call(document.querySelectorAll('.gp-topic input:checked')).map(function (i) { return i.value; });
    return {
      name: document.getElementById('gpName').value.trim(),
      count: Number(document.getElementById('gpCount').value),
      difficulty: Number(dEl.value),
      divergence: Number(vEl.value),
      withExamples: document.getElementById('gpExamples').checked,
      year: Number(document.getElementById('gpYear').value),
      set: document.getElementById('gpSet').value.trim(),
      topics: picked,
      force: !!force,
      stream: document.getElementById('gpStream').checked,
    };
  }

  async function download(id, name) {
    var res = await fetch('/api/gen-papers?action=download&id=' + encodeURIComponent(id), {
      method: 'POST',
      headers: authHeaders(),
    });
    if (!res.ok) {
      var j = await res.json().catch(function () { return {}; });
      throw new Error(j.message || ('download failed (' + res.status + ')'));
    }
    var blob = await res.blob();
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (name || 'paper') + '.pdf';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
  }

  // ── 進度條 ──
  function setProgress(pct, text) {
    var wrap = document.getElementById('gpProg');
    var bar = document.getElementById('gpProgBar');
    var t = document.getElementById('gpProgText');
    if (!wrap) return;
    if (pct == null) { wrap.style.display = 'none'; return; }
    wrap.style.display = '';
    if (bar) bar.style.width = Math.max(0, Math.min(100, pct)) + '%';
    if (t) t.textContent = text || (pct + '%');
  }

  // ── 後台任務：先建任務拿 jobId，再訂閱進度 ──
  // 生成要幾分鐘，一次性 POST 會被平台/代理掐斷，所以拆成 建立 + 訂閱 兩段。
  async function startJob(body) {
    var res = await fetch('/api/gen-paper', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, authHeaders()),
      body: JSON.stringify(Object.assign({}, body, { background: true })),
    });
    var j = await res.json().catch(function () { return {}; });
    if (!res.ok || !j.jobId) throw new Error(j.message || ('failed to start (' + res.status + ')'));
    return j.jobId;
  }

  async function subscribeJob(jobId, onEvent) {
    var res = await fetch('/api/gen-paper?job=' + encodeURIComponent(jobId), {
      method: 'GET',
      headers: Object.assign({ Accept: 'text/event-stream' }, authHeaders()),
    });
    if (!res.ok || !res.body) {
      var j = await res.json().catch(function () { return {}; });
      throw new Error(j.message || ('subscribe failed (' + res.status + ')'));
    }
    var reader = res.body.getReader();
    var dec = new TextDecoder();
    var buf = '';
    var result = null;
    while (true) {
      var step = await reader.read();
      if (step.done) break;
      buf += dec.decode(step.value, { stream: true });
      var idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        var raw = buf.slice(0, idx); buf = buf.slice(idx + 2);
        if (raw.charAt(0) === ':') continue;              // 心跳註解
        var line = raw.split('\n').find(function (l) { return l.indexOf('data:') === 0; });
        if (!line) continue;
        var payload = line.slice(5).trim();
        if (!payload) continue;
        var evt; try { evt = JSON.parse(payload); } catch (e) { continue; }
        if (evt.type === 'result') result = evt;
        else onEvent(evt);
      }
    }
    return result;
  }

  async function run(force) {
    if (busy) return;
    busy = true;
    document.getElementById('gpGo').disabled = true;
    document.getElementById('gpGoCached').disabled = true;
    resultEl.style.display = 'none';
    var useStream = document.getElementById('gpStream').checked;
    var thinkBox = document.getElementById('gpThink');
    attachThink(thinkBox);
    if (thinkBox) thinkBox.parentNode.style.display = useStream ? '' : 'none';
    setStatus(useStream
      ? '<i class="fas fa-spinner fa-spin"></i> Generating — watch the reasoning stream below.'
      : '<i class="fas fa-spinner fa-spin"></i> Generating — this takes a couple of minutes.');
    try {
      var body = collect(force);
      if (body.stream !== true) {
        var plain = await apiCall('/api/gen-paper', 'POST', body);
        if (!plain || !plain.success) throw new Error((plain && plain.message) || 'generation failed');
        var qnPlain = (plain.paper && plain.paper.questions && plain.paper.questions.length) || 0;
        resultEl.style.display = '';
        resultEl.innerHTML = [
          '<h3>' + esc(plain.name || (plain.meta && plain.meta.title) || 'Untitled') + '</h3>',
          '<div class="gp-meta">' + qnPlain + ' questions &middot; ' + esc((plain.meta && plain.meta.code) || '') + '</div>',
          '<div class="gp-links"><a href="/genpapers.html">Open the library &rarr;</a></div>',
        ].join('');
        await download(plain.id, plain.name || (plain.meta && plain.meta.title) || 'paper');
        setStatus('<i class="fas fa-check"></i> Done — the PDF should be in your downloads.', 'ok');
        return;
      }
      // 兩段式：建立後台任務 → 訂閱進度
      var jobId = await startJob(body);
      setProgress(0, 'queued — waiting for the first batch');
      var r = await subscribeJob(jobId, function (evt) {
        if (evt.type === 'reasoning') { thinkPush(evt.text || ''); return; }
        if (evt.type === 'trimmed') return;
        if (evt.type === 'progress') {
          if (evt.stage === 'plan') {
            setProgress(0, 'planned ' + evt.total + ' questions in ' + evt.batches + ' batches');
          } else if (evt.stage === 'batch') {
            setProgress(evt.pc, 'batch ' + evt.done + '/' + evt.batches + ' — Q' + evt.items);
            setStatus('<i class="fas fa-spinner fa-spin"></i> Generating — batch '
              + esc(evt.done) + '/' + esc(evt.batches) + ' done (' + esc(evt.pc) + '%)');
          } else if (evt.stage === 'repair') {
            setStatus('<i class="fas fa-wrench"></i> Repairing Q' + esc(evt.items) + '…');
          } else if (evt.stage === 'saving') {
            setProgress(100, 'saving…');
          }
        } else if (evt.type === 'cached') {
          setProgress(100, 'cache hit');
          setStatus('<i class="fas fa-database"></i> Cache hit — nothing was spent.');
        } else if (evt.type === 'error') {
          throw new Error(evt.message || 'generation failed');
        }
      });
      if (!r) throw new Error('subscription ended without a result');
      setProgress(100, 'done');
      thinkFlush();
      if (thinkBox) thinkBox.parentNode.style.display = 'none';
      var qn = (r.paper && r.paper.questions && r.paper.questions.length) || 0;
      setStatus(
        (r.cached
          ? '<i class="fas fa-database"></i> Cache hit — nothing was spent.'
          : '<i class="fas fa-check"></i> Generated ' + qn + ' questions.') +
        ' Downloading…', 'ok');
      resultEl.style.display = '';
      resultEl.innerHTML = [
        '<h3>' + esc(r.name || (r.meta && r.meta.title) || 'Untitled') + '</h3>',
        '<div class="gp-meta">' + qn + ' questions &middot; ' + esc((r.meta && r.meta.code) || '') + '</div>',
        (r.warnings && r.warnings.length
          ? '<div class="gp-warn">' + r.warnings.slice(0, 6).map(esc).join('<br>') + '</div>'
          : ''),
        '<div class="gp-links"><a href="/genpapers.html">Open the library &rarr;</a></div>',
      ].join('');
      await download(r.id, r.name || (r.meta && r.meta.title) || 'paper');
      setStatus('<i class="fas fa-check"></i> Done — the PDF should be in your downloads.', 'ok');
    } catch (e) {
      setStatus('<i class="fas fa-triangle-exclamation"></i> ' + esc(e.message || e), 'err');
    } finally {
      busy = false;
      document.getElementById('gpGo').disabled = false;
      document.getElementById('gpGoCached').disabled = false;
    }
  }

  document.getElementById('gpGo').addEventListener('click', function () { run(false); });
  document.getElementById('gpGoCached').addEventListener('click', function () { run(false); });
})();