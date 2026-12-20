if (!isLoggedIn()) window.location.href = '/index.html';
(function () {
  const s = localStorage.getItem('fontSize') || '14';
  document.documentElement.style.fontSize = s + 'px';
})();

const parts = window.location.pathname.split('/');
const subid = parts[parts.length - 2];
const container = document.getElementById('mainContent');

function escapeHtml(s) { return ((window.DSHUI && window.DSHUI.esc) || function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m]; }); })(s); }

// 后端只给原始状态值，解析统一走 SubStatus
function computeStatus(sub) {
  var raw = sub && sub.status;
  if (window.SubStatus) {
    return { text: window.SubStatus.label(raw), cls: window.SubStatus.cls(raw) };
  }
  return { text: 'Pending', cls: 'status-pending' };
}

const SCRAMBLE_LENGTH = 32;
const SCRAMBLE_CHARS = '░▒▓';
let scrambleTimer = null;

// 由 loadDetail 从后端返回值填充：
//   CAN_REPORT —— 不是本人提交、且提交者不是 root（后端也会再挡一次）
//   IS_ADMIN   —— 当前登录者是 admin 或 root
let CAN_REPORT = false;
let IS_ADMIN = false;

function randomScramble() {
  let s = '';
  for (let i = 0; i < SCRAMBLE_LENGTH; i++) s += SCRAMBLE_CHARS.charAt(Math.floor(Math.random() * SCRAMBLE_CHARS.length));
  return s;
}

function startScramble() {
  const els = document.querySelectorAll('.scramble-text');
  if (!els.length) return;
  if (scrambleTimer) clearInterval(scrambleTimer);
  els.forEach(el => { el.textContent = randomScramble(); });
  scrambleTimer = setInterval(() => {
    const nodes = document.querySelectorAll('.scramble-text');
    if (!nodes.length) { clearInterval(scrambleTimer); scrambleTimer = null; return; }
    nodes.forEach(el => { el.textContent = randomScramble(); });
  }, 20);
}

function hiddenScrambleHtml(label) {
  return `<span class="hidden-scramble" title="${escapeHtml(label)}"><i class="fas fa-lock"></i> <span class="scramble-text">${randomScramble()}</span> <i class="fas fa-eye-slash"></i></span>`;
}

