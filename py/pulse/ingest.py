"""Parse a Google Takeout zip (Google Health / Fitbit Air) into clean tables.

Streams zip members (never extracts to disk) and only reads the files the metrics need.
Handles the quirks found in real exports (see docs in README / plan section 5).
"""
from __future__ import annotations

import os
import re
import zipfile
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

ROOT = "Takeout/Google Health/"
PA = ROOT + "Physical Activity_GoogleData/"
HF = ROOT + "Health Fitness Data_GoogleData/"
DEFAULT_TZ = "Asia/Kolkata"
PHONE_SOURCES = {"Phone Health Kit"}
MAX_UNCOMPRESSED = 8 * 1024**3
NAP_HOURS = range(5, 17)  # sleep sessions starting 05:00-16:59 local are naps


class IngestError(ValueError):
    pass


@dataclass
class Frames:
    profile: dict
    daily: pd.DataFrame  # index: local date "YYYY-MM-DD"
    sleep: pd.DataFrame
    hr_minute: pd.DataFrame
    exercises: pd.DataFrame
    vo2: pd.DataFrame
    stats: dict = field(default_factory=dict)


def _utc(s):
    return pd.to_datetime(s, utc=True, format="ISO8601")


def _local_date(s, tz):
    return _utc(s).dt.tz_convert(tz).dt.strftime("%Y-%m-%d")


class _Src:
    """A Takeout source: a zip (streamed) or an already-extracted directory (used by the in-browser build)."""
    names: list

    def _check(self):
        if not any(n.startswith(ROOT) for n in self.names):
            raise IngestError("No 'Takeout/Google Health' folder found. Export Google Health data from Google Takeout.")

    def files(self, prefix, pattern=r".*\.csv$"):
        rx = re.compile(pattern, re.I)
        return sorted(n for n in self.names if n.startswith(prefix) and rx.match(n))

    def read(self, prefix, pattern=r".*\.csv$", **kw) -> pd.DataFrame:
        parts = []
        for n in self.files(prefix, pattern):
            with self.open(n) as f:
                try:
                    d = pd.read_csv(f, **kw)
                except pd.errors.EmptyDataError:
                    continue
            if len(d):
                parts.append(d)
        return pd.concat(parts, ignore_index=True) if parts else pd.DataFrame()


class _Zip(_Src):
    def __init__(self, zf: zipfile.ZipFile):
        infos = zf.infolist()
        for i in infos:
            if i.filename.startswith("/") or ".." in i.filename.split("/"):
                raise IngestError(f"unsafe path in zip: {i.filename}")
        if sum(i.file_size for i in infos) > MAX_UNCOMPRESSED:
            raise IngestError("zip is too large when uncompressed")
        self.zf = zf
        self.names = [i.filename for i in infos if not i.is_dir()]
        self._check()

    def open(self, n):
        return self.zf.open(n)


class _Dir(_Src):
    def __init__(self, root: str):
        self.root = root
        self.names = [os.path.relpath(os.path.join(d, f), root).replace(os.sep, "/")
                      for d, _, fs in os.walk(root) for f in fs]
        self._check()

    def open(self, n):
        return open(os.path.join(self.root, n), "rb")


# Only these files are needed; the browser build extracts just these from the (huge) zip.
WANTED_RX = re.compile(
    r"^Takeout/Google Health/("
    r"User Profile_GoogleData/user_profile\.csv"
    r"|Stress Score/Stress Score\.csv"
    r"|Health Fitness Data_GoogleData/(UserSleeps_|UserSleepScores_|UserSleepStages_|UserExercises_|UserDemographicData"
    r"|CustomMaxHeartRates|UserLegacySettingData|CalibrationStatusForReadinessAndLoad|TakeoutIrnAfibAlertWindows)[^/]*\.csv"
    r"|Physical Activity_GoogleData/(Daily Resting Heart Rate|Daily Heart Rate Variability|Daily Respiratory Rate"
    r"|Daily Oxygen Saturation|Daily Sleep Temperature Derivations|Daily Readiness|Cardio Acute Chronic Workload Ratio"
    r"|Active Zone Minutes|Cardio Load|Active Minutes|Calories|Sedentary Period|Steps|Weight|Height|Vo2 Max|Heart Rate)/[^/]*\.csv"
    r")$")


def _valid_tz(name):
    try:
        pd.Timestamp("2026-01-01", tz=name)  # resolved by pandas itself, so it works anywhere (incl. in the browser)
        return name
    except Exception:
        return None


