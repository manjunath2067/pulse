import io
import zipfile

import numpy as np
import pytest

from pulse.ingest import IngestError, ingest_zip


def test_sleep_duplicates_collapsed_and_classic_has_no_stages(zip3):
    s = ingest_zip(zip3).sleep
    nights = s[~s.is_nap]
    assert len(nights) == 3 and len(s) == 4              # 3 nights + 1 nap, 6 raw sessions merged
    assert (nights.minutes_in_period == 360).all()       # longest of each overlapping pair kept
    assert nights.iloc[0].deep_min == 90 and nights.iloc[0].rem_min == 80
    assert np.isnan(nights.iloc[2].deep_min) and nights.iloc[2].sleep_type == "CLASSIC"
    assert nights.iloc[0].score_overall == 80


def test_nap_detected_by_local_hour(zip3):
    s = ingest_zip(zip3).sleep
    assert s.is_nap.sum() == 1 and s[s.is_nap].iloc[0].minutes_asleep == 55


def test_steps_prefer_wearable_never_sum(zip3):
    d = ingest_zip(zip3).daily
    assert d.loc["2026-11-03", "steps"] == 10000 and d.loc["2026-11-03", "steps_source"] == "wearable"
    assert d.loc["2026-11-05", "steps"] == 9002 and d.loc["2026-11-05", "steps_source"] == "phone"


def test_zero_hrv_is_missing_and_last_day_partial(zip3):
    d = ingest_zip(zip3).daily
    assert np.isnan(d.loc["2026-11-05", "hrv_ms"])
    assert d.is_partial.tolist() == [False, False, True]


def test_exercise_and_empty_stress_and_profile(zip3):
    fr = ingest_zip(zip3)
    r = fr.exercises.iloc[0]
    assert r.distance_m == 6000 and r.avg_hr == 160 and round(r.pace_s_per_km) == 400
    assert fr.stats["stress_score_rows"] == 0
    assert fr.profile["timezone"] == "Asia/Kolkata" and fr.profile["sex"] == "male" and fr.profile["custom_max_hr"] == 190
    assert "email" not in fr.profile


def test_rejects_non_takeout_zip(tmp_path):
    p = tmp_path / "x.zip"
    with zipfile.ZipFile(p, "w") as z:
        z.writestr("hello.txt", "hi")
    with pytest.raises(IngestError, match="Google Health"):
        ingest_zip(str(p))


def test_rejects_path_traversal(tmp_path):
    p = tmp_path / "evil.zip"
    with zipfile.ZipFile(p, "w") as z:
        z.writestr("Takeout/Google Health/../../evil.csv", "x")
    with pytest.raises(IngestError, match="unsafe"):
        ingest_zip(str(p))


def test_rejects_non_zip(tmp_path):
    p = tmp_path / "n.zip"; p.write_text("nope")
    with pytest.raises(IngestError, match="not a valid zip"):
        ingest_zip(str(p))


def test_directory_source_matches_zip_source(tmp_path, zip3):
    import zipfile
    from pulse.ingest import ingest_dir, WANTED_RX
    with zipfile.ZipFile(zip3) as z:
        names = z.namelist(); z.extractall(tmp_path / "x")
    assert all(WANTED_RX.match(n) for n in names if "email" not in n and n.endswith(".csv"))
    a, b = ingest_zip(zip3), ingest_dir(str(tmp_path / "x"))
    assert a.daily.equals(b.daily) and a.sleep.equals(b.sleep) and a.profile == b.profile


def test_wanted_skips_unneeded_files():
    from pulse.ingest import WANTED_RX
    base = "Takeout/Google Health/Physical Activity_GoogleData/"
    assert WANTED_RX.match(base + "Heart Rate/heart_rate_2026-11-03.csv")
    assert not WANTED_RX.match(base + "Heart Rate Variability/x.csv") and not WANTED_RX.match(base + "Oxygen Saturation/x.csv")
    assert not WANTED_RX.match("Takeout/Fit/All Data/x.csv")
