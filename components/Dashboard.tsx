'use client';
import { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';
import type { Insight } from '@/lib/insights';

type Day = { date: string; steps?: number; distanceKm?: number; calories?: number; restingHr?: number; hrv?: number; spo2?: number; weightKg?: number; sleepHours?: number };
type Workout = { date: string; type: string; minutes?: number; distanceKm?: number; calories?: number };
type Diag = { type: string; ok: boolean; status?: number; count: number; error?: string };
type Data = { source: string; daily: Day[]; workouts: Workout[]; diagnostics?: Diag[]; error?: string; message?: string };
const avg = (a: (number | undefined)[]) => { const v = a.filter((x): x is number => typeof x === 'number' && x > 0); return v.length ? v.reduce((s, x) => s + x, 0) / v.length : undefined; };
const fmt = (v?: number, d = 0) => v === undefined || !isFinite(v) ? '—' : v.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d });
const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Math.round(v)));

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
    <div className="ringCenter"><div className="ringValue">{has ? `${p}%` : '—'}</div><div className="ringLabel">{label}</div></div>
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

export default function Dashboard({ configured, signedIn }: { configured: boolean; signedIn: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [msg, setMsg] = useState('');
  const [insight, setInsight] = useState<(Insight & { configured?: boolean; note?: string }) | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  useEffect(() => { const t = localStorage.getItem('pulse-theme'); if (t === 'light' || t === 'dark') setTheme(t); }, []);
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('pulse-theme', theme); }, [theme]);

  useEffect(() => {
    if (signedIn) fetch('/api/health').then(async r => {
      const j = await r.json().catch(() => ({}));
      if (!r.ok) setMsg('Health API error: ' + (j.message || j.error || r.status) + ' — try Sign out, then sign in again.');
      setData(j);
    }).catch(() => setMsg('Could not load Google Health data.'));
  }, [signedIn]);

  const daily = data?.daily || [];
  const last = daily[daily.length - 1];
  const stats = useMemo(() => {
    const last7 = daily.slice(-7), prev7 = daily.slice(-14, -7), base = daily.slice(-28);
    const sleep = avg(last7.map(d => d.sleepHours));
    const sleepLast = [...daily].reverse().find(d => d.sleepHours)?.sleepHours;
    const rhr = avg(last7.map(d => d.restingHr)), rhrBase = avg(base.map(d => d.restingHr));
    const hrv = avg(last7.map(d => d.hrv)), hrvBase = avg(base.map(d => d.hrv));
    const workouts = data?.workouts || [];
    const inDays = (n: number) => workouts.filter(w => Date.now() - Date.parse(w.date) < n * 864e5);
    const load7 = inDays(7).reduce((s, w) => s + (w.minutes || 0), 0);
    const load28 = inDays(28).reduce((s, w) => s + (w.minutes || 0), 0) / 4;
    const ratio = load28 ? load7 / load28 : undefined;
    // Recovery: sleep vs 8h, HRV & RHR vs 28-day baseline, load spike penalty.
    let recovery = 65;
    if (sleep) recovery += Math.max(-22, Math.min(18, (sleep - 7.2) * 14));
    if (hrv && hrvBase) recovery += Math.max(-12, Math.min(12, (hrv / hrvBase - 1) * 60));
    if (rhr && rhrBase) recovery += Math.max(-12, Math.min(8, (rhrBase - rhr) * 2));
    if (ratio && ratio > 1.4) recovery -= 10;
    // Strain: this week's load vs chronic + daily movement.
    const steps = avg(last7.map(d => d.steps));
    const strain = clamp((ratio ? Math.min(ratio, 1.8) / 1.8 * 68 : load7 ? 45 : 8) + (steps ? Math.min(steps / 12000, 1) * 32 : 0));
    // Sleep score: duration vs 8h need + consistency.
    const sleepVals = last7.map(d => d.sleepHours).filter((x): x is number => !!x);
    const sd = sleepVals.length > 1 && sleep ? Math.sqrt(avg(sleepVals.map(v => (v - sleep) ** 2)) || 0) : 0;
    const sleepScore = sleep ? clamp(sleep / 8 * 100 - sd * 8) : 0;
    const longest = Math.max(0, ...workouts.map(w => w.distanceKm || 0));
    const weight = [...daily].reverse().find(d => d.weightKg)?.weightKg;
    return {
      sleep, sleepLast, rhr, rhrBase, hrv, hrvBase, spo2: avg(last7.map(d => d.spo2)),
      steps, stepsPrev: avg(prev7.map(d => d.steps)), load7, load28, ratio,
      recovery: clamp(recovery, 5, 99), strain, sleepScore, longest, weight,
      workouts7: inDays(7).length, distance7: inDays(7).reduce((s, w) => s + (w.distanceKm || 0), 0),
    };
  }, [data, daily]);

  const has = daily.length > 0;
  const aggregates = useMemo(() => has ? {
    date: last?.date, recovery: stats.recovery, strain: stats.strain, sleepScore: stats.sleepScore,
    sleepHoursAvg7: stats.sleep, sleepHoursLast: stats.sleepLast,
    restingHrAvg7: stats.rhr, restingHrBaseline: stats.rhrBase, hrvAvg7: stats.hrv, hrvBaseline: stats.hrvBase,
    spo2Avg7: stats.spo2, stepsAvg7: stats.steps, stepsPrev7: stats.stepsPrev,
    loadMinutes7: stats.load7, loadMinutesChronicWeekly: stats.load28, acuteChronicRatio: stats.ratio,
    longestRunKm: stats.longest, weightKg: stats.weight, workouts7: stats.workouts7, distanceKm7: stats.distance7,
  } : null, [has, last, stats]);

  useEffect(() => {
    if (!aggregates) return;
    const cacheKey = 'pulse-insight-' + (aggregates.date || '') + '-' + aggregates.recovery + '-' + aggregates.strain;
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

  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' });
  return <main className="wrap">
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
        <div className="eyebrow">{today}</div>
        <h1>{has ? (stats.recovery >= 80 ? 'Primed for progress.' : stats.recovery >= 60 ? 'Steady. Build smart.' : 'Recover first today.') : 'Train smart. Recover smarter.'}</h1>
        <p className="sub">{has ? 'Your recovery, strain and sleep — one glance, then go live your day.' : 'Recovery, strain and sleep scores from Google Health, with AI coaching and a Takeout importer as fallback.'}</p>
      </div>
      <div className="rings">
        <Ring label="Recovery" value={stats.recovery} has={has} color="#34d399" sub={has ? (stats.recovery >= 80 ? 'Go for quality' : stats.recovery >= 60 ? 'Controlled effort' : 'Take it easy') : '—'} />
        <Ring label="Strain" value={stats.strain} has={has} color="#fb923c" sub={has ? `${fmt(stats.load7)} min this week` : '—'} />
        <Ring label="Sleep" value={stats.sleepScore} has={has} color="#818cf8" sub={has ? `${fmt(stats.sleep, 1)} h avg · need 8 h` : '—'} />
      </div>
    </section>

    {!has && <section className="card notice">
      <span className="badge">{data?.source === 'takeout' ? 'Takeout' : 'No live data yet'}</span>
      <h2>{configured ? 'Connect Google Health to see your real scores' : 'Almost there — OAuth credentials not added yet'}</h2>
      <p className="note">This dashboard never shows sample health numbers as if they were yours. {signedIn ? 'You are signed in, but no health points came back yet. Check Connection diagnostics below, then Sign out and sign in again to re-consent.' : configured ? 'Sign in with the allowed Google account, or import a Takeout ZIP below.' : 'Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and AUTH_SECRET in Vercel, add the redirect URI from the README in Google Cloud, then redeploy.'}</p>
      {msg && <p className="note"><b>{msg}</b></p>}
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

    <div className="grid">
      <section className="card span4"><div className="label">Sleep · 7-day avg</div>
        <div className="big">{fmt(stats.sleep, 1)}<span className="unit"> h</span></div>
        <p className="note">Last night {fmt(stats.sleepLast, 1)} h · target 7.5–8.5 h</p><Spark data={daily} k="sleepHours" color="#818cf8" /></section>

      <section className="card span4"><div className="label">Resting heart rate</div>
        <div className="big">{fmt(stats.rhr)}<span className="unit"> bpm</span></div>
        <p className="note">{stats.rhr && stats.rhrBase ? `${stats.rhr <= stats.rhrBase ? '▼' : '▲'} vs 28-day baseline ${fmt(stats.rhrBase)} bpm` : '7-day average'}</p>
        <Spark data={daily} k="restingHr" color="#fb7185" /></section>

      <section className="card span4"><div className="label">HRV · SpO₂</div>
        <div className="big">{fmt(stats.hrv)}<span className="unit"> ms</span></div>
        <p className="note">SpO₂ {fmt(stats.spo2, 1)}%{stats.hrv && stats.hrvBase ? ` · HRV ${stats.hrv >= stats.hrvBase ? 'above' : 'below'} baseline ${fmt(stats.hrvBase)} ms` : ''}</p>
        <Spark data={daily} k="hrv" color="#34d399" /></section>

      <section className="card span6"><div className="label">Training load</div>
        <div className="big">{fmt(stats.load7)}<span className="unit"> min this week</span></div>
        <p className="note">Chronic {fmt(stats.load28)} min/week · acute:chronic {fmt(stats.ratio, 2)} (sweet spot 0.8–1.3) · {stats.workouts7} workouts, {fmt(stats.distance7, 1)} km</p>
        <div className="progress"><i style={{ width: `${Math.min(100, stats.ratio ? stats.ratio / 1.5 * 100 : 0)}%` }} /></div></section>

      <section className="card span6"><div className="label">Road to half marathon</div>
        <div className="big">{fmt(stats.longest, 1)}<span className="unit"> / 21.1 km longest</span></div>
        <div className="progress green"><i style={{ width: `${Math.min(100, stats.longest / 21.1 * 100)}%` }} /></div>
        <p className="note">{has ? `${fmt(Math.max(0, 21.1 - stats.longest), 1)} km to go. Build the long run by ≤10% per week.` : 'Your longest workout will appear here.'}</p></section>

      <section className="card span4"><div className="label">Steps · 7-day avg</div><div className="big">{fmt(stats.steps)}</div>
        <p className="note">{stats.steps && stats.stepsPrev ? `${stats.steps >= stats.stepsPrev ? '▲' : '▼'} vs previous week (${fmt(stats.stepsPrev)})` : 'Daily movement'}</p>
        <Spark data={daily} k="steps" color="#38bdf8" /></section>

      <section className="card span4"><div className="label">Weight → 80 kg</div>
        <div className="big">{fmt(stats.weight, 1)}<span className="unit"> kg</span></div>
        <div className="progress green"><i style={{ width: `${stats.weight ? Math.max(0, Math.min(100, (95 - stats.weight) / 15 * 100)) : 0}%` }} /></div>
        <p className="note">{stats.weight ? `${fmt(Math.max(0, stats.weight - 80), 1)} kg to target.` : 'No weight records yet — log weight in Google Health/Fitbit.'}</p>
        <Spark data={daily} k="weightKg" color="#fb923c" /></section>

      <section className="card span4"><div className="label">Latest day</div>
        <div className="big small">{last?.date || '—'}</div>
        <p className="note">Steps {fmt(last?.steps)} · {fmt(last?.distanceKm, 1)} km<br />Active {fmt(last?.calories)} kcal · Sleep {fmt(last?.sleepHours, 1)} h</p></section>

      <section className="card span12"><h2>Recent workouts</h2>
        {data?.workouts?.length ? <div className="tableWrap"><table><thead><tr><th>Date</th><th>Type</th><th>Duration</th><th>Distance</th><th>Calories</th></tr></thead>
          <tbody>{[...data.workouts].slice(-12).reverse().map((w, i) => <tr key={i}><td>{w.date}</td><td>{w.type}</td><td>{w.minutes ? `${w.minutes} min` : '—'}</td><td>{w.distanceKm ? `${fmt(w.distanceKm, 1)} km` : '—'}</td><td>{fmt(w.calories)}</td></tr>)}</tbody></table></div>
          : <p className="note">No workouts loaded yet.</p>}</section>

      <section className="card span12"><h2>Import Takeout</h2>
        <p className="note">Google Takeout ZIP (Google Health / Fitbit), processed entirely in your browser — nothing uploaded.</p>
        <input type="file" accept=".zip" onChange={e => e.target.files?.[0] && importTakeout(e.target.files[0])} />
        {msg && has && <p className="note">{msg}</p>}</section>
    </div>

    {signedIn && data?.diagnostics && <section className="card diagnostics"><h2>Connection diagnostics</h2>
      <p className="note">Per data type from Google Health API (no tokens shown).</p>
      <div className="tableWrap"><table><thead><tr><th>Data type</th><th>Status</th><th>Points</th><th>Detail</th></tr></thead>
        <tbody>{data.diagnostics.map((d, i) => <tr key={i}><td>{d.type}</td><td>{d.ok ? 'OK' : 'Error'}</td><td>{d.count}</td><td>{d.error || ''}</td></tr>)}</tbody></table></div></section>}

    <p className="footer">Private dashboard. Data: {data?.source || 'not connected'}. AI coach receives only aggregate metrics (no name/email/raw records) via OpenRouter free models; rule-based fallback when unavailable. Not medical advice.</p>
  </main>;
}