def _profile(z: _Zip) -> dict:
    # Only non-identifying fields are kept (no name, email, ids).
    p = {"timezone": None, "birth_date": None, "sex": None, "height_mm": None, "custom_max_hr": None, "weight_goal": None}
    up = z.read(ROOT + "User Profile_GoogleData/", r".*user_profile\.csv$")
    up_tz = None
    if len(up):
        r = up.iloc[0]
        if pd.notna(r.get("birthday")):
            p["birth_date"] = str(r["birthday"])[:10]
        g = str(r.get("gender", "")).upper()
        p["sex"] = "female" if "FEMALE" in g else "male" if "MALE" in g else None
        up_tz = r.get("timezone") if pd.notna(r.get("timezone")) else None
    dem = z.read(HF, r".*UserDemographicData\.csv$")
    dem_tz = None
    if len(dem):
        kv = dict(zip(dem.setting_name, dem.setting_value))
        dem_tz = kv.get("timezone")
        p["sex"] = p["sex"] or kv.get("sex")
    p["timezone"] = _valid_tz(dem_tz) or _valid_tz(up_tz) or DEFAULT_TZ
    m = z.read(HF, r".*CustomMaxHeartRates\.csv$")
    if len(m):
        p["custom_max_hr"] = float(m.sort_values("value_time").custom_max_heart_rate_bpm.iloc[-1])
    h = z.read(PA + "Height/")
    if len(h):
        p["height_mm"] = float(h.sort_values("timestamp")["height millimeters"].iloc[-1])
    leg = z.read(HF, r".*UserLegacySettingData\.csv$")
    if len(leg):
        kv = dict(zip(leg.setting_name, leg.setting_value))
        obj = str(kv.get("weight objective", "")).upper()
        p["weight_goal"] = "lose" if "LOSE" in obj else "gain" if "GAIN" in obj else "maintain" if obj else None
    return p


_SIMPLE = [
    ("Daily Resting Heart Rate/", {"beats per minute": "resting_hr"}, "mean"),
    ("Daily Heart Rate Variability/", {
        "average heart rate variability milliseconds": "hrv_ms",
        "deep sleep root mean square of successive differences milliseconds": "hrv_deep_rmssd"}, "mean"),
    ("Daily Respiratory Rate/", {"breaths per minute": "resp_rate"}, "mean"),
    ("Daily Oxygen Saturation/", {
        "average percentage": "spo2_avg", "lower bound percentage": "spo2_low", "upper bound percentage": "spo2_high"}, "mean"),
    ("Daily Sleep Temperature Derivations/", {
        "nightly temperature celsius": "skin_temp_c", "baseline temperature celsius": "skin_temp_baseline_c"}, "mean"),
    ("Daily Readiness/", {"score": "readiness_score", "type": "readiness_level"}, "last"),
    ("Cardio Acute Chronic Workload Ratio/", {"ratio": "acwr", "label": "acwr_label"}, "last"),
]


def _daily(z: _Zip, tz: str) -> pd.DataFrame:
    cols = {}
    for prefix, mapping, how in _SIMPLE:
        d = z.read(PA + prefix)
        if d.empty:
            continue
        d["date"] = d["timestamp"].astype(str).str[:10]
        g = d.groupby("date").last() if how == "last" else d.groupby("date").mean(numeric_only=True)
        for src, dst in mapping.items():
            if src in g:
                cols[dst] = g[src]
    # minute-level files -> local-date sums
    def msum(prefix, mapping, pattern=r".*\.csv$"):
        d = z.read(PA + prefix, pattern)
        if d.empty:
            return
        d["date"] = _local_date(d["timestamp"], tz)
        g = d.groupby("date")[list(mapping)].sum()
        for src, dst in mapping.items():
            cols[dst] = g[src]
    msum("Active Zone Minutes/", {"total minutes": "active_zone_min"})
    msum("Cardio Load/", {"total": "cardio_load_total", "workout": "cardio_load_workout"})
    msum("Active Minutes/", {"light": "active_min_light", "moderate": "active_min_moderate", "very": "active_min_very"})
    msum("Calories/", {"calories": "calories"}, r".*calories_\d.*\.csv$")
    sd = z.read(PA + "Sedentary Period/")
    if len(sd):
        sd["date"] = _local_date(sd["start time"], tz)
        sd["m"] = (_utc(sd["end time"]) - _utc(sd["start time"])).dt.total_seconds() / 60
        cols["sedentary_min"] = sd.groupby("date").m.sum()
    # steps: never add sources together. Prefer a wearable's value, else the phone's.
    st = z.read(PA + "Steps/")
    if len(st):
        st["date"] = _local_date(st["timestamp"], tz)
        piv = st.groupby(["date", "data source"]).steps.sum().unstack()
        wear = [c for c in piv.columns if c not in PHONE_SOURCES]
        phone = [c for c in piv.columns if c in PHONE_SOURCES]
        w = piv[wear].max(axis=1) if wear else pd.Series(np.nan, index=piv.index)
        p = piv[phone].max(axis=1) if phone else pd.Series(np.nan, index=piv.index)
        cols["steps"] = w.where(w > 0, p)
        cols["steps_source"] = pd.Series(np.where(w > 0, "wearable", np.where(p.notna(), "phone", None)), index=piv.index)
    wt = z.read(PA + "Weight/")
    if len(wt):
        wt["date"] = _local_date(wt["timestamp"], tz)
        cols["weight_kg"] = wt.groupby("date")["weight grams"].mean() / 1000
    daily = pd.DataFrame(cols).sort_index()
    daily.index.name = "date"
    for c in ("hrv_ms", "hrv_deep_rmssd"):  # 0 means "no data" on partial nights
        if c in daily:
            daily[c] = daily[c].where(daily[c] > 0)
    return daily


