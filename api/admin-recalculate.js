// api/admin-recalculate.js
// Admin-only maintenance endpoint. Rebuilds passed/failed states for every user from submissions.
import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { wrapHandler } from '../lib/errors.js';
import { auditLog } from '../lib/audit.js';
import { recomputeAllUserStates } from '../lib/state-recalc.js';
import { invalidateAllUserRatingCache } from '../lib/userRating.js';
import { invalidateAllUserStatsCache } from '../lib/achievements.js';

async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ success: false, message: 'Method not allowed' });
  }
  if (!(await applyRateLimit(req, res))) return;
  const decoded = await verifyToken(req);
  // 全站所有学生的解题状态重算属于全局维护，只允许 root 触发。
  if (!decoded || decoded.role !== 'root') {
    return res.status(403).json({ success: false, message: 'Root only' });
  }
  const action = String(req.query.action || req.body?.action || 'syncSolves');
  if (action !== 'syncSolves') return res.status(400).json({ success: false, message: 'Unknown action' });

  const db = await connectToDatabase();
  try {
    const dryRun = req.query.dryRun === '1' || req.body?.dryRun === true;
    const result = await recomputeAllUserStates(db, { dryRun });
    if (!dryRun) {
      invalidateAllUserRatingCache();
      invalidateAllUserStatsCache();
      await auditLog(db, 'recalculate_user_states', {
        changedUsers: result.changedUsers, usersProcessed: result.usersProcessed,
        submissionsScanned: result.submissionsScanned, changedEntries: result.changedEntries,
        statesBefore: result.statesBefore, statesAfter: result.statesAfter,
        durationMs: result.durationMs,
      }, decoded.username, 'info');
    }
    return res.status(200).json({ ...result, message: dryRun ? 'Dry run complete' : 'Solves synchronized with submissions' });
  } catch (err) {
    console.error('[admin-recalculate] failed:', err);
    return res.status(500).json({ success: false, message: 'Recalculation failed: ' + (err && err.message ? err.message : 'unknown error') });
  }
}

export default wrapHandler(handler);
