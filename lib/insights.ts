export type Aggregates = {
  date?: string;
  recovery?: number; strain?: number; sleepScore?: number;
  sleepHoursAvg7?: number; sleepHoursLast?: number;
  restingHrAvg7?: number; restingHrBaseline?: number;
  hrvAvg7?: number; hrvBaseline?: number; spo2Avg7?: number;
  stepsAvg7?: number; stepsPrev7?: number;
  stepsToday?: number; loadMinutesToday?: number; loadMinutesYesterday?: number;
  restingHrLatest?: number; hrvLatest?: number; zoneMinutesToday?: number;
  loadMinutes7?: number; loadMinutesChronicWeekly?: number; acuteChronicRatio?: number;
  longestRunKm?: number; halfMarathonKm?: number;
  monthlyRunKm?: number; monthlyRunGoalKm?: number; monthlyRunRemainingKm?: number;
  monthlyRunProjectedKm?: number; runsThisMonth?: number; prevMonthRunKm?: number;
  kmPerWeekNeeded?: number; daysLeftInMonth?: number;
  weightKg?: number; weightTargetKg?: number;
  workouts7?: number; distanceKm7?: number;
};
export type Insight = { headline: string; summary: string; actions: string[]; watchout?: string; source: 'ai' | 'rule'; model?: string };

const r = (v?: number, d = 1) => (v === undefined ? undefined : Number(v.toFixed(d)));

/** Whitelist + round aggregates. Only these numbers ever leave the server for AI. */
export function cleanAggregates(input: unknown): Aggregates {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const num = (k: string, d = 1) => {
    const v = Number(o[k]);
    return Number.isFinite(v) && v >= 0 && v < 1e7 ? r(v, d) : undefined;
  };
  return {
    date: typeof o.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.date) ? o.date : undefined,
    recovery: num('recovery', 0), strain: num('strain', 0), sleepScore: num('sleepScore', 0),
    sleepHoursAvg7: num('sleepHoursAvg7'), sleepHoursLast: num('sleepHoursLast'),
    restingHrAvg7: num('restingHrAvg7', 0), restingHrBaseline: num('restingHrBaseline', 0),
    hrvAvg7: num('hrvAvg7', 0), hrvBaseline: num('hrvBaseline', 0), spo2Avg7: num('spo2Avg7'),
    stepsAvg7: num('stepsAvg7', 0), stepsPrev7: num('stepsPrev7', 0),
    stepsToday: num('stepsToday', 0), loadMinutesToday: num('loadMinutesToday', 0),
    loadMinutesYesterday: num('loadMinutesYesterday', 0),
    restingHrLatest: num('restingHrLatest', 0), hrvLatest: num('hrvLatest', 0),
    zoneMinutesToday: num('zoneMinutesToday', 0),
    loadMinutes7: num('loadMinutes7', 0), loadMinutesChronicWeekly: num('loadMinutesChronicWeekly', 0),
    acuteChronicRatio: num('acuteChronicRatio', 2),
    longestRunKm: num('longestRunKm'), halfMarathonKm: 21.1,
    monthlyRunKm: num('monthlyRunKm'), monthlyRunGoalKm: 90,
    monthlyRunRemainingKm: num('monthlyRunRemainingKm'),
    monthlyRunProjectedKm: num('monthlyRunProjectedKm', 0),
    runsThisMonth: num('runsThisMonth', 0), prevMonthRunKm: num('prevMonthRunKm'),
    kmPerWeekNeeded: num('kmPerWeekNeeded'), daysLeftInMonth: num('daysLeftInMonth', 0),
    weightKg: num('weightKg'), weightTargetKg: 80,
    workouts7: num('workouts7', 0), distanceKm7: num('distanceKm7'),
  };
}

