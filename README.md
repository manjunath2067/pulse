# Pulse v2 — Athlete Dashboard

Private Next.js athlete dashboard for Manjunath: recovery readiness, training load,
sleep, resting HR / HRV / SpO₂, steps & calories trends, weight toward 80 kg,
running goals, workouts and AI/rule-based coach insights.

**Live:** https://pulse-voij.vercel.app (private — only the owner can sign in)

## Screenshots

> All screenshots below use **demo data** generated for illustration — no real
> health data is published in this repo. The live dashboard only ever shows
> the signed-in owner's own Google Health + Apple Health data.

![Pulse home on desktop — Strain / Recovery / Sleep rings (demo data)](docs/screenshots/00-desktop-home.svg)

### Home

| Home (dark) | Home (light) | Latest workout | AI Coach |
|---|---|---|---|
| <img src="docs/screenshots/01-home.svg" width="200" alt="Pulse home, dark theme, demo data"> | <img src="docs/screenshots/20-home-light.svg" width="200" alt="Pulse home, light theme, demo data"> | <img src="docs/screenshots/02-latest-workout.svg" width="200" alt="Latest workout card, demo data"> | <img src="docs/screenshots/03-ai-coach.svg" width="200" alt="AI Coach card, demo data"> |
| Strain / Recovery / Sleep rings for today | Same home, light theme | Distance, duration, pace, avg HR | Daily brief, actions, watchout |

### Fitness

| Today summary | Training load | Milestones | Monthly running |
|---|---|---|---|
| <img src="docs/screenshots/04-today-summary.svg" width="200" alt="Today summary, demo data"> | <img src="docs/screenshots/05-training-load.svg" width="200" alt="Training load, demo data"> | <img src="docs/screenshots/06-milestones.svg" width="200" alt="Best 5K and 10K milestones, demo data"> | <img src="docs/screenshots/07-monthly-running.svg" width="200" alt="Monthly running 90 km goal, demo data"> |
| Steps, calories, floors, active minutes, HR, sleep | Acute:chronic load + HR zones | Best 5K / 10K exact times | 90 km/month goal, last 6 months |

| Steps | Distance | Calories | Recent workouts |
|---|---|---|---|
| <img src="docs/screenshots/08-steps.svg" width="200" alt="Steps today, demo data"> | <img src="docs/screenshots/09-distance.svg" width="200" alt="Distance trend, demo data"> | <img src="docs/screenshots/10-calories.svg" width="200" alt="Calories today, demo data"> | <img src="docs/screenshots/11-recent-workouts.svg" width="200" alt="Recent workouts, demo data"> |
| Today first, 7-day avg as context | 7-day avg + 28-day total | Active + total burn | Latest 5, deduped across sources |

| Records & totals |
|---|
| <img src="docs/screenshots/12-records.svg" width="260" alt="Records and totals, demo data"> |
| Longest run, best pace, most steps, 28-day totals |

### Biology

| Sleep detail | Heart detail | Weight | Nutrition |
|---|---|---|---|
| <img src="docs/screenshots/13-sleep.svg" width="200" alt="Sleep detail with stages and nap, demo data"> | <img src="docs/screenshots/14-heart.svg" width="200" alt="Heart detail HRV SpO2, demo data"> | <img src="docs/screenshots/15-weight.svg" width="200" alt="Weight toward 80 kg, demo data"> | <img src="docs/screenshots/16-nutrition.svg" width="200" alt="Nutrition macros, demo data"> |
| Night + nap, stages, efficiency | Resting HR, HRV, SpO₂, respiratory, VO₂ max | Trend toward 80 kg goal | Macro donut + protein/carbs/fat |

| Hydration | Walking metrics | Connection diagnostics |
|---|---|---|
| <img src="docs/screenshots/17-hydration.svg" width="200" alt="Hydration glasses, demo data"> | <img src="docs/screenshots/18-walking.svg" width="200" alt="Walking metrics, demo data"> | <img src="docs/screenshots/19-diagnostics.svg" width="200" alt="Connection diagnostics, demo data"> |
| 8-glass visual toward ~3 L guide | Speed, step length, asymmetry | Per-data-type sync status |

