// lib/paper-html.js —— 把試卷 JSON 排成 A4 版式 HTML（版面與 DSE 卷一致）
//
// 依賴 KaTeX：node_modules/katex/dist（CSS/JS/字體以 base64 內嵌，離線可渲染）。
// Vercel 上請在 api/render-paper.js 的 config.includeFiles 指定 node_modules/katex/dist/**。

import fs from 'node:fs';
import path from 'node:path';

let KATEX_CACHE = null;

function katexDist() {
  if (process.env.KATEX_DIST) return process.env.KATEX_DIST;
  const candidates = [
    path.join(process.cwd(), 'node_modules', 'katex', 'dist'),
    path.join(process.cwd(), '..', 'node_modules', 'katex', 'dist'),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(path.join(c, 'katex.min.js'))) return c;
    } catch { /* ignore */ }
  }
  throw new Error('KaTeX not found — run `pnpm add katex` (or set KATEX_DIST)');
}

export function loadKatex() {
  if (KATEX_CACHE) return KATEX_CACHE;
  const dist = katexDist();
  const cssRaw = fs.readFileSync(path.join(dist, 'katex.min.css'), 'utf8');
  const css = cssRaw.replace(/url\((?:'|")?(fonts\/[^)'"]+?\.woff2)(?:'|")?\)/g, (m, rel) => {
    const p = path.join(dist, rel);
    if (!fs.existsSync(p)) return m;
    return `url(data:font/woff2;base64,${fs.readFileSync(p).toString('base64')})`;
  });
  const js = fs.readFileSync(path.join(dist, 'katex.min.js'), 'utf8');
  KATEX_CACHE = { css, js };
  return KATEX_CACHE;
}

// ────────────────────────────── 數學與轉義 ──────────────────────────────
// 掃出 `^{...}` / `_{...}` 的配平區間（支援任意層嵌套）
function findGroup(tex, openIdx) {
  let depth = 0;
  for (let j = openIdx; j < tex.length; j++) {
    if (tex[j] === '{') depth++;
    else if (tex[j] === '}') { depth--; if (depth === 0) return j; }
  }
  return -1;
}

/** 正文的 \frac 放大成 \dfrac；上下標內反過來把 \dfrac 降回 \frac 並加 \scriptstyle。
 *  （\dfrac 是「強制 display 級」，會蓋掉外層的 script 縮放，所以上下標內必須先降級。） */
function upgradeFrac(tex) {
  const saved = [];
  let out = '';
  for (let i = 0; i < tex.length; i++) {
    const ch = tex[i];
    if ((ch === '^' || ch === '_') && tex[i + 1] === '{') {
      const j = findGroup(tex, i + 1);
      if (j > 0) {
        const inner = tex.slice(i + 2, j);
        if (/\\(?:d?frac|tfrac)(?![a-zA-Z])/.test(inner)) {
          const small = inner.replace(/\\dfrac(?![a-zA-Z])/g, '\\frac')
            .replace(/\\tfrac(?![a-zA-Z])/g, '\\frac');
          saved.push(`${ch}{\\scriptstyle ${small}}`);
        } else {
          saved.push(tex.slice(i, j + 1));
        }
        out += `\u0000${saved.length - 1}\u0000`;
        i = j;
        continue;
      }
    }
    out += ch;
  }
  out = out.replace(/\\frac(?![a-zA-Z])/g, '\\dfrac').replace(/\\tfrac(?![a-zA-Z])/g, '\\dfrac');
  return out.replace(/\u0000(\d+)\u0000/g, (_, k) => saved[Number(k)]);
}

export function normalizeMath(s) {
  let t = String(s)
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, p) => `$$${p}$$`)
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, p) => `$${p}$`);
  return t.replace(/\$\$([\s\S]+?)\$\$/g, (_, p) => `$\\displaystyle ${p.trim()}$`);
}

/** 只把大運算符本身放大成 display 級：積分號變大，上下限仍留在右側（DSE 卷面寫法），
 *  也不會把整條公式抬成 displaystyle（那會連帶把上標裡的分式放大）。 */
