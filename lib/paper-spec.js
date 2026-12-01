// lib/paper-spec.js —— 試卷結構、難度映射、出題 prompt 與校驗
//
// 結構參照 2025 HKDSE M2：
//   Section A : 若干題，由管理員勾選的範圍隨機抽，第一題固定「首原理」
//   Section B : 固定四題 —— 導數應用 / 積分 / 線性方程組 / 向量
//   最後四題必定複雜；前面三題不可是複雜
//
// 難度 0–4（管理員選）
//   0  A 部大半簡單題，B 部一題簡單題
//   1  A 部少量簡單題，B 部沒有簡單題
//   2  A 部沒有簡單題，B 部有一題半半超綱
//   3  A 部沒有簡單題，B 部三題半半超綱
//   4  A 部一題半半超綱，B 部全部半超綱
//
// 「半超綱」= 略超出 M2 大綱（遞推公式、一般化引理、參數討論），但題目必須自帶引導
// （(a) 先證一個引理），不可以要求考生自己發明。

export const MIN_QUESTIONS = 5;
export const MAX_QUESTIONS = 20;
export const LOCKED_COUNT = 13;     // 全選範圍時鎖死

export const TOPICS = [
  { id: 'first-principles', label: 'Differentiation from first principles', section: 'A' },
  { id: 'binomial', label: 'Binomial theorem', section: 'A' },
  { id: 'induction', label: 'Mathematical induction', section: 'A' },
  { id: 'trigonometry', label: 'Trigonometric identities and equations', section: 'A' },
  { id: 'integration-technique', label: 'Techniques of integration (substitution / by parts)', section: 'A' },
  { id: 'definite-integral', label: 'Definite integrals and their symmetry', section: 'A' },
  { id: 'area-volume', label: 'Areas and volumes of revolution', section: 'A' },
  { id: 'related-rates', label: 'Related rates and optimisation', section: 'A' },
  { id: 'rational-functions', label: 'Rational functions and curve sketching', section: 'A' },
  { id: 'matrices', label: 'Matrices (powers, inverse, similarity)', section: 'A' },
  { id: 'systems', label: 'Systems of linear equations', section: 'A' },
  { id: 'vectors', label: 'Vectors', section: 'A' },
  { id: 'modelling', label: 'Modelling and cross-topic problems', section: 'A' },
];

export const TOPIC_IDS = TOPICS.map((t) => t.id);

// B 部四個固定位置（題號在 planPaper 內按題數算出）
export const B_SLOTS = [
  {
    id: 'applications-diff',
    label: 'Applications of differentiation (curve turning points / tangents; the final part may ask for an area or a volume of revolution)',
    marks: [11, 14],
  },
  {
    id: 'integration',
    label: 'Indefinite and definite integration (substitution / by parts, and hence an area or a definite value)',
    marks: [11, 14],
  },
  { id: 'systems', label: 'Systems of linear equations with a parameter', marks: [10, 13] },
  { id: 'vectors', label: 'Vectors (dot / cross product, lines and planes)', marks: [10, 13] },
];

export const LEVELS = ['easy', 'normal', 'hard', 'beyond'];

export const LEVEL_NOTE = {
  easy: 'easy — one or two routine steps, 3 to 5 marks',
  normal: 'normal — combine two techniques, 5 to 7 marks',
  hard: 'hard — HKDSE level 5** ceiling: a construction step (lemma / symmetry / diagonalisation / parameter discussion) is required, 8 to 10 marks',
  beyond: 'beyond — slightly outside the M2 syllabus (reduction formula, generalised lemma, recursion), 9 to 12 marks, but the item MUST carry its own scaffolding in (a) / (b) so that a capable candidate can finish it',
};

