// Sleep session handling (nap fix 2027-01-01).
//
// Google Health returns sleep as individual sessions: a main night sleep
// AND any daytime naps are separate data points, often ending on the same
// calendar date (wake 6:30 AM after the night, nap ends 3 PM — both are
// "today"). The old code collapsed sleep to one record per date and set
// daily sleepHours by overwriting per session, so an afternoon nap either
// replaced the main night or was replaced by it and never showed.
//
// Rules here:
// - Sessions are kept individually, never collapsed by date.
// - Per wake date (IST civil end date), the main sleep is the longest
//   night-time session; shorter daytime sessions are naps. A session
//   starting 09:00–20:59 IST and under 4 h is always a nap, even if it is
//   the only session that date (main night may have ended yesterday).
// - Daily sleepHours = main night only (trend/average stays comparable);
//   napHours and totalSleepHours are tracked alongside, never hidden.
// - Apple Health sleep records are per-day aggregates that already include
//   naps, so they are only used for dates Google has no session for —
//   merging both for the same date would double-count.

export type SleepSessionLike = {
  date: string;
  start?: string;
  end?: string;
  minutes?: number;
  [k: string]: any;
};

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

// IST calendar date (yyyy-mm-dd) for an ISO timestamp.
export function istDateOf(iso?: string): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!isFinite(t)) return typeof iso === 'string' ? iso.slice(0, 10) : '';
  return new Date(t + IST_OFFSET_MS).toISOString().slice(0, 10);
}

// IST hour-of-day (0–23) for an ISO timestamp, undefined if unparseable.
export function istHourOf(iso?: string): number | undefined {
  if (!iso) return undefined;
  const t = Date.parse(iso);
  if (!isFinite(t)) return undefined;
  return new Date(t + IST_OFFSET_MS).getUTCHours();
}

const endMs = (s: SleepSessionLike) => {
  const t = Date.parse(s.end || s.start || '');
  return isFinite(t) ? t : Date.parse((s.date || '') + 'T00:00:00Z');
};

export function isNapSession(s: SleepSessionLike): boolean {
  const hour = istHourOf(s.start);
  const mins = s.minutes || 0;
  // Daytime start + short = nap, even if it is the day's only session.
  if (hour !== undefined && hour >= 9 && hour < 21 && mins > 0 && mins < 240) return true;
  return false;
}

export type ClassifiedSleep<T extends SleepSessionLike = SleepSessionLike> = {
  session: T;
  kind: 'main' | 'nap';
};

export function classifySleepSessions<T extends SleepSessionLike>(sessions: T[] = []): ClassifiedSleep<T>[] {
  const valid = (sessions || []).filter(s => s && s.date && (s.minutes || 0) > 0);
  const byDate = new Map<string, T[]>();
  for (const s of valid) {
    const arr = byDate.get(s.date) || [];
    arr.push(s);
    byDate.set(s.date, arr);
  }
  const out: ClassifiedSleep<T>[] = [];
  for (const [, daySessions] of byDate) {
    const napLike = daySessions.filter(isNapSession);
    const mainCandidates = daySessions.filter(s => !isNapSession(s));
    // Main = longest night-time session that wake date; any extra
    // night-time sessions (split sleep) count as additional/nap sleep so
    // their minutes still land in the day's total.
    const main = mainCandidates.length
      ? [...mainCandidates].sort((a, b) => (b.minutes || 0) - (a.minutes || 0) || endMs(b) - endMs(a))[0]
      : undefined;
    for (const s of daySessions) {
      out.push({ session: s, kind: s === main ? 'main' : 'nap' });
    }
    void napLike;
  }
  return out.sort((a, b) => endMs(a.session) - endMs(b.session));
}

