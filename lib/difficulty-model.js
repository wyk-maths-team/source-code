// lib/difficulty-model.js
//
// 题目难度的八维模型。每维 1–9 分（九档全写清，不留靠猜的空档），按权重合成 1–10。
// 这是唯一事实来源：prompt、后端计算、前端雷达图都从这里取定义。
// 同时会把整份定义写进 Mongo（settings.rubric:difficulty），方便在线调锚点。

export const DIMENSIONS = [
  {
    key: 'I', name: 'Insight', weight: 0.22,
    anchors: {
      1: 'The method is named in the statement, or only one standard tool can apply.',
      2: 'A single recall or one substitution finishes the idea; nothing to discover.',
      3: 'One routine transformation (clearing denominators, a standard identity) reveals the path.',
      4: 'Two routine transformations, and the path is visible once the first is made.',
      5: 'The solver must choose between several plausible approaches and change viewpoint once.',
      6: 'A viewpoint change plus one secondary fact that is easy to overlook.',
      7: 'A non-obvious construction, invariant or duality; the trick is not searchable by keyword.',
      8: 'A bespoke construction that works only because of a structure specific to this problem.',
      9: 'The construction exposes the hidden architecture the author built the problem around.',
    },
  },
  {
    key: 'P', name: 'Proof depth', weight: 0.18,
    anchors: {
      1: 'One step from statement to answer.',
      2: 'Two steps, both immediate.',
      3: 'Three or four steps, each a standard manipulation.',
      4: 'Five steps with one clear sub-goal.',
      5: 'Six or seven steps with dependent sub-goals.',
      6: 'Eight steps, or a two-case split inside a chain.',
      7: 'A long chain carrying two separate sub-lemmas.',
      8: 'A full lemma - construction - verification argument.',
      9: 'The complete argument: construction, verification, converse and edge cases.',
    },
  },
  {
    key: 'K', name: 'Knowledge', weight: 0.15,
    anchors: {
      1: 'Only compulsory-school algebra, arithmetic and basic geometry.',
      2: 'Basic contest identities (difference of squares, simple modular facts).',
      3: 'Standard toolkit: Vieta, AM-GM, pigeonhole, basic modular arithmetic.',
      4: 'A named common lemma: power of a point, Ceva, Menelaus, basic counting principles.',
      5: 'Ballot theorem, reflection principle, or elementary generating functions.',
      6: 'Lucas, inversion, Ptolemy, homothety, or a comparable named device.',
      7: 'Two such devices combined in one problem.',
      8: 'A specialised theorem outside a normal olympiad syllabus.',
      9: 'A result most contestants never meet, or one normally seen only in research settings.',
    },
  },
  {
    key: 'S', name: 'Structure', weight: 0.13,
    anchors: {
      1: 'The statement already gives the equation or the figure to work with.',
      2: 'One symbol has to be introduced; nothing is re-described.',
      3: 'Translate a short word problem into one clean equation.',
      4: 'Choose variables or coordinates sensibly before computing.',
      5: 'Build a model from a described process.',
      6: 'The object must be re-described (dual, complement, encoding) before any computation.',
      7: 'Two re-descriptions are needed, or the correct frame is ambiguous at first.',
      8: 'The model is hidden; finding the right representation is most of the work.',
      9: 'The problem is a disguised version of an object from another field.',
    },
  },
  {
    key: 'C', name: 'Computation', weight: 0.11,
    anchors: {
      1: 'Arithmetic that fits on one line.',
      2: 'A few small steps, no algebra.',
      3: 'A few algebraic manipulations, or a small enumeration under twenty cases.',
      4: 'Ten to twenty lines of algebra, or a structured enumeration, with one place to slip.',
      5: 'Medium algebra or a careful enumeration; two or three error-prone stages.',
      6: 'Long algebra with several dependent stages.',
      7: 'Symbolic manipulation over a page.',
      8: 'A large case enumeration that must be organised to stay correct.',
      9: 'Heavy closed-form work or an exhaustive count with no shortcut.',
    },
  },
  {
    key: 'E', name: 'Rigour', weight: 0.09,
    anchors: {
      1: 'One unique configuration, no boundary conditions.',
      2: 'One endpoint to check.',
      3: 'One special case to set aside.',
      4: 'Two cases to separate.',
      5: 'An integrality, positivity or distinctness condition to respect.',
      6: 'Three or more cases, or existence of the extremum must be shown.',
      7: 'A full case analysis together with uniqueness of the extremum.',
      8: 'The converse direction must also be proved.',
      9: 'Degenerate configurations plus a counterexample construction are both required.',
    },
  },
  {
    key: 'N', name: 'Novelty', weight: 0.07,
    anchors: {
      1: 'Dozens of near-identical problems exist in the bank.',
      2: 'A very common type.',
      3: 'A well-known type with a small twist.',
      4: 'A recognisable type with a new parameter or setting.',
      5: 'An unusual setting for a familiar technique.',
      6: 'Rare in the bank: the same device appears only a handful of times.',
      7: 'Two devices rarely seen together in one problem.',
      8: 'Near-unique in the bank.',
      9: 'A construction that appears once in the whole bank.',
    },
  },
  {
    key: 'T', name: 'Anti-guess', weight: 0.05, reverse: true,
    anchors: {
      1: 'The answer is 0, 1, or a single small integer; trial and error wins.',
      2: 'A small integer reachable by trying a few values.',
      3: 'A simple fraction or root that a few guesses could hit.',
      4: 'A moderate integer; guessing works only occasionally.',
      5: 'A moderate value or short expression; guessing is unlikely to land.',
      6: 'An expression with radicals or parameters; guessing fails.',
      7: 'A large number or a closed form; nothing to try.',
      8: 'A structural answer (a set, a configuration, a formula).',
      9: 'The answer is itself a construction or a proof; there is nothing numeric to guess.',
    },
  },
];

