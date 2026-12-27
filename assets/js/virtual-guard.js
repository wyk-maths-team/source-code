// assets/js/virtual-guard.js —— active Virtual Participation 期间的页面访问锁（前端）
// + 全局 localStorage 截止计时器：任何加载了 bundle-loader 的页面都会在截止时刷新一次。
//
// 服务端 lib/virtual-lock.js 已经拦住所有 API；这里是页面级兜底：
// 非 admin/root 学生在 active attempt 期间只允许
//   1) 主页 / /index.html（历史提交/进度由服务端清空，这里只加 Resume 横幅）
//   2) /problems/:id —— 仅当前 snapshot 内的题
//   3) /vc/:contestId —— 仅当前这一场（/vc 一律跳到当前）
//   4) /submissions/:subid/detail —— 仅本次 attempt 自己的 PD 提交
// 其他页面一律 replace 到 /vc/:currentContestId。
(function () {
  'use strict';
  if (window.__mojVirtualGuard === true) return;
  window.__mojVirtualGuard = true;

  // ═══════════════ localStorage deadline timer ═══════════════
  // One shared record across all pages/tabs: {attemptId, contestId, deadlineAt, targetLocalAt}.
  // targetLocalAt is the local-clock epoch at which the server deadline (+ grace) has passed.
  // Any page reading this record schedules a one-shot timeout; when it fires we clear the
  // record and reload the current page. Storage events keep other open tabs in sync.
  var TIMER_KEY = 'moj_virtual_timer_v1';
  var REFRESH_GRACE_MS = 2100; // server accepts submissions up to 2s after deadline; reload just after it
  var MAX_TIMEOUT_MS = 2147483647;
  var timerHandle = null;

  function readTimerEntry() {
    try {
      var raw = localStorage.getItem(TIMER_KEY);
      if (!raw) return null;
      var x = JSON.parse(raw);
      if (!x || !x.attemptId || !x.deadlineAt || !isFinite(Number(x.targetLocalAt))) return null;
      return x;
    } catch (e) { return null; }
  }
  function clearTimerHandle() {
    if (timerHandle !== null) { clearTimeout(timerHandle); timerHandle = null; }
  }
  function clearTimer(expectedAttemptId) {
    clearTimerHandle();
    var cur = readTimerEntry();
    if (!cur) return;
    if (expectedAttemptId && String(cur.attemptId) !== String(expectedAttemptId)) return;
    try { localStorage.removeItem(TIMER_KEY); } catch (e) {}
  }
  function armTimer(info) {
    if (!info) return null;
    var attemptId = String(info.attemptId || '');
    var deadlineMs = new Date(info.deadlineAt).getTime();
    if (!attemptId || !isFinite(deadlineMs)) return null;
    var serverNowMs = new Date(info.serverNow || Date.now()).getTime();
    if (!isFinite(serverNowMs)) serverNowMs = Date.now();
    var offsetMs = serverNowMs - Date.now(); // server clock - local clock
    var targetLocalAt = Math.round(deadlineMs + REFRESH_GRACE_MS - offsetMs);
    var entry = {
      version: 1,
      attemptId: attemptId,
      contestId: info.contestId != null ? String(info.contestId) : '',
      deadlineAt: new Date(deadlineMs).toISOString(),
      targetLocalAt: targetLocalAt,
      storedAt: Date.now(),
    };
    try { localStorage.setItem(TIMER_KEY, JSON.stringify(entry)); } catch (e) { return null; }
    scheduleTimerEntry(entry);
    return entry;
  }
  function scheduleTimerEntry(entry) {
    clearTimerHandle();
    if (!entry) return;
    var delay = Number(entry.targetLocalAt) - Date.now();
    if (!isFinite(delay)) return;
    if (delay <= 0) {
      // Already due when this page loaded / storage changed: fire asynchronously once.
      timerHandle = setTimeout(function () { timerHandle = null; fireTimer(entry); }, 0);
      return;
    }
    timerHandle = setTimeout(function () { timerHandle = null; fireTimer(entry); }, Math.min(delay, MAX_TIMEOUT_MS));
  }
  function fireTimer(entry) {
    // Remove only our own record; if another attempt already replaced it, leave the new timer alone.
    var cur = readTimerEntry();
    if (cur && String(cur.attemptId) === String(entry.attemptId) && Number(cur.targetLocalAt) === Number(entry.targetLocalAt)) {
      try { localStorage.removeItem(TIMER_KEY); } catch (e) {}
      try { location.reload(); } catch (e) { location.href = location.href; }
    }
  }
  function scheduleFromStorage() {
    var cur = readTimerEntry();
    if (cur) scheduleTimerEntry(cur); else clearTimerHandle();
    return cur;
  }
  function handleStatusTimer(d) {
    if (d && d.success && d.active && String(d.active.status || 'active') === 'active') {
      return armTimer({
        attemptId: d.active.attemptId,
        contestId: d.active.contestId,
        deadlineAt: d.active.deadlineAt,
        serverNow: d.serverNow,
      });
    }
    clearTimer();
    return null;
  }

  window.MojVirtualTimer = {
    key: TIMER_KEY,
    graceMs: REFRESH_GRACE_MS,
    read: readTimerEntry,
    armTimer: armTimer,
    clear: clearTimer,
    scheduleFromStorage: scheduleFromStorage,
    isArmedFor: function (attemptId) {
      var cur = readTimerEntry();
      return !!(cur && String(cur.attemptId) === String(attemptId) && timerHandle !== null);
    },
    syncFromStatus: handleStatusTimer,
  };

  // Restore a previously stored deadline on EVERY page (admin, login, home, problem, vc, …).
  scheduleFromStorage();
  window.addEventListener('storage', function (ev) {
    if (ev.key !== TIMER_KEY && ev.key !== null) return;
    scheduleFromStorage();
  });
  window.addEventListener('pageshow', function (ev) {
    if (ev.persisted) scheduleFromStorage(); // restored from bfcache
  });

  var path = location.pathname.replace(/\/+$/, '') || '/';

  // 登录/注册/密码页不拦（它们本身不泄露数据；未登录时也没有 active）
  if (path === '/login' || path === '/login.html' || path === '/forgot-password' ||
      path === '/forgot-password.html' || path === '/reset-password' || path === '/reset-password.html') {
    return;
  }
  if (path === '/404' || path === '/404.html') return;

  function start() {
    try {
      if (typeof window.isLoggedIn !== 'function' || !window.isLoggedIn()) return;
    } catch (e) { return; }

    // 注意：GET /api/virtual-contest?action=status 在锁定名单之外；它自己会惰性结算过期 attempt。
    fetch('/api/virtual-contest?action=status', {
      method: 'GET', credentials: 'same-origin', headers: { 'Accept': 'application/json' }, cache: 'no-store',
    }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d || !d.success) return;
      // Arm/clear the shared timer for everyone (admins included), even though admins skip the page lock.
      handleStatusTimer(d);
      if (!d.active) return;
      var role = String(d.role || '');
      if (role === 'admin' || role === 'root') return; // 管理员访问锁豁免；计时器仍已同步

      var a = d.active;
      var cid = String(a.contestId);
      var vcUrl = '/vc/' + encodeURIComponent(cid);
      if (path.indexOf('/vc/') === 0 || path === '/vc' || path === '/vc.html') {
        // /vc 页面自己会根据情况重定向；这里只把非当前比赛直接送回当前比赛
        if (path === '/vc' || path === '/vc.html') {
          location.replace(vcUrl);
          return;
        }
        if (path !== vcUrl && path !== vcUrl + '.html') {
          location.replace(vcUrl);
          return;
        }
        return; // 当前比赛页正常加载（页面脚本负责渲染）
      }

      if (path === '/' || path === '/index.html') {
        addBanner(a, cid, d.serverNow);
        return;
      }

      var pm = /^\/problems\/([^/]+)\/?$/.exec(path);
      if (pm) {
        var pid = '';
        try { pid = decodeURIComponent(pm[1]); } catch (e) { pid = pm[1]; }
        var allowed = Array.isArray(a.snapshotProblemIds) && a.snapshotProblemIds.indexOf(pid) >= 0;
        if (allowed) { hideProblemExtras(); addBanner(a, cid, d.serverNow); return; }
        location.replace(vcUrl);
        return;
      }

      var dm = /^\/submissions\/([^/]+)\/detail\/?$/.exec(path);
      if (dm) {
        var subid = '';
        try { subid = decodeURIComponent(dm[1]); } catch (e) { subid = dm[1]; }
        if (Array.isArray(a.subids) && a.subids.indexOf(subid) >= 0) return;
        location.replace(vcUrl);
        return;
      }

      // 其余全部锁定
      location.replace(vcUrl);
    }).catch(function () { /* 网络失败不误跳转，API 仍有服务端锁兜底；已有 localStorage 计时器继续有效 */ });
  }

  function addBanner(a, cid, serverNow) {
    function render() {
      if (document.getElementById('virtualLockBanner')) return;
      var el = document.createElement('div');
      el.id = 'virtualLockBanner';
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:9998;' +
        'display:flex;align-items:center;gap:12px;flex-wrap:wrap;justify-content:center;' +
        'max-width:calc(100vw - 24px);padding:10px 16px;border-radius:999px;' +
        'background:var(--card-bg,#1f2540);color:var(--text-color,#eef2ff);' +
        'border:1px solid var(--accent,#5b8def);box-shadow:0 6px 24px rgba(0,0,0,.28);font-size:.88rem;';
      var label = document.createElement('span');
      label.textContent = '⏱ Virtual Contest in progress · ' + (a.contestName || ('#' + cid)) + ' · ';
      var timer = document.createElement('strong');
      timer.id = 'virtualLockBannerTimer';
      timer.textContent = '--:--';
      var link = document.createElement('a');
      link.href = '/vc/' + encodeURIComponent(cid);
      link.textContent = 'Resume →';
      link.style.cssText = 'color:var(--accent,#8ab4ff);font-weight:700;text-decoration:none;';
      el.appendChild(label); el.appendChild(timer); el.appendChild(link);
      document.body.appendChild(el);

      var deadline = new Date(a.deadlineAt).getTime();
      var offset = new Date(serverNow || Date.now()).getTime() - Date.now();
      function tick() {
        var now = Date.now() + offset;
        var ms = deadline - now;
        if (ms <= 0) { timer.textContent = 'finishing…'; return; }
        var s = Math.floor(ms / 1000);
        var h = Math.floor(s / 3600);
        var m = Math.floor((s % 3600) / 60);
        var sec = s % 60;
        timer.textContent = (h > 0 ? String(h).padStart(2, '0') + ':' : '') +
          String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
      }
      tick();
      setInterval(tick, 1000);
    }
    if (document.body) render();
    else document.addEventListener('DOMContentLoaded', render);
  }

  // 当前比赛题的题面页只保留题面：提交区 / 题解 / 提示 / 讨论 / 相似题 / 举报 / AI tutor 入口全部隐藏
  // （这些接口在服务端 lib/virtual-lock.js 里也已经 403，这里只是不显示无效入口）
  function hideProblemExtras() {
    function add() {
      if (!document.head || document.getElementById('virtualLockHideCss')) return;
      var st = document.createElement('style');
      st.id = 'virtualLockHideCss';
      st.textContent = '#answerWorkbench,#similarBtn,#reportBtn,#mojTutorFab,#discussionToggleArea,#detailFavorite{display:none !important;}';
      document.head.appendChild(st);
    }
    if (document.head) add();
    else document.addEventListener('DOMContentLoaded', add);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
