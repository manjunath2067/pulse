// Workout merge/dedupe across Google Health (Fitbit) + Apple Health.
//
// The same session often arrives twice with slightly different numbers, e.g.
//   Run 2027-01-01 6:46 AM  6.3 km / 40m / 614 kcal            (sparse)
//   Run 2027-01-01 6:46 AM  6.2 km / 40m / 165 bpm / 614 kcal /
//                           39 m elev / 6,158 steps / 77 AZM    (rich)
//   Walk 2026-12-30 8:28 PM 7.6 km / 2h26 / 859 kcal           (sparse)
//   Walk 2026-12-30 8:28 PM 6.4 km / 2h1 / 96 bpm / 859 kcal /
//                           101 m elev / 10,289 steps          (rich)
// The old key (date|minutes|distance rounded to 0.5 km) never matched those.
// Now: same normalised type + start within 10 minutes (with a similarity
// check) or substantially overlapping intervals = one workout. Fields merge
// preferring the richer entry; distance/duration/calories prefer the
// Google/Fitbit entry when present. Every dashboard use (recent 5, latest,
// monthly running, longest run, training load, records, AI aggregates) reads
// the single merged list, so deduping here fixes all of them at once.
export type Workout = {
  date: string; start?: string; type: string; minutes?: number; distanceKm?: number;
  calories?: number; elevationGainM?: number; avgHr?: number; paceMinPerKm?: number;
  steps?: number; activeZoneMinutes?: number; cadence?: number; strideLengthM?: number;
  runVo2Max?: number; hasGps?: boolean;
  source?: string; sources?: string[];
};

const RICH_FIELDS: (keyof Workout)[] = ['minutes', 'distanceKm', 'calories', 'elevationGainM',
  'avgHr', 'paceMinPerKm', 'steps', 'activeZoneMinutes', 'cadence', 'strideLengthM', 'runVo2Max'];
// HR / steps / elevation / AZM are the fields that mark the accurate entry.
const RICH_WEIGHT: Partial<Record<keyof Workout, number>> = {
  avgHr: 2, steps: 2, elevationGainM: 2, activeZoneMinutes: 2,
};
export function richness(w: Workout): number {
  return RICH_FIELDS.reduce((s, k) => s + (w[k] !== undefined && w[k] !== null ? (RICH_WEIGHT[k] || 1) : 0), 0);
}

export function normaliseType(t: string): string {
  const s = (t || '').toLowerCase().replace(/[^a-z]/g, '');
  if (/run|jog/.test(s)) return 'run';
  if (/walk/.test(s)) return 'walk';
  if (/hik/.test(s)) return 'hike';
  if (/cycl|bike|bicycl/.test(s)) return 'cycle';
  if (/swim/.test(s)) return 'swim';
  if (/strength|weight|resistance/.test(s)) return 'strength';
  if (/yoga/.test(s)) return 'yoga';
  if (/elliptical|crosstrainer/.test(s)) return 'elliptical';
  if (/row/.test(s)) return 'row';
  if (/stair|stepper/.test(s)) return 'stairs';
  return s || 'workout';
}

const startMs = (w: Workout): number | undefined => {
  if (!w.start) return undefined;
  const t = Date.parse(w.start.replace(' ', 'T'));
  return isFinite(t) ? t : undefined;
};
const close = (a: number | undefined, b: number | undefined, pct: number) =>
  a !== undefined && b !== undefined && a > 0 && b > 0 &&
  Math.abs(a - b) / Math.max(a, b) <= pct;