// 综合档 1–9：一句话说明这一档的题长什么样（判分第一遍用的就是它）
export const BAND_SCALE = {
  1: 'Direct observation or one substitution; a competent student finishes in under a minute.',
  2: 'One simple observation beyond plugging in; two or three minutes.',
  3: 'Three or four observations; about ten minutes of standard work.',
  4: 'Several standard steps with rising calculation; fifteen to twenty minutes.',
  5: 'One crucial observation that unlocks the whole solution; a senior student needs real thought.',
  6: 'One crucial observation plus a non-trivial theorem, with a minor trap on the way.',
  7: 'As 6, but the construction is harder and the trap is not signposted.',
  8: 'CMO / national-final level: deep, multi-technique, a full solution runs a page.',
  9: 'CTST / CMO-final level: a genuinely new idea, extensive technique, very high-order thinking.',
};

export const DIMENSION_KEYS = DIMENSIONS.map((d) => d.key);

export function emptyDimensions() {
  const o = {};
  DIMENSION_KEYS.forEach((k) => { o[k] = null; });
  return o;
}

/** 只接受 1..9 的整数（含偶数，偶数表示落在相邻奇数锚点之间），其它一律 null */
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

  // 算术加权（长板贡献）+ 加权几何平均（短板惩罚）混合：
  // 纯算术会让一个 9 把总分拉高，几何平均能把"有一项很弱"的组合压回低位。
  let A = 0, logSum = 0, wSum = 0;
  for (const d of DIMENSIONS) {
    const v = Math.max(1, Math.min(9, Number(dims[d.key])));
    A += d.weight * v;
    logSum += d.weight * Math.log(v);
    wSum += d.weight;
  }
  const G = Math.exp(logSum / wSum);
  const M = 0.55 * A + 0.45 * G;

  const x = Math.max(0, Math.min(1, (M - 1) / 8));
  // 幂 < 1：把低分段拉开，1.0x / 1.2x / 1.4x 都能出现
  let D = 1 + 9 * Math.pow(x, 0.9);

  if (Number(dims.P) >= 7) D = Math.max(D, 6.2);                        // 证明/构造不虚低
  if (Number(dims.I) <= 2 && Number(dims.S) <= 2) D = Math.min(D, 3.0); // 纯套公式不虚高
  if (Number(dims.T) <= 2 && Number(dims.C) <= 3) D *= 0.92;            // 能猜的按比例降，不再硬减

  // 组合指纹：混合分相同但维度分布不同的组合，尽量落到不同的小数位
  let h = 2166136261;
  for (const d of DIMENSIONS) {
    h ^= Math.round(Number(dims[d.key])) * (d.key.charCodeAt(0) + 7);
    h = Math.imul(h, 16777619) >>> 0;
  }
  D += (h % 9) / 1000;

  return Math.round(Math.max(1, Math.min(10, D)) * 100) / 100;
}

/** 给 prompt 用：把锚点渲染成表格文字 */
export function renderAnchors() {
  const dims = DIMENSIONS.map((d) => {
    const lines = [1,2,3,4,5,6,7,8,9].map((s) => '  ' + s + ' — ' + d.anchors[s]).join('\n');
    return d.key + ' (' + d.name + ', weight ' + d.weight + (d.reverse ? ', 9 = hardest to guess' : '') + ')\n' + lines;
  }).join('\n\n');
  const bands = Object.keys(BAND_SCALE).map((k) => '  ' + k + ' — ' + BAND_SCALE[k]).join('\n');
  return dims + '\n\nBAND SCALE (overall difficulty, decide this FIRST)\n' + bands;
}

export const DIMENSION_JSON_SHAPE = '{"I":1-9,"P":1-9,"K":1-9,"S":1-9,"C":1-9,"E":1-9,"N":1-9,"T":1-9}';
