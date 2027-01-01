'use client';
import { useEffect, useMemo, useState } from 'react';
import JSZip from 'jszip';

type Day = { date: string; steps?: number; distanceKm?: number; calories?: number; restingHr?: number; hrv?: number; spo2?: number; weightKg?: number; sleepHours?: number };
type Workout = { date: string; type: string; minutes?: number; distanceKm?: number; calories?: number };
type Diag={type:string;ok:boolean;status?:number;count:number;error?:string};
type Data = { source: string; daily: Day[]; workouts: Workout[]; sleep?: unknown[]; diagnostics?: Diag[]; error?: string; message?: string };
const avg = (a: (number|undefined)[]) => { const v=a.filter((x):x is number=>typeof x==='number'&&x>0); return v.length? v.reduce((s,x)=>s+x,0)/v.length : undefined; };
const fmt=(v?:number,d=0)=>v===undefined?'—':v.toLocaleString('en-IN',{maximumFractionDigits:d,minimumFractionDigits:d});

function Bars({data,k,orange}:{data:Day[];k:keyof Day;orange?:boolean}){
  const vals=data.slice(-28); const max=Math.max(...vals.map(d=>Number(d[k]||0)),1);
  return <div className="bars" aria-label={`${String(k)} trend`}>{vals.map(d=><div key={d.date} title={`${d.date}: ${d[k]??'—'}`} className={`bar ${orange?'orange':''}`} style={{height:`${Math.max(4,Number(d[k]||0)/max*100)}%`}}/>)}</div>;
}

