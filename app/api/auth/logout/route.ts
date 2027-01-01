import {NextRequest,NextResponse} from 'next/server';export async function GET(req:NextRequest){const r=NextResponse.redirect(new URL('/',req.url));r.cookies.delete('pulse_session');return r;}
