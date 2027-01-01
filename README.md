# Pulse v2 — Athlete Dashboard

Private Next.js athlete dashboard for Manjunath: recovery readiness, training load,
sleep, resting HR / HRV / SpO₂, steps & calories trends, weight toward 80 kg,
road to half marathon, workouts and rule-based coach insights.

> Note: this replaces the Nov 2026 Python/FastAPI + static Pulse code in this repo
> (history preserved in git). Deployed on Vercel from this repository.

## Data sources
1. **Google Health API** (`https://health.googleapis.com/v4`) via Google OAuth 2.0,
   read-only scopes:
   - `googlehealth.activity_and_fitness.readonly`
   - `googlehealth.health_metrics_and_measurements.readonly`
   - `googlehealth.sleep.readonly`
2. **Google Takeout ZIP importer** (browser-side fallback/history; nothing uploaded).

Only the email in `ALLOWED_EMAIL` may sign in. No sample health data is ever
shown as real — without credentials the app shows a setup/empty state.

## Setup (one-time)
1. Google Cloud Console → project → enable **Google Health API**.
2. OAuth consent screen: External; add the three scopes above; add yourself as test user.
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
Variables (Production), then redeploy. The server calls OpenRouter
(`openrouter/free` auto-router by default; override with `OPENROUTER_MODEL`)
with **aggregate metrics only** — no name, email or raw records. Insights are
cached per day; without a key (or if the model fails) the dashboard shows
rule-based insights instead. Only the signed-in owner can trigger AI calls.

## Design
Bevel-inspired premium UI: dark-first glass cards, Recovery / Strain / Sleep
score rings, smooth trend sparklines, light-theme toggle. Scores are computed
transparently from sleep, HRV/RHR vs 28-day baseline and training load.
