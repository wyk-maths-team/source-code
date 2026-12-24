import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CHARGE_COOLDOWN_MS, chargeGrowthRate, chargeMultiplier, chargeActualSeconds, chargeCostMinutes, nextChargeQuote } from '../lib/charge-pricing.js';
const near = (a,b,eps=1e-9) => assert.ok(Math.abs(a-b)<eps, a+' != '+b);
test('growth rate is T/10 up to 30: 0%, 10%, 20%, ..., 300%', () => {
  near(chargeGrowthRate(0),0); near(chargeGrowthRate(1),0.1); near(chargeGrowthRate(2),0.2); near(chargeGrowthRate(30),3);
  near(chargeMultiplier(0),1); near(chargeMultiplier(1),1.1); near(chargeMultiplier(30),4);
});
test('actual deduction multiplies the requested duration by 1 + growth rate', () => {
  near(chargeActualSeconds(60,0),60);
  near(chargeActualSeconds(60,1),66);
  near(chargeActualSeconds(60,2),72);
  near(chargeActualSeconds(120,1),132);
  near(chargeActualSeconds(30,1),33);
  near(chargeActualSeconds(300,1),330);
});
test('growth accelerates non-linearly after T=30 and stays continuous', () => {
  near(chargeGrowthRate(30),3); near(chargeGrowthRate(31),3.11); near(chargeGrowthRate(40),5); near(chargeGrowthRate(50),9);
  near(chargeMultiplier(31),4.11); near(chargeActualSeconds(60,40),360); near(chargeActualSeconds(120,40),720);
  assert.ok(chargeMultiplier(41)-chargeMultiplier(40) > chargeMultiplier(31)-chargeMultiplier(30));
  near(chargeCostMinutes(1),1.1);
});
test('cooldown is five minutes; exactly S continues, more than S resets before pricing', () => {
  assert.equal(CHARGE_COOLDOWN_MS,300000); const t0=1_800_000_000_000;
  const first=nextChargeQuote({},t0,60); assert.deepEqual([first.tBefore,first.tAfter,first.growthRate,first.multiplier,first.costSeconds], [0,1,0,1,60]);
  const active={playTime:1,lastReduceAt:new Date(t0)}; const second=nextChargeQuote(active,t0+1000,60);
  assert.deepEqual([second.tBefore,second.tAfter,second.growthRate,second.multiplier,second.costSeconds,second.reset], [1,2,0.1,1.1,66,false]);
  const exactlyS=nextChargeQuote(active,t0+CHARGE_COOLDOWN_MS,60); assert.deepEqual([exactlyS.tBefore,exactlyS.tAfter,exactlyS.costSeconds,exactlyS.reset], [1,2,66,false]);
  const expired=nextChargeQuote(active,t0+CHARGE_COOLDOWN_MS+1,60); assert.deepEqual([expired.tBefore,expired.tAfter,expired.costSeconds,expired.reset], [0,1,60,true]);
});
test('quote scales with requested duration and uses T before incrementing', () => {
  const now=Date.now(); const q=nextChargeQuote({playTime:40,lastReduceAt:new Date(now-1000)},now,120);
  assert.deepEqual([q.tBefore,q.tAfter,q.growthRate,q.multiplier,q.requestedSeconds,q.costSeconds,q.costMinutes], [40,41,5,6,120,720,12]);
});
test('Charge API accepts fractional minutes, removes ceil, and UI previews requested x multiplier', () => {
  const api=fs.readFileSync('api/charge.js','utf8'), ui=fs.readFileSync('assets/js/pages/charge.js','utf8'), html=fs.readFileSync('charge.html','utf8');
  assert.doesNotMatch(api, /Math\.ceil\(Number\(body\.minutes\)\)/);
  assert.match(api, /const requestedMinutes = Number\(body\.minutes\)/);
  assert.match(api, /nextChargeQuote\(c, now, requestedSeconds\)/);
  assert.match(api, /removedSeconds: delta/);
  assert.match(ui, /requestedMinutes \* multiplier/);
  assert.match(ui, /minutes: requestedMinutes/);
  assert.match(html, /id="reduceSlider"/);
});