// Best 5K / 10K milestone times from deduped run workouts (owner request
// 2027-01-01, replacing the half-marathon section; more distances can be
// added later and update automatically as new runs arrive).
//
// Method: a run qualifies for a target distance when it covers at least
// 98% of it (GPS/rounding tolerance, e.g. 4.9 km for 5K, 9.8 km for 10K).
// The milestone time is the run's average pace × target distance
// (minutes × target / distanceKm), so an exact-distance run contributes its
// actual duration and a longer run contributes its average-pace split — a
// conservative estimate, since the fastest actual split inside a longer run
// can only be equal or quicker. Estimated splits are labelled as such in
// the UI; exact-distance runs (within 100 m of the target) are not.
// Only the loaded window is searched (Google exercise: 180 days / 100
// sessions, plus Apple workouts), so older personal bests outside that
// window are not shown until a run in the window beats them.
// Structural subset of lib/workouts Workout (kept import-free so the module
// loads directly under `node --test` type-stripping, like the other libs).
export type MilestoneRun = { date: string; type: string; minutes?: number; distanceKm?: number };

const isRun = (type: string) => /run|jog/.test((type || '').toLowerCase().replace(/[^a-z]/g, ''));

export type Milestone = {
  targetKm: number;
  seconds: number;          // exact best time for the target, rounded to seconds
  paceSecPerKm: number;     // seconds / targetKm
  date: string;             // date of the source run
  sourceDistanceKm: number; // distance of the source run
  sourceMinutes: number;    // duration of the source run
  exactDistance: boolean;   // source run was (within 100 m) the target distance
  estimated: boolean;       // true when scaled from a longer/shorter run's pace
};

const MIN_PACE_MIN_PER_KM = 2.5;  // sanity bounds: exclude mislabelled
const MAX_PACE_MIN_PER_KM = 12;   // walks / GPS errors from run milestones

export function bestMilestone(workouts: MilestoneRun[], targetKm: number): Milestone | undefined {
  let best: Milestone | undefined;
  for (const w of workouts) {
    if (!isRun(w.type)) continue;
    const dist = w.distanceKm, mins = w.minutes;
    if (!dist || !mins || dist < targetKm * 0.98) continue;
    const pace = mins / dist;
    if (pace < MIN_PACE_MIN_PER_KM || pace > MAX_PACE_MIN_PER_KM) continue;
    const seconds = Math.round(mins * 60 * targetKm / dist);
    if (!best || seconds < best.seconds) {
      const exactDistance = Math.abs(dist - targetKm) <= 0.1;
      best = {
        targetKm, seconds, paceSecPerKm: Math.round(seconds / targetKm),
        date: w.date, sourceDistanceKm: dist, sourceMinutes: mins,
        exactDistance, estimated: !exactDistance,
      };
    }
  }
  return best;
}

export function bestMilestones(workouts: MilestoneRun[], targetsKm: number[] = [5, 10]): (Milestone | undefined)[] {
  return targetsKm.map(t => bestMilestone(workouts, t));
}

/** Exact race time: 29:05 under an hour, 1:02:24 over it. */
export function formatRaceTime(seconds?: number): string {
  if (seconds === undefined || !isFinite(seconds)) return '—';
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return `${h ? h + ':' : ''}${mm}:${String(sec).padStart(2, '0')}`;
}

/** Pace from seconds per km: 5:49 /km. */
export function formatPaceSec(secPerKm?: number): string {
  if (secPerKm === undefined || !isFinite(secPerKm)) return '—';
  const s = Math.round(secPerKm);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} /km`;
}
