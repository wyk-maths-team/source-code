// assets/js/pages/homework.js —— 学生视角：我还欠哪些作业
//
// 一份功课只有三种结局：做完（押金打我账上）、放弃（自己掏押金抵消）、
// 逾期（系统按放弃处理）。页面上把这三条讲清楚就够了，不做更多解释。

(function () {
  'use strict';

  var user = getCurrentUser();
  if (!isLoggedIn() || !user) {
    window.location.href = '/index.html';
    return;
  }

  var main = document.getElementById('mainContent');
  var items = [];

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmt(n) {
    return Number(n || 0).toLocaleString();
  }

  function daysLeft(dueAt) {
    var ms = new Date(dueAt).getTime() - Date.now();
    if (ms <= 0) return 'closed';
    var h = Math.floor(ms / 3600000);
    if (h < 24) return h + 'h left';
    return Math.floor(h / 24) + 'd left';
  }

  function stateOf(hw) {
    var m = hw.mine || {};
    if (m.status === 'done') return { cls: 'done', label: 'Completed' };
    if (m.status === 'waived') return { cls: 'waived', label: 'Waived' };
    if (m.status === 'overdue') return { cls: 'overdue', label: 'Overdue' };
    if (new Date(hw.dueAt).getTime() <= Date.now()) return { cls: 'overdue', label: 'Due' };
    return { cls: 'open', label: 'Open' };
  }

  function card(hw) {
    var st = stateOf(hw);
    var m = hw.mine || {};
    var total = (hw.problems || []).length;
    var solved = (m.solved || []).length;
    var pct = total ? Math.round((solved / total) * 100) : 0;
    var remaining = m.remaining || [];

    var parts = [];
    parts.push('<div class="hw-card hw-' + st.cls + '">');
    parts.push('  <div class="hw-card-head">');
    parts.push('    <div class="hw-title">' + esc(hw.title) + '</div>');
    if (hw.mustDo && st.cls === 'open') {
      parts.push('    <span class="hw-badge hw-badge-must">MUST DO</span>');
    }
    parts.push('    <span class="hw-badge hw-badge-' + st.cls + '">' + st.label + '</span>');
    parts.push('  </div>');
    parts.push('  <div class="hw-meta">');
    parts.push('    <span><i class="fas fa-user-shield"></i> ' + esc(hw.createdBy) + '</span>');
    parts.push('    <span><i class="fas fa-clock"></i> ' + daysLeft(hw.dueAt) + '</span>');
    parts.push('    <span><i class="fas fa-coins"></i> 押金 ' + fmt(hw.deposit) + '</span>');
    if ((hw.multiplier || 1) > 1) {
      parts.push('    <span class="hw-mult"><i class="fas fa-bolt"></i> AC 奖励 ×' + hw.multiplier + '</span>');
    }
    parts.push('    <span><i class="fas fa-list-check"></i> ' + solved + ' / ' + total + '</span>');
    parts.push('  </div>');

    if (hw.note) parts.push('  <p class="hw-note">' + esc(hw.note) + '</p>');

    parts.push('  <div class="hw-bar"><div class="hw-bar-fill" style="width:' + pct + '%"></div></div>');

    if (remaining.length && m.status === 'pending') {
      parts.push('  <div class="hw-remaining">还剩 ' + remaining.length + ' 题：');
      parts.push('    ' + remaining.slice(0, 12).map(function (id) {
        return '<a class="hw-pid" href="/problems/' + encodeURIComponent(id) + '">' + esc(id) + '</a>';
      }).join(' '));
      if (remaining.length > 12) parts.push('    <span class="hw-more">+ ' + (remaining.length - 12) + ' more</span>');
      parts.push('  </div>');
    }

    parts.push('  <div class="hw-actions">');
    if (m.status === 'pending' && new Date(hw.dueAt).getTime() > Date.now()) {
      parts.push('    <button type="button" class="hw-waive" data-hwid="' + esc(hw.hwid) + '">'
        + 'Waive · costs ' + fmt(hw.deposit) + '</button>');
    }
    if (m.status === 'done') {
      parts.push('    <span class="hw-result ok">押金 ' + fmt(m.paidOut) + ' 已到账</span>');
    } else if (m.status === 'waived' || m.status === 'overdue') {
      parts.push('    <span class="hw-result bad">已抵消 ' + fmt(m.penalty || hw.deposit) + '</span>');
    }
    parts.push('  </div>');
    parts.push('</div>');
    return parts.join('\n');
  }

  function render() {
    if (!items.length) {
      main.innerHTML = '<div class="hw-wrap"><div class="page-header"><h1><i class="fas fa-clipboard-list"></i> Homework</h1></div>'
        + '<div class="hw-empty">还没有人给你布置功课。</div></div>';
      return;
    }
    var blocking = items.filter(function (h) {
      return h.mustDo && h.mine.status === 'pending' && new Date(h.dueAt).getTime() > Date.now();
    });

    var banner = '';
    if (blocking.length) {
      banner = '<div class="hw-gate">'
        + '<i class="fas fa-lock"></i>'
        + '<div><b>你有一份强制作业还没交。</b>'
        + '在它完成或放弃之前，提交别的题会直接被挡下来并弹回这里。</div>'
        + '</div>';
    }

    main.innerHTML = '<div class="hw-wrap">'
      + '<div class="page-header"><h1><i class="fas fa-clipboard-list"></i> Homework</h1>'
      + '<p class="hw-intro">做完列表里所有题就把押金拿走。不想做可以点 Waive，代价是押金本身 —— '
      + '那笔 token 会被销毁，不转给任何人。</p></div>'
      + banner
      + items.map(card).join('')
      + '</div>';

    main.querySelectorAll('.hw-waive').forEach(function (btn) {
      btn.addEventListener('click', function () { doWaive(btn); });
    });
  }

  async function doWaive(btn) {
    var hwid = btn.dataset.hwid;
    var hw = items.find(function (x) { return x.hwid === hwid; });
    if (!hw) return;
    if (!confirm('Waive this assignment?\n\nThis costs ' + fmt(hw.deposit)
      + ' tokens and they are destroyed — you will not get them back.')) return;

    btn.disabled = true;
    btn.textContent = 'Waiving…';
    try {
      var token = getToken();
      var r = await fetch('/api/homework', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ action: 'waive', hwid: hwid }),
      });
      var d = await r.json();
      if (!d || !d.success) throw new Error((d && d.message) || 'failed');
      await load();
    } catch (e) {
      alert('Could not waive: ' + (e.message || e));
      btn.disabled = false;
      btn.textContent = 'Waive · costs ' + fmt(hw.deposit);
    }
  }

  async function load() {
    try {
      var token = getToken();
      var r = await fetch('/api/homework?action=list', {
        headers: { Authorization: 'Bearer ' + token },
      });
      var d = await r.json();
      if (!d || !d.success) throw new Error((d && d.message) || 'load failed');
      items = d.items || [];
      render();
    } catch (e) {
      main.innerHTML = '<div class="hw-wrap"><div class="hw-empty">Failed: ' + esc(e.message) + '</div></div>';
    }
  }

  load();
})();
