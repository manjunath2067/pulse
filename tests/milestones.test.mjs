// Run: node --test tests/milestones.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestMilestone, bestMilestones, formatRaceTime, formatPaceSec } from '../lib/milestones.ts';

// Loaded-window reality (2027-01-01 screenshot): longest run 6.2 km, slower
// than the owner's seeded 2026 Strava PBs (5K 29:05, 10K 1:02:24), so the
// seeded PBs show until a loaded run beats them.
const runs = [
  { date: '2027-01-01', type: 'Run', minutes: 40, distanceKm: 6.2 },      // 6:27/km
  { date: '2026-12-30', type: 'Running', minutes: 31.42, distanceKm: 5.0 }, // 6:17/km exact 5K
  { date: '2026-12-31', type: 'Walk', minutes: 30, distanceKm: 2.1 },
  { date: '2026-12-28', type: 'Run', minutes: 20, distanceKm: 3.0 },       // too short for 5K
];

test('seeded 2026 Strava PBs show when loaded runs are slower', () => {
  const [five, ten] = bestMilestones(runs);
  assert.equal(formatRaceTime(five.seconds), '29:05');
  assert.equal(five.seeded, true);
  assert.equal(five.date, '2026');
  assert.equal(formatRaceTime(ten.seconds), '1:02:24');
  assert.equal(ten.seeded, true);
});

test('best 5K uses exact-distance run actual duration when it beats the seed', () => {
  const m = bestMilestone([{ date: '2027-01-15', type: 'Run', minutes: 28.5, distanceKm: 5.0 }], 5);
  assert.equal(m.seconds, Math.round(28.5 * 60)); // 28:30
  assert.equal(formatRaceTime(m.seconds), '28:30');
  assert.equal(m.exactDistance, true);
  assert.equal(m.estimated, false);
  assert.equal(m.seeded, undefined);
  assert.equal(m.date, '2027-01-15');
});

test('longer run contributes average-pace split, labelled estimated', () => {
  const m = bestMilestone([{ date: '2027-01-01', type: 'Run', minutes: 35, distanceKm: 6.2 }], 5);
  assert.equal(m.seconds, Math.round(35 * 60 * 5 / 6.2)); // 28:14, beats seed
  assert.equal(m.estimated, true);
  assert.equal(m.sourceDistanceKm, 6.2);
});

test('seeded 10K replaced only by a strictly faster >=9.8 km run', () => {
  assert.equal(bestMilestone(runs, 10).seeded, true);
  const equal = [...runs, { date: '2027-02-01', type: 'Run', minutes: 62.4, distanceKm: 10.0 }];
  assert.equal(bestMilestone(equal, 10).seeded, true); // equal does not replace
  const faster = [...runs, { date: '2027-02-01', type: 'Run', minutes: 60, distanceKm: 10.0 }];
  const m = bestMilestone(faster, 10);
  assert.equal(formatRaceTime(m.seconds), '1:00:00');
  assert.equal(m.exactDistance, true);
  assert.equal(m.seeded, undefined);
});

test('faster longer run beats slower exact run; walks/short runs ignored', () => {
  const list = [
    { date: '2026-12-01', type: 'Run', minutes: 35, distanceKm: 5.0 },
    { date: '2026-12-02', type: 'Run', minutes: 58, distanceKm: 10.0 }, // 5:48/km
    { date: '2026-12-03', type: 'Walk', minutes: 50, distanceKm: 5.0 },
    { date: '2026-12-04', type: 'Run', minutes: 12, distanceKm: 2.5 },  // fast but short
  ];
  const [five, ten] = bestMilestones(list);
  assert.equal(formatRaceTime(five.seconds), '29:00'); // split from the 10K
  assert.equal(five.estimated, true);
  assert.equal(formatRaceTime(ten.seconds), '58:00');
});

test('GPS tolerance: 4.9 km qualifies scaled, 4.8 km does not', () => {
  const scaled = bestMilestone([{ date: '2026-12-01', type: 'Run', minutes: 28, distanceKm: 4.9 }], 5);
  assert.equal(scaled.seeded, undefined); // 28:34 scaled, beats seed
  const tooShort = bestMilestone([{ date: '2026-12-01', type: 'Run', minutes: 24, distanceKm: 4.8 }], 5);
  assert.equal(tooShort.seeded, true); // 4.8 km does not qualify, seed stands
});

test('formatting exact times and pace', () => {
  assert.equal(formatRaceTime(29 * 60 + 5), '29:05');
  assert.equal(formatRaceTime(3600 + 2 * 60 + 24), '1:02:24');
  assert.equal(formatRaceTime(undefined), '—');
  assert.equal(formatPaceSec(349), '5:49 /km');
});
