// Direct Google Health nutrition/hydration parsing.
// Scope: googlehealth.nutrition.readonly covers food, food-measurement-unit,
// hydration-log and nutrition-log (Google Health API data-types table).
// dailyRollUp returns NutritionLogRollupValue / HydrationLogRollupValue:
// energy.kcalSum, totalCarbohydrate.gramsSum, totalFat.gramsSum,
// nutrients[].quantity.gramsSum, amountConsumed.millilitersSum.
// List points use kcal / grams / milliliters. Both shapes handled.

type AnyRec = Record<string, any>;
const num = (v: any): number | undefined =>
  typeof v === 'number' && isFinite(v) ? v :
  typeof v === 'string' && v.trim() !== '' && !isNaN(+v) ? +v : undefined;
const pick = (o: any, keys: string[]) => {
  for (const k of keys) { const v = num(k.split('.').reduce((a, c) => a?.[c], o)); if (v !== undefined) return v; }
  return undefined;
};
export function civilDate(s: any): string {
  if (!s) return '';
  if (typeof s === 'string') return s.slice(0, 10);
  const d = s.date && typeof s.date === 'object' ? s.date : s;
  return d?.year ? `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}` : '';
}
const NUTRIENT_FIELD: Record<string, string> = {
  PROTEIN: 'proteinG', DIETARY_FIBER: 'fiberG', FIBER: 'fiberG',
  SUGAR: 'sugarG', TOTAL_SUGAR: 'sugarG', CARBOHYDRATE: 'carbsG',
  TOTAL_CARBOHYDRATE: 'carbsG', TOTAL_FAT: 'fatG', FAT: 'fatG',
};
// One dailyRollUp point -> daily fields (only positive values, so a
// zero-rollup day never overwrites the Apple-copy fallback in merge).
export function nutritionRollupDay(p: AnyRec): AnyRec | undefined {
  const n = p?.nutritionLog; if (!n) return undefined;
  const date = civilDate(p.civilStartTime); if (!date) return undefined;
  const out: AnyRec = { date };
  const set = (k: string, v?: number) => { if (v !== undefined && v > 0) out[k] = v; };
  set('foodKcal', pick(n, ['energy.kcalSum', 'energy.kcal']));
  set('carbsG', pick(n, ['totalCarbohydrate.gramsSum', 'totalCarbohydrate.grams']));
  set('fatG', pick(n, ['totalFat.gramsSum', 'totalFat.grams']));
  for (const x of n.nutrients || []) {
    const f = NUTRIENT_FIELD[String(x.nutrient || '').toUpperCase()];
    if (f && out[f] === undefined) set(f, pick(x, ['quantity.gramsSum', 'quantity.grams']));
  }
  return Object.keys(out).length > 1 ? out : undefined;
}
export function hydrationRollupDay(p: AnyRec): AnyRec | undefined {
  const h = p?.hydrationLog; if (!h) return undefined;
  const date = civilDate(p.civilStartTime); if (!date) return undefined;
  const ml = pick(h, ['amountConsumed.millilitersSum', 'amountConsumed.milliliters']);
  return ml !== undefined && ml > 0 ? { date, waterMl: ml } : undefined;
}
// List-point aggregation (fallback shape): sum entries per civil date.
export function nutritionListDays(points: AnyRec[]): AnyRec[] {
  const by = new Map<string, AnyRec>();
  for (const p of points || []) {
    const n = p?.nutritionLog || p;
    const date = civilDate(n?.interval?.civilStartTime) || civilDate(n?.interval?.startTime);
    if (!date) continue;
    const o = by.get(date) || { date };
    const add = (k: string, v?: number) => { if (v !== undefined && v > 0) o[k] = (o[k] || 0) + v; };
    add('foodKcal', pick(n, ['energy.kcal', 'energy.kcalSum']));
    add('carbsG', pick(n, ['totalCarbohydrate.grams', 'totalCarbohydrate.gramsSum']));
    add('fatG', pick(n, ['totalFat.grams', 'totalFat.gramsSum']));
    for (const x of n.nutrients || []) {
      const f = NUTRIENT_FIELD[String(x.nutrient || '').toUpperCase()];
      if (f) add(f, pick(x, ['quantity.grams', 'quantity.gramsSum']));
    }
    by.set(date, o);
  }
  return [...by.values()].filter(d => Object.keys(d).length > 1);
}
export function hydrationListDays(points: AnyRec[]): AnyRec[] {
  const by = new Map<string, AnyRec>();
  for (const p of points || []) {
    const h = p?.hydrationLog || p;
    const date = civilDate(h?.interval?.civilStartTime) || civilDate(h?.interval?.startTime);
    const ml = pick(h, ['amountConsumed.milliliters', 'amountConsumed.millilitersSum']);
    if (!date || ml === undefined || ml <= 0) continue;
    const o = by.get(date) || { date, waterMl: 0 };
    o.waterMl += ml; by.set(date, o);
  }
  return [...by.values()];
}
export const isNutritionScopeError = (d?: { type: string; ok: boolean; status?: number }) =>
  !!d && !d.ok && (d.type === 'nutrition-log' || d.type === 'hydration-log') &&
  (d.status === 401 || d.status === 403);
