import { NextRequest, NextResponse } from 'next/server';
import { verifySession } from '@/lib/session';
import { parseHealthAutoExport, type AppleData } from '@/lib/appleHealth';
import { dedupeWorkouts } from '@/lib/workouts';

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
// Extract a JSON value from whatever the Shortcut actually sent: raw JSON,
// text/plain, a File body (possibly multipart/form-data with the JSON in a
// file/text field), form-urlencoded values, JSON embedded in surrounding
// text, smart quotes, BOM. Returns {body} or {diag} for the error response.
function extractJson(text: string): any | undefined {
  if (!text) return undefined;
  let s = text.replace(/^﻿/, '').trim();
  const tries = [s,
    s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'")];
  for (const t of tries) { try { return JSON.parse(t); } catch { /* next */ } }
  // JSON anywhere in the body: widest {...} or [...] span.
  for (const [open, close] of [['{', '}'], ['[', ']']] as const) {
    const a = s.indexOf(open), b = s.lastIndexOf(close);
    if (a >= 0 && b > a) {
      const span = s.slice(a, b + 1);
      for (const t of [span, span.replace(/[“”]/g, '"').replace(/[‘’]/g, "'")])
        try { return JSON.parse(t); } catch { /* next */ }
    }
  }
  // Form-urlencoded: a field value may itself be the JSON.
  if (s.includes('=')) for (const pair of s.split('&')) {
    const v = pair.slice(pair.indexOf('=') + 1);
    try { const dec = decodeURIComponent(v.replace(/\+/g, ' '));
      const j = extractJson(dec); if (j !== undefined) return j; } catch { /* next */ }
  }
  return undefined;
}
async function readBody(req: NextRequest): Promise<{ body: any; diag: any }> {
  const contentType = req.headers.get('content-type') || '';
  const diag: any = { contentType: contentType || null };
  if (/multipart\/form-data/i.test(contentType)) {
    try {
      const form = await req.formData(); const fields: string[] = [];
      for (const [k, v] of form.entries()) {
        fields.push(k);
        const text = typeof v === 'string' ? v : await v.text();
        diag.bodyLength = (diag.bodyLength || 0) + text.length;
        const j = extractJson(text); if (j !== undefined) { diag.fields = fields; return { body: j, diag }; }
      }
      diag.fields = fields;
    } catch { /* fall through to text */ }
  }
  const text = await req.text().catch(() => '');
  diag.bodyLength = text.length;
  diag.bodyPreview = text.slice(0, 120);
  return { body: extractJson(text), diag };
}
export async function POST(req: NextRequest) {
  const expected = process.env.INGEST_TOKEN || '';
  if (!expected) return NextResponse.json({ error: 'ingest-not-configured',
    message: 'Set INGEST_TOKEN in Vercel env vars, then redeploy.' }, { status: 503 });
  const given = req.headers.get('x-ingest-token') || (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (given !== expected) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { body, diag } = await readBody(req);
  if (body === undefined)
    return NextResponse.json({ error: 'invalid-json',
      message: 'No JSON found in request body.', received: diag }, { status: 400 });
  try {
    const parsed = parseHealthAutoExport(body);
    if (!parsed.daily.length && !parsed.workouts.length) {
      const root = body?.data || body || {};
      return NextResponse.json({ error: 'no-recognisable-data',
        message: 'Send Health Auto Export JSON or {daily:[{date,steps,...}],workouts:[],sleep:[]}',
        received: { ...diag, keys: root && typeof root === 'object' ? Object.keys(root) : typeof root,
          dailyRaw: Array.isArray(root?.daily) ? root.daily.length : null,
          firstDailyKeys: Array.isArray(root?.daily) && root.daily[0] ? Object.keys(root.daily[0]) : null,
          firstDailyDate: Array.isArray(root?.daily) ? String(root.daily[0]?.date ?? '') : null } },
        { status: 422 });
    }
    // Merge with previously stored aggregates so daily Shortcut posts accumulate history.
    const prev = await load().catch(() => null);
    let merged = parsed;
    if (prev?.data) {
      const byDate = new Map(prev.data.daily.map(d => [d.date, { ...d }]));
      parsed.daily.forEach(d => byDate.set(d.date, { ...(byDate.get(d.date) || {}), ...d }));
      const workouts = dedupeWorkouts([
        ...prev.data.workouts.map(w => ({ ...w, source: 'apple-health' })),
        ...parsed.workouts.map(w => ({ ...w, source: 'apple-health' })),
      ]).slice(-100);
      const sMap = new Map(prev.data.sleep.map(s => [s.date, s]));
      parsed.sleep.forEach(s => sMap.set(s.date, s));
      merged = { ...parsed, daily: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-180),
        workouts, sleep: [...sMap.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-60),
        heightCm: parsed.heightCm || prev.data.heightCm };
    }
    const stored = await save(merged);
    return NextResponse.json({ ok: true,
      receivedFields: parsed.daily.flatMap(d => Object.keys(d).filter(k => k !== 'date')),
      days: merged.daily.length, workouts: merged.workouts.length,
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
