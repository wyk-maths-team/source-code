// lib/preferences-schema.js — server-side whitelist for account preferences.
// Values are kept in the same string form localStorage already used, so hydration is lossless.
export const BOOL_PREFS = [
  'compactMode', 'animations', 'ui3d', 'genshinIcons', 'randomAnimation',
  'hideDifficulty', 'showTags', 'pkInviteEnabled', 'goodUI', 'showNekos', 'nekoModeUnlocked',
];
export const ENUM_PREFS = {
  theme: ['light', 'dark', 'scifi'],
  navTheme: ['blue', 'green'],
  fontSize: ['14', '16', '18', '20'],
  stmtAsImage: ['0', '1'],
  uiType: ['default', 'type2'],
  paperFast: ['0', '1'],
  paperUltra: ['0', '1'],
};
export const NUMBER_PREFS = {
  pdfRenderScale: { min: 1, max: 4 },
  osScale: { min: 50, max: 200 },
};
export const NEKO_CATEGORY = /^[a-z0-9_-]{1,32}$/i;
export function validatePrefValue(key, value) {
  if (typeof value !== 'string') return { ok: false, error: 'must be a string' };
  if (value.length > 8000) return { ok: false, error: 'too long' };
  if (BOOL_PREFS.includes(key)) return value === 'true' || value === 'false' ? { ok: true, value } : { ok: false, error: 'must be true/false' };
  if (Object.prototype.hasOwnProperty.call(ENUM_PREFS, key)) return ENUM_PREFS[key].includes(value) ? { ok: true, value } : { ok: false, error: 'value not allowed' };
  if (Object.prototype.hasOwnProperty.call(NUMBER_PREFS, key)) {
    const n = Number(value);
    const r = NUMBER_PREFS[key];
    if (!Number.isFinite(n) || n < r.min || n > r.max) return { ok: false, error: 'out of range' };
    return { ok: true, value: String(value) };
  }
  if (key === 'nekoCategory') return NEKO_CATEGORY.test(value) ? { ok: true, value } : { ok: false, error: 'invalid category' };
  if (key === 'osDetailRules') {
    try { const v = JSON.parse(value); if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, error: 'must be an object' }; return { ok: true, value }; } catch { return { ok: false, error: 'invalid JSON' }; }
  }
  if (key === 'problemFilterTags') {
    try { const v = JSON.parse(value); if (!Array.isArray(v) || v.length > 200 || v.some(x => typeof x !== 'string' || x.length > 80)) return { ok: false, error: 'must be a short string array' }; return { ok: true, value }; } catch { return { ok: false, error: 'invalid JSON' } }
  }
  return { ok: false, error: 'unknown preference' };
}
export function validatePrefPatch(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'prefs must be an object' };
  const out = {};
  for (const key of Object.keys(obj)) {
    const r = validatePrefValue(key, obj[key]);
    if (!r.ok) return { ok: false, error: key + ': ' + r.error };
    out[key] = r.value;
  }
  return { ok: true, value: out };
}
export const PREF_KEYS = [...BOOL_PREFS, ...Object.keys(ENUM_PREFS), ...Object.keys(NUMBER_PREFS), 'nekoCategory', 'osDetailRules', 'problemFilterTags'];