def _hr_minute(z: _Zip) -> pd.DataFrame:
    parts = []
    for n in z.files(PA + "Heart Rate/", r".*heart_rate_\d{4}-\d{2}-\d{2}\.csv$"):
        with z.open(n) as f:
            d = pd.read_csv(f, usecols=["timestamp", "beats per minute"])
        if d.empty:
            continue
        d["ts"] = _utc(d["timestamp"]).dt.floor("min")
        g = d.groupby("ts")["beats per minute"].agg(bpm_avg="mean", bpm_min="min", bpm_max="max", n="count").reset_index()
        parts.append(g)
    cols = ["ts", "bpm_avg", "bpm_min", "bpm_max", "n"]
    if not parts:
        return pd.DataFrame(columns=cols)
    m = pd.concat(parts)
    m["w"] = m.bpm_avg * m.n
    out = m.groupby("ts").agg(w=("w", "sum"), n=("n", "sum"), bpm_min=("bpm_min", "min"), bpm_max=("bpm_max", "max")).reset_index()
    out["bpm_avg"] = out.w / out.n
    return out[cols].sort_values("ts").reset_index(drop=True)


def _sleep(z: _Zip, tz: str) -> pd.DataFrame:
    cols = ["start_ts", "end_ts", "sleep_type", "minutes_in_period", "minutes_asleep", "minutes_awake", "is_nap",
            "score_overall", "deep_min", "rem_min", "light_min", "awake_min", "source_ids"]
    sl = z.read(HF, r".*UserSleeps_.*\.csv$")
    if sl.empty:
        return pd.DataFrame(columns=cols)
    sl["start_ts"], sl["end_ts"] = _utc(sl.sleep_start), _utc(sl.sleep_end)
    sl = sl.sort_values("start_ts").reset_index(drop=True)
    # Each night is reported twice by two overlapping algorithms: group overlaps, keep the longest.
    gid, cur, end = [], -1, None
    for r in sl.itertuples():
        if end is None or r.start_ts > end:
            cur += 1
            end = r.end_ts
        else:
            end = max(end, r.end_ts)
        gid.append(cur)
    sl["g"] = gid
    keep = sl.loc[sl.groupby("g").minutes_in_sleep_period.idxmax()].copy()
    ids = sl.groupby("g").sleep_id.apply(lambda s: ",".join(str(x) for x in s))
    sc = z.read(HF, r".*UserSleepScores_.*\.csv$")
    smap = sc.drop_duplicates("sleep_id").set_index("sleep_id").overall_score if len(sc) else pd.Series(dtype=float)
    grp_score = sl.assign(sc=sl.sleep_id.map(smap)).groupby("g").sc.first()
    keep["score_overall"] = keep.sleep_id.map(smap).fillna(keep.g.map(grp_score))
    stg = z.read(HF, r".*UserSleepStages_.*\.csv$")
    if len(stg):
        stg["m"] = (_utc(stg.sleep_stage_end) - _utc(stg.sleep_stage_start)).dt.total_seconds() / 60
        piv = stg.pivot_table(index="sleep_id", columns="sleep_stage_type", values="m", aggfunc="sum")
    else:
        piv = pd.DataFrame()
    for stage, col in (("DEEP", "deep_min"), ("REM", "rem_min"), ("LIGHT", "light_min"), ("AWAKE", "awake_min")):
        v = keep.sleep_id.map(piv[stage]) if stage in piv else np.nan
        keep[col] = np.where(keep.sleep_type == "STAGES", v, np.nan)  # CLASSIC sessions have no real stages
    keep["is_nap"] = keep.start_ts.dt.tz_convert(tz).dt.hour.isin(NAP_HOURS)
    keep["source_ids"] = keep.g.map(ids)
    keep["minutes_in_period"] = keep.minutes_in_sleep_period
    keep = keep.rename(columns={})
    return keep[cols].sort_values("start_ts").reset_index(drop=True)


