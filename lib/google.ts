import type {Session} from './session';
export const SCOPES=['openid','email','profile','https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly','https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly','https://www.googleapis.com/auth/googlehealth.sleep.readonly'];
export async function refresh(session:Session):Promise<Session>{
 if(session.expiresAt>Date.now()+60000||!session.refreshToken)return session;
 const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:process.env.GOOGLE_CLIENT_ID!,client_secret:process.env.GOOGLE_CLIENT_SECRET!,refresh_token:session.refreshToken,grant_type:'refresh_token'})});
 if(!r.ok)throw new Error('Google token refresh failed');
 const t=await r.json();return {...session,accessToken:t.access_token,expiresAt:Date.now()+(t.expires_in||3600)*1000};
}
type Point=Record<string,any>;
async function list(token:string,type:string,filter:string,pageSize=500):Promise<Point[]>{
 const u=new URL(`https://health.googleapis.com/v4/users/me/dataTypes/${type}/dataPoints`);
 u.searchParams.set('filter',filter);u.searchParams.set('pageSize',String(pageSize));
 const r=await fetch(u,{headers:{Authorization:`Bearer ${token}`},cache:'no-store'});
 if(!r.ok){console.error('Health API',type,r.status,await r.text().catch(()=>''));return [];}
 const j=await r.json();return j.dataPoints||j.data_points||[];
}
const num=(o:any,keys:string[]):number|undefined=>{for(const k of keys){const v=k.split('.').reduce((a,c)=>a?.[c],o);if(typeof v==='number')return v;if(typeof v==='string'&&!isNaN(+v))return +v;}return undefined;};
const day=(s?:string)=>s?s.slice(0,10):'';
export async function fetchHealth(sessionIn:Session){
 const session=await refresh(sessionIn);const token=session.accessToken;
 const since=new Date(Date.now()-90*864e5);const iso=since.toISOString();const date=iso.slice(0,10);
 const [steps,distance,cal,sleep,rhr,hrv,spo2,weight,exercise]=await Promise.all([
  list(token,'steps',`steps.interval.start_time >= "${iso}"`,10000),
  list(token,'distance',`distance.interval.start_time >= "${iso}"`,10000),
  list(token,'active-energy-burned',`active_energy_burned.interval.start_time >= "${iso}"`,10000),
  list(token,'sleep',`sleep.interval.end_time >= "${iso}"`,25),
  list(token,'daily-resting-heart-rate',`daily_resting_heart_rate.date >= "${date}"`),
  list(token,'daily-heart-rate-variability',`daily_heart_rate_variability.date >= "${date}"`),
  list(token,'daily-oxygen-saturation',`daily_oxygen_saturation.date >= "${date}"`),
  list(token,'weight',`weight.sample_time.physical_time >= "${iso}"`),
  list(token,'exercise',`exercise.interval.civil_start_time >= "${date}"`,25),
 ]);
 const daily=new Map<string,any>();
 const add=(d:string,k:string,v?:number)=>{if(!d||v===undefined)return;const o=daily.get(d)||{date:d};o[k]=(o[k]||0)+v;daily.set(d,o);};
 const set=(d:string,k:string,v?:number)=>{if(!d||v===undefined)return;const o=daily.get(d)||{date:d};o[k]=v;daily.set(d,o);};
 steps.forEach(p=>add(day(p.steps?.interval?.startTime||p.interval?.startTime),'steps',num(p,['steps.count','count'])));
 distance.forEach(p=>add(day(p.distance?.interval?.startTime),'distanceKm',(num(p,['distance.millimeters','distance.meters','millimeters'])||0)/(p.distance?.millimeters?1e6:1000)));
 cal.forEach(p=>add(day(p.activeEnergyBurned?.interval?.startTime),'calories',num(p,['activeEnergyBurned.kcal','activeEnergyBurned.energy.kcal','kcal'])));
 rhr.forEach(p=>set(day(p.dailyRestingHeartRate?.date||p.date),'restingHr',num(p,['dailyRestingHeartRate.beatsPerMinute','dailyRestingHeartRate.value','value'])));
 hrv.forEach(p=>set(day(p.dailyHeartRateVariability?.date||p.date),'hrv',num(p,['dailyHeartRateVariability.rmssdMillis','dailyHeartRateVariability.value','value'])));
 spo2.forEach(p=>set(day(p.dailyOxygenSaturation?.date||p.date),'spo2',num(p,['dailyOxygenSaturation.averagePercentage','dailyOxygenSaturation.value','value'])));
 weight.forEach(p=>set(day(p.weight?.sampleTime?.physicalTime),'weightKg',num(p,['weight.grams','grams'])?num(p,['weight.grams','grams'])!/1000:num(p,['weight.kilograms','kilograms'])));
 const sleeps=sleep.map(p=>{const s=p.sleep||p;const st=s.interval?.startTime,en=s.interval?.endTime;const mins=st&&en?(Date.parse(en)-Date.parse(st))/60000:undefined;return{date:day(en),start:st,end:en,minutes:mins};}).filter(s=>s.minutes);
 sleeps.forEach(s=>set(s.date,'sleepHours',(s.minutes||0)/60));
 const workouts=exercise.map(p=>{const e=p.exercise||p;const st=e.interval?.startTime||e.interval?.civilStartTime,en=e.interval?.endTime;return{date:day(st),type:e.exerciseType||e.activityType||'Workout',minutes:st&&en?Math.round((Date.parse(en)-Date.parse(st))/60000):undefined,distanceKm:num(e,['metricsSummary.distanceMillimeters'])?num(e,['metricsSummary.distanceMillimeters'])!/1e6:undefined,calories:num(e,['metricsSummary.caloriesKcal'])};});
 return{source:'google-health',generatedAt:new Date().toISOString(),daily:[...daily.values()].sort((a,b)=>a.date.localeCompare(b.date)),sleep:sleeps,workouts};
}
