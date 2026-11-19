"""Orchestration shared by the CLI and the API."""
from __future__ import annotations

import datetime as dt
import os
import traceback

from . import db
from .ingest import ingest_zip
from .insights import build_insights
from .metrics import compute_report


def report_from_frames(fr, start=None, end=None) -> dict:
    m = compute_report(fr, start, end)
    return {"metrics": m, "insights": build_insights(m)}


def report_from_db(engine, start=None, end=None) -> dict:
    return report_from_frames(db.load_frames(engine), start, end)


def run_import(engine, path: str, import_id: int, delete_after: bool = False):
    """Parse -> store -> compute -> save report. Status is written to the imports table for the UI to poll."""
    try:
        db.update_import(engine, import_id, status="running", step="parsing")
        fr = ingest_zip(path)
        db.update_import(engine, import_id, step="storing", date_min=fr.stats["date_min"], date_max=fr.stats["date_max"])
        counts = db.store_frames(engine, fr)
        db.update_import(engine, import_id, step="computing")
        rep = report_from_db(engine)
        with engine.begin() as c:
            c.execute(db.reports.insert().values(period_start=rep["metrics"]["meta"]["start"], period_end=rep["metrics"]["meta"]["end"],
                                                 created_at=dt.datetime.now(dt.timezone.utc), metrics=rep["metrics"], insights=rep["insights"]))
        db.update_import(engine, import_id, status="done", step="done", stats={**fr.stats, "stored": counts})
    except Exception as e:  # surfaced to the user in plain English
        db.update_import(engine, import_id, status="failed", step="failed", error=str(e)[:500])
        if os.getenv("PULSE_DEBUG"):
            traceback.print_exc()
    finally:
        if delete_after and os.path.exists(path):
            os.remove(path)
