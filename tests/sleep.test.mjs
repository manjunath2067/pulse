// Run: node --test tests/sleep.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifySleepSessions, dedupeSleepSessions, sleepByDate,
  summarizeSleep, effectiveSleepHours, istDateOf, isNapSession,
} from '../lib/sleep.ts';

// Owner report 2027-01-01: afternoon nap visible in Google Health app but
// not on Pulse. Main night ends 2027-01-01 morning IST, nap ends same
// afternoon IST — same wake date, two sessions.
const main = { // 2026-12-31 23:48 IST -> 2027-01-01 06:24 IST, 6.5 h asleep
  date: '2027-01-01', start: '2026-12-31T18:18:00Z', end: '2027-01-01T00:54:00Z', minutes: 390,
};
const nap = { // 2027-01-01 14:00 -> 15:12 IST, 72 min
  date: '2027-01-01', start: '2027-01-01T08:30:00Z', end: '2027-01-01T09:42:00Z', minutes: 72,
};
const prevMain = {
  date: '2026-12-31', start: '2026-12-30T18:30:00Z', end: '2026-12-31T01:00:00Z', minutes: 420,
};

test('main night + afternoon nap same wake date both kept, classified', () => {
  const c = classifySleepSessions([nap, prevMain, main]); // unordered input
  assert.equal(c.length, 3);
  const byEnd = c.map(x => [x.session.end, x.kind]);
  assert.deepEqual(byEnd, [
    [prevMain.end, 'main'],
    [main.end, 'main'],
    [nap.end, 'nap'],
  ]);
  assert.equal(isNapSession(nap), true);
  assert.equal(isNapSession(main), false);
});

test('daily summary: main, nap and total are separate, never overwritten', () => {
  const byDate = sleepByDate([main, nap]);
  const d = byDate.get('2027-01-01');
  assert.equal(d.mainMinutes, 390);
  assert.equal(d.napMinutes, 72);
  assert.equal(d.totalMinutes, 462);
  assert.equal(d.sessions, 2);
  assert.equal(d.naps, 1);
});

test('summarize: last night, nap today, total today and last 24h', () => {
  const now = Date.parse('2027-01-01T13:53:00Z'); // 19:23 IST
  const s = summarizeSleep([prevMain, main, nap], '2027-01-01', now);
  assert.equal(s.sessions, 3);
  assert.equal(s.naps, 1);
  assert.equal(s.mainLastHours, 6.5);
  assert.equal(s.napMinutesToday, 72);
  assert.equal(s.totalSleepHoursToday, 462 / 60); // 7.7 h
  assert.equal(s.totalSleepHours24h, 462 / 60); // prev main ended >24h ago
  assert.equal(s.latestEnd, nap.end);
});

test('nap-only day does not become the main night', () => {
  const s = summarizeSleep([prevMain, nap], '2027-01-01', Date.parse('2027-01-01T13:53:00Z'));
  assert.equal(s.mainLast.date, '2026-12-31'); // last night still yesterday's main
  assert.equal(s.napMinutesToday, 72);
  assert.equal(s.totalSleepHoursToday, 72 / 60);
});

test('Apple per-day aggregate ignored for dates Google sessions cover', () => {
  const appleAgg = { date: '2027-01-01', start: main.start, end: nap.end, minutes: 462 };
  const appleOnly = { date: '2026-12-29', minutes: 400 };
  const merged = dedupeSleepSessions([main, nap], [appleAgg, appleOnly]);
  assert.equal(merged.length, 3); // appleOnly + main + nap, no double count
  assert.equal(merged.filter(s => s.date === '2027-01-01').length, 2);
});

test('effective sleep: nap counts half, capped at 8h', () => {
  assert.equal(effectiveSleepHours(6.5, 1.2), 7.1);
  assert.equal(effectiveSleepHours(7.8, 2), 8);
  assert.equal(effectiveSleepHours(6.5, 0), 6.5);
  assert.equal(effectiveSleepHours(undefined, 0), undefined);
});

test('IST date attribution for timestamps without civil date', () => {
  assert.equal(istDateOf('2027-01-01T00:54:00Z'), '2027-01-01'); // 06:24 IST
  assert.equal(istDateOf('2026-12-31T19:00:00Z'), '2027-01-01'); // 00:30 IST next day
  assert.equal(istDateOf('2027-01-01T09:42:00Z'), '2027-01-01'); // 15:12 IST nap
});
