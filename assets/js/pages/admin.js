// assets/js/pages/admin.js
// /admin 仪表盘只保留当前有效的交互：权限检查、问候语、Danger Zone 解锁。
// CDN Purge 已停用；数据库备份/恢复的交互全部位于独立页面 /backup。

(function () {
  // ── 权限检查 ──
  if (!isLoggedIn()) {
    window.location.href = '/index.html';
    return;
  }
  const user = getCurrentUser() || {};
  if (user.role !== 'admin' && user.role !== 'root') {
    window.location.href = '/index.html';
    return;
  }

  const subtitle = document.getElementById('dashSubtitle');
  if (subtitle) {
    const name = user.displayName || user.username || 'admin';
    const roleLabel = user.role === 'root' ? 'Root' : 'Admin';
    subtitle.textContent = `歡迎回來，${name} · ${roleLabel}`;
  }

  // Danger Zone 完全 root only
  const dangerSection = document.querySelector('.danger-section');
  if (user.role === 'root') {
    const dangerRootBlock = document.getElementById('rootOnlyDangerBlock');
    if (dangerRootBlock) dangerRootBlock.hidden = false;
  } else if (dangerSection) {
    dangerSection.style.display = 'none';
  }
})();

(function () {
  // ── 危險區域：解鎖 ──
  const zone = document.getElementById('dangerZone');
  const mist = document.getElementById('dangerMist');
  if (!zone || !mist) return;

  mist.addEventListener('click', () => {
    const ok = confirm(
      '⚠️  危險區域警告\n\n' +
      '你即将打开数据库备份管理页面\n' +
      '以下是使用规则：\n' +
      '1. 如果不是紧急情况（如遭人删库），不可肆意回档或随意备份\n\n' +
      '2. 如果是紧急情况，应该立即前往/backup下载最新的10个备份（10天）。你应该立即暂停vercel的网站，防止进一步进攻。\n\n' +
      '3. 每一次的数据库回档必须在学校进行纸本记录。' +
      '4. 数据库级别回档不会被任何形式记录下来，设计中会把这次操作者的所有行为发到webhook上面。'
    );
    if (!ok) return;
    zone.classList.remove('locked');
    zone.classList.add('unlocked');
  });
})();
