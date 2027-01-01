import type { Aggregates, Insight } from './insights';

export type AiFailureReason =
  | 'auth' | 'credits' | 'rate-limit' | 'model-unavailable'
  | 'provider-error' | 'timeout' | 'invalid-response' | 'network';

export const DEFAULT_FREE_MODELS = [
  'openrouter/free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
];

/** Ordered model list: OPENROUTER_MODELS (comma list) > OPENROUTER_MODEL > defaults, de-duplicated. */
export function modelList(env: Record<string, string | undefined>): string[] {
  const fromList = (env.OPENROUTER_MODELS || '').split(',').map(s => s.trim()).filter(Boolean);
  const primary = fromList.length ? fromList : env.OPENROUTER_MODEL ? [env.OPENROUTER_MODEL.trim()] : [];
  return [...new Set([...primary, ...DEFAULT_FREE_MODELS])].slice(0, 5);
}

export function categorizeStatus(status: number): AiFailureReason {
  if (status === 401 || status === 403) return 'auth';
  if (status === 402) return 'credits';
  if (status === 429) return 'rate-limit';
  if (status === 404) return 'model-unavailable';
  return 'provider-error';
}

export function reasonNote(reason: AiFailureReason): string {
  const base = 'showing rule-based insight.';
  switch (reason) {
    case 'rate-limit': return `AI free models are rate-limited right now; ${base} Refresh in a few minutes to retry.`;
    case 'auth': return `AI key was rejected by OpenRouter (check OPENROUTER_API_KEY in Vercel); ${base}`;
    case 'credits': return `OpenRouter balance blocks free models (402); ${base}`;
    case 'model-unavailable': return `AI free models unavailable right now; ${base} Refresh to retry.`;
    case 'timeout': return `AI model timed out; ${base} Refresh to retry.`;
    case 'invalid-response': return `AI model returned an unreadable reply; ${base} Refresh to retry.`;
    case 'network': return `Could not reach OpenRouter; ${base} Refresh to retry.`;
    default: return `AI provider error right now; ${base} Refresh to retry.`;
  }
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map(p => (p && typeof p === 'object' && 'text' in p ? String((p as { text: unknown }).text ?? '') : '')).join('');
  }
  return '';
}

