    if (!isLoggedIn()) window.location.href = '/index.html';
    const editorUser = getCurrentUser();
    if (!editorUser || (editorUser.role !== 'admin' && editorUser.role !== 'root')) {
      window.location.href = '/index.html';
    }

    const pathMatch = window.location.pathname.match(/^\/admin\/users\/([^/]+)$/);
    if (!pathMatch) {
      document.getElementById('mainContent').innerHTML = '<div class="error-msg">Invalid URL.</div>';
      throw new Error('No username');
    }
    let schoolOptions = [];
    let mySchoolId = editorUser.schoolId || '';

    async function loadSchools() {
      try {
        const data = await apiCall('/api/organizations?action=options');
        if (data && data.success) {
          schoolOptions = data.schools || [];
          mySchoolId = data.mySchoolId || mySchoolId;
        }
      } catch (err) { console.error('Failed to load schools', err); }
    }
    const username = decodeURIComponent(pathMatch[1]);
    document.title = `Edit ${username} - WYK Maths Team`;

    async function loadUser() {
      try {
        const data = await apiCall(`/api/users?action=adminList&username=${encodeURIComponent(username)}`);
        return data.success ? data.user : null;
      } catch (err) { console.error(err); return null; }
    }

    function renderForm(targetUser) {
      if (!targetUser) {
        document.getElementById('mainContent').innerHTML = '<div class="error-msg">User not found.</div>';
        return;
      }

      const isTargetRoot = targetUser.role === 'root';
      if (isTargetRoot) {
        document.getElementById('mainContent').innerHTML = '<div class="error-msg">Root user cannot be edited.</div>';
        return;
      }

      // 权限判断：只有 root 可以修改角色，admin 可以编辑学生但不能改角色
      let canEdit = false;
      let canChangeRole = false;
      let canBan = false;
      if (editorUser.role === 'root') {
        canEdit = true;
        canChangeRole = true;   // root 可以改角色
        canBan = true;
      } else if (editorUser.role === 'admin') {
        if (targetUser.role === 'student') {
          canEdit = true;
          canChangeRole = false;   // admin 不能改角色，只能编辑基本信息
          canBan = true;
        } else {
          document.getElementById('mainContent').innerHTML = '<div class="error-msg">Admin cannot edit other admins or root.</div>';
          return;
        }
      } else {
        document.getElementById('mainContent').innerHTML = '<div class="error-msg">You do not have permission to edit this user.</div>';
        return;
      }

      const roleDisabled = !canChangeRole;

      const html = `
        <div class="admin-container">
          <h2>Edit User: ${escapeHtml(targetUser.username)}</h2>
          <form id="editForm">
            <div class="form-group">
              <label>Display Name: <input type="text" id="editDisplayName" value="${escapeHtml(targetUser.displayName)}" required /></label>
            </div>
            <div class="form-group">
              <label>Real Name: <input type="text" id="editRealName" value="${escapeHtml(targetUser.realName || '')}" maxlength="60" placeholder="Real name (optional)" /></label>
            </div>
            <div class="form-group">
              <label>Username: <input type="text" id="editUsername" value="${escapeHtml(targetUser.username)}" required /></label>
            </div>
            <div class="form-group">
              <label>New Password (leave blank to keep): <input type="password" id="editPassword" placeholder="New password" /></label>
            </div>
            <div class="form-group">
              <label>Role:
                <select id="editRole" ${roleDisabled ? 'disabled' : ''}>
                  <option value="student" ${targetUser.role === 'student' ? 'selected' : ''}>Student</option>
                  <option value="admin" ${targetUser.role === 'admin' ? 'selected' : ''}>Admin</option>
                </select>
              </label>
            </div>
            <div class="form-group" id="editSchoolField" style="display:none;">
              <label>School: <select id="editSchool"></select></label>
              <div style="font-size:.78rem;color:var(--text-secondary);margin-top:.35rem;">Transferring an account moves it to the chosen school. Past submissions stay with the old school. Only root can change a school.</div>
            </div>
            <div class="form-group">
              <label>
                <input type="checkbox" id="editBanned" ${targetUser.banned ? 'checked' : ''} ${canBan ? '' : 'disabled'}> Banned
              </label>
              <div id="banReasonWrap" style="margin-top:.5rem; ${targetUser.banned ? '' : 'display:none;'}">
                <input type="text" id="editBanReason" maxlength="300"
                  placeholder="Reason shown to the student (e.g. setting illegal names)"
                  value="${escapeHtml(String(targetUser.banReason || ''))}"
                  style="width:100%;padding:.55rem .7rem;border:1px solid var(--border-color);border-radius:6px;font:inherit;"
                  ${canBan ? '' : 'disabled'}>
                <div style="font-size:.78rem;color:var(--text-secondary);margin-top:.35rem;">
                  Shown on the student's home page. Manual bans are permanent until you untick the box.
                </div>
              </div>
            </div>
            <div style="margin-top:1.5rem;">
              <button type="submit" class="btn btn-primary">Save Changes</button>
              <a href="/admin/users" class="btn btn-secondary">Cancel</a>
            </div>
          </form>
          <div id="message" class="message"></div>
        </div>
      `;

      document.getElementById('mainContent').innerHTML = html;

      if (editorUser.role === 'root' && document.getElementById('editSchoolField')) {
        document.getElementById('editSchoolField').style.display = '';
        const sel = document.getElementById('editSchool');
        sel.innerHTML = schoolOptions.map(function (x) {
          return '<option value="' + escapeHtml(x.id) + '">' + escapeHtml(x.name || x.id) + '</option>';
        }).join('');
        sel.value = targetUser.schoolId || mySchoolId;
      }

      // 勾选封禁时才显示原因输入框
      const banBox = document.getElementById('editBanned');
      const banWrap = document.getElementById('banReasonWrap');
      if (banBox && banWrap) {
        banBox.addEventListener('change', () => {
          banWrap.style.display = banBox.checked ? '' : 'none';
        });
      }

      document.getElementById('editForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const displayName = document.getElementById('editDisplayName').value.trim();
        const newUsername = document.getElementById('editUsername').value.trim();
        const realName = document.getElementById('editRealName').value.trim();
        const password = document.getElementById('editPassword').value;
        const role = canChangeRole ? document.getElementById('editRole').value : undefined;
        const banned = canBan ? document.getElementById('editBanned').checked : undefined;

        const updateBody = { displayName, realName };
        if (newUsername !== targetUser.username) updateBody.newUsername = newUsername;
        if (password) updateBody.password = password;
        if (role !== undefined) updateBody.role = role;
        if (editorUser.role === 'root') {
          const schoolSel = document.getElementById('editSchool');
          if (schoolSel && schoolSel.value && schoolSel.value !== targetUser.schoolId) updateBody.schoolId = schoolSel.value;
        }
        if (banned !== undefined) {
          updateBody.banned = banned;
          if (banned) {
            const reasonEl = document.getElementById('editBanReason');
            updateBody.banReason = reasonEl ? reasonEl.value.trim() : '';
          }
        }

        try {
                    const result = await apiCall(`/api/users?action=adminUpdate&username=${encodeURIComponent(username)}`, 'PUT', updateBody);
          const msgEl = document.getElementById('message');
          msgEl.textContent = result.message;
          msgEl.style.color = result.success ? '#2e7d32' : 'var(--danger)';
          if (result.success && newUsername !== username) {
            window.location.href = `/admin/users/${encodeURIComponent(newUsername)}`;
          }
        } catch (err) {
          document.getElementById('message').textContent = 'Error updating user.';
        }
      });
    }

    function escapeHtml(s) { return ((window.DSHUI && window.DSHUI.esc) || function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]; }); })(s); }

    (async function init() {
      await loadSchools();
      const user = await loadUser();
      renderForm(user);
    })();
  