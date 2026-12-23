// lib/state-recalc.js
// Rebuild every user's passed/failed problem states from the submission ledger.
// Rules mirror live submission updates:
//   - AC => passed (and once passed it stays passed);
//   - WA / partial / violation / legacy marked-wrong => failed unless already passed;
//   - system errors (SE) are ignored;
//   - submissions for problems that no longer exist are ignored.
import { statusOf } from './submission-status.js';

export function deriveStatesByUser(submissions, validProblemIds = null) {
  const byUser = new Map();
  for (const sub of submissions || []) {
    const username = String(sub?.username || '').trim();
    const pid = String(sub?.problemId || '').trim();
    if (!username || !pid) continue;
    if (validProblemIds && !validProblemIds.has(pid)) continue;
    const status = statusOf(sub);
    if (status === 'SE') continue;
    let states = byUser.get(username);
    if (!states) { states = {}; byUser.set(username, states); }
    if (status === 'AC') states[pid] = 'passed';
    else if (states[pid] !== 'passed') states[pid] = 'failed';
  }
  return byUser;
}

function sameStates(a, b) {
  const ak = Object.keys(a || {}), bk = Object.keys(b || {});
  if (ak.length !== bk.length) return false;
  for (const k of ak) if (!Object.prototype.hasOwnProperty.call(b, k) || a[k] !== b[k]) return false;
  return true;
}

function tally(states, out) {
  for (const v of Object.values(states || {})) {
    if (v === 'passed') out.passed++;
    else if (v === 'failed') out.failed++;
    else out.other++;
  }
}

export async function recomputeAllUserStates(db, { dryRun = false, now = new Date() } = {}) {
  const started = Date.now();
  const [problemRows, userRows, statsRows] = await Promise.all([
    db.collection('problems').find({}, { projection: { _id: 0, id: 1 } }).toArray(),
    db.collection('users').find({}, { projection: { _id: 0, username: 1 } }).toArray(),
    db.collection('userstats').find({}).toArray(),
  ]);
  const validIds = new Set(problemRows.map(p => String(p.id)));
  const subs = await db.collection('submissions').find({}, {
    projection: { username: 1, problemId: 1, status: 1, score: 1, correct: 1, systemError: 1, violation: 1, marked: 1, type: 1 },
  }).toArray();
  const derived = deriveStatesByUser(subs, validIds);
  const statsByUser = new Map(statsRows.map(d => [d.username, d]));
  const usernames = new Set([
    ...userRows.map(u => u.username).filter(Boolean),
    ...statsRows.map(d => d.username).filter(Boolean),
    ...derived.keys(),
  ]);
  const before = { passed: 0, failed: 0, other: 0 };
  const after = { passed: 0, failed: 0, other: 0 };
  const ops = [];
  let changedUsers = 0, unchangedUsers = 0, addedStates = 0, removedStates = 0, flippedStates = 0, newStatsDocs = 0;
  const changeSamples = [];
  for (const username of [...usernames].sort()) {
    const oldStates = statsByUser.get(username)?.states || {};
    const newStates = derived.get(username) || {};
    tally(oldStates, before); tally(newStates, after);
    if (sameStates(oldStates, newStates)) { unchangedUsers++; continue; }
    changedUsers++;
    if (!statsByUser.has(username)) newStatsDocs++;
    for (const [pid, oldVal] of Object.entries(oldStates)) {
      if (!(pid in newStates)) { removedStates++; changeSamples.length < 15 && changeSamples.push({ username, problemId: pid, from: oldVal, to: null }); }
      else if (newStates[pid] !== oldVal) { flippedStates++; changeSamples.length < 15 && changeSamples.push({ username, problemId: pid, from: oldVal, to: newStates[pid] }); }
    }
    for (const pid of Object.keys(newStates)) if (!(pid in oldStates)) addedStates++;
    if (!dryRun) {
      // Clear materialized rating data: even if solvedCount happens to stay equal, the set changed.
      ops.push({ updateOne: { filter: { username }, update: {
        $set: { username, states: newStates, statesSyncedAt: now },
        $unset: { rating: '', ratingMeta: '', ratingSolvedCount: '', ratingUpdatedAt: '' },
        $setOnInsert: { createdAt: now },
      }, upsert: true } });
    }
  }
  let modifiedCount = 0, upsertedCount = 0;
  if (!dryRun) {
    // Ordered so the final counts reflect every write; chunks keep request sizes bounded.
    for (let i = 0; i < ops.length; i += 100) {
      const r = await db.collection('userstats').bulkWrite(ops.slice(i, i + 100), { ordered: false });
      modifiedCount += r.modifiedCount || 0; upsertedCount += r.upsertedCount || 0;
    }
    if (modifiedCount + upsertedCount !== changedUsers) throw new Error('userstats write count mismatch: ' + (modifiedCount + upsertedCount) + ' != ' + changedUsers);
  }
  return {
    success: true, dryRun, processedAt: now.toISOString(), durationMs: Date.now() - started,
    problemsInBank: validIds.size, submissionsScanned: subs.length, usersProcessed: usernames.size,
    changedUsers, unchangedUsers, newStatsDocs,
    changedEntries: { added: addedStates, removed: removedStates, flipped: flippedStates },
    statesBefore: before, statesAfter: after, changeSamples,
    written: dryRun ? 0 : modifiedCount + upsertedCount,
  };
}
