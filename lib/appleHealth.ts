// Apple Health ingestion: export.xml parsing + Health Auto Export (HAE) JSON.
// Apple provides no web API; these are the practical paths. Parsing runs
// client-side for uploads (raw file never leaves the browser) and server-side
// only for the token-protected Shortcut/HAE ingest endpoint (aggregates only).
export type AppleDay = Record<string, number | string | undefined> & { date: string };
export type AppleWorkout = { date: string; start?: string; type: string; minutes?: number; distanceKm?: number;
  calories?: number; elevationGainM?: number; avgHr?: number; paceMinPerKm?: number; steps?: number; hasGps?: boolean };
export type AppleSleep = { date: string; start?: string; end?: string; minutes?: number; minutesAwake?: number;
  efficiency?: number; deepMin?: number; remMin?: number; lightMin?: number };
export type AppleData = { source: 'apple-health'; daily: AppleDay[]; workouts: AppleWorkout[]; sleep: AppleSleep[];
  heightCm?: number; importedAt: string; via: string };

const dayOf = (s: string) => (s || '').slice(0, 10);
function makeDays() {
  const map = new Map<string, AppleDay>();
  const get = (d: string) => { const o = map.get(d) || { date: d }; map.set(d, o); return o; };
  return { map, get,
    add: (d: string, k: string, v: number) => { if (d && isFinite(v)) { const o = get(d); o[k] = ((o[k] as number) || 0) + v; } },
    set: (d: string, k: string, v: number) => { if (d && isFinite(v)) get(d)[k] = v; },
    sorted: () => [...map.values()].filter(d => Object.keys(d).length > 1).sort((a, b) => a.date.localeCompare(b.date)) };
}
// running average accumulator
function averager() { const m = new Map<string, { s: number; n: number; min: number; max: number }>();
  return { add(d: string, v: number) { const o = m.get(d) || { s: 0, n: 0, min: 1e9, max: -1e9 }; o.s += v; o.n++; o.min = Math.min(o.min, v); o.max = Math.max(o.max, v); m.set(d, o); },
    each(fn: (d: string, avg: number, min: number, max: number) => void) { m.forEach((o, d) => fn(d, o.s / o.n, o.min, o.max)); } }; }

