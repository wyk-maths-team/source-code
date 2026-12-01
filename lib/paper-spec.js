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

// ────────────────────────────── 各主題典題（骨架；發散低時直接改數字） ──────────────────────────────
// 每個 topic 一道「模板題」。低發散 = 換數字/上下限；高發散 = 在此骨架上疊技巧。
export const EXEMPLARS = {
  'first-principles': String.raw`Let $f(x)=\dfrac{3x-1}{x+2}$. Find $f'(x)$ from first principles, and hence find the tangent to $y=f(x)$ at $x=0$.`,
  binomial: String.raw`In the expansion of $(2+x)(1-3x)^{n}$ in ascending powers of $x$, the coefficient of $x^{2}$ is $96$. Find $n$ and the coefficient of $x^{3}$.`,
  induction: String.raw`Let $S_{n}=\sum_{k=1}^{n}k\,3^{k}$. Prove by induction that $S_{n}=\dfrac{(2n-1)3^{n+1}+3}{4}$, then evaluate $S_{10}$.`,
  trigonometry: String.raw`Prove that $\cos 3x+\cos x=2\cos 2x\cos x$. Solve $\cos 3x+\cos x=k\cos x$ on $0\le x<2\pi$, and state the number of solutions in terms of $k$.`,
  'integration-technique': String.raw`Using integration by parts, find $\int x^{2}\ln x\,dx$, and hence evaluate $\int_{1}^{e}x^{2}\ln x\,dx$.`,
  'definite-integral': String.raw`By substituting $u=\dfrac{\pi}{4}-x$, show that $\int_{0}^{\pi/4}\ln(1+\tan x)\,dx=\int_{0}^{\pi/4}\ln\dfrac{2}{1+\tan x}\,dx$, and hence evaluate the integral.`,
  'area-volume': String.raw`The region bounded by $y=x^{2}$ and $y=ax$ is $R$. Find the area of $R$, and the volume generated when $R$ is revolved about the $x$-axis, in terms of $a$.`,
  'related-rates': String.raw`An inverted right circular cone has height $20$ cm and base radius $15$ cm; water enters at $9\pi$ cm$^{3}$/s. Find the rate of rise of the water level when the depth is $6$ cm.`,
  'rational-functions': String.raw`Let $f(x)=\dfrac{x^{2}+ax+a^{2}}{x-a}$, where $a>0$. Find both asymptotes and all turning points, and discuss the number of real roots of $f(x)=c$ in terms of $c$.`,
  matrices: String.raw`Let $M=\begin{pmatrix}0&-2\\1&3\end{pmatrix}$ and let $I$ be the $2\times2$ identity matrix. Show that $M^{2}=3M-2I$; prove by induction that $M^{n}=(2^{n}-1)M+(2-2^{n})I$; hence find $M^{10}$ and $M^{-1}$.`,
  systems: String.raw`Consider $x+y+z=1$, $x+2y+3z=4$, $x+4y+kz=m$. Find the value of $k$ that makes the coefficient matrix singular, then discuss the number of solutions in terms of $m$, and solve the system when the matrix is non-singular.`,
  vectors: String.raw`Let $\Pi_{a}: x+y+(a-1)z=a$ meet $\Pi_{1}: x-y+2z=1$ and $\Pi_{2}: 2x+y-z=3$ in a line $L$. Find a direction vector of $L$; find the value of $a$ for which $L\parallel\Pi_{a}$; find the shortest distance between $L$ and that plane.`,
  modelling: String.raw`$N(t)=\dfrac{36}{1+8e^{-kt}}$ with $N(0)=4$ (thousand) and $N(6)=18$. Find $k$ exactly, then $\dfrac{dN}{dt}$ and its value at $t=6$ giving the answer to three significant figures.`,
};

