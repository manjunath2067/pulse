'use client';
import { useEffect, useMemo, useState } from 'react';
import type { Insight } from '@/lib/insights';
import type { AppleData } from '@/lib/appleHealth';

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
  // Gradient ids must be valid url(#...) references: labels contain spaces/dots,
  // which previously made the coloured arc invisible (grey rings).
  const gid = 'g-' + label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return <div className="ringWrap">
    <div className="ringDial">
      <svg viewBox="0 0 128 128" className="ringSvg" role="img" aria-label={`${label} ${has ? p + '%' : 'no data'}`}>
        <defs><linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={color} /><stop offset="100%" stopColor={color} stopOpacity=".55" />
        </linearGradient></defs>
        <circle cx="64" cy="64" r={r} className="ringTrack" />
        <circle cx="64" cy="64" r={r} className="ringArc" stroke={`url(#${gid})`}
          strokeDasharray={c} strokeDashoffset={c - (p / 100) * c} />
      </svg>
      <div className="ringCenter"><div className="ringValue">{has ? `${p}%` : '—'}</div></div>
    </div>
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
function Stat({ label, value, note, nowrap }: { label: string; value: string; note?: string; nowrap?: boolean }) {
  return <div className="stat"><div className="label">{label}</div><div className={nowrap ? 'statValue nowrap' : 'statValue'}>{value}</div>{note && <p className="note">{note}</p>}</div>;
}

// Apple logo (mobile brand mark), inline SVG in currentColor — replaces the fruit emoji.
function AppleIcon() {
  return <svg className="appleIcon" viewBox="0 0 384 512" role="img" aria-label="Apple" focusable="false">
    <path fill="currentColor" d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zm-56.6-164.2c27.3-32.4 24.8-61.9 24-72.5-24.1 1.4-52 16.4-67.9 34.9-17.5 19.8-27.8 44.3-25.6 71.9 26.1 2 49.9-11.4 69.5-34.3z" />
  </svg>;
}


function MacroBar({ label, grams, kcalPerG, totalKcal, color }: { label: string; grams?: number; kcalPerG: number; totalKcal: number; color: string }) {
  const kcal = (grams || 0) * kcalPerG;
  const pct = totalKcal > 0 ? Math.round(kcal / totalKcal * 100) : 0;
  return <div className="macroRow">
    <div className="macroHead"><span>{label}</span><span><b>{fmt(grams)} g</b> · {fmt(kcal)} kcal · {pct}%</span></div>
    <div className="progress macro"><i style={{ width: `${Math.min(100, pct)}%`, background: color }} /></div>
  </div>;
}

