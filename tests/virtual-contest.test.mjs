// Unit tests for Virtual Participation pure helpers (no DB / no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseStatus, statusOf, labelOf, classOf,
} from '../lib/submission-status.js';
import {
  validateProblemDoc,
  normalizeVirtualProblems,
  computeVirtualScore,
  compareFinalizedAttempts,
  compareSubmissionOrder,
  effectiveSubmitTime,
  serializeAttempt,
  isAdminRole,
} from '../lib/virtual-contest.js';

test('PD is a first-class pending status (never parsed as WA/lost)', () => {
  const p = parseStatus('PD');
  assert.equal(p.verdict, 'PD');
  assert.equal(p.pending, true);
  assert.equal(p.correct, false);
  assert.equal(p.systemError, false);
  assert.ok(!p.lost);
  assert.equal(statusOf({ status: 'PD' }), 'PD');
  assert.equal(labelOf('PD'), 'Pending');
  assert.equal(classOf('PD'), 'status-pending');
  // legacy still works
  assert.equal(parseStatus('AC').correct, true);
  assert.equal(parseStatus('PS60').verdict, 'PS');
  assert.equal(parseStatus('V10').verdict, 'V');
  assert.equal(parseStatus('SE').systemError, true);
});

test('validateProblemDoc checks ans (not exact), accepts numeric or English-character answers, rejects others / AI / logic', () => {
  // exact is numeric but ans is not usable -> must FAIL
  const badAns = validateProblemDoc({ ans: '答案42', exact: '42', difficulty: 2 }, 'numeric');
  assert.equal(badAns.ok, false);
  assert.equal(badAns.ansNumeric, false);
  assert.match(badAns.reason, /ans field/i);

  assert.equal(validateProblemDoc({ ans: '42' }, 'numeric').ok, true);
  assert.equal(validateProblemDoc({ ans: '7/10' }, 'numeric').ok, true);
  assert.equal(validateProblemDoc({ ans: '24*sqrt(3)' }, 'numeric').ok, true);
  assert.equal(validateProblemDoc({ ans: '42' }, undefined).ok, true); // default numeric

  // English-character answers are allowed (judged by compareTextAnswer, whitespace-insensitive exact)
  const letter = validateProblemDoc({ ans: 'A' }, 'numeric');
  assert.equal(letter.ok, true);
  assert.equal(letter.ansNumeric, false);
  assert.equal(letter.ansText, true);
  assert.equal(validateProblemDoc({ ans: 'Rectangle' }, 'numeric').ok, true);
  assert.equal(validateProblemDoc({ ans: 'Southwest' }, 'numeric').ok, true);
  assert.equal(validateProblemDoc({ ans: 'null' }, 'numeric').ok, true); // just letters
  assert.equal(validateProblemDoc({ ans: '' }, 'numeric').ok, false);

  // evalTypes that rely on AI / images / manual grading
  for (const t of ['image_model', 'image', 'steps', 'steps-grade', 'text']) {
    assert.equal(validateProblemDoc({ ans: '42' }, t).ok, false, t + ' must be rejected');
  }
  // custom logic runs before the numeric judge -> reject
  assert.equal(validateProblemDoc({ ans: '42', logic: 'return 100' }, 'numeric').ok, false);
  // forced steps / AI-graded
  assert.equal(validateProblemDoc({ ans: '42', FS: true }, 'numeric').ok, false);
  // missing problem
  assert.equal(validateProblemDoc(null, 'numeric').ok, false);
});

test('normalizeVirtualProblems accepts strings/objects, rejects duplicates and empties', () => {
  const ok = normalizeVirtualProblems(['A', { problemId: 'B', evalType: 'numeric' }]);
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.problems, [{ problemId: 'A', evalType: 'numeric' }, { problemId: 'B', evalType: 'numeric' }]);
  const dup = normalizeVirtualProblems(['A', 'A']);
  assert.equal(dup.errors.length, 1);
  assert.match(dup.errors[0], /duplicate/);
  const bad = normalizeVirtualProblems([{ evalType: 'numeric' }]);
  assert.equal(bad.errors.length, 1);
  assert.equal(normalizeVirtualProblems('nope').errors.length, 1);
});

