"""Database layer (SQLAlchemy Core): works on Postgres (prod) and SQLite (dev/tests)."""
from __future__ import annotations

import datetime as dt
import math
import os

import numpy as np
import pandas as pd
from sqlalchemy import (JSON, Boolean, Column, DateTime, Float, Integer, MetaData, String, Table, create_engine,
                        delete, func, insert, select, update)

from .ingest import Frames

md = MetaData()
TS = DateTime(timezone=True)
DAILY_FLOATS = ["resting_hr", "hrv_ms", "hrv_deep_rmssd", "resp_rate", "spo2_avg", "spo2_low", "spo2_high", "skin_temp_c",
                "skin_temp_baseline_c", "readiness_score", "acwr", "active_zone_min", "cardio_load_total",
                "cardio_load_workout", "active_min_light", "active_min_moderate", "active_min_very", "calories",
                "sedentary_min", "steps", "weight_kg"]

imports = Table("imports", md, Column("id", Integer, primary_key=True, autoincrement=True), Column("uploaded_at", TS),
                Column("filename", String), Column("status", String), Column("step", String), Column("date_min", String),
                Column("date_max", String), Column("stats", JSON), Column("error", String))
profile = Table("profile", md, Column("id", Integer, primary_key=True), Column("birth_date", String), Column("sex", String),
                Column("height_mm", Float), Column("timezone", String), Column("custom_max_hr", Float),
                Column("weight_goal", String))
daily_metrics = Table("daily_metrics", md, Column("date", String, primary_key=True),
                      *[Column(c, Float) for c in DAILY_FLOATS], Column("readiness_level", String),
                      Column("acwr_label", String), Column("steps_source", String), Column("is_partial", Boolean))
sleep_sessions = Table("sleep_sessions", md, Column("start_ts", TS, primary_key=True), Column("end_ts", TS),
                       Column("sleep_type", String), Column("minutes_in_period", Float), Column("minutes_asleep", Float),
                       Column("minutes_awake", Float), Column("is_nap", Boolean), Column("score_overall", Float),
                       Column("deep_min", Float), Column("rem_min", Float), Column("light_min", Float),
                       Column("awake_min", Float), Column("source_ids", String))
hr_minute = Table("hr_minute", md, Column("ts", TS, primary_key=True), Column("bpm_avg", Float), Column("bpm_min", Float),
                  Column("bpm_max", Float), Column("n", Integer))
exercises = Table("exercises", md, Column("exercise_id", String, primary_key=True), Column("start_ts", TS),
                  Column("end_ts", TS), Column("activity", String), Column("log_type", String),
                  *[Column(c, Float) for c in ("duration_min", "distance_m", "steps", "kcal", "avg_hr", "peak_hr",
                                               "cardio_load", "pace_s_per_km")])
vo2_estimates = Table("vo2_estimates", md, Column("ts", TS, primary_key=True), Column("value", Float),
                      Column("error", Float), Column("method", String))
reports = Table("reports", md, Column("id", Integer, primary_key=True, autoincrement=True), Column("period_start", String),
                Column("period_end", String), Column("created_at", TS), Column("metrics", JSON), Column("insights", JSON),
                Column("html_path", String), Column("pdf_path", String))


def make_engine(url: str | None = None):
    url = url or os.getenv("PULSE_DB_URL", "sqlite:///pulse.db")
    if url.startswith("postgres://"):
        url = url.replace("postgres://", "postgresql+psycopg://", 1)
    elif url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+psycopg://", 1)
    return create_engine(url, future=True)


def init_db(engine):
    md.create_all(engine)


def _clean(v):
    if v is None or v is pd.NaT:
        return None
    if isinstance(v, float) and math.isnan(v):
        return None
    if isinstance(v, pd.Timestamp):
        return v.to_pydatetime()
    if isinstance(v, np.generic):
        v = v.item()
        return None if isinstance(v, float) and math.isnan(v) else v
    return v


def _records(df: pd.DataFrame, cols=None):
    cols = list(cols or df.columns)
    return [{c: _clean(v) for c, v in zip(cols, row)} for row in df[cols].itertuples(index=False, name=None)]