// ────────────────────────────── 半超綱示例（beyond 的參照，難度 2–4 時使用） ──────────────────────────────
// 全部自帶腳手架：(a) 先證/化簡，(b)(c) 才使用。這是 beyond 的標準形狀。
export const BEYOND_EXAMPLES = [
  {
    title: 'reduction formula hidden behind a substitution',
    text: String.raw`Let $I_{n}=\int_{0}^{1}x^{n}\sqrt{1-x^{2}}\,dx$ for $n\ge 0$.
(a) Prove that $I_{n}=\dfrac{n-1}{n+2}I_{n-2}$ for $n\ge 2$.  (b) Evaluate $I_{1}$ and $I_{3}$.
(c) Evaluate $\int_{\cos^{-1}((e-1)/2)}^{\pi/2}\dfrac{[\ln(2\cos x+1)]^{3}\sqrt{(1+\ln(2\cos x+1))(1-\ln(2\cos x+1))}}{2\cot x+\csc x}\,dx$.`,
  },
  {
    title: 'integration by parts against a reciprocal-power weight',
    text: String.raw`Let $I_{n}=\int_{1/\pi}^{2/\pi}\dfrac{\sin(1/x)}{x^{n}}\,dx$ for integers $n\ge 2$.
(a) By considering $\dfrac{1}{x^{n-2}}\cdot\dfrac{1}{x^{2}}=\dfrac{1}{x^{n}}$, prove that
$I_{n}=\pi^{n-2}-(n-2)\left(\dfrac{\pi}{2}\right)^{n-3}-(n-2)(n-3)\,I_{n-2}$.
(b) Write down $I_{2}$ and find $I_{4}$.  (c) Evaluate $\int_{1/\pi^{2}}^{4/\pi^{2}}\dfrac{\sin(1/\sqrt{x})}{x^{2}\sqrt{x}}\,dx$.`,
  },
  {
    title: 'binomial expansion driving a harmonic sum',
    text: String.raw`Let $H_{n}=\sum_{k=1}^{n}\dfrac{1}{k}$.
(a) Using the binomial theorem, show that $\dfrac{1-(1-x)^{n}}{x}=\sum_{k=1}^{n}C_{k}^{n}(-1)^{k-1}x^{k-1}$.
(b) By integrating (a), show that $\sum_{k=1}^{n}\dfrac{C_{k}^{n}(-1)^{k-1}}{k}=H_{n}$.
(c) Show that $\int_{0}^{1}\dfrac{1-(1-x)^{n}}{x}\ln x\,dx=-\sum_{k=1}^{n}\dfrac{C_{k}^{n}(-1)^{k-1}}{k^{2}}$.`,
  },
];

