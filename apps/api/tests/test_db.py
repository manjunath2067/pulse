from sqlalchemy import select

from pulse import db
from pulse.ingest import ingest_zip


def engine(tmp_path):
    e = db.make_engine(f"sqlite:///{tmp_path}/t.db"); db.init_db(e); return e


def test_reimport_is_idempotent(tmp_path, zip3):
    e = engine(tmp_path)
    db.store_frames(e, ingest_zip(zip3)); first = db.row_counts(e)
    db.store_frames(e, ingest_zip(zip3))
    assert db.row_counts(e) == first
    assert first["sleep_sessions"] == 4 and first["daily_metrics"] == 3


def test_overlapping_later_export_only_adds_new_days_and_fills_gaps(tmp_path, zip3, zip4):
    e = engine(tmp_path)
    db.store_frames(e, ingest_zip(zip3))
    db.store_frames(e, ingest_zip(zip4))
    c = db.row_counts(e)
    assert c["daily_metrics"] == 4 and c["sleep_sessions"] == 5 and c["exercises"] == 1
    fr = db.load_frames(e)
    assert fr.daily.loc["2026-11-05", "hrv_ms"] == 52      # was 0/NaN in the first export, now filled
    assert bool(fr.daily.loc["2026-11-05", "is_partial"]) is False
    assert bool(fr.daily.loc["2026-11-06", "is_partial"]) is True


def test_null_never_erases_existing_value(tmp_path, zip4, zip3):
    e = engine(tmp_path)
    db.store_frames(e, ingest_zip(zip4)); db.store_frames(e, ingest_zip(zip3))  # older, thinner export last
    assert db.load_frames(e).daily.loc["2026-11-05", "hrv_ms"] == 52


def test_roundtrip_frames_match(tmp_path, zip3):
    e = engine(tmp_path); fr = ingest_zip(zip3); db.store_frames(e, fr)
    back = db.load_frames(e)
    assert back.profile["timezone"] == "Asia/Kolkata"
    assert len(back.sleep) == len(fr.sleep) and len(back.hr_minute) == len(fr.hr_minute)
    assert back.sleep.start_ts.dt.tz is not None
