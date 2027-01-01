// Daily Google Health + Apple Health merge (steps audit 2027-01-01).
//
// Rules, in order:
// 1. NEVER sum the two sources for a day. The same walk is recorded by the
//    Fitbit (→ Google Health) and by Apple Health; adding them double-counts.
// 2. Steps (and distance/calories/floors): Google Health wins when present.
//    Its dailyRollUp countSum is already reconciled across connected devices
//    server-side (Google docs: dailyRollUp "automatically reconciles
//    overlapping data points across connected devices"), and it is a true
//    calendar-day total. The Apple Shortcut value is a rolling last-24h sum
//    of raw Health samples (Shortcuts does not deduplicate iPhone vs Fitbit
//    sources, and the window straddles two calendar days), so it is only a
//    fallback for days Google has nothing for — never an overwrite, and
//    never max() either, since the rolling window can legitimately exceed
//    today's calendar-day count by including yesterday evening.
// 3. The Apple copy wins only for fields the Google Health API cannot
//    return directly (food, macros, water, walking metrics). Food/water
//    are logged mainly in Google Health and received by Apple Health;
//    the Shortcut reads that Apple copy because the API has no nutrition
//    read scope. Floors moved to Google-wins in this audit: Google
//    dailyRollUp provides calendar-day floors, the Shortcut value is rolling.
// 4. Duplicate dates inside one source collapse by max for cumulative
//    fields (guards against overlapping fetch chunks), never by summing.
// 5. Future-dated entries are dropped (clock/date-format accidents).
// The winning steps source is recorded per day (stepsSource) plus both raw
// values (stepsGoogle / stepsApple) so diagnostics can show provenance.

export type DailyLike = Record<string, any> & { date: string };

export const APPLE_PREFERRED = [
  'foodKcal', 'proteinG', 'carbsG', 'fatG', 'fiberG', 'sugarG', 'waterMl',
  'walkingSpeedKmh', 'stepLengthCm', 'asymmetryPct', 'basalCalories',
];

// Cumulative per-day fields: duplicates collapse by max, sources never sum.
const CUMULATIVE = ['steps', 'distanceKm', 'calories', 'totalCalories', 'floors', 'elevationGainM'];

const isNum = (v: any): v is number => typeof v === 'number' && isFinite(v);

function collapseByDate(days: DailyLike[]): Map<string, DailyLike> {
  const byDate = new Map<string, DailyLike>();
  for (const d of days || []) {
    if (!d?.date) continue;
    const cur = byDate.get(d.date) || { date: d.date };
    for (const [k, v] of Object.entries(d)) {
      if (v === undefined || k === 'date') continue;
      if (CUMULATIVE.includes(k) && isNum(v) && isNum(cur[k])) cur[k] = Math.max(cur[k], v);
      else cur[k] = v;
    }
    byDate.set(d.date, cur);
  }
  return byDate;
}

export function mergeDaily(
  googleDaily: DailyLike[] = [],
  appleDaily: DailyLike[] = [],
  todayStr?: string,
): DailyLike[] {
  const google = collapseByDate(googleDaily);
  const apple = collapseByDate(appleDaily);
  const dates = new Set([...apple.keys(), ...google.keys()]);
  const out: DailyLike[] = [];
  for (const date of dates) {
    if (todayStr && date > todayStr) continue; // future-dated: drop
    const a = apple.get(date);
    const g = google.get(date);
    const day: DailyLike = { date, ...(a || {}) };
    if (g) {
      for (const [k, v] of Object.entries(g)) {
        if (v === undefined || k === 'date') continue;
        if (day[k] === undefined || !APPLE_PREFERRED.includes(k)) day[k] = v;
      }
    }
    // Steps provenance: Google calendar-day reconciled total wins; Apple
    // rolling-24h Shortcut sum is fallback only. Never summed, never max().
    if (isNum(g?.steps)) {
      day.steps = g.steps;
      day.stepsSource = 'google-health';
      day.stepsGoogle = g.steps;
      if (isNum(a?.steps)) day.stepsApple = a.steps;
    } else if (isNum(a?.steps)) {
      day.steps = a.steps;
      day.stepsSource = 'apple-health';
      day.stepsApple = a.steps;
    } else {
      delete day.steps;
      delete day.stepsSource;
    }
    out.push(day);
  }
  return out.sort((x, y) => x.date.localeCompare(y.date));
}

// True calendar window: the n days ending on endDate (inclusive), regardless
// of missing days. Replaces slice(-n), which silently spans more than n
// calendar days when entries are missing (or fewer when extra dates exist).
export function lastCalendarDays<T extends { date: string }>(days: T[], endDate: string, n: number): T[] {
  const end = Date.parse(endDate + 'T00:00:00Z');
  const start = end - (n - 1) * 864e5;
  return days.filter(d => {
    const t = Date.parse(d.date + 'T00:00:00Z');
    return isFinite(t) && t >= start && t <= end;
  });
}

export function stepsAudit(days: DailyLike[]) {
  const withSteps = days.filter(d => isNum(d.steps));
  const total = withSteps.reduce((s, d) => s + (d.steps as number), 0);
  return {
    total,
    days: withSteps.length,
    avgPerDay: withSteps.length ? total / withSteps.length : undefined,
    googleDays: withSteps.filter(d => d.stepsSource === 'google-health').length,
    appleDays: withSteps.filter(d => d.stepsSource === 'apple-health').length,
    maxDay: withSteps.reduce<DailyLike | undefined>(
      (m, d) => (d.steps as number) > ((m?.steps as number) || 0) ? d : m, undefined),
  };
}

// One steps summary for every display (owner report 2027-01-01: "some
// places 9000, some 8000"). Root cause: the Steps card's big number was
// the 7-day AVERAGE while Today summary / Strain showed TODAY's partial
// total — different windows, both reading as "steps". Now every "today"
// surface reads `today` from here (exact IST calendar date, merged
// Google-wins value, never a fallback to yesterday), and averages /
// yesterday are separate, explicitly labelled fields.
export function stepsSummary(days: DailyLike[], todayStr: string) {
  const shift = (n: number) =>
    new Date(Date.parse(todayStr + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const byDate = new Map(days.map(d => [d.date, d]));
  const avgOf = (win: DailyLike[]) => {
    const v = win.map(d => d.steps).filter((x): x is number => isNum(x) && x > 0);
    return { avg: v.length ? v.reduce((a, b) => a + b, 0) / v.length : undefined, days: v.length };
  };
  const last7 = avgOf(lastCalendarDays(days, todayStr, 7));
  const prev7 = avgOf(lastCalendarDays(days, shift(-7), 7));
  const audit28 = stepsAudit(lastCalendarDays(days, todayStr, 28));
  const today = byDate.get(todayStr);
  const yesterday = byDate.get(shift(-1));
  const latest = [...days].reverse().find(d => d.date <= todayStr && isNum(d.steps));
  return {
    todaySteps: isNum(today?.steps) ? today.steps : undefined,
    todaySource: today?.stepsSource as string | undefined,
    yesterdaySteps: isNum(yesterday?.steps) ? yesterday.steps : undefined,
    latestSteps: latest?.steps as number | undefined,
    latestDate: latest?.date,
    avg7: last7.avg, avg7Days: last7.days,
    prevAvg7: prev7.avg, prevAvg7Days: prev7.days,
    total28: audit28.total, avg28: audit28.avgPerDay, days28: audit28.days,
    googleDays28: audit28.googleDays, appleDays28: audit28.appleDays,
    maxDay: audit28.maxDay,
  };
}