function decorate(tex) {
  if (!tex) return tex;
  let t = upgradeFrac(tex);
  t = t.replace(/\\(int|iint|oint|sum|prod)(?![a-zA-Z])/g, (_, op) => `{\\displaystyle\\${op}}`);
  return t;
}

const esc = (s) => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/** 內嵌到 <script> 的 JSON：把可能提前關閉 script / 開啟註解的字符全部轉義。 */
function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

function clampPageCount(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(50, Math.floor(n)) : 0;
}

/** 題目附圖 src 白名單：http(s) 或光柵圖片的 base64 data URL。 */
function safeFigureSrc(src) {
  const s = String(src == null ? '' : src).trim();
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (u.protocol === 'http:' || u.protocol === 'https:') return s;
    } catch { /* fallthrough */ }
  }
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/]+={0,2}$/i.test(s)) return s;
  return '';
}

export function rich(text) {
  const src = normalizeMath(text);
  const out = [];
  const re = /\$\$([\s\S]+?)\$\$|\$([\s\S]+?)\$/g;
  let pos = 0;
  let m;
  while ((m = re.exec(src))) {
    out.push(esc(src.slice(pos, m.index)));
    const display = m[1] !== undefined;
    const raw = display ? m[1].trim() : m[2].trim();
    const tex = esc(display ? decorate(raw) : decorate(raw)).replace(/"/g, '&quot;');
    out.push(`<span class="tex"${display ? ' data-display="1"' : ''} data-tex="${tex}"></span>`);
    pos = m.index + m[0].length;
  }
  out.push(esc(src.slice(pos)));
  return out.join('');
}

// ────────────────────────────── 版式 ──────────────────────────────
const PAGE_CSS = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; }
body { font-family: "Times New Roman", "Nimbus Roman No9 L", "Liberation Serif", serif;
       font-size: 10.6pt; line-height: 1.5; color: #000;
       -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.page { position: relative; width: 210mm; height: 297mm; overflow: hidden;
        page-break-after: always; break-after: page; background: #fff; }
.page:last-child { page-break-after: auto; break-after: auto; }
.frame { position: absolute; left: 20mm; right: 20mm; top: 18mm; bottom: 20mm;
         border: 0.6pt solid #000; }
.content { position: absolute; left: 0; right: 0; top: 0; bottom: 0;
           padding: 8.5mm 10mm 8mm 9mm; overflow: hidden; }
.note-left, .note-right {
  position: absolute; writing-mode: vertical-rl; transform-origin: center center;
  font-size: 6.9pt; letter-spacing: 0.15pt; white-space: nowrap; color: #111;
  transform: translateY(-50%) rotate(180deg);
}
.note-left { left: 13.2mm; top: 50%; }
.note-right { right: 13.2mm; top: 50%; }
.footer { position: absolute; left: 20mm; right: 20mm; bottom: 8.5mm; height: 5mm; }
.footer .code { position: absolute; left: 0; bottom: 0; font-size: 8.6pt; letter-spacing: 0.2pt; }
.footer .pagenum { position: absolute; left: 50%; transform: translateX(-50%);
        bottom: -0.8mm; font-size: 10.5pt; }
.section-title { border: 0.6pt solid #000; padding: 2.2mm 3.5mm; margin: 0 0 4.5mm 0;
        font-weight: 700; }
.subhead { font-weight: 700; margin: 2mm 0 2mm 0; }
.para { margin: 0 0 4mm 0; }
.boxed { border: 0.6pt solid #000; padding: 2.6mm 3.4mm; margin: 0 0 5mm 0;
         font-size: 9.2pt; line-height: 1.75; }
.q { position: relative; margin: 0 0 5mm 0; }
.qbody { display: grid; grid-template-columns: 1fr auto; align-items: end; column-gap: 4mm; }
.qtext { padding-left: 8.5mm; text-indent: -8.5mm; text-align: left; }
.qno { display: inline-block; width: 8.5mm; text-indent: 0; }
.qmarks { white-space: nowrap; }
.fig { margin: 2.5mm 0 1mm 8mm; text-align: center; }
.fig { break-inside: avoid; }\n.fig img { display: block; margin: 0 auto; max-height: 72mm; width: auto; max-width: 100%; }
.figcap { font-size: 9pt; margin-top: 1mm; font-style: italic; }
.lines { margin: 1.5mm 0 0 8.5mm; }
.line { height: 8.6mm; border-bottom: 0.5pt dotted #3a3a3a; }
.centerline { text-align: center; font-weight: 700; margin: 0 0 2.5mm 0; letter-spacing: 0.6pt; }
.fml { width: 100%; border-collapse: collapse; margin: 0 0 5mm 0; font-size: 8.7pt;
       table-layout: fixed; border: 0.6pt solid #000; }
.fml td { border: none; padding: 2.2mm 2.4mm; vertical-align: middle; }
.fml td + td { border-left: 0.6pt solid #000; }
.cover { font-family: "Times New Roman", serif; }
.cover .cov-slash { position: absolute; left: 5.4mm; top: 57.8mm; width: 71mm; height: 0.85mm;
        background: #000; transform: rotate(-47.7deg); transform-origin: left center; }
.cover .cov-session { position: absolute; left: 5.8mm; top: 15.5mm; line-height: 1.35;
        font-family: Arial, Helvetica, sans-serif; font-size: 8.4pt; font-weight: 700;
        letter-spacing: 0.3pt; }
.cover .cov-rule { position: absolute; left: 117.6mm; top: 6mm; bottom: 6mm;
        width: 0; border-left: 0.6pt solid #000; }
.cover .cov-authority { position: absolute; left: 20mm; top: 45mm;
        font-family: Arial, Helvetica, sans-serif; font-size: 7.5pt; letter-spacing: 0.2pt; }
.cover .cov-diploma { position: absolute; left: 20mm; top: 49.5mm;
        font-family: Arial, Helvetica, sans-serif; font-size: 7.5pt; letter-spacing: 0.2pt; }
.cover .cov-title { position: absolute; left: 14mm; width: 100mm; top: 62mm; text-align: center;
        font-family: Arial, Helvetica, sans-serif; font-weight: 700; font-size: 13pt;
        line-height: 1.6; }
.cover .cov-time { position: absolute; left: 14mm; width: 100mm; top: 93mm; text-align: center;
        font-size: 9.6pt; }
.cover .cov-lang { position: absolute; left: 14mm; width: 100mm; top: 98mm; text-align: center;
        font-size: 9.6pt; }
.cover .cov-instr-h { position: absolute; left: 20mm; top: 106mm; font-weight: 700; font-size: 9.2pt; }
.cover .cov-instr { position: absolute; left: 20mm; width: 92mm; top: 111.5mm; font-size: 8.4pt;
        line-height: 1.42; }
.cover .cov-item { position: relative; padding-left: 9mm; margin-bottom: 2.4mm; text-align: justify; }
.cover .cov-n { position: absolute; left: 0; top: 0; }
.cover .cov-txt { display: block; }
.cover .cov-copyright { position: absolute; left: 20mm; bottom: 26mm; font-size: 8pt;
        line-height: 1.45; }
.cover .cov-bc-outer { position: absolute; left: 122mm; right: 12mm; top: 6mm; height: 31mm;
        border: 0.7pt solid #000; padding: 1.6mm; }
.cover .cov-bc-inner { width: 100%; height: 100%; border: 0.7pt solid #000; padding: 2.4mm;
        font-size: 9.6pt; }
.cover .cov-cand { position: absolute; left: 122mm; top: 46.5mm; height: 8.2mm;
        display: flex; align-items: stretch; }
.cover .cov-cand-l { border: 0.7pt solid #000; padding: 1.2mm 1.7mm; font-size: 8.2pt;
        display: flex; align-items: center; white-space: nowrap; }
.cover .cov-cell { width: 6.5mm; border: 0.7pt solid #000; border-left: none; }
.cover .cov-bars { position: absolute; right: 12mm; bottom: 23mm; width: 62mm; height: 11.5mm;
        background: repeating-linear-gradient(90deg,
            #000 0 0.30mm, #fff 0.30mm 0.62mm,
            #000 0.62mm 1.05mm, #fff 1.05mm 1.30mm,
            #000 1.30mm 1.48mm, #fff 1.48mm 2.05mm); }
.cover .cov-bars-num { position: absolute; right: 12mm; bottom: 18.5mm; width: 62mm;
        text-align: center; font-family: Arial, sans-serif; font-size: 8.4pt; letter-spacing: 1.5pt; }
.katex { white-space: nowrap; }
.qtext { overflow-wrap: break-word; }
`;

const PAGE_JS = `
(function () {
  var CODE = window.__PAPER_CODE__ || "";
  var HAS_COVER = window.__HAS_COVER__ || false;
  var source = document.getElementById('source');
  var host = document.getElementById('pages');

  function escHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function makePage(idx) {
    var sec = document.createElement('section');
    sec.className = 'page';
    sec.innerHTML =
      '<div class="frame"><div class="content"></div></div>' +
      '<div class="note-left">Answers written in the margins will not be marked.</div>' +
      '<div class="note-right">Answers written in the margins will not be marked.</div>' +
      '<div class="footer"><span class="code">' + escHtml(CODE) + '-' + idx + '</span>' +
        '<span class="pagenum">' + idx + '</span></div>';
    return sec;
  }

  document.querySelectorAll('span.tex').forEach(function (el) {
    try {
      katex.render(el.getAttribute('data-tex'), el, {
        throwOnError: false,
        displayMode: el.getAttribute('data-display') === '1',
        strict: false
      });
    } catch (e) { el.textContent = el.getAttribute('data-tex'); }
  });

  var blocks = Array.prototype.slice.call(source.children);
  var page = makePage(HAS_COVER ? 2 : 1);
  host.appendChild(page);
  var content = page.querySelector('.content');
  var padB = parseFloat(getComputedStyle(content).paddingBottom);
  var limit = content.getBoundingClientRect().bottom - padB;
  var LINE_H = 8.6 * 96 / 25.4;

  function newPage() {
    page = makePage(host.children.length + 1);
    host.appendChild(page);
    content = page.querySelector('.content');
    limit = content.getBoundingClientRect().bottom - padB;
    return content;
  }

  function fillLines(holder, lim) {
    var guard = 0;
    while (guard++ < 140) {
      var probe = document.createElement('div');
      probe.className = 'line';
      holder.appendChild(probe);
      if (probe.getBoundingClientRect().bottom > lim) {
        holder.removeChild(probe);
        break;
      }
    }
  }

  function blankPage() {
    var c = newPage();
    var p = c.closest('.page');
    if (p) { p.classList.add('blank'); }
    var h = document.createElement('div');
    h.className = 'lines';
    h.style.marginLeft = '0';
    c.appendChild(h);
    fillLines(h, limit);
  }

  blocks.forEach(function (b) {
    if (!b.classList.contains('q')) {
      content.appendChild(b);
      if (b.getBoundingClientRect().bottom > limit + 0.5) {
        content.removeChild(b);
        newPage().appendChild(b);
      }
      return;
    }
    content.appendChild(b);
    var qb = b.querySelector('.qbody');
    if (qb.getBoundingClientRect().bottom + 3 * LINE_H > limit) {
      content.removeChild(b);
      newPage().appendChild(b);
      qb = b.querySelector('.qbody');
    }
    var box = b.querySelector('.lines');
    if (b.getAttribute('data-lines') === null) { fillLines(box, limit); }
    var extraN = parseInt(b.getAttribute('data-extra') || '0', 10);
    for (var i = 0; i < extraN; i++) { blankPage(); }
  });

  var extraTail = Math.min(50, Math.max(0, parseInt(window.__EXTRA_PAGES__ || 0, 10) || 0));
  for (var k = 0; k < extraTail; k++) { blankPage(); }

  document.body.setAttribute('data-ready', '1');
})();
`;

// ────────────────────────────── 公式表（DSE M2） ──────────────────────────────
const FORMULA_LEFT = [
  '$\\sin(A\\pm B)=\\sin A\\cos B\\pm\\cos A\\sin B$',
  '$\\cos(A\\pm B)=\\cos A\\cos B\\mp\\sin A\\sin B$',
  '$\\tan(A\\pm B)=\\dfrac{\\tan A\\pm\\tan B}{1\\mp\\tan A\\tan B}$',
  '$2\\sin A\\cos B=\\sin(A+B)+\\sin(A-B)$',
  '$2\\cos A\\cos B=\\cos(A+B)+\\cos(A-B)$',
  '$2\\sin A\\sin B=\\cos(A-B)-\\cos(A+B)$',
];
const FORMULA_RIGHT = [
  '$\\sin A+\\sin B=2\\sin\\dfrac{A+B}{2}\\cos\\dfrac{A-B}{2}$',
  '$\\sin A-\\sin B=2\\cos\\dfrac{A+B}{2}\\sin\\dfrac{A-B}{2}$',
  '$\\cos A+\\cos B=2\\cos\\dfrac{A+B}{2}\\cos\\dfrac{A-B}{2}$',
  '$\\cos A-\\cos B=-2\\sin\\dfrac{A+B}{2}\\sin\\dfrac{A-B}{2}$',
];

function fmlHTML() {
  let rows = '';
  const n = Math.max(FORMULA_LEFT.length, FORMULA_RIGHT.length);
  for (let i = 0; i < n; i++) {
    rows += `<tr><td>${FORMULA_LEFT[i] ? rich(FORMULA_LEFT[i]) : ''}</td>`
      + `<td>${FORMULA_RIGHT[i] ? rich(FORMULA_RIGHT[i]) : ''}</td></tr>`;
  }
  return `<table class="fml">${rows}</table>`;
}

// ────────────────────────────── 封面 / 題目 ──────────────────────────────
const INSTRUCTIONS = [
  'After the announcement of the start of the examination, you should first write your Candidate Number in the space provided on Page 1 and stick barcode labels in the spaces provided on Pages 1, 3, 5, 7, 9, 11 and 13.',
  'This paper consists of TWO sections, A and B.',
  'Attempt ALL questions in this paper. Write your answers in the spaces provided in this Question-Answer Book. Do not write in the margins. Answers written in the margins will not be marked.',
  'Unless otherwise specified, all working must be clearly shown.',
  'Unless otherwise specified, numerical answers must be exact.',
  'The diagrams in this paper are not necessarily drawn to scale.',
  'No extra time will be given to candidates for sticking on the barcode labels or filling in the question number boxes after the \u2018Time is up\u2019 announcement.',
];

function coverHTML(meta) {
  const instr = Array.isArray(meta.instructions) && meta.instructions.length
    ? meta.instructions
    : INSTRUCTIONS;
  const items = instr.map((t, i) =>
    `<div class="cov-item"><span class="cov-n">(${i + 1})</span>`
    + `<span class="cov-txt">${esc(t)}</span></div>`).join('');
  const cells = '<span class="cov-cell"></span>'.repeat(8);
  const session = [meta.session1, 'MATH EP', 'M2', meta.set].filter(Boolean)
    .map((s) => esc(s)).join('<br/>');
  return `<section class="page cover">
  <div class="cov-slash"></div>
  <div class="cov-session">${session}</div>
  <div class="cov-rule"></div>
  <div class="cov-authority">${esc(meta.authority)}</div>
  <div class="cov-diploma">${esc(meta.diploma)}</div>
  <div class="cov-title">${meta.coverTitle
    ? esc(meta.coverTitle).replace(/\n/g, '<br/>')
    : 'MATHEMATICS&nbsp;&nbsp;Extended Part<br/>Module 2 (Algebra and Calculus)<br/>Question-Answer Book'}</div>
  <div class="cov-time">${esc(meta.duration || '8:30 am \u2013 11:00 am (2\u00bd hours)')}</div>
  <div class="cov-lang">${esc(meta.language || 'This paper must be answered in English')}</div>
  <div class="cov-instr-h">INSTRUCTIONS</div>
  <div class="cov-instr">${items}</div>
  <div class="cov-copyright">${meta.copyright
    ? esc(String(meta.copyright))
    : `WYK Maths Team<br/>All Rights Reserved ${esc(String(meta.year))}`}</div>
  <div class="cov-bc-outer"><div class="cov-bc-inner">Please stick the barcode label here.</div></div>
  <div class="cov-cand"><span class="cov-cand-l">Candidate Number</span>${cells}</div>
  <div class="cov-bars"></div>
  <div class="cov-bars-num">* A 0 3 2 E 0 0 1 *</div>
  <div class="footer"><span class="code">${esc(meta.code)}-1</span><span class="pagenum">1</span></div>
</section>`;
}

/** 題目附圖：q.figures = [{ src, w?, h?, caption? }]，src 可為 data: URL 或檔案路徑 */
function figuresHTML(q) {
  const figs = Array.isArray(q.figures) ? q.figures.filter((f) => f && f.src) : [];
  if (!figs.length) return '';
  return figs.map((f) => {
    const src = safeFigureSrc(f.src);
    if (!src) return '';
    const w = Number(f.w);
    const style = Number.isFinite(w) && w > 0 ? ` style="width:${Math.min(w, 2000)}px;max-width:100%"` : ' style="max-width:100%"';
    const cap = f.caption ? `<div class="figcap">${esc(f.caption)}</div>` : '';
    return `<div class="fig"><img src="${esc(src)}"${style} alt=""/>${cap}</div>`;
  }).join('');
}

function questionHTML(q) {
  const lines = Array.isArray(q.statement) ? q.statement : [String(q.statement || '')];
  const stmt = lines.map(rich).join('<br/>');
  const extra = clampPageCount(q.extra);
  const marks = q.marks ? `<span class="qmarks">(${esc(q.marks)} marks)</span>` : '';
  return `<div class="q" data-extra="${extra}">`
    + `<div class="qbody"><div class="qtext"><span class="qno">${esc(q.no)}.</span>${stmt}`
    + `${figuresHTML(q)}</div>${marks}</div>`
    + `<div class="lines"></div></div>`;
}

// ────────────────────────────── 對外接口 ──────────────────────────────
/**
 * @param {{meta:object, questions:Array}} paper
 * @param {{withCover?:boolean, withFormulas?:boolean}} [opts]
 * @returns {string} 完整 HTML
 */
export function renderPaperHTML(paper, opts = {}) {
  const { css: katexCss, js: katexJs } = loadKatex();
  const meta = paper.meta || {};
  const questions = Array.isArray(paper.questions) ? paper.questions : [];
  const withCover = opts.withCover !== false;
  const withFormulas = opts.withFormulas !== false;

  const year = meta.year || new Date().getFullYear();
  const code = meta.code || `${year}-DSE-MATH-EP(M2)`;
  const set = meta.set || '';

  // A/B 分界：依 meta.sectionA（若無則取有 marks 的 B 部推斷）
  const sectionA = Number.isFinite(meta.sectionA) ? meta.sectionA : questions.length;
  const aQuestions = questions.slice(0, sectionA);
  const bQuestions = questions.slice(sectionA);

  const body = [];
  if (withFormulas) {
    body.push('<div class="centerline">FORMULAS FOR REFERENCE</div>');
    body.push(fmlHTML());
  }
  if (aQuestions.length) {
    body.push('<div class="section-title">Section A</div>');
    body.push('<div class="para">Attempt ALL questions in Section A and Section B.</div>');
    body.push(...aQuestions.map(questionHTML));
  }
  if (bQuestions.length) {
    body.push('<div class="section-title">Section B</div>');
    body.push(...bQuestions.map(questionHTML));
  }

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"/>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: https:; style-src 'unsafe-inline'; font-src data:; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"/>
<title>${esc(meta.title || 'HKDSE M2 Paper')}</title>
<style>${katexCss}</style>
<style>${PAGE_CSS}</style>
</head><body>
<div id="source" style="display:none">
${body.join('\n')}
</div>
<div id="pages">${withCover ? coverHTML({
    session1: `${year}-DSE`,
    set,
    year,
    code,
    authority: meta.source || 'WYK Maths Team',
    copyright: meta.copyright || '',
    diploma: `${meta.exam || 'HONG KONG DIPLOMA OF SECONDARY EDUCATION EXAMINATION'} ${year}`,
  }) : ''}</div>
<script>${katexJs.replace(/<\/script/gi, '<\\/script')}</script>
<script>
window.__PAPER_CODE__ = ${jsonForScript(String(code))};
window.__HAS_COVER__ = ${withCover ? 'true' : 'false'};
window.__EXTRA_PAGES__ = ${clampPageCount(meta.extraPages)};
</script>
<script>${PAGE_JS}</script>
</body></html>`;
}