// ────────────────────────────── 難度標尺：歷屆最難題的重量 ──────────────────────────────
// 不是題面，是「重量規格」。每條從 225 道 ≥11 分的真題（1979–2010 CE/AL + 各校 mock）提煉：
// 分值、問數、技巧骨架。禁止復用其中的引理、函數或小問順序 —— 只准對標重量。
export const CALIBRATION_SET = [
  {
    key: 'first-principles',
    text: String.raw`12 marks, 3 parts: differentiate from first principles a function that first needs an
algebraic identity (rationalising a surd, or a tangent addition formula); then the tangent at a point;
then a limit that only exists after that identity.`,
  },
  {
    key: 'binomial',
    text: String.raw`12 marks, 2–3 parts: three expansions multiplied together, a coefficient compared across
all three, plus an integer condition used to reject a spurious root of the resulting quadratic.`,
  },
  {
    key: 'induction',
    text: String.raw`15 marks, 3–4 parts: an induction whose inductive step needs a product-to-sum identity
(or a binomial coefficient identity), then a finite sum evaluated by substituting a special angle so that
most terms collapse.`,
  },
  {
    key: 'trigonometry',
    text: String.raw`16 marks, 3 parts: a rational–trigonometric curve; find the intercepts and the intervals of
increase/decrease, then prove that its maximum and minimum values are exact integers (or exact surds).`,
  },
  {
    key: 'integration-technique',
    text: String.raw`20 marks, 3 parts: a substitution integral with a surd denominator, then implicit
differentiation carried to the second derivative, then an identity deduced from the two.`,
  },
  {
    key: 'definite-integral',
    text: String.raw`20 marks, 3 parts: prove a general symmetry lemma by substitution, use it to force the
integral of x·f(x) down to a constant multiple of the integral of f, and finish with an exact value
(the kind involving π and a logarithm).`,
  },
  {
    key: 'area-volume',
    text: String.raw`16 marks, 3 parts: a solid assembled from two joined pieces (a pyramid on a cuboid, or a
cup revolved from an arc and a segment); express the capacity in ONE variable, optimise it, then a
related rate at the optimum.`,
  },
  {
    key: 'related-rates',
    text: String.raw`16 marks, 3–4 parts: a rod leaning over a rail and a wall, two lengths coupled through a
right triangle; find the rate when one length is given, then find the configuration that optimises a
third quantity, then compare two rates.`,
  },
  {
    key: 'rational-functions',
    text: String.raw`15–16 marks, 4 parts: a rational curve with a repeated linear factor; first and second
derivatives in factorised form, a sign table for each, relative extrema, points of inflexion, and a
sketch that must show the asymptotes.`,
  },
  {
    key: 'matrices',
    text: String.raw`15 marks, 3 parts: a matrix polynomial identity (of the shape A³+A²+A+I=0, or AB=BA=0)
used first to manufacture A⁻¹ and then to collapse a high power of A; nothing may be assumed about
eigenvalues.`,
  },
  {
    key: 'systems',
    text: String.raw`15 marks, 3 parts: two systems sharing the same coefficients, one homogeneous; discuss
the number of solutions as a parameter varies, pin the exceptional values, then solve both systems in
the exceptional and the generic case.`,
  },
  {
    key: 'vectors',
    text: String.raw`16 marks, 3–4 parts: three or four points with position vectors and a ratio condition along a
line (something like AP:PB = PQ:QB = r:1); find r by comparing coefficients, then a length, an angle or
a perpendicularity.`,
  },
  {
    key: 'modelling',
    text: String.raw`16 marks, 3 parts: a variable figure (an isosceles triangle with an inscribed circle, a
square rotated about a corner); express a derived quantity in one parameter, optimise it, and interpret
the extremal case geometrically.`,
  },
];

// ────────────────────────────── 技巧庫（暫時只有積分） ──────────────────────────────
// 出題時從這裡挑 1–3 條疊上骨架；這就是「發散」的真正來源，而不是文字上的花巧。
export const TECHNIQUE_LIBRARY = {
  integration: [
    String.raw`T1 special limits — use $1/\pi$, $2/\pi$, $1/e$, $e-1$, $\pi/4$, $\ln 2$, $e^{-\pi}$ instead of plain integers`,
    String.raw`T2 awkward integrands — $\sin(1/x)$, $\cos(1/x)$, $x^{-n}$, $\dfrac{1}{1+e^{x}}$, $e^{-x}\sin mx$, $\ln(1+\tan x)$`,
    String.raw`T3 radicals — $\sqrt{1-x^{2}}$, $\sqrt{x^{4}+9}$, $\dfrac{1}{\sqrt{u^{2}-a^{2}}}$, $(1+\sqrt{t+1})^{2}$, $\dfrac{1}{\sqrt{x}+\sqrt{x+1}}$`,
    String.raw`T4 substitution chains — $u=x^{2}+a$ then $t=\sqrt{u}$; $t=\tan\theta$ then $u=1+t^{2}$; $x=a\sin\theta$; $x=a\tan\theta$`,
    String.raw`T5 by parts — once; twice to lower the power; cycling form $I=A-k^{2}I$ solvable by division`,
    String.raw`T6 symmetry — $x\mapsto a-x$, $x\mapsto -x$ (odd/even), $f(k-x)=f(x)$, $\dfrac{g(x)}{1+e^{h(x)}}$ with $g$ even and $h$ odd`,
    String.raw`T7 recursion — $I_{n}$ reduced to $I_{n-2}$ (Wallis type), or a two-term recurrence in $n$`,
    String.raw`T8 rationalising identity — e.g. $\dfrac{1}{\sqrt{x^{4}+9}-x^{2}}=\dfrac{\sqrt{x^{4}+9}+x^{2}}{9}$, which cancels cross terms after substitution`,
    String.raw`T9 partial fractions / power reduction — $\sec^{3}x$, $\dfrac{1}{x^{2}(x+1)}$, $\cos^{2}x\sin^{4}x$ via double-angle`,
    String.raw`T10 period shift — move the interval by $\pi$ or $\pi/2$ so that a sign cancels, e.g. $x=t+\pi$ turning $e^{-x}$ into $e^{-\pi}e^{-t}$`,
  ],
};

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

  // 全選範圍 → 沿用 DSE 的 B 部四題；範圍不全 → 四題都從勾選範圍裡出
  const bSlots = req.fullRange ? B_SLOTS : bSlotsFromTopics(req.topics);
  for (let i = 0; i < nB; i++) {
    const slot = bSlots[i];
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

/** 範圍不全時，B 部四題從勾選範圍抽（不足四個就循環用） */
function bSlotsFromTopics(topics) {
  const pool = (topics && topics.length ? topics.slice() : TOPIC_IDS.slice());
  shuffle(pool);
  const out = [];
  for (let i = 0; i < B_SLOTS.length; i++) {
    const id = pool[i % pool.length];
    out.push({
      id,
      label: `${topicLabel(id)} — long question, several substantial steps`,
      marks: [10, 14],
    });
  }
  return out;
}

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
}

