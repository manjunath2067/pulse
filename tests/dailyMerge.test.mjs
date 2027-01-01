// Run: node --test tests/dailyMerge.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeDaily, lastCalendarDays, stepsAudit } from '../lib/dailyMerge.ts';

test('steps are never summed across Google + Apple; Google wins', () => {
  const out = mergeDaily(
    [{ date: '2027-01-01', steps: 7072, distanceKm: 8.1, floors: 12 }],
    [{ date: '2027-01-01', steps: 11240, distanceKm: 9.4, floors: 20, foodKcal: 442, waterMl: 1000 }],
    '2027-01-01',
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].steps, 7072); // not 18312 (sum), not 11240 (rolling-24h max)
  assert.equal(out[0].stepsSource, 'google-health');
  assert.equal(out[0].stepsGoogle, 7072);
  assert.equal(out[0].stepsApple, 11240); // kept for diagnostics only
  assert.equal(out[0].distanceKm, 8.1);
  assert.equal(out[0].floors, 12); // Google calendar-day floors, not rolling Apple
  assert.equal(out[0].foodKcal, 442); // Apple still supplies nutrition
  assert.equal(out[0].waterMl, 1000);
});

test('Apple steps are fallback only when Google has none for the day', () => {
  const out = mergeDaily(
    [{ date: '2026-12-31', steps: 9000 }],
    [{ date: '2026-12-31', steps: 9500 }, { date: '2027-01-01', steps: 5000 }],
    '2027-01-01',
  );
  assert.equal(out[0].steps, 9000);
  assert.equal(out[0].stepsSource, 'google-health');
  assert.equal(out[1].steps, 5000);
  assert.equal(out[1].stepsSource, 'apple-health');
});

test('duplicate dates inside one source collapse by max, never sum', () => {
  const out = mergeDaily(
    [{ date: '2026-12-30', steps: 8000 }, { date: '2026-12-30', steps: 8200 }],
    [],
    '2027-01-01',
  );
  assert.equal(out.length, 1);
  assert.equal(out[0].steps, 8200);
});

test('future-dated entries are dropped', () => {
  const out = mergeDaily([{ date: '2027-01-02', steps: 99999 }], [], '2027-01-01');
  assert.equal(out.length, 0);
});

test('28-day window is calendar days, not last 28 entries', () => {
  // Sparse entries spanning 40 days: slice(-28) would include all of these.
  const days = [];
  for (let i = 0; i < 40; i += 2) {
    const d = new Date(Date.UTC(2026, 10, 23 + i)).toISOString().slice(0, 10);
    days.push({ date: d, steps: 10000, stepsSource: 'google-health' });
  }
  const win = lastCalendarDays(days, '2027-01-01', 28);
  assert.ok(win.every(d => d.date >= '2026-12-05' && d.date <= '2027-01-01'));
  assert.equal(win.length, 14); // every other day inside the window
  assert.equal(stepsAudit(win).total, 140000);
});

test('screenshot-scale total is preserved when days are Google-only', () => {
  // 28 calendar days (2026-12-05..2027-01-01) summing to the screenshot's
  // 3,02,601 with a 39,307 peak day: merge must not change the arithmetic.
  const google = [];
  let remaining = 302601 - 39307;
  for (let i = 0; i < 28; i++) {
    const date = new Date(Date.UTC(2026, 11, 5 + i)).toISOString().slice(0, 10);
    const steps = i === 0 ? 39307 : Math.floor(remaining / (28 - i));
    if (i > 0) remaining -= steps;
    google.push({ date, steps });
  }
  assert.equal(google.reduce((s, d) => s + d.steps, 0), 302601);
  // Apple rolling values present on some days must not inflate the total.
  const apple = google.slice(-3).map(d => ({ date: d.date, steps: d.steps + 4000 }));
  const merged = mergeDaily(google, apple, '2027-01-01');
  const audit = stepsAudit(lastCalendarDays(merged, '2027-01-01', 28));
  assert.equal(audit.total, 302601);
  assert.equal(audit.days, 28);
  assert.equal(audit.googleDays, 28);
  assert.equal(audit.appleDays, 0);
  assert.equal(Math.round(audit.avgPerDay), 10807);
  assert.equal(audit.maxDay.date, '2026-12-05');
  assert.equal(audit.maxDay.steps, 39307);
});
