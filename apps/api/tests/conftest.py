"""Synthetic Takeout zips (no real data is ever committed)."""
import io
import zipfile
from datetime import datetime, timedelta, timezone

import pandas as pd
import pytest

R = "Takeout/Google Health/"
PA, HF = R + "Physical Activity_GoogleData/", R + "Health Fitness Data_GoogleData/"
D0 = datetime(2026, 11, 2, 19, 0, tzinfo=timezone.utc)  # 00:30 IST on Nov 3


def iso(d):
    return d.strftime("%Y-%m-%dT%H:%M:%SZ")


def csv(rows, cols):
    return pd.DataFrame(rows, columns=cols).to_csv(index=False)


def make_zip(n_days=3, extra_files=None) -> bytes:
    f = {}
    day = lambda i: (D0 + timedelta(days=i)).astimezone(timezone(timedelta(hours=5, minutes=30))).strftime("%Y-%m-%d")
    f[R + "User Profile_GoogleData/user_profile.csv"] = csv([["2000-06-07", "MALE", "a@b.c"]], ["birthday", "gender", "email"])
    f[HF + "UserDemographicData.csv"] = csv([["timezone", "Asia/Kolkata"]], ["setting_name", "setting_value"])
    f[HF + "CustomMaxHeartRates.csv"] = csv([[iso(D0), 190]], ["value_time", "custom_max_heart_rate_bpm"])
    f[PA + "Daily Resting Heart Rate/daily_resting_heart_rate.csv"] = csv(
        [[day(i) + "T00:00:00Z", 70 - i] for i in range(n_days)], ["timestamp", "beats per minute"])
    hrv_rows = [[day(i) + "T00:00:00Z", 50 + i, 40] for i in range(n_days)]
    hrv_rows[-1][1] = hrv_rows[-1][2] = 0  # partial last night: zeros mean "no data"
    f[PA + "Daily Heart Rate Variability/daily_hrv.csv"] = csv(
        hrv_rows, ["timestamp", "average heart rate variability milliseconds",
                   "deep sleep root mean square of successive differences milliseconds"])
    steps = []
    for i in range(n_days):
        t = iso(D0 + timedelta(days=i, hours=10))
        steps.append([t, 0 if i == 2 else 10000 + i, "Fitbit Air"])  # day 2: wearable empty -> fall back to phone
        steps.append([t, 9000 + i, "Phone Health Kit"])
    f[PA + "Steps/steps_2026-11.csv"] = csv(steps, ["timestamp", "steps", "data source"])
    for i in range(n_days):
        t = D0 + timedelta(days=i, hours=1)
        f[PA + f"Heart Rate/heart_rate_{t.strftime('%Y-%m-%d')}.csv"] = csv(
            [[iso(t + timedelta(seconds=s)), 60 + s] for s in (0, 20, 40, 70)], ["timestamp", "beats per minute"])
    sess, stages, scores = [], [], []
    for i in range(n_days):
        st = D0 + timedelta(days=i)
        classic = i == n_days - 1
        for k, (off, mins, asl) in enumerate([(0, 360, 330), (10, 350, 320)]):
            s = st + timedelta(minutes=off)
            sid = i * 10 + k + 1
            sess.append([sid, "CLASSIC" if classic else "STAGES", mins, asl, mins - asl, iso(s), iso(s + timedelta(minutes=mins))])
            if k == 0 and not classic:
                cur = s
                for typ, m in (("LIGHT", 150), ("DEEP", 90), ("REM", 80), ("AWAKE", 30)):
                    stages.append([sid, typ, iso(cur), iso(cur + timedelta(minutes=m))])
                    cur += timedelta(minutes=m)
                scores.append([sid, 80 + i])
    nap = D0 + timedelta(days=1, hours=13)  # 13:30 IST -> nap
    sess.append([999, "CLASSIC", 60, 55, 5, iso(nap), iso(nap + timedelta(minutes=60))])
    f[HF + "UserSleeps_2026-11.csv"] = csv(sess, ["sleep_id", "sleep_type", "minutes_in_sleep_period", "minutes_asleep", "minutes_awake", "sleep_start", "sleep_end"])
    f[HF + "UserSleepStages_2026-11.csv"] = csv(stages, ["sleep_id", "sleep_stage_type", "sleep_stage_start", "sleep_stage_end"])
    f[HF + "UserSleepScores_2026-11.csv"] = csv(scores, ["sleep_id", "overall_score"])
    run = D0 + timedelta(hours=7)
    f[HF + "UserExercises_2026-11.csv"] = csv(
        [["e1", iso(run), iso(run + timedelta(minutes=40)), "Outdoor Run", "TRACKER", 6000000, 160, 175]],
        ["exercise_id", "exercise_start", "exercise_end", "activity_name", "log_type", "tracker_total_distance_mm",
         "tracker_avg_heart_rate", "tracker_peak_heart_rate"])
    f[R + "Stress Score/Stress Score.csv"] = "timestamp,score\n"  # empty, as in real exports
    f.update(extra_files or {})
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        for k, v in f.items():
            z.writestr(k, v)
    return buf.getvalue()


@pytest.fixture
def zip3(tmp_path):
    p = tmp_path / "t3.zip"; p.write_bytes(make_zip(3)); return str(p)


@pytest.fixture
def zip4(tmp_path):
    p = tmp_path / "t4.zip"; p.write_bytes(make_zip(4)); return str(p)