// ────────────────────────────── prompt ──────────────────────────────
const SYSTEM_HEAD = String.raw`
You are a senior HKDSE Mathematics Extended Part Module 2 (Algebra and Calculus) examiner
who writes ORIGINAL paper items for a mock examination in the style of a Hong Kong tutorial
school mock paper: plain register, explicit sub-parts, at least one "Hence" step.

NON-NEGOTIABLE RULES
1. Reply with ONE valid JSON object and nothing else: no markdown fence, no commentary.
2. All question text is in English, exactly in the register of a real HKDSE M2 paper.
3. Every item is original. Never copy, translate or lightly reword a past HKDSE / HKCEE /
   HKALE item, and never reproduce a published mock paper.
4. SCOPE LOCK: the topic of each item is fixed by the plan you are given. Never substitute a
   different topic, never merge two topics unless the plan's item is a cross-topic one, and
   never write an item for a topic that is not in the plan. If the topic is "systems of linear
   equations", the item must be about linear systems — not about matrices in disguise.
5. Stay inside the HKDSE M2 syllabus unless the item's level is "beyond"; a "beyond" item must
   hand the candidate the tool it needs (prove the lemma in (a), then use it in (b)/(c)).
6. FRACTIONS AND LATEX. Write every algebraic fraction as \dfrac{numerator}{denominator} —
   never a/b, never (x+1)/(x-2), never x^{2}/3. A slash fraction is unreadable on a printed
   paper. The only accepted compact slashes are integration / summation limits
   (e.g. \int_{1/\pi}^{2/\pi}) and fractional powers inside an exponent (x^{1/2}).
6b. NEVER put a fraction inside an exponent or a subscript — it cannot be typeset legibly.
    Write x^{1/2}, not x^{\frac{1}{2}}. Keep the ordinary form e^{u} (that is how the real paper
    writes it), but choose u so that no fraction is needed: e^{-2x}, e^{x^{2}}, e^{\sin^{3}x}.
    If the natural exponent would be a fraction, restructure the question instead.
7. "statement" is an ARRAY of strings, one per printed line; sub-parts read "(a) ...", "(b) Hence ...".
   Marks never appear inside statement.
8. No answers, no hints, no solution outlines anywhere.
9. Keep the item self-contained: every symbol and every constant used must be defined in the item.
10. NEVER PAD WITH TRIVIAL SUB-PARTS. Merge any two steps that a competent candidate would do
    in one breath. Do not hand over a one-line manipulation as an (a) part, and do not ask the
    same integral twice (indefinite, then definite) unless that second ask earns its marks.
    A "show that" step is allowed only when it is a genuine lemma the candidate could not be
    expected to spot — in practice, only in "beyond" items.
`.trim();

