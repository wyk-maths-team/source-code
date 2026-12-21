// lib/answer-input.js
// Decide whether the student text input needs a math keypad.
//
// Exact answers that are plain integers / decimals (e.g. 5, 1.25, -0.5) can be typed
// on any keyboard, so no keypad is shown.  If the author stored an exact expression
// such as 1/128, 24*sqrt(3) or (sqrt(5)-1)/2, students who do not know mathjs syntax
// get an on-screen keypad that inserts mathjs-compatible symbols.

const PLAIN_NUMERIC_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** True for an integer or a plain decimal / numeric literal string. */
export function isPlainNumericAnswer(value) {
  if (typeof value === 'number') return Number.isFinite(value);
  const s = String(value ?? '').trim();
  return s !== '' && PLAIN_NUMERIC_RE.test(s);
}

/**
 * Whether the student answer box should show the math numberpad.
 * The stored exact form is authoritative when present; otherwise fall back to ans
 * (custom logic questions may store a symbolic string in ans).
 */
export function needsMathKeypad(problem) {
  if (!problem || typeof problem !== 'object') return false;
  // Some older datasets stored the exact form under exactAns instead of exact.
  const exact = String(problem.exact ?? problem.exactAns ?? '').trim();
  if (exact) return !isPlainNumericAnswer(exact);
  const ans = String(problem.ans ?? '').trim();
  if (!ans) return false;
  return !isPlainNumericAnswer(ans);
}