## Running goals (updated 2027-01-01)
- **Milestones: best 5K and best 10K exact timings** (more distances can be
  added later) — seeded with the owner's 2026 Strava PBs (5K 29:05,
  10K 1:02:24, labelled "2026 · Strava PB"); a computed best from deduped
  run workouts in the loaded window (Google exercise fetch covers 180 days /
  100 sessions, plus Apple workouts) replaces a seeded PB only when strictly
  faster. A run covering ≥98% of the target qualifies; its average pace
  × target distance gives the milestone time, so exact-distance runs use
  their actual duration and longer runs contribute a labelled estimated
  split. See `lib/milestones.ts`.
- **90 km of running per calendar month** — dashboard shows current-month
  progress vs 90 km (remaining, km/week needed, pace projection after day 7)
  and a last-6-months bar chart. Run-type workouts only, IST calendar months,
  merged/deduped across Google Health + Apple Health.
- Both goals are passed to the AI coach (aggregate monthly km vs 90, best
  5K/10K seconds and pace) and the rule-based fallback.

> Note: this replaces the Nov 2026 Python/FastAPI + static Pulse code in this repo
> (history preserved in git). Deployed on Vercel from this repository.

## Data sources
1. **Google Health API** (`https://health.googleapis.com/v4`) via Google OAuth 2.0,
   read-only scopes:
   - `googlehealth.activity_and_fitness.readonly`
   - `googlehealth.health_metrics_and_measurements.readonly`
   - `googlehealth.sleep.readonly`
   - `googlehealth.nutrition.readonly` (food/water direct; added 2027-01-01)
2. **Food/water direct from Google Health** via `nutrition.readonly`
   dailyRollUp of `nutrition-log`/`hydration-log` (kcal, protein, carbs,
   fat, fiber, sugar, water ml). Earlier 403 was missing consent, not a
   missing scope — the scope exists. Owner must add it in Google Cloud →
   Data Access if absent, then sign out/in to grant. The Apple Health copy
   (Pulse Sync v6 Shortcut) remains fallback for days Google returns
   nothing and supplies walking metrics. No ZIP import UI.

Only the email in `ALLOWED_EMAIL` may sign in. No sample health data is ever
shown as real — without credentials the app shows a setup/empty state.

## Setup (one-time)
1. Google Cloud Console → project → enable **Google Health API**.
2. OAuth consent screen: External; add the four scopes above (Data Access); add yourself as test user.
3. Credentials → OAuth client ID → Web application. Add this **authorised redirect URI**
   (replace with your actual Vercel domain):
   ```
   https://pulse-voij.vercel.app/api/auth/callback/google
   ```
   Also add `http://localhost:3000/api/auth/callback/google` for local dev.
4. In Vercel → Project → Settings → Environment Variables, set:
   ```
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   AUTH_SECRET=<openssl rand -base64 32>
   ALLOWED_EMAIL=manjunathbt2067@gmail.com
   APP_URL=https://pulse-voij.vercel.app
   ```
5. Redeploy. Open the site → **Sign in with Google**.

Note: while the OAuth app is in Testing mode, refresh tokens can expire after
7 days — publish the consent screen to production (still unverified, ≤100 users)
for a durable personal dashboard.

## Local dev
```bash
cp .env.example .env.local   # fill values
npm install
npm run dev
```

## Privacy
Health data is fetched server-side with your OAuth token, stored only in a
signed httpOnly session cookie, and never committed to this repo. Secrets live
only in Vercel env vars — never commit `.env*` files.

