// lib/chain.js
//
// HKMO 个人赛的题目是分段链式的：MO{年}FI{序号}。
//   1 → 2 → 3 → 4 → ␣ → 5 → 6 → 7 → 8 → ␣ → 9 …
// 每 4 题一段，段内后一题依赖前一题的答案；段首（序号模 4 余 1）不设前置。
//
// 为什么要服务端判：localStorage 里的「我做过」是前端自述，改一改就能绕过。
// 真正的依据只有 userstats.states[pid] === 'passed'。

export const CHAIN_RE = /^MO(\d{2})FI(\d{2})$/;

/** 解析链式题号：MO18FI02 -> { year:'18', n:2, block:1 }；非链式题返回 null */
export function chainPart(id) {
  const m = CHAIN_RE.exec(String(id || '').trim().toUpperCase());
  if (!m) return null;
  const n = Number(m[2]);
  if (!Number.isFinite(n) || n < 1) return null;
  return { year: m[1], n, block: Math.floor((n - 1) / 4) + 1 };
}

export function isChainId(id) {
  return chainPart(id) !== null;
}

/** 段首返回 null；其余返回上一题 id */
export function previousPartOf(id) {
  const p = chainPart(id);
  if (!p) return null;
  if (p.n % 4 === 1) return null;           // 1, 5, 9 … 是段首
  return 'MO' + p.year + 'FI' + String(p.n - 1).padStart(2, '0');
}

/**
 * 查某道题的链式前置状态。
 *
 * @returns {{ hasPrev:boolean, prevId:string|null, solved:boolean, answer:string|null, block?:number }}
 *   answer 只有在服务端确认上一题已通过时才返回；否则一律 null。
 */
export async function checkChainPrev(db, username, pid) {
  const prevId = previousPartOf(pid);
  if (!prevId) return { hasPrev: false, prevId: null, solved: false, answer: null };

  const part = chainPart(pid);
  const base = { hasPrev: true, prevId, solved: false, answer: null, block: part ? part.block : undefined };
  if (!username) return base;

  const stats = await db.collection('userstats').findOne(
    { username },
    { projection: { states: 1 } }
  );
  if (stats?.states?.[prevId] !== 'passed') return base;

  const prev = await db.collection('problems').findOne(
    { id: prevId },
    { projection: { _id: 0, ans: 1, exact: 1 } }
  );
  const ans = prev?.ans != null ? prev.ans : (prev?.exact != null ? prev.exact : null);
  return { ...base, solved: true, answer: ans == null ? null : String(ans) };
}
