# Pulse: personal Fitbit Air / Google Health report engine

Upload your Google Takeout zip every week or so; Pulse parses it, stores clean data in a database (re-uploads never
duplicate), and computes the same report as the manual analysis: sleep, recovery, activity, correlations, VO2 max,
insights and a plain-English data-quality section.

**Hosted, no-storage version:** see `site/` (static site, runs entirely in the browser, deploys to free Vercel; `site/README.md`).

**Status:** Phase 0-2 done (repo, ingestion + DB, metrics + insights, minimal API). Next: Phase 3 report renderer
(HTML/PDF), Phase 4 Next.js UI, Phase 5 AI notes, Phase 6 hardening/deploy.

## Quick start (no Docker, SQLite)
    cd apps/api
    python -m venv .venv && source .venv/bin/activate
    pip install -e ".[dev]"
    pytest -q                                   # 21 tests on synthetic data
    pulse analyze ~/Downloads/takeout-*.zip --out report.json        # no database, instant
    pulse ingest  ~/Downloads/takeout-*.zip                          # stores into pulse.db (safe to repeat)
    pulse report --start 2026-11-10 --end 2026-11-17 --out wk.json   # any period from the database

Real-export regression test (data stays on your machine):  `PULSE_SAMPLE_ZIP=/path/takeout.zip pytest apps/api`

## Docker (Postgres + API)
    cp .env.example .env        # set PULSE_API_TOKEN
    docker compose up --build
    curl -H "Authorization: Bearer $TOKEN" -F file=@takeout.zip localhost:8000/api/imports      # -> {"id":1}
    curl -H "Authorization: Bearer $TOKEN" localhost:8000/api/imports/1                         # status/step
    curl -H "Authorization: Bearer $TOKEN" "localhost:8000/api/report?start=2026-11-10"         # metrics + insights

## Layout
    apps/api/pulse/ingest.py    zip -> clean tables (streams members, 2-3 s for a 250 MB zip)
    apps/api/pulse/db.py        SQLAlchemy schema, idempotent upserts, load_frames (Postgres + SQLite)
    apps/api/pulse/metrics.py   pure metric functions (sleep, recovery, activity, runs, VO2, correlations)
    apps/api/pulse/insights.py  deterministic rules -> {severity, headline, evidence, suggestion}
    apps/api/pulse/api.py       FastAPI: upload, import status, report (bearer-token auth)
    apps/api/tests/             synthetic-zip tests + optional golden test on a real export

## Data quirks handled (all unit-tested)
Duplicate overlapping sleep sessions (longest kept) · naps (start 05:00-16:59 local) · CLASSIC sleep has no stages ·
two step sources (never summed, wearable preferred) · HRV 0 = missing · last export day is partial · minute-level SpO2
ignored (implausible values) · empty stress file reported honestly · UTC->profile timezone · raw heart rate downsampled
to 1-minute rows · only non-identifying profile fields kept (birth date, sex, height, timezone, max HR).

## Notes and known gaps
- Multi-part Takeouts (-001.zip, -002.zip): import each part; merges are safe.
- Schema is created with `create_all`; switch to Alembic migrations before the schema changes in production.
- Single user: no `user_id` columns yet. Add them with Supabase RLS in Phase 6 if you move to Supabase Auth.
- Postgres code path is standard SQLAlchemy but was tested only on SQLite here. Run the suite against Postgres once
  (`PULSE_DB_URL=postgresql://... pytest`) before relying on it.
- The VO2 category table (metrics.NORMS) is approximate; sources differ. Edit to taste.
- Correlations are exploratory (small samples, many tests). The report always prints n and p.
- Save the planning prompt as docs/PLAN.md so any model can continue from Phase 3.