function renderDetail(sub, problemName, attempts) {
  const status = computeStatus(sub);
  const submitTime = new Date(sub.timestamp);
  const submitTimeStr = submitTime.toLocaleString('zh-HK', { timeZone: 'Asia/Hong_Kong' });
  const judgeTime = sub.markedAt ? new Date(sub.markedAt) : submitTime;
  let diffSec = Math.max(Math.floor((judgeTime - submitTime) / 1000), 0);
  if (sub.judgingMs) diffSec = Math.max(diffSec, Math.floor(sub.judgingMs / 1000));
  const timeStr = diffSec < 60 ? `${diffSec} seconds` : `${Math.floor(diffSec / 60)} min ${diffSec % 60} sec`;

  let answerHtml;
  if (sub.type === 'image' && sub.image) answerHtml = `<img src="${escapeHtml(imgUrl(sub.image, 'view'))}" class="answer-image" alt="Submission image">`;
  else if (sub.answerHidden) answerHtml = `<div class="answer-text answer-hidden">${hiddenScrambleHtml('Answer hidden')}</div>`;
  else {
    // 学生常交整份 .tex 源文件，先剥掉 documentclass / begin{document} 这些壳，
    // 再交给 KaTeX；普通答案原样通过。
    const rawAnswer = escapeHtml(String(sub.answer || 'No answer recorded'));
    const shown = (window.LatexDoc && window.LatexDoc.convert) ? window.LatexDoc.convert(rawAnswer) : rawAnswer;
    answerHtml = `<div class="answer-text answer-value"><strong>Answer:</strong> ${shown}</div>`;
  }

  let commentHtml;
  if (sub.commentHidden) commentHtml = hiddenScrambleHtml('Comment hidden');
  else if (sub.comment) {
    const rawComment = escapeHtml(sub.comment);
    const conv = (window.LatexDoc && window.LatexDoc.convert) ? window.LatexDoc.convert(rawComment) : rawComment;
    // convert() 会把 LaTeX 文档里的 \\ 变成 <br>，普通评语仍需把真实换行转过去
    commentHtml = conv.indexOf('<br>') === -1 ? conv.replace(/\n/g, '<br>') : conv;
  }
  else commentHtml = '<span class="no-comment">No comment yet.</span>';

  return `<div class="detail-container" id="detailRoot">
    <div class="submission-header">
      <div class="submission-title">
        <h2>Submission <span class="sub-hash">#${escapeHtml(sub.subid)}</span></h2>
        <span class="badge ${status.cls}">${escapeHtml(status.text)}</span>
      </div>
      <div class="sub-actions">
        ${IS_ADMIN ? `<button class="sub-action sub-action--danger" onclick="flagSubmission('red', '${escapeHtml(sub.username)}', '${escapeHtml(sub.problemId)}')" title="Mark this submission as a red-card violation. Score and comment are kept."><i class="fas fa-flag"></i> Red Flag</button>` : ''}
        ${IS_ADMIN ? `<button class="sub-action sub-action--amber" onclick="flagSubmission('yellow', '${escapeHtml(sub.username)}', '${escapeHtml(sub.problemId)}')" title="Mark this submission as a yellow-card violation. Score and comment are kept."><i class="fas fa-flag"></i> Yellow Flag</button>` : ''}
        ${CAN_REPORT ? `<button class="sub-action sub-action--violet" onclick="reportSubmission('${escapeHtml(sub.subid)}')" title="Report this submission"><i class="fas fa-flag"></i> Report</button>` : ''}
        ${IS_ADMIN ? `<button class="sub-action sub-action--success" onclick="rejudgeSubmission('${escapeHtml(sub.subid)}', this)" title="Run this submission through its grader again"><i class="fas fa-rotate"></i> Rejudge</button>` : ''}
        ${IS_ADMIN ? `<button class="sub-action sub-action--icon" aria-label="Delete submission" onclick="deleteSubmission('${escapeHtml(sub.subid)}')" title="Delete this submission"><i class="fas fa-trash"></i></button>` : ''}
      </div>
    </div>
    <div class="meta-row">
      <div class="meta-item"><strong>User:</strong> <a href="/users/${encodeURIComponent(sub.username)}">${escapeHtml(sub.username)}</a></div>
      <div class="meta-item"><strong>Problem:</strong> <a href="/problems/${encodeURIComponent(sub.problemId)}">${escapeHtml(sub.problemId)} - ${escapeHtml(problemName)}</a></div>
      <div class="meta-item"><strong>Submitted:</strong> ${escapeHtml(submitTimeStr)}</div>
      <div class="meta-item"><strong>Judging time:</strong> ${escapeHtml(timeStr)}</div>
      ${sub.tokenUsage > 0 ? `<div class="meta-item" style="color:#4a90d9; font-weight:bold;"><i class="fas fa-microchip"></i> AI Cost: ${sub.tokenUsage} tokens ${sub.usedModel ? `<span style="font-size:12px; opacity:0.7;">(${escapeHtml(sub.usedModel)})</span>` : ''}</div>` : ''}
    </div>
    <div class="attempts-info"><strong>Total attempts on this problem:</strong> ${attempts}</div>
    <div id="answerPlaceholder">${answerHtml}</div>
    <div class="comment-box">
      <h3>Teacher's Comment</h3>
      ${IS_ADMIN
        ? `<div class="admin-edit-row" id="adminEditRow">
             <label class="ae-label">Score</label>
             <input type="number" id="adminScore" min="0" max="100" step="1" class="ae-score"
               value="${window.SubStatus ? window.SubStatus.parse(sub.status).score : ''}">
             <label class="ae-label">Comment</label>
             <textarea id="adminComment" class="ae-comment" rows="2"
               placeholder="Feedback for the student">${escapeHtml(sub.comment || '')}</textarea>
             <button type="button" class="ae-save" id="adminSaveBtn">Save</button>
           </div>`
        : ''}
      <p id="commentText">${commentHtml}</p>
    </div>
    <a href="javascript:history.back()" class="back-link">← Back to submissions</a>
  </div>`;
}

async function loadDetail() {
  container.innerHTML = '<div class="detail-container" style="text-align:center;padding:2rem;"><span class="spinner"></span> Loading...</div>';
  try {
    const data = await apiCall(`/api/submissions?action=detail&subid=${encodeURIComponent(subid)}`);
    if (!data.success) throw new Error(data.message || 'Failed to load');
    // Same targeted local shield as the submission list: active, uncleared map questions
    // cannot be inspected through a detail URL either. Completed/locked questions are unaffected.
    const viewer = (typeof getCurrentUser === 'function' && getCurrentUser()) || {};
    if (window.MojMapAnswerLock && data.submission && window.MojMapAnswerLock.isProblemLocked(viewer.username, data.submission.problemId, window.localStorage)) {
      container.innerHTML = '<div class="detail-container error-msg">Submission not found or access denied.</div>';
      return;
    }
    // 权限标志由后端决定，前端只负责渲染
    CAN_REPORT = !!data.canReport;
    IS_ADMIN = !!data.isAdmin;
    container.innerHTML = renderDetail(data.submission, data.problemName, data.attempts);

    // 管理员：改完分数/评语直接存，走同一条 adminMark 接口
    const saveBtn = document.getElementById('adminSaveBtn');
    if (saveBtn) {
      saveBtn.addEventListener('click', async () => {
        const scoreEl = document.getElementById('adminScore');
        const commentEl = document.getElementById('adminComment');
        const score = Math.max(0, Math.min(100, Math.round(Number(scoreEl.value))));
        if (!Number.isFinite(score)) return;
        const original = saveBtn.textContent;
        saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
        try {
          const res = await apiCall('/api/admin?action=markSubmit', 'PUT', {
            subid: subid, score, comment: commentEl.value,
          });
          if (!res.success) throw new Error(res.message || 'Save failed');
          if (window.DSHUI && DSHUI.toast) DSHUI.toast('Saved', 'ok');
          // 重新拉一次，让徽章和评语都跟着变
          setTimeout(() => location.reload(), 400);
        } catch (e) {
          if (window.DSHUI && DSHUI.toast) DSHUI.toast(e.message, 'err');
        } finally {
          saveBtn.disabled = false; saveBtn.textContent = original;
        }
      });
    }
    startScramble();

    //  修复并确认 LaTeX 渲染
    if (typeof renderMathInElement !== 'undefined') {
      renderMathInElement(container, {
        delimiters: [
          { left: '$$',  right: '$$',  display: true  },
          { left: '\\[', right: '\\]', display: true  }, // 增加 \[ \]
          { left: '\\(', right: '\\)', display: false },
          { left: '$',   right: '$',   display: false },
        ],
        throwOnError: false,
        errorColor: '#cc0000',
        ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code', 'option']
      });
    }
  } catch (err) {
    console.error(err);
    container.innerHTML = '<div class="detail-container error-msg">Submission not found or access denied.</div>';
  }
}

