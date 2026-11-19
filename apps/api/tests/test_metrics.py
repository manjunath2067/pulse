import pytest

from pulse.ingest import ingest_zip
from pulse.insights import build_insights
from pulse.metrics import _sp, compute_report, run_vo2max, uth_vo2max, vo2_category
import pandas as pd


def test_vo2_formulas():
    assert run_vo2max(5030.844, 32.75, 161, 68, 190) == pytest.approx(43.8, abs=0.2)
    assert uth_vo2max(190, 66.3) == pytest.approx(43.85, abs=0.05)
    assert vo2_category(44.2, 26, "male") == "good"
    assert vo2_category(44.2, 26, None) is None


def test_correlation_needs_enough_data():
    a = pd.Series(range(7)); assert _sp(a, a, "x") is None
    b = pd.Series(range(10)); assert _sp(b, -b, "x")["rho"] == pytest.approx(-1)


def test_report_on_synthetic(zip4):
    m = compute_report(ingest_zip(zip4))
    assert m["meta"]["start"] == "2026-11-03" and m["meta"]["age"] == 26
    s = m["sleep"]
    assert s["nights"] == 4 and s["nights_with_stages"] == 3 and s["naps"] == 1
    assert s["bedtime_mean"] == "00:30"                    # after-midnight bedtimes handled
    assert s["asleep_h_mean"] == pytest.approx(5.5)
    assert s["deep_pct"] == pytest.approx(90 / 330 * 100, abs=0.1)
    assert m["coverage"]["nights_without_stages"] == ["2026-11-06"]
    assert m["activity"]["steps"]["days"] == 3             # partial last day excluded
    assert m["runs"]["list"][0]["km"] == pytest.approx(6.0)


def test_insights_run_and_include_disclaimer(zip4):
    ins = build_insights(compute_report(ingest_zip(zip4)))
    ids = {i["id"] for i in ins}
    assert {"short_sleep", "data_quality", "disclaimer"} <= ids
    assert all(i["severity"] in ("info", "watch", "action") for i in ins)


def test_empty_db_message():
    from pulse.ingest import Frames
    with pytest.raises(ValueError, match="Import a Takeout zip"):
        compute_report(Frames({}, pd.DataFrame(), pd.DataFrame(), pd.DataFrame(), pd.DataFrame(), pd.DataFrame()))


def test_pure_python_spearman_matches_scipy():
    scipy_stats = pytest.importorskip("scipy.stats")
    import numpy as np
    from pulse.metrics import spearmanr
    rng = np.random.default_rng(1)
    for n in (8, 13, 15, 40):
        x = rng.normal(size=n); y = 0.5 * x + rng.normal(size=n)
        r, p = spearmanr(x, y); sr, sp = scipy_stats.spearmanr(x, y)
        assert r == pytest.approx(sr, abs=1e-9) and p == pytest.approx(sp, abs=1e-6)
