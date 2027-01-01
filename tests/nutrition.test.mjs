import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nutritionRollupDay, hydrationRollupDay, nutritionListDays, hydrationListDays, isNutritionScopeError } from '../lib/nutrition.ts';
import { mergeDaily } from '../lib/dailyMerge.ts';

const civil = { date: { year: 2027, month: 1, day: 1 } };
test('nutrition dailyRollUp parses kcal/macros/fiber/sugar', () => {
  const d = nutritionRollupDay({ civilStartTime: civil, nutritionLog: {
    energy: { kcalSum: 1450 }, totalCarbohydrate: { gramsSum: 180 }, totalFat: { gramsSum: 55 },
    nutrients: [
      { nutrient: 'PROTEIN', quantity: { gramsSum: 92 } },
      { nutrient: 'DIETARY_FIBER', quantity: { gramsSum: 21 } },
      { nutrient: 'SUGAR', quantity: { gramsSum: 34 } },
    ] } });
  assert.deepEqual(d, { date: '2027-01-01', foodKcal: 1450, carbsG: 180, fatG: 55, proteinG: 92, fiberG: 21, sugarG: 34 });
});
test('hydration dailyRollUp parses water ml (3L case)', () => {
  assert.deepEqual(
    hydrationRollupDay({ civilStartTime: civil, hydrationLog: { amountConsumed: { millilitersSum: 3000 } } }),
    { date: '2027-01-01', waterMl: 3000 });
});
test('zero rollup day returns undefined so Apple fallback survives', () => {
  assert.equal(nutritionRollupDay({ civilStartTime: civil, nutritionLog: { energy: { kcalSum: 0 } } }), undefined);
  assert.equal(hydrationRollupDay({ civilStartTime: civil, hydrationLog: { amountConsumed: { millilitersSum: 0 } } }), undefined);
});
test('list points aggregate per civil date', () => {
  const n = nutritionListDays([
    { nutritionLog: { interval: { civilStartTime: civil }, energy: { kcal: 500 }, totalCarbohydrate: { grams: 60 }, totalFat: { grams: 20 }, nutrients: [{ nutrient: 'PROTEIN', quantity: { grams: 30 } }] } },
    { nutritionLog: { interval: { civilStartTime: civil }, energy: { kcal: 700 }, nutrients: [{ nutrient: 'PROTEIN', quantity: { grams: 40 } }] } },
  ]);
  assert.equal(n[0].foodKcal, 1200); assert.equal(n[0].proteinG, 70);
  const h = hydrationListDays([
    { hydrationLog: { interval: { civilStartTime: civil }, amountConsumed: { milliliters: 1000 } } },
    { hydrationLog: { interval: { civilStartTime: civil }, amountConsumed: { milliliters: 2000 } } },
  ]);
  assert.equal(h[0].waterMl, 3000);
});
test('Google direct wins over Apple copy; Apple fills missing days', () => {
  const out = mergeDaily(
    [{ date: '2027-01-01', foodKcal: 1450, waterMl: 3000, proteinG: 92 }],
    [{ date: '2027-01-01', foodKcal: 442, waterMl: 2000, walkingSpeedKmh: 4.2 },
     { date: '2026-12-31', foodKcal: 900, waterMl: 1500 }],
    '2027-01-01');
  const today = out.find(d => d.date === '2027-01-01');
  assert.equal(today.foodKcal, 1450); assert.equal(today.waterMl, 3000);
  assert.equal(today.walkingSpeedKmh, 4.2); // walking still Apple copy
  assert.equal(out.find(d => d.date === '2026-12-31').waterMl, 1500);
});
test('403 nutrition diag is scope error needing re-consent', () => {
  assert.equal(isNutritionScopeError({ type: 'nutrition-log', ok: false, status: 403 }), true);
  assert.equal(isNutritionScopeError({ type: 'steps', ok: false, status: 403 }), false);
  assert.equal(isNutritionScopeError({ type: 'hydration-log', ok: true, status: 200 }), false);
});