const SUM_MAP: Record<string, [string, (v: number, u: string) => number]> = {
  HKQuantityTypeIdentifierStepCount: ['steps', v => v],
  HKQuantityTypeIdentifierDistanceWalkingRunning: ['distanceKm', (v, u) => u === 'mi' ? v * 1.60934 : u === 'm' ? v / 1000 : v],
  HKQuantityTypeIdentifierDistanceCycling: ['distanceKm', (v, u) => u === 'mi' ? v * 1.60934 : u === 'm' ? v / 1000 : v],
  HKQuantityTypeIdentifierActiveEnergyBurned: ['calories', (v, u) => u === 'kJ' ? v / 4.184 : v],
  HKQuantityTypeIdentifierBasalEnergyBurned: ['basalCalories', (v, u) => u === 'kJ' ? v / 4.184 : v],
  HKQuantityTypeIdentifierFlightsClimbed: ['floors', v => v],
  HKQuantityTypeIdentifierAppleExerciseTime: ['activeMinutes', v => v],
  HKQuantityTypeIdentifierDietaryEnergyConsumed: ['foodKcal', (v, u) => u === 'kJ' ? v / 4.184 : v],
  HKQuantityTypeIdentifierDietaryProtein: ['proteinG', v => v],
  HKQuantityTypeIdentifierDietaryCarbohydrates: ['carbsG', v => v],
  HKQuantityTypeIdentifierDietaryFatTotal: ['fatG', v => v],
  HKQuantityTypeIdentifierDietaryFiber: ['fiberG', v => v],
  HKQuantityTypeIdentifierDietarySugar: ['sugarG', v => v],
  HKQuantityTypeIdentifierDietaryWater: ['waterMl', (v, u) => u === 'L' ? v * 1000 : u === 'fl_oz_us' ? v * 29.5735 : v],
};
const AVG_MAP: Record<string, [string, (v: number, u: string) => number]> = {
  HKQuantityTypeIdentifierRestingHeartRate: ['restingHr', v => v],
  HKQuantityTypeIdentifierHeartRateVariabilitySDNN: ['hrv', v => v],
  HKQuantityTypeIdentifierOxygenSaturation: ['spo2', v => v <= 1 ? v * 100 : v],
  HKQuantityTypeIdentifierRespiratoryRate: ['respiratoryRate', v => v],
  HKQuantityTypeIdentifierVO2Max: ['vo2Max', v => v],
  HKQuantityTypeIdentifierWalkingSpeed: ['walkingSpeedKmh', (v, u) => u === 'mi/hr' ? v * 1.60934 : v],
  HKQuantityTypeIdentifierWalkingStepLength: ['stepLengthCm', v => v],
  HKQuantityTypeIdentifierWalkingAsymmetryPercentage: ['asymmetryPct', v => v <= 1 ? v * 100 : v],
  HKQuantityTypeIdentifierAppleWalkingSteadiness: ['walkingSteadinessPct', v => v <= 1 ? v * 100 : v],
};
const SET_MAP: Record<string, [string, (v: number, u: string) => number]> = {
  HKQuantityTypeIdentifierBodyMass: ['weightKg', (v, u) => u === 'lb' ? v * 0.453592 : v],
  HKQuantityTypeIdentifierBodyFatPercentage: ['bodyFatPct', v => v <= 1 ? v * 100 : v],
  HKQuantityTypeIdentifierBloodGlucose: ['bloodGlucose', (v, u) => u.includes('mmol') ? v * 18.018 : v],
};
const attrs = (s: string) => { const o: Record<string, string> = {};
  for (const m of s.matchAll(/(\w+)="([^"]*)"/g)) o[m[1]] = m[2]; return o; };
const prettyWorkout = (t: string) => t.replace('HKWorkoutActivityType', '').replace(/([a-z])([A-Z])/g, '$1 $2');

export function parseAppleExportXml(xml: string): AppleData {
  const days = makeDays(); const hr = averager(); const avgs = new Map<string, ReturnType<typeof averager>>();
  const sleepByDay = new Map<string, { start: string; end: string; asleep: number; awake: number; inBed: number; deep: number; rem: number; light: number }>();
  let heightCm: number | undefined;
  const cutoff = new Date(Date.now() - 400 * 864e5).toISOString().slice(0, 10);
  for (const m of xml.matchAll(/<Record\s+([^>]+?)\/>/g)) {
    const a = attrs(m[1]); const type = a.type || ''; const date = dayOf(a.startDate || '');
    if (!date || date < cutoff) continue;
    const v = parseFloat(a.value); const unit = a.unit || '';
    if (type === 'HKQuantityTypeIdentifierHeight' && isFinite(v)) { heightCm = unit === 'in' ? v * 2.54 : unit === 'm' ? v * 100 : v; continue; }
    if (type === 'HKQuantityTypeIdentifierHeartRate' && isFinite(v)) { hr.add(date, v); continue; }
    if (type === 'HKCategoryTypeIdentifierSleepAnalysis') {
      const end = a.endDate || ''; const mins = (Date.parse(end.replace(' ', 'T')) - Date.parse((a.startDate || '').replace(' ', 'T'))) / 60000;
      if (!(mins > 0) || mins > 24 * 60) continue;
      const key = dayOf(end); const s = sleepByDay.get(key) || { start: a.startDate, end, asleep: 0, awake: 0, inBed: 0, deep: 0, rem: 0, light: 0 };
      if (a.startDate < s.start) s.start = a.startDate; if (end > s.end) s.end = end;
      const val = a.value || '';
      if (val.includes('InBed')) s.inBed += mins;
      else if (val.includes('Awake')) s.awake += mins;
      else { s.asleep += mins; if (val.includes('Deep')) s.deep += mins; else if (val.includes('REM')) s.rem += mins; else s.light += mins; }
      sleepByDay.set(key, s); continue;
    }
    if (!isFinite(v)) continue;
    const sumM = SUM_MAP[type]; if (sumM) { days.add(date, sumM[0], sumM[1](v, unit)); continue; }
    const avgM = AVG_MAP[type]; if (avgM) { const av = avgs.get(avgM[0]) || averager(); av.add(date, avgM[1](v, unit)); avgs.set(avgM[0], av); continue; }
    const setM = SET_MAP[type]; if (setM) days.set(date, setM[0], setM[1](v, unit));
  }
  hr.each((d, avg, min, max) => { days.set(d, 'hrAvg', Math.round(avg)); days.set(d, 'hrMin', Math.round(min)); days.set(d, 'hrMax', Math.round(max)); });
  avgs.forEach((av, k) => av.each((d, avg) => days.set(d, k, Math.round(avg * 10) / 10)));
  const sleep: AppleSleep[] = [...sleepByDay.entries()].filter(([, s]) => s.asleep > 30).map(([date, s]) => ({
    date, start: s.start.replace(' ', 'T'), end: s.end.replace(' ', 'T'), minutes: Math.round(s.asleep),
    minutesAwake: Math.round(s.awake) || undefined,
    efficiency: s.inBed > s.asleep ? Math.round(s.asleep / s.inBed * 1000) / 10 : undefined,
    deepMin: Math.round(s.deep) || undefined, remMin: Math.round(s.rem) || undefined, lightMin: Math.round(s.light) || undefined,
  })).sort((a, b) => a.date.localeCompare(b.date));
  sleep.forEach(s => days.set(s.date, 'sleepHours', (s.minutes || 0) / 60));
  const workouts: AppleWorkout[] = [];
  for (const m of xml.matchAll(/<Workout\s+([^>]+?)>([\s\S]*?)<\/Workout>/g)) {
    const a = attrs(m[1]); const date = dayOf(a.startDate || ''); if (!date || date < cutoff) continue;
    const dur = parseFloat(a.duration); const dist = parseFloat(a.totalDistance);
    const w: AppleWorkout = { date, start: (a.startDate || '').replace(' ', 'T'), type: prettyWorkout(a.workoutActivityType || 'Workout'),
      minutes: isFinite(dur) ? Math.round(a.durationUnit === 's' ? dur / 60 : dur) : undefined,
      distanceKm: isFinite(dist) ? (a.totalDistanceUnit === 'mi' ? dist * 1.60934 : a.totalDistanceUnit === 'm' ? dist / 1000 : dist) : undefined,
      calories: parseFloat(a.totalEnergyBurned) || undefined };
    for (const sm of m[2].matchAll(/<WorkoutStatistics\s+([^>]+?)\/>/g)) {
      const sa = attrs(sm[1]);
      if (sa.type?.includes('HeartRate') && sa.average) w.avgHr = Math.round(parseFloat(sa.average));
      if (sa.type?.includes('Distance') && sa.sum && !w.distanceKm) { const d = parseFloat(sa.sum); w.distanceKm = sa.unit === 'mi' ? d * 1.60934 : sa.unit === 'm' ? d / 1000 : d; }
      if (sa.type?.includes('ActiveEnergyBurned') && sa.sum && !w.calories) w.calories = Math.round(parseFloat(sa.sum));
    }
    if (w.distanceKm && w.minutes) w.paceMinPerKm = Math.round(w.minutes / w.distanceKm * 100) / 100;
    workouts.push(w);
  }
  // total calories = active + basal where both present
  days.map.forEach(d => { if (d.calories && d.basalCalories) d.totalCalories = Math.round((d.calories as number) + (d.basalCalories as number)); });
  return { source: 'apple-health', daily: days.sorted().slice(-180), workouts: workouts.slice(-100), sleep: sleep.slice(-60),
    heightCm, importedAt: new Date().toISOString(), via: 'export.xml' };
}

// Health Auto Export JSON: {data:{metrics:[{name,units,data:[...]}],workouts:[...]}}
const HAE_SUM: Record<string, string> = { step_count: 'steps', walking_running_distance: 'distanceKm', cycling_distance: 'distanceKm',
  active_energy: 'calories', basal_energy_burned: 'basalCalories', flights_climbed: 'floors', apple_exercise_time: 'activeMinutes',
  dietary_energy: 'foodKcal', protein: 'proteinG', carbohydrates: 'carbsG', total_fat: 'fatG', fiber: 'fiberG', sugar: 'sugarG', dietary_water: 'waterMl' };
const HAE_AVG: Record<string, string> = { resting_heart_rate: 'restingHr', heart_rate_variability: 'hrv', oxygen_saturation: 'spo2',
  respiratory_rate: 'respiratoryRate', vo2_max: 'vo2Max', walking_speed: 'walkingSpeedKmh', walking_step_length: 'stepLengthCm',
  walking_asymmetry_percentage: 'asymmetryPct' };
const HAE_SET: Record<string, string> = { weight_body_mass: 'weightKg', body_fat_percentage: 'bodyFatPct', blood_glucose: 'bloodGlucose' };
// Shortcut JSON quotes numbers as strings (so empty metrics stay valid JSON:
// "hrv":"" instead of "hrv":). Interpolated Shortcut statistics can also carry
// thousands separators ("3,214", Indian grouping "1,23,456") and unit suffixes
// ("5.2 km", "72 bpm", "88.3 kg", "98 %"). Extract the first numeric token.
const num = (v: any): number | undefined => {
  if (typeof v === 'number') return isFinite(v) ? v : undefined;
  if (typeof v === 'string') {
    const s = v.replace(/,/g, '').replace(/−/g, '-').trim(); if (!s) return undefined;
    const m = s.match(/-?\d+(?:\.\d+)?/); if (!m) return undefined;
    const n = Number(m[0]); return isFinite(n) ? n : undefined;
  }
  return undefined;
};
// Shortcut Format Date output is not guaranteed yyyy-MM-dd (generated-shortcut
// parameters may fall back to a locale format like "1 Jan 2027", "01/01/2027"
// or "Friday, 1 January 2027 at 12:45"). Normalise every plausible shape.
const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (y: number, m: number, d: number): string | undefined =>
  (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) ? `${y}-${pad(m)}-${pad(d)}` : undefined;
export function normalizeDate(v: any): string | undefined {
  if (typeof v === 'number' && isFinite(v) && v > 0) {
    const ms = v > 1e12 ? v : v * 1000;
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(ms));
  }
  if (typeof v !== 'string') return undefined;
  const s = v.trim(); if (!s) return undefined;
  let m = s.match(/(\d{4})-(\d{1,2})-(\d{1,2})/); if (m) return ymd(+m[1], +m[2], +m[3]);
  m = s.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (m) { const a = +m[1], b = +m[2];
    // India locale is DD/MM/YYYY; swap only when that reading is impossible.
    return a > 12 ? ymd(+m[3], b, a) : b > 12 ? ymd(+m[3], a, b) : ymd(+m[3], b, a); }
  m = s.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})/);
  if (m && MONTHS[m[2].slice(0, 3).toLowerCase()]) return ymd(+m[3], MONTHS[m[2].slice(0, 3).toLowerCase()], +m[1]);
  m = s.match(/([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/);
  if (m && MONTHS[m[1].slice(0, 3).toLowerCase()]) return ymd(+m[3], MONTHS[m[1].slice(0, 3).toLowerCase()], +m[2]);
  const t = Date.parse(s);
  if (isFinite(t)) return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(t));
  return undefined;
}
export const todayIST = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
function cleanRecord<T extends Record<string, any>>(o: any): T | null {
  if (!o || typeof o !== 'object') return null;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(o)) {
    if (k === 'date') { const d = normalizeDate(v); if (d) out.date = d; continue; }
    if (k === 'type' || k === 'start' || k === 'end') { if (typeof v === 'string' && v.trim()) out[k] = v.trim(); continue; }
    if (typeof v === 'boolean') { out[k] = v; continue; }
    const n = num(v); if (n !== undefined) out[k] = n;
  }
  if (!out.date && out.start) out.date = normalizeDate(out.start);
  return out as T;
}
export function parseHealthAutoExport(json: any): AppleData {
  // Double-encoded JSON (a JSON string containing JSON) from some Shortcut bodies.
  if (typeof json === 'string') { try { json = JSON.parse(json); } catch { /* fall through */ } }
  let root = json?.data || json || {};
  if (typeof root === 'string') { try { root = JSON.parse(root); } catch { root = {}; } }
  // Shape variants: bare array of days, a single day object, daily as a
  // date-keyed map — all normalise to {daily:[...]}.
  if (Array.isArray(root)) root = { daily: root };
  else if (!Array.isArray(root.daily) && root.daily && typeof root.daily === 'object')
    root = { ...root, daily: Object.entries(root.daily).map(([date, v]: any) =>
      v && typeof v === 'object' ? { date, ...v } : { date }) };
  else if (!Array.isArray(root.daily) && !root.metrics && (root.date || root.steps !== undefined))
    root = { daily: [root] };
  // Also accept our own aggregate shape {daily,workouts,sleep} (Shortcut-friendly)
  if (Array.isArray(root.daily)) {
    const daily = root.daily.map((d: any) => { const r = cleanRecord<AppleDay>(d); if (!r) return r;
      // Shortcut posts are always "today" aggregates; if its date string was
      // unparseable/empty, stamp today (IST) rather than dropping the metric.
      if (!r.date && Object.keys(r).length > 0) r.date = todayIST();
      // Shortcut Value units are locale-displayed; normalise fractions/litres.
      for (const k of ['spo2', 'bodyFatPct', 'asymmetryPct'])
        if (typeof r[k] === 'number' && (r[k] as number) <= 1) r[k] = Math.round((r[k] as number) * 1000) / 10;
      if (typeof r.waterMl === 'number' && r.waterMl > 0 && r.waterMl < 20) r.waterMl = Math.round(r.waterMl * 1000);
      if (typeof r.sleepHours === 'number' && (r.sleepHours <= 0 || r.sleepHours > 24)) delete r.sleepHours;
      if (typeof r.stepLengthCm === 'number' && r.stepLengthCm < 3) r.stepLengthCm = Math.round(r.stepLengthCm * 1000) / 10;
      return r; })
      .filter((d: AppleDay | null): d is AppleDay => Boolean(d?.date && /^\d{4}-\d{2}-\d{2}/.test(d.date) && Object.keys(d).length > 1));
    const workouts = (Array.isArray(root.workouts) ? root.workouts : []).map((w: any) => cleanRecord<AppleWorkout>(w))
      .filter((w: AppleWorkout | null): w is AppleWorkout => Boolean(w?.date && w?.type));
    const sleep = (Array.isArray(root.sleep) ? root.sleep : []).map((s: any) => cleanRecord<AppleSleep>(s))
      .filter((s: AppleSleep | null): s is AppleSleep => Boolean(s?.date));
    return { source: 'apple-health', daily, workouts, sleep, heightCm: num(root.heightCm),
      importedAt: new Date().toISOString(), via: 'shortcut-json' };
  }
  const days = makeDays(); const sleep: AppleSleep[] = []; let heightCm: number | undefined;
  for (const metric of root.metrics || []) {
    const name = String(metric.name || ''); const units = String(metric.units || '');
    for (const pt of metric.data || []) {
      const date = normalizeDate(pt.date) || ''; if (!date) continue;
      if (name === 'sleep_analysis') {
        const total = pt.totalSleep ?? pt.asleep; if (total) { const mins = total < 24 ? total * 60 : total;
          sleep.push({ date, start: pt.sleepStart, end: pt.sleepEnd, minutes: Math.round(mins),
            deepMin: pt.deep ? Math.round(pt.deep < 24 ? pt.deep * 60 : pt.deep) : undefined,
            remMin: pt.rem ? Math.round(pt.rem < 24 ? pt.rem * 60 : pt.rem) : undefined,
            lightMin: pt.core ? Math.round(pt.core < 24 ? pt.core * 60 : pt.core) : undefined,
            minutesAwake: pt.awake ? Math.round(pt.awake < 24 ? pt.awake * 60 : pt.awake) : undefined });
          days.set(date, 'sleepHours', mins / 60); }
        continue;
      }
      if (name === 'heart_rate') { if (pt.Avg) days.set(date, 'hrAvg', Math.round(pt.Avg));
        if (pt.Min) days.set(date, 'hrMin', Math.round(pt.Min)); if (pt.Max) days.set(date, 'hrMax', Math.round(pt.Max)); continue; }
      if (name === 'height') { const q = pt.qty; if (q) heightCm = units === 'in' ? q * 2.54 : units === 'm' ? q * 100 : q; continue; }
      let v = num(pt.qty ?? pt.Avg); if (v === undefined) continue;
      if (name.includes('distance') && units === 'mi') v *= 1.60934;
      if (name === 'dietary_water' && (units === 'L' || units === 'l')) v *= 1000;
      if (name === 'weight_body_mass' && units === 'lb') v *= 0.453592;
      if ((name === 'oxygen_saturation' || name === 'body_fat_percentage' || name === 'walking_asymmetry_percentage') && v <= 1) v *= 100;
      if (HAE_SUM[name]) days.add(date, HAE_SUM[name], v);
      else if (HAE_AVG[name]) days.set(date, HAE_AVG[name], Math.round(v * 10) / 10);
      else if (HAE_SET[name]) days.set(date, HAE_SET[name], v);
    }
  }
  const workouts: AppleWorkout[] = (root.workouts || []).map((w: any) => {
    const start = String(w.start || ''); const date = normalizeDate(start) || '';
    const distQ = w.distance?.qty; const distU = w.distance?.units || '';
    const minutes = w.duration ? Math.round(w.duration > 1000 ? w.duration / 60 : w.duration) : undefined;
    const distanceKm = distQ ? (distU === 'mi' ? distQ * 1.60934 : distU === 'm' ? distQ / 1000 : distQ) : undefined;
    return { date, start, type: String(w.name || 'Workout'), minutes, distanceKm,
      calories: w.activeEnergyBurned?.qty ? Math.round(w.activeEnergyBurned.qty) : undefined,
      avgHr: w.avgHeartRate?.qty ? Math.round(w.avgHeartRate.qty) : undefined,
      elevationGainM: w.elevationUp?.qty ? Math.round(w.elevationUp.qty) : undefined,
      paceMinPerKm: distanceKm && minutes ? Math.round(minutes / distanceKm * 100) / 100 : undefined };
  }).filter((w: AppleWorkout) => w.date);
  days.map.forEach(d => { if (d.calories && d.basalCalories) d.totalCalories = Math.round((d.calories as number) + (d.basalCalories as number)); });
  return { source: 'apple-health', daily: days.sorted().slice(-180), workouts: workouts.slice(-100),
    sleep: sleep.sort((a, b) => a.date.localeCompare(b.date)).slice(-60), heightCm,
    importedAt: new Date().toISOString(), via: 'health-auto-export' };
}
