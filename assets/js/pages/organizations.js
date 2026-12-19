// assets/js/pages/organizations.js — Organizations (schools) management
(function () {
  'use strict';

  const root = document.getElementById('orgRoot');
  const me = getCurrentUser() || {};
  const loggedIn = isLoggedIn();
  const pathSchoolMatch = location.pathname.match(/^\/organizations\/([^/]+)\/?$/);
  if (!root) return;
  if (!loggedIn) { location.replace('/index.html'); return; }
  if (!['admin', 'root'].includes(me.role) && !pathSchoolMatch) { location.replace('/index.html'); return; }

  const state = { detail: null, list: [], creating: false, editing: false, flash: null };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
    });
  }
  function icon(name) { return '<i class="fa-solid ' + name + '"></i>'; }
  function avatarUrl(pfp) {
    if (!pfp) return '';
    try { return typeof imgUrl === 'function' ? imgUrl(pfp, 'thumb') : pfp; } catch (e) { return pfp; }
  }
  function schoolIdFromPath() {
    const m = location.pathname.match(/^\/organizations\/([^/]+)\/?$/);
    if (!m) return '';
    try { return decodeURIComponent(m[1]); } catch (e) { return ''; }
  }
  function flashHtml() {
    const f = state.flash; state.flash = null;
    return f ? '<div class="org-flash org-flash--' + (f.kind === 'err' ? 'err' : 'ok') + '">' + esc(f.message) + '</div>' : '';
  }
  function logoHtml(school, large) {
    const cls = 'org-logo' + (large ? ' org-logo--lg' : '');
    if (school && school.logo) {
      return '<span class="' + cls + '"><img src="' + esc(school.logo) + '" alt="" loading="lazy" decoding="async"></span>';
    }
    const ch = String((school && (school.name || school.id)) || '?').trim().charAt(0).toUpperCase() || '?';
    return '<span class="' + cls + '"><span class="org-logo-monogram">' + esc(ch) + '</span></span>';
  }
  function safeWebsite(s) {
    return /^https?:\/\//i.test(s || '') ? s : '';
  }
  function hostOf(url) {
    try { return new URL(url).host + (new URL(url).pathname !== '/' ? new URL(url).pathname : ''); } catch (e) { return url; }
  }
  function errorHtml(message) {
    return '<div class="org-error-state"><i class="fa-solid fa-triangle-exclamation"></i><strong>' + esc(message || 'Something went wrong') + '</strong><a class="org-btn" href="/organizations">Back to Organizations</a></div>';
  }

  /* ───────────── school form (edit / create) ───────────── */
  function schoolFormHtml(mode, school) {
    const s = school || {};
    const isEdit = mode === 'edit';
    const prefix = isEdit ? 'orgEdit' : 'orgNew';
    return '<div class="org-form-card">' +
      '<h3>' + icon(isEdit ? 'fa-pen-to-square' : 'fa-plus') + (isEdit ? 'Edit school details' : 'Register a new school') + '</h3>' +
      '<p class="org-form-hint">' + (isEdit ? 'Changes are visible on the school page, leaderboard and submissions immediately.' : 'Every account belongs to exactly one school. After creating it, root can assign accounts or transfer students to it.') + '</p>' +
      '<form id="orgSchoolForm" data-mode="' + mode + '" autocomplete="off">' +
        '<div class="org-form-grid">' +
          (isEdit ? '' : '<div class="org-field"><label for="orgNewId">School ID *</label><input id="orgNewId" name="id" required maxlength="40" pattern="[a-z0-9]([a-z0-9-]*[a-z0-9])?" placeholder="e.g. wyk-hk" autocomplete="off"><span class="org-form-hint" style="margin:0;font-size:.69rem;">Lowercase letters, digits and hyphens. Cannot be changed later.</span></div>') +
          '<div class="org-field"><label for="' + prefix + 'Name">School name (English) *</label><input id="' + prefix + 'Name" name="name" required maxlength="100" value="' + esc(s.name || '') + '" placeholder="e.g. Wah Yan College, Kowloon"></div>' +
          '<div class="org-field"><label for="' + prefix + 'NameZh">中文名稱</label><input id="' + prefix + 'NameZh" name="nameZh" maxlength="100" value="' + esc(s.nameZh || '') + '" placeholder="例：九龍華仁書院"></div>' +
          '<div class="org-field"><label for="' + prefix + 'Website">Website</label><input id="' + prefix + 'Website" name="website" maxlength="300" value="' + esc(s.website || '') + '" placeholder="https://www.example.edu.hk"></div>' +
          '<div class="org-field"><label for="' + prefix + 'Logo">School badge URL</label><input id="' + prefix + 'Logo" name="logo" maxlength="500" value="' + esc(s.logo || '') + '" placeholder="/assets/img/your-school.svg or https://…"><span class="org-form-hint" style="margin:0;font-size:.69rem;">Use an /assets/… path or an https:// image URL. Leave blank for a monogram.</span></div>' +
        '</div>' +
        '<div class="org-form-actions">' +
          '<button type="submit" class="org-btn org-btn--primary">' + icon('fa-floppy-disk') + (isEdit ? 'Save changes' : 'Create school') + '</button>' +
          '<button type="button" class="org-btn org-btn--ghost" data-org-action="cancel-' + mode + '">Cancel</button>' +
        '</div>' +
        '<div class="org-form-error" id="orgFormError" hidden></div>' +
      '</form>' +
    '</div>';
  }

  function bindSchoolForm() {
    const form = document.getElementById('orgSchoolForm');
    if (!form) return;
    const mode = form.dataset.mode;
    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      const errEl = document.getElementById('orgFormError');
      errEl.hidden = true;
      const fd = new FormData(form);
      const body = {
        name: String(fd.get('name') || '').trim(),
        nameZh: String(fd.get('nameZh') || '').trim(),
        website: String(fd.get('website') || '').trim(),
        logo: String(fd.get('logo') || '').trim(),
      };
      if (mode === 'create') body.id = String(fd.get('id') || '').trim().toLowerCase();
      const btn = form.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        let data;
        if (mode === 'edit') {
          const id = state.detail.school.id;
          data = await apiCall('/api/organizations?action=update&id=' + encodeURIComponent(id), 'PUT', body);
        } else {
          data = await apiCall('/api/organizations?action=create', 'POST', body);
        }
        if (!data || !data.success) throw new Error((data && data.message) || 'Request failed');
        if (mode === 'edit') {
          state.editing = false;
          state.flash = { kind: 'ok', message: 'School details saved.' };
          await loadDetail(state.detail.school.id);
        } else {
          location.href = '/organizations/' + encodeURIComponent(body.id);
        }
      } catch (err) {
        errEl.textContent = (err && err.message) || 'Request failed';
        errEl.hidden = false;
        btn.disabled = false;
      }
    });
  }

  /* ───────────── root: all schools ───────────── */
  function renderIndex() {
    const cards = state.list.map(function (s) {
      const site = safeWebsite(s.website);
      return '<a class="org-card org-school-card" href="/organizations/' + encodeURIComponent(s.id) + '">' +
        '<div class="org-school-card-top">' + logoHtml(s, false) +
          '<div><h3>' + esc(s.name || s.id) + '</h3>' + (s.nameZh ? '<div class="org-name-zh">' + esc(s.nameZh) + '</div>' : '') + '</div>' +
        '</div>' +
        '<div class="org-school-card-meta">' +
          '<span class="org-count-pill">' + icon('fa-users') + esc(s.memberCount || 0) + ' members</span>' +
          '<span class="org-count-pill">' + icon('fa-user-shield') + esc(s.adminCount || 0) + ' admins</span>' +
        '</div>' +
        '<div class="org-school-card-foot"><span>' + esc(site ? hostOf(site) : 'No website') + '</span><span>Open ' + icon('fa-arrow-right') + '</span></div>' +
      '</a>';
    }).join('');
    root.innerHTML = '<div class="org-shell">' +
      '<div class="org-page-head"><div><span class="org-kicker">' + icon('fa-building-columns') + ' Admin</span><h1>Organizations</h1><p class="org-sub">All schools registered on the platform. Each account belongs to exactly one school.</p></div>' +
        '<div class="org-head-actions">' + (state.creating ? '' : '<button type="button" class="org-btn org-btn--primary" data-org-action="new-school">' + icon('fa-plus') + ' New school</button>') + '</div></div>' +
      flashHtml() +
      (state.creating ? schoolFormHtml('create', null) : '') +
      (state.list.length ? '<div class="org-grid">' + cards + '</div>' : '<div class="org-empty">No schools yet.</div>') +
    '</div>';
    bindIndex();
  }

  function bindIndex() {
    const newBtn = root.querySelector('[data-org-action="new-school"]');
    if (newBtn) newBtn.addEventListener('click', function () { state.creating = true; renderIndex(); });
    const cancel = root.querySelector('[data-org-action="cancel-create"]');
    if (cancel) cancel.addEventListener('click', function () { state.creating = false; renderIndex(); });
    bindSchoolForm();
  }

  async function loadIndex() {
    try {
      const data = await apiCall('/api/organizations?action=list');
      if (!data || !data.success) throw new Error((data && data.message) || 'Failed to load organizations');
      state.list = data.schools || [];
      if (me.role === 'admin' && state.list.length === 1) { await loadDetail(state.list[0].id); return; }
      renderIndex();
    } catch (err) {
      root.innerHTML = errorHtml((err && err.message) || 'Failed to load organizations');
    }
  }

  /* ───────────── school detail ───────────── */
  function memberRowHtml(m, viewerIsRoot) {
    const canEdit = state.detail.canManage && m.role !== 'root' && (viewerIsRoot || m.role === 'student');
    const role = ['root', 'admin', 'student'].includes(m.role) ? m.role : 'student';
    const roleLabel = role === 'root' ? 'Root' : role === 'admin' ? 'School Admin' : 'Student';
    const av = avatarUrl(m.pfp);
    const avatar = '<span class="org-avatar">' + (av ? '<img src="' + esc(av) + '" alt="" loading="lazy">' : esc(String(m.displayName || m.username || '?').charAt(0).toUpperCase())) + '</span>';
    let actions = '';
    if (canEdit) {
      actions = '<div class="org-member-actions">' +
        '<a class="org-btn org-btn--sm org-btn--ghost" href="/admin/users/' + encodeURIComponent(m.username) + '">' + icon('fa-pen') + ' Edit</a>' +
        '<button type="button" class="org-btn org-btn--sm org-btn--ghost" data-ban-user="' + esc(m.username) + '" data-banned="' + (m.banned ? 'true' : 'false') + '">' + icon(m.banned ? 'fa-unlock' : 'fa-ban') + (m.banned ? ' Unban' : ' Ban') + '</button>' +
        '<button type="button" class="org-btn org-btn--sm org-btn--danger" data-delete-user="' + esc(m.username) + '">' + icon('fa-trash') + ' Delete</button>' +
      '</div>';
    }
    return '<div class="org-member-row" data-member="' + esc(m.username) + '">' +
      '<a class="org-member-main org-member-link" href="/users/' + encodeURIComponent(m.username) + '" title="View ' + esc(m.username) + ' profile">' + avatar +
        '<div class="org-member-text"><div class="org-member-name">' + esc(m.displayName || m.username) +
          '<span class="org-role-badge org-role-badge--' + role + '">' + roleLabel + '</span>' +
          (m.banned ? '<span class="org-role-badge org-role-badge--banned">Banned</span>' : '') +
          '<span class="org-member-username">@' + esc(m.username) + '</span>' +
        '</div>' + (m.realName ? '<div class="org-member-sub">' + esc(m.realName) + '</div>' : '') + '</div>' +
      '</a>' + actions +
    '</div>';
  }

  function renderDetail() {
    const d = state.detail;
    if (!d) return;
    const s = d.school;
    const viewerIsRoot = d.viewer && d.viewer.role === 'root';
    const site = safeWebsite(s.website);
    const adminsHtml = d.admins && d.admins.length
      ? d.admins.map(function (a) {
          const av = avatarUrl(a.pfp);
          return '<a class="org-person-chip org-person-link" href="/users/' + encodeURIComponent(a.username) + '" title="View ' + esc('@' + a.username) + ' profile">' +
            '<span class="org-avatar">' + (av ? '<img src="' + esc(av) + '" alt="" loading="lazy">' : '<span>' + esc(String(a.displayName || a.username || '?').charAt(0).toUpperCase()) + '</span>') + '</span>' +
            '<span>' + esc(a.displayName || a.username) + '</span><span class="org-chip-username">@' + esc(a.username) + '</span></a>';
        }).join('')
      : '<span class="org-empty-note">No school admins yet.</span>';
    const usersHtml = d.users && d.users.length
      ? d.users.map(function (m) { return memberRowHtml(m, viewerIsRoot); }).join('')
      : '<div class="org-empty-note">No members yet.</div>';

    const addStudent = d.canManage
      ? '<details class="org-add-card"><summary>' + icon('fa-user-plus') + 'Add a student to ' + esc(s.name || s.id) + '</summary>' +
          '<form id="orgAddStudentForm" class="org-form-grid" autocomplete="off">' +
            '<div class="org-field"><label for="orgAddUsername">Username *</label><input id="orgAddUsername" name="username" required autocomplete="off" placeholder="e.g. WYK25R01 or s25r01"></div>' +
            '<div class="org-field"><label for="orgAddPassword">Initial password *</label><input id="orgAddPassword" name="password" type="password" required autocomplete="new-password" placeholder="At least 4 characters"></div>' +
            '<div class="org-field"><label for="orgAddDisplay">Display name</label><input id="orgAddDisplay" name="displayName" maxlength="60" placeholder="Defaults to username"></div>' +
            '<div class="org-field"><label for="orgAddReal">Real name</label><input id="orgAddReal" name="realName" maxlength="60" placeholder="Optional"></div>' +
            '<div class="org-field org-field--full"><div class="org-form-actions" style="margin-top:2px;"><button type="submit" class="org-btn org-btn--primary">' + icon('fa-user-plus') + 'Create student</button></div>' +
              '<span class="org-form-hint" style="margin:2px 0 0;font-size:.72rem;">' + (viewerIsRoot ? 'root is creating this account: it will belong to ' + esc(s.name || s.id) + ' from the start.' : 'New accounts created by a school admin automatically join the admin\'s own school.') + '</span></div>' +
          '</form><div class="org-form-error" id="orgAddError" hidden></div></details>'
      : '';

    const tabs = '<div class="org-tabs" role="tablist" aria-label="School sections">' +
      '<button type="button" class="org-tab active" role="tab" aria-selected="true">' + icon('fa-users') + ' Users <span class="org-tab-count">' + esc(s.memberCount || 0) + '</span></button>' +
      '<a class="org-tab" href="/submissions/school/' + encodeURIComponent(s.id) + '">' + icon('fa-paper-plane') + ' Submissions</a>' +
    '</div>';

    root.innerHTML = '<div class="org-shell">' +
      flashHtml() +
      (state.editing ? schoolFormHtml('edit', s) : '') +
      '<div class="org-hero">' +
        '<div class="org-hero-main">' + logoHtml(s, true) +
          '<div class="org-hero-title"><span class="org-kicker">' + icon('fa-building-columns') + ' Organization</span>' +
            '<h1>' + esc(s.name || s.id) + '</h1>' +
            (s.nameZh ? '<div class="org-name-zh">' + esc(s.nameZh) + '</div>' : '') +
            '<div class="org-hero-meta">' +
              (site ? '<a href="' + esc(site) + '" target="_blank" rel="noopener noreferrer">' + icon('fa-globe') + ' ' + esc(hostOf(site)) + '</a>' : '<span class="org-readonly-note">' + icon('fa-globe') + ' No website</span>') +
              '<span class="org-count-pill">' + icon('fa-users') + ' ' + esc(s.memberCount || 0) + ' Users</span>' +
              '<span class="org-count-pill">' + icon('fa-user-shield') + ' ' + esc(s.adminCount || 0) + ' Admins</span>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div class="org-hero-actions">' +
          (!d.canManage ? '<span class="org-readonly-note">' + icon('fa-lock') + ' View only</span>' : '') +
          (viewerIsRoot ? '<a class="org-btn org-btn--ghost" href="/organizations">' + icon('fa-arrow-left') + ' All organizations</a>' : '') +
          (d.canManage ? '<a class="org-btn" href="/admin/users">' + icon('fa-users-gear') + ' User management</a>' : '') +
          (d.canManage ? '<button type="button" class="org-btn org-btn--primary" data-org-action="edit-school">' + icon('fa-pen-to-square') + ' Edit school</button>' : '') +
        '</div>' +
      '</div>' +
      tabs +
      '<div class="org-card org-panel" role="tabpanel">' +
        '<div class="org-info-grid">' +
          '<div class="org-info-item"><span>Name</span><strong>' + esc(s.name || s.id) + '</strong></div>' +
          '<div class="org-info-item"><span>中文名稱</span><strong>' + esc(s.nameZh || '—') + '</strong></div>' +
          '<div class="org-info-item"><span>Website</span>' + (site ? '<a href="' + esc(site) + '" target="_blank" rel="noopener noreferrer">' + esc(hostOf(site)) + '</a>' : '<strong>—</strong>') + '</div>' +
          '<div class="org-info-item"><span>Solves</span><strong>'+state.detail.solvescount+'</strong></div>'+
        '</div>' +
        '<section><h2 class="org-section-title">' + icon('fa-user-shield') + ' School Admins <span class="org-tab-count">' + esc((d.admins || []).length) + '</span></h2><div class="org-chips">' + adminsHtml + '</div></section>' +
        '<section><h2 class="org-section-title">' + icon('fa-users') + ' Users <span class="org-tab-count">' + esc(s.memberCount || 0) + '</span></h2>' +
          (addStudent ? '<div style="margin-bottom:10px;">' + addStudent + '</div>' : '') +
          '<div class="org-member-list">' + usersHtml + '</div>' +
        '</section>' +
      '</div>' +
    '</div>';
    bindDetail();
  }

  function bindDetail() {
    bindSchoolForm();
    const editBtn = root.querySelector('[data-org-action="edit-school"]');
    if (editBtn) editBtn.addEventListener('click', function () { state.editing = true; renderDetail(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    const cancel = root.querySelector('[data-org-action="cancel-edit"]');
    if (cancel) cancel.addEventListener('click', function () { state.editing = false; renderDetail(); });

    const addForm = document.getElementById('orgAddStudentForm');
    if (addForm) addForm.addEventListener('submit', async function (e) {
      e.preventDefault();
      const errEl = document.getElementById('orgAddError');
      errEl.hidden = true;
      const fd = new FormData(addForm);
      const body = {
        username: String(fd.get('username') || '').trim(),
        password: String(fd.get('password') || ''),
        displayName: String(fd.get('displayName') || '').trim(),
        realName: String(fd.get('realName') || '').trim(),
      };
      if (state.detail.viewer && state.detail.viewer.role === 'root') body.schoolId = state.detail.school.id;
      const btn = addForm.querySelector('button[type="submit"]');
      btn.disabled = true;
      try {
        const data = await apiCall('/api/users?action=adminCreate', 'POST', body);
        if (!data || !data.success) throw new Error((data && data.message) || 'Failed to create student');
        state.flash = { kind: 'ok', message: 'Student "' + (data.username || body.username) + '" created and assigned to ' + state.detail.school.name + '.' };
        await loadDetail(state.detail.school.id);
      } catch (err) {
        errEl.textContent = (err && err.message) || 'Failed to create student';
        errEl.hidden = false;
        btn.disabled = false;
      }
    });

    root.querySelectorAll('[data-ban-user]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const username = btn.dataset.banUser;
        const currentlyBanned = btn.dataset.banned === 'true';
        const verb = currentlyBanned ? 'unban' : 'ban';
        if (!confirm('Are you sure you want to ' + verb + ' "' + username + '"?')) return;
        btn.disabled = true;
        try {
          const data = await apiCall('/api/users?action=adminUpdate&username=' + encodeURIComponent(username), 'PUT', { banned: !currentlyBanned });
          if (!data || !data.success) throw new Error((data && data.message) || 'Failed to update user');
          state.flash = { kind: 'ok', message: 'User "' + username + '" ' + (currentlyBanned ? 'unbanned' : 'banned') + '.' };
          await loadDetail(state.detail.school.id);
        } catch (err) {
          alert((err && err.message) || 'Failed to update user');
          btn.disabled = false;
        }
      });
    });

    root.querySelectorAll('[data-delete-user]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        const username = btn.dataset.deleteUser;
        if (!confirm('Delete user "' + username + '"? This cannot be undone.')) return;
        btn.disabled = true;
        try {
          const data = await apiCall('/api/users?action=adminDelete&username=' + encodeURIComponent(username), 'DELETE');
          if (!data || !data.success) throw new Error((data && data.message) || 'Failed to delete user');
          state.flash = { kind: 'ok', message: 'User "' + username + '" deleted.' };
          await loadDetail(state.detail.school.id);
        } catch (err) {
          alert((err && err.message) || 'Failed to delete user');
          btn.disabled = false;
        }
      });
    });
  }

  async function loadDetail(id) {
    try {
      const data = await apiCall('/api/organizations?action=detail&id=' + encodeURIComponent(id));
      if (!data || !data.success) throw new Error((data && data.message) || 'School not found');
      console.log("fetch ok");
      state.detail = data;
      // let counter=0;
      // for(const t of data.users){
      //   counter+=t.solves;
      // }
      // state.detail.school.solves=counter;
      state.editing = false;
      renderDetail();
    } catch (err) {
      root.innerHTML = errorHtml((err && err.message) || 'School not found');
    }
  }

  (async function boot() {
    const id = schoolIdFromPath();
    if (id) await loadDetail(id);
    else await loadIndex();
  })();
})();
