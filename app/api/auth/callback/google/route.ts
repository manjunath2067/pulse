import {NextRequest,NextResponse} from 'next/server';import {signSession} from '@/lib/session';
export async function GET(req:NextRequest){
 const code=req.nextUrl.searchParams.get('code');const state=req.nextUrl.searchParams.get('state');
 if(!code||!state||state!==req.cookies.get('pulse_state')?.value)return NextResponse.redirect(new URL('/?error=state',req.url));
 const origin=process.env.APP_URL||req.nextUrl.origin;
 const r=await fetch('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code,client_id:process.env.GOOGLE_CLIENT_ID!,client_secret:process.env.GOOGLE_CLIENT_SECRET!,redirect_uri:`${origin}/api/auth/callback/google`,grant_type:'authorization_code'})});
 if(!r.ok)return NextResponse.redirect(new URL('/?error=token',req.url));
 const t=await r.json();
 const info=await (await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:`Bearer ${t.access_token}`}})).json();
 const allowed=(process.env.ALLOWED_EMAIL||'manjunathbt2067@gmail.com').toLowerCase();
 if((info.email||'').toLowerCase()!==allowed)return NextResponse.redirect(new URL('/?error=not-allowed',req.url));
 const res=NextResponse.redirect(new URL('/',req.url));
 res.cookies.set('pulse_session',signSession({email:info.email,accessToken:t.access_token,refreshToken:t.refresh_token,expiresAt:Date.now()+(t.expires_in||3600)*1000}),{httpOnly:true,sameSite:'lax',secure:true,path:'/',maxAge:60*60*24*30});
 res.cookies.delete('pulse_state');return res;}
