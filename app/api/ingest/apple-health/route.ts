import { NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/session';
import { parseHealthAutoExport, type AppleData } from '@/lib/appleHealth';

// Apple Health automatic ingest (iOS Shortcut / Health Auto Export automation).
// POST with header  x-ingest-token: <INGEST_TOKEN>  (set in Vercel env; never in chat).
// Body: Health Auto Export JSON, or aggregate JSON {daily:[{date,steps,...}],workouts:[],sleep:[]}.
// Storage: durable if Vercel KV / Upstash env present (KV_REST_API_URL + KV_REST_API_TOKEN,
// or UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN); otherwise in-memory only
// (ephemeral across redeploys/instances — dashboard also caches in browser localStorage).
type Stored = { data: AppleData; storedAt: string; persistence: 'kv' | 'memory' };
const g = globalThis as any;
const kvUrl = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const kvToken = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
async function kv(cmd: string[]): Promise<any> {
  const r = await fetch(kvUrl(), { method: 'POST', cache: 'no-store',
    headers: { Authorization: `Bearer ${kvToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd) });
  if (!r.ok) throw new Error('KV error ' + r.status);
  return (await r.json()).result;
}
async function save(data: AppleData): Promise<Stored> {
  const stored: Stored = { data, storedAt: new Date().toISOString(), persistence: kvUrl() && kvToken() ? 'kv' : 'memory' };
  if (stored.persistence === 'kv') await kv(['SET', 'pulse:apple-health', JSON.stringify(stored)]);
  else g.__pulseApple = stored;
  return stored;
}
async function load(): Promise<Stored | null> {
  if (kvUrl() && kvToken()) { const v = await kv(['GET', 'pulse:apple-health']); return v ? JSON.parse(v) : null; }
  return g.__pulseApple || null;
}
export async function POST(req: NextRequest) {
  const expected = process.env.INGEST_TOKEN || '';
  if (!expected) return NextResponse.json({ error: 'ingest-not-configured',
    message: 'Set INGEST_TOKEN in Vercel env vars, then redeploy.' }, { status: 503 });
  const given = req.headers.get('x-ingest-token') || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (given !== expected) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  let body: any;
  // Read as text first: Shortcut File body may not carry a JSON content-type.
  try { body = JSON.parse((await req.text()).trim()); }
  catch { return NextResponse.json({ error: 'invalid-json' }, { status: 400 }); }
  try {
    const parsed = parseHealthAutoExport(body);
    if (!parsed.daily.length && !parsed.workouts.length)
      return NextResponse.json({ error: 'no-recognisable-data',
        message: 'Send Health Auto Export JSON or {daily:[{date,steps,...}],workouts:[],sleep:[]}' }, { status: 422 });
    // Merge with previously stored aggregates so daily Shortcut posts accumulate history.
    const prev = await load().catch(() => null);
    let merged = parsed;
    if (prev?.data) {
      const byDate = new Map(prev.data.daily.map(d => [d.date, { ...d }]));
      parsed.daily.forEach(d => byDate.set(d.date, { ...(byDate.get(d.date) || {}), ...d }));
      const wKey = (w: any) => `${w.date}|${w.type}|${w.minutes || ''}|${w.distanceKm || ''}`;
      const wMap = new Map(prev.data.workouts.map(w => [wKey(w), w]));
      parsed.workouts.forEach(w => wMap.set(wKey(w), w));
      const sMap = new Map(prev.data.sleep.map(s => [s.date, s]));
      parsed.sleep.forEach(s => sMap.set(s.date, s));
      merged = { ...parsed, daily: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-180),
        workouts: [...wMap.values()].slice(-100), sleep: [...sMap.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-60),
        heightCm: parsed.heightCm || prev.data.heightCm };
    }
    const stored = await save(merged);
    return NextResponse.json({ ok: true, days: merged.daily.length, workouts: merged.workouts.length,
      sleepNights: merged.sleep.length, storedAt: stored.storedAt, persistence: stored.persistence,
      note: stored.persistence === 'memory'
        ? 'Stored in server memory only (ephemeral). Add Vercel KV/Upstash env vars for durable storage; dashboard also caches in your browser.'
        : 'Stored durably in KV.' });
  } catch (e) { return NextResponse.json({ error: 'ingest-failed', message: String(e) }, { status: 500 }); }
}
export async function GET(req: NextRequest) {
  const s = verifySession(req.cookies.get('pulse_session')?.value);
  if (!s) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const stored = await load().catch(() => null);
  return NextResponse.json(stored || { data: null, persistence: kvUrl() && kvToken() ? 'kv' : 'memory',
    ingestConfigured: Boolean(process.env.INGEST_TOKEN) });
}
