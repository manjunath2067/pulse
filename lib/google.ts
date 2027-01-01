import type {Session} from './session';
import {sleepByDate, istDateOf} from './sleep';
import {nutritionRollupDay,hydrationRollupDay} from './nutrition';
export const SCOPES=['openid','email','profile','https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly','https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly','https://www.googleapis.com/auth/googlehealth.sleep.readonly','https://www.googleapis.com/auth/googlehealth.nutrition.readonly'];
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
 // Follow nextPageToken: a single page silently truncates. Sleep was
 // fetched with pageSize 25 over a 90-day window (~90 nights + naps), so
 // the most recent sessions — including an afternoon nap — could be cut.
 const pts:Point[]=[];let pageToken:string|undefined;
 try{
  for(let page=0;page<20;page++){
   const u=new URL(`https://health.googleapis.com/v4/users/me/dataTypes/${type}/dataPoints`);
   u.searchParams.set('filter',filter);u.searchParams.set('pageSize',String(pageSize));
   if(pageToken)u.searchParams.set('pageToken',pageToken);
   const r=await fetch(u,{headers:{Authorization:`Bearer ${token}`},cache:'no-store'});
   const j=await r.json().catch(()=>({}));
   if(!r.ok){diags.push({type,ok:false,status:r.status,count:pts.length,error:errText(j,r.status)});console.error('Health API',type,r.status,JSON.stringify(j).slice(0,500));return pts;}
   pts.push(...(j.dataPoints||[]));
   pageToken=j.nextPageToken||undefined;
   if(!pageToken)break;
  }
  diags.push({type,ok:true,status:200,count:pts.length});
  return pts;
 }catch(e){diags.push({type,ok:false,count:pts.length,error:String(e)});return pts;}
}
// Discovery doc (health.googleapis.com/$discovery/rest?version=v4): dailyRollUp
// max range is 14 days (and max pageSize 14) for heart-rate, active-minutes and
// total-calories; 90 days / pageSize 90 for everything else. Requesting 90 days
// for the capped types returns HTTP 400 INVALID_ARGUMENT, so chunk those into
// consecutive 14-day windows to keep the full 90-day history.
const ROLLUP_14D=new Set(['heart-rate','active-minutes','total-calories','calories-in-heart-rate-zone']);
async function dailyRollUpWindow(token:string,type:string,start:Date,end:Date):Promise<Point[]>{
 const civil=(d:Date,endOfDay=false)=>({date:{year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate()},...(endOfDay?{time:{hours:23,minutes:59,seconds:59}}:{})});
 const r=await fetch(`https://health.googleapis.com/v4/users/me/dataTypes/${type}/dataPoints:dailyRollUp`,{method:'POST',headers:{Authorization:`Bearer ${token}`,'Content-Type':'application/json'},cache:'no-store',body:JSON.stringify({range:{start:civil(start),end:civil(end,true)},windowSizeDays:1,pageSize:ROLLUP_14D.has(type)?14:90})});
 const j=await r.json().catch(()=>({}));
 if(!r.ok)throw Object.assign(new Error(errText(j,r.status)),{status:r.status});
 return j.rollupDataPoints||[];
}
async function dailyRollUp(token:string,type:string,start:Date,end:Date):Promise<Point[]>{
 try{
  const maxDays=ROLLUP_14D.has(type)?14:90;
  const windows:[Date,Date][]=[];
  for(let s=start.getTime();s<=end.getTime();){
   const e=Math.min(end.getTime(),s+(maxDays-1)*864e5);
   windows.push([new Date(s),new Date(e)]);
   s=e+864e5;
  }
  const chunks=await Promise.all(windows.map(([s,e])=>dailyRollUpWindow(token,type,s,e)));
  const pts=chunks.flat();
  diags.push({type,ok:true,status:200,count:pts.length});
  return pts;
 }catch(e:any){diags.push({type,ok:false,status:e?.status,count:0,error:e?.message||String(e)});console.error('Health dailyRollUp',type,e?.status,e?.message);return [];}
}
const num=(o:any,keys:string[]):number|undefined=>{for(const k of keys){const v=k.split('.').reduce((a,c)=>a?.[c],o);if(typeof v==='number'&&isFinite(v))return v;if(typeof v==='string'&&v.trim()!==''&&!isNaN(+v))return +v;}return undefined;};
const day=(s:any):string=>{
 if(!s)return '';
 if(typeof s==='string')return s.slice(0,10);
 const d=s.date&&typeof s.date==='object'?s.date:s;
 if(d&&d.year)return `${d.year}-${String(d.month).padStart(2,'0')}-${String(d.day).padStart(2,'0')}`;
 return '';
};
const durMin=(v:any):number|undefined=>{ // protobuf Duration "3600s" or seconds number
 if(typeof v==='number')return v/60;
 if(typeof v==='string'){const n=parseFloat(v);return isNaN(n)?undefined:n/60;}
 return undefined;};