export function isSameWorkout(a: Workout, b: Workout): boolean {
  if (normaliseType(a.type) !== normaliseType(b.type)) return false;
  const sa = startMs(a), sb = startMs(b);
  if (sa !== undefined && sb !== undefined) {
    const startDiffMin = Math.abs(sa - sb) / 60000;
    const ea = sa + (a.minutes || 0) * 60000, eb = sb + (b.minutes || 0) * 60000;
    const overlapMin = Math.max(0, Math.min(ea, eb) - Math.max(sa, sb)) / 60000;
    const shorter = Math.min(a.minutes || 0, b.minutes || 0);
    // Substantially overlapping same-type sessions are one session (a person
    // cannot do two runs at once), even if durations disagree (2h26 vs 2h1).
    if (shorter > 0 && overlapMin >= Math.max(5, shorter * 0.5)) return true;
    // Starts within 10 min: require some numeric similarity so two genuinely
    // separate short sessions back-to-back are not merged.
    if (startDiffMin <= 10 &&
      (close(a.calories, b.calories, 0.15) || close(a.distanceKm, b.distanceKm, 0.2) ||
       close(a.minutes, b.minutes, 0.2) || overlapMin > 0)) return true;
    return false;
  }
  // No usable start time on one side: same day + type + similar size.
  if (a.date !== b.date) return false;
  return close(a.minutes, b.minutes, 0.25) || close(a.distanceKm, b.distanceKm, 0.25) ||
    close(a.calories, b.calories, 0.15);
}

const isGoogle = (w: Workout) => /google|fitbit/i.test(w.source || '');

export function mergeWorkouts(a: Workout, b: Workout): Workout {
  const [rich, sparse] = richness(b) > richness(a) ||
    (richness(b) === richness(a) && isGoogle(b) && !isGoogle(a)) ? [b, a] : [a, b];
  const google = isGoogle(a) ? a : isGoogle(b) ? b : undefined;
  const out: Workout = { ...sparse, ...rich };
  // Distance / duration / calories: Google/Fitbit values are the accurate
  // ones when present (the rich screenshot entries), else the richer entry.
  for (const k of ['distanceKm', 'minutes', 'calories'] as const) {
    const v = google?.[k] ?? rich[k] ?? sparse[k];
    if (v !== undefined) out[k] = v;
  }
  // Fill any remaining gaps from the sparse entry.
  for (const k of RICH_FIELDS) if (out[k] === undefined && sparse[k] !== undefined)
    (out as any)[k] = sparse[k];
  if (out.hasGps === undefined) out.hasGps = sparse.hasGps;
  if (a.hasGps || b.hasGps) out.hasGps = true;
  // Pace must agree with the kept distance/duration.
  if (out.distanceKm && out.minutes &&
    (out.distanceKm !== rich.distanceKm || out.minutes !== rich.minutes || !out.paceMinPerKm))
    out.paceMinPerKm = Math.round(out.minutes / out.distanceKm * 100) / 100;
  // Earliest start/date/type label of the pair (they are the same session).
  const sa = startMs(a), sb = startMs(b);
  const earliest = sa !== undefined && sb !== undefined ? (sa <= sb ? a : b) : (a.start ? a : b);
  out.start = earliest.start || rich.start || sparse.start;
  out.date = earliest.date || rich.date;
  out.type = rich.type || sparse.type;
  const sources = [...new Set([a.source, b.source, ...(a.sources || []), ...(b.sources || [])]
    .filter((s): s is string => Boolean(s)))];
  out.sources = sources.length ? sources : undefined;
  out.source = rich.source || sparse.source;
  return out;
}

// Dedupe a combined Google+Apple workout list. Sorted ascending by start.
export function dedupeWorkouts(list: Workout[]): Workout[] {
  const sorted = [...list]
    .filter(w => w && w.date && w.type)
    .sort((a, b) => String(a.start || a.date).localeCompare(String(b.start || b.date)));
  const clusters: Workout[] = [];
  for (const w of sorted) {
    // Compare against each cluster's merged entry; clusters stay anchored to
    // their earliest start so a chain of sessions cannot swallow the next one.
    const idx = clusters.findIndex(c => isSameWorkout(c, w));
    if (idx >= 0) clusters[idx] = mergeWorkouts(clusters[idx], w);
    else clusters.push({ ...w });
  }
  return clusters.sort((a, b) => String(a.start || a.date).localeCompare(String(b.start || b.date)));
}
