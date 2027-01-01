import type {Session} from './session';
export const SCOPES=['openid','email','profile','https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly','https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly','https://www.googleapis.com/auth/googlehealth.sleep.readonly'];
export async function refresh(session:Session):Promise<Session>{
 if(session.expiresAt>Date.now()+60000||!session.refreshToken)return session;
 const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:process.env.GOOGLE_CLIENT_ID!,client_secret:process.env.GOOGLE_CLIENT_SECRET!,refresh_token:session.refreshToken,grant_type:'refresh_token'})});
 if(!r.ok)throw new Error('Google token refresh failed ('+r.status+') — sign out and sign in again');
 const t=await r.json();return {...session,accessToken:t.access_token,expiresAt:Date.now()+(t.expires_in||3600)*1000};
}
type Point=Record<string,any>;
export type Diag={type:string;ok:boolean;status?:number;count:number;error?:string};
const diags:Diag[]=[];
function errText(j:any,status:number){const e=j?.error;const msg=e?.message||e?.status||JSON.stringify(j||{}).slice(0,220);return `HTTP ${status}: ${msg}`;}
async function list(token:string,type:string,filter:string,pageSize=500):Promise<Point[]>{
 const u=new URL(`https://health.googleapis.com/v4/users/me/dataTypes/${type}/dataPoints`);
 u.searchParams.set('filter',filter);u.searchParams.set('pageSize',String(pageSize));
 try{
  const r=await fetch(u,{headers:{Authorization:`Bearer ${token}`},cache:'no-store'});
  const j=await r.json().catch(()=>({}));
  if(!r.ok){diags.push({type,ok:false,status:r.status,count:0,error:errText(j,r.status)});console.error('Health API',type,r.status,JSON.stringify(j).slice(0,500));return [];}
  const pts=j.dataPoints||[];
  diags.push({type,ok:true,status:r.status,count:pts.length});
  return pts;
 }catch(e){diags.push({type,ok:false,count:0,error:String(e)});return [];}
}
async function dailyRollUp(token:string,type:string,start:Date,end:Date):Promise<Point[]>{
 const civil=(d:Date,endOfDay=false)=>({date:{year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate()},...(endOfDay?{time:{hours:23,minutes:59,seconds:59}}:{})});
 try{
  const r=await fetch(`https://health.googleapis.com/v4/users/me/dataTypes/${type}/dataPoints:dailyRollUp`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({range:{start:civil(start),end:civil(end,true)},windowSizeDays:1,pageSize:200})});
  const j=await r.json().catch(()=>({}));
  if(!r.ok){diags.push({type,ok:false,status:r.status,count:0,error:errText(j,r.status)});console.error('Health dailyRollUp',type,r.status,JSON.stringify(j).slice(0,500));return [];}
  const pts=j.rollupDataPoints||[];
  diags.push({type,ok:true,status:r.status,count:pts.length});
  return pts;
 }catch(e){diags.push({type,ok:false,count:0,error:String(e)});return [];}
}
const num=(o:any,keys:string[]):number|undefined=>{for(const k of keys){const v=k.split('.').reduce((a,c)=>a?.[c],o);if(typeof v==='number'&&isFinite(v))return v;if(typeof v==='string'&&v.trim()!==''&&!isNaN(+v))return +v;}return undefined;};
// Date fields arrive as {year,month,day} objects; civil times as {date:{...},time:{...}}; timestamps as ISO strings.
const day=(s:any):string=>{
 if(!s)return '';
 if(typeof s==='string')return s.slice(0,10);
 const d=s.date&&typeof s.date==='object'?s.date:s;
 if(d&&d.year)return `${d.year}-${String(d.month).padStart(2,'0')}-${String(d.day).padStart(2,'0')}`;
 return '';
};
export async function fetchHealth(sessionIn:Session){
 diags.length=0;
 const session=await refresh(sessionIn);const token=session.accessToken;
 const now=new Date();const since=new Date(Date.now()-90*864e5);const iso=since.toISOString();const date=iso.slice(0,10);
 const [steps,distance,cal,sleep,rhr,hrv,spo2,weight,exercise]=await Promise.all([
  dailyRollUp(token,'steps',since,now),
  dailyRollUp(token,'distance',since,now),
  dailyRollUp(token,'active-energy-burned',since,now),
  list(token,'sleep',`sleep.interval.civil_end_time >= "${date}"`,25),
  list(token,'daily-resting-heart-rate',`daily_resting_heart_rate.date >= "${date}"`),
  list(token,'daily-heart-rate-variability',`daily_heart_rate_variability.date >= "${date}"`),
  list(token,'daily-oxygen-saturation',`daily_oxygen_saturation.date >= "${date}"`),
  list(token,'weight',`weight.sample_time.physical_time >= "${iso}"`),
  list(token,'exercise',`exercise.interval.civil_start_time >= "${date}"`,25),
 ]);
 const daily=new Map<string,any>();
 const add=(d:string,k:string,v?:number)=>{if(!d||v===undefined)return;const o=daily.get(d)||{date:d};o[k]=(o[k]||0)+v;daily.set(d,o);};
 const set=(d:string,k:string,v?:number)=>{if(!d||v===undefined)return;const o=daily.get(d)||{date:d};o[k]=v;daily.set(d,o);};
 steps.forEach(p=>set(day(p.civilStartTime),'steps',num(p,['steps.countSum','steps.count'])));
 distance.forEach(p=>{const mm=num(p,['distance.millimetersSum','distance.millimeters']);set(day(p.civilStartTime),'distanceKm',mm!==undefined?mm/1e6:undefined);});
 cal.forEach(p=>set(day(p.civilStartTime),'calories',num(p,['activeEnergyBurned.kcalSum','activeEnergyBurned.kcal'])));
 rhr.forEach(p=>set(day(p.dailyRestingHeartRate?.date),'restingHr',num(p,['dailyRestingHeartRate.beatsPerMinute'])));
 hrv.forEach(p=>set(day(p.dailyHeartRateVariability?.date),'hrv',num(p,['dailyHeartRateVariability.averageHeartRateVariabilityMilliseconds','dailyHeartRateVariability.deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds'])));
 spo2.forEach(p=>set(day(p.dailyOxygenSaturation?.date),'spo2',num(p,['dailyOxygenSaturation.averagePercentage'])));
 weight.forEach(p=>{const g=num(p,['weight.weightGrams','weight.grams']);set(day(p.weight?.sampleTime?.civilTime||p.weight?.sampleTime?.physicalTime),'weightKg',g!==undefined?g/1000:num(p,['weight.kilograms']));});
 const sleeps=sleep.map(p=>{const s=p.sleep||p;const st=s.interval?.startTime,en=s.interval?.endTime;
  const mins=num(s,['summary.minutesAsleep'])??(st&&en?(Date.parse(en)-Date.parse(st))/60000:undefined);
  return{date:day(s.interval?.civilEndTime||en),start:st,end:en,minutes:mins};}).filter(s=>s.minutes&&s.date);
 sleeps.forEach(s=>set(s.date,'sleepHours',(s.minutes||0)/60));
 const workouts=exercise.map(p=>{const e=p.exercise||p;const st=e.interval?.startTime,en=e.interval?.endTime;
  const dur=num(e,['activeDuration'])??(typeof e.activeDuration==='string'?parseFloat(e.activeDuration):undefined);
  const mm=num(e,['metricsSummary.distanceMillimeters']);
  return{date:day(e.interval?.civilStartTime||st),type:e.displayName||e.exerciseType||'Workout',
   minutes:dur?Math.round(dur/60):(st&&en?Math.round((Date.parse(en)-Date.parse(st))/60000):undefined),
   distanceKm:mm!==undefined?mm/1e6:undefined,calories:num(e,['metricsSummary.caloriesKcal'])};}).filter(w=>w.date);
 const dailyArr=[...daily.values()].filter(d=>Object.keys(d).length>1).sort((a,b)=>a.date.localeCompare(b.date));
 return{source:'google-health',generatedAt:new Date().toISOString(),daily:dailyArr,sleep:sleeps,workouts,diagnostics:[...diags]};
}
