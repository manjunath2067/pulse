'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Insight } from '@/lib/insights';
import type { AppleData } from '@/lib/appleHealth';
import { dedupeWorkouts, type Workout } from '@/lib/workouts';
import { bestMilestones, formatRaceTime, formatPaceSec } from '@/lib/milestones';
import { mergeDaily, lastCalendarDays, stepsSummary } from '@/lib/dailyMerge';
import { dedupeSleepSessions, summarizeSleep, effectiveSleepHours } from '@/lib/sleep';
import { isNutritionScopeError } from '@/lib/nutrition';

type Day = { date: string; steps?: number; distanceKm?: number; calories?: number; totalCalories?: number; floors?: number;
  restingHr?: number; hrv?: number; nonRemHr?: number; spo2?: number; spo2Low?: number; weightKg?: number; bodyFatPct?: number;
  sleepHours?: number; napHours?: number; totalSleepHours?: number; sleepSessions?: number;
  hrAvg?: number; hrMin?: number; hrMax?: number; activeMinutes?: number; zoneMinutes?: number;
  zoneFatBurn?: number; zoneCardio?: number; zonePeak?: number; foodKcal?: number; proteinG?: number; carbsG?: number;
  fatG?: number; fiberG?: number; sugarG?: number; waterMl?: number; elevationGainM?: number; sedentaryMinutes?: number;
  respiratoryRate?: number; skinTempC?: number; skinTempBaselineC?: number; vo2Max?: number; bloodGlucose?: number;
  basalCalories?: number; walkingSpeedKmh?: number; stepLengthCm?: number; asymmetryPct?: number;
  stepsSource?: string; stepsGoogle?: number; stepsApple?: number };
type SleepRec = { date: string; start?: string; end?: string; minutes?: number; minutesAwake?: number;
  minutesToFallAsleep?: number; efficiency?: number; awakenings?: number; deepMin?: number; remMin?: number; lightMin?: number };
type Diag = { type: string; ok: boolean; status?: number; count: number; error?: string };
type Data = { source: string; daily: Day[]; sleep?: SleepRec[]; workouts: Workout[]; heightCm?: number; diagnostics?: Diag[]; error?: string; message?: string };
const avg = (a: (number | undefined)[]) => { const v = a.filter((x): x is number => typeof x === 'number' && x > 0); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : undefined; };
const sum = (a: (number | undefined)[]) => a.reduce((s: number, x) => s + (x || 0), 0);
const fmt = (v?: number, d = 0) => v === undefined || !isFinite(v) ? '—' : v.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d });
const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Math.round(v)));
const timeOf = (iso?: string) => iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '—';
const dur = (min?: number) => min === undefined ? '—' : min >= 60 ? `${Math.floor(min / 60)}h ${Math.round(min % 60)}m` : `${Math.round(min)}m`;
const paceFmt = (p?: number) => p ? `${Math.floor(p)}:${String(Math.round((p % 1) * 60)).padStart(2, '0')} /km` : '—';
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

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

/* ---- Biology visual upgrade: icon headers, tiles, gauges, stage bar ---- */
const BIO_ICONS: Record<string, React.ReactNode> = {
  moon: <path d="M20 13.5A8.5 8.5 0 1 1 10.5 4a7 7 0 0 0 9.5 9.5Z" />,
  heart: <path d="M12 20.5S3.5 15.4 3.5 9.6A4.6 4.6 0 0 1 12 6.7a4.6 4.6 0 0 1 8.5 2.9c0 5.8-8.5 10.9-8.5 10.9Z" />,
  scale: <><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M9 9.5a3.2 3.2 0 0 1 6 0" /><path d="M12 9.5 13.8 7" /></>,
  food: <><path d="M7 3v7M4.5 3v4a2.5 2.5 0 0 0 5 0V3M7 12.5V21" /><path d="M17 3c-1.8 1.6-2.6 4-2.6 6.4 0 2 .9 3.1 2.6 3.1V21" /></>,
  drop: <path d="M12 3.5s6.5 7 6.5 11.4a6.5 6.5 0 0 1-13 0C5.5 10.5 12 3.5 12 3.5Z" />,
  walk: <><circle cx="13.5" cy="4" r="1.9" /><path d="M12.5 7.5 10 11l2.2 2.4.8 4.6M10 11l-2.8 1.6M12.2 13.4l-2.7 2.1-1 4.5M12.5 7.5l2.6 2 2.4.6" /></>,
  glucose: <><path d="M12 3.5s6.5 7 6.5 11.4a6.5 6.5 0 0 1-13 0C5.5 10.5 12 3.5 12 3.5Z" /><path d="M8.8 14.5h2l1-2 1.4 3.4 1-1.4h1.2" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5 5l1.7 1.7M17.3 17.3 19 19M19 5l-1.7 1.7M6.7 17.3 5 19" /></>,
  trophy: <><path d="M7 4h10v5a5 5 0 0 1-10 0V4Z" /><path d="M7 5.5H4.5a2.8 2.8 0 0 0 2.9 4M17 5.5h2.5a2.8 2.8 0 0 1-2.9 4M12 14v3.5M8.5 20.5h7M10 17.5h4l.7 3H9.3l.7-3Z" /></>,
  spark: <><path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4L12 3Z" /><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2Z" /></>,
  chart: <><path d="M4 4v16h16" /><path d="M7.5 16.5 11 12l3 2.5 4.5-6" /><circle cx="18.5" cy="8.5" r="1" /></>,
  target: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5.2" /><circle cx="12" cy="12" r="1.4" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="16" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  steps: <><path d="M8.5 4.5c1.8 0 2.8 1.7 2.8 3.6 0 1.6-.7 2.8-1.9 2.8-1.4 0-2.6-1.5-2.6-3.3 0-1.8.7-3.1 1.7-3.1ZM7.2 13.2c1.7.4 3.3 1.8 3.9 3.4.4 1.2-.2 2.2-1.3 2.3-1.8.2-3.9-1.6-4.3-3.3-.3-1.3.5-2.7 1.7-2.4Z" /><path d="M16.8 10.5c1.6.2 2.5 1.7 2.5 3.4 0 1.5-.7 2.6-1.8 2.6-1.3 0-2.4-1.4-2.4-3.1 0-1.6.7-3 1.7-2.9ZM15.6 18.4c1.5.4 3 1.7 3.5 3.1" /></>,
  route: <><circle cx="6" cy="18.5" r="2.5" /><circle cx="18" cy="5.5" r="2.5" /><path d="M6 16V9.5A3.5 3.5 0 0 1 9.5 6H15M18 8v6.5A3.5 3.5 0 0 1 14.5 18H9" /></>,
  flame: <path d="M12 21.5a6.8 6.8 0 0 0 6.8-6.8c0-3.2-1.9-5.4-3.4-7.6C13.9 5 12.8 3.4 12.6 2c-2.9 2-4.4 4.7-4.2 7.3-1-.7-1.7-1.6-2.1-2.8C5.2 8.3 5.2 10 5.2 11.4a6.8 6.8 0 0 0 6.8 10.1Z" />,
  list: <><path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.8" cy="6" r="1.1" /><circle cx="4.8" cy="12" r="1.1" /><circle cx="4.8" cy="18" r="1.1" /></>,
  activity: <path d="M3 12h4l2.5-6 4 12L16 12h5" />,
  medal: <><circle cx="12" cy="14.5" r="5.5" /><path d="M8.8 10 6 3.5h4L12 8l2-4.5h4L15.2 10M12 11.8l1 2 2.2.3-1.6 1.6.4 2.2-2-1-2 1 .4-2.2-1.6-1.6 2.2-.3 1-2Z" /></>,
};
function BioHead({ icon, title, chip }: { icon: string; title: React.ReactNode; chip?: string }) {
  return <div className="cardHead">
    <span className="bioIcon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{BIO_ICONS[icon]}</svg></span>
    <div className="label cardHeadLabel">{title}</div>
    {chip && <span className="bioChip">{chip}</span>}
  </div>;
}
function MiniSpark({ data, k, color }: { data: Day[]; k: keyof Day; color: string }) {
  const vals = data.slice(-14).map(d => Number(d[k] || 0)).filter(v => v > 0);
  if (vals.length < 2) return null;
  const min = Math.min(...vals), max = Math.max(...vals), span = max - min || 1;
  const pts = vals.map((v, i) => [i / (vals.length - 1) * 100, 26 - ((v - min) / span) * 20] as const);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  const id = `ms-${String(k)}`;
  return <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="miniSpark" aria-hidden="true">
    <defs><linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stopColor={color} stopOpacity=".32" /><stop offset="100%" stopColor={color} stopOpacity="0" />
    </linearGradient></defs>
    <path d={`${line} L100,30 L0,30 Z`} fill={`url(#${id})`} />
    <path d={line} fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r="2" fill={color} />
  </svg>;
}
// Delta pill vs baseline; `goodWhen` says which direction is favourable.
function Delta({ value, unit, goodWhen, suffix }: { value?: number; unit: string; goodWhen: 'up' | 'down'; suffix?: string }) {
  if (value === undefined || !isFinite(value) || Math.abs(value) < 0.05) return null;
  const good = goodWhen === 'up' ? value > 0 : value < 0;
  return <span className={good ? 'delta good' : 'delta bad'}>{value > 0 ? '▲' : '▼'} {fmt(Math.abs(value), Math.abs(value) < 10 ? 1 : 0)} {unit}{suffix || ''}</span>;
}
function Gauge({ value, min, max, color, left, right }: { value?: number; min: number; max: number; color: string; left: string; right: string }) {
  const p = value === undefined ? 0 : Math.max(0, Math.min(100, (value - min) / (max - min) * 100));
  return <div className="gauge" aria-hidden="true">
    <div className="gaugeTrack"><i style={{ width: `${p}%`, background: color }} />
      {value !== undefined && <span className="gaugeDot" style={{ left: `${p}%`, background: color }} />}</div>
    <div className="gaugeEnds"><span>{left}</span><span>{right}</span></div>
  </div>;
}
function BioTile({ label, value, note, children }: { label: string; value: string; note?: React.ReactNode; children?: React.ReactNode }) {
  return <div className="bioTile"><div className="label">{label}</div>
    <div className="bioTileValue">{value}</div>
    {note && <div className="bioTileNote">{note}</div>}
    {children}</div>;
}