/** Parse a model reply into an Insight; null if it is not usable JSON. */
export function parseInsightText(text: string, fallback: Insight, model: string): Insight | null {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  let parsed: Record<string, unknown>;
  try { parsed = JSON.parse(cleaned.slice(start, end + 1)); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const actions = (Array.isArray(parsed.actions) ? parsed.actions : [])
    .slice(0, 3).map(x => String(x).slice(0, 220)).filter(Boolean);
  const headline = String(parsed.headline || '').trim();
  const summary = String(parsed.summary || '').trim();
  if (!headline && !summary && !actions.length) return null;
  return {
    headline: (headline || fallback.headline).slice(0, 80),
    summary: (summary || fallback.summary).slice(0, 600),
    actions: actions.length ? actions : fallback.actions,
    watchout: parsed.watchout ? String(parsed.watchout).slice(0, 220) : undefined,
    source: 'ai',
    model,
  };
}

const SYSTEM_PROMPT =
  'You are a concise endurance coach. The runner\'s goals: (1) improve best 5K and 10K milestone times — best5kSeconds/best10kSeconds are exact best times in seconds (estimated average-pace splits when the source run was longer), with best5kPaceSecPerKm/best10kPaceSecPerKm; seeded 2026 Strava PBs (5K 29:05, 10K 1:02:24) are the baseline until a loaded run beats them; ' +
  '(2) 90 km of running per calendar month — monthlyRunKm vs monthlyRunGoalKm (90), with monthlyRunRemainingKm, kmPerWeekNeeded, daysLeftInMonth, monthlyRunProjectedKm and prevMonthRunKm for context; ' +
  '(3) reach 80 kg. In summary/actions, cite monthly running progress vs 90 km and the 5K/10K milestone times (format seconds as m:ss or h:mm:ss) when present. ' +
  'Never advise unsafe catch-up mileage: if recovery is low or acute:chronic load is high, prioritise recovery over hitting 90 km. ' +
  'recovery/strain/sleepScore are TODAY scores (strain = today workout+steps+zones, sleep = last night + half of today nap (napHoursToday/totalSleepHoursToday given), recovery = effective sleep + latest HRV/RHR vs 28-day baselines); stepsToday is the partial total for today calendar-day total (same value shown in Today summary, Steps card and Strain), stepsYesterday is the total for yesterday, stepsAvg7/stepsPrev7 are per-day averages — never present an average as the steps for today. loadMinutesToday/loadMinutesYesterday/restingHrLatest/hrvLatest are today/latest values, *Avg7 fields are context only. Lead with today. ' +
  'Use ONLY the aggregate metrics given. No medical diagnosis; if something looks concerning, suggest seeing a clinician. ' +
  'Reply with ONLY valid JSON: {"headline":"<=6 words","summary":"2 sentences max, cite the numbers","actions":["3 short specific actions for today/this week"],"watchout":"one short caution or empty string"}';

export type AiResult =
  | { ok: true; insight: Insight; attempts: number }
  | { ok: false; reason: AiFailureReason; attempts: number };

type FetchFn = typeof fetch;

/**
 * Try each free model in order; one extra retry pass over the first two models
 * for transient failures (rate-limit/provider/timeout/bad JSON). Auth/credits
 * failures stop immediately — other models would fail the same way.
 */
export async function fetchAiInsight(opts: {
  key: string;
  agg: Aggregates;
  fallback: Insight;
  models: string[];
  appUrl?: string;
  fetchFn?: FetchFn;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<AiResult> {
  const doFetch = opts.fetchFn || fetch;
  const sleep = opts.sleep || ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const timeoutMs = opts.timeoutMs ?? 12000;
  let attempts = 0;
  let lastReason: AiFailureReason = 'provider-error';

  const attempt = async (model: string): Promise<Insight | AiFailureReason> => {
    attempts++;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await doFetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: ctrl.signal,
        headers: {
          Authorization: `Bearer ${opts.key}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': opts.appUrl || 'https://pulse-voij.vercel.app',
          'X-Title': 'Pulse Athlete Dashboard',
        },
        body: JSON.stringify({
          model,
          temperature: 0.4,
          max_tokens: 500,
          messages: [
            { role: 'system', content: SYSTEM_PROMPT },
            { role: 'user', content: `Aggregate metrics (no identifiers): ${JSON.stringify(opts.agg)}` },
          ],
        }),
      });
      if (!r.ok) return categorizeStatus(r.status);
      const j = await r.json().catch(() => null) as { choices?: { message?: { content?: unknown } }[]; model?: string; error?: unknown } | null;
      if (!j || j.error) return 'provider-error';
      const insight = parseInsightText(contentText(j.choices?.[0]?.message?.content), opts.fallback, j.model || model);
      return insight || 'invalid-response';
    } catch (e) {
      return (e as { name?: string })?.name === 'AbortError' ? 'timeout' : 'network';
    } finally {
      clearTimeout(timer);
    }
  };

  for (const model of opts.models) {
    const out = await attempt(model);
    if (typeof out !== 'string') return { ok: true, insight: out, attempts };
    lastReason = out;
    console.error(`OpenRouter insight failed: model=${model} reason=${out}`);
    if (out === 'auth' || out === 'credits') return { ok: false, reason: out, attempts };
  }

  // One retry pass (transient free-pool failures often clear in seconds).
  await sleep(900);
  for (const model of opts.models.slice(0, 2)) {
    const out = await attempt(model);
    if (typeof out !== 'string') return { ok: true, insight: out, attempts };
    lastReason = out;
    console.error(`OpenRouter insight retry failed: model=${model} reason=${out}`);
    if (out === 'auth' || out === 'credits') break;
  }
  return { ok: false, reason: lastReason, attempts };
}
