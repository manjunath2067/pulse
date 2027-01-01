import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { verifySession } from '@/lib/session';
import { cleanAggregates, ruleInsight, type Insight } from '@/lib/insights';
import { fetchAiInsight, modelList, reasonNote } from '@/lib/aiCoach';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// Per-instance cache of AI successes only (12h): same aggregates => same insight,
// so free-model quota is spent at most a few times a day. Rule-based fallbacks
// are NEVER cached server-side, so a Refresh always retries the AI.
const cache = new Map<string, { at: number; insight: Insight }>();
const TTL = 12 * 60 * 60 * 1000;
const NO_STORE = { 'Cache-Control': 'no-store' };

export async function POST(req: NextRequest) {
  // AI insights spend the owner's OpenRouter key: signed-in owner only.
  const session = verifySession(req.cookies.get('pulse_session')?.value);
  const body = await req.json().catch(() => ({}));
  const agg = cleanAggregates(body?.aggregates ?? body);
  const fallback = ruleInsight(agg);
  const key = process.env.OPENROUTER_API_KEY;
  if (!session) return NextResponse.json({ ...fallback, configured: Boolean(key), reason: 'signed-out', note: 'Sign in for AI insights; showing rule-based insight.' }, { headers: NO_STORE });
  if (!key) return NextResponse.json({ ...fallback, configured: false, reason: 'not-configured', note: 'Add OPENROUTER_API_KEY in Vercel for AI insights; showing rule-based insight.' }, { headers: NO_STORE });

  const hash = crypto.createHash('sha256').update(JSON.stringify(agg)).digest('hex');
  const hit = cache.get(hash);
  if (hit && Date.now() - hit.at < TTL) return NextResponse.json({ ...hit.insight, configured: true, cached: true });

  const result = await fetchAiInsight({
    key,
    agg,
    fallback,
    models: modelList(process.env),
    appUrl: process.env.APP_URL,
  });
  if (result.ok) {
    cache.set(hash, { at: Date.now(), insight: result.insight });
    return NextResponse.json({ ...result.insight, configured: true, attempts: result.attempts });
  }
  return NextResponse.json(
    { ...fallback, configured: true, reason: result.reason, attempts: result.attempts, note: reasonNote(result.reason) },
    { headers: NO_STORE },
  );
}