export async function fetchHealth(sessionIn:Session){
 diags.length=0;
 const session=await refresh(sessionIn);const token=session.accessToken;
 const now=new Date();const since=new Date(Date.now()-90*864e5);const iso=since.toISOString();const date=iso.slice(0,10);
 const R=(t:string)=>dailyRollUp(token,t,since,now);
 const L=(t:string,f:string,ps=500)=>list(token,t,f,ps);
 const [steps,distance,cal,totalCal,floors,hrRoll,activeMin,zoneMin,altitude,sedentary,
        sleep,rhr,hrv,spo2,respRate,skinTemp,vo2,weight,height,bodyFat,glucose,spo2Samples,exercise,nutrition,hydration]=await Promise.all([
  R('steps'),R('distance'),R('active-energy-burned'),R('total-calories'),R('floors'),R('heart-rate'),
  R('active-minutes'),R('active-zone-minutes'),R('altitude'),R('sedentary-period'),
  // Sleep sessions: main nights + naps are separate points; 90 days needs
  // well over 25. Page through all of them (see list()).
  L('sleep',`sleep.interval.civil_end_time >= "${date}"`,100),
  L('daily-resting-heart-rate',`daily_resting_heart_rate.date >= "${date}"`),
  L('daily-heart-rate-variability',`daily_heart_rate_variability.date >= "${date}"`),
  L('daily-oxygen-saturation',`daily_oxygen_saturation.date >= "${date}"`),
  L('daily-respiratory-rate',`daily_respiratory_rate.date >= "${date}"`),
  L('daily-sleep-temperature-derivations',`daily_sleep_temperature_derivations.date >= "${date}"`),
  L('daily-vo2-max',`daily_vo2_max.date >= "${date}"`),
  L('weight',`weight.sample_time.physical_time >= "${iso}"`),
  L('height',`height.sample_time.physical_time >= "2000-01-01T00:00:00Z"`,5),
  L('body-fat',`body_fat.sample_time.physical_time >= "${iso}"`),
  L('blood-glucose',`blood_glucose.sample_time.physical_time >= "${iso}"`),
  L('oxygen-saturation',`oxygen_saturation.sample_time.physical_time >= "${new Date(Date.now()-14*864e5).toISOString()}"`,1000),
  // Exercise: 180 days / 100 sessions so monthly running (90 km goal, 6-month
  // chart) and longest single run are not truncated by the 90-day daily window.
  L('exercise',`exercise.interval.civil_start_time >= "${new Date(Date.now()-180*864e5).toISOString().slice(0,10)}"`,100),
  // Direct Google nutrition/hydration (nutrition.readonly). 403 until the
  // owner adds the scope in Google Cloud Data Access + re-consents;
  // dailyRollUp records that in diagnostics and Apple copy fills meanwhile.
  R('nutrition-log'),R('hydration-log'),
 ]);
 const daily=new Map<string,any>();
 const set=(d:string,k:string,v?:number)=>{if(!d||v===undefined||!isFinite(v))return;const o=daily.get(d)||{date:d};o[k]=v;daily.set(d,o);};
 const rd=(p:any)=>day(p.civilStartTime);
 steps.forEach(p=>set(rd(p),'steps',num(p,['steps.countSum','steps.count'])));
 distance.forEach(p=>{const mm=num(p,['distance.millimetersSum','distance.millimeters']);set(rd(p),'distanceKm',mm!==undefined?mm/1e6:undefined);});
 cal.forEach(p=>set(rd(p),'calories',num(p,['activeEnergyBurned.kcalSum','activeEnergyBurned.kcal'])));
 totalCal.forEach(p=>set(rd(p),'totalCalories',num(p,['totalCalories.kcalSum'])));
 floors.forEach(p=>set(rd(p),'floors',num(p,['floors.countSum','floors.count'])));
 hrRoll.forEach(p=>{set(rd(p),'hrAvg',num(p,['heartRate.beatsPerMinuteAvg']));set(rd(p),'hrMin',num(p,['heartRate.beatsPerMinuteMin']));set(rd(p),'hrMax',num(p,['heartRate.beatsPerMinuteMax']));});
 activeMin.forEach(p=>{const arr=p.activeMinutes?.activeMinutesRollupByActivityLevel||[];let tot=0;const by:Record<string,number>={};
   arr.forEach((a:any)=>{const m=num(a,['activeMinutesSum'])||0;tot+=m;by[String(a.activityLevel||'').toLowerCase()]=m;});
   if(arr.length){set(rd(p),'activeMinutes',tot);set(rd(p),'activeMinLight',by['light']);set(rd(p),'activeMinModerate',by['moderate']);set(rd(p),'activeMinVigorous',by['vigorous']||by['very_active']);}});
 zoneMin.forEach(p=>{const f=num(p,['activeZoneMinutes.sumInFatBurnHeartZone'])||0,c=num(p,['activeZoneMinutes.sumInCardioHeartZone'])||0,pk=num(p,['activeZoneMinutes.sumInPeakHeartZone'])||0;
   if(f+c+pk>0){set(rd(p),'zoneMinutes',f+c+pk);set(rd(p),'zoneFatBurn',f);set(rd(p),'zoneCardio',c);set(rd(p),'zonePeak',pk);}});
 // Direct Google food/water: dailyRollUp nutrition-log + hydration-log.
 // Only positive values are set, so zero days never overwrite Apple fallback.
 nutrition.forEach(p=>{const d=nutritionRollupDay(p);if(d)Object.entries(d).forEach(([k,v])=>{if(k!=='date')set(d.date,k,v as number);});});
 hydration.forEach(p=>{const d=hydrationRollupDay(p);if(d)set(d.date,'waterMl',d.waterMl);});
 altitude.forEach(p=>{const mm=num(p,['altitude.gainMillimetersSum']);set(rd(p),'elevationGainM',mm!==undefined?mm/1000:undefined);});
 sedentary.forEach(p=>set(rd(p),'sedentaryMinutes',durMin(p.sedentaryPeriod?.durationSum)));
 rhr.forEach(p=>set(day(p.dailyRestingHeartRate?.date),'restingHr',num(p,['dailyRestingHeartRate.beatsPerMinute'])));
 hrv.forEach(p=>{const d=day(p.dailyHeartRateVariability?.date);
   set(d,'hrv',num(p,['dailyHeartRateVariability.averageHeartRateVariabilityMilliseconds','dailyHeartRateVariability.deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds']));
   set(d,'nonRemHr',num(p,['dailyHeartRateVariability.nonRemHeartRateBeatsPerMinute']));});
 spo2.forEach(p=>{const d=day(p.dailyOxygenSaturation?.date);
   set(d,'spo2',num(p,['dailyOxygenSaturation.averagePercentage']));
   set(d,'spo2Low',num(p,['dailyOxygenSaturation.lowerBoundPercentage']));});
 respRate.forEach(p=>set(day(p.dailyRespiratoryRate?.date),'respiratoryRate',num(p,['dailyRespiratoryRate.breathsPerMinute'])));
 skinTemp.forEach(p=>{const d=day(p.dailySleepTemperatureDerivations?.date);
   set(d,'skinTempC',num(p,['dailySleepTemperatureDerivations.nightlyTemperatureCelsius']));
   set(d,'skinTempBaselineC',num(p,['dailySleepTemperatureDerivations.baselineTemperatureCelsius']));});
 vo2.forEach(p=>set(day(p.dailyVo2Max?.date),'vo2Max',num(p,['dailyVo2Max.vo2Max'])));
 weight.forEach(p=>{const g=num(p,['weight.weightGrams','weight.grams']);set(day(p.weight?.sampleTime?.civilTime||p.weight?.sampleTime?.physicalTime),'weightKg',g!==undefined?g/1000:num(p,['weight.kilograms']));});
 bodyFat.forEach(p=>set(day(p.bodyFat?.sampleTime?.civilTime||p.bodyFat?.sampleTime?.physicalTime),'bodyFatPct',num(p,['bodyFat.percentage'])));
 glucose.forEach(p=>set(day(p.bloodGlucose?.sampleTime?.civilTime||p.bloodGlucose?.sampleTime?.physicalTime),'bloodGlucose',num(p,['bloodGlucose.bloodGlucoseMilligramsPerDeciliter'])));
 // SpO2 sample low per day (last 14d)
 const spo2Min=new Map<string,number>();
 spo2Samples.forEach(p=>{const d=day(p.oxygenSaturation?.sampleTime?.civilTime||p.oxygenSaturation?.sampleTime?.physicalTime);const v=num(p,['oxygenSaturation.percentage']);
   if(d&&v!==undefined)spo2Min.set(d,Math.min(spo2Min.get(d)??999,v));});
 spo2Min.forEach((v,d)=>{const o=daily.get(d);if(o&&o.spo2Low===undefined)set(d,'spo2Low',v);});
 const heightMm=height.length?num(height[height.length-1],['height.heightMillimeters']):undefined;

 const sleeps=sleep.map(p=>{const s=p.sleep||p;const st=s.interval?.startTime,en=s.interval?.endTime;
  const sum=s.summary||{};
  const mins=num(sum,['minutesAsleep'])??(st&&en?(Date.parse(en)-Date.parse(st))/60000:undefined);
  const inPeriod=num(sum,['minutesInSleepPeriod']);
  const stages:Record<string,number>={};
  (sum.stagesSummary||[]).forEach((x:any)=>{const m=num(x,['minutes']);if(m!==undefined)stages[String(x.type||'').toLowerCase()]=m;});
  return{date:day(s.interval?.civilEndTime)||istDateOf(en),start:st,end:en,minutes:mins,
   minutesAwake:num(sum,['minutesAwake']),minutesToFallAsleep:num(sum,['minutesToFallAsleep']),
   minutesInPeriod:inPeriod,efficiency:(mins&&inPeriod)?Math.round(mins/inPeriod*1000)/10:undefined,
   awakenings:(s.shortAwakenings||[]).length||undefined,
   outOfBed:(s.outOfBedSegments||[]).length||undefined,
   deepMin:stages['deep'],remMin:stages['rem'],lightMin:stages['light'],awakeMin:stages['awake']};
 }).filter(s=>s.minutes&&s.date).sort((a,b)=>String(a.end||a.start||a.date).localeCompare(String(b.end||b.start||b.date)));
 // Multiple sessions can end the same date (main night + afternoon nap):
 // daily sleepHours is the main night only; naps/total tracked separately
 // instead of one session overwriting the other. See lib/sleep.ts.
 sleepByDate(sleeps).forEach(d=>{
   if(d.mainMinutes!==undefined)set(d.date,'sleepHours',d.mainMinutes/60);
   if(d.napMinutes>0)set(d.date,'napHours',d.napMinutes/60);
   set(d.date,'totalSleepHours',d.totalMinutes/60);
   set(d.date,'sleepSessions',d.sessions);
 });

 const workouts=exercise.map(p=>{const e=p.exercise||p;const st=e.interval?.startTime,en=e.interval?.endTime;
  const durMinVal=durMin(e.activeDuration);
  const m=e.metricsSummary||{};
  const mm=num(m,['distanceMillimeters']);
  const elevMm=num(m,['elevationGainMillimeters']);
  const speedMmS=num(m,['averageSpeedMillimetersPerSecond']);
  const paceSecM=num(m,['averagePaceSecondsPerMeter']);
  const mob=m.mobilityMetrics||{};
  const strideMm=num(mob,['avgStrideLengthMillimeters']);
  return{date:day(e.interval?.civilStartTime||st),start:st,type:e.displayName||e.exerciseType||'Workout',
   minutes:durMinVal?Math.round(durMinVal):(st&&en?Math.round((Date.parse(en)-Date.parse(st))/60000):undefined),
   distanceKm:mm!==undefined?mm/1e6:undefined,calories:num(m,['caloriesKcal']),
   elevationGainM:elevMm!==undefined?Math.round(elevMm/1000):undefined,
   avgHr:num(m,['averageHeartRateBeatsPerMinute']),
   paceMinPerKm:paceSecM?Math.round(paceSecM*1000/60*100)/100:(speedMmS?Math.round(1000000/speedMmS/60*100)/100:undefined),
   steps:num(m,['steps']),activeZoneMinutes:num(m,['activeZoneMinutes']),
   runVo2Max:num(m,['runVo2Max']),
   cadence:num(mob,['avgCadenceStepsPerMinute']),
   strideLengthM:strideMm!==undefined?Math.round(strideMm/10)/100:undefined,
   hasGps:e.exerciseMetadata?.hasGps};
 }).filter(w=>w.date).sort((a,b)=>String(a.start||a.date).localeCompare(String(b.start||b.date)));

 const dailyArr=[...daily.values()].filter(d=>Object.keys(d).length>1).sort((a,b)=>a.date.localeCompare(b.date));
 return{source:'google-health',generatedAt:new Date().toISOString(),daily:dailyArr,sleep:sleeps,workouts,
   heightCm:heightMm?heightMm/10:undefined,diagnostics:[...diags]};
}
