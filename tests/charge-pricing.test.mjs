import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CHARGE_COOLDOWN_MS, chargeCostMinutes, nextChargeQuote } from '../lib/charge-pricing.js';
test('charge cost follows 1 + T/10 before nonlinear zone', () => {
  assert.equal(chargeCostMinutes(0), 1);
  assert.ok(Math.abs(chargeCostMinutes(1) - 1.1) < 1e-12);
  assert.ok(Math.abs(chargeCostMinutes(2) - 1.2) < 1e-12);
  assert.ok(Math.abs(chargeCostMinutes(30) - 4) < 1e-12);
});
test('charge cost accelerates non-linearly after T=30 and stays continuous', () => {
  assert.ok(Math.abs(chargeCostMinutes(31) - 4.11) < 1e-12);
  assert.ok(Math.abs(chargeCostMinutes(40) - 6) < 1e-12);
  assert.ok(Math.abs(chargeCostMinutes(50) - 10) < 1e-12);
  assert.ok(chargeCostMinutes(41) - chargeCostMinutes(40) > chargeCostMinutes(31) - chargeCostMinutes(30));
});
test('cooldown is five minutes; exactly S continues, more than S resets before pricing', () => {
  assert.equal(CHARGE_COOLDOWN_MS, 300000);
  const t0 = 1_800_000_000_000;
  const first = nextChargeQuote({}, t0);
  assert.deepEqual([first.tBefore, first.tAfter, first.costMinutes, first.costSeconds], [0, 1, 1, 60]);
  const active = { playTime: 1, lastReduceAt: new Date(t0) };
  const second = nextChargeQuote(active, t0 + 1000);
  assert.deepEqual([second.tBefore, second.tAfter, second.costMinutes, second.costSeconds, second.reset], [1, 2, 1.1, 66, false]);
  const exactlyS = nextChargeQuote(active, t0 + CHARGE_COOLDOWN_MS);
  assert.deepEqual([exactlyS.tBefore, exactlyS.tAfter, exactlyS.costMinutes, exactlyS.reset], [1, 2, 1.1, false]);
  const expired = nextChargeQuote(active, t0 + CHARGE_COOLDOWN_MS + 1);
  assert.deepEqual([expired.tBefore, expired.tAfter, expired.costMinutes, expired.costSeconds, expired.reset], [0, 1, 1, 60, true]);
});
test('nonlinear pricing uses T before the call and increments T after it', () => {
  const now = Date.now(); const q = nextChargeQuote({ playTime: 40, lastReduceAt: new Date(now - 1000) }, now);
  assert.deepEqual([q.tBefore, q.tAfter, q.costMinutes, q.costSeconds], [40, 41, 6, 360]);
});
test('Charge UI and API no longer round minutes up to integers', () => {
  const api = fs.readFileSync('api/charge.js','utf8'); const ui = fs.readFileSync('assets/js/pages/charge.js','utf8');
  assert.doesNotMatch(api, /Math\.ceil\(Number\(body\.minutes\)\)/);
  assert.match(api, /nextChargeQuote\(c, now\)/);
  assert.match(api, /'charge\.playTime': quote\.tAfter/);
  assert.match(ui, /nextCostMinutes/);
  assert.doesNotMatch(ui, /Math\.ceil\(Number\(reduceSlider/);
});