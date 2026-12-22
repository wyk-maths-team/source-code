// api/preferences.js — per-account UI preferences (theme, layout, editor switches).
// GET returns stored prefs; PUT/POST/PATCH validates a whitelist and merges into userdata.prefs.
import { connectToDatabase } from './_db.js';
import { verifyToken } from '../lib/auth.js';
import { wrapHandler } from '../lib/errors.js';
import { applyRateLimit } from '../lib/rateLimit.js';
import { validatePrefPatch, PREF_KEYS } from '../lib/preferences-schema.js';

async function handler(req, res) {
  if (!(await applyRateLimit(req, res, { name: 'preferences', max: 120, windowMs: 60000, banMs: 10000 }))) return;
  const user = await verifyToken(req);
  if (!user) return res.status(401).json({ success: false, code: 'UNAUTHORIZED', message: 'Unauthorized' });
  const db = await connectToDatabase();
  const col = db.collection('userdata');
  if (req.method === 'GET') {
    const doc = await col.findOne({ username: user.username }, { projection: { prefs: 1, prefsUpdatedAt: 1, _id: 0 } });
    const raw = doc && doc.prefs && typeof doc.prefs === 'object' ? doc.prefs : {};
    const prefs = {};
    for (const k of PREF_KEYS) if (Object.prototype.hasOwnProperty.call(raw, k)) prefs[k] = raw[k];
    return res.status(200).json({ success: true, prefs, exists: !!(doc && doc.prefs), updatedAt: doc && doc.prefsUpdatedAt || null, keys: PREF_KEYS });
  }
  if (req.method === 'PUT' || req.method === 'POST' || req.method === 'PATCH') {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const patchInput = body.prefs && typeof body.prefs === 'object' && !Array.isArray(body.prefs) ? body.prefs : body;
    const checked = validatePrefPatch(patchInput);
    if (!checked.ok) return res.status(400).json({ success: false, message: checked.error });
    const keys = Object.keys(checked.value);
    if (!keys.length) return res.status(400).json({ success: false, message: 'No preferences supplied' });
    const now = new Date();
    const $set = { prefsUpdatedAt: now };
    for (const k of keys) $set['prefs.' + k] = checked.value[k];
    await col.updateOne({ username: user.username }, { $set }, { upsert: true });
    return res.status(200).json({ success: true, saved: keys, prefs: checked.value, updatedAt: now });
  }
  return res.status(405).json({ success: false, message: 'Method not allowed' });
}
export default wrapHandler(handler);