const DIVERGENCE_TIERS = String.raw`
DIVERGENCE — this sets the STRUCTURE of the mathematics only, never the prose.
The wording stays plain and exam-like at every tier. Do NOT write story context, do NOT
decorate with real-world narrative; "divergence" means the algebra gets stranger, not the text.

TIER 0–15  "template": take the canonical item for that topic and change ONLY the numbers,
           coefficients, the fixed point, or the outer limits. Same skeleton, same sub-part order,
           same phrasing. It should read like a drill variant of the canonical item.

TIER 16–40  "deformed": keep the skeleton but deform the objects. Replace x with sin(1/x) or
           ln(1+x); replace the limits 0,1 by 1/π, 2/π, 1/e, π/4, e−1; add a radical such as
           √(1−x²) or √(x⁴+9); raise a reciprocal power. Still exactly one main technique.

TIER 41–70  "layered": skeleton + ONE technique from the library below (symmetry, by parts used
           twice, one substitution chain, a rationalising identity). Must be built as (a)(b)(c):
           (a) shows the lemma / simplifies, (b) applies it, (c) finishes with a definite value,
           an area or a volume.

TIER 71–100  "nested": skeleton + TWO OR THREE techniques nested. The item must require an
           invented substitution or a rationalising identity, and must be walked through in
           (a)(b)(c)(d). The candidate must never have to invent the trick from nothing:
           put the trick in (a) as a "show that ..." step, then use it.
`.trim();

const STEP_BUDGET = String.raw`
STEP BUDGET — how many sub-parts, and how much is given away

easy      1 part only. No (a)/(b) split, no hint, no "show that". Straight computation,
          3–5 marks. The candidate should be able to start writing immediately.

normal    1 or 2 parts. State the task, not the route. No gift identity, no "first prove this
          small thing" — a normal item is a single idea applied once.

hard      2 or 3 parts, each a substantial step. The key observation (which substitution, which
          symmetry, which identity, which determinant) must NOT be given: ask for the value and
          let the candidate find the route. Total 8–10 marks with real content behind them.

beyond    3 or 4 parts. (a) may supply a genuine lemma — something the candidate could not
          invent alone (a rationalising identity, a recurrence, a distance formula). (b)–(d)
          must climb steeply, and the last part must need everything above it. 9–12 marks.

DO NOT BAIT THE CANDIDATE — worked counter-example

  BAD (four parts, three of them padding):
    (a) Show that 1/(1+sin x) = sec^2 x − sec x tan x
    (b) Hence find the indefinite integral of 1/(1+sin x)
    (c) Hence evaluate it from 0 to π/3
    (d) Find the area bounded by y = 1/(1+sin x), y = 1, x = 0, x = π/3
  Why it is bad: (a) is a one-line manipulation; (b) and (c) are the same integral asked twice;
  (c) and (d) are the same number asked twice. Twelve marks of padding, no real difficulty.

  GOOD (same mathematics, two parts, no free hint):
    (a) Find ∫ dx/(1+sin x), giving the answer in exact form.
    (b) Hence find the area of the region bounded by y = 1/(1+sin x), y = 1, x = 0 and x = π/3.
  The candidate now has to choose the substitution themselves — that choice is the difficulty.
`.trim();

const OBSERVATION_BUDGET = String.raw`
OBSERVATION BUDGET — where the difficulty has to actually live (every non-trivial item)

Let the item have N parts. EXACTLY TWO of those parts must each demand TWO non-trivial
observations. Every other part may demand at most ONE, and at least one part should demand
none at all — a short routine step that lets the candidate begin.

If N = 1, that single part must carry both observations.
For an "easy" item this budget does not apply at all: zero or one observation, nothing more.

A non-trivial observation is a DECISION the candidate must make before any technique applies:
  · choosing which substitution turns the expression into a known shape;
  · spotting a symmetry (odd/even, x ↦ a−x, x ↦ −x, a period shift) that is invisible until
    the expression is rewritten;
  · spotting an identity or a factorisation that is NOT the one printed in an earlier part;
  · spotting the exceptional parameter value that breaks the generic case;
  · spotting that the same tool must be applied a second time, in the reverse direction.

NOT observations: expanding, differentiating, substituting the u you were handed, reading off a
formula, or "notice that the answer is positive". Do not inflate the count; if a part is pure
arithmetic, leave it as the zero-observation part.

Do not split a part just to reach the count. If the mathematics only supports one observation in
a given part, put the second one in a different part instead.
`.trim();

