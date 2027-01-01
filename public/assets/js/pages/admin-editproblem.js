    const user = getCurrentUser();
    if (!isLoggedIn() || (user?.role !== 'admin' && user?.role !== 'root')) {
      window.location.href = '/index.html';
    }

    const pathMatch = window.location.pathname.match(/^\/admin\/problems\/([^/]+)$/);
    if (!pathMatch) {
      document.getElementById('mainContent').innerHTML = '<div class="error-msg">Invalid URL.</div>';
      throw new Error('No problem ID');
    }
    const problemId = decodeURIComponent(pathMatch[1]);
    document.title = `Edit ${problemId} - WYK Maths Team`;

    const mainContainer = document.getElementById('mainContent');

    // ---- 單次 API：一次拿 problem + discussions ----
    async function loadProblemAndDiscussions() {
      try {
        const data = await apiCall(`/api/problem?action=adminEditProblem&id=${encodeURIComponent(problemId)}&limit=50`);
        if (data.success && data.problem) {
          return { problem: data.problem, discussions: data.discussions || [] };
        }
        return null;
      } catch (err) { console.error(err); return null; }
    }

    function escapeHtml(s) { return ((window.DSHUI && window.DSHUI.esc) || function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]; }); })(s); }

    function highlightHTML(code) {
      let escaped = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      const latexBlocks = [];
      escaped = escaped.replace(/(\$+)([\s\S]*?)\1/g, (match) => {
        latexBlocks.push(match);
        return `%%LATEX${latexBlocks.length-1}%%`;
      });
      escaped = escaped.replace(/(&lt;\/?)([\w-]+)([\s\S]*?)(\/?&gt;)/g, (match, open, tagName, attrs, close) => {
        let result = `<span class="hl-tag">${open}</span><span class="hl-tag">${tagName}</span>`;
        if (attrs) {
          attrs = attrs.replace(/([\w-]+)(=)(\"[^\"]*\"|'[^']*'|\S+)?/g, (m, attr, eq, val) => {
            let html = `<span class="hl-attr">${attr}</span>`;
            if (eq) html += eq;
            if (val) html += `<span class="hl-value">${val}</span>`;
            return html;
          });
        }
        result += attrs + `<span class="hl-tag">${close}</span>`;
        return result;
      });
      escaped = escaped.replace(/([{}])/g, '<span class="hl-brace">$1</span>');
      escaped = escaped.replace(/%%LATEX(\d+)%%/g, (m, idx) => {
        const latex = latexBlocks[parseInt(idx)];
        return `<span class="hl-latex">${latex}</span>`;
      });
      return escaped;
    }

    function updateHighlight(textarea, pre) { pre.innerHTML = highlightHTML(textarea.value) + '\n'; }
    function updateLineNumbers(textarea, lineNumbersDiv) {
      const lines = textarea.value.split('\n').length;
      let nums = ''; for (let i = 1; i <= lines; i++) nums += i + '\n';
      lineNumbersDiv.textContent = nums;
    }
    function insertTextAtCursor(textarea, text) { textarea.focus(); document.execCommand('insertText', false, text); }
    function wrapSelectionWithExec(textarea, before, after) {
      const start = textarea.selectionStart, end = textarea.selectionEnd;
      const selected = textarea.value.substring(start, end);
      insertTextAtCursor(textarea, before + selected + after);
      textarea.selectionStart = start + before.length;
      textarea.selectionEnd = start + before.length + selected.length;
    }

    const pairs = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'" };
    const selfClosing = new Set(['br','hr','img','input','meta','link','area','base','col','embed','source','track','wbr']);

    // ---- 渲染討論列表（供首次載入與刷新共用） ----
    function renderDiscussionList(container, discussions) {
      if (!container) return;
      if (!discussions || !discussions.length) {
        container.innerHTML = '<p>No discussions.</p>';
        return;
      }

      let html = '';
      discussions.forEach(d => {
        html += `
          <div class="admin-discussion-row" data-id="${d._id}" style="border:1px solid var(--border-color); border-radius:4px; padding:0.7rem; margin-bottom:0.6rem; background:var(--card-bg);">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:0.5rem; flex-wrap:wrap;">
              <div>
                <strong><a href="/users/${encodeURIComponent(d.username)}">${escapeHtml(d.username)}</a></strong>
                <span style="color:var(--text-secondary); font-size:0.85rem; margin-left:0.5rem;">${new Date(d.createdAt).toLocaleString('zh-HK', { timeZone: 'Asia/Hong_Kong' })}</span>
                ${d.likes ? `<span style="color:#e74c3c; margin-left:0.5rem;">❤ ${d.likes}</span>` : ''}
              </div>
              <div>
                <button class="btn btn-danger btn-sm ban-user-btn" data-username="${escapeHtml(d.username)}">
                  <i class="fas fa-user-slash"></i> Ban User
                </button>
              </div>
            </div>
            <div style="margin:0.5rem 0; word-wrap:break-word; white-space:pre-wrap;">${escapeHtml(d.content)}</div>
            <div style="display:flex; align-items:center; gap:0.5rem; flex-wrap:wrap;">
              <span>Likes: <input type="number" value="${d.likes || 0}" data-id="${d._id}" class="set-likes-input" style="width:60px; padding:0.2rem;"></span>
              <button class="btn btn-primary btn-sm save-likes-btn" data-id="${d._id}">Set Likes</button>
              <button class="btn btn-danger btn-sm delete-discussion-btn" data-id="${d._id}">Delete Post</button>
            </div>
          </div>
        `;
      });
      container.innerHTML = html;

      if (typeof renderMathInElement !== 'undefined') {
        renderMathInElement(container, {
          delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '$', right: '$', display: false }
          ]
        });
      }

      container.querySelectorAll('.delete-discussion-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          if (!confirm('Delete this post?')) return;
          const id = btn.dataset.id;
          btn.disabled = true;
          try {
            const res = await apiCall('/api/problem?action=adminDeleteDiscussion&id=' + encodeURIComponent(id), 'DELETE', { id });
            if (res.success) {
              const row = btn.closest('.admin-discussion-row');
              if (row) {
                row.style.transition = 'opacity 0.2s';
                row.style.opacity = '0';
                setTimeout(() => {
                  row.remove();
                  if (!container.querySelector('.admin-discussion-row')) {
                    container.innerHTML = '<p>No discussions.</p>';
                  }
                }, 200);
              }
            } else {
              (window.DSHUI ? DSHUI.toast(res.message || 'Delete failed', 'err') : alert(res.message || 'Delete failed'));
              btn.disabled = false;
            }
          } catch (e) {
            (window.DSHUI ? DSHUI.toast('Error: ' + e.message, 'err') : alert('Error: ' + e.message));
            btn.disabled = false;
          }
        });
      });

      container.querySelectorAll('.save-likes-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.id;
          const input = container.querySelector(`.set-likes-input[data-id="${id}"]`);
          const likes = parseInt(input.value, 10);
          if (isNaN(likes)) return (window.DSHUI ? DSHUI.toast('Invalid number', 'err') : alert('Invalid number'));
          try {
            const res = await apiCall('/api/problem?action=adminSetDiscussionLikes&id=' + encodeURIComponent(id) + '&likes=' + encodeURIComponent(likes), 'PUT', { id, likes });
            if (res.success) {
              (window.DSHUI ? DSHUI.toast('Likes updated', 'ok') : alert('Likes updated'));
              loadAdminDiscussions(problemId);
            } else {
              (window.DSHUI ? DSHUI.toast(res.message || 'Update failed', 'err') : alert(res.message || 'Update failed'));
            }
          } catch (e) { (window.DSHUI ? DSHUI.toast('Error: ' + e.message, 'err') : alert('Error: ' + e.message)); }
        });
      });

      const currentUser = getCurrentUser() || {};
      container.querySelectorAll('.ban-user-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const targetUser = btn.dataset.username;
          if (!targetUser) return;
          if (targetUser === currentUser.username) {
            (window.DSHUI ? DSHUI.toast('You cannot ban yourself.', 'err') : alert('You cannot ban yourself.'));
            return;
          }
          if (!confirm(`Ban user "${targetUser}"? They will be logged out and unable to login.`)) return;
          btn.disabled = true;
          btn.innerHTML = '<i class="fas fa-spinner fa-pulse"></i> Banning...';
          try {
            const res = await apiCall(`/api/admin?action=users&username=${encodeURIComponent(targetUser)}`, 'PUT', {
              banned: true
            });
            if (res.success) {
              btn.innerHTML = '<i class="fas fa-check"></i> Banned';
              btn.style.background = '#6c757d';
              btn.style.borderColor = '#6c757d';
              setTimeout(() => { loadAdminDiscussions(problemId); }, 1200);
            } else {
              (window.DSHUI ? DSHUI.toast(res.message || 'Ban failed', 'err') : alert(res.message || 'Ban failed'));
              btn.disabled = false;
              btn.innerHTML = '<i class="fas fa-user-slash"></i> Ban User';
            }
          } catch (e) {
            (window.DSHUI ? DSHUI.toast('Network error: ' + e.message, 'err') : alert('Network error: ' + e.message));
            btn.disabled = false;
            btn.innerHTML = '<i class="fas fa-user-slash"></i> Ban User';
          }
        });
      });
    }

    // ---- 刷新討論（Set Likes 後使用） ----
    async function loadAdminDiscussions(problemId) {
      const container = document.getElementById('discussionListAdmin');
      if (!container) return;
      container.innerHTML = '<p style="color:var(--text-secondary);">Loading discussions...</p>';
      try {
        const data = await apiCall(`/api/problem?action=discussions&problemId=${encodeURIComponent(problemId)}&limit=50`);
        if (!data.success) {
          container.innerHTML = `<p>Error loading discussions: ${escapeHtml(data.message || 'unknown')}</p>`;
          return;
        }
        renderDiscussionList(container, data.discussions || []);
      } catch (err) {
        console.error('loadAdminDiscussions error:', err);
        container.innerHTML = `<p style="color:var(--danger);">Failed to load discussions: ${escapeHtml(err.message)}</p>`;
      }
    }

    // ══════════ 題解管理 ══════════
    async function loadAdminSolutions() {
      const box = document.getElementById('solutionListAdmin');
      if (!box) return;
      box.innerHTML = '<p style="color:var(--text-secondary);">Loading solutions…</p>';
      try {
        const data = await apiCall('/api/solution?problemId=' + encodeURIComponent(problemId));
        if (!data.success) throw new Error(data.message || 'load failed');
        renderSolutionList(box, data.solutions || []);
      } catch (err) {
        box.innerHTML = '<p style="color:var(--danger);">Failed to load solutions: ' + escapeHtml(err.message) + '</p>';
      }
    }

    function solutionPreview(content) {
      const text = String(content || '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return text.length > 280 ? text.slice(0, 280) + '…' : text;
    }

    function renderSolutionList(box, list) {
      if (!box) return;
      const countEl = document.getElementById('solutionCount');
      if (countEl) countEl.textContent = String(list.length);
      if (!list.length) {
        box.innerHTML = '<p style="color:var(--text-secondary);">No solutions yet.</p>';
        return;
      }

      box.innerHTML = list.map((s) => {
        const when = new Date(s.createdAt).toLocaleString('zh-HK', { timeZone: 'Asia/Hong_Kong' });
        return '<div class="sol-admin-row' + (s.hidden ? ' is-hidden' : '') + '" data-id="' + escapeHtml(s._id) + '">' +
            '<div class="sol-admin-head">' +
              '<div>' +
                '<strong><a href="/users/' + encodeURIComponent(s.username) + '" target="_blank" rel="noopener">' + escapeHtml(s.username) + '</a></strong>' +
                '<span class="sol-admin-meta">' + escapeHtml(when) + '</span>' +
                '<span class="sol-admin-likes"><i class="fas fa-heart"></i> ' + (s.likes || 0) + '</span>' +
                (s.hidden ? '<span class="sol-admin-badge">HIDDEN</span>' : '') +
              '</div>' +
              '<button class="btn ' + (s.hidden ? 'btn-primary' : 'btn-danger') + ' btn-sm sol-toggle-btn" data-hidden="' + (s.hidden ? '1' : '0') + '">' +
                '<i class="fas ' + (s.hidden ? 'fa-eye' : 'fa-eye-slash') + '"></i> ' + (s.hidden ? 'Restore' : 'Hide') +
              '</button>' +
            '</div>' +
            '<div class="sol-admin-body">' + escapeHtml(solutionPreview(s.content)) + '</div>' +
          '</div>';
      }).join('');

      box.querySelectorAll('.sol-toggle-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const row = btn.closest('.sol-admin-row');
          if (!row) return;
          const nextHidden = btn.dataset.hidden !== '1';
          btn.disabled = true;
          const old = btn.innerHTML;
          btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i>';
          try {
            const res = await apiCall('/api/solution', 'POST', {
              action: 'hide',
              solutionId: row.dataset.id,
              hidden: nextHidden,
            });
            if (!res.success) throw new Error(res.message || 'failed');
            await loadAdminSolutions();
          } catch (err) {
            alert(err.message || '操作失敗');
            btn.disabled = false;
            btn.innerHTML = old;
          }
        });
      });
    }

    function initCodeEditor(textarea, lineNumbersDiv, highlightPre, toolbar) {
      if (!textarea) return;
      updateLineNumbers(textarea, lineNumbersDiv); updateHighlight(textarea, highlightPre);
      textarea.addEventListener('input', () => { updateLineNumbers(textarea, lineNumbersDiv); updateHighlight(textarea, highlightPre); });
      textarea.addEventListener('scroll', () => { lineNumbersDiv.scrollTop = textarea.scrollTop; highlightPre.scrollTop = textarea.scrollTop; });
      textarea.addEventListener('keydown', function(e) {
        const key = e.key, start = this.selectionStart, end = this.selectionEnd;
        if (Object.prototype.hasOwnProperty.call(pairs, key)) {
          e.preventDefault();
          if (start !== end) wrapSelectionWithExec(this, key, pairs[key]);
          else { insertTextAtCursor(this, key + pairs[key]); this.selectionStart = this.selectionEnd = start + 1; }
          return;
        }
        if (key === 'Backspace' && start === end && start > 0) {
          const leftChar = this.value[start-1], rightChar = this.value[start];
          if (pairs[leftChar] === rightChar) { e.preventDefault(); this.setSelectionRange(start-1, start+1); insertTextAtCursor(this, ''); }
          return;
        }
        if (key === '>' && start === end) {
          const beforeCursor = this.value.substring(0, start);
          const ltIndex = beforeCursor.lastIndexOf('<');
          if (ltIndex !== -1) {
            const afterLt = beforeCursor.substring(ltIndex+1);
            const match = afterLt.match(/^([a-zA-Z][a-zA-Z0-9]*)$/);
            if (match && !selfClosing.has(match[1].toLowerCase())) {
              e.preventDefault();
              insertTextAtCursor(this, `></${match[1]}>`);
              this.selectionStart = this.selectionEnd = start + 1;
            }
          }
        }
      });
      if (toolbar) {
        toolbar.addEventListener('click', function(e) {
          const btn = e.target.closest('button');
          if (!btn) return;
          const template = btn.getAttribute('data-insert');
          if (template) {
            e.preventDefault();
            let text = template;
            let cursorOffset = text.indexOf('...');
            if (cursorOffset === -1) cursorOffset = text.indexOf('{}');
            if (cursorOffset === -1) cursorOffset = text.length;
            text = text.replace('...', '').replace('{}', '');
            insertTextAtCursor(textarea, text);
            if (template.includes('{}')) {
              const idx = text.indexOf('{}');
              if (idx !== -1) textarea.selectionStart = textarea.selectionEnd = textarea.selectionEnd - (text.length - idx - 1);
            } else if (template.includes('...')) {
              textarea.selectionStart = textarea.selectionEnd = textarea.selectionEnd - (text.length - cursorOffset);
            }
          }
        });
      }
    }

    // ── 八维评分交互（全局只装一次）──
    (function __dimWired() {
      if (window.__dimWired) return;
      window.__dimWired = true;

      const KEYS = ['I','P','K','S','C','E','N','T'];
      const W = { I: .22, P: .18, K: .15, S: .13, C: .11, E: .09, N: .07, T: .05 };

      function combine(d) {
        let r = 0;
        for (const k of KEYS) r += W[k] * Number(d[k]);
        const x = Math.max(0, Math.min(1, (r - 1) / 8));
        let D = 1 + 9 * Math.pow(x, 1.18);
        if (Number(d.P) >= 7) D = Math.max(D, 6.2);
        if (Number(d.I) <= 2 && Number(d.S) <= 2) D = Math.min(D, 3.0);
        if (Number(d.T) <= 2 && Number(d.C) <= 3) D = Math.max(1, D - 0.6);
        return Math.round(Math.max(1, Math.min(10, D)) * 100) / 100;
      }

      function dimInputs() { return Array.from(document.querySelectorAll('.dim-input')); }

      function readDims() {
        const out = {};
        dimInputs().forEach((el) => {
          const v = Number(el.value);
          if (Number.isFinite(v) && v >= 1 && v <= 9) out[el.dataset.dim] = Math.round(v);
        });
        return out;
      }

      function setDisabled(on) {
        dimInputs().forEach((el) => { el.disabled = on; });
        const hint = document.getElementById('dimHint');
        if (hint) hint.textContent = on ? 'difficulty is manual — dimensions locked' : 'editing a dimension recomputes the difficulty';
      }

      function recompute() {
        const d = readDims();
        if (KEYS.some((k) => d[k] === undefined)) return;
        const val = combine(d);
        const diff = document.getElementById('editDifficulty');
        if (diff) diff.value = val.toFixed(2);
      }

      document.addEventListener('input', function (e) {
        const t = e.target;
        if (!t) return;
        if (t.classList && t.classList.contains('dim-input')) { recompute(); }
        else if (t.id === 'editDifficulty') { setDisabled(true); }
      });

      document.addEventListener('click', function (e) {
        const t = e.target;
        if (t && t.id === 'dimToggle') {
          e.preventDefault();
          const grid = document.getElementById('dimsGrid');
          if (grid) {
            grid.hidden = !grid.hidden;
            t.textContent = grid.hidden ? 'DIMENSIONS ▸' : 'DIMENSIONS ▾';
          }
        }
        if (t && t.id === 'dimCalc') {
          e.preventDefault();
          const grid = document.getElementById('dimsGrid');
          if (grid && grid.hidden) {
            grid.hidden = false;
            const tg = document.getElementById('dimToggle');
            if (tg) tg.textContent = 'DIMENSIONS ▾';
          }
          setDisabled(false);
          recompute();
        }
      });
    })();

    function renderForm(problem, discussions) {
      if (!problem) {
        mainContainer.innerHTML = '<div class="error-msg">Problem not found.</div>';
        return;
      }
      const rawStatement = problem.statement || '';
      const html = `
        <div class="pe-shell">
          <header class="pe-head">
            <div class="pe-head-main">
              <a href="/admin/problems" class="pe-back"><i class="fa-solid fa-arrow-left"></i> All problems</a>
              <div class="pe-crumb"><span>Problem editor</span><span class="pe-dot">·</span><span class="pe-id">#${escapeHtml(problem.id)}</span></div>
              <h1>Edit Problem</h1>
              <p class="pe-head-sub">Statement, grading and metadata for <strong>${escapeHtml(problem.name)}</strong>.</p>
            </div>
            <div class="pe-head-actions">
              <button type="submit" form="editForm" class="pe-btn pe-btn--primary pe-btn--save pe-top-save"><i class="fa-solid fa-floppy-disk"></i> Save changes</button>
              <a href="/problems/${encodeURIComponent(problemId)}" class="pe-btn pe-btn--ghost" target="_blank" rel="noopener"><i class="fa-solid fa-up-right-from-square"></i> View live</a>
            </div>
          </header>

          <form id="editForm">
            <div class="pe-layout">
              <div class="pe-main">
                <section class="pe-card">
                  <div class="pe-card-head">
                    <span class="pe-card-icon"><i class="fa-solid fa-circle-info"></i></span>
                    <div><h2>General</h2><p>Identity and credit shown to students.</p></div>
                  </div>
                  <div class="pe-card-body">
                    <div class="pe-grid pe-grid--2">
                      <div class="form-group pe-field">
                        <label for="editName">Problem name <span class="pe-req">*</span></label>
                        <input type="text" id="editName" value="${escapeHtml(problem.name)}" required />
                      </div>
                      <div class="form-group pe-field">
                        <label for="editPostby">Posted by <span class="pe-label-note">username</span></label>
                        <div class="pe-input-affix"><span>@</span><input type="text" id="editPostby" value="${escapeHtml(problem.postby || problem.pb || '')}" maxlength="80" placeholder="author username" autocomplete="off" /></div>
                        <small class="pe-help">Set automatically when the problem is created. Editing other fields keeps the original creator; change this only to correct the credit. Leave blank to hide the credit.</small>
                      </div>
                      <div class="pe-field pe-field--readonly">
                        <label>Problem ID</label>
                        <div class="pe-readonly-id"><i class="fa-solid fa-hashtag"></i><span>${escapeHtml(problem.id)}</span><em>read-only</em></div>
                      </div>
                    </div>
                  </div>
                </section>

                <section class="pe-card pe-card--statement">
                  <div class="pe-card-head">
                    <span class="pe-card-icon"><i class="fa-solid fa-code"></i></span>
                    <div><h2>Statement</h2><p>Write HTML and LaTeX. The preview updates as you type.</p></div>
                  </div>
                  <div class="pe-card-body">
                    <div class="form-group pe-stmt-group">
                      <div class="code-editor-wrapper">
                        <div class="code-editor-toolbar" id="editToolbar">
                          <button type="button" data-insert="$...$">$...$</button>
                          <button type="button" data-insert="$$...$$">$$...$$</button>
                          <button type="button" data-insert="\\begin{}...\\end{}">\\begin{}...\\end{}</button>
                          <button type="button" data-insert="\\frac{}{}">\\frac{}{}</button>
                          <button type="button" data-insert="\\sqrt{}">\\sqrt{}</button>
                          <button type="button" data-insert="\\sum_{}^{}">\\sum_{}^{}</button>
                          <button type="button" data-insert="\\int_{}^{}">\\int_{}^{}</button>
                          <button type="button" data-insert="\\text{}">\\text{}</button>
                        </div>
                        <div class="editor-area">
                          <div class="line-numbers" id="lineNumbers"></div>
                          <pre id="editHighlight"></pre>
                          <textarea id="editStatement" rows="10" required spellcheck="false" aria-label="Problem statement HTML"></textarea>
                        </div>
                      </div>
                      <div class="stmt-preview-wrap">
                        <div class="stmt-preview-head">
                          <i class="fas fa-eye"></i> Live preview
                          <span class="pv-note">HTML + KaTeX, updates as you type</span>
                        </div>
                        <div class="stmt-preview" id="stmtPreview"><span class="stmt-preview-empty">Nothing to preview yet.</span></div>
                      </div>
                      <div class="img-up-panel" id="imgUpPanel" style="margin-top:1rem;">
                        <div class="img-up-bar">
                          <input type="file" id="imgUpInput" accept="image/*" style="display:none">
                          <button type="button" class="btn btn-primary" id="imgUpPickBtn"><i class="fas fa-upload"></i> Upload Image</button>
                          <span class="img-up-hint">Max 2 MB · JPG / PNG / GIF / WebP input · compressed to WebP, max width 1920px</span>
                        </div>
                        <textarea class="img-up-paste-input" id="imgUpPasteInput" readonly placeholder="Click here and paste images"></textarea>
                        <div class="img-up-progress" id="imgUpProgress" style="display:none;"><span class="spinner"></span><span id="imgUpProgressText">Uploading...</span></div>
                        <div class="img-up-result" id="imgUpResult" style="display:none;">
                          <img id="imgUpPreview" class="img-up-preview" alt="preview">
                          <div class="img-up-meta">
                            <div class="img-up-field"><span class="lbl">URL</span><input type="text" id="imgUpUrl" readonly><button type="button" class="img-up-copy" id="imgUpCopyUrl"><i class="fas fa-copy"></i> Copy</button></div>
                            <div class="img-up-field"><span class="lbl">HTML</span><input type="text" id="imgUpHtml" readonly><button type="button" class="img-up-copy" id="imgUpCopyHtml"><i class="fas fa-copy"></i> Copy</button></div>
                            <div class="img-up-field"><span class="lbl">Width</span><input type="number" id="imgUpWidth" min="40" max="1600" step="10" placeholder="auto"><span class="img-up-hint" style="margin-left:0;">px (empty = 66.67%)</span></div>
                            <div class="img-up-actions"><button type="button" class="btn btn-primary" id="imgUpInsertBtn"><i class="fas fa-arrow-down"></i> Insert into Statement</button><button type="button" class="btn btn-secondary" id="imgUpClearBtn"><i class="fas fa-times"></i> Clear</button></div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

                <section class="pe-card">
                  <div class="pe-card-head">
                    <span class="pe-card-icon"><i class="fa-solid fa-square-root-variable"></i></span>
                    <div><h2>Answer &amp; grading</h2><p>Set the accepted answer and optional custom grading logic.</p></div>
                  </div>
                  <div class="pe-card-body">
                    <div class="pe-grid pe-grid--2">
                      <div class="form-group pe-field">
                        <label for="editAns">Answer <span class="pe-req">*</span></label>
                        <input type="text" id="editAns" value="${escapeHtml(problem.ans)}" required />
                      </div>
                      <div class="form-group pe-field">
                        <label for="editExact">Exact answer <span class="pe-label-note">optional</span></label>
                        <input type="text" id="editExact" value="${escapeHtml(problem.exact || '')}" placeholder="24*sqrt(3) · 1/128 · 5" autocomplete="off" />
                        <small class="pe-help">Simplified form in mathjs syntax. When filled, Answer is computed live from this expression. <span id="editExactNote"></span></small>
                      </div>
                    </div>
                    <div class="form-group pe-field pe-logic-field">
                      <label for="editLogic">Custom grading logic <span class="pe-label-note">JavaScript · optional</span></label>
                      <textarea id="editLogic" rows="4" class="pe-code-textarea" spellcheck="false"></textarea>
                      <small class="pe-help">Function receiving <code>(ans, uans)</code> and returning <code>{ score, comment }</code>. Example: <code>(ans, uans) =&gt; ({ score: uans === ans ? 100 : 0, comment: uans === ans ? 'Correct' : 'Wrong' })</code></small>
                    </div>
                  </div>
                </section>

                <section class="pe-card">
                  <div class="pe-card-head">
                    <span class="pe-card-icon"><i class="fa-solid fa-lightbulb"></i></span>
                    <div><h2>Hints</h2><p>Shown under the statement. Students spend tokens to unlock them.</p></div>
                  </div>
                  <div class="pe-card-body">
                    <div class="form-group pe-field">
                      <div id="hintsEditor" class="pe-hints-editor"></div>
                      <div class="pe-hints-actions"><button type="button" id="addHintBtn" class="pe-btn pe-btn--soft"><i class="fa-solid fa-plus"></i> Add hint</button><small class="pe-help">Leave the text empty to drop a hint. Price 0 = free.</small></div>
                    </div>
                  </div>
                </section>
              </div>

              <aside class="pe-side">
                <section class="pe-card pe-card--difficulty">
                  <div class="pe-card-head">
                    <span class="pe-card-icon"><i class="fa-solid fa-gauge-high"></i></span>
                    <div><h2>Difficulty</h2><p>Rate difficulty manually or with the eight dimensions.</p></div>
                  </div>
                  <div class="pe-card-body">
                    <div class="form-group pe-field pe-diff-field">
                      <label for="editDifficulty">Difficulty</label>
                      <input type="number" id="editDifficulty" step="0.01" value="${problem.difficulty || 0}" />
                    </div>
                    <div class="dims-block">
                      <div class="dims-head">
                        <span>Dimensions</span>
                        <div class="pe-dims-actions">
                          <button type="button" id="dimToggle" class="pe-mini-btn">DIMENSIONS ▾</button>
                          <button type="button" class="pe-mini-btn pe-mini-btn--accent" id="dimCalc"><i class="fa-solid fa-calculator"></i> CALCULATE</button>
                        </div>
                      </div>
                      <span class="dims-hint" id="dimHint">editing a dimension recomputes the difficulty</span>
                      <div class="dims-grid" id="dimsGrid">${['I','P','K','S','C','E','N','T'].map(function (k) {
                const d = (problem.dimensions && problem.dimensions[k]) || '';
                return '<label class="dim-cell"><span>' + k + '</span><input type="number" min="1" max="9" step="1" class="dim-input" data-dim="' + k + '" value="' + d + '" /></label>';
              }).join('')}</div>
                    </div>
                    <div class="pe-auto-row">
                      <button type="button" id="autoDifficultyBtn" class="pe-btn pe-btn--soft pe-btn--sm"><i class="fa-solid fa-wand-magic-sparkles"></i> Auto estimate</button>
                      <span id="autoDifficultyNote"></span>
                    </div>
                    <div class="dt-wrap" id="dtWrap" hidden>
                      <div class="dt-head" id="dtHead"><i class="fa-solid fa-chevron-right dt-arrow"></i><span class="dt-title">Thinking</span><div class="dt-peek" id="dtPeek"></div></div>
                      <div class="dt-body" id="dtBody" hidden></div>
                    </div>
                  </div>
                </section>

                <section class="pe-card">
                  <div class="pe-card-head">
                    <span class="pe-card-icon"><i class="fa-solid fa-sliders"></i></span>
                    <div><h2>Visibility &amp; format</h2><p>Control who sees the problem and how it can be answered.</p></div>
                  </div>
                  <div class="pe-card-body">
                    <div class="form-group pe-field">
                      <label for="editTags">Tags <span class="pe-label-note">comma-separated</span></label>
                      <input type="text" id="editTags" value="${(problem.tags || []).join(', ')}" placeholder="e.g. Algebra, Number Theory" />
                    </div>
                    <div class="pe-toggle-list">
                      <label class="pe-toggle-row" for="editPublic">
                        <input type="checkbox" id="editPublic" ${problem.public !== false ? 'checked' : ''} />
                        <span class="pe-toggle-text"><strong>Public</strong><small>Visible to students in the problem list.</small></span>
                      </label>
                      <label class="pe-toggle-row" for="editFS">
                        <input type="checkbox" id="editFS" ${problem.FS === true ? 'checked' : ''} />
                        <span class="pe-toggle-text"><strong>Force Steps mode</strong><small>Reject text submissions. For proof problems.</small></span>
                      </label>
                      <label class="pe-toggle-row pe-toggle-row--warn" for="editAllowScript">
                        <input type="checkbox" id="editAllowScript" ${problem.allowScript === true ? 'checked' : ''} />
                        <span class="pe-toggle-text"><strong>Run scripts in statement</strong><small>Off by default. When on, &lt;script&gt; in the statement executes in the student's page. Use only for problems that genuinely need to change the submit flow.</small></span>
                      </label>
                    </div>
                  </div>
                </section>
              </aside>
            </div>

            <div id="message" class="message pe-message" role="status" aria-live="polite"></div>

            <div class="pe-actionbar">
              <div class="pe-actionbar-main">
                <button type="submit" class="pe-btn pe-btn--primary pe-btn--save"><i class="fa-solid fa-floppy-disk"></i> Save changes</button>
                <a href="/admin/problems" class="pe-btn pe-btn--ghost">Cancel</a>
                <button type="button" class="pe-btn pe-btn--soft" id="rejudgeAllBtn" title="Run every submission on this problem through its grader again"><i class="fa-solid fa-rotate"></i> Rejudge all</button>
              </div>
              <button type="button" class="pe-btn pe-btn--danger" id="deleteProblemBtn"><i class="fa-solid fa-trash"></i> Delete problem</button>
            </div>
          </form>

          <section id="solutionManage" class="pe-card pe-manage-card">
            <div class="pe-card-head">
              <span class="pe-card-icon"><i class="fa-solid fa-lightbulb"></i></span>
              <div><div class="pe-card-head-row"><h2>Manage solutions</h2><span class="pe-count" id="solutionCount"></span></div><p>Hiding removes a solution from students without deleting it. Likes already settled stay with the author.</p></div>
            </div>
            <div class="pe-card-body"><div id="solutionListAdmin"><p class="pe-empty"><i class="fa-solid fa-spinner fa-spin"></i> Loading solutions…</p></div></div>
          </section>

          <section id="discussionManage" class="pe-card pe-manage-card">
            <div class="pe-card-head">
              <span class="pe-card-icon"><i class="fa-solid fa-comments"></i></span>
              <div><h2>Manage discussions</h2><p>Moderate comments posted on this problem.</p></div>
            </div>
            <div class="pe-card-body"><div id="discussionListAdmin"></div></div>
          </section>
        </div>
      `;
      mainContainer.innerHTML = html;

      const textarea = document.getElementById('editStatement');
      const lineNumbers = document.getElementById('lineNumbers');
      const highlightPre = document.getElementById('editHighlight');
      const toolbar = document.getElementById('editToolbar');
      textarea.value = rawStatement;
      initCodeEditor(textarea, lineNumbers, highlightPre, toolbar);
      // GeoGebra drawing panel (lazy loads deployggb.js only when opened).
      if (window.MojGeogebraEditor && typeof window.MojGeogebraEditor.mount === 'function') {
        try { window.MojGeogebraEditor.mount({ problemId: problem.id || problemId, textarea }); } catch (e) { console.warn('[geogebra]', e); }
      }

      // ---- Statement 实时预览（HTML + KaTeX）----
      const stmtPreview = document.getElementById('stmtPreview');
      let previewTimer = null;

      function renderStmtPreview() {
        if (!stmtPreview) return;
        const val = String(textarea.value || '').trim();
        if (!val) {
          stmtPreview.innerHTML = '<span class="stmt-preview-empty">Nothing to preview yet.</span>';
          return;
        }
        // 预览也是一個渲染點：這裡同樣不能讓 <script> 跑起來。
        // 編輯器裡誰都可能貼進一段外部 HTML，貼完就自動預覽，等於自己執行自己。
        const split = (window.ScriptPanel && window.ScriptPanel.split)
          ? window.ScriptPanel.split(val)
          : { clean: val, scripts: [] };

        if (window.DOMPurify && typeof window.DOMPurify.sanitize === 'function') {
          stmtPreview.innerHTML = window.DOMPurify.sanitize(split.clean, {
            FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'input', 'button', 'style'],
            FORBID_ATTR: [/^on/i, 'srcdoc', 'formaction'],
          });
        } else {
          stmtPreview.textContent = split.clean; // 没有净化库：按纯文本展示，绝不 innerHTML
        }

        // 編輯器使用者本來就是管理員，所以腳本一律列出來等他們按 Execute
        if (split.scripts.length && window.ScriptPanel) {
          window.ScriptPanel.render(stmtPreview, split.scripts);
        }

        const applyMath = () => {
          if (typeof window.renderMathInElement !== 'function') return false;
          try {
            window.renderMathInElement(stmtPreview, {
              delimiters: [
                { left: '$$', right: '$$', display: true },
                { left: '\\[', right: '\\]', display: true },
                { left: '\\(', right: '\\)', display: false },
                { left: '$', right: '$', display: false },
              ],
              throwOnError: false,
              ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre'],
            });
          } catch (e) { /* 单个公式坏了不影响整体 */ }
          return true;
        };

        if (!applyMath()) {
          let tries = 0;
          const timer = setInterval(() => {
            if (applyMath() || ++tries > 50) clearInterval(timer);
          }, 100);
        }
      }

      textarea.addEventListener('input', () => {
        clearTimeout(previewTimer);
        previewTimer = setTimeout(renderStmtPreview, 250);
      });
      renderStmtPreview();
      document.getElementById('editLogic').value = problem.logic || '';

      // ---- Hints 編輯器 ----
      const hintsEditor = document.getElementById('hintsEditor');
      let hintSeq = 0;
      function addHintRow(hint) {
        hintSeq++;
        hint = hint || {};
        const row = document.createElement('div');
        row.className = 'hint-row';
        row.dataset.hid = hint.id || ('h' + hintSeq);
        row.innerHTML =
          '<div class="hint-row-head">' +
            '<span class="hint-row-title">Hint ' + hintSeq + '</span>' +
            '<button type="button" class="hint-row-remove" title="Remove this hint">✕</button>' +
          '</div>' +
          '<textarea class="hint-content-input" rows="3" ' +
            'placeholder="Hint text — LaTeX with $...$ supported. Shown to students only after they unlock it.">' +
            escapeHtml(hint.content || '') + '</textarea>' +
          '<div class="hint-price-wrap">Price ' +
            '<input type="number" min="0" step="1000" class="hint-price-input" value="' + (Number(hint.price) || 0) + '">' +
            'tokens <span style="font-size:.75rem;">(0 = free)</span>' +
          '</div>';
        row.querySelector('.hint-row-remove').addEventListener('click', () => row.remove());
        hintsEditor.appendChild(row);
      }
      (Array.isArray(problem.hints) ? problem.hints : []).forEach(addHintRow);
      document.getElementById('addHintBtn').addEventListener('click', () => addHintRow({}));
            //  檢測 paper-mount → 渲染答案表格
      (function detectPaper() {
        const m = String(rawStatement || '').match(/<div[^>]*class=["'][^"']*paper-mount[^"']*["'][^>]*>/i);
        if (!m) return;
        const total = parseInt((m[0].match(/data-total=["']?(\d+)/) || [])[1], 10);
        if (!Number.isFinite(total) || total < 1) return;
        renderPaperAnswersTable(m[0], total);
      })();
      // 首次渲染討論（用 adminEditProblem 帶回的資料，不再打第二次 API）
      renderDiscussionList(document.getElementById('discussionListAdmin'), discussions);

      // ---- 題解管理 ----
      loadAdminSolutions();

      // 圖片上傳
      (function initImageUpload() {
        const panel       = document.getElementById('imgUpPanel');
        const pickBtn     = document.getElementById('imgUpPickBtn');
        const fileInput   = document.getElementById('imgUpInput');
        const pasteInput  = document.getElementById('imgUpPasteInput');
        const progress    = document.getElementById('imgUpProgress');
        const progressTxt = document.getElementById('imgUpProgressText');
        const resultEl    = document.getElementById('imgUpResult');
        const previewEl   = document.getElementById('imgUpPreview');
        const urlEl       = document.getElementById('imgUpUrl');
        const htmlEl      = document.getElementById('imgUpHtml');
        const copyUrlBtn  = document.getElementById('imgUpCopyUrl');
        const copyHtmlBtn = document.getElementById('imgUpCopyHtml');
        const widthEl     = document.getElementById('imgUpWidth');
        const insertBtn   = document.getElementById('imgUpInsertBtn');
        const clearBtn    = document.getElementById('imgUpClearBtn');
        if (!panel) return;

        let currentUrl = '';
        let isUploading = false;

        //  Statement 光標位置追蹤
        const stmtTA = document.getElementById('editStatement');
        let stmtPos = { start: null, end: null };
        function recordStmtPos() {
          if (!stmtTA) return;
          stmtPos.start = stmtTA.selectionStart;
          stmtPos.end   = stmtTA.selectionEnd;
        }
        if (stmtTA) {
          ['keyup','click','select','input','blur','mouseup'].forEach(ev =>
            stmtTA.addEventListener(ev, recordStmtPos));
        }

        //  width 留空 → 66.67%（auto 的 2/3）
        function buildImgHtml(url) {
          const w = (widthEl.value || '').trim();
          const style = w
            ? `max-width:${w}px;width:100%;height:auto;display:block;margin:.6rem auto;`
            : `max-width:66.67%;width:100%;height:auto;display:block;margin:.6rem auto;`;
          return `<img src="${url}" alt="problem image" loading="lazy" style="${style}" />`;
        }
        function refreshFields() {
          if (!currentUrl) return;
          urlEl.value = currentUrl;
          htmlEl.value = buildImgHtml(currentUrl);
        }

        function readAndCompress(file, maxWidth = 1920, quality = 0.82) {
          return new Promise((resolve, reject) => {
            if (!file.type.startsWith('image/')) return reject(new Error('Not an image'));
            if (file.size > 2 * 1024 * 1024) return reject(new Error('Image too large (max 2 MB)'));
            const reader = new FileReader();
            reader.onload = (e) => {
              const img = new Image();
              img.onload = () => {
                let w = img.width, h = img.height;
                if (w > maxWidth) { h = Math.round(h * maxWidth / w); w = maxWidth; }
                const canvas = document.createElement('canvas');
                canvas.width = w; canvas.height = h;
                canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/webp', quality));
              };
              img.onerror = () => reject(new Error('Cannot decode image'));
              img.src = e.target.result;
            };
            reader.onerror = () => reject(new Error('Cannot read file'));
            reader.readAsDataURL(file);
          });
        }

        //  把圖片插到 Statement 的記錄光標處（無光標則 append 到末尾）
        function insertImageIntoStatement(url) {
          if (!stmtTA) return;
          const html = buildImgHtml(url);
          let start = stmtPos.start;
          let end   = stmtPos.end;
          if (start === null || start > stmtTA.value.length) {
            start = stmtTA.value.length;
            end   = start;
          }
          const before = stmtTA.value.substring(0, start);
          const after  = stmtTA.value.substring(end);
          const needsNL = before.length > 0 && !before.endsWith('\n');
          const insertText = (needsNL ? '\n' : '') + html + '\n';
          stmtTA.value = before + insertText + after;
          stmtTA.dispatchEvent(new Event('input', { bubbles: true }));
          const newPos = start + insertText.length;
          stmtTA.setSelectionRange(newPos, newPos);
          stmtPos.start = newPos;
          stmtPos.end   = newPos;
        }

        //  上传（autoInsert=true 时上传完自动插入）
        async function uploadFile(file, { autoInsert = false } = {}) {
          if (isUploading) return;
          isUploading = true;
          pickBtn.disabled = true;
          resultEl.style.display = 'none';
          progress.style.display = 'flex';
          progressTxt.textContent = 'Compressing...';
          try {
            const base64 = await readAndCompress(file);
            progressTxt.textContent = 'Uploading to GitHub...';
            const res = await apiCall('/api/problem?action=adminUploadImage', 'POST', {
              image: base64,
              problemId,
            });
            if (!res.success) throw new Error(res.message || 'Upload failed');
            currentUrl = res.url;
            previewEl.src = currentUrl;
            urlEl.value = currentUrl;
            htmlEl.value = buildImgHtml(currentUrl);
            resultEl.style.display = 'flex';
            progress.style.display = 'none';
            const msg = document.getElementById('message');
            if (msg) {
              msg.textContent = autoInsert
                ? '✓ 圖片已上傳並插入 Statement。'
                : 'Image uploaded. Use "Insert into Statement" to place it.';
              msg.style.color = '#2e7d32';
            }
            if (autoInsert) insertImageIntoStatement(currentUrl);
          } catch (err) {
            progress.style.display = 'none';
            (window.DSHUI ? DSHUI.toast('Upload failed: ' + err.message, 'err') : alert('Upload failed: ' + err.message));
          } finally {
            isUploading = false;
            pickBtn.disabled = false;
          }
        }

        //  從 clipboardData 提取圖片 file
        function extractImageFile(cd) {
          if (!cd || !cd.items) return null;
          for (let i = 0; i < cd.items.length; i++) {
            const it = cd.items[i];
            if (it.kind === 'file' && it.type && it.type.startsWith('image/')) {
              const f = it.getAsFile();
              if (f) return f;
            }
          }
          return null;
        }

        //  Ctrl+V 粘貼處理（textarea + 全局）
        async function handlePaste(e) {
          const file = extractImageFile(e.clipboardData);
          if (!file) return;                     // 剪貼板無圖片 → 不攔截
          e.preventDefault();
          await uploadFile(file, { autoInsert: true });
        }
        if (pasteInput) pasteInput.addEventListener('paste', handlePaste);
        document.addEventListener('paste', (e) => {
          if (e.target === pasteInput) return;   // 已由上面處理
          handlePaste(e);
        });

        pickBtn.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', () => {
          const file = fileInput.files && fileInput.files[0];
          fileInput.value = '';
          if (file) uploadFile(file, { autoInsert: true });
        });
        panel.addEventListener('dragover', (e) => { e.preventDefault(); panel.style.borderColor = 'var(--accent)'; });
        panel.addEventListener('dragleave', () => { panel.style.borderColor = ''; });
        panel.addEventListener('drop', (e) => {
          e.preventDefault(); panel.style.borderColor = '';
          const file = e.dataTransfer?.files?.[0];
          if (file) uploadFile(file, { autoInsert: true });
        });

        async function copyText(text, btn) {
          try {
            if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
            else {
              const ta = document.createElement('textarea');
              ta.value = text; ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
              document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
            }
            const old = btn.innerHTML;
            btn.classList.add('done');
            btn.innerHTML = '<i class="fas fa-check"></i> Copied';
            setTimeout(() => { btn.classList.remove('done'); btn.innerHTML = old; }, 1200);
          } catch (err) { (window.DSHUI ? DSHUI.toast('Copy failed: ' + err.message, 'err') : alert('Copy failed: ' + err.message)); }
        }
        copyUrlBtn.addEventListener('click', () => { if (currentUrl) copyText(currentUrl, copyUrlBtn); });
        copyHtmlBtn.addEventListener('click', () => { if (currentUrl) copyText(buildImgHtml(currentUrl), copyHtmlBtn); });
        widthEl.addEventListener('input', refreshFields);

        insertBtn.addEventListener('click', () => {
          if (!currentUrl) return;
          insertImageIntoStatement(currentUrl);
        });
        clearBtn.addEventListener('click', () => {
          currentUrl = ''; previewEl.src = ''; urlEl.value = ''; htmlEl.value = '';
          resultEl.style.display = 'none';
        });
      })();

      // ---- 提交（成功後返回上一頁） ----
      document.getElementById('editForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const name = document.getElementById('editName').value.trim();
        const statement = document.getElementById('editStatement').value.trim();
        const ans = document.getElementById('editAns').value.trim();
        const exact = document.getElementById('editExact').value.trim();
        const difficulty = parseFloat(document.getElementById('editDifficulty').value) || 0;
      // 八维：全部填好才提交，否则不带（后端会保留旧值）
      const dimInputs = Array.from(document.querySelectorAll('.dim-input'));
      const dims = {};
      let dimsComplete = dimInputs.length === 8;
      dimInputs.forEach(function (el) {
        const v = Number(el.value);
        if (!Number.isFinite(v) || v < 1 || v > 9) { dimsComplete = false; return; }
        dims[el.dataset.dim] = Math.round(v);
      });
        const tags = document.getElementById('editTags').value.split(',').map(t => t.trim()).filter(t => t);
        const isPublic = document.getElementById('editPublic').checked;
        const logic = document.getElementById('editLogic').value.trim();
        const FS = document.getElementById('editFS').checked;
        const allowScript = document.getElementById('editAllowScript').checked;
        const hints = [...document.querySelectorAll('#hintsEditor .hint-row')]
          .map((row, i) => ({
            id: row.dataset.hid || ('h' + (i + 1)),
            content: row.querySelector('.hint-content-input').value.trim(),
            price: Number(row.querySelector('.hint-price-input').value) || 0,
          }))
          .filter((h) => h.content);
        const updatePayload = {
          id: problemId, name, statement, ans, exact, difficulty, tags, public: isPublic, logic, FS, hints, allowScript, ...(dimsComplete ? { dimensions: dims } : {})
        };
        // Only send the author when the admin explicitly changed it.
        const postbyField = document.getElementById('editPostby');
        const originalPostby = String(problem.postby || problem.pb || '').trim();
        if (postbyField) {
          const nextPostby = postbyField.value.trim();
          if (nextPostby !== originalPostby) updatePayload.postby = nextPostby;
        }
        try {
          const result = await apiCall('/api/problem?action=adminProblems', 'PUT', updatePayload);
          const msgEl = document.getElementById('message');
          msgEl.textContent = result.message;
          msgEl.style.color = result.success ? '#2e7d32' : 'var(--danger)';
          if (result.success) {
            // 保存成功 → 返回上一頁
            setTimeout(() => {
              if (window.history.length > 1) {
                history.back();
              } else {
                window.location.href = '/admin/problems';
              }
            }, 500);
          }
        } catch (err) {
          document.getElementById('message').textContent = 'Error updating problem.';
        }
      });

      // ---- 刪除 ----
      // ---- 整题重判：把这道题的每一次提交都重新跑一遍判分 ----
      document.getElementById('rejudgeAllBtn').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        const ok = confirm(
          'Rejudge EVERY submission on ' + problemId + '?\n\n' +
          'Text, steps and image submissions will all be sent back through grading. ' +
          'Image submissions are graded by the vision model, so this can take a while and costs tokens.'
        );
        if (!ok) return;

        const original = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-circle-notch fa-spin"></i> Rejudging…';
        const msgEl = document.getElementById('message');
        if (msgEl) { msgEl.textContent = 'Starting…'; msgEl.style.color = 'var(--text-secondary)'; }

        try {
          const res = await apiCall('/api/problem?action=adminRejudgeAll', 'POST', { id: problemId });
          if (msgEl) {
            msgEl.textContent = res.message || ('Rejudged ' + (res.done || 0) + ' submission(s).');
            msgEl.style.color = res.success ? '#2e7d32' : 'var(--danger)';
          }
          if (res.failed) {
            console.warn('[rejudge-all] failures:', res.failed);
          }
        } catch (err) {
          if (msgEl) { msgEl.textContent = 'Rejudge failed: ' + err.message; msgEl.style.color = 'var(--danger)'; }
        } finally {
          btn.disabled = false;
          btn.innerHTML = original;
        }
      });

      document.getElementById('deleteProblemBtn').addEventListener('click', async () => {
        if (!confirm(`Are you sure you want to delete problem "${problemId}"? This cannot be undone.`)) return;
        try {
          const result = await apiCall('/api/problem?action=adminProblems', 'DELETE', { id: problemId });
          const msgEl = document.getElementById('message');
          msgEl.textContent = result.message;
          msgEl.style.color = result.success ? '#2e7d32' : 'var(--danger)';
          if (result.success) {
            setTimeout(() => { window.location.href = '/admin/problems'; }, 1500);
          }
        } catch (err) {
          document.getElementById('message').textContent = 'Error deleting problem.';
        }
      });
    }
        // ═══════════════ 試卷答案批量編輯 ═══════════════
    async function renderPaperAnswersTable(tagHtml, total) {
      // 找到 statement 那個 .form-group
      const stmtTextarea = document.getElementById('editStatement');
      if (!stmtTextarea) return;
      const stmtGroup = stmtTextarea.closest('.form-group');

      const prefix = problemId.slice(0, -2);
      const lastId = prefix + String(total).padStart(2, '0');

      const wrap = document.createElement('div');
      wrap.id = 'paperAnswersWrap';
      wrap.style.cssText = 'margin:1rem 0; border:1px solid var(--border-color); border-radius:8px; padding:1rem; background:var(--card-bg);';
      wrap.innerHTML = `
        <div style="display:flex;align-items:center;gap:.6rem;margin-bottom:.8rem;flex-wrap:wrap;">
          <i class="fas fa-file-pen" style="color:var(--accent);"></i>
          <strong>Paper Answers (${total} questions)</strong>
          <span style="color:var(--text-secondary);font-size:.82rem;">
            <code>${escapeHtml(prefix)}01</code> ~ <code>${escapeHtml(lastId)}</code>
          </span>
          <span style="flex:1;"></span>
          <button type="button" class="btn btn-primary btn-sm" id="paperSaveBtn" style="padding:.35rem 1rem;">
            <i class="fas fa-save"></i> Save All
          </button>
        </div>
        <div id="paperTableBody">
          <div style="text-align:center;padding:1rem;color:var(--text-secondary);">
            <i class="fas fa-spinner fa-spin"></i> Loading sub-problems...
          </div>
        </div>
        <div id="paperTableMsg" style="margin-top:.5rem;font-size:.85rem;min-height:1.2em;"></div>
      `;

      // 插在 statement .form-group 之後
      stmtGroup.parentNode.insertBefore(wrap, stmtGroup.nextSibling);

      try {
        const res = await apiCall(
          `/api/problem?action=adminPaperQuestions&paperId=${encodeURIComponent(problemId)}`
        );
        if (!res.success) throw new Error(res.message || 'Load failed');
        renderPaperTable(res.questions || [], prefix);
      } catch (err) {
        document.getElementById('paperTableBody').innerHTML =
          `<div style="color:var(--danger);padding:1rem;">Error: ${escapeHtml(err.message)}</div>`;
      }
    }

    function renderPaperTable(questions, prefix) {
      const body = document.getElementById('paperTableBody');
      if (!questions.length) {
        body.innerHTML = '<div style="color:var(--text-secondary);padding:1rem;">No questions.</div>';
        return;
      }

      const inputStyle = `width:100%;padding:4px 8px;border:1px solid var(--border-color);border-radius:4px;font-family:Consolas,monospace;font-size:.85rem;background:var(--card-bg);color:var(--text-primary);outline:none;`;
      const numStyle = `width:72px;padding:4px 6px;border:1px solid var(--border-color);border-radius:4px;font-family:Consolas,monospace;font-size:.85rem;text-align:center;background:var(--card-bg);color:var(--text-primary);outline:none;`;

      const rows = questions.map(q => {
        const shortId = q.id.slice(-2);
        return `
          <tr data-qid="${escapeHtml(q.id)}" style="border-bottom:1px solid var(--border-color);">
            <td style="padding:6px 8px;text-align:center;font-family:Consolas,monospace;font-weight:700;color:var(--accent);width:40px;">
              ${escapeHtml(shortId)}
            </td>
            <td style="padding:6px 8px;font-family:Consolas,monospace;font-size:.78rem;color:var(--text-secondary);width:90px;">
              ${escapeHtml(q.id)}
            </td>
            <td style="padding:6px 8px;">
              <input type="text" class="paper-ans-input" data-qid="${escapeHtml(q.id)}"
                     value="${escapeHtml(q.ans || '')}" style="${inputStyle}" placeholder="answer">
            </td>
            <td style="padding:6px 8px;width:90px;">
              <input type="number" step="0.01" class="paper-diff-input" data-qid="${escapeHtml(q.id)}"
                     value="${q.difficulty ?? 5}" style="${numStyle}">
            </td>
            <td style="padding:6px 8px;text-align:center;width:60px;">
              <input type="checkbox" class="paper-public-input" data-qid="${escapeHtml(q.id)}"
                     ${q.public ? 'checked' : ''}>
            </td>
            <td style="padding:6px 8px;text-align:center;width:60px;">
              <span class="paper-exists-badge ${q.exists ? 'ok' : 'new'}"
                    style="font-size:.7rem;font-weight:700;padding:2px 7px;border-radius:8px;">
                ${q.exists ? 'edit' : 'new'}
              </span>
            </td>
          </tr>
        `;
      }).join('');

      body.innerHTML = `
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;">
          <thead>
            <tr style="border-bottom:2px solid var(--border-color);background:rgba(0,0,0,.02);">
              <th style="padding:7px 8px;text-align:center;font-size:.72rem;text-transform:uppercase;letter-spacing:.4px;color:var(--text-secondary);">#</th>
              <th style="padding:7px 8px;text-align:left;font-size:.72rem;text-transform:uppercase;letter-spacing:.4px;color:var(--text-secondary);">ID</th>
              <th style="padding:7px 8px;text-align:left;font-size:.72rem;text-transform:uppercase;letter-spacing:.4px;color:var(--text-secondary);">Answer</th>
              <th style="padding:7px 8px;text-align:left;font-size:.72rem;text-transform:uppercase;letter-spacing:.4px;color:var(--text-secondary);">Diff</th>
              <th style="padding:7px 8px;text-align:center;font-size:.72rem;text-transform:uppercase;letter-spacing:.4px;color:var(--text-secondary);">Public</th>
              <th style="padding:7px 8px;text-align:center;font-size:.72rem;text-transform:uppercase;letter-spacing:.4px;color:var(--text-secondary);">Status</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <div style="margin-top:.6rem;font-size:.78rem;color:var(--text-secondary);">
          <i class="fas fa-info-circle"></i>
          「<b>new</b>」表示此子題尚未建立；按 Save All 會一併建立。
        </div>
        <style>
          .paper-exists-badge.ok  { background:rgba(74,144,217,.15); color:#2a6cb0; }
          .paper-exists-badge.new { background:rgba(255,193,7,.2);  color:#b28500; }
          [data-theme="dark"] .paper-exists-badge.ok  { color:#8ec3ff; }
          [data-theme="dark"] .paper-exists-badge.new { color:#ffd54f; }
          .paper-ans-input:focus, .paper-diff-input:focus {
            border-color: var(--accent);
            box-shadow: 0 0 0 3px rgba(74,144,217,.15);
          }
        </style>
      `;

      // 綁定 Save All
      document.getElementById('paperSaveBtn').addEventListener('click', async () => {
        const btn = document.getElementById('paperSaveBtn');
        const msg = document.getElementById('paperTableMsg');
        if (btn.disabled) return;

        btn.disabled = true;
        const oldHtml = btn.innerHTML;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving...';
        msg.textContent = '';

        const list = Array.from(document.querySelectorAll('#paperTableBody tbody tr')).map(tr => {
          const qid = tr.dataset.qid;
          const ans = tr.querySelector('.paper-ans-input').value;
          const difficulty = parseFloat(tr.querySelector('.paper-diff-input').value) || 0;
          const isPublic = tr.querySelector('.paper-public-input').checked;
          return { id: qid, ans, difficulty, public: isPublic };
        });

        try {
          const res = await apiCall('/api/problem?action=adminPaperQuestions', 'PUT', {
            paperId: problemId,
            questions: list,
          });

          if (res.success) {
            msg.style.color = '#2e7d32';
            msg.textContent = `✓ Saved — ${res.created} created, ${res.updated} updated` +
              (res.errors && res.errors.length ? `, ${res.errors.length} errors` : '');

            // 更新 badge：new → edit
            document.querySelectorAll('#paperTableBody tbody tr').forEach(tr => {
              const badge = tr.querySelector('.paper-exists-badge');
              if (badge && badge.classList.contains('new')) {
                badge.classList.remove('new');
                badge.classList.add('ok');
                badge.textContent = 'edit';
              }
            });
          } else {
            msg.style.color = 'var(--danger)';
            msg.textContent = '✗ ' + (res.message || 'Save failed');
          }
        } catch (err) {
          msg.style.color = 'var(--danger)';
          msg.textContent = '✗ ' + err.message;
        } finally {
          btn.disabled = false;
          btn.innerHTML = oldHtml;
          setTimeout(() => { msg.textContent = ''; }, 6000);
        }
      });
    }
    (async function init() {
      const data = await loadProblemAndDiscussions();
      if (!data) {
        mainContainer.innerHTML = '<div class="error-msg">Problem not found.</div>';
        return;
      }
      renderForm(data.problem, data.discussions);
    })();

    // ── Auto：让模型给这道题重新定难度 ──
    // 只回填输入框，不直接保存 —— 管理员看过理由再按保存，
    // 免得模型一次误判把线上难度改掉。
    // ── Exact answer：填了就把 Answer 实时算出来 ──
    // 用 mathjs 在前端求值，避免每敲一个字符就发一次请求。CDN 是 defer，
    // 所以首次加载时轮询等它就绪；算不出来就把输入框标红，不动 Answer。
    (function setupExact() {
      // 表单是 renderForm() 之后才注入的，而这个 IIFE 在 init() 的 await 之后
      // 立刻执行 —— 此刻 #editExact 还不存在。所以用事件委托 + 轮询等待，
      // 不依赖元素已经就位。
      var timer = null;

      function hasUppercaseESymbol(node) {
        var found = false;
        if (!node || typeof node.traverse !== 'function') return false;
        node.traverse(function (n) {
          if (n && n.type === 'SymbolNode' && n.name === 'E') found = true;
        });
        return found;
      }

      function compute() {
        var exactEl = document.getElementById('editExact');
        var ansEl = document.getElementById('editAns');
        var noteEl = document.getElementById('editExactNote');
        if (!exactEl || !ansEl) return;

        var raw = String(exactEl.value || '').trim();
        exactEl.classList.remove('exact-bad');
        if (noteEl) noteEl.textContent = '';
        if (!raw) return;
        if (!window.math || typeof window.math.parse !== 'function') return;

        try {
          var node = window.math.parse(raw);
          if (hasUppercaseESymbol(node)) throw new Error('uppercase E is not evaluated');
          var v = node.evaluate();
          var n = Number(v);
          if (!Number.isFinite(n)) throw new Error('not a finite number');
          ansEl.value = String(n);
          ansEl.dataset.fromExact = '1';
          if (noteEl) noteEl.textContent = '  →  ' + n;
        } catch (e) {
          exactEl.classList.add('exact-bad');
          if (noteEl) noteEl.textContent = '  cannot evaluate: ' + (e && e.message ? e.message.slice(0, 60) : 'parse error');
        }
      }

      document.addEventListener('input', function (e) {
        if (!e.target || e.target.id !== 'editExact') return;
        clearTimeout(timer);
        timer = setTimeout(compute, 250);
      });

      // 初次加载：等表单出现 + mathjs 就绪，然后用已有的 exact 重算一次
      var tries = 0;
      var wait = setInterval(function () {
        var el = document.getElementById('editExact');
        if (el && String(el.value || '').trim() && window.math) {
          clearInterval(wait);
          compute();
          return;
        }
        if (++tries > 40) clearInterval(wait);
      }, 250);
    })();

    // 思维链手风琴：收起时只留一行，内部自动滚到最新
    document.addEventListener('click', function (e) {
      const head = e.target && e.target.closest ? e.target.closest('#dtHead') : null;
      if (!head) return;
      const wrap = document.getElementById('dtWrap');
      const bodyEl = document.getElementById('dtBody');
      const peek = document.getElementById('dtPeek');
      const open = !wrap.classList.contains('open');
      wrap.classList.toggle('open', open);
      if (bodyEl) {
        bodyEl.hidden = !open;
        if (open) bodyEl.scrollTop = bodyEl.scrollHeight;
      }
      if (peek) peek.style.display = open ? 'none' : '';
    });

    document.addEventListener('click', async function (e) {
      const btn = e.target && e.target.closest ? e.target.closest('#autoDifficultyBtn') : null;
      if (!btn) return;
      e.preventDefault();
      if (btn.disabled) return;

      const input = document.getElementById('editDifficulty');
      const note = document.getElementById('autoDifficultyNote');
      const oldHtml = btn.innerHTML;

      btn.disabled = true;
      btn.innerHTML = '<i class="fas fa-spinner fa-pulse"></i> Estimating…';
      if (note) { note.textContent = ''; note.style.color = 'var(--text-secondary)'; }

      // ── 流式：思维链实时显示，结果在 done 帧里 ──
      const wrap = document.getElementById('dtWrap');
      const peek = document.getElementById('dtPeek');
      const bodyEl = document.getElementById('dtBody');
      // 一次评估的思考链能到八万多字符、上千帧。每帧都 textContent = 全文
      // 会让主线程喘不过气，这里只留最后 300 行，并按帧合并刷新。
      const MAX_LINES = 300;
      const lines = [];
      let pending = '';
      let scheduled = false;

      function flush() {
        scheduled = false;
        if (!pending) return;
        const parts = pending.split('\n');
        if (parts.length === 1) {
          if (lines.length) lines[lines.length - 1] += parts[0];
          else lines.push(parts[0]);
        } else {
          if (lines.length) lines[lines.length - 1] += parts[0];
          for (let i = 1; i < parts.length; i++) lines.push(parts[i]);
        }
        pending = '';
        if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
        const txt = lines.join('\n');
        if (bodyEl) {
          const atBottom = bodyEl.scrollHeight - bodyEl.scrollTop - bodyEl.clientHeight < 40;
          bodyEl.textContent = txt;
          if (atBottom) bodyEl.scrollTop = bodyEl.scrollHeight;
        }
        if (peek) {
          peek.textContent = lines.length ? lines[lines.length - 1] : '';
          peek.scrollTop = peek.scrollHeight;
        }
      }

      function pushReasoning(text) {
        pending += text;
        if (!scheduled) { scheduled = true; requestAnimationFrame(flush); }
      }

      if (wrap) { wrap.hidden = false; wrap.classList.remove('open'); }
      if (peek) peek.textContent = '';
      if (bodyEl) { bodyEl.textContent = ''; bodyEl.hidden = true; }

      try {
        // ── 异步任务：先 start 拿 taskId，再每 4 秒轮询，超过 3 分钟可终止 ──
        pushReasoning('Waiting...\n');
        const startResp = await fetch('/api/admin-difficulty', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() },
          body: JSON.stringify({ action: 'start', problemId }),
        });
        const startData = await startResp.json().catch(function () { return {}; });
        if (!startResp.ok || !startData.taskId) {
          throw new Error(startData.message || ('Cannot start task (' + startResp.status + ')'));
        }

        const taskId = startData.taskId;
        const t0 = Date.now();
        let warnedLong = false;
        while (true) {
          await new Promise(function (r) { setTimeout(r, 4000); });

          const pollResp = await fetch('/api/admin-difficulty', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() },
            body: JSON.stringify({ action: 'poll', taskId: taskId }),
          });
          const pd = await pollResp.json().catch(function () { return {}; });
          if (!pollResp.ok || pd.code === 'TASK_NOT_FOUND') {
            throw new Error(pd.message || 'Task expired');
          }

          const waited = Math.round((Date.now() - t0) / 1000);
          if (pd.status === 'running' || pd.status === 'cancelling') {
            pushReasoning('Waiting... ' + waited + 's\n');
          }

          if (pd.status === 'done') {
            result = {
              success: true,
              difficulty: pd.difficulty,
              band: pd.band,
              dimensions: pd.dimensions,
              rationale: pd.reason,
              previous: pd.previous,
              charged: pd.charged || 0,
              tokens: pd.tokens,
            };
            break;
          }
          if (pd.status === 'cancelled') throw new Error('Task cancelled');
          if (pd.status === 'error') throw new Error(pd.error || 'Estimation failed');

          if (!warnedLong && waited > 180) {
            warnedLong = true;
            if (window.confirm('AI has been running for over 3 minutes. Terminate it?')) {
              await fetch('/api/admin-difficulty', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + getToken() },
                body: JSON.stringify({ action: 'terminate', taskId: taskId }),
              }).catch(function () {});
              pushReasoning('Terminating...\n');
            }
          }
        }

        if (!result) throw new Error('Stream ended without a result');
        if (!result.success) throw new Error(result.message || 'Estimation failed');

        if (input && result.difficulty !== null) input.value = Number(result.difficulty).toFixed(2);

        // 八维自动填入，等用户确认
        if (result.dimensions) {
          ['I','P','K','S','C','E','N','T'].forEach(function (k) {
            var cell = document.querySelector('.dim-input[data-dim="' + k + '"]');
            if (cell && result.dimensions[k] !== undefined && result.dimensions[k] !== null) {
              cell.value = result.dimensions[k];
              cell.disabled = false;
            }
          });
          var gridEl = document.getElementById('dimsGrid');
          if (gridEl) gridEl.hidden = false;
          var hintEl = document.getElementById('dimHint');
          if (hintEl) hintEl.textContent = 'AI filled the dimensions — adjust then press CALCULATE to confirm';
        }
        if (note) {
          note.style.color = 'var(--text-secondary)';
          const band = result.band ? '[' + result.band + '] ' : '';
          const dimsTxt = result.dimensions
            ? '  (' + ['I','P','K','S','C','E','N','T'].map(function (k) { return k + result.dimensions[k]; }).join(' ') + ')'
            : '';
          note.textContent = band + (result.rationale || '') + dimsTxt
            + (result.charged ? '  ·  −' + result.charged + ' tokens' : '');
        }
        flush();
        if (!lines.length && wrap) wrap.hidden = true;
      } catch (err) {
        if (note) { note.style.color = 'var(--danger)'; note.textContent = err.message || 'Estimation failed'; }
      } finally {
        btn.disabled = false;
        btn.innerHTML = oldHtml;
      }
    });
  
