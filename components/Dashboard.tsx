'use client';
import { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import type { Insight } from '@/lib/insights';
import { parseAppleExportXml, parseHealthAutoExport, type AppleData } from '@/lib/appleHealth';

type Day = { date: string; steps?: number; distanceKm?: number; calories?: number; totalCalories?: number; floors?: number;
  restingHr?: number; hrv?: number; nonRemHr?: number; spo2?: number; spo2Low?: number; weightKg?: number; bodyFatPct?: number;
  sleepHours?: number; hrAvg?: number; hrMin?: number; hrMax?: number; activeMinutes?: number; zoneMinutes?: number;
  zoneFatBurn?: number; zoneCardio?: number; zonePeak?: number; foodKcal?: number; proteinG?: number; carbsG?: number;
  fatG?: number; fiberG?: number; sugarG?: number; waterMl?: number; elevationGainM?: number; sedentaryMinutes?: number;
  respiratoryRate?: number; skinTempC?: number; skinTempBaselineC?: number; vo2Max?: number; bloodGlucose?: number;
  basalCalories?: number; walkingSpeedKmh?: number; stepLengthCm?: number; asymmetryPct?: number };
type SleepRec = { date: string; start?: string; end?: string; minutes?: number; minutesAwake?: number;
  minutesToFallAsleep?: number; efficiency?: number; awakenings?: number; deepMin?: number; remMin?: number; lightMin?: number };
type Workout = { date: string; start?: string; type: string; minutes?: number; distanceKm?: number; calories?: number;
  elevationGainM?: number; avgHr?: number; paceMinPerKm?: number; steps?: number; activeZoneMinutes?: number;
  cadence?: number; strideLengthM?: number; hasGps?: boolean };
type Diag = { type: string; ok: boolean; status?: number; count: number; error?: string };
type Data = { source: string; daily: Day[]; sleep?: SleepRec[]; workouts: Workout[]; heightCm?: number; diagnostics?: Diag[]; error?: string; message?: string };
const avg = (a: (number | undefined)[]) => { const v = a.filter((x): x is number => typeof x === 'number' && x > 0); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : undefined; };
const sum = (a: (number | undefined)[]) => a.reduce((s: number, x) => s + (x || 0), 0);
const fmt = (v?: number, d = 0) => v === undefined || !isFinite(v) ? '—' : v.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d });
const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Math.round(v)));
const timeOf = (iso?: string) => iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '—';
const dur = (min?: number) => min === undefined ? '—' : min >= 60 ? `${Math.floor(min / 60)}h ${Math.round(min % 60)}m` : `${Math.round(min)}m`;
const paceFmt = (p?: number) => p ? `${Math.floor(p)}:${String(Math.round((p % 1) * 60)).padStart(2, '0')} /km` : '—';

