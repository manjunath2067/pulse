import {NextRequest,NextResponse} from 'next/server';import crypto from 'crypto';import {SCOPES} from '@/lib/google';import {configured} from '@/lib/session';
export async function GET(req:NextRequest){if(!configured())return NextResponse.redirect(new URL('/?setup=1',req.url));
 const origin=process.env.APP_URL||req.nextUrl.origin;const state=crypto.randomBytes(16).toString('hex');
 const u=new URL('https://accounts.google.com/o/oauth2/v2/auth');
 u.search=new URLSearchParams({client_id:process.env.GOOGLE_CLIENT_ID!,redirect_uri:`${origin}/api/auth/callback/google`,response_type:'code',scope:SCOPES.join(' '),access_type:'offline',prompt:'consent',state}).toString();
 const res=NextResponse.redirect(u);res.cookies.set('pulse_state',state,{httpOnly:true,sameSite:'lax',secure:true,path:'/',maxAge:600});return res;}