## AI coach (OpenRouter, optional)
Add `OPENROUTER_API_KEY` in Vercel → pulse-voij → Settings → Environment
Variables (Production), then redeploy. The server calls OpenRouter with
**aggregate metrics only** — no name, email or raw records. It tries free
models in order (`openrouter/free` router, then Gemma 4 31B/26B `:free`, then
Nemotron 3 Ultra `:free`; override the head of the list with `OPENROUTER_MODEL`
or the whole list with comma-separated `OPENROUTER_MODELS`), with one retry
pass for transient failures — free pools commonly return 429 when the upstream
provider is full, even under your own quota (20 req/min, 50 req/day free).
Only AI successes are cached (12h, server + browser); a rule-based fallback is
never cached, so Refresh always retries the AI, and the coach card names the
failure reason (rate-limit / auth / timeout / …). Only the signed-in owner can
trigger AI calls.

## Design
Bevel-inspired premium UI: dark-first glass cards, Recovery / Strain / Sleep
score rings, smooth trend sparklines, light-theme toggle. Scores are computed
transparently from sleep, HRV/RHR vs 28-day baseline and training load.
Home, Fitness and Biology cards share one premium system: SVG icon-tile
headers with accent glow + context chips, soft tiles, gauges, mini sparklines
and progress bars (sleep stage bar, macro donut, hydration glasses, monthly
running chart, workout rows). Recent workouts shows the latest 5.

## Auto-refresh
While the dashboard is open and signed in, Google Health + Apple ingest data
refetch automatically every 30 minutes. Returning to the tab refreshes
immediately if data is more than 5 minutes stale; a hidden tab never polls.
The header shows last-updated time and the next-refresh countdown, and manual
Refresh resets the timer. There is no background polling when the page is
closed: that would need a server cron with a durably stored Google refresh
token (Vercel KV) plus a scheduler, and data would still only be as fresh as
Fitbit/Google sync.

## How scores work (exact formulas)

Scores are **today-first** (owner request 2027-01-01): primary inputs are
today / last night / latest readings; 28-day baselines and 7-day averages are
context only. The dashboard's "How your scores work" panel shows today's
actual inputs per term. Rings are labelled Strain · Today, Recovery · Today,
Sleep · Last night.

- **Effective sleep** = min(8, sleepLastNightH + min(napHoursToday, 3) × 0.5).
  Main night and naps are separate Google Health sleep sessions and can end
  the same date; both are kept (daily `sleepHours` = main night,
  `napHours`/`totalSleepHours` alongside). Displayed total sleep
  (night + nap) is uncapped; only the score credit is capped — the first
  3 h of nap counts, at half value, and effective sleep caps at 8 h.