test('scoring certifies LAST submission only: earlier AC then WA = 0; earlier WA then AC = 100', () => {
  const startedAt = new Date(0);
  const subs = [
    // A: AC first, then WA last -> 0 (not best, not first AC)
    { problemId: 'A', status: 'AC', timestamp: new Date(10_000), virtualSeq: 1, subid: 'a1' },
    { problemId: 'A', status: 'WA', timestamp: new Date(20_000), virtualSeq: 2, subid: 'a2' },
    // B: WA then AC -> 100, penalty from last submission (last = seq 4 at 45s)
    { problemId: 'B', status: 'WA', timestamp: new Date(30_000), virtualSeq: 3, subid: 'b1' },
    { problemId: 'B', status: 'AC', timestamp: new Date(45_000), virtualSeq: 4, subid: 'b2' },
    // C: partial score -> 0 certified
    { problemId: 'C', status: 'PS60', timestamp: new Date(50_000), virtualSeq: 5, subid: 'c1' },
    // D: system error -> 0
    { problemId: 'D', status: 'SE', timestamp: new Date(60_000), virtualSeq: 6, subid: 'd1' },
    // E: violation -> 0
    { problemId: 'E', status: 'V50', timestamp: new Date(70_000), virtualSeq: 7, subid: 'e1' },
    // F: no submission -> 0
  ];
  const r = computeVirtualScore({ startedAt, problemIds: ['A', 'B', 'C', 'D', 'E', 'F'], submissions: subs });
  assert.equal(r.score, 100);
  assert.equal(r.solvedCount, 1);
  assert.equal(r.penaltyMs, 45_000);
  const by = Object.fromEntries(r.certified.map((x) => [x.problemId, x]));
  assert.equal(by.A.score, 0);
  assert.equal(by.A.status, 'WA');
  assert.equal(by.A.subid, 'a2');
  assert.equal(by.B.score, 100);
  assert.equal(by.B.elapsedMs, 45_000);
  assert.equal(by.C.score, 0);
  assert.equal(by.D.score, 0);
  assert.equal(by.E.score, 0);
  assert.equal(by.F.score, 0);
  assert.equal(by.F.status, null);
  assert.equal(by.F.subid, null);
});

test('last submission uses server virtualSeq order, not timestamps or client order', () => {
  const subs = [
    // seq 2 is later even though its timestamp is earlier (should never happen with clamped server time,
    // but ordering must be deterministic anyway)
    { problemId: 'A', status: 'WA', timestamp: new Date(1_000), virtualSeq: 2, subid: 'later' },
    { problemId: 'A', status: 'AC', timestamp: new Date(9_000), virtualSeq: 1, subid: 'earlier' },
  ];
  const r = computeVirtualScore({ startedAt: new Date(0), problemIds: ['A'], submissions: subs });
  assert.equal(r.score, 0); // last (seq 2) is WA
  assert.equal(r.certified[0].subid, 'later');
  const sorted = [...subs].sort(compareSubmissionOrder);
  assert.equal(sorted[0].virtualSeq, 1);
});

test('empty attempt scores 0/0 with all problems certified 0 and no submission', () => {
  const r = computeVirtualScore({ startedAt: new Date(0), problemIds: ['A', 'B'], submissions: [] });
  assert.equal(r.score, 0);
  assert.equal(r.penaltyMs, 0);
  assert.equal(r.solvedCount, 0);
  assert.equal(r.certified.length, 2);
  assert.ok(r.certified.every((c) => c.score === 0 && c.status === null && c.elapsedMs === null));
});

