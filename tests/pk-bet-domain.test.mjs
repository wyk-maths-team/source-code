import test from 'node:test';
import assert from 'node:assert/strict';
import { PK_BET_RULES, poolForStake, scoreSubmissions, subsidyFactor, computeSettlement, targetDifficultyForRatings } from '../lib/pk-bet-domain.js';

const start = new Date('2026-01-01T00:00:00Z');
const room = { startAt: start, problemIds: ['HA1','MO2','IP3'], problemDifficulties: [4,5,6], prize: 19800, players: [
  { username:'alice', rating:1600, stake:10000 }, { username:'bob', rating:1500, stake:10000 } ] };
const at = sec => new Date(start.getTime() + sec * 1000);

test('1% fee is floored and pool is conserved', () => {
  assert.deepEqual(poolForStake(10000), { pool:20000, fee:200, prize:19800 });
  assert.deepEqual(poolForStake(12345), { pool:24690, fee:246, prize:24444 });
  assert.throws(() => poolForStake(0));
});

test('last submission of any verdict replaces earlier AC; SE and pending do not', () => {
  const rows = scoreSubmissions(room, [
    { _id:'1', username:'alice', problemId:'HA1', status:'AC', timestamp:at(10) },
    { _id:'2', username:'alice', problemId:'HA1', status:'WA', timestamp:at(20) },
    { _id:'3', username:'alice', problemId:'MO2', status:'AC', timestamp:at(30) },
    { _id:'4', username:'alice', problemId:'MO2', status:'SE', timestamp:at(40) },
    { _id:'5', username:'bob', problemId:'IP3', status:'PS60', timestamp:at(50) },
    { _id:'6', username:'bob', problemId:'IP3', status:'Pending', timestamp:at(60) },
  ]);
  assert.equal(rows.length, 3);
  const a1 = rows.find(x => x.username==='alice' && x.problemId==='HA1');
  const a2 = rows.find(x => x.username==='alice' && x.problemId==='MO2');
  assert.equal(a1.status,'WA'); assert.equal(a1.weighted,0); assert.equal(a1.verdict,'WA');
  assert.equal(a2.status,'AC'); assert.equal(a2.score,100); assert.equal(a2.timeSec,31);
  assert.ok(a2.weighted > 0);
  const b = rows.find(x => x.username==='bob');
  assert.equal(b.status,'PS60'); assert.equal(b.score,60); assert.equal(b.difficulty,6);
});

test('same-second submissions use stable id tie-breaker', () => {
  const rows = scoreSubmissions(room, [
    { _id:'2', username:'alice', problemId:'HA1', status:'AC', timestamp:at(10) },
    { _id:'1', username:'alice', problemId:'HA1', status:'WA', timestamp:at(10) },
  ]);
  assert.equal(rows[0].status,'AC');
});

test('subsidy uses permanent balances, capped at 1.25 and preserves pool', () => {
  assert.equal(subsidyFactor(100000, 0, .5), 1.25);
  assert.equal(subsidyFactor(0, 100000, .5), 1);
  assert.ok(subsidyFactor(100000, 0, .95) * .95 < 1);
  const s = computeSettlement(room, [
    { username:'alice', problemId:'HA1', weighted:4000 },
    { username:'bob', problemId:'HA1', weighted:1000 },
  ], { alice:100000, bob:0 });
  assert.equal(s.isDraw,false); assert.equal(s.weakIdx,1); assert.equal(s.strongIdx,0);
  assert.ok(s.F >= 1 && s.F <= 1.25);
  assert.equal(s.weakPrize + s.strongPrize,room.prize);
  assert.ok(s.strongPrize >= 0 && s.weakPrize >= 0);
});

test('0-0 is a draw; no free imbalance when permanent balances equal', () => {
  const s = computeSettlement(room, [], { alice:5000, bob:5000 });
  assert.equal(s.isDraw,true); assert.equal(s.F,1); assert.equal(s.weakPrize,s.strongPrize);
  assert.equal(s.weakPrize+s.strongPrize,room.prize);
});

test('PK target range lowers the hard ceiling to 5 without changing normal pairs', () => {
  assert.equal(PK_BET_RULES.maxTargetDifficulty,5);
  assert.equal(targetDifficultyForRatings(1000,1000),2);
  assert.equal(targetDifficultyForRatings(1500,1500),3);
  assert.equal(targetDifficultyForRatings(1900,1900),5);
  assert.equal(targetDifficultyForRatings(3000,3000),5);
  assert.equal(targetDifficultyForRatings(2600,1000),3);
  assert.ok(targetDifficultyForRatings(1700,1400) <= 4);
});
