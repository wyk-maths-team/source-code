// assets/js/pd-validate.js
//
// 管理员在题目页上多出来的一个按钮：让模型读一遍这道题，看它自相矛盾不矛盾。
//
// 渲染：pd-script.js 的 buildPageHTML() 先用 localStorage token 判断管理员，并在首帧渲染
//   #pdValidateBtn / #pdvOut（与 edit 按钮同一套规则）；这里只负责绑定点击。
//   页面 API / extras 完成后 pd-script 的 syncAccessUi() 会再次核对，非管理员一律移除。
// 链式题（MO{年}FI{序号}）由后端补上一题答案，前端不用管。

(function () {
  'use strict';

  function getToken() {
    try { return localStorage.getItem('auth_token') || ''; } catch (e) { return ''; }
  }

  function isAdminToken() {
    var token = getToken();
    if (!token) return false;
    try {
      var payload = (typeof window.decodeJwtPayload === 'function')
        ? window.decodeJwtPayload(token)
        : null;
      if (!payload) return false;
      if (payload.exp && Number(payload.exp) * 1000 <= Date.now()) return false;
      return payload.role === 'admin' || payload.role === 'root';
    } catch (e) { return false; }
  }

  function wire() {
    if (!isAdminToken()) return;
    var btn = document.getElementById('pdValidateBtn');
    if (!btn || btn.dataset.pdvBound === '1') return;
    var out = document.getElementById('pdvOut');
    if (!out) return;
    btn.dataset.pdvBound = '1';

    var busy = false;
    btn.addEventListener('click', function () {
      if (busy) return;
      var token = getToken();
      if (!token) return;
      var pid = new URLSearchParams(location.search).get('id')
        || (location.pathname.split('/').pop() || '').replace(/\.html$/, '');
      if (!pid) return;

      busy = true;
      btn.disabled = true;
      out.hidden = false;
      out.className = 'pdv-out';
      out.textContent = 'Checking ' + pid + '…';
      var t0 = Date.now();
      var ticker = setInterval(function () {
        out.textContent = 'Checking ' + pid + '… ' + Math.round((Date.now() - t0) / 1000) + 's';
      }, 500);

      fetch('/api/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ problemId: pid }),
      })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          clearInterval(ticker);
          if (!d || !d.success) {
            out.className = 'pdv-out pdv-bad';
            out.textContent = (d && d.message) || 'Validation failed.';
            return;
          }
          var label = d.verdict === 'ok' ? 'OK'
            : d.verdict === 'suspicious' ? 'Suspicious'
            : d.verdict === 'broken' ? 'Broken'
            : 'Unknown';
          out.className = 'pdv-out ' + (d.verdict === 'ok' ? 'pdv-good'
            : d.verdict === 'suspicious' ? 'pdv-warn' : 'pdv-bad');
          var parts = ['<b>' + label + '</b>'];
          if (d.previousPart) {
            parts.push('<span class="pdv-prev">chained after ' + d.previousPart.id
              + ' (answer ' + String(d.previousPart.ans) + ')</span>');
          }
          parts.push('<div class="pdv-reason">' + (d.reason || d.raw || '(no reason given)') + '</div>');
          out.innerHTML = parts.join(' ');
          out.title = d.raw || '';
        })
        .catch(function (e) {
          clearInterval(ticker);
          out.className = 'pdv-out pdv-bad';
          out.textContent = 'Request failed: ' + String(e && e.message || e).slice(0, 140);
        })
        .finally(function () {
          busy = false;
          btn.disabled = false;
        });
    });
  }

  // 題面是快取同步渲染（本檔執行時按鈕已在）或 API 回來後渲染（pd:page-rendered）。
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wire);
  } else {
    wire();
  }
  document.addEventListener('pd:page-rendered', wire);
})();
