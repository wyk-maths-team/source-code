// lib/solution-spec.js —— 解答（marking scheme）生成規格
//
// 產物照香港學校 marking scheme 的版式：
//   題號. 題幹全文                                    (N marks)
//   ┌──────────────────────────┬──────┬──────────────┐
//   │ 分步解答                  │ 分數 │ 備註          │
//   └──────────────────────────┴──────┴──────────────┘
//
// 分數記號沿用 DSE 慣例：
//   '1'      獨立分（B 分，不看前面對錯）
//   '1M'     方法分（method）
//   '1A'     準確分（accuracy，依賴前面的 M）
//   '1M+1A'  同一行同時給方法分與準確分
//   ''       不給分（純推導、承接上一步）

export const MARK_PATTERN = /^\d+[MA]?(\+\d+[MA]?)*$/;

const SYSTEM = String.raw`You are a Hong Kong HKDSE Mathematics Extended Part (Module 2) marker writing an
official-style marking scheme.

You will be given one question (with all its parts) and its total mark value. Produce the full solution
laid out the way a Hong Kong school marking scheme is laid out: one line per mathematical step, each line
carrying the mark it earns and, where the mark needs justifying, a short note.

RULES FOR THE MATHEMATICS
1. The solution must be correct and complete. Every part (a)(b)(c)(d) must be answered.
2. Use exact values unless the question says otherwise. Keep surds, π, ln, e in exact form.
3. LaTeX only, inline ($...$). Fractions: \dfrac. Integrals: \int_{a}^{b} ... \,dx.
   Do not put a fraction inside a superscript or subscript — write x^{1/2}, not x^{\frac12}.
4. Use L.H.S. / R.H.S. / \therefore for the standard connectives.
5. Do not write "students should", "we can see that", or any commentary addressed to a reader.
   A marking scheme states the mathematics and nothing else.

RULES FOR THE MARKS
6. The marks you hand out must add up to exactly the total printed on the question.
7. Mark grain: one M per recognisable method step (a substitution performed, a derivative taken,
   a determinant expanded, an induction hypothesis applied). One A per answer or per decisive
   intermediate result. Never put two method marks on the same line.
8. A line that only carries the previous line forward gets an empty mark ("").
9. The note ("n") is short and starts with "for": "for using the induction assumption",
   "for correct quotient rule", "for rejecting k = 1". Leave it empty when the mark is self-evident.

OUTPUT
Return JSON only:
{
  "no": "5",
  "total": 12,
  "steps": [
    { "t": "(a) Let $u = x^{2}+1$, then $du = 2x\,dx$.", "m": "1M", "n": "for the substitution" },
    { "t": "$\\therefore I = \\dfrac{1}{2}\\int_{1}^{5}\\dfrac{du}{\\sqrt{u}}$", "m": "1A", "n": "" }
  ]
}
`;

// ────────────────────────────── 輸出前的自查 ──────────────────────────────
// 這一段是「叫模型自己驗算」。實測能抓掉大部分符號錯、上下限錯、以及分值加錯。
const SELF_CHECK = String.raw`
BEFORE YOU WRITE THE JSON — run this check pass on your own solution, and fix anything that fails.
Do not skip a check because you are confident.

1. ANTIDERIVATIVE CHECK
   Differentiate your final antiderivative step by step and confirm it returns the original integrand
   exactly — including the constant factor and the sign. Write that differentiation out; do not eyeball it.

2. LIMIT CHECK
   Substitute both limits into the antiderivative and redo the arithmetic from scratch.
   Exact values must be fully simplified (no $\dfrac{4}{4}$, no unreduced surds) and free of sign errors.

3. ANSWER CHECK
   For every (a)(b)(c)(d): did you answer THAT question, not a neighbouring one?
   Where the paper says "hence", your route must actually consume the previous part; where it says
   "otherwise", it must not.

4. MARK CHECK
   Add your marks one at a time, in order. The running total must equal the total printed on the
   question. If it does not, either a step is missing or a mark is mis-set — find which.

5. NOTATION CHECK
   No slash fractions (use \dfrac). No fraction inside a superscript or subscript (write x^{1/2}).
   No Chinese characters. Every $...$ is balanced.

If any check fails, rewrite the affected step and restart the pass from check 1.
Only a solution that survives all five checks may be emitted.
`.trim();