export default function Dashboard({ configured, signedIn, buildVersion }: { configured: boolean; signedIn: boolean; buildVersion: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [msg, setMsg] = useState('');
  const [insight, setInsight] = useState<(Insight & { configured?: boolean; note?: string; reason?: string }) | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [tab, setTab] = useState('home');
  const [apple, setApple] = useState<AppleData | null>(null);
  const [appleSyncAt, setAppleSyncAt] = useState<string | null>(null);
  // Auto-refresh (owner request 2027-01-01): refetch Google Health + Apple
  // ingest every 30 minutes while the page is open and visible; on returning
  // to the tab, refresh immediately if data is >5 minutes stale. No polling
  // while hidden. Manual Refresh resets the 30-minute timer.
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const lastUpdatedRef = useRef<number | null>(null);
  const refreshingRef = useRef(false);
  useEffect(() => { try { const c = localStorage.getItem('pulse-apple'); if (c) setApple(JSON.parse(c)); } catch {} }, []);
  useEffect(() => { const t = localStorage.getItem('pulse-theme-v2'); if (t === 'light' || t === 'dark') setTheme(t); }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('pulse-theme-v2', theme); }, [theme]);
  const loadAll = useCallback(async () => {
    if (!signedIn || refreshingRef.current) return;
    refreshingRef.current = true; setRefreshing(true);
    try {
      const [healthRes, appleRes] = await Promise.allSettled([
        fetch('/api/health', { cache: 'no-store' }),
        fetch('/api/ingest/apple-health', { cache: 'no-store' }),
      ]);
      if (healthRes.status === 'fulfilled') {
        const j = await healthRes.value.json().catch(() => ({}));
        if (!healthRes.value.ok) setMsg('Health API error: ' + (j.message || j.error || healthRes.value.status) + ' — try Sign out, then sign in again.');
        else setMsg('');
        setData(j);
      } else setMsg('Could not load Google Health data.');
      if (appleRes.status === 'fulfilled' && appleRes.value.ok) {
        const j = await appleRes.value.json().catch(() => null);
        if (j?.data?.daily?.length) { setApple(j.data); try { localStorage.setItem('pulse-apple', JSON.stringify(j.data)); } catch {}
          setAppleSyncAt(j.storedAt || new Date().toISOString()); }
      }
      const at = Date.now();
      lastUpdatedRef.current = at; setLastUpdated(at); setNowTick(at);
    } finally { refreshingRef.current = false; setRefreshing(false); }
  }, [signedIn]);
  useEffect(() => { loadAll(); }, [loadAll]);
  // Cache-bust (2027-01-01): Chrome iOS kept serving the pre-Milestones page
  // from a stale tab/BFCache even though the HTML is no-store. Poll
  // /api/version; when the deployed build differs from this page's build,
  // clear any service workers/caches and reload ONCE (sessionStorage guard
  // per version prevents a reload loop). Also re-check on tab return and on
  // BFCache restore (pageshow persisted).
  useEffect(() => {
    if (!buildVersion || buildVersion === 'dev') return;
    let stopped = false;
    const cleanupCaches = async () => {
      try {
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map(r => r.unregister().catch(() => false)));
        }
      } catch {}
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map(k => caches.delete(k).catch(() => false)));
        }
      } catch {}
    };
    cleanupCaches();
    const check = async () => {
      if (stopped || document.hidden) return;
      try {
        const res = await fetch(`/api/version?t=${Date.now()}`, { cache: 'no-store', credentials: 'same-origin' });
        if (!res.ok) return;
        const j = await res.json().catch(() => null);
        const latest = typeof j?.version === 'string' ? j.version : '';
        if (!latest || latest === 'dev' || latest === buildVersion) return;
        const guard = `pulse-reloaded-for-${latest}`;
        try {
          if (sessionStorage.getItem(guard)) return; // already tried: no loop
          sessionStorage.setItem(guard, '1');
        } catch {}
        await cleanupCaches();
        const url = new URL(window.location.href);
        url.searchParams.set('v', latest);
        window.location.replace(url.toString());
      } catch {}
    };
    const first = setTimeout(check, 4000);
    const timer = setInterval(check, 60 * 1000);
    const onReturn = () => { if (!document.hidden) check(); };
    const onPageShow = (e: PageTransitionEvent) => { if (e.persisted) check(); };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      stopped = true; clearTimeout(first); clearInterval(timer);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [buildVersion]);
  useEffect(() => {
    if (!signedIn) return;
    const REFRESH_MS = 30 * 60 * 1000, STALE_MS = 5 * 60 * 1000;
    const tick = setInterval(() => {
      setNowTick(Date.now());
      if (document.hidden) return; // never poll a hidden tab
      const last = lastUpdatedRef.current;
      if (last && Date.now() - last >= REFRESH_MS) loadAll();
    }, 30 * 1000);
    const onVisible = () => {
      if (document.hidden) return;
      setNowTick(Date.now());
      const last = lastUpdatedRef.current;
      if (last && Date.now() - last > STALE_MS) loadAll();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => { clearInterval(tick); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); };
  }, [signedIn, loadAll]);

  const merged = useMemo(() => {
    // Steps audit (2027-01-01): per day, Google Health calendar-day steps win;
    // Apple Shortcut rolling-24h steps are fallback only and sources are
    // NEVER summed (same walk recorded twice). See lib/dailyMerge.ts.
    const istToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const daily = mergeDaily(data?.daily || [], apple?.daily || [], istToday) as Day[];
    // Same session arrives from both Google/Fitbit and Apple with slightly
    // different numbers (6.3 vs 6.2 km, 2h26 vs 2h1): dedupe by type +
    // start/overlap, keeping the richer entry. Everything downstream
    // (recent 5, latest, monthly running, longest run, load, records, AI
    // aggregates) reads this one list.
    const workouts = dedupeWorkouts([
      ...(apple?.workouts || []).map(w => ({ ...w, source: 'apple-health' } as Workout)),
      ...(data?.workouts || []).map(w => ({ ...w, source: 'google-health' } as Workout)),
    ]);
    // Sleep sessions are individual points: main night + afternoon nap can
    // end the same date. Keep every session (old code collapsed by date,
    // hiding the nap); Apple per-day aggregates only fill dates Google
    // has no session for, since they already include naps. lib/sleep.ts.
    const sleep = dedupeSleepSessions(data?.sleep || [], apple?.sleep || []) as SleepRec[];
    return { daily, workouts, sleep, heightCm: data?.heightCm || apple?.heightCm };
  }, [data, apple]);
  const daily = merged.daily;
  const last = daily[daily.length - 1];
  const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const today = daily.find(d => d.date === todayStr) || last;

  const stats = useMemo(() => {
    // Calendar windows ending today (IST), not last-N-entries: slice(-28)
    // spans >28 calendar days when days are missing, inflating "28 days"
    // totals such as steps.
    const istToday0 = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const last7 = lastCalendarDays(daily, istToday0, 7);
    const base = lastCalendarDays(daily, istToday0, 28);
    // ONE steps summary for every surface: today (exact date) vs 7-day avg
    // vs yesterday vs 28-day — previously the Steps card big number was the
    // 7-day average while Today/Strain showed today's total (9000 vs 8000).
    const stepsSum = stepsSummary(daily, istToday0);
    const sleep = avg(last7.map(d => d.sleepHours));
    // Main night + naps are separate sessions (lib/sleep.ts): sleepLast is
    // the latest main night; today's nap(s) add on top for total/effective.
    const sleepSummary = summarizeSleep(merged.sleep, istToday0);
    const sleepLast = sleepSummary.mainLastHours
      ?? [...daily].reverse().find(d => d.sleepHours)?.sleepHours;
    const napHoursToday = sleepSummary.napHoursToday;
    const totalSleepToday = sleepSummary.totalSleepHoursToday
      ?? (sleepLast !== undefined ? sleepLast + napHoursToday : undefined);
    const sleepEffective = effectiveSleepHours(sleepLast, napHoursToday);
    const rhr = avg(last7.map(d => d.restingHr)), rhrBase = avg(base.map(d => d.restingHr));
    const hrv = avg(last7.map(d => d.hrv)), hrvBase = avg(base.map(d => d.hrv));
    const workouts = merged.workouts;
    const inDays = (n: number) => workouts.filter(w => Date.now() - Date.parse(w.date) < n * 864e5);
    const load7 = inDays(7).reduce((s, w) => s + (w.minutes || 0), 0);
    const load28 = inDays(28).reduce((s, w) => s + (w.minutes || 0), 0) / 4;
    const ratio = load28 ? load7 / load28 : undefined;
    // ---- TODAY scores (owner request 2027-01-01): primary inputs are today /
    // last night / latest readings; 28-day baselines only give context.
    const todayDay = daily.find(d => d.date === istToday0); // exact today only — never yesterday relabelled
    const yesterdayStr = new Date(Date.parse(istToday0) - 864e5).toISOString().slice(0, 10);
    const latestVal = (k: keyof Day) => [...daily].reverse().find(d => d[k])?.[k] as number | undefined;
    const rhrLatest = latestVal('restingHr'), hrvLatest = latestVal('hrv');
    const stepsToday = todayDay?.steps, zoneToday = todayDay?.zoneMinutes;
    const loadOn = (date: string) => workouts.filter(w => w.date === date).reduce((sum, w) => sum + (w.minutes || 0), 0);
    const loadToday = loadOn(istToday0), loadYesterday = loadOn(yesterdayStr);
    const steps = stepsSum.avg7; // 7-day average, labelled /day wherever shown
    // Recovery (today) = 65 base
    //   + sleep term: clamp((effectiveSleepH - 7.2h) * 14, -25, +18), where
    //     effective = last night + half of today's nap, capped at 8 h.
    //   + latest HRV vs 28-day baseline: clamp((hrvLatest/hrvBase - 1) * 60, -12, +12)
    //   + latest resting HR vs baseline: clamp((rhrBase - rhrLatest) * 2, -12, +8)
    //   - 10 if acute:chronic load ratio > 1.4; -5 if yesterday's workout >= 90 min.
    //   Clamped 5..99.
    const sleepTerm = sleepEffective ? Math.max(-25, Math.min(18, (sleepEffective - 7.2) * 14)) : 0;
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
    // Sleep = effective sleep/8h*100 - small consistency penalty
    //   (stdev of last 7 main nights * 4). Effective = last night + half
    //   of today's nap minutes, capped at 8 h (transparent nap credit).
    const sleepVals = last7.map(d => d.sleepHours).filter((x): x is number => !!x);
    const sd = sleepVals.length > 1 && sleep ? Math.sqrt(avg(sleepVals.map(v => (v - sleep) ** 2)) || 0) : 0;
    const sleepScore = sleepEffective ? clamp(sleepEffective / 8 * 100 - sd * 4) : 0;
    const longest = Math.max(0, ...workouts.map(w => w.distanceKm || 0));
    const weight = [...daily].reverse().find(d => d.weightKg)?.weightKg;
    const runs = workouts.filter(w => /run/i.test(w.type) && w.distanceKm);
    // Running goals: 90 km per calendar month, plus best 5K / 10K milestone
    // times (owner request 2027-01-01, replacing the half-marathon section;
    // more distances can be added later and update automatically).
    const [best5k, best10k] = bestMilestones(runs, [5, 10]);
    const longestRunWorkout = runs.reduce((m, w) => (w.distanceKm || 0) > (m?.distanceKm || 0) ? w : m, undefined as Workout | undefined);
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
      sleep, sleepLast, napHoursToday, totalSleepToday, sleepEffective,
      totalSleep24h: sleepSummary.totalSleepHours24h,
      sleepSessions: sleepSummary.sessions, sleepNaps: sleepSummary.naps,
      latestSleepEnd: sleepSummary.latestEnd, mainSleep: sleepSummary.mainLast,
      napsToday: sleepSummary.napsToday,
      rhr, rhrBase, hrv, hrvBase, spo2: avg(last7.map(d => d.spo2)),
      steps, stepsPrev: stepsSum.prevAvg7, stepsYesterday: stepsSum.yesterdaySteps,
      stepsTodaySource: stepsSum.todaySource, stepsLatest: stepsSum.latestSteps, stepsLatestDate: stepsSum.latestDate, load7, load28, ratio,
      recovery, strain, sleepScore, longest, longestRun, longestRunWorkout, best5k, best10k, weight,
      monthlyRunning, thisMonthKm: thisMonth.km, runsThisMonth: thisMonth.runs,
      prevMonthKm: monthlyRunning[4].km, monthlyGoalKm, monthlyRemainingKm,
      monthlyProjectedKm, kmPerWeekNeeded, daysLeftInMonth,
      sleepTerm, hrvTerm, rhrTerm, loadPenalty, strainLoad, strainMove, sleepSd: sd,
      rhrLatest, hrvLatest, stepsToday, zoneToday, loadToday, loadYesterday, strainWorkout, strainSteps, strainZone,
      workouts7: inDays(7).length, distance7: inDays(7).reduce((s, w) => s + (w.distanceKm || 0), 0),
      stepsTotal28: stepsSum.total28, stepsAvg28: stepsSum.avg28, stepsDays28: stepsSum.days28,
      stepsGoogleDays28: stepsSum.googleDays28, stepsAppleDays28: stepsSum.appleDays28,
      distanceTotal28: sum(base.map(d => d.distanceKm)),
      workouts28: inDays(28).length, bestPaceRun,
      maxStepsDay: daily.reduce((m, d) => (d.steps || 0) > (m?.steps || 0) ? d : m, undefined as Day | undefined),
    };
  }, [merged, daily]);

  const has = daily.length > 0;
  const lastSleep = stats.mainSleep || merged.sleep[merged.sleep.length - 1];
  const latestWorkout = merged.workouts[merged.workouts.length - 1];
  const aggregates = useMemo(() => has ? {
    date: last?.date, recovery: stats.recovery, strain: stats.strain, sleepScore: stats.sleepScore,
    sleepHoursAvg7: stats.sleep, sleepHoursLast: stats.sleepLast,
    napHoursToday: stats.napHoursToday, totalSleepHoursToday: stats.totalSleepToday,
    stepsToday: stats.stepsToday, stepsYesterday: stats.stepsYesterday, loadMinutesToday: stats.loadToday, loadMinutesYesterday: stats.loadYesterday,
    restingHrLatest: stats.rhrLatest, hrvLatest: stats.hrvLatest, zoneMinutesToday: stats.zoneToday,
    restingHrAvg7: stats.rhr, restingHrBaseline: stats.rhrBase, hrvAvg7: stats.hrv, hrvBaseline: stats.hrvBase,
    spo2Avg7: stats.spo2, stepsAvg7: stats.steps, stepsPrev7: stats.stepsPrev,
    loadMinutes7: stats.load7, loadMinutesChronicWeekly: stats.load28, acuteChronicRatio: stats.ratio,
    longestRunKm: stats.longestRun,
    best5kSeconds: stats.best5k?.seconds, best5kPaceSecPerKm: stats.best5k?.paceSecPerKm,
    best10kSeconds: stats.best10k?.seconds, best10kPaceSecPerKm: stats.best10k?.paceSecPerKm,
    weightKg: stats.weight, workouts7: stats.workouts7, distanceKm7: stats.distance7,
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
      + '-' + Math.round(aggregates.monthlyRunKm || 0) + '-' + (aggregates.best5kSeconds || 0) + '-' + (aggregates.best10kSeconds || 0)
      + '-' + Math.round((aggregates.napHoursToday || 0) * 60);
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
        {signedIn ? <><button className="chip" onClick={() => loadAll()} disabled={refreshing} aria-label="Refresh data now">{refreshing ? '↻ Refreshing…' : '↻ Refresh'}</button><a className="chip" href="/api/auth/logout">Sign out</a></>
          : configured ? <a className="btn" href="/api/auth/login">Sign in with Google</a>
            : <span className="badge">Setup required</span>}
      </div>
    </header>
    {signedIn && <div className="refreshStatus" role="status">
      <span className={refreshing ? 'liveDot spinning' : 'liveDot'} aria-hidden="true" />
      {refreshing ? 'Refreshing Google Health…'
        : lastUpdated ? <>Updated {new Date(lastUpdated).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })} · auto-refresh every 30 min · next in {Math.max(1, Math.ceil((lastUpdated + 30 * 60 * 1000 - nowTick) / 60000))} min</>
        : 'Loading Google Health…'}
    </div>}

    <section className="heroCard">
      <div className="heroText">
        <div className="eyebrow">Today · {todayLabel}</div>
        <h1>{greeting}, Manjunath!</h1>
        <p className="sub">{has ? (stats.recovery >= 80 ? 'Primed for progress — go for quality today.' : stats.recovery >= 60 ? 'Steady. Build smart, keep it controlled.' : 'Recover first today — easy movement and early sleep.') : 'Recovery, strain and sleep scores from Google Health, with AI coaching.'}</p>
      </div>
      <div className="rings">
        <Ring label="Strain · Today" value={stats.strain} has={has} color="#f97316" sub={has ? `${fmt(stats.loadToday)} min workout · ${fmt(stats.stepsToday)} steps today` : '—'} />
        <Ring label="Recovery · Today" value={stats.recovery} has={has} color="#10b981" sub={has ? (stats.recovery >= 80 ? 'Go for quality' : stats.recovery >= 60 ? 'Controlled effort' : 'Take it easy') : '—'} />
        <Ring label={stats.napHoursToday > 0 ? 'Sleep · Night + nap' : 'Sleep · Last night'} value={stats.sleepScore} has={has} color="#6366f1" sub={has ? (stats.napHoursToday > 0
          ? `${fmt(stats.sleepLast, 1)} h night + ${fmt(stats.napHoursToday, 1)} h nap · ${fmt(stats.totalSleepToday, 1)} h total`
          : `${fmt(stats.sleepLast, 1)} h last night · need 8 h`) : '—'} />
      </div>
      {has && <details className="howScores">
        <summary>How your scores work — today's inputs</summary>
        <div className="howGrid">
          <div><h3>Recovery today {stats.recovery}%</h3>
            <p>Starts at <b>65</b>, then adjusts:</p>
            <ul>
              <li>Sleep {signed(stats.sleepTerm)} — effective {fmt(stats.sleepEffective, 1)} h ({fmt(stats.sleepLast, 1)} h last night{stats.napHoursToday > 0 ? ` + half of today's nap (nap credit capped at 3 h of nap), effective capped at 8 h; displayed total ${fmt(stats.totalSleepToday, 1)} h is uncapped` : ''}) vs 7.2 h reference × 14 (capped −25…+18)</li>
              <li>Latest HRV {signed(stats.hrvTerm)} — {fmt(stats.hrvLatest)} ms vs 28-day baseline {fmt(stats.hrvBase)} ms (capped ±12)</li>
              <li>Latest resting HR {signed(stats.rhrTerm)} — {fmt(stats.rhrLatest)} bpm vs baseline {fmt(stats.rhrBase)} bpm (capped −12…+8)</li>
              <li>Recent load {stats.loadPenalty} — acute:chronic {fmt(stats.ratio, 2)} (−10 above 1.4) and yesterday {fmt(stats.loadYesterday)} min workout (−5 if ≥90 min)</li>
            </ul><p className="note">65 {signed(stats.sleepTerm)} {signed(stats.hrvTerm)} {signed(stats.rhrTerm)} {signed(stats.loadPenalty)} = {stats.recovery}%. Clamped 5–99.</p></div>
          <div><h3>Strain today {stats.strain}%</h3>
            <ul>
              <li>Today's workout {fmt(stats.strainWorkout, 1)} pts — {fmt(stats.loadToday)} min today (90 min = full 55 pts; typical day ≈ {fmt(stats.load28 / 7)} min)</li>
              <li>Today's steps {fmt(stats.strainSteps, 1)} pts — {fmt(stats.stepsToday)} steps (12,000 = full 30 pts; 7-day avg {fmt(stats.steps)}/day)</li>
              <li>Today's intensity {fmt(stats.strainZone, 1)} pts — {fmt(stats.zoneToday)} zone minutes (60 = full 15 pts)</li>
            </ul><p className="note">Today only = {stats.strain}%. This week so far: {fmt(stats.load7)} min (acute:chronic {fmt(stats.ratio, 2)}).</p></div>
          <div><h3>Sleep {stats.sleepScore}%</h3>
            <ul>
              <li>Last night — {fmt(stats.sleepLast, 1)} h of 8 h need (7-day avg {fmt(stats.sleep, 1)} h for context)</li>
              {stats.napHoursToday > 0 && <li>Nap today — {fmt(stats.napHoursToday, 1)} h shown in full in the {fmt(stats.totalSleepToday, 1)} h total, but for the score only the first 3 h of nap counts, at half value; effective {fmt(stats.sleepEffective, 1)} h (capped 8 h) = {stats.sleepEffective ? fmt(stats.sleepEffective / 8 * 100) : '—'} pts</li>}
              <li>Consistency −{fmt(stats.sleepSd * 4, 1)} — small factor: night-to-night variation (stdev {fmt(stats.sleepSd, 2)} h × 4)</li>
            </ul><p className="note">Mainly last night; a nap helps at half value, consistency is only a small adjustment.</p></div>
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

    {has && latestWorkout && <section className="card bioCard winCard" style={{ '--accent': '#fb923c' } as React.CSSProperties}>
      <BioHead icon="trophy" title="Latest workout" chip={`Strain ${stats.strain}% today`} />
      <h2 className="winTitle">{stats.strain >= 60 ? 'Another workout win 💥' : 'Workout logged ✓'}</h2>
      <p className="coachSummary">Nice work — your {latestWorkout.type} session ({latestWorkout.date}{latestWorkout.start ? `, ${timeOf(latestWorkout.start)}` : ''})
        {latestWorkout.distanceKm ? ` covered ${fmt(latestWorkout.distanceKm, 1)} km` : ''}{latestWorkout.minutes ? ` in ${dur(latestWorkout.minutes)}` : ''}
        {latestWorkout.paceMinPerKm ? ` at ${paceFmt(latestWorkout.paceMinPerKm)}` : ''}.
        {stats.strain >= 60 ? ` That takes today's Strain to ${stats.strain}% — solid effort banked.` : ` Today's Strain is ${stats.strain}% — room to build if Recovery allows.`}</p>
      <div className="tileGrid tileGrid4">
        <BioTile label="Distance" value={latestWorkout.distanceKm ? `${fmt(latestWorkout.distanceKm, 1)} km` : '—'} note={latestWorkout.hasGps === false ? 'Indoor / no GPS' : undefined} />
        <BioTile label="Duration" value={dur(latestWorkout.minutes)} note={latestWorkout.activeZoneMinutes ? `${fmt(latestWorkout.activeZoneMinutes)} active zone min` : undefined} />
        <BioTile label="Pace" value={paceFmt(latestWorkout.paceMinPerKm)} note={latestWorkout.cadence ? `${fmt(latestWorkout.cadence)} spm cadence` : undefined} />
        <BioTile label="Avg heart rate" value={latestWorkout.avgHr ? `${fmt(latestWorkout.avgHr)} bpm` : '—'}
          note={[latestWorkout.calories ? `${fmt(latestWorkout.calories)} kcal` : '', latestWorkout.elevationGainM ? `↑ ${fmt(latestWorkout.elevationGainM)} m` : ''].filter(Boolean).join(' · ') || undefined} />
      </div>
    </section>}

    {has && <section className="card bioCard coach" style={{ '--accent': '#818cf8' } as React.CSSProperties}>
      <BioHead icon="spark" title={insight?.source === 'ai' ? `AI Coach${insight.model ? ' · ' + insight.model : ''}` : 'Coach insight'}
        chip={insight?.source === 'ai' ? 'AI · free model' : aiLoading ? 'Reading…' : 'Rule-based'} />
      <h2 className="winTitle">{aiLoading && !insight ? 'Reading your metrics…' : insight?.headline || 'Your daily brief'}</h2>
      {insight && <>
        <p className="coachSummary">{insight.summary}</p>
        <ul className="actions">{insight.actions.map((a, i) => <li key={i}>{a}</li>)}</ul>
        {insight.watchout && <p className="watchout">⚠ {insight.watchout}</p>}
        {insight.note && <p className="note">{insight.note}</p>}
      </>}
    </section>}

    <h2 className="sectionTitle" id="fitness">Fitness</h2>
    <div className="grid">
      <section className="card bioCard span12" style={{ '--accent': '#fbbf24' } as React.CSSProperties}>
        <BioHead icon="sun" title={`Today summary${today && today.date !== todayStr ? ` (${today.date}, latest day)` : ''}`}
          chip={stats.stepsToday ? `${fmt(stats.stepsToday)} steps today` : undefined} />
        <div className="tileGrid tileGrid3">
          <BioTile label="Steps today" value={fmt(stats.stepsToday)} note={stats.stepsToday
              ? `${fmt(today?.distanceKm, 1)} km today · goal 12,000 · ${stats.stepsTodaySource === 'apple-health' ? 'Apple Health copy' : 'Google Health'}`
              : `No steps yet today${stats.stepsLatest ? ` · latest ${stats.stepsLatestDate}: ${fmt(stats.stepsLatest)}` : ''}`}>
            <Gauge value={stats.stepsToday} min={0} max={12000} color="linear-gradient(90deg,#38bdf8,#34d399)" left="0" right="12k" />
          </BioTile>
          <BioTile label="Active calories" value={`${fmt(today?.calories)} kcal`} note={today?.totalCalories ? `Total ${fmt(today.totalCalories)} kcal` : 'Active burn today'}>
            <MiniSpark data={daily} k="calories" color="#fb923c" />
          </BioTile>
          <BioTile label="Floors" value={fmt(today?.floors)} note={today?.elevationGainM ? `Elevation gain ${fmt(today.elevationGainM)} m` : 'Flights climbed'}>
            <MiniSpark data={daily} k="floors" color="#fbbf24" />
          </BioTile>
          <BioTile label="Active minutes" value={fmt(today?.activeMinutes)} note={today?.zoneMinutes ? `Zone minutes ${fmt(today.zoneMinutes)}` : 'Movement today'}>
            <Gauge value={today?.activeMinutes} min={0} max={90} color="linear-gradient(90deg,#fb923c,#fbbf24)" left="0" right="90 min" />
          </BioTile>
          <BioTile label="Heart rate" value={today?.hrAvg ? `${fmt(today.hrAvg)} bpm avg` : '—'} note={today?.hrMin ? `Low ${fmt(today.hrMin)} · Peak ${fmt(today.hrMax)} bpm` : 'Daily heart rate'}>
            <MiniSpark data={daily} k="hrAvg" color="#fb7185" />
          </BioTile>
          <BioTile label="Sleep" value={`${fmt(stats.totalSleepToday ?? today?.totalSleepHours ?? today?.sleepHours, 1)} h`}
            note={stats.napHoursToday > 0
              ? `${fmt(stats.sleepLast, 1)} h night + ${fmt(stats.napHoursToday, 1)} h nap`
              : lastSleep ? `${timeOf(lastSleep.start)} → ${timeOf(lastSleep.end)}` : 'Last night'}>
            <Gauge value={stats.totalSleepToday ?? today?.totalSleepHours ?? today?.sleepHours} min={0} max={8} color="linear-gradient(90deg,#6366f1,#38bdf8)" left="0" right="8 h need" />
          </BioTile>
        </div></section>

      <section className="card bioCard span12" style={{ '--accent': '#fb923c' } as React.CSSProperties}>
        <BioHead icon="chart" title="Training load"
          chip={stats.ratio === undefined ? undefined : stats.ratio > 1.4 ? 'High — ease off' : stats.ratio >= 0.8 ? 'Sweet spot ✓' : 'Building base'} />
        <div className="bigRow">
          <div className="big">{fmt(stats.load7)}<span className="unit">min this week</span></div>
          <span className="bioChip soft">Acute:chronic {fmt(stats.ratio, 2)}</span>
        </div>
        <p className="note bioContext">Chronic {fmt(stats.load28)} min/week · sweet spot 0.8–1.3 · {stats.workouts7} workouts, {fmt(stats.distance7, 1)} km this week. {stats.ratio && stats.ratio > 1.4 ? 'Load is spiking — recovery first to stay injury-free.' : 'Load is progressing at a sustainable rate.'}</p>
        <Gauge value={stats.ratio} min={0} max={1.5} color="linear-gradient(90deg,#38bdf8,#34d399 55%,#fb923c)" left="0 · detraining" right="1.5 · spike risk" />
        <div className="tileGrid tileGrid4">
          <BioTile label="Fat burn zone" value={`${fmt(today?.zoneFatBurn)} min`} note="Today" />
          <BioTile label="Cardio zone" value={`${fmt(today?.zoneCardio)} min`} note="Today" />
          <BioTile label="Peak zone" value={`${fmt(today?.zonePeak)} min`} note="Today" />
          <BioTile label="Sedentary" value={today?.sedentaryMinutes ? dur(today.sedentaryMinutes) : '—'} note="Sitting time today" />
        </div></section>

      <section className="card bioCard span6" style={{ '--accent': '#34d399' } as React.CSSProperties}>
        <BioHead icon="medal" title="Milestones · best times"
          chip={has ? 'Auto-updates' : undefined} />
        <div className="tileGrid">
          {([['Best 5K', stats.best5k, 5], ['Best 10K', stats.best10k, 10]] as const).map(([label, m, target]) =>
            <BioTile key={label} label={label}
              value={m ? formatRaceTime(m.seconds) : '—'}
              note={m
                ? m.seeded
                  ? `${formatPaceSec(m.paceSecPerKm)} · 2026 · Strava PB`
                  : `${formatPaceSec(m.paceSecPerKm)} · ${m.date} · ${m.exactDistance
                      ? `exact ${fmt(m.sourceDistanceKm, 1)} km run`
                      : `estimated split from ${fmt(m.sourceDistanceKm, 1)} km run`}`
                : has
                  ? `No run ≥${fmt(target * 0.98, 1)} km in loaded window yet · longest ${fmt(stats.longestRun, 1)} km — unlocks automatically`
                  : 'Appears after your first qualifying run'} />)}
        </div>
        <p className="note bioContext">Auto-updates when you beat it.</p>
        </section>

      <section className="card bioCard span6" style={{ '--accent': '#38bdf8' } as React.CSSProperties}>
        <BioHead icon="calendar" title="Monthly running · 90 km goal"
          chip={has ? plural(stats.runsThisMonth, 'run') : undefined} />
        <div className="big">{fmt(stats.thisMonthKm, 1)}<span className="unit">/ 90 km this month</span></div>
        <div className="progress green"><i style={{ width: `${Math.min(100, stats.thisMonthKm / 90 * 100)}%` }} /></div>
        <p className="note bioContext">{has ? (stats.monthlyRemainingKm <= 0
          ? `Goal smashed — ${plural(stats.runsThisMonth, 'run')} this month. 🎉`
          : `${fmt(stats.monthlyRemainingKm, 1)} km to go in ${stats.daysLeftInMonth} days (~${fmt(stats.kmPerWeekNeeded, 1)} km/week) · ${plural(stats.runsThisMonth, 'run')} so far.`)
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

      <section className="card bioCard span4" style={{ '--accent': '#38bdf8' } as React.CSSProperties}>
        <BioHead icon="steps" title="Steps · today"
          chip={stats.steps ? `7-day avg ${fmt(stats.steps)}/day` : undefined} />
        <div className="big">{fmt(stats.stepsToday)}<span className="unit">steps today</span></div>
        <p className="note bioContext">{stats.stepsToday
          ? `Today so far (partial day)${stats.stepsYesterday ? ` · yesterday ${fmt(stats.stepsYesterday)}` : ''} · 7-day avg ${fmt(stats.steps)}/day${stats.stepsPrev ? `, previous week ${fmt(stats.stepsPrev)}/day` : ''}.`
          : `No steps recorded yet today${stats.stepsLatest ? ` · latest ${stats.stepsLatestDate}: ${fmt(stats.stepsLatest)}` : ''} · 7-day avg ${fmt(stats.steps)}/day.`} Google Health calendar-day total; Apple copy fills only days Google has none — never added together.</p>
        <Spark data={daily} k="steps" color="#38bdf8" /></section>

      <section className="card bioCard span4" style={{ '--accent': '#34d399' } as React.CSSProperties}>
        <BioHead icon="route" title="Distance · 7-day avg" chip={`28d ${fmt(stats.distanceTotal28, 1)} km`} />
        <div className="big">{fmt(avg(daily.slice(-7).map(d => d.distanceKm)), 1)}<span className="unit">km/day</span></div>
        <p className="note bioContext">28-day total {fmt(stats.distanceTotal28, 1)} km · {fmt(stats.stepsTotal28)} steps in 28 days</p>
        <Spark data={daily} k="distanceKm" color="#34d399" /></section>

      <section className="card bioCard span4" style={{ '--accent': '#fb923c' } as React.CSSProperties}>
        <BioHead icon="flame" title="Calories · today" chip={today?.totalCalories ? 'Total burn' : 'Active burn'} />
        <div className="big">{fmt(today?.totalCalories || today?.calories)}<span className="unit">kcal{today?.totalCalories ? ' total' : ' active'}</span></div>
        <p className="note bioContext">{today?.totalCalories ? `Active ${fmt(today.calories)} kcal of total.` : 'Total calories appear when Google Health provides them.'}</p>
        <Spark data={daily} k="calories" color="#fb923c" /></section>

      <section className="card bioCard span12" style={{ '--accent': '#818cf8' } as React.CSSProperties}>
        <BioHead icon="list" title="Recent workouts" chip={merged.workouts.length ? 'Latest 5' : undefined} />
        {merged.workouts.length ? <div className="workoutList">
          {[...merged.workouts].slice(-5).reverse().map((w, i) => <div className="workoutRow" key={i}>
            <span className="bioIcon workoutIcon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{BIO_ICONS[/run/i.test(w.type) ? 'activity' : 'chart']}</svg></span>
            <div className="workoutMain">
              <div className="workoutTop"><b>{w.type}{w.hasGps === false ? ' · indoor' : ''}</b><span>{w.date}{w.start ? ` · ${timeOf(w.start)}` : ''}</span></div>
              <div className="workoutStats">
                {[w.distanceKm ? `${fmt(w.distanceKm, 1)} km` : '', dur(w.minutes) !== '—' ? dur(w.minutes) : '',
                  w.paceMinPerKm ? paceFmt(w.paceMinPerKm) : '', w.avgHr ? `${fmt(w.avgHr)} bpm avg` : '',
                  w.calories ? `${fmt(w.calories)} kcal` : '', w.elevationGainM ? `↑ ${fmt(w.elevationGainM)} m` : '',
                  w.steps ? `${fmt(w.steps)} steps` : '', w.activeZoneMinutes ? `${fmt(w.activeZoneMinutes)} AZM` : '',
                  w.cadence ? `${fmt(w.cadence)} spm` : '', w.strideLengthM ? `stride ${fmt(w.strideLengthM, 2)} m` : '']
                  .filter(Boolean).map((t, j) => <span className="bioChip soft" key={j}>{t}</span>)}
              </div>
            </div>
          </div>)}
        </div> : <p className="note">No workouts loaded yet.</p>}</section>

      <section className="card bioCard span12" style={{ '--accent': '#fbbf24' } as React.CSSProperties}>
        <BioHead icon="medal" title="Records &amp; totals (loaded window)" chip={has ? `${plural(stats.workouts28, 'workout')} · 28d` : undefined} />
        <div className="tileGrid tileGrid3">
          <BioTile label="Longest single run" value={`${fmt(stats.longestRun, 1)} km`} note={stats.longestRunWorkout?.date || 'Single continuous run'} />
          <BioTile label="Running this month" value={`${fmt(stats.thisMonthKm, 1)} / 90 km`} note={plural(stats.runsThisMonth, 'run')} />
          <BioTile label="Best pace ≥4 km" value={paceFmt(stats.bestPaceRun?.paceMinPerKm)} note={stats.bestPaceRun?.date || '—'} />
          <BioTile label="Most steps in a day" value={fmt(stats.maxStepsDay?.steps)}
            note={stats.maxStepsDay ? `${stats.maxStepsDay.date} · ${stats.maxStepsDay.stepsSource === 'apple-health' ? 'Apple Health' : 'Google Health'}` : '—'} />
          <BioTile label="Workouts · 28 days" value={fmt(stats.workouts28)} note={`${fmt(stats.distanceTotal28, 1)} km total distance`} />
          <BioTile label="Steps · 28 days" value={fmt(stats.stepsTotal28)}
            note={`avg ${fmt(stats.stepsAvg28)}/day · ${stats.stepsDays28} days counted · Google Health${stats.stepsAppleDays28 ? ` (${stats.stepsAppleDays28} Apple fallback)` : ''}`} />
          <BioTile label="Training · this week" value={`${fmt(stats.load7)} min`} note={`${plural(stats.workouts7, 'workout')} · ${fmt(stats.distance7, 1)} km`} />
        </div></section>
    </div>

    <h2 className="sectionTitle" id="biology">Biology</h2>
    <div className="grid">
      <section className="card bioCard span6" style={{ '--accent': '#818cf8' } as React.CSSProperties}>
        <BioHead icon="moon" title={stats.napHoursToday > 0 ? 'Sleep detail · last night + nap' : 'Sleep detail · last night'} chip={has ? `Sleep ${stats.sleepScore}%` : undefined} />
        {/* Big value = TOTAL sleep (night + nap, uncapped) when a nap
            exists, else the main night — owner request 2027-01-01. */}
        <div className="big">{fmt(stats.napHoursToday > 0
          ? stats.totalSleepToday
          : (lastSleep?.minutes !== undefined ? lastSleep.minutes / 60 : stats.sleepLast), 1)}<span className="unit">h {stats.napHoursToday > 0 ? 'total sleep' : 'asleep'}</span></div>
        {stats.napHoursToday > 0 && stats.sleepLast
          ? <p className="note bioContext"><b>{fmt(stats.sleepLast, 1)} h night + {fmt(stats.napHoursToday, 1)} h nap</b> = {fmt(stats.totalSleepToday, 1)} h total · 7-day night avg {fmt(stats.sleep, 1)} h (target 7.5–8.5 h).</p>
          : null}
        <p className="note bioContext">{stats.sleepLast
          ? (stats.napHoursToday > 0
              ? 'Stages below are last night; nap shown in tiles. Score credit: first 3 h of nap at half value (total above is uncapped).'
              : stats.sleepLast >= 8 ? 'Full 8 h banked — recovery gets its best fuel tonight too.'
              : `${fmt(8 - stats.sleepLast, 1)} h short of the 8 h need · 7-day avg ${fmt(stats.sleep, 1)} h (target 7.5–8.5 h).`)
          : 'Sleep stages and score context appear after a tracked night.'}</p>
        {(() => {
          const deep = lastSleep?.deepMin || 0, rem = lastSleep?.remMin || 0, light = lastSleep?.lightMin || 0, awake = lastSleep?.minutesAwake || 0;
          const total = deep + rem + light + awake;
          if (!total) return null;
          const stages = [
            { name: 'Deep', min: deep, color: '#6366f1' },
            { name: 'REM', min: rem, color: '#38bdf8' },
            { name: 'Light', min: light, color: '#a5b4fc' },
            { name: 'Awake', min: awake, color: '#fb923c' },
          ].filter(s => s.min > 0);
          return <>
            <div className="stageBar" role="img" aria-label={`Sleep stages: ${stages.map(s => `${s.name} ${dur(s.min)}`).join(', ')}`}>
              {stages.map(s => <i key={s.name} style={{ width: `${s.min / total * 100}%`, background: s.color }} />)}
            </div>
            <div className="stageLegend">
              {stages.map(s => <div className="stageItem" key={s.name}>
                <span className="stageDot" style={{ background: s.color }} />
                <span className="stageName">{s.name}</span>
                <b>{dur(s.min)}</b><span className="stagePct">{Math.round(s.min / total * 100)}%</span>
              </div>)}
            </div>
          </>;
        })()}
        <div className="tileGrid">
          <BioTile label="Bed → wake" value={lastSleep ? `${timeOf(lastSleep.start)} → ${timeOf(lastSleep.end)}` : '—'} />
          <BioTile label="Efficiency" value={lastSleep?.efficiency ? `${fmt(lastSleep.efficiency, 1)}%` : '—'}
            note={lastSleep?.efficiency ? (lastSleep.efficiency >= 90 ? 'Excellent — little time lost in bed' : lastSleep.efficiency >= 85 ? 'Good sleep efficiency' : 'Room to tighten bedtime routine') : undefined}>
            {lastSleep?.efficiency ? <Gauge value={lastSleep.efficiency} min={70} max={100} color="linear-gradient(90deg,#6366f1,#38bdf8)" left="70%" right="100%" /> : null}
          </BioTile>
          <BioTile label="Awake in bed" value={dur(lastSleep?.minutesAwake)}
            note={lastSleep?.awakenings ? `${lastSleep.awakenings} short awakenings` : undefined} />
          <BioTile label="Time to fall asleep" value={dur(lastSleep?.minutesToFallAsleep)}
            note={lastSleep?.minutesToFallAsleep !== undefined ? (lastSleep.minutesToFallAsleep <= 20 ? 'Falls asleep quickly' : 'Wind-down may help') : undefined} />
          <BioTile label="Nap today" value={stats.napHoursToday > 0 ? dur(stats.napHoursToday * 60) : '—'}
            note={stats.napsToday.length
              ? stats.napsToday.map(n => `${timeOf(n.start)} → ${timeOf(n.end)}`).join(' · ')
              : 'No nap logged today'} />
          <BioTile label="Total sleep · night + nap" value={stats.totalSleepToday ? `${fmt(stats.totalSleepToday, 1)} h` : '—'}
            note={stats.totalSleep24h ? `${fmt(stats.totalSleep24h, 1)} h in last 24 h` : 'Main night plus naps'} />
        </div>
        <Spark data={daily} k="sleepHours" color="#818cf8" /></section>

      <section className="card bioCard span6" style={{ '--accent': '#fb7185' } as React.CSSProperties}>
        <BioHead icon="heart" title="Heart detail" chip={stats.rhrLatest ? `Latest ${fmt(stats.rhrLatest)} bpm` : undefined} />
        <div className="bigRow">
          <div className="big">{fmt(stats.rhr)}<span className="unit">bpm resting</span></div>
          <Delta value={stats.rhr && stats.rhrBase ? stats.rhr - stats.rhrBase : undefined} unit="bpm" goodWhen="down" suffix=" vs baseline" />
        </div>
        <p className="note bioContext">{stats.rhrBase ? `28-day baseline ${fmt(stats.rhrBase)} bpm · 7-day average shown. Lower resting HR at the same load usually means better recovery.` : 'Resting HR trend appears with more days of data.'}</p>
        <div className="tileGrid">
          <BioTile label="HRV · 7-day avg" value={`${fmt(stats.hrv)} ms`}
            note={<>{stats.hrvBase ? `Baseline ${fmt(stats.hrvBase)} ms ` : ''}<Delta value={stats.hrv && stats.hrvBase ? stats.hrv - stats.hrvBase : undefined} unit="ms" goodWhen="up" /></>}>
            <MiniSpark data={daily} k="hrv" color="#34d399" />
          </BioTile>
          <BioTile label="SpO₂ · 7-day avg" value={`${fmt(stats.spo2, 1)}%`}
            note={today?.spo2Low ? `Low ${fmt(today.spo2Low, 1)}% today` : 'Blood oxygen saturation'}>
            <Gauge value={stats.spo2} min={90} max={100} color="linear-gradient(90deg,#fb923c,#34d399)" left="90%" right="100%" />
          </BioTile>
          <BioTile label="HR today · avg / low / peak" value={today?.hrAvg ? `${fmt(today.hrAvg)} / ${fmt(today.hrMin)} / ${fmt(today.hrMax)}` : '—'}
            note="beats per minute">
            {today?.hrAvg && today?.hrMin && today?.hrMax ? (() => {
              const lo = Math.min(today.hrMin, 45), hi = Math.max(today.hrMax, 170);
              const pos = (v: number) => `${Math.max(0, Math.min(100, (v - lo) / (hi - lo) * 100))}%`;
              return <div className="rangeBar" aria-hidden="true">
                <i style={{ left: pos(today.hrMin), width: `calc(${pos(today.hrMax)} - ${pos(today.hrMin)})` }} />
                <span className="gaugeDot" style={{ left: pos(today.hrAvg), background: '#fb7185' }} />
              </div>;
            })() : null}
          </BioTile>
          <BioTile label="Respiratory rate" value={today?.respiratoryRate ? `${fmt(today.respiratoryRate, 1)} /min` : '—'}
            note="Breaths per minute">
            <MiniSpark data={daily} k="respiratoryRate" color="#38bdf8" />
          </BioTile>
          <BioTile label="Skin temperature" value={today?.skinTempC ? `${fmt(today.skinTempC, 1)} °C` : '—'}
            note={<>{today?.skinTempBaselineC ? `Baseline ${fmt(today.skinTempBaselineC, 1)} °C ` : ''}<Delta value={today?.skinTempC && today?.skinTempBaselineC ? today.skinTempC - today.skinTempBaselineC : undefined} unit="°C" goodWhen="down" /></>}>
            <MiniSpark data={daily} k="skinTempC" color="#fb923c" />
          </BioTile>
          <BioTile label="VO₂ max" value={today?.vo2Max ? fmt(today.vo2Max, 1) : '—'} note="ml/kg/min · aerobic fitness">
            <Gauge value={today?.vo2Max} min={30} max={60} color="linear-gradient(90deg,#38bdf8,#34d399)" left="30" right="60" />
          </BioTile>
        </div>
        <Spark data={daily} k="restingHr" color="#fb7185" /></section>

      <section className="card bioCard span4" style={{ '--accent': '#fb923c' } as React.CSSProperties}>
        <BioHead icon="scale" title="Weight → 80 kg" chip={stats.weight && stats.weight <= 80 ? 'Goal hit 🎉' : stats.weight ? `${fmt(stats.weight - 80, 1)} kg to go` : undefined} />
        <div className="big">{fmt(stats.weight, 1)}<span className="unit">kg</span></div>
        {stats.weight ? <>
          <div className="weightScale" role="img" aria-label={`Weight ${fmt(stats.weight, 1)} kilograms, target 80 kilograms`}>
            <div className="weightTrack"><i style={{ width: `${Math.max(0, Math.min(100, (95 - stats.weight) / 15 * 100))}%` }} />
              <span className="gaugeDot weightDot" style={{ left: `${Math.max(0, Math.min(100, (95 - stats.weight) / 15 * 100))}%` }} /></div>
            <div className="gaugeEnds"><span>95 kg</span><span className="weightTarget">🎯 80 kg</span></div>
          </div>
          <div className="chipRow">
            {bmi ? <span className="bioChip soft">BMI {fmt(bmi, 1)}{merged.heightCm ? ` · ${fmt(merged.heightCm)} cm` : ''}</span> : null}
            {today?.bodyFatPct ? <span className="bioChip soft">Body fat {fmt(today.bodyFatPct, 1)}%</span> : null}
            <span className="bioChip soft">{stats.weight <= 80 ? 'At target — maintain' : 'Steady deficit + protein wins'}</span>
          </div>
        </> : <p className="note">No weight records yet — log weight in Google Health/Fitbit.</p>}
        <Spark data={daily} k="weightKg" color="#fb923c" /></section>

      <section className="card bioCard span8" style={{ '--accent': '#fbbf24' } as React.CSSProperties}>
        <BioHead icon="food" title="Nutrition · today"
          chip={today?.proteinG ? `Protein ${fmt(today.proteinG)} g` : undefined} />
        <p className="note bioContext">Source: Google Health direct (nutrition-log). Apple Health copy is fallback only until nutrition permission is granted.</p>
        {today?.foodKcal ? (() => {
          const pK = (today.proteinG || 0) * 4, cK = (today.carbsG || 0) * 4, fK = (today.fatG || 0) * 9;
          const mk = pK + cK + fK;
          const C = 2 * Math.PI * 42;
          const seg = (kcal: number) => mk ? kcal / mk * C : 0;
          return <div className="nutritionLayout">
            <div className="donutWrap" role="img" aria-label={`Macro split: protein ${mk ? Math.round(pK / mk * 100) : 0} percent, carbs ${mk ? Math.round(cK / mk * 100) : 0} percent, fat ${mk ? Math.round(fK / mk * 100) : 0} percent`}>
              <svg viewBox="0 0 110 110" className="donut">
                <circle cx="55" cy="55" r="42" className="donutTrack" />
                <circle cx="55" cy="55" r="42" className="donutSeg" stroke="#34d399" strokeDasharray={`${seg(pK)} ${C}`} strokeDashoffset={C * 0.25} />
                <circle cx="55" cy="55" r="42" className="donutSeg" stroke="#fbbf24" strokeDasharray={`${seg(cK)} ${C}`} strokeDashoffset={C * 0.25 - seg(pK)} />
                <circle cx="55" cy="55" r="42" className="donutSeg" stroke="#fb7185" strokeDasharray={`${seg(fK)} ${C}`} strokeDashoffset={C * 0.25 - seg(pK) - seg(cK)} />
              </svg>
              <div className="donutCenter"><b>{fmt(today.foodKcal)}</b><span>kcal eaten</span></div>
            </div>
            <div className="nutritionBars">
              <MacroBar label="Protein" grams={today.proteinG} kcalPerG={4} totalKcal={mk} color="linear-gradient(90deg,#34d399,#38bdf8)" />
              <MacroBar label="Carbs" grams={today.carbsG} kcalPerG={4} totalKcal={mk} color="linear-gradient(90deg,#fbbf24,#fb923c)" />
              <MacroBar label="Fat" grams={today.fatG} kcalPerG={9} totalKcal={mk} color="linear-gradient(90deg,#fb7185,#818cf8)" />
              <div className="chipRow">
                {today.fiberG ? <span className="bioChip soft">Fiber {fmt(today.fiberG)} g</span> : null}
                {today.sugarG ? <span className="bioChip soft">Sugar {fmt(today.sugarG)} g</span> : null}
                <span className="bioChip soft">7-day avg {fmt(avg(daily.slice(-7).map(d => d.foodKcal)))} kcal · protein {fmt(avg(daily.slice(-7).map(d => d.proteinG)))} g/day</span>
              </div>
            </div>
          </div>;
        })() : <><div className="big">—</div><p className="note">No food log yet today. Log food in Google Health — Pulse reads it directly once nutrition permission is granted (sign out and sign in again).</p></>}
        <Spark data={daily} k="foodKcal" color="#fbbf24" /></section>

      <section className="card bioCard span4" style={{ '--accent': '#38bdf8' } as React.CSSProperties}>
        <BioHead icon="drop" title="Hydration · today" chip={today?.waterMl ? `${Math.round(today.waterMl / 3000 * 100)}% of guide` : undefined} />
        <p className="note bioContext">Source: Google Health direct (hydration-log). Apple Health copy is fallback only.</p>
        {today?.waterMl ? <>
          <div className="big">{fmt(today.waterMl / 1000, 1)}<span className="unit">L</span></div>
          <div className="glasses" role="img" aria-label={`${fmt(today.waterMl / 1000, 1)} litres of about 3 litre daily guide`}>
            {Array.from({ length: 8 }, (_, i) => {
              const fill = Math.max(0, Math.min(1, today.waterMl! / 3000 * 8 - i));
              return <span className="glass" key={i}><i style={{ height: `${fill * 100}%` }} /></span>;
            })}
          </div>
          <p className="note">of ~3 L daily guide · {fmt(Math.max(0, 3000 - today.waterMl))} ml to go</p>
        </> : <><div className="big">—</div><p className="note">No water log yet — log water in Google Health; Pulse reads it directly once nutrition permission is granted.</p></>}
        <Spark data={daily} k="waterMl" color="#38bdf8" /></section>

      {(today?.walkingSpeedKmh || today?.stepLengthCm || today?.asymmetryPct) ? <section className="card bioCard span4" style={{ '--accent': '#34d399' } as React.CSSProperties}>
        <BioHead icon="walk" title="Walking metrics" />
        <p className="note bioContext">Source: Google Health via Apple Health sync (Shortcut reads the Apple copy).</p>
        <div className="tileGrid">
          <BioTile label="Walking speed" value={today?.walkingSpeedKmh ? `${fmt(today.walkingSpeedKmh, 1)} km/h` : '—'}>
            <MiniSpark data={daily} k="walkingSpeedKmh" color="#34d399" />
          </BioTile>
          <BioTile label="Step length" value={today?.stepLengthCm ? `${fmt(today.stepLengthCm, 1)} cm` : '—'} />
          <BioTile label="Asymmetry" value={today?.asymmetryPct ? `${fmt(today.asymmetryPct, 1)}%` : '—'}
            note={today?.asymmetryPct !== undefined ? (today.asymmetryPct <= 5 ? 'Balanced stride' : 'Watch left/right balance') : undefined} />
        </div></section> : null}

      {today?.bloodGlucose ? <section className="card bioCard span4" style={{ '--accent': '#fb7185' } as React.CSSProperties}>
        <BioHead icon="glucose" title="Blood glucose · latest" />
        <div className="big">{fmt(today.bloodGlucose)}<span className="unit">mg/dL</span></div>
        <Gauge value={today.bloodGlucose} min={70} max={180} color="linear-gradient(90deg,#34d399,#fbbf24,#fb7185)" left="70" right="180" />
        <Spark data={daily} k="bloodGlucose" color="#fb7185" /></section> : null}
    </div>

    {signedIn && data?.diagnostics && (() => {
      const errs = data.diagnostics.filter(d => !d.ok);
      return <details className="card diagnostics">
        <summary>Connection diagnostics · {data.diagnostics.length - errs.length}/{data.diagnostics.length} data types OK{errs.length ? ` · ${errs.length} error${errs.length > 1 ? 's' : ''}: ${errs.map(d => d.type).join(', ')}` : ' · no errors'}</summary>
        <p className="note">Per data type from Google Health API (no tokens shown). “OK · 0 points” means Google returned nothing for that type.</p>
        {data.diagnostics.some(isNutritionScopeError) && <p className="note"><b>Food/water permission needed:</b> add scope <code>googlehealth.nutrition.readonly</code> in Google Cloud → Google Auth Platform → Data Access (if not listed), then Sign out of Pulse and sign in again to grant it. Until then the Apple Health copy fills food/water.</p>}
        <p className="note">Steps audit · last 28 calendar days: {fmt(stats.stepsTotal28)} total · avg {fmt(stats.stepsAvg28)}/day · {stats.stepsDays28} days with steps ({stats.stepsGoogleDays28} Google Health, {stats.stepsAppleDays28} Apple fallback) · peak {fmt(stats.maxStepsDay?.steps)} on {stats.maxStepsDay?.date || '—'}. Per day Google calendar-day steps win; Apple Shortcut rolling-24h steps only fill days Google has none; sources are never summed.</p>
        <p className="note">Sleep sessions: {stats.sleepSessions} loaded ({stats.sleepNaps} naps) · nap today {stats.napHoursToday > 0 ? dur(stats.napHoursToday * 60) : 'none'} · latest sleep session ended {stats.latestSleepEnd ? new Date(stats.latestSleepEnd).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—'}. Main night and naps are separate Google Health sessions; both are shown, never collapsed by date.</p>
        <div className="diagList">{data.diagnostics.map((d, i) => <div className="diagRow" key={i}>
          <span className={d.ok ? 'diagOk' : 'diagErr'}>{d.ok ? '✓' : '✗'}</span>
          <span className="diagType">{d.type}</span>
          <span className="diagCount">{d.count} pts</span>
          {d.error && <span className="diagDetail">{d.error}</span>}
        </div>)}</div>
      </details>;
    })()}

    <p className="footer">Private dashboard. Data: {data?.source || 'not connected'}{apple ? <> · <AppleIcon /> Apple Health copy synced{appleSyncAt ? ' ' + new Date(appleSyncAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : ''}</> : ''}. Google Health auto-refreshes every 30 minutes while this page is open. AI coach receives only aggregate metrics (no name/email/raw records) via OpenRouter free models; rule-based fallback when unavailable. Scores are transparent estimates, not medical advice. Build {buildVersion}.</p>

    <nav className="bottomNav" aria-label="Sections">
      {nav.map(([id, icon, label]) => <button key={id} className={tab === id ? 'navBtn active' : 'navBtn'} aria-current={tab === id ? 'true' : undefined} onClick={() => go(id)}>
        <span className="navIcon">{icon}</span><span>{label}</span></button>)}
    </nav>
  </main>;
}