export default function Dashboard({ configured, signedIn }: { configured: boolean; signedIn: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [msg, setMsg] = useState('');
  const [insight, setInsight] = useState<(Insight & { configured?: boolean; note?: string; reason?: string }) | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [tab, setTab] = useState('home');
  const [apple, setApple] = useState<AppleData | null>(null);
  const [appleSyncAt, setAppleSyncAt] = useState<string | null>(null);
  useEffect(() => { try { const c = localStorage.getItem('pulse-apple'); if (c) setApple(JSON.parse(c)); } catch {} }, []);
  useEffect(() => { if (signedIn) fetch('/api/ingest/apple-health').then(r => r.json()).then(j => {
    if (j?.data?.daily?.length) { setApple(j.data); try { localStorage.setItem('pulse-apple', JSON.stringify(j.data)); } catch {}
      setAppleSyncAt(j.storedAt || new Date().toISOString()); }
  }).catch(() => {}); }, [signedIn]);
  useEffect(() => { const t = localStorage.getItem('pulse-theme-v2'); if (t === 'light' || t === 'dark') setTheme(t); }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('pulse-theme-v2', theme); }, [theme]);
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
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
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
    // ---- TODAY scores (owner request 2027-01-01): primary inputs are today /
    // last night / latest readings; 28-day baselines only give context.
    const istToday0 = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const todayDay = daily.find(d => d.date === istToday0) || daily[daily.length - 1];
    const yesterdayStr = new Date(Date.parse(istToday0) - 864e5).toISOString().slice(0, 10);
    const latestVal = (k: keyof Day) => [...daily].reverse().find(d => d[k])?.[k] as number | undefined;
    const rhrLatest = latestVal('restingHr'), hrvLatest = latestVal('hrv');
    const stepsToday = todayDay?.steps, zoneToday = todayDay?.zoneMinutes;
    const loadOn = (date: string) => workouts.filter(w => w.date === date).reduce((sum, w) => sum + (w.minutes || 0), 0);
    const loadToday = loadOn(istToday0), loadYesterday = loadOn(yesterdayStr);
    const steps = avg(last7.map(d => d.steps));
    // Recovery (today) = 65 base
    //   + last-night sleep term: clamp((sleepLast - 7.2h) * 14, -25, +18)
    //   + latest HRV vs 28-day baseline: clamp((hrvLatest/hrvBase - 1) * 60, -12, +12)
    //   + latest resting HR vs baseline: clamp((rhrBase - rhrLatest) * 2, -12, +8)
    //   - 10 if acute:chronic load ratio > 1.4; -5 if yesterday's workout >= 90 min.
    //   Clamped 5..99.
    const sleepTerm = sleepLast ? Math.max(-25, Math.min(18, (sleepLast - 7.2) * 14)) : 0;
    const hrvTerm = hrvLatest && hrvBase ? Math.max(-12, Math.min(12, (hrvLatest / hrvBase - 1) * 60)) : 0;
    const rhrTerm = rhrLatest && rhrBase ? Math.max(-12, Math.min(8, (rhrBase - rhrLatest) * 2)) : 0;
    const loadPenalty = (ratio && ratio > 1.4 ? -10 : 0) + (loadYesterday >= 90 ? -5 : 0);
    const recovery = clamp(65 + sleepTerm + hrvTerm + rhrTerm + loadPenalty, 5, 99);
    // Strain (today) = today's workout minutes (min(todayMin/90,1)*55)
    //   + today's steps (min(stepsToday/12000,1)*30)
    //   + today's zone minutes (min(zoneToday/60,1)*15). Clamped 0..100.
    //   Typical-day context: chronic load28/7 min/day, stepsAvg7.
    const strainWorkout = Math.min(loadToday / 90, 1) * 55;
    const strainSteps = stepsToday ? Math.min(stepsToday / 12000, 1) * 30 : 0;
    const strainZone = zoneToday ? Math.min(zoneToday / 60, 1) * 15 : 0;
    const strainLoad = strainWorkout + strainZone;
    const strainMove = strainSteps;
    const strain = clamp(strainWorkout + strainSteps + strainZone);
    // Sleep (last night) = sleepLast/8h*100 - small consistency penalty
    //   (stdev of last 7 nights * 4). Clamped 0..100.
    const sleepVals = last7.map(d => d.sleepHours).filter((x): x is number => !!x);
    const sd = sleepVals.length > 1 && sleep ? Math.sqrt(avg(sleepVals.map(v => (v - sleep) ** 2)) || 0) : 0;
    const sleepScore = sleepLast ? clamp(sleepLast / 8 * 100 - sd * 4) : 0;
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
      rhrLatest, hrvLatest, stepsToday, zoneToday, loadToday, loadYesterday, strainWorkout, strainSteps, strainZone,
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
    stepsToday: stats.stepsToday, loadMinutesToday: stats.loadToday, loadMinutesYesterday: stats.loadYesterday,
    restingHrLatest: stats.rhrLatest, hrvLatest: stats.hrvLatest, zoneMinutesToday: stats.zoneToday,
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
    // v2 key: pre-v2 entries may hold a cached rule-based fallback — ignore them.
    // Only AI successes are cached (12h); a fallback is never stored, so every
    // page load / Refresh retries the AI instead of replaying the fallback.
    const cacheKey = 'pulse-insight-v2-' + (aggregates.date || '') + '-' + aggregates.recovery + '-' + aggregates.strain
      + '-' + Math.round(aggregates.monthlyRunKm || 0) + '-' + Math.round((aggregates.longestRunKm || 0) * 10);
    try {
      const c = localStorage.getItem(cacheKey);
      if (c) {
        const parsed = JSON.parse(c);
        if (parsed?.insight?.source === 'ai' && Date.now() - (parsed.at || 0) < 12 * 60 * 60 * 1000) { setInsight(parsed.insight); return; }
        localStorage.removeItem(cacheKey);
      }
    } catch {}
    setAiLoading(true);
    fetch('/api/insights', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ aggregates }) })
      .then(r => r.json()).then(j => {
        setInsight(j);
        try {
          if (j?.source === 'ai') localStorage.setItem(cacheKey, JSON.stringify({ at: Date.now(), insight: j }));
          else localStorage.removeItem(cacheKey);
        } catch {}
      })
      .catch(() => {}).finally(() => setAiLoading(false));
  }, [aggregates]);

  const now = new Date();
  const greeting = now.getHours() < 12 ? 'Good morning' : now.getHours() < 17 ? 'Good afternoon' : 'Good evening';
  const todayLabel = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  const bmi = stats.weight && merged.heightCm ? stats.weight / (((merged.heightCm || 0) / 100) ** 2) : undefined;
  const signed = (v: number) => `${v >= 0 ? '+' : ''}${fmt(v, 1)}`;
  const nav = [['home', '⌂', 'Home'], ['fitness', '🏃', 'Fitness'], ['biology', '♥', 'Biology']] as const;
  const go = (id: string) => { setTab(id); document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };

  return <main className="wrap" id="home">
    <header className="topbar">
      <div className="brand"><img className="brandMark" src="/icon.svg" alt="" width={26} height={26} />Pulse</div>
      <div className="topActions">
        <button className="chip" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme">{theme === 'dark' ? '☀ Light' : '🌙 Dark'}</button>
        {signedIn ? <><a className="chip" href="/" aria-label="Refresh data">↻ Refresh</a><a className="chip" href="/api/auth/logout">Sign out</a></>
          : configured ? <a className="btn" href="/api/auth/login">Sign in with Google</a>
            : <span className="badge">Setup required</span>}
      </div>
    </header>

    <section className="heroCard">
      <div className="heroText">
        <div className="eyebrow">Today · {todayLabel}</div>
        <h1>{greeting}, Manjunath!</h1>
        <p className="sub">{has ? (stats.recovery >= 80 ? 'Primed for progress — go for quality today.' : stats.recovery >= 60 ? 'Steady. Build smart, keep it controlled.' : 'Recover first today — easy movement and early sleep.') : 'Recovery, strain and sleep scores from Google Health, with AI coaching.'}</p>
      </div>
      <div className="rings">
        <Ring label="Strain · Today" value={stats.strain} has={has} color="#f97316" sub={has ? `${fmt(stats.loadToday)} min workout · ${fmt(stats.stepsToday)} steps today` : '—'} />
        <Ring label="Recovery · Today" value={stats.recovery} has={has} color="#10b981" sub={has ? (stats.recovery >= 80 ? 'Go for quality' : stats.recovery >= 60 ? 'Controlled effort' : 'Take it easy') : '—'} />
        <Ring label="Sleep · Last night" value={stats.sleepScore} has={has} color="#6366f1" sub={has ? `${fmt(stats.sleepLast, 1)} h last night · need 8 h` : '—'} />
      </div>
      {has && <details className="howScores">
        <summary>How your scores work — today's inputs</summary>
        <div className="howGrid">
          <div><h3>Recovery today {stats.recovery}%</h3>
            <p>Starts at <b>65</b>, then adjusts:</p>
            <ul>
              <li>Last night's sleep {signed(stats.sleepTerm)} — {fmt(stats.sleepLast, 1)} h vs 7.2 h reference × 14 (capped −25…+18)</li>
              <li>Latest HRV {signed(stats.hrvTerm)} — {fmt(stats.hrvLatest)} ms vs 28-day baseline {fmt(stats.hrvBase)} ms (capped ±12)</li>
              <li>Latest resting HR {signed(stats.rhrTerm)} — {fmt(stats.rhrLatest)} bpm vs baseline {fmt(stats.rhrBase)} bpm (capped −12…+8)</li>
              <li>Recent load {stats.loadPenalty} — acute:chronic {fmt(stats.ratio, 2)} (−10 above 1.4) and yesterday {fmt(stats.loadYesterday)} min workout (−5 if ≥90 min)</li>
            </ul><p className="note">65 {signed(stats.sleepTerm)} {signed(stats.hrvTerm)} {signed(stats.rhrTerm)} {signed(stats.loadPenalty)} = {stats.recovery}%. Clamped 5–99.</p></div>
          <div><h3>Strain today {stats.strain}%</h3>
            <ul>
              <li>Today's workout {fmt(stats.strainWorkout, 1)} pts — {fmt(stats.loadToday)} min today (90 min = full 55 pts; typical day ≈ {fmt(stats.load28 / 7)} min)</li>
              <li>Today's steps {fmt(stats.strainSteps, 1)} pts — {fmt(stats.stepsToday)} steps (12,000 = full 30 pts; 7-day avg {fmt(stats.steps)})</li>
              <li>Today's intensity {fmt(stats.strainZone, 1)} pts — {fmt(stats.zoneToday)} zone minutes (60 = full 15 pts)</li>
            </ul><p className="note">Today only = {stats.strain}%. This week so far: {fmt(stats.load7)} min (acute:chronic {fmt(stats.ratio, 2)}).</p></div>
          <div><h3>Sleep last night {stats.sleepScore}%</h3>
            <ul>
              <li>Last night — {fmt(stats.sleepLast, 1)} h of 8 h need = {stats.sleepLast ? fmt(stats.sleepLast / 8 * 100) : '—'} pts (7-day avg {fmt(stats.sleep, 1)} h for context)</li>
              <li>Consistency −{fmt(stats.sleepSd * 4, 1)} — small factor: night-to-night variation (stdev {fmt(stats.sleepSd, 2)} h × 4)</li>
            </ul><p className="note">Mainly last night; consistency is only a small adjustment.</p></div>
        </div>
        <p className="note">These are transparent estimates from your Google Health data — not Bevel's proprietary algorithms, and not medical advice. Exact formulas are also in the repo README.</p>
      </details>}
    </section>

    {!has && <section className="card notice">
      <span className="badge">{'No live data yet'}</span>
      <h2>{configured ? 'Connect Google Health to see your real scores' : 'Almost there — OAuth credentials not added yet'}</h2>
      <p className="note">This dashboard never shows sample health numbers as if they were yours. {signedIn ? 'You are signed in, but no health points came back yet. Check Connection diagnostics below, then Sign out and sign in again to re-consent.' : configured ? 'Sign in with the allowed Google account, ' : 'Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and AUTH_SECRET in Vercel, add the redirect URI from the README in Google Cloud, then redeploy.'}</p>
      {msg && <p className="note"><b>{msg}</b></p>}
    </section>}

    {has && latestWorkout && <section className="card winCard">
      <div className="label">Latest workout</div>
      <h2>{stats.strain >= 60 ? 'Another workout win 💥' : 'Workout logged ✓'}</h2>
      <p className="coachSummary">Nice work — your {latestWorkout.type} session ({latestWorkout.date}{latestWorkout.start ? `, ${timeOf(latestWorkout.start)}` : ''})
        {latestWorkout.distanceKm ? ` covered ${fmt(latestWorkout.distanceKm, 1)} km` : ''}{latestWorkout.minutes ? ` in ${dur(latestWorkout.minutes)}` : ''}
        {latestWorkout.paceMinPerKm ? ` at ${paceFmt(latestWorkout.paceMinPerKm)}` : ''}.
        {stats.strain >= 60 ? ` That takes today's Strain to ${stats.strain}% — solid effort banked.` : ` Today's Strain is ${stats.strain}% — room to build if Recovery allows.`}</p>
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
          <tbody>{[...merged.workouts].slice(-5).reverse().map((w, i) => <tr key={i}><td>{w.date}{w.start ? ` ${timeOf(w.start)}` : ''}</td><td>{w.type}{w.hasGps === false ? ' (indoor/no GPS)' : ''}</td>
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
          <Stat label="Bed → wake" nowrap value={lastSleep ? `${timeOf(lastSleep.start)} → ${timeOf(lastSleep.end)}` : '—'} />
          <Stat label="Efficiency" value={lastSleep?.efficiency ? `${fmt(lastSleep.efficiency, 1)}%` : '—'} />
          <Stat label="Awake in bed" value={dur(lastSleep?.minutesAwake)} note={lastSleep?.awakenings ? `${lastSleep.awakenings} short awakenings` : undefined} />
          <Stat label="Time to fall asleep" value={dur(lastSleep?.minutesToFallAsleep)} />
          {lastSleep?.deepMin !== undefined && <div className="sleepStages">
            <div className="stat"><div className="label">Deep</div><div className="statValue nowrap">{dur(lastSleep.deepMin)}</div></div>
            <div className="stat"><div className="label">REM</div><div className="statValue nowrap">{dur(lastSleep.remMin)}</div></div>
            <div className="stat"><div className="label">Light</div><div className="statValue nowrap">{dur(lastSleep.lightMin)}</div></div>
          </div>}
          <Stat label="7-day avg" value={`${fmt(stats.sleep, 1)} h`} note="Target 7.5–8.5 h" />
        </div>
        <Spark data={daily} k="sleepHours" color="#818cf8" /></section>

      <section className="card span6"><div className="label">Heart detail</div>
        <div className="big">{fmt(stats.rhr)}<span className="unit"> bpm resting</span></div>
        <div className="statGrid small">
          <Stat label="HRV · 7-day avg" value={`${fmt(stats.hrv)} ms`} note={stats.hrvBase ? `Baseline ${fmt(stats.hrvBase)} ms` : undefined} />
          <Stat label="SpO₂ · 7-day avg" value={`${fmt(stats.spo2, 1)}%`} note={today?.spo2Low ? `Low ${fmt(today.spo2Low, 1)}%` : undefined} />
          <Stat label="HR today avg / low / peak" nowrap value={today?.hrAvg ? `${fmt(today.hrAvg)} / ${fmt(today.hrMin)} / ${fmt(today.hrMax)}` : '—'} />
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

      <section className="card span8"><div className="label">Nutrition · today · <AppleIcon /> Apple Health</div>
        {today?.foodKcal ? <>
          <div className="big">{fmt(today.foodKcal)}<span className="unit"> kcal eaten</span></div>
          {(() => { const mk = (today.proteinG || 0) * 4 + (today.carbsG || 0) * 4 + (today.fatG || 0) * 9; return <>
            <MacroBar label="Protein" grams={today.proteinG} kcalPerG={4} totalKcal={mk} color="linear-gradient(90deg,#34d399,#38bdf8)" />
            <MacroBar label="Carbs" grams={today.carbsG} kcalPerG={4} totalKcal={mk} color="linear-gradient(90deg,#fbbf24,#fb923c)" />
            <MacroBar label="Fat" grams={today.fatG} kcalPerG={9} totalKcal={mk} color="linear-gradient(90deg,#fb7185,#818cf8)" />
          </>; })()}
          {(today.fiberG || today.sugarG) ? <p className="note">{today.fiberG ? `Fiber ${fmt(today.fiberG)} g` : ''}{today.fiberG && today.sugarG ? ' · ' : ''}{today.sugarG ? `Sugar ${fmt(today.sugarG)} g` : ''}</p> : null}
          <p className="note">7-day avg {fmt(avg(daily.slice(-7).map(d => d.foodKcal)))} kcal · protein {fmt(avg(daily.slice(-7).map(d => d.proteinG)))} g/day</p>
        </> : <><div className="big">—</div><p className="note">No food log yet today. Food and water sync automatically from Apple Health (Pulse Sync shortcut).</p></>}
        <Spark data={daily} k="foodKcal" color="#fbbf24" /></section>

      <section className="card span4"><div className="label">Hydration · today</div>
        {today?.waterMl ? <>
          <div className="big">{fmt(today.waterMl / 1000, 1)}<span className="unit"> L</span></div>
          <div className="progress green"><i style={{ width: `${Math.min(100, today.waterMl / 3000 * 100)}%` }} /></div>
          <p className="note">of ~3 L daily guide</p>
        </> : <><div className="big">—</div><p className="note">No water log yet — Apple Health sync fills this.</p></>}
        <Spark data={daily} k="waterMl" color="#38bdf8" /></section>

      {(today?.walkingSpeedKmh || today?.stepLengthCm || today?.asymmetryPct) ? <section className="card span4"><div className="label">Walking metrics · <AppleIcon /> Apple Health</div>
        <div className="statGrid small">
          <Stat label="Walking speed" value={today?.walkingSpeedKmh ? `${fmt(today.walkingSpeedKmh, 1)} km/h` : '—'} />
          <Stat label="Step length" value={today?.stepLengthCm ? `${fmt(today.stepLengthCm, 1)} cm` : '—'} />
          <Stat label="Asymmetry" value={today?.asymmetryPct ? `${fmt(today.asymmetryPct, 1)}%` : '—'} />
        </div><Spark data={daily} k="walkingSpeedKmh" color="#34d399" /></section> : null}

      {today?.bloodGlucose ? <section className="card span4"><div className="label">Blood glucose · latest</div>
        <div className="big">{fmt(today.bloodGlucose)}<span className="unit"> mg/dL</span></div>
        <Spark data={daily} k="bloodGlucose" color="#fb7185" /></section> : null}
    </div>

    {signedIn && data?.diagnostics && (() => {
      const errs = data.diagnostics.filter(d => !d.ok);
      return <details className="card diagnostics">
        <summary>Connection diagnostics · {data.diagnostics.length - errs.length}/{data.diagnostics.length} data types OK{errs.length ? ` · ${errs.length} error${errs.length > 1 ? 's' : ''}: ${errs.map(d => d.type).join(', ')}` : ' · no errors'}</summary>
        <p className="note">Per data type from Google Health API (no tokens shown). “OK · 0 points” means Google returned nothing for that type.</p>
        <div className="diagList">{data.diagnostics.map((d, i) => <div className="diagRow" key={i}>
          <span className={d.ok ? 'diagOk' : 'diagErr'}>{d.ok ? '✓' : '✗'}</span>
          <span className="diagType">{d.type}</span>
          <span className="diagCount">{d.count} pts</span>
          {d.error && <span className="diagDetail">{d.error}</span>}
        </div>)}</div>
      </details>;
    })()}

    <p className="footer">Private dashboard. Data: {data?.source || 'not connected'}{apple ? <> · <AppleIcon /> Apple Health synced{appleSyncAt ? ' ' + new Date(appleSyncAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''}</> : ''}. AI coach receives only aggregate metrics (no name/email/raw records) via OpenRouter free models; rule-based fallback when unavailable. Scores are transparent estimates, not medical advice.</p>

    <nav className="bottomNav" aria-label="Sections">
      {nav.map(([id, icon, label]) => <button key={id} className={tab === id ? 'navBtn active' : 'navBtn'} aria-current={tab === id ? 'true' : undefined} onClick={() => go(id)}>
        <span className="navIcon">{icon}</span><span>{label}</span></button>)}
    </nav>
  </main>;
}