function Ring({ value, label, sub, color, has }: { value: number; label: string; sub: string; color: string; has: boolean }) {
  const r = 52, c = 2 * Math.PI * r, p = has ? clamp(value) : 0;
  return <div className="ringWrap">
    <svg viewBox="0 0 128 128" className="ringSvg" role="img" aria-label={`${label} ${has ? p + '%' : 'no data'}`}>
      <defs><linearGradient id={`g-${label}`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stopColor={color} /><stop offset="100%" stopColor={color} stopOpacity=".55" />
      </linearGradient></defs>
      <circle cx="64" cy="64" r={r} className="ringTrack" />
      <circle cx="64" cy="64" r={r} className="ringArc" stroke={`url(#g-${label})`}
        strokeDasharray={c} strokeDashoffset={c - (p / 100) * c} />
    </svg>
    <div className="ringCenter"><div className="ringValue">{has ? `${p}%` : '—'}</div></div>
    <div className="ringLabelBelow">{label}</div>
    <div className="ringSub">{sub}</div>
  </div>;
}

function Spark({ data, k, color }: { data: Day[]; k: keyof Day; color: string }) {
  const vals = data.slice(-28).map(d => Number(d[k] || 0)).filter(v => v > 0);
  if (vals.length < 2) return <div className="sparkEmpty">Trend appears with more days of data</div>;
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
  const pts = vals.map((v, i) => [i / (vals.length - 1) * 100, 34 - ((v - min) / span) * 28] as const);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const id = `s-${String(k)}`;
  return <svg viewBox="0 0 100 38" preserveAspectRatio="none" className="spark" aria-label={`${String(k)} trend`}>
    <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor={color} stopOpacity=".35" /><stop offset="100%" stopColor={color} stopOpacity="0" />
    </linearGradient></defs>
    <path d={`${line} L100,38 L0,38 Z`} fill={`url(#${id})`} />
    <path d={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="2.2" fill={color} />
  </svg>;
}
function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return <div className="stat"><div className="label">{label}</div><div className="statValue">{value}</div>{note && <p className="note">{note}</p>}</div>;
}

export default function Dashboard({ configured, signedIn }: { configured: boolean; signedIn: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [msg, setMsg] = useState('');
  const [insight, setInsight] = useState<(Insight & { configured?: boolean; note?: string }) | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [tab, setTab] = useState('home');
  const [apple, setApple] = useState<AppleData | null>(null);
  const [appleMsg, setAppleMsg] = useState('');
  useEffect(() => { try { const c = localStorage.getItem('pulse-apple'); if (c) setApple(JSON.parse(c)); } catch {} }, []);
  useEffect(() => { if (signedIn) fetch('/api/ingest/apple-health').then(r => r.json()).then(j => {
    if (j?.data?.daily?.length) { setApple(j.data); try { localStorage.setItem('pulse-apple', JSON.stringify(j.data)); } catch {}
      setAppleMsg(`Apple Health synced automatically · last ${new Date(j.storedAt).toLocaleString('en-IN')} · storage: ${j.persistence === 'kv' ? 'durable (KV)' : 'server memory + this browser cache'}`); }
  }).catch(() => {}); }, [signedIn]);
  useEffect(() => { const t = localStorage.getItem('pulse-theme'); if (t === 'light' || t === 'dark') setTheme(t); }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('pulse-theme', theme); }, [theme]);
  useEffect(() => {
    if (signedIn) fetch('/api/health').then(async r => {
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setMsg('Health API error: ' + (j.message || j.error || r.status) + ' — try Sign out, then sign in again.');
      setData(j);
    }).catch(() => setMsg('Could not load Google Health data.'));
  }, [signedIn]);

  const merged = useMemo(() => {
    const applePreferred = ['foodKcal','proteinG','carbsG','fatG','fiberG','sugarG','waterMl','floors','walkingSpeedKmh','stepLengthCm','asymmetryPct','basalCalories'];
    const byDate = new Map<string, Day>();
    (apple?.daily || []).forEach(d => byDate.set(d.date, { ...(d as Day) }));
    (data?.daily || []).forEach(d => { const cur = byDate.get(d.date) || { date: d.date };
      Object.entries(d).forEach(([k, v]) => { if (v !== undefined && (cur[k as keyof Day] === undefined || !applePreferred.includes(k))) (cur as any)[k] = v; });
      byDate.set(d.date, cur); });
    const daily = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    const wKey = (w: Workout) => `${w.date}|${Math.round(w.minutes || 0)}|${Math.round((w.distanceKm || 0) * 2) / 2}`;
    const wMap = new Map<string, Workout>();
    (apple?.workouts || []).forEach(w => wMap.set(wKey(w as Workout), w as Workout));
    (data?.workouts || []).forEach(w => { const k = wKey(w); const ex = wMap.get(k);
      wMap.set(k, ex ? { ...ex, ...Object.fromEntries(Object.entries(w).filter(([, v]) => v !== undefined)) } : w); });
    const workouts = [...wMap.values()].sort((a, b) => String(a.start || a.date).localeCompare(String(b.start || b.date)));
    const sMap = new Map<string, SleepRec>();
    (apple?.sleep || []).forEach(x => sMap.set(x.date, x as SleepRec));
    (data?.sleep || []).forEach(x => sMap.set(x.date, { ...(sMap.get(x.date) || {}), ...x }));
    const sleep = [...sMap.values()].sort((a, b) => a.date.localeCompare(b.date));
    return { daily, workouts, sleep, heightCm: data?.heightCm || apple?.heightCm };
  }, [data, apple]);
  const daily = merged.daily;
  const last = daily[daily.length - 1];
  const todayStr = new Date().toISOString().slice(0, 10);
  const today = daily.find(d => d.date === todayStr) || last;

  const stats = useMemo(() => {
    const last7 = daily.slice(-7), prev7 = daily.slice(-14, -7), base = daily.slice(-28);
    const sleep = avg(last7.map(d => d.sleepHours));
    const sleepLast = [...daily].reverse().find(d => d.sleepHours)?.sleepHours;
    const rhr = avg(last7.map(d => d.restingHr)), rhrBase = avg(base.map(d => d.restingHr));
    const hrv = avg(last7.map(d => d.hrv)), hrvBase = avg(base.map(d => d.hrv));
    const workouts = merged.workouts;
    const inDays = (n: number) => workouts.filter(w => Date.now() - Date.parse(w.date) < n * 864e5);
    const load7 = inDays(7).reduce((s, w) => s + (w.minutes || 0), 0);
    const load28 = inDays(28).reduce((s, w) => s + (w.minutes || 0), 0) / 4;
    const ratio = load28 ? load7 / load28 : undefined;
    // ---- Score formulas (documented in "How your scores work" + README) ----
    // Recovery = 65 base
    //   + sleep term: clamp((sleepAvg7 - 7.2h) * 14, -22, +18)
    //   + HRV term:   clamp((hrvAvg7/hrvBase28 - 1) * 60, -12, +12)
    //   + RHR term:   clamp((rhrBase28 - rhrAvg7) * 2, -12, +8)
    //   - 10 if acute:chronic load ratio > 1.4.  Clamped 5..99.
    const sleepTerm = sleep ? Math.max(-22, Math.min(18, (sleep - 7.2) * 14)) : 0;
    const hrvTerm = hrv && hrvBase ? Math.max(-12, Math.min(12, (hrv / hrvBase - 1) * 60)) : 0;
    const rhrTerm = rhr && rhrBase ? Math.max(-12, Math.min(8, (rhrBase - rhr) * 2)) : 0;
    const loadPenalty = ratio && ratio > 1.4 ? -10 : 0;
    const recovery = clamp(65 + sleepTerm + hrvTerm + rhrTerm + loadPenalty, 5, 99);
    // Strain = load part (min(ratio,1.8)/1.8*68, or 45 if training without baseline, 8 if none)
    //        + movement part (min(stepsAvg7/12000,1)*32). Clamped 0..100.
    const steps = avg(last7.map(d => d.steps));
    const strainLoad = ratio ? Math.min(ratio, 1.8) / 1.8 * 68 : load7 ? 45 : 8;
    const strainMove = steps ? Math.min(steps / 12000, 1) * 32 : 0;
    const strain = clamp(strainLoad + strainMove);
    // Sleep score = sleepAvg7/8h*100 - consistency penalty (stdev of last 7 nights * 8). Clamped 0..100.
    const sleepVals = last7.map(d => d.sleepHours).filter((x): x is number => !!x);
    const sd = sleepVals.length > 1 && sleep ? Math.sqrt(avg(sleepVals.map(v => (v - sleep) ** 2)) || 0) : 0;
    const sleepScore = sleep ? clamp(sleep / 8 * 100 - sd * 8) : 0;
    const longest = Math.max(0, ...workouts.map(w => w.distanceKm || 0));
    const weight = [...daily].reverse().find(d => d.weightKg)?.weightKg;
    const runs = workouts.filter(w => /run/i.test(w.type) && w.distanceKm);
    // Goals (clarified 2027-01-01): ONE single 21.1 km run in the first 6 months
    // of 2027 (not cumulative), plus 90 km of running per calendar month.
    const longestRun = Math.max(0, ...runs.map(w => w.distanceKm || 0));
    const istToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const [curY, curM, curD] = istToday.split('-').map(Number);
    const monthlyRunning = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(Date.UTC(curY, curM - 1 - (5 - i), 1));
      const key = d.toISOString().slice(0, 7);
      const monthRuns = runs.filter(w => w.date.slice(0, 7) === key);
      return { key, label: d.toLocaleDateString('en-IN', { month: 'short', timeZone: 'UTC' }),
        km: monthRuns.reduce((s, w) => s + (w.distanceKm || 0), 0), runs: monthRuns.length, current: i === 5 };
    });
    const thisMonth = monthlyRunning[5];
    const daysInMonth = new Date(Date.UTC(curY, curM, 0)).getUTCDate();
    const monthlyGoalKm = 90;
    const monthlyRemainingKm = Math.max(0, monthlyGoalKm - thisMonth.km);
    const daysLeftInMonth = Math.max(1, daysInMonth - curD + 1);
    const monthlyProjectedKm = curD >= 7 ? thisMonth.km / curD * daysInMonth : undefined;
    const kmPerWeekNeeded = monthlyRemainingKm / daysLeftInMonth * 7;
    const bestPaceRun = runs.filter(w => (w.distanceKm || 0) >= 4).sort((a, b) => (a.paceMinPerKm || 99) - (b.paceMinPerKm || 99))[0];
    return {
      sleep, sleepLast, rhr, rhrBase, hrv, hrvBase, spo2: avg(last7.map(d => d.spo2)),
      steps, stepsPrev: avg(prev7.map(d => d.steps)), load7, load28, ratio,
      recovery, strain, sleepScore, longest, longestRun, weight,
      monthlyRunning, thisMonthKm: thisMonth.km, runsThisMonth: thisMonth.runs,
      prevMonthKm: monthlyRunning[4].km, monthlyGoalKm, monthlyRemainingKm,
      monthlyProjectedKm, kmPerWeekNeeded, daysLeftInMonth,
      sleepTerm, hrvTerm, rhrTerm, loadPenalty, strainLoad, strainMove, sleepSd: sd,
      workouts7: inDays(7).length, distance7: inDays(7).reduce((s, w) => s + (w.distanceKm || 0), 0),
      stepsTotal28: sum(base.map(d => d.steps)), distanceTotal28: sum(base.map(d => d.distanceKm)),
      workouts28: inDays(28).length, bestPaceRun,
      maxStepsDay: daily.reduce((m, d) => (d.steps || 0) > (m?.steps || 0) ? d : m, undefined as Day | undefined),
    };
  }, [merged, daily]);

  const has = daily.length > 0;
  const lastSleep = merged.sleep[merged.sleep.length - 1];
  const latestWorkout = merged.workouts[merged.workouts.length - 1];
  const aggregates = useMemo(() => has ? {
    date: last?.date, recovery: stats.recovery, strain: stats.strain, sleepScore: stats.sleepScore,
    sleepHoursAvg7: stats.sleep, sleepHoursLast: stats.sleepLast,
    restingHrAvg7: stats.rhr, restingHrBaseline: stats.rhrBase, hrvAvg7: stats.hrv, hrvBaseline: stats.hrvBase,
    spo2Avg7: stats.spo2, stepsAvg7: stats.steps, stepsPrev7: stats.stepsPrev,
    loadMinutes7: stats.load7, loadMinutesChronicWeekly: stats.load28, acuteChronicRatio: stats.ratio,
    longestRunKm: stats.longestRun, weightKg: stats.weight, workouts7: stats.workouts7, distanceKm7: stats.distance7,
    monthlyRunKm: stats.thisMonthKm, monthlyRunGoalKm: stats.monthlyGoalKm,
    monthlyRunRemainingKm: stats.monthlyRemainingKm, monthlyRunProjectedKm: stats.monthlyProjectedKm,
    runsThisMonth: stats.runsThisMonth, prevMonthRunKm: stats.prevMonthKm,
    kmPerWeekNeeded: stats.kmPerWeekNeeded, daysLeftInMonth: stats.daysLeftInMonth,
  } : null, [has, last, stats]);

  useEffect(() => {
    if (!aggregates) return;
    const cacheKey = 'pulse-insight-' + (aggregates.date || '') + '-' + aggregates.recovery + '-' + aggregates.strain
      + '-' + Math.round(aggregates.monthlyRunKm || 0) + '-' + Math.round((aggregates.longestRunKm || 0) * 10);
    try { const c = localStorage.getItem(cacheKey); if (c) { setInsight(JSON.parse(c)); return; } } catch {}
    setAiLoading(true);
    fetch('/api/insights', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aggregates }) })
      .then(r => r.json()).then(j => { setInsight(j); try { localStorage.setItem(cacheKey, JSON.stringify(j)); } catch {} })
      .catch(() => {}).finally(() => setAiLoading(false));
  }, [aggregates]);

  async function importTakeout(file: File) {
    setMsg('Reading Takeout ZIP in your browser…');
    try {
      const zip = await JSZip.loadAsync(file); const byDay = new Map<string, Day>(); const workouts: Workout[] = [];
      const get = (date: string) => { const o = byDay.get(date) || { date }; byDay.set(date, o); return o; };
      for (const entry of Object.values(zip.files)) {
        if (entry.dir || !/\.(json|csv)$/i.test(entry.name)) continue;
        const text = await entry.async('text'); const lower = entry.name.toLowerCase();
        if (lower.endsWith('.json')) {
          try {
            const j = JSON.parse(text); const arr = Array.isArray(j) ? j : (j.dataPoints || j.activities || []);
            for (const p of arr) {
              const date = String(p.date || p.startTime || p.start_time || p.interval?.startTime || '').slice(0, 10);
              if (!/^\d{4}-/.test(date)) continue; const d = get(date);
              if (lower.includes('step')) d.steps = (d.steps || 0) + (p.count || p.steps || p.value || 0);
              if (lower.includes('weight')) d.weightKg = p.kilograms || (p.grams ? p.grams / 1000 : undefined) || d.weightKg;
              if (lower.includes('sleep')) d.sleepHours = p.hours || (p.minutes ? p.minutes / 60 : d.sleepHours);
              if (lower.includes('exercise') || lower.includes('activit')) workouts.push({ date, type: p.exerciseType || p.activityType || 'Workout', minutes: p.minutes, distanceKm: p.distanceKm });
            }
          } catch {}
        }
      }
      const imported = { source: 'takeout', daily: [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)), workouts };
      if (!imported.daily.length) { setMsg('No recognisable daily health records found in that ZIP. Try a Google Takeout export including Google Health / Fitbit.'); return; }
      setData(imported); setMsg(`Imported ${imported.daily.length} days from Takeout. Nothing was uploaded.`);
    } catch { setMsg('That ZIP could not be read.'); }
  }

  async function importApple(file: File) {
    setAppleMsg('Reading Apple Health file in your browser…');
    try {
      let parsed: AppleData;
      if (/\.zip$/i.test(file.name)) {
        const zip = await JSZip.loadAsync(file);
        const entry = Object.values(zip.files).find(f => /export\.xml$/i.test(f.name)) ||
          Object.values(zip.files).find(f => /\.json$/i.test(f.name));
        if (!entry) { setAppleMsg('No export.xml found in that ZIP. Use Health app → profile → Export All Health Data.'); return; }
        const text = await entry.async('text');
        parsed = /\.json$/i.test(entry.name) ? parseHealthAutoExport(JSON.parse(text)) : parseAppleExportXml(text);
      } else if (/\.json$/i.test(file.name)) parsed = parseHealthAutoExport(JSON.parse(await file.text()));
      else parsed = parseAppleExportXml(await file.text());
      if (!parsed.daily.length) { setAppleMsg('No recognisable Apple Health records found.'); return; }
      setApple(parsed); try { localStorage.setItem('pulse-apple', JSON.stringify(parsed)); } catch {}
      setAppleMsg(`Apple Health backfill imported: ${parsed.daily.length} days, ${parsed.workouts.length} workouts, ${parsed.sleep.length} sleep nights. Stored only in this browser.`);
    } catch { setAppleMsg('That file could not be read. Large exports can take a minute — try again.'); }
  }
  const now = new Date();
  const greeting = now.getHours() < 12 ? 'Good morning' : now.getHours() < 17 ? 'Good afternoon' : 'Good evening';
  const todayLabel = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  const bmi = stats.weight && merged.heightCm ? stats.weight / (((merged.heightCm || 0) / 100) ** 2) : undefined;
  const signed = (v: number) => `${v >= 0 ? '+' : ''}${fmt(v, 1)}`;
  const nav = [['home', '⌂', 'Home'], ['fitness', '🏃', 'Fitness'], ['biology', '♥', 'Biology'], ['journal', '✎', 'Journal']] as const;
  const go = (id: string) => { setTab(id); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  return <main className="wrap" id="home">
    <header className="topbar">
      <div className="brand"><span className="brandMark" />Pulse</div>
      <div className="topActions">
        <button className="chip" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme">{theme === 'dark' ? '☀ Light' : '● Dark'}</button>
        {signedIn ? <><a className="chip" href="/">Refresh</a><a className="chip" href="/api/auth/logout">Sign out</a></>
          : configured ? <a className="btn" href="/api/auth/login">Sign in with Google</a>
            : <span className="badge">Setup required</span>}
      </div>
    </header>

    <section className="heroCard">
      <div className="heroText">
        <div className="eyebrow">Today · {todayLabel}</div>
        <h1>{greeting}, Manjunath!</h1>
        <p className="sub">{has ? (stats.recovery >= 80 ? 'Primed for progress — go for quality today.' : stats.recovery >= 60 ? 'Steady. Build smart, keep it controlled.' : 'Recover first today — easy movement and early sleep.') : 'Recovery, strain and sleep scores from Google Health, with AI coaching and a Takeout importer as fallback.'}</p>
      </div>
      <div className="rings">
        <Ring label="Strain" value={stats.strain} has={has} color="#fb923c" sub={has ? `${fmt(stats.load7)} min this week` : '—'} />
        <Ring label="Recovery" value={stats.recovery} has={has} color="#34d399" sub={has ? (stats.recovery >= 80 ? 'Go for quality' : stats.recovery >= 60 ? 'Controlled effort' : 'Take it easy') : '—'} />
        <Ring label="Sleep" value={stats.sleepScore} has={has} color="#818cf8" sub={has ? `${fmt(stats.sleep, 1)} h avg · need 8 h` : '—'} />
      </div>
      {has && <details className="howScores">
        <summary>How your scores work — today's inputs</summary>
        <div className="howGrid">
          <div><h3>Recovery {stats.recovery}%</h3>
            <p>Starts at <b>65</b>, then adjusts:</p>
            <ul>
              <li>Sleep {signed(stats.sleepTerm)} — 7-day avg {fmt(stats.sleep, 1)} h vs 7.2 h reference × 14 (capped −22…+18)</li>
              <li>HRV {signed(stats.hrvTerm)} — {fmt(stats.hrv)} ms vs 28-day baseline {fmt(stats.hrvBase)} ms (capped ±12)</li>
              <li>Resting HR {signed(stats.rhrTerm)} — {fmt(stats.rhr)} bpm vs baseline {fmt(stats.rhrBase)} bpm (capped −12…+8)</li>
              <li>Load spike {stats.loadPenalty} — acute:chronic {fmt(stats.ratio, 2)} (penalty only above 1.4)</li>
            </ul><p className="note">65 {signed(stats.sleepTerm)} {signed(stats.hrvTerm)} {signed(stats.rhrTerm)} {signed(stats.loadPenalty)} = {stats.recovery}%. Clamped 5–99.</p></div>
          <div><h3>Strain {stats.strain}%</h3>
            <ul>
              <li>Training load {fmt(stats.strainLoad, 1)} pts — this week {fmt(stats.load7)} min vs chronic {fmt(stats.load28)} min/week (ratio {fmt(stats.ratio, 2)}; ratio 1.8 = full 68 pts)</li>
              <li>Daily movement {fmt(stats.strainMove, 1)} pts — steps avg {fmt(stats.steps)}/day (12,000 = full 32 pts)</li>
            </ul><p className="note">Load + movement = {stats.strain}%. Higher = more effort accumulated this week.</p></div>
          <div><h3>Sleep {stats.sleepScore}%</h3>
            <ul>
              <li>Duration — 7-day avg {fmt(stats.sleep, 1)} h of 8 h need = {stats.sleep ? fmt(stats.sleep / 8 * 100) : '—'} pts</li>
              <li>Consistency −{fmt(stats.sleepSd * 8, 1)} — night-to-night variation (stdev {fmt(stats.sleepSd, 2)} h × 8)</li>
            </ul><p className="note">Last night {fmt(stats.sleepLast, 1)} h. Consistent timing protects the score.</p></div>
        </div>
        <p className="note">These are transparent estimates from your Google Health data — not Bevel's proprietary algorithms, and not medical advice. Exact formulas are also in the repo README.</p>
      </details>}
    </section>

    {!has && <section className="card notice">
      <span className="badge">{data?.source === 'takeout' ? 'Takeout' : 'No live data yet'}</span>
      <h2>{configured ? 'Connect Google Health to see your real scores' : 'Almost there — OAuth credentials not added yet'}</h2>
      <p className="note">This dashboard never shows sample health numbers as if they were yours. {signedIn ? 'You are signed in, but no health points came back yet. Check Connection diagnostics below, then Sign out and sign in again to re-consent.' : configured ? 'Sign in with the allowed Google account, or import a Takeout ZIP below.' : 'Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and AUTH_SECRET in Vercel, add the redirect URI from the README in Google Cloud, then redeploy.'}</p>
      {msg && <p className="note"><b>{msg}</b></p>}
    </section>}

    {has && latestWorkout && <section className="card winCard">
      <div className="label">Latest workout</div>
      <h2>{stats.strain >= 60 ? 'Another workout win 💥' : 'Workout logged ✓'}</h2>
      <p className="coachSummary">Nice work — your {latestWorkout.type} session ({latestWorkout.date}{latestWorkout.start ? `, ${timeOf(latestWorkout.start)}` : ''})
        {latestWorkout.distanceKm ? ` covered ${fmt(latestWorkout.distanceKm, 1)} km` : ''}{latestWorkout.minutes ? ` in ${dur(latestWorkout.minutes)}` : ''}
        {latestWorkout.paceMinPerKm ? ` at ${paceFmt(latestWorkout.paceMinPerKm)}` : ''}.
        {stats.strain >= 60 ? ` That helped take this week's Strain to ${stats.strain}% — solid effort banked.` : ` Strain is at ${stats.strain}% this week — room to build if Recovery allows.`}</p>
    </section>}

    {has && <section className="card coach">
      <div className="coachHead"><span className="aiDot" /><div>
        <div className="label">{insight?.source === 'ai' ? `AI Coach${insight.model ? ' · ' + insight.model : ''}` : 'Coach insight'}</div>
        <h2>{aiLoading && !insight ? 'Reading your metrics…' : insight?.headline || 'Your daily brief'}</h2></div></div>
      {insight && <>
        <p className="coachSummary">{insight.summary}</p>
        <ul className="actions">{insight.actions.map((a, i) => <li key={i}>{a}</li>)}</ul>
        {insight.watchout && <p className="watchout">⚠ {insight.watchout}</p>}
        {insight.note && <p className="note">{insight.note}</p>}
      </>}
    </section>}

    <h2 className="sectionTitle" id="fitness">Fitness</h2>
    <div className="grid">
      <section className="card span12"><h2>Today summary{today && today.date !== todayStr ? ` (${today.date}, latest day)` : ''}</h2>
        <div className="statGrid">
          <Stat label="Steps" value={fmt(today?.steps)} note={`${fmt(today?.distanceKm, 1)} km`} />
          <Stat label="Active calories" value={`${fmt(today?.calories)} kcal`} note={today?.totalCalories ? `Total ${fmt(today.totalCalories)} kcal` : undefined} />
          <Stat label="Floors" value={fmt(today?.floors)} note={today?.elevationGainM ? `Elevation gain ${fmt(today.elevationGainM)} m` : undefined} />
          <Stat label="Active minutes" value={fmt(today?.activeMinutes)} note={today?.zoneMinutes ? `Zone minutes ${fmt(today.zoneMinutes)}` : undefined} />
          <Stat label="Heart rate" value={today?.hrAvg ? `${fmt(today.hrAvg)} bpm avg` : '—'} note={today?.hrMin ? `Low ${fmt(today.hrMin)} · Peak ${fmt(today.hrMax)} bpm` : undefined} />
          <Stat label="Sleep" value={`${fmt(today?.sleepHours, 1)} h`} note={lastSleep ? `${timeOf(lastSleep.start)} → ${timeOf(lastSleep.end)}` : undefined} />
        </div></section>

      <section className="card span12"><div className="label">Training load</div>
        <div className="big">{fmt(stats.load7)}<span className="unit"> min this week</span></div>
        <p className="note">Chronic {fmt(stats.load28)} min/week · acute:chronic {fmt(stats.ratio, 2)} (sweet spot 0.8–1.3) · {stats.workouts7} workouts, {fmt(stats.distance7, 1)} km</p>
        <div className="progress"><i style={{ width: `${Math.min(100, stats.ratio ? stats.ratio / 1.5 * 100 : 0)}%` }} /></div>
        <p className="note">Zone minutes today: fat burn {fmt(today?.zoneFatBurn)} · cardio {fmt(today?.zoneCardio)} · peak {fmt(today?.zonePeak)}{today?.sedentaryMinutes ? ` · sedentary ${dur(today.sedentaryMinutes)}` : ''}</p></section>

      <section className="card span6"><div className="label">Half marathon · single run by Jun 2027</div>
        <div className="big">{fmt(stats.longestRun, 1)}<span className="unit"> / 21.1 km longest single run</span></div>
        <div className="progress green"><i style={{ width: `${Math.min(100, stats.longestRun / 21.1 * 100)}%` }} /></div>
        <p className="note">{has ? (stats.longestRun >= 21.1
          ? 'Goal achieved — a single 21.1 km run is in the bank. 🎉'
          : `${fmt(Math.max(0, 21.1 - stats.longestRun), 1)} km to go on the long run. One continuous run, not cumulative — build it by ≤10% per week.`)
          : 'Your longest single run will appear here.'}
          {stats.bestPaceRun ? ` Best pace (≥4 km): ${paceFmt(stats.bestPaceRun.paceMinPerKm)} on ${stats.bestPaceRun.date}.` : ''}</p></section>

      <section className="card span6"><div className="label">Monthly running · 90 km goal</div>
        <div className="big">{fmt(stats.thisMonthKm, 1)}<span className="unit"> / 90 km this month</span></div>
        <div className="progress green"><i style={{ width: `${Math.min(100, stats.thisMonthKm / 90 * 100)}%` }} /></div>
        <p className="note">{has ? (stats.monthlyRemainingKm <= 0
          ? `Goal smashed — ${stats.runsThisMonth} runs this month. 🎉`
          : `${fmt(stats.monthlyRemainingKm, 1)} km to go in ${stats.daysLeftInMonth} days (~${fmt(stats.kmPerWeekNeeded, 1)} km/week) · ${stats.runsThisMonth} runs so far.`)
          : 'Running distance this month will appear here.'}
          {stats.monthlyProjectedKm !== undefined ? ` On pace for ~${fmt(stats.monthlyProjectedKm)} km.` : ''}</p>
        <div className="monthChart" role="img" aria-label={`Monthly running kilometres, last 6 months, goal 90 km: ${stats.monthlyRunning.map(m => `${m.label} ${fmt(m.km, 1)}`).join(', ')}`}>
          {stats.monthlyRunning.map(m => {
            const scale = Math.max(90, ...stats.monthlyRunning.map(x => x.km)) * 1.12;
            return <div className="monthCol" key={m.key}>
              <div className="monthKm">{fmt(m.km)}</div>
              <div className="monthBarWrap">
                <div className="monthGoalLine" style={{ bottom: `${90 / scale * 100}%` }} />
                <div className={m.current ? 'monthBar current' : 'monthBar'} style={{ height: `${Math.max(2, m.km / scale * 100)}%` }} />
              </div>
              <div className={m.current ? 'monthLabel current' : 'monthLabel'}>{m.label}</div>
            </div>;
          })}
        </div>
        <p className="note">Dashed line = 90 km goal · run workouts only, calendar months (IST).</p></section>

      <section className="card span4"><div className="label">Steps · 7-day avg</div><div className="big">{fmt(stats.steps)}</div>
        <p className="note">{stats.steps && stats.stepsPrev ? `${stats.steps >= stats.stepsPrev ? '▲' : '▼'} vs previous week (${fmt(stats.stepsPrev)})` : 'Daily movement'}</p>
        <Spark data={daily} k="steps" color="#38bdf8" /></section>

      <section className="card span4"><div className="label">Distance · 7-day avg</div>
        <div className="big">{fmt(avg(daily.slice(-7).map(d => d.distanceKm)), 1)}<span className="unit"> km/day</span></div>
        <p className="note">28-day total {fmt(stats.distanceTotal28, 1)} km · {fmt(stats.stepsTotal28)} steps</p>
        <Spark data={daily} k="distanceKm" color="#34d399" /></section>

      <section className="card span4"><div className="label">Calories · today</div>
        <div className="big">{fmt(today?.totalCalories || today?.calories)}<span className="unit"> kcal{today?.totalCalories ? ' total' : ' active'}</span></div>
        <p className="note">{today?.totalCalories ? `Active ${fmt(today.calories)} kcal of total.` : 'Total calories appear when Google Health provides them.'}</p>
        <Spark data={daily} k="calories" color="#fb923c" /></section>

      <section className="card span12"><h2>Recent workouts</h2>
        {merged.workouts.length ? <div className="tableWrap"><table><thead><tr><th>Date</th><th>Type</th><th>Duration</th><th>Distance</th><th>Pace</th><th>Avg HR</th><th>Calories</th><th>Elev.</th><th>Details</th></tr></thead>
          <tbody>{[...merged.workouts].slice(-12).reverse().map((w, i) => <tr key={i}><td>{w.date}{w.start ? ` ${timeOf(w.start)}` : ''}</td><td>{w.type}{w.hasGps === false ? ' (indoor/no GPS)' : ''}</td>
            <td>{dur(w.minutes)}</td><td>{w.distanceKm ? `${fmt(w.distanceKm, 1)} km` : '—'}</td><td>{paceFmt(w.paceMinPerKm)}</td>
            <td>{w.avgHr ? `${fmt(w.avgHr)} bpm` : '—'}</td><td>{fmt(w.calories)}</td><td>{w.elevationGainM ? `${fmt(w.elevationGainM)} m` : '—'}</td>
            <td>{[w.steps ? `${fmt(w.steps)} steps` : '', w.activeZoneMinutes ? `${fmt(w.activeZoneMinutes)} AZM` : '', w.cadence ? `${fmt(w.cadence)} spm` : '', w.strideLengthM ? `stride ${fmt(w.strideLengthM, 2)} m` : ''].filter(Boolean).join(' · ') || '—'}</td></tr>)}</tbody></table></div>
          : <p className="note">No workouts loaded yet.</p>}</section>

      <section className="card span12"><h2>Records &amp; totals (loaded window)</h2>
        <div className="statGrid">
          <Stat label="Longest single run" value={`${fmt(stats.longestRun, 1)} km`} note="Goal: 21.1 km by Jun 2027" />
          <Stat label="Running this month" value={`${fmt(stats.thisMonthKm, 1)} / 90 km`} note={`${stats.runsThisMonth} runs`} />
          <Stat label="Best pace ≥4 km" value={paceFmt(stats.bestPaceRun?.paceMinPerKm)} note={stats.bestPaceRun?.date} />
          <Stat label="Most steps in a day" value={fmt(stats.maxStepsDay?.steps)} note={stats.maxStepsDay?.date} />
          <Stat label="Workouts · 28 days" value={fmt(stats.workouts28)} note={`${fmt(stats.distanceTotal28, 1)} km total distance`} />
          <Stat label="Steps · 28 days" value={fmt(stats.stepsTotal28)} />
          <Stat label="Training · this week" value={`${fmt(stats.load7)} min`} note={`${stats.workouts7} workouts · ${fmt(stats.distance7, 1)} km`} />
        </div></section>
    </div>

    <h2 className="sectionTitle" id="biology">Biology</h2>
    <div className="grid">
      <section className="card span6"><div className="label">Sleep detail · last night</div>
        <div className="big">{fmt(lastSleep?.minutes !== undefined ? lastSleep.minutes / 60 : stats.sleepLast, 1)}<span className="unit"> h asleep</span></div>
        <div className="statGrid small">
          <Stat label="Bed → wake" value={lastSleep ? `${timeOf(lastSleep.start)} → ${timeOf(lastSleep.end)}` : '—'} />
          <Stat label="Efficiency" value={lastSleep?.efficiency ? `${fmt(lastSleep.efficiency, 1)}%` : '—'} />
          <Stat label="Awake in bed" value={dur(lastSleep?.minutesAwake)} note={lastSleep?.awakenings ? `${lastSleep.awakenings} short awakenings` : undefined} />
          <Stat label="Time to fall asleep" value={dur(lastSleep?.minutesToFallAsleep)} />
          <Stat label="Deep / REM / Light" value={lastSleep?.deepMin !== undefined ? `${dur(lastSleep.deepMin)} / ${dur(lastSleep.remMin)} / ${dur(lastSleep.lightMin)}` : '—'} />
          <Stat label="7-day avg" value={`${fmt(stats.sleep, 1)} h`} note="Target 7.5–8.5 h" />
        </div>
        <Spark data={daily} k="sleepHours" color="#818cf8" /></section>

      <section className="card span6"><div className="label">Heart detail</div>
        <div className="big">{fmt(stats.rhr)}<span className="unit"> bpm resting</span></div>
        <div className="statGrid small">
          <Stat label="HRV · 7-day avg" value={`${fmt(stats.hrv)} ms`} note={stats.hrvBase ? `Baseline ${fmt(stats.hrvBase)} ms` : undefined} />
          <Stat label="SpO₂ · 7-day avg" value={`${fmt(stats.spo2, 1)}%`} note={today?.spo2Low ? `Low ${fmt(today.spo2Low, 1)}%` : undefined} />
          <Stat label="HR today avg / low / peak" value={today?.hrAvg ? `${fmt(today.hrAvg)} / ${fmt(today.hrMin)} / ${fmt(today.hrMax)}` : '—'} />
          <Stat label="Respiratory rate" value={today?.respiratoryRate ? `${fmt(today.respiratoryRate, 1)} /min` : '—'} />
          <Stat label="Skin temperature" value={today?.skinTempC ? `${fmt(today.skinTempC, 1)} °C` : '—'} note={today?.skinTempBaselineC ? `Baseline ${fmt(today.skinTempBaselineC, 1)} °C` : undefined} />
          <Stat label="VO₂ max" value={today?.vo2Max ? fmt(today.vo2Max, 1) : '—'} note="ml/kg/min" />
        </div>
        <Spark data={daily} k="restingHr" color="#fb7185" /></section>

      <section className="card span4"><div className="label">Weight → 80 kg</div>
        <div className="big">{fmt(stats.weight, 1)}<span className="unit"> kg</span></div>
        <div className="progress green"><i style={{ width: `${stats.weight ? Math.max(0, Math.min(100, (95 - stats.weight) / 15 * 100)) : 0}%` }} /></div>
        <p className="note">{stats.weight ? `${fmt(Math.max(0, stats.weight - 80), 1)} kg to target.` : 'No weight records yet — log weight in Google Health/Fitbit.'}
          {bmi ? ` BMI ${fmt(bmi, 1)} (height ${fmt(merged.heightCm)} cm).` : ''}{today?.bodyFatPct ? ` Body fat ${fmt(today.bodyFatPct, 1)}%.` : ''}</p>
        <Spark data={daily} k="weightKg" color="#fb923c" /></section>

      <section className="card span4"><div className="label">Nutrition · today</div>
        {today?.foodKcal ? <>
          <div className="big">{fmt(today.foodKcal)}<span className="unit"> kcal</span></div>
          <p className="note">Protein {fmt(today.proteinG)} g · Carbs {fmt(today.carbsG)} g · Fat {fmt(today.fatG)} g
            {today.fiberG ? ` · Fiber ${fmt(today.fiberG)} g` : ''}{today.sugarG ? ` · Sugar ${fmt(today.sugarG)} g` : ''}</p>
        </> : <><div className="big">—</div><p className="note">No food log yet. Connect Apple Health below (automatic Shortcut sync) — food/water come from Apple, since Google Health API has no nutrition read scope.</p></>}
        <Spark data={daily} k="foodKcal" color="#fbbf24" /></section>

      <section className="card span4"><div className="label">Hydration · today</div>
        {today?.waterMl ? <>
          <div className="big">{fmt(today.waterMl / 1000, 1)}<span className="unit"> L</span></div>
          <div className="progress green"><i style={{ width: `${Math.min(100, today.waterMl / 3000 * 100)}%` }} /></div>
          <p className="note">of ~3 L daily guide</p>
        </> : <><div className="big">—</div><p className="note">No water log yet — Apple Health sync below fills this.</p></>}
        <Spark data={daily} k="waterMl" color="#38bdf8" /></section>

      {(today?.walkingSpeedKmh || today?.stepLengthCm || today?.asymmetryPct) ? <section className="card span4"><div className="label">Walking metrics · Apple Health</div>
        <div className="statGrid small">
          <Stat label="Walking speed" value={today?.walkingSpeedKmh ? `${fmt(today.walkingSpeedKmh, 1)} km/h` : '—'} />
          <Stat label="Step length" value={today?.stepLengthCm ? `${fmt(today.stepLengthCm, 1)} cm` : '—'} />
          <Stat label="Asymmetry" value={today?.asymmetryPct ? `${fmt(today.asymmetryPct, 1)}%` : '—'} />
        </div><Spark data={daily} k="walkingSpeedKmh" color="#34d399" /></section> : null}

      {today?.bloodGlucose ? <section className="card span4"><div className="label">Blood glucose · latest</div>
        <div className="big">{fmt(today.bloodGlucose)}<span className="unit"> mg/dL</span></div>
        <Spark data={daily} k="bloodGlucose" color="#fb7185" /></section> : null}
    </div>

    <h2 className="sectionTitle" id="journal">Journal</h2>
    <div className="grid">
      <section className="card span12"><h2>🍎 Connect Apple Health — automatic daily sync</h2>
        <p className="note"><b>Recommended (set once, runs daily by itself):</b> an iOS Shortcut + Personal Automation posts your Apple Health aggregates to Pulse every morning. No manual export. Apple has no web API, so this is the automatic path.</p>
        {appleMsg && <p className="note"><b>{appleMsg}</b></p>}
        {apple && <p className="note">Apple data present: {apple.daily.length} days · {apple.workouts.length} workouts · via {apple.via} · imported {new Date(apple.importedAt).toLocaleString('en-IN')}. Merged with Google Health (Apple preferred for food, water, floors, walking metrics).</p>}
        <details className="howScores"><summary>Setup: Shortcut + automation (one-time, ~5 minutes)</summary>
          <ol className="setupSteps">
            <li>In Vercel → pulse-voij → Settings → Environment Variables add <code>INGEST_TOKEN</code> = a long random string you invent (Production), then redeploy. Keep it private — it goes only in your Shortcut.</li>
            <li>iPhone → <b>Shortcuts</b> app → <b>+</b> → name it <b>Pulse Sync</b>.</li>
            <li>Add action <b>Find Health Samples</b>: Type = <b>Step Count</b>, Start Date = <b>Today</b>. Then <b>Calculate Statistics</b> (Sum) on the result → <b>Set Variable</b> <code>Steps</code>. Repeat the same pattern for the metrics you want: Distance Walking/Running, Active Energy, Flights Climbed, Dietary Energy, Dietary Water, Resting Heart Rate (Average), Heart Rate Variability (Average), Weight (Latest). Sleep/workouts: use Health Auto Export app automation instead if you have it — same endpoint, JSON format auto-detected.</li>
            <li>Add <b>Current Date</b> → <b>Format Date</b> (Custom: <code>yyyy-MM-dd</code>) → Set Variable <code>Today</code>.</li>
            <li>Add <b>Text</b> action with this JSON, inserting your variables where shown:<br />
              <code>{'{'}"daily":[{'{'}"date":"[Today]","steps":[Steps],"distanceKm":[Distance],"calories":[ActiveEnergy],"floors":[Flights],"foodKcal":[FoodKcal],"waterMl":[WaterMl],"restingHr":[RestingHR],"hrv":[HRV],"weightKg":[Weight]{'}'}]{'}'}</code><br />
              (omit fields you didn't add; numbers unquoted, date quoted)</li>
            <li>Add <b>Get Contents of URL</b>: URL = <code>https://pulse-voij.vercel.app/api/ingest/apple-health</code>, Method = <b>POST</b>, Headers: <code>x-ingest-token</code> = your token, <code>Content-Type</code> = <code>application/json</code>, Request Body = <b>File</b> → the Text above. First run: allow Health + network access when iOS asks.</li>
            <li>Automate: Shortcuts → <b>Automation</b> → <b>+</b> → <b>Time of Day</b> 7:00 AM, Daily → <b>Run Immediately</b> (no confirmation) → action <b>Run Shortcut: Pulse Sync</b>. Done — it syncs daily on its own.</li>
          </ol>
          <p className="note">Persistence: with Vercel KV/Upstash env vars (<code>KV_REST_API_URL</code>/<code>KV_REST_API_TOKEN</code>) aggregates are stored durably and accumulate history server-side. Without KV they live in server memory (lost on redeploy) plus this browser's cache — add the free KV integration in Vercel → Storage for durability. Health data is never put on GitHub.</p>
        </details>
        <p className="note"><b>Optional one-time history backfill (not daily):</b> iPhone Health app → profile photo → <b>Export All Health Data</b> → upload the ZIP here once. Parsed in your browser, nothing raw uploaded. Also accepts Health Auto Export JSON.</p>
        <input type="file" accept=".zip,.xml,.json" onChange={e => e.target.files?.[0] && importApple(e.target.files[0])} />
      </section>

      <section className="card span12"><h2>Import Takeout</h2>
        <p className="note">Google Takeout ZIP (Google Health / Fitbit), processed entirely in your browser — nothing uploaded.</p>
        <input type="file" accept=".zip" onChange={e => e.target.files?.[0] && importTakeout(e.target.files[0])} />
        {msg && has && <p className="note">{msg}</p>}</section>
    </div>

    {signedIn && data?.diagnostics && <section className="card diagnostics"><h2>Connection diagnostics</h2>
      <p className="note">Per data type from Google Health API (no tokens shown). “OK · 0 points” means Google returned nothing for that type; errors name the exact issue.</p>
      <div className="tableWrap"><table><thead><tr><th>Data type</th><th>Status</th><th>Points</th><th>Detail</th></tr></thead>
        <tbody>{data.diagnostics.map((d, i) => <tr key={i}><td>{d.type}</td><td>{d.ok ? 'OK' : 'Error'}</td><td>{d.count}</td><td>{d.error || ''}</td></tr>)}</tbody></table></div></section>}

    <p className="footer">Private dashboard. Data: {data?.source || 'not connected'}. AI coach receives only aggregate metrics (no name/email/raw records) via OpenRouter free models; rule-based fallback when unavailable. Scores are transparent estimates, not medical advice.</p>

    <nav className="bottomNav" aria-label="Sections">
      {nav.map(([id, icon, label]) => <button key={id} className={tab === id ? 'navBtn active' : 'navBtn'} onClick={() => go(id)}>
        <span className="navIcon">{icon}</span><span>{label}</span></button>)}
    </nav>
  </main>;
}