// ────────────────────────────── 題型樣本（減少發散用） ──────────────────────────────
export const SAMPLE_ITEMS = [
  {
    level: 'easy',
    text: 'Let $f(x)=2x^{2}-3x$. Find $f\'(1)$ from first principles. (3 marks)',
  },
  {
    level: 'normal',
    text: 'It is given that $(1+ax)^{n}=1+10x+40x^{2}+\\text{terms involving higher powers of }x$, where $n$ is a positive integer. Find $a$ and $n$. (5 marks)',
  },
  {
    level: 'hard',
    text: 'Let $S_{n}=\\sum_{k=1}^{n}k\\,3^{k}$. Prove, by mathematical induction, that $S_{n}=\\dfrac{(2n-1)3^{n+1}+3}{4}$ for all positive integers $n$. (8 marks)',
  },
];

// ────────────────────────────── 參數正規化 ──────────────────────────────
export function normalizeRequest(body = {}) {
  const allSelected = Array.isArray(body.topics) && body.topics.length === 0;
  const topics = Array.isArray(body.topics)
    ? body.topics.map(String).filter((id) => TOPIC_IDS.includes(id))
    : [];

  const fullRange = topics.length === 0 || topics.length === TOPIC_IDS.length;
  const difficulty = clampInt(body.difficulty, 0, 4, 1);
  const divergence = clampInt(body.divergence, 0, 100, 50);
  const withExamples = body.withExamples !== false;

  let count = clampInt(body.count, MIN_QUESTIONS - 4, MAX_QUESTIONS, fullRange ? LOCKED_COUNT : 12);
  if (fullRange) count = LOCKED_COUNT;              // 全選即鎖死 13 題
  count = Math.max(MIN_QUESTIONS, Math.min(MAX_QUESTIONS, count));

  return {
    topics: fullRange ? TOPIC_IDS.slice() : topics,
    fullRange,
    count,
    difficulty,
    divergence,
    withExamples,
    paperCode: String(body.paperCode || '').trim() || null,
    set: String(body.set || '').trim() || null,
    year: clampInt(body.year, 2012, 2100, new Date().getFullYear()),
    allSelected,
  };
}

function clampInt(v, lo, hi, dflt) {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n)) return dflt;
  return Math.max(lo, Math.min(hi, n));
}

// ────────────────────────────── 難度 → 每題 level ──────────────────────────────
// 回傳 { aLevels: string[], bLevels: string[] }
function levelsFor(difficulty, nA, nB) {
  const fill = (n, level) => Array(n).fill(level);
  const mix = (n, base, k, top) => fill(n - k, base).concat(fill(k, top));

  const A = [];
  const B = [];

  switch (difficulty) {
    case 0: {
      const easyCount = Math.max(1, Math.ceil(nA * 0.6));
      A.push(...fill(easyCount, 'easy'), ...fill(nA - easyCount, 'normal'));
      B.push('easy', 'normal', 'normal', 'normal');
      break;
    }
    case 1: {
      const easyCount = Math.min(2, Math.max(0, nA - 4));
      A.push(...fill(easyCount, 'easy'), ...fill(nA - easyCount, 'normal'));
      B.push('normal', 'normal', 'hard', 'hard');
      break;
    }
    case 2: {
      A.push(...fill(nA, 'normal'));
      B.push('hard', 'hard', 'beyond', 'beyond');
      break;
    }
    case 3: {
      A.push(...fill(nA, 'normal'));
      B.push('hard', 'beyond', 'beyond', 'beyond');
      break;
    }
    case 4:
    default: {
      const beyondCount = Math.min(2, Math.max(1, Math.round(nA * 0.5) - 2));
      A.push(...mix(nA, 'normal', beyondCount, 'beyond'));
      B.push('beyond', 'beyond', 'beyond', 'beyond');
      break;
    }
  }

  // 第一題（首原理）永遠不超過 normal
  if (A.length && (A[0] === 'beyond' || A[0] === 'hard')) A[0] = 'normal';
  // 前三題不可是複雜
  for (let i = 0; i < Math.min(3, A.length); i++) {
    if (A[i] === 'beyond' || A[i] === 'hard') A[i] = 'normal';
  }

  return { aLevels: A.slice(0, nA), bLevels: B.slice(0, nB) };
}