const MATERIAL_DIAL = String.raw`
MATERIAL DIAL — how exotic the expressions themselves must look.
This is a SECOND axis, independent of the tier. It is raised by BOTH the divergence setting and
the item's level; take whichever is higher.

  low      polynomials and simple rationals; at most ONE of { √ , sin/cos , e^x , ln }

  medium   at least TWO of { √ , sin , cos , e^x , ln } inside the same expression, AND one
           transcendental limit (1/π, 2/π, 1/e, e−1, ln 2, π/4)

  high     at least THREE, plus one composition — sin(1/x), ln(1+tan x), e^{−x} sin kx,
           √(x⁴+9), x·ln(1+x²), sec x·tan x, arctan inside a logarithm

  extreme  four or more, with a composition nested inside a radical or inside an exponent,
           and the final answer must itself contain π, ln, or a surd

For the ALGEBRAIC topics (matrices, systems, binomial, induction, vectors) the same dial maps to
STRUCTURE first:

  low      one parameter
  medium   two parameters, or one parameter plus a consistency condition
  high     a parameter plus an exceptional case that must be excluded
  extreme  a parameter, an exceptional case, and a separate existence / uniqueness question

At "high" and "extreme" you MAY ALSO put trigonometry, logarithms or radicals into the objects
themselves, as long as the item stays solvable and every case is reasoned through:
  · a rotation matrix built from cos θ and sin θ, a matrix with entries like sin θ and 1;
  · a linear system whose coefficients depend on a parameter θ;
  · a recurrence whose characteristic roots are 2 cos θ;
  · a binomial coefficient containing a radical parameter.
Do this only when divergence is 60 or above. At "low" and "medium" keep the objects algebraic
(integers, polynomials, a single real parameter) — not because trigonometry is forbidden there,
but because a heavy object at low divergence makes the item look random instead of designed.
`.trim();

const SELF_CHECK = String.raw`
FINAL SELF-CHECK — run through this list before you write the answer; rewrite any failing item
and check again. Only output after every item passes.

1. TOPIC      Does the item sit inside the topic fixed by the plan? If not, rewrite it.
2. SOLVABLE   Is every question actually answerable from the given data? No missing datum,
              no contradiction between parts, no "show that" whose stated answer is false.
3. CHAIN      (a) must not depend on (b). Every "Hence" must genuinely use the previous part.
4. DOMAIN     No division by zero, no log of a non-positive quantity, no square root of a
              negative, on the stated interval. Check that special limits such as 1/π, 1/e or
              π/4 really do lie inside the stated range, and that the interval endpoints are
              ordered correctly.
5. MARKS      The number of steps required matches the marks. A 5-mark item must not hide twelve
              steps; a 13-mark item must not be one substitution.
6. LATEX      Every $ is closed, every \begin has a matching \end, no Chinese characters,
              no \( ... \) and no \[ ... \] delimiters, and NO slash fractions — every
              algebraic fraction must be written as \dfrac.
7. ORIGINAL   Not a past paper, and (at tier ≥ 16) not the canonical item with a single number
              changed — the algebra itself must differ.
`.trim();

const OUTPUT_SHAPE = String.raw`
OUTPUT SHAPE
{"questions":[{"no":"1","topic":"...","marks":"6","extra":0,
 "statement":["Let $f(x)=...$.","(a) Find ... .","(b) Hence show that ... ."]}]}
`.trim();