def _exercises(z: _Zip, hrm: pd.DataFrame) -> pd.DataFrame:
    cols = ["exercise_id", "start_ts", "end_ts", "activity", "log_type", "duration_min", "distance_m", "steps", "kcal",
            "avg_hr", "peak_hr", "cardio_load", "pace_s_per_km"]
    ex = z.read(HF, r".*UserExercises_.*\.csv$")
    if ex.empty:
        return pd.DataFrame(columns=cols)
    if "deletion_reason" in ex:
        ex = ex[ex.deletion_reason.isna() | (ex.deletion_reason == "UNSPECIFIED")]
    def first(*names):
        out = pd.Series(np.nan, index=ex.index)
        for n in names:
            if n in ex:
                out = out.fillna(ex[n])
        return out
    d = pd.DataFrame({"exercise_id": ex.exercise_id.astype(str)})
    d["start_ts"], d["end_ts"] = _utc(ex.exercise_start), _utc(ex.exercise_end)
    d["activity"], d["log_type"] = ex.activity_name, ex.log_type
    d["duration_min"] = (d.end_ts - d.start_ts).dt.total_seconds() / 60
    d["distance_m"] = first("tracker_total_distance_mm", "manually_logged_total_distance_mm", "summary_distance_mm") / 1000
    d["steps"] = first("tracker_total_steps", "manually_logged_total_steps", "summary_steps")
    d["kcal"] = first("tracker_total_calories", "manually_logged_total_calories", "summary_calories_kcal")
    d["avg_hr"] = first("tracker_avg_heart_rate", "summary_avg_heart_rate")
    d["peak_hr"] = first("tracker_peak_heart_rate")
    d["cardio_load"] = first("tracker_cardio_load", "summary_cardio_load")
    if len(hrm):  # fill missing HR stats from the minute series
        ts = hrm.ts.values
        for i, r in d.iterrows():
            if pd.notna(r.avg_hr) and pd.notna(r.peak_hr):
                continue
            lo, hi = np.searchsorted(ts, r.start_ts.floor("min").to_datetime64()), np.searchsorted(ts, r.end_ts.to_datetime64(), "right")
            m = hrm.iloc[lo:hi]
            if len(m) and m.n.sum() > 0:
                if pd.isna(r.avg_hr):
                    d.at[i, "avg_hr"] = (m.bpm_avg * m.n).sum() / m.n.sum()
                if pd.isna(r.peak_hr):
                    d.at[i, "peak_hr"] = m.bpm_max.max()
    d["pace_s_per_km"] = np.where(d.distance_m > 0, d.duration_min * 60 / (d.distance_m / 1000), np.nan)
    return d[cols].drop_duplicates("exercise_id").sort_values("start_ts").reset_index(drop=True)


def _vo2(z: _Zip) -> pd.DataFrame:
    v = z.read(PA + "Vo2 Max/")
    if v.empty:
        return pd.DataFrame(columns=["ts", "value", "error", "method"])
    return pd.DataFrame({"ts": _utc(v.timestamp), "value": v["vo2 max value"], "error": v.get("vo2 max error"),
                         "method": v.get("measurement method")})


def ingest_zip(source) -> Frames:
    """source: path or file-like object of a Takeout zip."""
    try:
        zf = zipfile.ZipFile(source)
    except zipfile.BadZipFile as e:
        raise IngestError("That file is not a valid zip.") from e
    with zf:
        return _build(_Zip(zf))


def ingest_dir(path: str) -> Frames:
    """path: a folder containing the extracted 'Takeout/Google Health/...' tree."""
    return _build(_Dir(path))


def _build(z: _Src) -> Frames:
    prof = _profile(z)
    tz = prof["timezone"]
    hrm = _hr_minute(z)
    daily = _daily(z, tz)
    last = hrm.ts.max().tz_convert(tz).strftime("%Y-%m-%d") if len(hrm) else (daily.index.max() if len(daily) else None)
    daily["is_partial"] = daily.index == last  # the export's last day is incomplete
    sleep, ex, vo2 = _sleep(z, tz), _exercises(z, hrm), _vo2(z)
    cal = z.read(HF, r".*CalibrationStatusForReadinessAndLoad\.csv$")
    afib = z.read(HF, r".*TakeoutIrnAfibAlertWindows\.csv$")
    stress = z.read(ROOT + "Stress Score/", r".*Stress Score\.csv$")
    stats = {
        "days": int(len(daily)), "date_min": daily.index.min() if len(daily) else None,
        "date_max": daily.index.max() if len(daily) else None, "last_day_partial": last,
        "sleep_sessions": int(len(sleep)), "exercises": int(len(ex)), "hr_minutes": int(len(hrm)),
        "calibration": ({r.feature: int(r.remaining_days) for r in cal.itertuples()} if len(cal) else {}),
        "afib_windows": int(len(afib)),
        "afib_flagged": int(afib.positive.astype(str).str.lower().eq("true").sum()) if len(afib) else 0,
        "stress_score_rows": int(len(stress)),
    }
    return Frames(prof, daily, sleep, hrm, ex, vo2, stats)