export default function Dashboard({configured,signedIn}:{configured:boolean;signedIn:boolean}){
  const [data,setData]=useState<Data|null>(null); const [msg,setMsg]=useState('');
  useEffect(()=>{ if(signedIn){ fetch('/api/health').then(async r=>{const j=await r.json().catch(()=>({})); if(!r.ok) setMsg('Health API error: '+(j.message||j.error||r.status)+' — try Sign out, then sign in again.'); setData(j);}).catch(()=>setMsg('Could not load Google Health data.')); } },[signedIn]);
  const daily=data?.daily||[]; const last=daily[daily.length-1];
  const stats=useMemo(()=>{
    const last7=daily.slice(-7), prev7=daily.slice(-14,-7);
    const sleep=avg(last7.map(d=>d.sleepHours)); const rhr=avg(last7.map(d=>d.restingHr)); const hrv=avg(last7.map(d=>d.hrv));
    const load7=(data?.workouts||[]).filter(w=>Date.now()-Date.parse(w.date)<7*864e5).reduce((s,w)=>s+(w.minutes||0),0);
    const load28=(data?.workouts||[]).filter(w=>Date.now()-Date.parse(w.date)<28*864e5).reduce((s,w)=>s+(w.minutes||0),0)/4;
    let readiness=70; if(sleep) readiness+=Math.max(-18,Math.min(15,(sleep-7)*10)); if(rhr&&rhr>74)readiness-=8; if(load28&&load7/load28>1.5)readiness-=10;
    readiness=Math.max(5,Math.min(98,Math.round(readiness)));
    const longest=Math.max(0,...(data?.workouts||[]).map(w=>w.distanceKm||0));
    const weight=[...daily].reverse().find(d=>d.weightKg)?.weightKg;
    return {sleep,rhr,hrv,spo2:avg(last7.map(d=>d.spo2)),steps:avg(last7.map(d=>d.steps)),stepsPrev:avg(prev7.map(d=>d.steps)),load7,load28,readiness,longest,weight};
  },[data,daily]);

  async function importTakeout(file:File){
    setMsg('Reading Takeout ZIP in your browser…');
    try{
      const zip=await JSZip.loadAsync(file); const byDay=new Map<string,Day>(); const workouts:Workout[]=[];
      const get=(date:string)=>{const o=byDay.get(date)||{date};byDay.set(date,o);return o;};
      for(const entry of Object.values(zip.files)){
        if(entry.dir||!/\.(json|csv)$/i.test(entry.name))continue;
        const text=await entry.async('text'); const lower=entry.name.toLowerCase();
        if(lower.endsWith('.json')){ try{ const j=JSON.parse(text); const arr=Array.isArray(j)?j:(j.dataPoints||j.activities||[]);
          for(const p of arr){ const date=String(p.date||p.startTime||p.start_time||p.interval?.startTime||'').slice(0,10); if(!/^\d{4}-/.test(date))continue; const d=get(date);
            if(lower.includes('step'))d.steps=(d.steps||0)+(p.count||p.steps||p.value||0);
            if(lower.includes('weight'))d.weightKg=p.kilograms||(p.grams?p.grams/1000:undefined)||d.weightKg;
            if(lower.includes('sleep'))d.sleepHours=p.hours||(p.minutes?p.minutes/60:d.sleepHours);
            if(lower.includes('exercise')||lower.includes('activit'))workouts.push({date,type:p.exerciseType||p.activityType||'Workout',minutes:p.minutes,distanceKm:p.distanceKm});
          } }catch{} }
      }
      const imported={source:'takeout',daily:[...byDay.values()].sort((a,b)=>a.date.localeCompare(b.date)),workouts};
      if(!imported.daily.length){setMsg('No recognisable daily health records found in that ZIP. Try a Google Takeout export including Google Health / Fitbit.');return;}
      setData(imported); setMsg(`Imported ${imported.daily.length} days from Takeout. Nothing was uploaded.`);
    }catch{setMsg('That ZIP could not be read.');}
  }

  const has=daily.length>0;
  return <main className="wrap">
    <div className="hero"><div><div className="eyebrow">Pulse · Private athlete dashboard</div><h1>Train smart.<br/>Recover smarter.</h1>
    <p className="sub">Readiness, training load, sleep, heart metrics, weight and your road to a half marathon — from Google Health, with a Takeout importer as fallback.</p></div>
    <div style={{display:'flex',gap:10,flexWrap:'wrap'}}>
      {signedIn?<><a className="btn ghost" href="/">Refresh</a><a className="btn ghost" href="/api/auth/logout">Sign out</a></>
      :configured?<a className="btn" href="/api/auth/login">Sign in with Google</a>
      :<span className="badge">Setup required — add Google OAuth env vars in Vercel</span>}
    </div></div>

    {!has&&<section className="card" style={{marginBottom:16}}><span className="badge">{data?.source==='takeout'?'Takeout':'No live data yet'}</span>
      <h2 style={{margin:'12px 0 8px'}}>{configured?'Connect Google Health to see your real insights':'Almost there — OAuth credentials not added yet'}</h2>
      <p className="note">This dashboard never shows sample health numbers as if they were yours. {signedIn?'You are signed in, but no health points came back yet. Check Connection diagnostics below, then Sign out and sign in again to re-consent to health scopes.':configured?'Sign in with the allowed Google account, or import a Takeout ZIP below.':'Add GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and AUTH_SECRET in Vercel, add the redirect URI from the README in Google Cloud, then redeploy. Meanwhile, the Takeout importer works right now.'}</p>
      {msg&&<p className="note"><b>{msg}</b></p>}</section>}

    <div className="grid">
      <section className="card span4"><div className="label">Recovery readiness</div>
        <div className="ring" style={{'--p':has?stats.readiness:0} as React.CSSProperties}><div><div><b>{has?stats.readiness:'—'}</b><div className="note">/ 100</div></div></div></div>
        <p className="note">{has?(stats.readiness>=80?'Green light — quality session is on.':stats.readiness>=60?'Moderate — train, but keep it controlled.':'Low — prioritise sleep and easy movement today.'):'Waiting for your data.'}</p></section>

      <section className="card span4"><div className="label">Sleep · 7-day avg</div><div className="big">{fmt(stats.sleep,1)}<span className="unit"> h</span></div>
        <p className="note">Target 7.5–8.5 h for half-marathon build.</p><Bars data={daily} k="sleepHours"/></section>

      <section className="card span4"><div className="label">Heart · 7-day avg</div>
        <div className="big">{fmt(stats.rhr)}<span className="unit"> bpm resting</span></div>
        <p className="note">HRV {fmt(stats.hrv)} ms · SpO₂ {fmt(stats.spo2,1)}%<br/>Falling resting HR + stable HRV = fitness improving.</p>
        <Bars data={daily} k="restingHr" orange/></section>

      <section className="card span6"><div className="label">Training load</div>
        <div className="big">{fmt(stats.load7)}<span className="unit"> min this week</span></div>
        <p className="note">Chronic (4-week avg) {fmt(stats.load28)} min/week. Acute:chronic {stats.load28?fmt(stats.load7/stats.load28,2):'—'} — sweet spot roughly 0.8–1.3.</p>
        <div className="progress"><i style={{width:`${Math.min(100,stats.load28?stats.load7/stats.load28/1.5*100:0)}%`}}/></div></section>

      <section className="card span6"><div className="label">Road to half marathon</div>
        <div className="big">{fmt(stats.longest,1)}<span className="unit"> / 21.1 km longest</span></div>
        <div className="progress"><i style={{width:`${Math.min(100,stats.longest/21.1*100)}%`}}/></div>
        <p className="note">{has?`${fmt(Math.max(0,21.1-stats.longest),1)} km to go. Build long run by ≤10% per week.`:'Your longest workout will appear here.'}</p></section>

      <section className="card span4"><div className="label">Steps · 7-day avg</div><div className="big">{fmt(stats.steps)}</div>
        <p className="note">{stats.steps&&stats.stepsPrev?`${stats.steps>=stats.stepsPrev?'▲':'▼'} vs previous week (${fmt(stats.stepsPrev)})`:'Daily movement trend'}</p><Bars data={daily} k="steps"/></section>

      <section className="card span4"><div className="label">Weight → 80 kg</div><div className="big">{fmt(stats.weight,1)}<span className="unit"> kg</span></div>
        <div className="progress"><i style={{width:`${stats.weight?Math.max(0,Math.min(100,(95-stats.weight)/(95-80)*100)):0}%`}}/></div>
        <p className="note">{stats.weight?`${fmt(Math.max(0,stats.weight-80),1)} kg to target.`:'No weight records yet — log weight in Google Health/Fitbit.'}</p><Bars data={daily} k="weightKg" orange/></section>

      <section className="card span4"><div className="label">Latest day</div><div className="big" style={{fontSize:30}}>{last?.date||'—'}</div>
        <p className="note">Steps {fmt(last?.steps)} · Distance {fmt(last?.distanceKm,1)} km<br/>Active calories {fmt(last?.calories)} kcal · Sleep {fmt(last?.sleepHours,1)} h</p></section>

      <section className="card span8"><h2>Coach insights</h2>
        {has?<>
          <div className="insight"><b>Sleep:</b> {stats.sleep&&stats.sleep<7?'Below 7 h average — this is your biggest recovery lever. Aim lights-out 30 min earlier.':'Sleep base looks solid. Protect the routine on long-run days.'}</div>
          <div className="insight"><b>Load:</b> {stats.load28&&stats.load7/stats.load28>1.4?'Load spiked this week — insert an easy/recovery day before the next hard session.':'Load progression looks controlled. Consistency beats hero weeks.'}</div>
          <div className="insight"><b>Half marathon:</b> Longest {fmt(stats.longest,1)} km. {stats.longest>=16?'You are in striking distance — practise race fueling on long runs.':'Keep one weekly long run and grow it gradually toward 18–19 km before race day.'}</div>
        </>:<p className="note">Insights appear once real data is connected — rule-based, transparent, no black box.</p>}
      </section>

      <section className="card span4"><h2>Import Takeout</h2><p className="note">Google Takeout ZIP (Google Health / Fitbit). Processed entirely in your browser — nothing uploaded.</p>
        <input type="file" accept=".zip" onChange={e=>e.target.files?.[0]&&importTakeout(e.target.files[0])}/>
        {msg&&has&&<p className="note">{msg}</p>}</section>

      <section className="card span12"><h2>Recent workouts</h2>
        {data?.workouts?.length?<table><thead><tr><th>Date</th><th>Type</th><th>Duration</th><th>Distance</th><th>Calories</th></tr></thead>
        <tbody>{[...data.workouts].slice(-12).reverse().map((w,i)=><tr key={i}><td>{w.date}</td><td>{w.type}</td><td>{w.minutes?`${w.minutes} min`:'—'}</td><td>{w.distanceKm?`${fmt(w.distanceKm,1)} km`:'—'}</td><td>{fmt(w.calories)}</td></tr>)}</tbody></table>
        :<p className="note">No workouts loaded yet.</p>}</section>
    </div>
    {signedIn&&data?.diagnostics&&<section className="card span12" style={{marginTop:16}}><h2>Connection diagnostics</h2>
      <p className="note">Per data type from Google Health API (no tokens shown). If a type shows an error, sign out and sign in again to re-consent.</p>
      <table><thead><tr><th>Data type</th><th>Status</th><th>Points</th><th>Detail</th></tr></thead>
      <tbody>{data.diagnostics.map((d,i)=><tr key={i}><td>{d.type}</td><td>{d.ok?'OK':'Error'}</td><td>{d.count}</td><td>{d.error||''}</td></tr>)}</tbody></table></section>}
    <p className="footer">Private dashboard for Manjunath. Data source: {data?.source||'not connected'}. Google Health API scopes are read-only; only the allowed email can sign in.</p>
  </main>;
}