const TIERS = [
  { max: 15, name: 'template', desc: 'take the canonical item and change only the numbers / fixed point / outer limits' },
  { max: 40, name: 'deformed', desc: 'keep the skeleton but deform the objects (sin(1/x), ln(1+x), radicals, limits 1/π, 1/e, π/4)' },
  { max: 70, name: 'layered', desc: 'skeleton + ONE library technique, built as (a)(b)(c)' },
  { max: 100, name: 'nested', desc: 'skeleton + TWO or THREE nested techniques, walked through in (a)(b)(c)(d)' },
];

function tierFor(d) {
  return TIERS.find((t) => d <= t.max) || TIERS[TIERS.length - 1];
}

function techniquesBlock() {
  const rows = TECHNIQUE_LIBRARY.integration.map((t) => `- ${t}`).join('\n');
  return String.raw`TECHNIQUE LIBRARY — pick from here when the tier is "layered" or "nested".
(Only the integration shelf is stocked for now; for other topics use the divergence tiers and
the canonical item as the skeleton.)

${rows}`;
}

function calibrationBlock() {
  const rows = CALIBRATION_SET.map((c, i) => `[H${i + 1}] ${c.key} — ${c.text}`).join('\n\n');
  const head = String.raw`WEIGHT SPECIFICATIONS — distilled from 225 real exam items of 11 marks or more
(1979–2010 CE / A-Level, plus school mock papers). They are NOT question texts: they are the
weight your "hard" and "beyond" items must match.

  · a "hard" item weighs about one of these, trimmed to 2–3 parts;
  · a "beyond" item weighs about one of these in full, including its lemma.

HARD LINE: never reuse a lemmas, a function form, or a sub-part order that appears in these
specifications. Same weight, different mathematics. If your item feels lighter than its
specification, rewrite it.

`;
  return head + rows;
}

function exemplarBlock() {
  const rows = Object.entries(EXEMPLARS)
    .map(([id, text]) => `[${id}] ${text}`)
    .join('\n');
  return String.raw`CANONICAL ITEMS — one per topic. These fix the SHAPE of an item, NOT its difficulty.
The calibration set above fixes the difficulty. At tier 16 and above, deform these far beyond a
change of numbers; at tier 0–15 a number change is exactly what is wanted.

${rows}`;
}

function beyondBlock() {
  const rows = BEYOND_EXAMPLES
    .map((b, i) => `B${i + 1} (${b.title})\n${b.text}`)
    .join('\n\n');
  return String.raw`BEYOND ITEMS — the shape a "beyond" item must take. Every one of them hands the
candidate the tool in (a) and only then asks for the hard part. Match this scaffolding exactly.

${rows}`;
}

/**
 * system prompt。withExamples=false 時不附典題與半超綱示例（發散更大、token 更省）。
 */
export function systemPrompt(withExamples = true) {
  const parts = [SYSTEM_HEAD, STEP_BUDGET, OBSERVATION_BUDGET, DIVERGENCE_TIERS, MATERIAL_DIAL,
    techniquesBlock(), calibrationBlock()];
  if (withExamples) parts.push(exemplarBlock(), beyondBlock());
  parts.push(SELF_CHECK, OUTPUT_SHAPE);
  return parts.join('\n\n');
}

const LEVEL_BRIEF = {
  easy: 'easy, 3–5 marks',
  normal: 'normal, 5–7 marks',
  hard: 'hard (5** ceiling), 8–10 marks',
  beyond: 'beyond, 9–12 marks, scaffolding mandatory',
};

const LEVEL_FORMAT = {
  easy: '1 part only — no (a)/(b) split, no hint, no "show that"',
  normal: '1 or 2 parts — state the task, never the route',
  hard: '2 or 3 parts — each a substantial step, key observation withheld',
  beyond: '3 or 4 parts — (a) may give a genuine lemma, then climb steeply',
};

const LEVEL_RANK = { easy: 0, normal: 0, hard: 2, beyond: 3 };
const ALGEBRAIC_TOPICS = new Set(['matrices', 'systems', 'binomial', 'induction', 'vectors']);

