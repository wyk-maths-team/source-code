// 提交判题：参考答案非数字时，删除所有空白后按字符串精确匹配。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { judge, stripAllWhitespace, compareTextAnswer } from '../lib/submission.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('stripAllWhitespace removes ASCII and Unicode whitespace', () => {
  assert.equal(stripAllWhitespace('  x = 2 \t\n'), 'x=2');
  assert.equal(stripAllWhitespace('a\u00a0b\u3000c\rd'), 'abcd');
  assert.equal(stripAllWhitespace(null), '');
  assert.equal(stripAllWhitespace(undefined), '');
  assert.equal(stripAllWhitespace(42), '42');
});

test('compareTextAnswer matches after deleting all whitespace on both sides', () => {
  const ok = compareTextAnswer('x = 2', ' x=2 ');
  assert.deepEqual(ok, { correct: true, systemError: false });
  assert.equal(compareTextAnswer('A B C', 'A\u3000B\tC\n').correct, true);
  assert.equal(compareTextAnswer('根号 2', '根号2').correct, true);
  assert.equal(compareTextAnswer('5', ' 5 ').correct, true);
});

test('compareTextAnswer is otherwise an exact, case-sensitive string match', () => {
  assert.equal(compareTextAnswer('x=2', 'X=2').correct, false);
  assert.equal(compareTextAnswer('x=2', 'x=3').correct, false);
  assert.equal(compareTextAnswer('A B', 'AB C').correct, false);
  assert.equal(compareTextAnswer('x=2', '').correct, false);
  assert.equal(compareTextAnswer('x=2', undefined).correct, false);
  const bad = compareTextAnswer('x=2', 'x=3');
  assert.equal(bad.systemError, false);
  assert.equal(compareTextAnswer('   ', '   ').systemError, true);
});

test('judge: non-numeric reference answer uses whitespace-insensitive string matching', async () => {
  const problem = { ans: 'x = 2' };
  const good = await judge({ problem, answer: ' x=2 ' });
  assert.equal(good.correct, true);
  assert.equal(good.systemError, false);
  assert.equal(good.score, 100);
  assert.equal(good.marked, false);

  const good2 = await judge({ problem, answer: 'x\u3000=\t2\n' });
  assert.equal(good2.correct, true);
  assert.equal(good2.score, 100);

  const wrong = await judge({ problem, answer: 'x = 3' });
  assert.equal(wrong.correct, false);
  assert.equal(wrong.systemError, false);
  assert.equal(wrong.score, 0);

  const wrongCase = await judge({ problem, answer: 'X=2' });
  assert.equal(wrongCase.correct, false);
  assert.equal(wrongCase.systemError, false);
  assert.equal(wrongCase.score, 0);
});

test('judge: whitespace-only user answer never matches a non-empty text reference', async () => {
  const r = await judge({ problem: { ans: 'A B' }, answer: '   \t\n' });
  assert.equal(r.correct, false);
  assert.equal(r.systemError, false);
  assert.equal(r.score, 0);
});

test('judge: numeric and logic paths keep their existing precedence', async () => {
  // 有限数字参考 → 数值容差比较
  const num = await judge({ problem: { ans: '5.000000' }, answer: '5' });
  assert.equal(num.correct, true);
  assert.equal(num.systemError, false);
  assert.equal(num.score, 100);
  const numWrong = await judge({ problem: { ans: '5.000000' }, answer: '5.01' });
  assert.equal(numWrong.correct, false);
  assert.equal(numWrong.systemError, false);
  assert.equal(numWrong.score, 0);

  // 自定义 logic 仍然最优先
  const logic = await judge({
    problem: { ans: 'not-a-number', logic: '(ans, uans) => ({ score: uans === "yes" ? 100 : 0, comment: "" })' },
    answer: 'yes',
  });
  assert.equal(logic.correct, true);
  assert.equal(logic.marked, true);
  assert.equal(logic.score, 100);
});

test('judge: written custom logic always wins over string fallback (even when the text answer would match)', async () => {
  // ans 是文字：若沒有 logic，'x=2' 會直接字串匹配得 100。
  // 有 logic 時必須由 logic 決定分數，這裡故意只給 40 分，證明沒有走字串分支。
  const problem = {
    ans: 'x = 2',
    logic: '(ans, uans) => ({ score: uans === "special" ? 100 : 40, comment: "from logic" })',
  };
  const viaLogic = await judge({ problem, answer: 'x=2' });
  assert.equal(viaLogic.marked, true);
  assert.equal(viaLogic.score, 40);
  assert.equal(viaLogic.correct, false);
  assert.equal(viaLogic.comment, 'from logic');
  assert.equal(viaLogic.systemError, false);

  const special = await judge({ problem, answer: 'special' });
  assert.equal(special.marked, true);
  assert.equal(special.score, 100);
  assert.equal(special.correct, true);

  // logic 只有空白 = 沒有寫 custom logic → 回到非數字字串比較
  const blankLogic = await judge({ problem: { ans: 'x = 2', logic: '   \n\t ' }, answer: ' x=2 ' });
  assert.equal(blankLogic.marked, false);
  assert.equal(blankLogic.score, 100);
  assert.equal(blankLogic.correct, true);
});

test('submit.js: all three text judging paths pass the full problem doc (including logic) to judge()', () => {
  const src = read('api/submit.js');
  // 单题：full document，包含 logic / ans
  assert.match(src, /db\.collection\('problems'\)\.findOne\(\{ id: pid \}\)/);
  // 批量：同样是不带 projection 的 full documents
  assert.match(src, /db\.collection\('problems'\)\s*\.find\(\{ id: \{ \$in: answerIds \} \}\)\s*\.toArray\(\)/);
  // 竞赛 & 非竞赛单题 + 批量 都只走共享 judge()
  assert.equal((src.match(/await judge\(\{ problem(?:,|: prob,) answer(?:: userAnswer)? \}\)/g) || []).length, 3);
  assert.ok(!/Math\.abs\(/.test(src), 'submit.js must not keep its own numeric-only comparison');
});

test('judge: blank reference answer is still a system error, not an empty-string match', async () => {
  for (const ans of ['', '   ', null, undefined]) {
    const r = await judge({ problem: { ans }, answer: '' });
    assert.equal(r.correct, false);
    assert.equal(r.systemError, true);
    assert.equal(r.score, 0);
  }
});

test('admin submissions PUT rejudge delegates to the shared judge() instead of a duplicate numeric-only branch', () => {
  const src = read('api/submissions.js');
  assert.match(src, /const \{ judge \} = await import\('\.\.\/lib\/submission\.js'\)/);
  assert.match(src, /const jr = await judge\(\{ problem, answer: sub\.answer \}\)/);
  assert.ok(!/Math\.abs\(userNum - ansNum\)/.test(src), 'must not keep a second numeric-only comparison');
});
