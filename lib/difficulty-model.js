// lib/difficulty-model.js
//
// 题目难度的八维模型。每个维度 1–9 分，按权重合成 1–10（两位小数）。
// 分数位置固定为 1 / 3 / 5 / 7 / 9，避免模型给出"看起来精确其实随意"的 4 分、6 分。
// 这个文件是唯一事实来源：prompt、后端计算、前端雷达图都从这里取定义。

export const DIMENSIONS = [
  {
    key: 'I', name: 'Insight', weight: 0.22,
    anchors: {
      1: 'The required method is named in the statement, or is the only standard tool that applies.',
      3: 'One routine transformation (substitution, clearing denominators, a standard identity) reveals the path.',
      5: 'The solver must choose between several plausible approaches and change viewpoint once.',
      7: 'A non-obvious construction, invariant, or duality is needed; the trick is not searchable by keyword.',
      9: 'The key idea is bespoke: a construction that works only because of a hidden structure in this problem.',
    },
  },
  {
    key: 'P', name: 'Proof depth', weight: 0.18,
    anchors: {
      1: 'One or two direct steps from the statement to the answer.',
      3: 'Three or four steps, each a standard manipulation.',
      5: 'Five to seven steps with at least one dependent sub-goal.',
      7: 'Eight or more steps, or a case split nested inside a longer chain.',
      9: 'A full argument: lemma, construction, verification, and a closing case analysis.',
    },
  },
  {
    key: 'K', name: 'Knowledge', weight: 0.15,
    anchors: {
      1: 'Only compulsory-school algebra, arithmetic and basic geometry.',
      3: 'Standard contest toolkit: Vieta, AM-GM, pigeonhole, basic modular arithmetic.',
      5: 'Named but common theorems: ballot theorem, reflection principle, power of a point, Ceva.',
      7: 'Less common machinery: Lucas, generating functions, inversion, Ptolemy, homothety.',
      9: 'Specialised results outside a normal olympiad syllabus.',
    },
  },
  {
    key: 'S', name: 'Structure', weight: 0.13,
    anchors: {
      1: 'The statement already gives the equation or the figure to work with.',
      3: 'Translate a short word problem into one clean equation.',
      5: 'Build a model from a described process, or choose coordinates/parameters sensibly.',
      7: 'The object must be re-described (dual, complement, encoding) before any computation.',
      9: 'The problem hides its own model; finding the right representation is most of the work.',
    },
  },
  {
    key: 'C', name: 'Computation', weight: 0.11,
    anchors: {
      1: 'Arithmetic that fits on one line.',
      3: 'A few algebraic manipulations, or a small enumeration under twenty cases.',
      5: 'Ten to twenty lines of algebra, or a structured enumeration.',
      7: 'Long symbolic manipulation with several error-prone stages.',
      9: 'Heavy closed-form algebra, or a large case enumeration that must be organised carefully.',
    },
  },
  {
    key: 'E', name: 'Rigour', weight: 0.09,
    anchors: {
      1: 'No boundary conditions, no degeneracy, one unique configuration.',
      3: 'One special case or one endpoint to check.',
      5: 'Two or three cases to separate, or an integrality condition to respect.',
      7: 'A full case analysis, plus existence and uniqueness of the extremum.',
      9: 'Degenerate configurations, the converse direction, and a counterexample all required.',
    },
  },
  {
    key: 'N', name: 'Novelty', weight: 0.07,
    anchors: {
      1: 'Dozens of near-identical problems exist in the bank.',
      3: 'A well-known type with a small twist.',
      5: 'A recognisable type with an unusual parameter or setting.',
      7: 'Rare in the bank: the same device appears only a handful of times.',
      9: 'A construction that appears once in the whole bank.',
    },
  },
  {
    key: 'T', name: 'Anti-guess', weight: 0.05, reverse: true,
    anchors: {
      1: 'The answer is 0, 1, or a single small integer; trial and error succeeds.',
      3: 'A small integer or a simple fraction reachable by guessing after a few tries.',
      5: 'A moderate number or a short expression; guessing is unlikely to land.',
      7: 'A large number, a radical, or an expression; guessing never works.',
      9: 'A structural answer (a set, a configuration, a formula); there is nothing to guess.',
    },
  },
];

export const DIMENSION_KEYS = DIMENSIONS.map((d) => d.key);

export function emptyDimensions() {
  const o = {};
  DIMENSION_KEYS.forEach((k) => { o[k] = null; });
  return o;
}

/** 只接受 1..9 的整数，其它一律 null（表示"未评"） */
export function sanitizeDimensions(raw) {
  const out = emptyDimensions();
  if (!raw || typeof raw !== 'object') return out;
  for (const k of DIMENSION_KEYS) {
    const v = Number(raw[k]);
    if (Number.isFinite(v) && v >= 1 && v <= 9) out[k] = Math.round(v);
  }
  return out;
}

export function hasDimensions(d) {
  return !!d && DIMENSION_KEYS.every((k) => Number.isFinite(Number(d[k])) && Number(d[k]) >= 1 && Number(d[k]) <= 9);
}

export function partialDimensions(d) {
  if (!d) return 0;
  return DIMENSION_KEYS.filter((k) => Number.isFinite(Number(d[k]))).length;
}

/**
 * 八维 → 综合难度（1..10，两位小数）。
 * r = Σ w·v  (v ∈ [1,9]) → x=(r-1)/8 → D = 1 + 9·x^1.18
 * 三条门槛修正：证明题不低于 6.2；纯套公式题不高于 3；能猜的再降 0.6。
 */
export function combineDimensions(dims) {
  if (!hasDimensions(dims)) return null;
  let r = 0;
  for (const d of DIMENSIONS) r += d.weight * Number(dims[d.key]);
  const x = Math.max(0, Math.min(1, (r - 1) / 8));
  let D = 1 + 9 * Math.pow(x, 1.18);
  if (Number(dims.P) >= 7) D = Math.max(D, 6.2);
  if (Number(dims.I) <= 2 && Number(dims.S) <= 2) D = Math.min(D, 3.0);
  if (Number(dims.T) <= 2 && Number(dims.C) <= 3) D = Math.max(1, D - 0.6);
  return Math.round(Math.max(1, Math.min(10, D)) * 100) / 100;
}

/** 给 prompt 用：把锚点渲染成表格文字 */
export function renderAnchors() {
  return DIMENSIONS.map((d) => {
    const lines = [1, 3, 5, 7, 9].map((s) => '  ' + s + ' — ' + d.anchors[s]).join('\n');
    return d.key + ' (' + d.name + ', weight ' + d.weight + (d.reverse ? ', higher = harder to guess' : '') + ')\n' + lines;
  }).join('\n\n');
}

export const DIMENSION_JSON_SHAPE = '{"I":1-9,"P":1-9,"K":1-9,"S":1-9,"C":1-9,"E":1-9,"N":1-9,"T":1-9}';
