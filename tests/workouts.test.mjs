// Run: node --test tests/workouts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedupeWorkouts, isSameWorkout, mergeWorkouts } from '../lib/workouts.ts';

// Screenshot duplicates (2027-01-01): sparse Apple-style + rich Google/Fitbit.
const runSparse = { date: '2027-01-01', start: '2027-01-01T06:46:00+05:30', type: 'Run',
  minutes: 40, distanceKm: 6.3, calories: 614, paceMinPerKm: 6.33, source: 'apple-health' };
const runRich = { date: '2027-01-01', start: '2027-01-01T01:16:00Z', type: 'Run',
  minutes: 40, distanceKm: 6.2, calories: 614, paceMinPerKm: 6.48, avgHr: 165,
  elevationGainM: 39, steps: 6158, activeZoneMinutes: 77, source: 'google-health' };
const walkSparse = { date: '2026-12-30', start: '2026-12-30T20:28:00+05:30', type: 'Walk',
  minutes: 146, distanceKm: 7.6, calories: 859, paceMinPerKm: 19.17, source: 'apple-health' };
const walkRich = { date: '2026-12-30', start: '2026-12-30T14:58:00Z', type: 'Walking',
  minutes: 121, distanceKm: 6.4, calories: 859, paceMinPerKm: 18.98, avgHr: 96,
  elevationGainM: 101, steps: 10289, source: 'google-health' };

test('screenshot run duplicates merge into the rich entry', () => {
  const out = dedupeWorkouts([runSparse, runRich]);
  assert.equal(out.length, 1);
  assert.equal(out[0].distanceKm, 6.2);
  assert.equal(out[0].minutes, 40);
  assert.equal(out[0].avgHr, 165);
  assert.equal(out[0].steps, 6158);
  assert.equal(out[0].activeZoneMinutes, 77);
  assert.equal(out[0].elevationGainM, 39);
  assert.equal(out[0].calories, 614);
  assert.deepEqual(out[0].sources.sort(), ['apple-health', 'google-health']);
});

test('screenshot walk duplicates merge despite duration/distance disagreement', () => {
  const out = dedupeWorkouts([walkRich, walkSparse]); // order must not matter
  assert.equal(out.length, 1);
  assert.equal(out[0].distanceKm, 6.4); // Google/Fitbit distance kept
  assert.equal(out[0].minutes, 121);    // Google/Fitbit duration kept
  assert.equal(out[0].avgHr, 96);
  assert.equal(out[0].steps, 10289);
  assert.equal(out[0].calories, 859);
});

test('full screenshot list: 5 rows become 3 workouts', () => {
  const walk2 = { date: '2026-12-31', start: '2026-12-31T21:57:00+05:30', type: 'Walk',
    minutes: 30, distanceKm: 2.1, calories: 236, avgHr: 96, steps: 2938, source: 'google-health' };
  const out = dedupeWorkouts([runSparse, runRich, walk2, walkSparse, walkRich]);
  assert.equal(out.length, 3);
  // Monthly running / longest run see the run once, at the accurate distance.
  const runs = out.filter(w => /run/i.test(w.type));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].distanceKm, 6.2);
  // Training load counts merged minutes once.
  assert.equal(out.reduce((s, w) => s + w.minutes, 0), 40 + 30 + 121);
});

test('distinct sessions are not merged', () => {
  const morning = { ...runRich };
  const evening = { ...runRich, start: '2027-01-01T13:00:00Z' }; // 6:30 PM IST
  assert.equal(isSameWorkout(morning, evening), false);
  assert.equal(dedupeWorkouts([morning, evening]).length, 2);
  // Same time, different type: not a duplicate.
  const walkSameTime = { ...walkRich, start: runRich.start, date: runRich.date };
  assert.equal(isSameWorkout(runRich, walkSameTime), false);
  // Back-to-back short runs, dissimilar numbers: kept separate.
  const a = { date: '2027-01-01', start: '2027-01-01T06:00:00+05:30', type: 'Run', minutes: 10, distanceKm: 2, calories: 120 };
  const b = { date: '2027-01-01', start: '2027-01-01T06:12:00+05:30', type: 'Run', minutes: 30, distanceKm: 5.5, calories: 380 };
  assert.equal(dedupeWorkouts([a, b]).length, 2);
});

test('start within 10 min with similar numbers merges (clock skew)', () => {
  const skewed = { ...runSparse, start: '2027-01-01T06:52:00+05:30' };
  assert.equal(isSameWorkout(skewed, runRich), true);
});

test('missing start time falls back to same day/type/size', () => {
  const noStart = { date: '2027-01-01', type: 'Running', minutes: 41, distanceKm: 6.25, calories: 610, source: 'apple-health' };
  const out = dedupeWorkouts([noStart, runRich]);
  assert.equal(out.length, 1);
  assert.equal(out[0].avgHr, 165);
});

test('merge fills gaps from sparse entry and fixes pace', () => {
  const richNoElev = { ...runRich }; delete richNoElev.elevationGainM;
  const sparseElev = { ...runSparse, elevationGainM: 55, cadence: 172 };
  const m = mergeWorkouts(sparseElev, richNoElev);
  assert.equal(m.elevationGainM, 55);
  assert.equal(m.cadence, 172);
  assert.equal(m.distanceKm, 6.2);
  // Rich entry's own pace (from moving time) is kept when distance/duration
  // also come from it; it need not equal minutes/distance exactly.
  assert.equal(m.paceMinPerKm, runRich.paceMinPerKm);
});

test('duplicate within a single source also dedupes', () => {
  const again = { ...runRich, distanceKm: 6.25 };
  assert.equal(dedupeWorkouts([runRich, again]).length, 1);
});
