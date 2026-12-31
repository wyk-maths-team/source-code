// assets/js/contest-problem-picker.js —— 普通竞赛创建/编辑页共用的题目搜索选择器
// 参考 Virtual Contest 管理页：搜索题库、点 Add 加入、可上下移动/移除。
// 只做结构与 UI，不对答案/题目是否“可用”做任何校验或警告。
(function () {
  'use strict';
  if (window.MojContestProblems) return;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[m];
    });
  }

  function normalizeProblem(p) {
    if (typeof p === 'string' || typeof p === 'number') {
      return { problemId: String(p), evalType: 'numeric', name: '' };
    }
    if (p && typeof p === 'object') {
      return {
        problemId: String(p.problemId || p.id || ''),
        evalType: String(p.evalType || 'numeric') === 'image_model' ? 'image_model' : 'numeric',
        name: p.name || '',
      };
    }
    return { problemId: '', evalType: 'numeric', name: '' };
  }

  async function requestJSON(url) {
    if (typeof apiCall === 'function') return apiCall(url);
    var res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json' },
      cache: 'no-store',
    });
    var data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok || !data || data.success === false) {
      throw new Error((data && data.message) || ('HTTP ' + res.status));
    }
    return data;
  }

  function mount(root, opts) {
    if (!root) return null;
    opts = opts || {};
    var problems = (Array.isArray(opts.problems) ? opts.problems : [])
      .map(normalizeProblem)
      .filter(function (p) { return p.problemId; });
    var allowEvalType = opts.allowEvalType !== false;
    var searchUrl = opts.searchUrl || '/api/contests?action=adminSearchProblems';
    var onChange = typeof opts.onChange === 'function' ? opts.onChange : function () {};
    var results = [];

    root.innerHTML =
      '<div class="cpp">' +
        '<div class="cpp-search-row">' +
          '<input type="text" class="cpp-search-input" placeholder="Search problems by id or name…" autocomplete="off" spellcheck="false">' +
          '<button type="button" class="cpp-btn primary cpp-search-btn">Search</button>' +
        '</div>' +
        '<div class="cpp-results"></div>' +
        '<div class="cpp-selected-head"><span>Selected problems</span><span class="cpp-muted cpp-count"></span></div>' +
        '<div class="cpp-selected"></div>' +
      '</div>';

    var input = root.querySelector('.cpp-search-input');
    var searchBtn = root.querySelector('.cpp-search-btn');
    var resultsEl = root.querySelector('.cpp-results');
    var selectedEl = root.querySelector('.cpp-selected');
    var countEl = root.querySelector('.cpp-count');

    function commit() { onChange(getProblems()); }

    function getProblems() {
      return problems.map(function (p) {
        return { problemId: p.problemId, evalType: p.evalType, name: p.name || '' };
      });
    }

    function renderResults() {
      if (!results.length) {
        resultsEl.innerHTML = '<div class="cpp-muted">No matching problems.</div>';
        return;
      }
      resultsEl.innerHTML = results.map(function (p) {
        var added = problems.some(function (x) { return x.problemId === p.problemId; });
        return '<div class="cpp-item">' +
          '<span class="grow"><strong>' + esc(p.problemId) + '</strong>' + (p.name ? ' ' + esc(p.name) : '') + '</span>' +
          (p.difficulty ? '<span class="cpp-muted">diff ' + esc(p.difficulty) + '</span>' : '') +
          '<button type="button" class="cpp-btn" data-add="' + esc(p.problemId) + '" data-name="' + esc(p.name || '') + '"' +
            (added ? ' disabled' : '') + '>' + (added ? 'Added' : 'Add') + '</button>' +
          '</div>';
      }).join('');
      resultsEl.querySelectorAll('button[data-add]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var pid = btn.getAttribute('data-add');
          if (problems.some(function (x) { return x.problemId === pid; })) return;
          problems.push({ problemId: pid, evalType: 'numeric', name: btn.getAttribute('data-name') || '' });
          renderSelected();
          renderResults();
          commit();
        });
      });
    }

    function renderSelected() {
      countEl.textContent = problems.length + ' selected';
      if (!problems.length) {
        selectedEl.innerHTML = '<div class="cpp-muted">No problems selected.</div>';
        return;
      }
      selectedEl.innerHTML = problems.map(function (p, i) {
        var evalSelect = '';
        if (allowEvalType) {
          evalSelect = '<select class="cpp-select" data-eval="' + i + '" aria-label="Answer type">' +
            '<option value="numeric"' + (p.evalType !== 'image_model' ? ' selected' : '') + '>Numeric</option>' +
            '<option value="image_model"' + (p.evalType === 'image_model' ? ' selected' : '') + '>Photo</option>' +
            '</select>';
        }
        return '<div class="cpp-item" data-index="' + i + '">' +
          '<span class="cpp-muted">#' + (i + 1) + '</span>' +
          '<span class="grow"><strong>' + esc(p.problemId) + '</strong>' + (p.name ? ' ' + esc(p.name) : '') + '</span>' +
          evalSelect +
          '<button type="button" class="cpp-btn" data-move="-1"' + (i === 0 ? ' disabled' : '') + '>↑</button>' +
          '<button type="button" class="cpp-btn" data-move="1"' + (i === problems.length - 1 ? ' disabled' : '') + '>↓</button>' +
          '<button type="button" class="cpp-btn danger" data-remove="' + i + '">Remove</button>' +
        '</div>';
      }).join('');
      selectedEl.querySelectorAll('select[data-eval]').forEach(function (sel) {
        sel.addEventListener('change', function () {
          var idx = Number(sel.getAttribute('data-eval'));
          if (problems[idx]) {
            problems[idx].evalType = sel.value === 'image_model' ? 'image_model' : 'numeric';
            commit();
          }
        });
      });
      selectedEl.querySelectorAll('button[data-move]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var dir = Number(btn.getAttribute('data-move'));
          var item = btn.closest('[data-index]');
          if (!item) return;
          var rowIdx = Number(item.getAttribute('data-index'));
          var ni = rowIdx + dir;
          if (ni < 0 || ni >= problems.length) return;
          var tmp = problems[rowIdx];
          problems[rowIdx] = problems[ni];
          problems[ni] = tmp;
          renderSelected();
          commit();
        });
      });
      selectedEl.querySelectorAll('button[data-remove]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var idx = Number(btn.getAttribute('data-remove'));
          problems.splice(idx, 1);
          renderSelected();
          renderResults();
          commit();
        });
      });
    }

    async function search() {
      var q = input.value.trim();
      searchBtn.disabled = true;
      try {
        var data = await requestJSON(searchUrl + '&q=' + encodeURIComponent(q));
        results = (data.problems || []).map(function (p) {
          return { problemId: String(p.problemId), name: p.name || '', difficulty: Number(p.difficulty) || 0 };
        });
        renderResults();
      } catch (e) {
        resultsEl.innerHTML = '<div class="cpp-muted">' + esc(e && e.message ? e.message : 'Search failed') + '</div>';
      } finally {
        searchBtn.disabled = false;
      }
    }

    searchBtn.addEventListener('click', search);
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') { ev.preventDefault(); search(); }
    });

    renderSelected();
    renderResults();

    return {
      getProblems: getProblems,
      setProblems: function (list) {
        problems = (Array.isArray(list) ? list : []).map(normalizeProblem).filter(function (p) { return p.problemId; });
        renderSelected();
        renderResults();
        commit();
      },
    };
  }

  window.MojContestProblems = { mount: mount };
})();
