"""Regression test against a REAL export. Set PULSE_SAMPLE_ZIP=/path/to/takeout.zip (not committed)."""
import os

import pytest

from pulse.ingest import ingest_zip
from pulse.metrics import compute_report

pytestmark = pytest.mark.skipif(not os.getenv("PULSE_SAMPLE_ZIP"), reason="PULSE_SAMPLE_ZIP not set")


@pytest.fixture(scope="module")
def m():
    return compute_report(ingest_zip(os.environ["PULSE_SAMPLE_ZIP"]))


def test_sleep(m):
    s = m["sleep"]
    assert (s["nights"], s["nights_with_stages"]) == (15, 14)
    assert s["asleep_h_mean"] == pytest.approx(5.99, abs=0.02) and s["asleep_h_min"] == pytest.approx(3.48, abs=0.02)
    assert s["score_mean"] == pytest.approx(81.4, abs=0.1)
    assert s["deep_pct"] == pytest.approx(27, abs=0.5) and s["rem_pct"] == pytest.approx(22, abs=0.5)
    assert s["bedtime_mean"] == "00:07" and s["bedtime_sd_min"] == pytest.approx(90, abs=1)


def test_recovery_activity_vo2(m):
    r = m["recovery"]
    assert r["rhr"]["first"] == pytest.approx(74.7, abs=0.1) and r["rhr"]["min"] == pytest.approx(66.3, abs=0.1)
    assert r["rhr"]["latest"] == pytest.approx(70.3, abs=0.1) and r["hrv"]["median"] == pytest.approx(47.2, abs=0.3)
    assert r["load_ratio"]["latest"] == pytest.approx(1.31, abs=0.01)
    assert m["activity"]["steps"]["mean"] == pytest.approx(17724, abs=2)
    assert m["activity"]["active_zone"]["total"] == 1002
    v = m["vo2"]
    assert v["google"]["value"] == pytest.approx(44.2, abs=0.05) and v["google"]["error"] == pytest.approx(2.68, abs=0.02)
    assert v["run_based_latest"]["low"] == pytest.approx(43.6, abs=0.3) and v["run_based_latest"]["high"] == pytest.approx(44.0, abs=0.3)
    assert v["uth_range"][0] == pytest.approx(41.4, abs=0.1) and v["uth_range"][1] == pytest.approx(43.8, abs=0.1)
    bed = next(c for c in m["correlations"] if c["pair"] == "bed_off~sleep_h")
    assert bed["rho"] == pytest.approx(-0.72, abs=0.02) and bed["n"] == 15