// ────────────────────────────── 抽題計劃 ──────────────────────────────
export function planPaper(req) {
  const nB = B_SLOTS.length;
  const nA = Math.max(1, req.count - nB);

  const { aLevels, bLevels } = levelsFor(req.difficulty, nA, nB);

  // A 部：第一題固定首原理（若在範圍內），其餘從範圍隨機但不重複用盡
  const pool = req.topics.length ? req.topics.slice() : TOPIC_IDS.slice();
  const firstTopic = pool.includes('first-principles') ? 'first-principles' : pool[0];
  const rest = pool.filter((id) => id !== firstTopic);
  shuffle(rest);

  const plan = [];
  for (let i = 0; i < nA; i++) {
    const topicId = i === 0 ? firstTopic : rest[(i - 1) % Math.max(1, rest.length)];
    plan.push({
      no: String(i + 1),
      section: 'A',
      topicId,
      topic: topicLabel(topicId),
      level: aLevels[i] || 'normal',
    });
  }
  for (let i = 0; i < nB; i++) {
    const slot = B_SLOTS[i];
    plan.push({
      no: String(nA + i + 1),
      section: 'B',
      topicId: slot.id,
      topic: slot.label,
      level: bLevels[i] || 'hard',
      marks: slot.marks,
    });
  }

  return {
    meta: {
      count: plan.length,
      sectionA: nA,
      sectionB: nB,
      difficulty: req.difficulty,
      divergence: req.divergence,
      withExamples: req.withExamples,
      topics: req.topics,
      fullRange: req.fullRange,
      generatedAt: new Date().toISOString(),
      levels: plan.reduce((acc, q) => { acc[q.level] = (acc[q.level] || 0) + 1; return acc; }, {}),
    },
    plan,
  };
}

function topicLabel(id) {
  const t = TOPICS.find((x) => x.id === id);
  return t ? t.label : id;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
}

// ────────────────────────────── prompt ──────────────────────────────
const SYSTEM_BASE = `
You are a senior HKDSE Mathematics Extended Part Module 2 (Algebra and Calculus) examiner
who writes ORIGINAL paper items for a mock examination.

NON-NEGOTIABLE RULES
1. Reply with ONE valid JSON object and nothing else: no markdown fence, no commentary.
2. All question text is in English, exactly in the register of a real HKDSE M2 paper.
3. Every item is original. Never copy, translate or lightly reword a past HKDSE / HKCEE /
   HKALE item. Change context, numbers and structure so nothing is recognisable.
4. Stay inside the HKDSE M2 syllabus unless the item is explicitly marked "beyond"; a
   "beyond" item must hand the candidate the tool it needs (prove the lemma in (a), then use it).
5. LaTeX: wrap maths in $ ... $. Inside JSON strings escape every backslash as \\\\.
   Use \\dfrac, \\int, \\sum, \\vec, \\begin{pmatrix} ... \\end{pmatrix}, \\binom{n}{k}.
6. "statement" is an ARRAY of strings, one per printed line; sub-parts read "(a) ...", "(b) Hence ...".
   Marks never appear inside statement.
7. No answers, no hints, no solution outlines.
8. Keep the item self-contained: every symbol used must be defined in the item.

OUTPUT SHAPE
{"questions":[{"no":"1","topic":"...","marks":"6","extra":0,
 "statement":["Let $f(x)=...$.","(a) Find ... .","(b) Hence show that ... ."]}]}
`.trim();

const DIVERGENCE_NOTE = (d) => {
  if (d <= 15) {
    return 'DIVERGENCE 0–15: use the most standard textbook phrasing and structure. '
      + 'No story context, no cross-topic tricks; the item should look like a classic drill.';
  }
  if (d <= 45) {
    return 'DIVERGENCE 30–45: mostly conventional wording, but vary the numbers, the function '
      + 'forms and the order of sub-parts so that the item is not a template copy.';
  }
  if (d <= 75) {
    return 'DIVERGENCE 60–75: give most items a concrete context (geometry, a physical model, '
      + 'a cost or a rate), and let at least one item combine two syllabus topics.';
  }
  return 'DIVERGENCE 85–100: every item should live in an invented context, and several should '
    + 'cross topics (e.g. a matrix power feeding a recurrence, an integral symmetry feeding a '
    + 'volume, a vector configuration feeding a distance). Non-standard phrasing is welcome as '
    + 'long as the mathematics stays M2.';
};