export function ruleInsight(a: Aggregates): Insight {
  const actions: string[] = [];
  let headline = 'Steady progress';
  if ((a.recovery ?? 70) >= 80) { headline = 'Primed for progress'; actions.push('Green light: do the quality session today, then fuel and sleep well tonight.'); }
  else if ((a.recovery ?? 70) >= 60) { headline = 'Train, but keep it controlled'; actions.push('Moderate recovery: keep today aerobic/controlled and save intensity for a greener day.'); }
  else { headline = 'Time to take it easy'; actions.push('Low recovery: easy walk/mobility today, prioritise sleep tonight.'); }
  if (a.sleepHoursLast !== undefined && a.sleepHoursLast < 7) actions.push(`Last night was only ${a.sleepHoursLast} h (7-day avg ${a.sleepHoursAvg7 ?? '—'} h) — lights-out 30 minutes earlier is your biggest recovery lever.`);
  else if (a.sleepHoursAvg7 !== undefined) actions.push(`Sleep base (${a.sleepHoursAvg7} h avg) looks solid — protect it on long-run days.`);
  if (a.acuteChronicRatio !== undefined && a.acuteChronicRatio > 1.4) actions.push('Training load spiked this week — insert a recovery day before the next hard session.');
  // Running goals: 90 km this calendar month + one single 21.1 km run by Jun 2027.
  if (a.monthlyRunKm !== undefined) {
    const monthly = a.monthlyRunKm >= 90
      ? `Monthly running goal done: ${a.monthlyRunKm}/90 km this month 🎉`
      : `Running ${a.monthlyRunKm}/90 km this month — ${a.monthlyRunRemainingKm ?? Math.max(0, 90 - a.monthlyRunKm)} km left` +
        (a.kmPerWeekNeeded !== undefined ? ` (~${a.kmPerWeekNeeded} km/week needed)` : '') +
        (a.monthlyRunProjectedKm !== undefined ? `, on pace for ~${a.monthlyRunProjectedKm} km` : '');
    const single = a.longestRunKm !== undefined
      ? (a.longestRunKm >= 21.1
        ? 'single-run half marathon goal achieved 🎉'
        : `longest single run ${a.longestRunKm} km toward one 21.1 km run by Jun 2027 — grow the long run ≤10%/week`)
      : '';
    actions.push(single ? `${monthly}; ${single}.` : `${monthly}.`);
  } else if (a.longestRunKm !== undefined) actions.push(a.longestRunKm >= 16
    ? `Longest single run ${a.longestRunKm} km — in striking distance of 21.1 km. Practise race fueling on long runs.`
    : `Longest single run ${a.longestRunKm} km — grow the weekly long run by ≤10% toward 18–19 km.`);
  if (a.weightKg !== undefined && a.weightKg > 80) actions.push(`Weight ${a.weightKg} kg, ${(a.weightKg - 80).toFixed(1)} kg to the 80 kg target — consistency over crash cuts.`);
  const bits: string[] = [];
  if (a.recovery !== undefined) bits.push(`Recovery today ${a.recovery}%`);
  if (a.strain !== undefined) bits.push(`Strain today ${a.strain}%`);
  if (a.sleepScore !== undefined) bits.push(`Sleep last night ${a.sleepScore}%`);
  if (a.sleepHoursLast !== undefined) bits.push(`slept ${a.sleepHoursLast} h last night`);
  if (a.restingHrLatest !== undefined) bits.push(`resting HR ${a.restingHrLatest} bpm`);
  if (a.hrvLatest !== undefined) bits.push(`HRV ${a.hrvLatest} ms`);
  if (a.loadMinutes7 !== undefined) bits.push(`${a.loadMinutes7} training min this week`);
  if (a.monthlyRunKm !== undefined) bits.push(`running ${a.monthlyRunKm}/90 km this month`);
  if (a.longestRunKm !== undefined) bits.push(`longest single run ${a.longestRunKm}/21.1 km`);
  return {
    headline,
    summary: bits.length ? `${bits.join(' · ')}. ${headline === 'Primed for progress' ? 'Your body is absorbing the load well.' : 'Small, consistent adjustments beat hero weeks.'}` : 'Connect Google Health to unlock personalised insights.',
    actions: actions.slice(0, 3),
    watchout: a.acuteChronicRatio !== undefined && a.acuteChronicRatio > 1.5 ? 'Acute:chronic load above 1.5 raises injury risk — back off this week.' : undefined,
    source: 'rule',
  };
}