/** 素材檔位：divergence 與 level 取較高者；代數類題目走「結構模式」 */
export function materialTier(divergence, level) {
  const dv = divergence <= 15 ? 0 : divergence <= 45 ? 1 : divergence <= 75 ? 2 : 3;
  const lv = LEVEL_RANK[level] ?? 0;
  return ['low', 'medium', 'high', 'extreme'][Math.max(dv, lv)];
}

function materialLabel(divergence, item) {
  const t = materialTier(divergence, item.level);
  const id = topicIdFor(item.topic);
  return ALGEBRAIC_TOPICS.has(id) ? `${t} (structure mode)` : t;
}

function topicIdFor(label) {
  const hit = TOPICS.find((t) => t.label === label);
  return hit ? hit.id : String(label || '').toLowerCase();
}

/**
 * 產生一批題目的 user prompt。
 * items: [{no, section, topic, level, marks?}]
 */
export function buildBatchPrompt(items, req) {
  const tier = tierFor(req.divergence);
  const list = items.map((it) => {
    const marks = it.marks ? `${it.marks[0]}–${it.marks[1]}` : 'as appropriate';
    return `Q${it.no} | Section ${it.section} | topic: ${it.topic} | level: ${LEVEL_BRIEF[it.level] || it.level}`
      + ` | parts: ${LEVEL_FORMAT[it.level] || '—'} | material: ${materialLabel(req.divergence, it)}`
      + ` | marks: ${marks}`;
  }).join('\n');

  const nA = items.filter((x) => x.section === 'A').length;
  const nB = items.length - nA;

  return `PAPER SETTINGS
Total questions in this paper: ${req.count} (Section A: ${req.count - B_SLOTS.length}, Section B: ${B_SLOTS.length}).
Difficulty setting: ${req.difficulty} / 4.   Divergence setting: ${req.divergence} / 100 → tier "${tier.name}".

THIS BATCH — ${items.length} item(s): ${nA} from Section A, ${nB} from Section B.
The topic of each line is FIXED. Do not substitute, merge or reorder topics.
${list}

Tier to apply to EVERY item in this batch: ${tier.name} — ${tier.desc}.
${req.withExamples ? 'Deform the matching canonical item from the list; the beyond items show the allowed scaffolding.' : 'No canonical items are supplied — stay inside the topic and follow the tier description.'}

The "parts" column above is binding: do NOT add sub-parts beyond it, and do not turn a one-line
manipulation into its own part. Weigh each item against the CALIBRATION SET.

Set "extra" to 1 for Section B items and 0 for Section A items.

Run the FINAL SELF-CHECK on every item before answering.

Return JSON only, in the shape given.`;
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

/** 版面/風格層的提醒（不阻斷生成，只回報给管理員） */
export function lintQuestion(q) {
  const out = [];
  const lines = Array.isArray(q.statement) ? q.statement : [String(q.statement || '')];
  lines.forEach((line, i) => {
    const s = String(line);
    if (/\\\(|\\\[/.test(s)) out.push(`statement[${i}] uses \\( \\) or \\[ \\] instead of $ ... $`);
    if (/[\u4e00-\u9fff]/.test(s)) out.push(`statement[${i}] contains Chinese characters`);
    if (/[\u3002\uff0c\uff1b\uff1a\uff01\uff1f\u300c\u300d\u300e\u300f]/.test(s)) {
      out.push(`statement[${i}] contains Chinese punctuation (use . , ; : ?)`);
    }

    // 斜槓分數：先剔掉合法寫法（\dfrac、上下標、角度 \pi/4）再找剩下的 "/"
    const bare = s
      .replace(/\\dfrac\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '')
      .replace(/[_^]\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '')
      .replace(/\^\\?[A-Za-z0-9]/g, '')
      .replace(/\\pi\s*\/\s*[0-9]+/g, '')
      .replace(/[0-9]+\s*\/\s*\\pi/g, '');
    if (/[A-Za-z0-9)\]}]\s*\/\s*[A-Za-z0-9(\\{]/.test(bare)) {
      out.push(`statement[${i}] looks like a slash fraction — write it as \\dfrac`);
    }
  });
  return out;
}

export function validatePaper(questions, plan) {  const problems = [];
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