function samplesBlock() {
  const rows = SAMPLE_ITEMS.map((s) => `- [${s.level}] ${s.text}`).join('\n');
  return `REFERENCE ITEMS — for difficulty calibration only. Do NOT copy, reuse or paraphrase them.

${rows}
`;
}

/**
 * 產生一批題目的 user prompt。
 * items: [{no, section, topic, level, marks?}]
 */
export function buildBatchPrompt(items, req) {
  const list = items.map((it) => {
    const marks = it.marks ? `${it.marks[0]}–${it.marks[1]}` : 'as appropriate for the level';
    return `Q${it.no} | Section ${it.section} | topic: ${it.topic} | level: ${it.level} `
      + `(${LEVEL_NOTE[it.level].split('—')[0].trim()}) | marks: ${marks}`;
  }).join('\n');

  const tail = req.withExamples ? '\n' + samplesBlock() : '';

  return `PAPER SETTINGS
Total questions in the paper: ${req.count} (Section A: ${req.count - B_SLOTS.length}, Section B: ${B_SLOTS.length}).
Difficulty setting: ${req.difficulty} / 4. Divergence setting: ${req.divergence} / 100.
${DIVERGENCE_NOTE(req.divergence)}
${tail}
WRITE EXACTLY THESE ${items.length} ITEMS, IN THIS ORDER
${list}

Section A items are short (one or two parts). Section B items are long (three or four parts,
(a)–(d), building on each other, with at least one "Hence" step).
Set "extra" to 1 for every Section B item and 0 for Section A items.

Return JSON only, in the shape given.`;
}

export function systemPrompt() {
  return SYSTEM_BASE;
}

// ────────────────────────────── 解析與校驗 ──────────────────────────────
export function parseModelJson(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('no JSON object in reply');
  s = s.slice(a, b + 1);
  try {
    return JSON.parse(s);
  } catch {
    return JSON.parse(s.replace(/\\(?!["\\/bfnrtu])/g, '\\\\'));
  }
}

/** 檢查一行 LaTeX 的 $ 是否配對 */
function dollarsBalanced(line) {
  let n = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '$' && line[i - 1] !== '\\') n++;
  }
  return n % 2 === 0;
}

export function validateQuestion(q) {
  const problems = [];
  if (!q || typeof q !== 'object') return ['not an object'];
  if (!q.no) problems.push('missing no');
  const stmt = Array.isArray(q.statement) ? q.statement : null;
  if (!stmt || !stmt.length) problems.push('statement must be a non-empty array');
  else {
    stmt.forEach((line, i) => {
      if (typeof line !== 'string' || !line.trim()) problems.push(`statement[${i}] empty`);
      else if (!dollarsBalanced(line)) problems.push(`statement[${i}] unbalanced $`);
    });
  }
  const m = Number(q.marks);
  if (!Number.isFinite(m) || m < 1 || m > 20) problems.push('bad marks');
  return problems;
}

export function validatePaper(questions, plan) {
  const problems = [];
  if (!Array.isArray(questions) || !questions.length) return ['no questions returned'];
  if (questions.length !== plan.length) {
    problems.push(`expected ${plan.length} questions, got ${questions.length}`);
  }
  const seen = new Set();
  for (const q of questions) {
    const key = String(q.no);
    if (seen.has(key)) problems.push(`duplicate no ${key}`);
    seen.add(key);
    for (const p of validateQuestion(q)) problems.push(`Q${q.no}: ${p}`);
  }
  const total = questions.reduce((s, q) => s + (Number(q.marks) || 0), 0);
  if (total < 40 || total > 180) problems.push(`total marks out of range (${total})`);
  return problems;
}
