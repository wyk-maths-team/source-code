import test from 'node:test';
import assert from 'node:assert/strict';
import '../assets/js/map-answer-lock.js';

const lock = globalThis.MojMapAnswerLock;
function memoryStorage() {
  const m = new Map();
  return {
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { m.set(String(k), String(v)); },
    removeItem(k) { m.delete(k); },
    dump() { return m; }
  };
}
function fixture() {
  return {
    starts: [{ x: 1, y: 1 }],
    links: [
      { a: 'A', b: 'B', type: 'normal' },
      { a: 'B', b: 'C', type: 'normal' },
      { a: 'A', b: 'G1', type: 'normal' },
      { a: 'A', b: 'G2', type: 'normal' },
      { a: 'G1', b: 'D', type: 'gate' },
      { a: 'G1', b: 'H', type: 'gate' },
      { a: 'G2', b: 'H', type: 'gate' }
    ],
    steles: [
      { id: 'A', x: 1, y: 1, problems: ['P1', 'P2', 'P3'], cleared: ['P1'], solved: 1 },
      { id: 'B', x: 2, y: 1, problems: ['P4', 'P5'], cleared: [], solved: 0 },
      { id: 'C', x: 3, y: 1, problems: ['P6'], cleared: [], solved: 0 },
      { id: 'G1', x: 4, y: 1, problems: ['G1p'], cleared: ['G1p'], solved: 1 },
      { id: 'G2', x: 5, y: 1, problems: ['g2a', 'g2b'], cleared: ['g2a'], solved: 1 },
      { id: 'D', x: 6, y: 1, problems: ['P7', 'P8'], cleared: [], solved: 0 },
      { id: 'H', x: 7, y: 1, problems: ['P9'], cleared: [], solved: 0 },
      { id: 'U', x: null, y: null, problems: ['UNPLACED'], cleared: [], solved: 0 }
    ]
  };
}

test('X = tasks in unlocked placed steles that are not cleared; locked/unfinished gates/unplaced excluded', () => {
  const s = fixture();
  assert.deepEqual(lock.activeProblemIds(s), ['P2', 'P3', 'P4', 'P5', 'g2b', 'P7', 'P8']);
  assert.equal(lock.isUnlocked(s.steles[0], s.steles, s.links, s.starts), true);
  assert.equal(lock.isUnlocked(s.steles[1], s.steles, s.links, s.starts), true); // one marked normal predecessor
  assert.equal(lock.isUnlocked(s.steles[2], s.steles, s.links, s.starts), false); // B unfinished
  assert.equal(lock.isUnlocked(s.steles[5], s.steles, s.links, s.starts), true); // only gate source G1 is complete
  assert.equal(lock.isUnlocked(s.steles[6], s.steles, s.links, s.starts), false); // G2 not complete
});

test('snapshot writes only to target username and reads exact ids', () => {
  const storage = memoryStorage();
  const cache = lock.writeMapSnapshot('chris', 'HA', true, fixture(), storage, 1234);
  assert.equal(cache.username, 'chris');
  assert.equal(cache.maps.HA.updatedAt, 1234);
  assert.deepEqual(cache.maps.HA.problemIds, ['P2', 'P3', 'P4', 'P5', 'g2b', 'P7', 'P8']);
  assert.equal(lock.storageKey('chris'), 'moj:mapSubmissionLock:v1:chris');
  assert.deepEqual(lock.readProtectedProblemIds('chris', storage), ['P2', 'P3', 'P4', 'P5', 'g2b', 'P7', 'P8']);
  assert.equal(lock.isProblemLocked('chris', 'P5', storage), true);
  // Other non-target usernames have no cache and normal behaviour.
  assert.deepEqual(lock.readProtectedProblemIds('alex', storage), []);
  assert.equal(lock.isProblemLocked('alex', 'P5', storage), false);
});

test('maps merge by username/map, completing removes the id, locked and finished remain queryable', () => {
  const storage = memoryStorage();
  const s = fixture();
  lock.writeMapSnapshot('chris', 'HA', true, s, storage, 1);
  lock.writeMapSnapshot('chris', 'MO', true, { steles: [{ id: 'M1', x: 1, y: 1, problems: ['M-A', 'M-B'], cleared: ['M-A'], solved: 1 }], links: [], starts: [{ x: 1, y: 1 }] }, storage, 2);
  assert.deepEqual(lock.readProtectedProblemIds('chris', storage), ['P2', 'P3', 'P4', 'P5', 'g2b', 'P7', 'P8', 'M-B']);
  assert.equal(lock.isProblemLocked('chris', 'M-B', storage), true);
  // P6 is locked in C, P1 already finished, UNPLACED not on map: all normal.
  for (const id of ['P6', 'P1', 'P9', 'UNPLACED']) assert.equal(lock.isProblemLocked('chris', id, storage), false);
  // chris clears P4 on the HA map: B now has one mark and unlocks C; P4 leaves X but new C.P6 enters X.
  s.steles.find(n => n.id === 'B').cleared = ['P4'];
  s.steles.find(n => n.id === 'B').solved = 1;
  lock.writeMapSnapshot('chris', 'HA', true, s, storage, 3);
  assert.equal(lock.isProblemLocked('chris', 'P4', storage), false); // completed => normal query
  assert.equal(lock.isProblemLocked('chris', 'P5', storage), true); // still unfinished in B
  assert.equal(lock.isProblemLocked('chris', 'P6', storage), true); // C is now doable, add to X
  assert.equal(lock.isProblemLocked('chris', 'M-B', storage), true); // MO snapshot preserved
  // Gate G2 is still unfinished => H remains locked.
  assert.equal(lock.isProblemLocked('chris', 'P9', storage), false);
});

test('policy disabled removes only that user cache; corrupt/cross-user data fails closed to normal list', () => {
  const storage = memoryStorage();
  lock.writeMapSnapshot('chris', 'HA', true, fixture(), storage, 1);
  lock.writeMapSnapshot('chris', 'HA', false, fixture(), storage, 2);
  assert.equal(storage.getItem(lock.storageKey('chris')), null);
  assert.deepEqual(lock.readProtectedProblemIds('chris', storage), []);
  storage.setItem(lock.storageKey('chris'), '{bad json');
  assert.deepEqual(lock.readProtectedProblemIds('chris', storage), []);
  storage.setItem(lock.storageKey('chris'), JSON.stringify({ version: 1, username: 'alex', maps: { HA: { problemIds: ['P2'] } } }));
  assert.deepEqual(lock.readProtectedProblemIds('chris', storage), []);
  assert.deepEqual(lock.readProtectedProblemIds('alex', storage), []);
  // A separately keyed alex cache is never applied to chris.
  storage.setItem(lock.storageKey('alex'), JSON.stringify({ version: 1, username: 'alex', maps: { HA: { problemIds: ['P4'] } } }));
  assert.deepEqual(lock.readProtectedProblemIds('alex', storage), ['P4']);
  assert.deepEqual(lock.readProtectedProblemIds('chris', storage), []);
});