const SHAPE = String.raw`Return exactly this shape, nothing else:
{"no":"<question number>","total":<integer marks>,"steps":[{"t":"<one line of LaTeX, may start with (a)/(b)/(i)>","m":"<mark or empty string>","n":"<note or empty string>"}]}`;

export function solutionSystemPrompt() {
  return SYSTEM + '\n\n' + SELF_CHECK + '\n\n' + SHAPE;
}

export function buildSolutionPrompt(question) {
  const stmt = (question.statement || []).join('\n');
  const marks = String(question.marks || '').replace(/[^\d]/g, '') || '0';
  return [
    `QUESTION ${question.no} — ${marks} marks`,
    '',
    stmt,
    '',
    `Write the marking scheme for this ${marks}-mark question.`,
    `The marks in your steps must add up to exactly ${marks}.`,
    'Return JSON only.',
  ].join('\n');
}

/** 把模型吐的東西收成 {no,total,steps}；容忍代碼圍欄、前後雜訊，以及 {content,usage} 包裝 */
export function parseSolution(raw) {
  const text = typeof raw === 'string' ? raw : (raw && (raw.content || raw.text) || '');
  let s = String(text || '').trim();
  if (!s) throw new Error('empty solution');
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) s = fence[1].trim();
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('no JSON object in solution');
  const obj = JSON.parse(s.slice(a, b + 1));
  if (!Array.isArray(obj.steps)) throw new Error('solution.steps missing');
  obj.steps = obj.steps.map((st) => ({
    t: String(st && st.t || '').trim(),
    m: String(st && st.m || '').trim(),
    n: String(st && st.n || '').trim(),
  })).filter((st) => st.t);
  return obj;
}

/** 分數加總：'1M+1A' 記 2，'1' 記 1，'' 記 0 */
export function sumMarks(steps) {
  let total = 0;
  for (const st of steps) {
    if (!st.m) continue;
    for (const part of String(st.m).split('+')) {
      const n = parseInt(part, 10);
      if (Number.isFinite(n)) total += n;
    }
  }
  return total;
}

/** 檢查解答：分數總和、記號格式、斜槓分數 */
export function validateSolution(sol, question) {
  const problems = [];
  const want = parseInt(String(question && question.marks || '').replace(/[^\d]/g, ''), 10);
  const got = sumMarks(sol.steps);

  if (Number.isFinite(want) && want > 0 && got !== want) {
    problems.push(`marks add to ${got}, question is worth ${want}`);
  }
  for (const st of sol.steps) {
    if (st.m && !MARK_PATTERN.test(st.m)) problems.push(`bad mark "${st.m}" on: ${st.t.slice(0, 40)}`);
    if (/\\\(|\\\[/.test(st.t)) problems.push('uses \\( \\) or \\[ \\] instead of $ ... $');
    if (/[\u4e00-\u9fff]/.test(st.t)) problems.push('contains Chinese characters');
    if (/[\u3000-\u303f\uff01-\uff5e]/.test(st.t)) problems.push('contains CJK punctuation (use . , ; : ?)');
    if (/(?<![\w\\])\(?[a-zA-Z0-9+)\]]+\)?\s*\/\s*\(?[a-zA-Z0-9+(\[]+/.test(st.t) && /\//.test(st.t) && !/\\[dt]?frac/.test(st.t)) {
      problems.push(`slash fraction (use \\dfrac): ${st.t.slice(0, 50)}`);
    }
  }
  if (!sol.steps.length) problems.push('no steps');
  return problems;
}
