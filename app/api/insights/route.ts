import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { verifySession } from '@/lib/session';
import { cleanAggregates, ruleInsight, type Insight } from '@/lib/insights';

export const dynamic = 'force-dynamic';

// Per-day in-memory cache (per server instance): same aggregates => same insight,
// so free-model quota is spent at most a few times a day.
const cache = new Map<string, { at: number; insight: Insight }>();
const TTL = 12 * 60 * 60 * 1000;

export async function POST(req: NextRequest) {
  // AI insights spend the owner's OpenRouter key: signed-in owner only.
  const session = verifySession(req.cookies.get('pulse_session')?.value);
  const body = await req.json().catch(() => ({}));
  const agg = cleanAggregates(body?.aggregates ?? body);
  const fallback = ruleInsight(agg);
  const key = process.env.OPENROUTER_API_KEY;
  if (!session) return NextResponse.json({ ...fallback, configured: Boolean(key), note: 'Sign in for AI insights; showing rule-based insight.' });
  if (!key) return NextResponse.json({ ...fallback, configured: false, note: 'Add OPENROUTER_API_KEY in Vercel for AI insights; showing rule-based insight.' });

  const hash = crypto.createHash('sha256').update(JSON.stringify(agg)).digest('hex');
  const hit = cache.get(hash);
  if (hit && Date.now() - hit.at < TTL) return NextResponse.json({ ...hit.insight, configured: true, cached: true });

  const model = process.env.OPENROUTER_MODEL || 'openrouter/free';
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    const r = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': process.env.APP_URL || 'https://pulse-voij.vercel.app',
        'X-Title': 'Pulse Athlete Dashboard',
      },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        max_tokens: 500,
        messages: [
          {
            role: 'system',
            content:
              'You are a concise endurance coach. The runner\'s goals: (1) ONE single continuous 21.1 km half-marathon run in the first 6 months of 2027 — longestRunKm is the longest single run so far, NOT cumulative distance; ' +
              '(2) 90 km of running per calendar month — monthlyRunKm vs monthlyRunGoalKm (90), with monthlyRunRemainingKm, kmPerWeekNeeded, daysLeftInMonth, monthlyRunProjectedKm and prevMonthRunKm for context; ' +
              '(3) reach 80 kg. In summary/actions, cite monthly running progress vs 90 km and longest single run vs 21.1 km when present. ' +
              'Never advise unsafe catch-up mileage: if recovery is low or acute:chronic load is high, prioritise recovery over hitting 90 km. ' +
              'recovery/strain/sleepScore are TODAY scores (strain = today workout+steps+zones, sleep = last night, recovery = last night + latest HRV/RHR vs 28-day baselines); stepsToday/loadMinutesToday/loadMinutesYesterday/restingHrLatest/hrvLatest are today/latest values, *Avg7 fields are context only. Lead with today. ' +
              'Use ONLY the aggregate metrics given. No medical diagnosis; if something looks concerning, suggest seeing a clinician. ' +
              'Reply with ONLY valid JSON: {"headline":"<=6 words","summary":"2 sentences max, cite the numbers","actions":["3 short specific actions for today/this week"],"watchout":"one short caution or empty string"}',
          },
          { role: 'user', content: `Aggregate metrics (no identifiers): ${JSON.stringify(agg)}` },
        ],
      }),
    }).finally(() => clearTimeout(timer));
    if (!r.ok) throw new Error(`OpenRouter HTTP ${r.status}`);
    const j = await r.json();
    const text: string = j?.choices?.[0]?.message?.content || '';
    const jsonText = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
    const parsed = JSON.parse(jsonText);
    const insight: Insight = {
      headline: String(parsed.headline || fallback.headline).slice(0, 80),
      summary: String(parsed.summary || fallback.summary).slice(0, 600),
      actions: (Array.isArray(parsed.actions) ? parsed.actions : fallback.actions).slice(0, 3).map((x: unknown) => String(x).slice(0, 220)),
      watchout: parsed.watchout ? String(parsed.watchout).slice(0, 220) : undefined,
      source: 'ai',
      model: j?.model || model,
    };
    if (!insight.actions.length) insight.actions = fallback.actions;
    cache.set(hash, { at: Date.now(), insight });
    return NextResponse.json({ ...insight, configured: true });
  } catch (e) {
    console.error('OpenRouter insight failed:', String(e).slice(0, 200));
    return NextResponse.json({ ...fallback, configured: true, note: 'AI model unavailable right now; showing rule-based insight.' });
  }
}