- **Recovery today %** = clamp(65
  + clamp((effectiveSleepH − 7.2) × 14, −25, +18)
  + clamp((hrvLatest / hrvBaseline28 − 1) × 60, −12, +12)
  + clamp((rhrBaseline28 − rhrLatest) × 2, −12, +8)
  − 10 if acute:chronic training-load ratio > 1.4
  − 5 if yesterday's workout ≥ 90 min, 5, 99)
- **Strain today %** = clamp(workoutPoints + stepPoints + zonePoints, 0, 100),
  where workoutPoints = min(todayWorkoutMinutes / 90, 1) × 55,
  stepPoints = min(stepsToday / 12000, 1) × 30,
  zonePoints = min(zoneMinutesToday / 60, 1) × 15.
  Typical-day context (chronic minutes/day, stepsAvg7) is shown alongside.
  Steps displays are unified via `stepsSummary` (`lib/dailyMerge.ts`):
  Today summary, Steps card, Strain and AI aggregates all show the same
  merged today value (exact IST date, Google-wins, Apple fallback; never
  yesterday relabelled, never sources summed). The 7-day average and
  yesterday are shown only as explicitly labelled context — the Steps
  card previously led with the 7-day average (~9,000) while Today/Strain
  showed today's partial total (~8,000).
- **Sleep %** = clamp(effectiveSleepH / 8 × 100
  − stdev(last 7 main nights) × 4, 0, 100). Consistency is a small factor only.
  The Biology Sleep card's big value is total sleep (night + nap, uncapped)
  with the split shown prominently; with no nap it is the main night.

These are transparent estimates, not Bevel's proprietary algorithms and not
medical advice. Bevel's numbers will differ because its models, baselines and
inputs (e.g. intraday HR) differ.

## Data types fetched

Daily rollups: steps, distance, active-energy-burned, total-calories, floors,
heart-rate (avg/min/max), active-minutes, active-zone-minutes, altitude,
sedentary-period. (heart-rate/active-minutes/total-calories dailyRollUp is
capped at 14-day ranges by Google — fetched in 14-day chunks. nutrition-log/
hydration-log dailyRollUp fetched direct under nutrition.readonly; 403 in
diagnostics until owner adds scope + re-consents, Apple copy fills meanwhile.) Daily summaries: resting HR, HRV,
SpO2, respiratory rate, sleep temperature derivations, VO2 max. Samples:
weight, height, body-fat, blood-glucose, oxygen-saturation. Sessions: sleep
(stages/efficiency/awakenings), exercise (kcal, distance, elevation, pace,
avg HR, cadence/stride when present). Each type is reported in the on-page
Connection diagnostics; a type returning 0 points or an error never breaks
the rest.

## Apple Health copy (automatic — no daily manual export)

Food/water now come direct from Google Health; the Shortcut/Apple copy is
fallback + walking metrics. Pulse supports, in priority order:

1. **Pulse Sync v6 Shortcut + Personal Automation (automatic daily,
   recommended).** Set `INGEST_TOKEN` (long random string) in Vercel env,
   redeploy. On iPhone: Settings → Apps → Shortcuts → Advanced → turn ON
   **Allow Sharing Large Amounts of Data** (otherwise iOS blocks the sync:
   "trying to share N Health items, which is not allowed"). Add the signed
   `Pulse Sync v6.shortcut` file, paste the token at the import prompt, run
   once tapping **Always Allow** on every Health/network prompt, then add a
   Personal Automation: Time of Day 7:00 AM daily, Run Immediately, Run
   Shortcut → Pulse Sync v6. v6 posts one metric per POST (14 proven metrics read from the Apple Health copy:
   steps, distance, active calories, floors, resting HR, weight, heart
   rate, food, water, protein, carbs, fat, sleep, walking speed) to
   `https://pulse-voij.vercel.app/api/ingest/apple-health` with header
   `x-ingest-token`. Walking step length, respiratory rate, body fat,
   blood oxygen, exercise minutes and HRV were empty in Apple Health
   (Find Health Samples halts on empty) and are removed from v6 —
   Google Health supplies them, so no "No Samples Found" dialog. The token in the distributed
   file is a placeholder replaced at import.
2. **Health Auto Export app automation** — point its REST API export at the
   same endpoint with the same token header; HAE JSON is auto-detected
   (metrics, workouts, sleep).
3. **One-time history backfill only:** Health app → Export All Health Data →
   upload ZIP in the dashboard. Parsed in-browser; raw file never uploaded.

Ingest merges each post into stored history (daily aggregates, workouts,
sleep deduped). **Persistence:** durable when Vercel KV / Upstash env vars
are present (`KV_REST_API_URL` + `KV_REST_API_TOKEN`, or
`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`) — add the free KV
integration in Vercel → Storage. Without KV, aggregates live in server
memory (lost on redeploy/new instance) plus the dashboard browser's
localStorage cache; the daily Shortcut re-posts, so data self-heals.
Health data is never stored on GitHub. Apple + Google data merge in the UI (`lib/dailyMerge.ts`, tests in
`tests/dailyMerge.test.mjs`): sources are never summed for a day. Steps,
distance, calories and floors prefer Google Health calendar-day dailyRollUp
values (already reconciled across connected devices server-side); the Apple
Shortcut's rolling last-24h aggregates only fill days Google has nothing
for, with the winning steps source labelled per day. The Apple Health copy
is preferred only for walking metrics; food/water prefer Google Health
direct (nutrition.readonly), Apple copy fallback. "28 days" totals use a true 28-calendar-day window ending today
(IST). Workouts deduped across sources:
same type + start within 10 min (or overlapping interval) merges into one
entry, keeping the richer record (HR/steps/elevation/AZM) and Google/Fitbit
distance/duration/calories (`lib/workouts.ts`, tests in `tests/`).

