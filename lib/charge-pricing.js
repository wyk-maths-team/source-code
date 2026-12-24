// lib/charge-pricing.js
// Pricing helpers for the Charge "reduce" (game-play time) API.
// Each API call requests a duration X seconds. Its actual deduction is X * (1 + growthRate(T_before)).
// T counts consecutive successful calls; after the call, T increments by one.

export const CHARGE_COOLDOWN_MS = 5 * 60 * 1000;
export const CHARGE_NONLINEAR_AFTER = 30;

/**
 * Growth ratio added on top of the requested duration, given T before this call.
 * T <= 30: growth = T / 10  -> multiplier 1 + T/10 (0%, 10%, 20%, ...).
 * T > 30:  an extra quadratic term makes the multiplier grow faster. It is
 * C1-continuous at T=30: multiplier 4.0 and slope 0.1 per step on both sides.
 */
export function chargeGrowthRate(tBefore) {
  const t = Math.max(0, Number(tBefore) || 0);
  const base = t / 10;
  if (t <= CHARGE_NONLINEAR_AFTER) return base;
  const over = t - CHARGE_NONLINEAR_AFTER;
  return base + (over * over) / 100;
}

export function chargeMultiplier(tBefore) {
  return 1 + chargeGrowthRate(tBefore);
}

/** Monetary-style rounding for minutes/seconds returned to clients. */
export function roundCharge(value, digits = 6) {
  const p = 10 ** digits;
  return Math.round((Number(value) + Number.EPSILON) * p) / p;
}

/** Actual seconds deducted for a requested number of seconds X at this T. */
export function chargeActualSeconds(requestedSeconds, tBefore) {
  const requested = Math.max(0, Number(requestedSeconds) || 0);
  return roundCharge(requested * chargeMultiplier(tBefore), 6);
}

/** Actual minutes deducted for a requested one-minute call (backward-compatible helper). */
export function chargeCostMinutes(tBefore) {
  return roundCharge(chargeActualSeconds(60, tBefore) / 60, 9);
}

/**
 * State transition quote for the next reduce call with requestedSeconds (default X=60s).
 * A gap strictly greater than S (5 min) resets the streak; exactly S continues it.
 */
export function nextChargeQuote(charge, now = Date.now(), requestedSeconds = 60) {
  const storedT = Math.max(0, Math.floor(Number(charge?.playTime) || 0));
  const rawLast = charge?.lastReduceAt;
  const last = rawLast ? new Date(rawLast).getTime() : NaN;
  const hasLast = Number.isFinite(last);
  const gapMs = hasLast ? now - last : Infinity;
  const reset = !hasLast || gapMs > CHARGE_COOLDOWN_MS;
  const tBefore = reset ? 0 : storedT;
  const requested = Math.max(0, Number(requestedSeconds) || 0);
  const growthRate = roundCharge(chargeGrowthRate(tBefore), 9);
  const multiplier = roundCharge(1 + growthRate, 9);
  const costSeconds = chargeActualSeconds(requested, tBefore);
  return {
    storedT,
    reset,
    gapMs: hasLast ? Math.max(0, gapMs) : null,
    cooldownRemainingMs: hasLast && !reset ? Math.max(0, CHARGE_COOLDOWN_MS - Math.max(0, gapMs)) : 0,
    tBefore,
    tAfter: tBefore + 1,
    requestedSeconds: requested,
    growthRate,
    multiplier,
    costSeconds,
    costMinutes: roundCharge(costSeconds / 60, 9),
  };
}
