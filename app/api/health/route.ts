import {NextRequest,NextResponse} from 'next/server';import {verifySession,configured,signSession} from '@/lib/session';import {fetchHealth,refresh} from '@/lib/google';
export async function GET(req:NextRequest){
 if(!configured())return NextResponse.json({source:'setup-required',daily:[],sleep:[],workouts:[]});
 const s=verifySession(req.cookies.get('pulse_session')?.value);
 if(!s)return NextResponse.json({error:'unauthorized'},{status:401});
 try{const fresh=await refresh(s);const data=await fetchHealth(fresh);const res=NextResponse.json(data);
  if(fresh.accessToken!==s.accessToken)res.cookies.set('pulse_session',signSession(fresh),{httpOnly:true,sameSite:'lax',secure:true,path:'/',maxAge:60*60*24*30});
  return res;}catch(e){return NextResponse.json({error:'health-api-failed',message:String(e)},{status:502});}}
