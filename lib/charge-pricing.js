// lib/charge-pricing.js
// Pricing helpers for the Charge "reduce" (play-time) API.
// T counts the current play streak in charged API calls. Each successful call costs
// the fee for the T *before* that call, then increments T.

export const CHARGE_COOLDOWN_MS = 5 * 60 * 1000;
export const CHARGE_NONLINEAR_AFTER = 30;

/**
 * Minutes deducted for one successful reduce call, given T before the call.
 * Base: 1 + T/10 (examples: T=0 -> 1.0, T=1 -> 1.1, T=2 -> 1.2).
 * After T=30 the quadratic term makes the price grow faster. It is C1-continuous
 * at T=30: value 4.0 min and slope 0.1 min per step on both sides.
 */
export function chargeCostMinutes(tBefore) {
  const t = Math.max(0, Number(tBefore) || 0);
  const base = 1 + t / 10;
  if (t <= CHARGE_NONLINEAR_AFTER) return base;
  const over = t - CHARGE_NONLINEAR_AFTER;
  return base + (over * over) / 100;
}

/** Monetary-style rounding for minutes/seconds returned to clients. */
export function roundCharge(value, digits = 6) {
  const p = 10 ** digits;
  return Math.round((Number(value) + Number.EPSILON) * p) / p;
}

/**
 * State transition quote for the next reduce call.
 * A gap strictly greater than S (5 min) resets the streak; exactly S continues it.
 */
export function nextChargeQuote(charge, now = Date.now()) {
  const storedT = Math.max(0, Math.floor(Number(charge?.playTime) || 0));
  const rawLast = charge?.lastReduceAt;
  const last = rawLast ? new Date(rawLast).getTime() : NaN;
  const hasLast = Number.isFinite(last);
  const gapMs = hasLast ? now - last : Infinity;
  const reset = !hasLast || gapMs > CHARGE_COOLDOWN_MS;
  const tBefore = reset ? 0 : storedT;
  const costMinutes = roundCharge(chargeCostMinutes(tBefore), 6);
  return {
    storedT,
    reset,
    gapMs: hasLast ? Math.max(0, gapMs) : null,
    cooldownRemainingMs: hasLast && !reset ? Math.max(0, CHARGE_COOLDOWN_MS - Math.max(0, gapMs)) : 0,
    tBefore,
    tAfter: tBefore + 1,
    costMinutes,
    costSeconds: roundCharge(costMinutes * 60, 6),
  };
}