def upsert(conn, table, rows: list[dict], keys: list[str]) -> int:
    """Insert or update by key. A NULL in the new data never erases an existing value."""
    if not rows:
        return 0
    if conn.dialect.name == "postgresql":
        from sqlalchemy.dialects.postgresql import insert as dinsert
    else:
        from sqlalchemy.dialects.sqlite import insert as dinsert
    size = max(1, 25000 // len(table.columns))
    for i in range(0, len(rows), size):
        stmt = dinsert(table).values(rows[i:i + size])
        upd = {c.name: func.coalesce(stmt.excluded[c.name], table.c[c.name]) for c in table.columns if c.name not in keys}
        conn.execute(stmt.on_conflict_do_update(index_elements=keys, set_=upd) if upd else stmt.on_conflict_do_nothing())
    return len(rows)


def create_import(engine, filename: str) -> int:
    with engine.begin() as c:
        return c.execute(insert(imports).values(uploaded_at=dt.datetime.now(dt.timezone.utc), filename=filename,
                                                status="queued", step="queued")).inserted_primary_key[0]


def update_import(engine, import_id: int, **fields):
    with engine.begin() as c:
        c.execute(update(imports).where(imports.c.id == import_id).values(**fields))


def get_import(engine, import_id: int) -> dict | None:
    with engine.connect() as c:
        r = c.execute(select(imports).where(imports.c.id == import_id)).mappings().first()
    return dict(r) if r else None


def list_imports(engine) -> list[dict]:
    with engine.connect() as c:
        return [dict(r) for r in c.execute(select(imports).order_by(imports.c.id.desc())).mappings()]


def store_frames(engine, fr: Frames) -> dict:
    """Idempotent: re-importing the same or an overlapping zip never duplicates rows."""
    counts = {}
    with engine.begin() as c:
        counts["profile"] = upsert(c, profile, [{"id": 1, **{k: _clean(v) for k, v in fr.profile.items()}}], ["id"])
        d = fr.daily.reset_index()
        counts["daily"] = upsert(c, daily_metrics, _records(d, [x for x in d.columns if x in daily_metrics.c]), ["date"])
        if len(fr.sleep):  # replace the covered range so updated/changed sessions don't linger as duplicates
            lo, hi = fr.sleep.start_ts.min().to_pydatetime(), fr.sleep.end_ts.max().to_pydatetime()
            c.execute(delete(sleep_sessions).where(sleep_sessions.c.start_ts >= lo, sleep_sessions.c.start_ts <= hi))
            c.execute(insert(sleep_sessions), _records(fr.sleep, [x.name for x in sleep_sessions.columns]))
        counts["sleep"] = len(fr.sleep)
        counts["hr_minute"] = upsert(c, hr_minute, _records(fr.hr_minute), ["ts"])
        counts["exercises"] = upsert(c, exercises, _records(fr.exercises), ["exercise_id"])
        counts["vo2"] = upsert(c, vo2_estimates, _records(fr.vo2), ["ts"])
    return counts


def row_counts(engine) -> dict:
    with engine.connect() as c:
        return {t.name: c.execute(select(func.count()).select_from(t)).scalar() for t in
                (daily_metrics, sleep_sessions, hr_minute, exercises, vo2_estimates)}


def load_frames(engine) -> Frames:
    def q(t):
        with engine.connect() as c:
            return pd.DataFrame(c.execute(select(t)).mappings().all())
    prof = q(profile)
    p = {k: (None if pd.isna(v) else v) for k, v in prof.iloc[0].to_dict().items() if k != "id"} if len(prof) else {}
    daily = q(daily_metrics)
    daily = daily.set_index("date").sort_index() if len(daily) else pd.DataFrame()
    sl, hr, ex, v = q(sleep_sessions), q(hr_minute), q(exercises), q(vo2_estimates)
    for df, cols in ((sl, ["start_ts", "end_ts"]), (hr, ["ts"]), (ex, ["start_ts", "end_ts"]), (v, ["ts"])):
        for col in cols:
            if len(df):
                df[col] = pd.to_datetime(df[col], utc=True)
    if len(sl):
        sl["is_nap"] = sl.is_nap.astype(bool)
        sl = sl.sort_values("start_ts").reset_index(drop=True)
    if len(hr):
        hr = hr.sort_values("ts").reset_index(drop=True)
    if len(daily):
        daily["is_partial"] = daily.is_partial.fillna(False).astype(bool)
    return Frames(p, daily, sl, hr, ex, v, {})
