import crypto from 'crypto';
export type Session={email:string;accessToken:string;refreshToken?:string;expiresAt:number};
const secret=()=>process.env.AUTH_SECRET||process.env.NEXTAUTH_SECRET||'';
const b64=(b:Buffer|string)=>Buffer.from(b).toString('base64url');
export function signSession(s:Session){const p=b64(JSON.stringify(s));const sig=crypto.createHmac('sha256',secret()).update(p).digest('base64url');return `${p}.${sig}`;}
export function verifySession(v?:string):Session|null{if(!v||!secret())return null;const [p,sig]=v.split('.');if(!p||!sig)return null;const exp=crypto.createHmac('sha256',secret()).update(p).digest('base64url');try{if(!crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(exp)))return null;return JSON.parse(Buffer.from(p,'base64url').toString());}catch{return null;}}
export const configured=()=>Boolean(process.env.GOOGLE_CLIENT_ID&&process.env.GOOGLE_CLIENT_SECRET&&secret());