window.addEventListener('beforeunload', () => { if (scrambleTimer) clearInterval(scrambleTimer); });

window.flagSubmission = async (flagType, targetUsername, problemId) => {
  const isRed = flagType === 'red';
  const warn = isRed
    ? `Issue a RED card to ${targetUsername}?\n\nThis marks the submission as a violation, clears their progress on this problem, and bans the account for 24 hours.`
    : `Issue a YELLOW card to ${targetUsername}?\n\nThis marks the submission as a violation and clears their progress on this problem. You will be taken to the message page next.`;
  if (!confirm(warn)) return;
  try {
    const res = await apiCall('/api/submissions?action=flag', 'POST', { subid, flagType });
    if (!res.success) throw new Error(res.message || 'Failed to flag');

    // 红牌：已经自动封号，不必再发消息
    if (isRed) {
      alert(`${targetUsername} has been banned for 24 hours (using excessive AI).`);
      return;
    }

    // 黄牌：跳转到发消息页，文案已经预填好
    const urlParams = new URLSearchParams({ username: targetUsername, problemid: problemId, subid: subid, flag: flagType });
    window.location.href = `/admin/send-message?${urlParams.toString()}`;
  } catch (e) { alert(e.message); }
};

// 举报这条提交。后端会再挡一次「不能举报自己 / 不能举报 root」。
window.reportSubmission = async (targetSubid) => {
  const reason = prompt('Why are you reporting this submission?\n(e.g. judge seems wrong, answer leaked, suspicious content)');
  if (reason === null) return;                       // 取消
  try {
    const res = await apiCall('/api/submissions?action=report', 'POST', {
      subid: targetSubid || subid,
      reason: String(reason).slice(0, 1000),
    });
    if (!res.success) throw new Error(res.message || 'Failed to report');
    if (window.DSHUI && DSHUI.toast) DSHUI.toast('Report submitted', 'ok');
    else alert('Report submitted. Thank you!');
  } catch (e) {
    if (window.DSHUI && DSHUI.toast) DSHUI.toast(e.message, 'err');
    else alert(e.message);
  }
};

// 重新判一遍（管理员）。AI 提交不向学生收 token；文字提交按正常判分并补发应得的奖励。
window.rejudgeSubmission = async (targetSubid, btn) => {
  if (!confirm('Run this submission through its grader again?\nAI submissions are not charged; if it turns out correct, the user gets the reward they should have had.')) return;
  const old = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Judging…'; }
  try {
    const res = await apiCall('/api/submissions?action=rejudge', 'POST', { subid: targetSubid || subid });
    if (!res.success) throw new Error(res.message || 'Rejudge failed');
    if (window.DSHUI && DSHUI.toast) {
      DSHUI.toast('Rejudged: ' + res.previousScore + ' → ' + res.score +
        (res.rewarded ? '  (+' + res.rewarded + ' tokens)' : ''), 'ok');
    }
    setTimeout(() => window.location.reload(), 700);
  } catch (e) {
    if (window.DSHUI && DSHUI.toast) DSHUI.toast(e.message, 'err');
    else alert(e.message);
    if (btn) { btn.disabled = false; btn.innerHTML = old; }
  }
};

// 删除这条提交（管理员）。后端同时会把该用户在这题的状态重算。
window.deleteSubmission = async (targetSubid) => {
  if (!confirm('Delete this submission permanently?\nThis cannot be undone.')) return;
  try {
    const res = await apiCall('/api/submissions?action=delete', 'POST', { subid: targetSubid || subid });
    if (!res.success) throw new Error(res.message || 'Failed to delete');
    if (window.DSHUI && DSHUI.toast) DSHUI.toast('Submission deleted', 'ok');
    setTimeout(() => { window.location.href = '/submissions'; }, 600);
  } catch (e) {
    if (window.DSHUI && DSHUI.toast) DSHUI.toast(e.message, 'err');
    else alert(e.message);
  }
};

loadDetail();