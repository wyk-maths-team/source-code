// lib/solution-html.js —— 把解答（marking scheme）排成 PDF 用的 HTML
//
// 版式照香港學校 marking scheme：
//   題號. 題幹全文                                        (N marks)
//   ┌────────────────────────────┬──────┬────────────────┐
//   │ 分步解答                    │ 分數 │ 備註            │
//   └────────────────────────────┴──────┴────────────────┘
//
// 用瀏覽器列印自動分頁（tr 不跨頁），不需要 JS 分頁引擎。
import { loadKatex, normalizeMath } from './paper-html.js';

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 把一行文字裡的 $...$ 切成 [text|math] 片段 */
function splitMath(line) {
  const out = [];
  const re = /\$([^$]+)\$/g;
  let last = 0;
  let m;
  const s = String(line || '');
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ t: 'text', v: s.slice(last, m.index) });
    out.push({ t: 'math', v: m[1] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ t: 'text', v: s.slice(last) });
  return out;
}

function inline(line) {
  const parts = splitMath(normalizeMath(String(line || '')));
  return parts.map((p) => {
    if (p.t === 'text') return esc(p.v);
    return `<span class="tex" data-tex="${esc(p.v)}"></span>`;
  }).join('');
}

const CSS = String.raw`
@page { size: A4; margin: 18mm 15mm 16mm 15mm; }
* { box-sizing: border-box; }
body {
  margin: 0; color: #000; background: #fff;
  font-family: "Times New Roman", "Nimbus Roman", serif;
  font-size: 11pt; line-height: 1.42;
}
.ms-head { text-align: center; margin-bottom: 10mm; }
.ms-head h1 { font-size: 14pt; margin: 0 0 2mm; letter-spacing: .5px; }
.ms-head .sub { font-size: 10pt; }
.ms-head .rule { border-top: 1.2pt solid #000; margin: 4mm 0 0; }

.q-block { margin: 0 0 9mm; break-inside: auto; }
.q-line { display: flex; align-items: baseline; gap: 6px; margin-bottom: 2mm; }
.q-no { font-weight: bold; min-width: 22px; }
.q-text { flex: 1; }
.q-marks { white-space: nowrap; font-size: 10pt; }

table.ms {
  width: 100%; border-collapse: collapse; table-layout: fixed;
  margin: 0 0 2mm;
}
table.ms td {
  border: .8pt solid #000; padding: 2.2mm 2.6mm;
  vertical-align: top; font-size: 10.5pt;
}
td.c-body { width: 66%; }
td.c-mark { width: 10%; text-align: center; font-weight: 600; }
td.c-note { width: 24%; font-size: 9pt; line-height: 1.3; }
tr { break-inside: avoid; }
tr.part td.c-body { font-weight: 600; }
.subtotal td { border-top: 1.2pt solid #000; font-weight: 600; }
.ms-foot { margin-top: 3mm; font-size: 9pt; color: #333; }
.tex { display: inline-block; }
.katex { font-size: 1em; }
`;

const PAGE_JS = String.raw`
(function () {
  function renderAll() {
    if (typeof katex === 'undefined') { document.body.dataset.ready = '0'; return; }
    document.querySelectorAll('span.tex').forEach(function (el) {
      var tex = el.getAttribute('data-tex') || '';
      try {
        katex.render(tex, el, { throwOnError: false, displayMode: false, strict: 'ignore' });
      } catch (e) { el.textContent = tex; }
    });
    document.body.dataset.ready = '1';
  }
  if (document.readyState === 'complete') renderAll();
  else window.addEventListener('load', renderAll);
})();
`;

/**
 * @param {object} paper     題目卷 { meta, questions }
 * @param {Array}  solutions 每題的解答 [{ no, total, steps:[{t,m,n}] }]
 */
export function renderSolutionHTML(paper, solutions, opts = {}) {
  const { css, js } = loadKatex();
  const meta = (paper && paper.meta) || {};
  const byNo = new Map((paper && paper.questions || []).map((q) => [String(q.no), q]));
  const list = Array.isArray(solutions) ? solutions : [];

  const head = [
    '<div class="ms-head">',
    `  <h1>${esc(opts.title || 'MARKING SCHEME')}</h1>`,
    `  <div class="sub">${esc(meta.title || meta.code || 'HKDSE Mathematics Extended Part (M2)')}</div>`,
    `  <div class="sub">${esc(opts.subtitle || 'For markers\u2019 reference only')}</div>`,
    '  <div class="rule"></div>',
    '</div>',
  ].join('\n');

  const blocks = list.map((sol) => {
    const q = byNo.get(String(sol.no)) || { no: sol.no, marks: String(sol.total || ''), statement: [] };
    const qText = (q.statement || []).map((l) => `<div>${inline(l)}</div>`).join('');
    const rows = (sol.steps || []).map((st) => {
      const isPart = /^\(?[a-d]\)?(\s|$)/.test(st.t.trim()) && st.t.trim().length < 90;
      return `<tr${isPart ? ' class="part"' : ''}>`
        + `<td class="c-body">${inline(st.t)}</td>`
        + `<td class="c-mark">${esc(st.m || '')}</td>`
        + `<td class="c-note">${inline(st.n || '')}</td>`
        + '</tr>';
    }).join('\n');
    const total = Number(sol.total) || 0;
    return [
      '<div class="q-block">',
      '  <div class="q-line">',
      `    <div class="q-no">${esc(q.no)}.</div>`,
      `    <div class="q-text">${qText}</div>`,
      `    <div class="q-marks">(${esc(q.marks || total)} marks)</div>`,
      '  </div>',
      '  <table class="ms">',
      `    ${rows}`,
      '  </table>',
      `  <div class="ms-foot">Total: ${total} mark${total === 1 ? '' : 's'}</div>`,
      '</div>',
    ].join('\n');
  }).join('\n');

  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; font-src data:; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>${esc(opts.title || 'Marking Scheme')}</title>
<style>${css}</style>
<style>${CSS}</style>
</head>
<body>
${head}
${blocks}
<script>${js}</script>
<script>${PAGE_JS}</script>
</body></html>`;
}
