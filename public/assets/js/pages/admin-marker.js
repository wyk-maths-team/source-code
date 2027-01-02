    if (!isLoggedIn() || (getCurrentUser()?.role !== 'admin' && getCurrentUser()?.role !== 'root')) {
      window.location.href = '/index.html';
    }
    function escapeHtml(s) {
      return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
        return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
      });
    }
    async function load() {
      const data = await apiCall('/api/admin?action=markerList');
      if (!data.success) return;
      const mc = document.getElementById('mainContent');
      mc.innerHTML = `<h2>Image Submissions to Mark</h2>`;
      if (data.submissions.length === 0) mc.innerHTML += '<p>All caught up!</p>';
      else {
        let html = '';
        data.submissions.forEach(s => {
          html += `<div class="sub-row highlight">
            <span class="sub-id">${escapeHtml(s.subid)}</span>
            <span>${escapeHtml(s.username)} — ${escapeHtml(s.problemId)}</span>
            <span style="margin-left: auto;">${new Date(s.timestamp).toLocaleString()}</span>
            <a href="/admin/marker/${encodeURIComponent(s.subid)}" class="btn btn-primary">Mark</a>
          </div>`;
        });
        mc.innerHTML += html;
      }
    }
    load();
  