// Google sessions are authoritative per date; Apple per-day aggregates
// (which already sum naps in) only fill dates Google has nothing for.
export function dedupeSleepSessions<T extends SleepSessionLike>(
  google: T[] = [],
  apple: T[] = [],
): T[] {
  const googleDates = new Set((google || []).map(s => s.date));
  const keptApple = (apple || []).filter(s => s && s.date && !googleDates.has(s.date));
  return [...keptApple, ...(google || [])]
    .filter(s => s && s.date && (s.minutes || 0) > 0)
    .sort((a, b) => endMs(a) - endMs(b));
}

export type SleepDaySummary = {
  date: string;
  mainMinutes?: number;
  napMinutes: number;
  totalMinutes: number;
  sessions: number;
  naps: number;
};

export function sleepByDate<T extends SleepSessionLike>(sessions: T[] = []): Map<string, SleepDaySummary> {
  const byDate = new Map<string, SleepDaySummary>();
  for (const { session, kind } of classifySleepSessions(sessions)) {
    const cur = byDate.get(session.date) || {
      date: session.date, mainMinutes: undefined, napMinutes: 0, totalMinutes: 0, sessions: 0, naps: 0,
    };
    cur.sessions += 1;
    cur.totalMinutes += session.minutes || 0;
    if (kind === 'main') cur.mainMinutes = session.minutes;
    else { cur.napMinutes += session.minutes || 0; cur.naps += 1; }
    byDate.set(session.date, cur);
  }
  return byDate;
}

export type SleepSummary<T extends SleepSessionLike = SleepSessionLike> = {
  sessions: number;
  naps: number;
  mainLast?: T;            // most recent main night session
  mainLastHours?: number;
  napsToday: T[];
  napMinutesToday: number;
  napHoursToday: number;
  // Main night ending today (or the latest main) + today's naps.
  totalSleepHoursToday?: number;
  // All sleep ending in the last 24 h from `nowMs`.
  totalSleepHours24h?: number;
  latestEnd?: string;
};

export function summarizeSleep<T extends SleepSessionLike>(
  sessions: T[] = [],
  todayStr: string,
  nowMs: number = Date.now(),
): SleepSummary<T> {
  const classified = classifySleepSessions(sessions);
  const mains = classified.filter(c => c.kind === 'main');
  const naps = classified.filter(c => c.kind === 'nap');
  const mainLast = mains.length ? mains[mains.length - 1].session : undefined;
  const napsToday = naps.filter(c => c.session.date === todayStr).map(c => c.session);
  const napMinutesToday = napsToday.reduce((sum, s) => sum + (s.minutes || 0), 0);
  const mainToday = mains.filter(c => c.session.date === todayStr).pop()?.session;
  const totalTodayMin = (mainToday?.minutes || 0) + napMinutesToday;
  const last24Min = classified
    .filter(c => { const t = endMs(c.session); return isFinite(t) && t <= nowMs + 60 * 60 * 1000 && nowMs - t < 24 * 60 * 60 * 1000; })
    .reduce((sum, c) => sum + (c.session.minutes || 0), 0);
  const latest = classified.length ? classified[classified.length - 1].session : undefined;
  return {
    sessions: classified.length,
    naps: naps.length,
    mainLast,
    mainLastHours: mainLast?.minutes ? mainLast.minutes / 60 : undefined,
    napsToday,
    napMinutesToday,
    napHoursToday: napMinutesToday / 60,
    totalSleepHoursToday: totalTodayMin > 0 ? totalTodayMin / 60 : undefined,
    totalSleepHours24h: last24Min > 0 ? last24Min / 60 : undefined,
    latestEnd: latest?.end,
  };
}

// Transparent nap credit for Sleep/Recovery scores: a nap counts at half
// value toward the 8 h need, capped so total effective sleep never
// exceeds 8 h. A 1 h nap after a 6.5 h night = 7.0 h effective.
export function effectiveSleepHours(mainHours?: number, napHours = 0): number | undefined {
  if (!mainHours && !napHours) return undefined;
  const main = mainHours || 0;
  return Math.min(8, main + Math.min(napHours, 3) * 0.5);
}