test('penalty sums only AC problems (multiple ACs)', () => {
  const subs = [
    { problemId: 'A', status: 'AC', timestamp: new Date(5_000), virtualSeq: 1, subid: 'a' },
    { problemId: 'B', status: 'AC', timestamp: new Date(9_000), virtualSeq: 2, subid: 'b' },
    { problemId: 'C', status: 'WA', timestamp: new Date(99_000), virtualSeq: 3, subid: 'c' },
    { problemId: 'D', status: 'AC', timestamp: new Date(12_000), virtualSeq: 4, subid: 'd' },
  ];
  const r = computeVirtualScore({ startedAt: new Date(1000), problemIds: ['A', 'B', 'C', 'D'], submissions: subs });
  assert.equal(r.score, 300);
  assert.equal(r.penaltyMs, 4000 + 8000 + 11000);
});

test('ranking: score DESC, penalty ASC, finishedAt ASC, username ASC, attemptId ASC', () => {
  const mk = (attemptId, username, score, penaltyMs, finishedAt) => ({ attemptId, username, score, penaltyMs, finishedAt: new Date(finishedAt) });
  const rows = [
    mk('x1', 'zoe', 100, 5000, 10_000),
    mk('x2', 'amy', 100, 5000, 9_000),
    mk('x3', 'bob', 200, 9000, 1_000),
    mk('x4', 'cat', 100, 4000, 99_000),
    mk('x5', 'amy', 100, 5000, 9_000), // exact tie with x2 -> attemptId
  ];
  const sorted = [...rows].sort(compareFinalizedAttempts).map((r) => r.attemptId);
  assert.deepEqual(sorted, ['x3', 'x4', 'x2', 'x5', 'x1']);
});

test('effectiveSubmitTime clamps to the deadline after the grace window', () => {
  const deadline = new Date(100_000);
  assert.equal(effectiveSubmitTime(new Date(99_000), deadline).getTime(), 99_000);
  assert.equal(effectiveSubmitTime(new Date(101_000), deadline).getTime(), 100_000);
});

test('serializeAttempt never exposes answers/score while active; strips internal snapshot fields', () => {
  const contestSnapshot = {
    id: 7, name: 'Test', description: 'd', duration: 30,
    problems: [{ problemId: 'P1', evalType: 'numeric', problem: { id: 'P1', name: 'N', statement: '<p>q</p>', ans: '42', exact: '42', logic: 'hidden', difficulty: 3, tags: ['t'] } }],
  };
  const active = {
    attemptId: 'va_1', contestId: 7, username: 'u', status: 'active',
    startedAt: new Date(0), deadlineAt: new Date(60_000), finishedAt: null, endReason: null,
    contestSnapshot, score: 99, penaltyMs: 123, certified: [{ problemId: 'P1', score: 100 }],
  };
  const view = serializeAttempt(active, { includeProblems: true, now: new Date(30_000) });
  assert.equal(view.status, 'active');
  assert.equal('score' in view, false);
  assert.equal('penaltyMs' in view, false);
  assert.equal('certified' in view, false);
  assert.equal(view.remainingMs, 30_000);
  assert.equal(view.problems[0].statement, '<p>q</p>');
  assert.equal('ans' in view.problems[0], false);
  assert.equal('logic' in view.problems[0], false);
  assert.equal(JSON.stringify(view).includes('"ans"'), false);

  const finished = { ...active, status: 'finished', finishedAt: new Date(50_000), score: 100, solvedCount: 1, penaltyMs: 45_000, certified: [{ problemId: 'P1', status: 'AC', score: 100, elapsedMs: 45_000 }] };
  const fview = serializeAttempt(finished, { includeProblems: false, now: new Date(70_000) });
  assert.equal(fview.score, 100);
  assert.equal(fview.penaltyMs, 45_000);
  assert.equal('problems' in fview, false);
});

test('admin role helper', () => {
  assert.equal(isAdminRole('admin'), true);
  assert.equal(isAdminRole('root'), true);
  assert.equal(isAdminRole('student'), false);
  assert.equal(isAdminRole(undefined), false);
});
