"""Metrics engine: pure functions over Frames (no I/O). All dates/times are local (profile timezone)."""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

from .ingest import DEFAULT_TZ, Frames

LABELS = ["very poor", "poor", "fair", "good", "excellent", "superior"]
# APPROXIMATE Cooper-style lower bounds (poor, fair, good, excellent, superior). Sources differ; edit as you like.
NORMS = {
    "male": {(20, 29): (33.0, 36.5, 42.5, 46.5, 52.5), (30, 39): (31.5, 35.5, 41.0, 45.0, 51.0),
             (40, 49): (30.2, 33.6, 38.5, 43.8, 48.9), (50, 59): (26.1, 31.0, 35.8, 41.0, 45.3),
             (60, 120): (20.5, 26.1, 32.3, 36.4, 44.2)},
    "female": {(20, 29): (28.0, 31.0, 35.0, 39.0, 43.0), (30, 39): (26.0, 28.9, 32.9, 36.9, 41.0),
               (40, 49): (24.5, 27.0, 31.5, 35.7, 39.7), (50, 59): (21.3, 24.5, 28.7, 32.5, 36.7),
               (60, 120): (19.0, 21.0, 25.0, 30.0, 35.0)},
}


def _betacf(a, b, x):
    qab, qap, qam, c = a + b, a + 1, a - 1, 1.0
    d = 1 - qab * x / qap
    d = 1e-300 if abs(d) < 1e-300 else d
    d = 1 / d
    h = d
    for k in range(1, 300):
        k2 = 2 * k
        for aa in (k * (b - k) * x / ((qam + k2) * (a + k2)), -(a + k) * (qab + k) * x / ((a + k2) * (qap + k2))):
            d = 1 + aa * d
            d = 1e-300 if abs(d) < 1e-300 else d
            c = 1 + aa / c
            c = 1e-300 if abs(c) < 1e-300 else c
            d = 1 / d
            de = d * c
            h *= de
        if abs(de - 1) < 3e-14:
            break
    return h


def _betai(a, b, x):
    if x <= 0:
        return 0.0
    if x >= 1:
        return 1.0
    bt = math.exp(math.lgamma(a + b) - math.lgamma(a) - math.lgamma(b) + a * math.log(x) + b * math.log(1 - x))
    return bt * _betacf(a, b, x) / a if x < (a + 1) / (a + b + 2) else 1 - bt * _betacf(b, a, 1 - x) / b


def spearmanr(x, y):
    """Spearman rho and two-sided p (t approximation, same as scipy). Pure Python so it runs in the browser."""
    x, y = pd.Series(list(x)), pd.Series(list(y))
    r, n = float(x.rank().corr(y.rank())), len(x)
    if abs(r) >= 1:
        return r, 0.0
    t = r * math.sqrt((n - 2) / (1 - r * r))
    return r, _betai((n - 2) / 2, 0.5, (n - 2) / ((n - 2) + t * t))


def tanaka_max_hr(age: float) -> float:
    return 208 - 0.7 * age


def run_vo2max(distance_m, minutes, avg_hr, rhr, max_hr):
    """ACSM running equation + heart-rate-reserve scaling. Valid for steady, flat running only."""
    speed = distance_m / minutes  # m/min
    vo2_at_pace = 0.2 * speed + 3.5
    pct = (avg_hr - rhr) / (max_hr - rhr)
    return None if pct <= 0 else (vo2_at_pace - 3.5) / pct + 3.5


def uth_vo2max(max_hr, rhr):
    return 15.3 * max_hr / rhr


def vo2_category(value, age, sex):
    for (lo, hi), cuts in NORMS.get(sex or "", {}).items():
        if lo <= age <= hi:
            return LABELS[sum(value >= c for c in cuts)]
    return None


def _age(birth, on):
    if not birth:
        return None
    b, o = pd.Timestamp(birth), pd.Timestamp(on)
    return o.year - b.year - ((o.month, o.day) < (b.month, b.day))


def _clock(m):
    m = m % 1440
    return f"{int(m // 60):02d}:{int(m % 60):02d}"


def _shift(idx, days):
    return (pd.to_datetime(idx) + pd.Timedelta(days=days)).strftime("%Y-%m-%d")


def _sp(a, b, name, min_n=8):
    d = pd.concat([a, b], axis=1).dropna()
    if len(d) < min_n or d.iloc[:, 0].nunique() < 3 or d.iloc[:, 1].nunique() < 3:
        return None
    r, p = spearmanr(d.iloc[:, 0], d.iloc[:, 1])
    return {"pair": name, "rho": float(r), "p": float(p), "n": int(len(d))}


def _sleep_tables(fr, tz, start, end):
    s = fr.sleep
    if s.empty:
        return pd.DataFrame(), pd.DataFrame()
    s = s.copy()
    sl, el = s.start_ts.dt.tz_convert(tz), s.end_ts.dt.tz_convert(tz)
    s["date"] = el.dt.strftime("%Y-%m-%d")
    s["bed_off"] = (sl.dt.hour * 60 + sl.dt.minute - 18 * 60) % 1440  # minutes after 18:00
    s["wake_min"] = el.dt.hour * 60 + el.dt.minute
    s["wake_dow"] = el.dt.dayofweek
    s["eff"] = s.minutes_asleep / s.minutes_in_period * 100
    inr = (s.date >= start) & (s.date <= end)
    nights = s[inr & ~s.is_nap].sort_values("minutes_asleep").drop_duplicates("date", keep="last").sort_values("date")
    return nights.set_index("date"), s[inr & s.is_nap]


def _sleep_stats(n, naps):
    if n.empty:
        return {"nights": 0}
    a, st = n.minutes_asleep, n[(n.sleep_type == "STAGES")].dropna(subset=["deep_min"])
    wk = n.wake_dow >= 5  # wake on Sat/Sun = Fri & Sat nights
    out = {
        "nights": len(n), "nights_with_stages": len(st), "naps": len(naps),
        "nap_minutes_total": float(naps.minutes_asleep.sum()) if len(naps) else 0.0,
        "asleep_h_mean": a.mean() / 60, "asleep_h_min": a.min() / 60, "asleep_h_max": a.max() / 60, "asleep_h_sd": a.std() / 60,
        "nights_lt_6h": int((a < 360).sum()), "nights_ge_7h": int((a >= 420).sum()), "pct_nights_lt_6h": (a < 360).mean() * 100,
        "time_in_bed_h_mean": n.minutes_in_period.mean() / 60, "efficiency_pct": n.eff.mean(),
        "bedtime_mean": _clock(18 * 60 + n.bed_off.mean()), "bedtime_sd_min": n.bed_off.std(),
        "bedtime_earliest": _clock(18 * 60 + n.bed_off.min()), "bedtime_latest": _clock(18 * 60 + n.bed_off.max()),
        "wake_mean": _clock(n.wake_min.mean()), "wake_sd_min": n.wake_min.std(),
        "score_mean": n.score_overall.mean(), "score_min": n.score_overall.min(), "score_max": n.score_overall.max(),
    }
    if len(st):
        out.update({"deep_min_mean": st.deep_min.mean(), "rem_min_mean": st.rem_min.mean(), "light_min_mean": st.light_min.mean(),
                    "awake_min_mean": st.awake_min.mean(), "deep_pct": (st.deep_min / st.minutes_asleep).mean() * 100,
                    "rem_pct": (st.rem_min / st.minutes_asleep).mean() * 100, "light_pct": (st.light_min / st.minutes_asleep).mean() * 100})
    if wk.any() and (~wk).any():
        out["weekend_vs_weekday"] = {
            "weekend_nights": int(wk.sum()), "weekday_nights": int((~wk).sum()),
            "asleep_h_weekend": a[wk].mean() / 60, "asleep_h_weekday": a[~wk].mean() / 60,
            "bedtime_weekend": _clock(18 * 60 + n.bed_off[wk].mean()), "bedtime_weekday": _clock(18 * 60 + n.bed_off[~wk].mean()),
            "bedtime_gap_min": n.bed_off[wk].mean() - n.bed_off[~wk].mean()}
    sc = n.score_overall.dropna()
    if len(sc):
        out["best_night"] = {"date": sc.idxmax(), "score": sc.max()}
        out["worst_night"] = {"date": sc.idxmin(), "score": sc.min()}
    return out


def _recovery(D, calib):
    def tr(s):
        s = s.dropna()
        return s
    out = {}
    r = tr(D.resting_hr) if "resting_hr" in D else pd.Series(dtype=float)
    if len(r):
        low3 = r.nsmallest(3).mean()
        slope = float(np.polyfit(range(min(8, len(r))), r.tail(8).values, 1)[0]) if len(r) >= 4 else None
        out["rhr"] = {"first": r.iloc[0], "latest": r.iloc[-1], "min": r.min(), "min_date": r.idxmin(), "mean": r.mean(),
                      "last7_mean": r.tail(7).mean(), "baseline": low3, "slope_bpm_per_day_last8": slope}
    h = tr(D.hrv_ms) if "hrv_ms" in D else pd.Series(dtype=float)
    if len(h):
        out["hrv"] = {"median": h.median(), "mean": h.mean(), "peak": h.max(), "peak_date": h.idxmax(), "latest": h.iloc[-1],
                      "last7_mean": h.tail(7).mean(), "baseline": h.median()}
    if "resting_hr" in D and "hrv_ms" in D:
        out["rhr_hrv_corr"] = _sp(D.resting_hr, D.hrv_ms, "rhr~hrv", 5)
    for col, key in (("resp_rate", "resp_rate"), ("spo2_avg", "spo2")):
        if col in D and D[col].notna().any():
            out[key] = {"mean": D[col].mean(), "min": D[col].min(), "max": D[col].max()}
    if "spo2_low" in D and D.spo2_low.notna().any():
        out["spo2"]["lowest_nightly_lower_bound"] = D.spo2_low.min()
    if "skin_temp_c" in D and "skin_temp_baseline_c" in D:
        dev = (D.skin_temp_c - D.skin_temp_baseline_c).dropna()
        if len(dev):
            out["skin_temp"] = {"latest_dev_c": dev.iloc[-1], "max_abs_dev_c": dev.abs().max(), "nights_beyond_1c": int((dev.abs() > 1).sum())}
    if "readiness_score" in D and D.readiness_score.notna().any():
        rd = D.readiness_score.dropna()
        out["readiness"] = {"first": rd.iloc[0], "latest": rd.iloc[-1], "min": rd.min(), "max": rd.max(),
                            "change_last7": float(rd.iloc[-1] - rd.iloc[max(0, len(rd) - 8)]) if len(rd) > 1 else None,
                            "latest_level": D.readiness_level.dropna().iloc[-1] if "readiness_level" in D and D.readiness_level.notna().any() else None}
    if "acwr" in D and D.acwr.notna().any():
        a = D.acwr.dropna()
        out["load_ratio"] = {"latest": a.iloc[-1], "max": a.max(), "latest_label": D.acwr_label.dropna().iloc[-1] if D.acwr_label.notna().any() else None}
    out["calibration_remaining_days"] = calib or {}
    return out


def _activity(F, daily, start):
    out = {}
    if F.empty:
        return out
    if "steps" in F and F.steps.notna().any():
        s = F.steps.dropna()
        dow = pd.to_datetime(s.index).dayofweek
        out["steps"] = {"days": len(s), "mean": s.mean(), "median": s.median(), "min": s.min(), "max": s.max(),
                        "days_ge_10k": int((s >= 10000).sum()), "weekday_mean": s[dow < 5].mean() if (dow < 5).any() else None,
                        "weekend_mean": s[dow >= 5].mean() if (dow >= 5).any() else None}
        prior = daily.steps[daily.index < start].dropna() if "steps" in daily else pd.Series(dtype=float)
        if len(prior):
            out["steps"]["prior_monthly_means"] = {str(k): float(v) for k, v in prior.groupby(prior.index.str[:7]).mean().items()}
    if "active_zone_min" in F and F.active_zone_min.notna().any():
        z = F.active_zone_min.fillna(0)
        out["active_zone"] = {"total": z.sum(), "per_week": z.sum() / len(z) * 7, "per_day_mean": z.mean()}
    if "sedentary_min" in F:
        out["sedentary_min_mean"] = F.sedentary_min.mean()
    if "calories" in F:
        out["calories_mean"] = F.calories.mean()
    return out


def _runs(fr, tz, start, end, max_hr):
    ex = fr.exercises
    if ex.empty:
        return [], {}
    e = ex[ex.activity.str.contains("run", case=False, na=False)].copy()
    e["date"] = e.start_ts.dt.tz_convert(tz).dt.strftime("%Y-%m-%d")
    e = e[(e.date >= start) & (e.date <= end) & (e.duration_min >= 10)].sort_values("start_ts")
    rows, hm = [], fr.hr_minute
    above = tot = 0
    for r in e.itertuples():
        row = {"date": r.date, "start": r.start_ts.tz_convert(tz).strftime("%H:%M"), "minutes": r.duration_min,
               "km": r.distance_m / 1000 if r.distance_m == r.distance_m else None,
               "pace_min_per_km": r.pace_s_per_km / 60 if r.pace_s_per_km == r.pace_s_per_km else None,
               "avg_hr": r.avg_hr if r.avg_hr == r.avg_hr else None, "peak_hr": r.peak_hr if r.peak_hr == r.peak_hr else None}
        row["pct_max_hr"] = row["avg_hr"] / max_hr * 100 if (row["avg_hr"] and max_hr) else None
        rows.append(row)
        if max_hr and len(hm):
            m = hm[(hm.ts >= r.start_ts.floor("min")) & (hm.ts <= r.end_ts)]
            above += int((m.bpm_avg > 0.8 * max_hr).sum())
            tot += len(m)
    dates = pd.to_datetime(sorted({r["date"] for r in rows}))
    streak = best = 0
    for i, d in enumerate(dates):
        streak = streak + 1 if i and (d - dates[i - 1]).days == 1 else 1
        best = max(best, streak)
    summary = {"count": len(rows), "share_time_above_80pct_max": above / tot * 100 if tot else None, "longest_consecutive_run_days": best}
    return rows, summary


def _vo2(fr, tz, F, runs, max_hr, age, sex, rhr_stats):
    out = {"max_hr_used": max_hr}
    v = fr.vo2
    if len(v):
        last = v.sort_values("ts").iloc[-1]
        out["google"] = {"value": last.value, "error": last.error, "date": last.ts.tz_convert(tz).strftime("%Y-%m-%d")}
        if age and fr.profile.get("sex"):
            out["category"] = vo2_category(last.value, age, fr.profile["sex"])
        w = F.weight_kg.dropna() if "weight_kg" in F else pd.Series(dtype=float)
        if len(w):
            wt = float(w.iloc[-1])
            out["weight_kg"] = wt
            out["absolute_l_per_min"] = last.value * wt / 1000
            out["if_5kg_lighter"] = last.value * wt / (wt - 5)
    if rhr_stats and max_hr:
        lo, hi = rhr_stats["min"], rhr_stats["latest"]
        out["uth_range"] = [uth_vo2max(max_hr, max(lo, hi)), uth_vo2max(max_hr, min(lo, hi))]
        est = []
        for r in runs:  # steady running only: >=20 min, pace <= 7.5 min/km, >= 60% of HR reserve
            if r["km"] and r["avg_hr"] and r["minutes"] >= 20 and r["pace_min_per_km"] <= 7.5:
                vals = [run_vo2max(r["km"] * 1000, r["minutes"], r["avg_hr"], x, max_hr) for x in (lo, hi)]
                if all(vals) and (r["avg_hr"] - lo) / (max_hr - lo) >= 0.6:
                    est.append({"date": r["date"], "low": min(vals), "high": max(vals)})
        out["run_estimates"] = est
        if est:
            out["run_based_latest"] = est[-1]
    return out


def _json(o):
    if isinstance(o, dict):
        return {str(k): _json(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_json(v) for v in o]
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (float, np.floating)):
        return None if (math.isnan(o) or math.isinf(o)) else round(float(o), 3)
    if isinstance(o, (np.bool_,)):
        return bool(o)
    return None if o is pd.NaT else o


def compute_report(fr: Frames, start: str | None = None, end: str | None = None) -> dict:
    daily = fr.daily
    if daily is None or daily.empty:
        raise ValueError("No data to analyse. Import a Takeout zip first.")
    tz = fr.profile.get("timezone") or DEFAULT_TZ
    first = fr.hr_minute.ts.min().tz_convert(tz).strftime("%Y-%m-%d") if len(fr.hr_minute) else daily.index.min()
    start, end = start or first, end or daily.index.max()
    D = daily.loc[start:end]
    F = D[~D.is_partial]  # activity totals exclude the partial last day; sleep-derived metrics use all days
    age = _age(fr.profile.get("birth_date"), end)
    max_hr = fr.profile.get("custom_max_hr") or (tanaka_max_hr(age) if age else None)
    nights, naps = _sleep_tables(fr, tz, start, end)
    sleep = _sleep_stats(nights, naps)
    rec = _recovery(D, fr.stats.get("calibration"))
    act = _activity(F, daily, start)
    runs, run_sum = _runs(fr, tz, start, end, max_hr)
    vo2 = _vo2(fr, tz, F, runs, max_hr, age, fr.profile.get("sex"), rec.get("rhr"))

    # --- exploratory correlations (night level, keyed by wake date)
    corr, late = [], None
    if len(nights):
        nt = pd.DataFrame({"sleep_h": nights.minutes_asleep / 60, "score": nights.score_overall, "bed_off": nights.bed_off,
                           "deep": nights.deep_min})
        nt["hrv"], nt["rhr"] = D.hrv_ms.reindex(nt.index), D.resting_hr.reindex(nt.index)
        prev = lambda s: pd.Series(s.values, index=_shift(s.index, 1)).reindex(nt.index)
        nt["prev_azm"] = prev(daily.active_zone_min) if "active_zone_min" in daily else np.nan
        nt["prev_steps"] = prev(daily.steps) if "steps" in daily else np.nan
        if len(fr.hr_minute):
            h = fr.hr_minute.copy()
            loc = h.ts.dt.tz_convert(tz)
            h["date"], h["hour"] = loc.dt.strftime("%Y-%m-%d"), loc.dt.hour
            eve = h[h.hour >= 20].groupby("date").bpm_avg.mean()
            nt["eve_hr"] = pd.Series(eve.values, index=_shift(eve.index, 1)).reindex(nt.index)
        else:
            nt["eve_hr"] = np.nan
        pairs = [("bed_off", "sleep_h"), ("bed_off", "score"), ("eve_hr", "hrv"), ("eve_hr", "score"), ("prev_azm", "hrv"),
                 ("prev_azm", "rhr"), ("prev_azm", "score"), ("prev_steps", "score"), ("sleep_h", "hrv")]
        corr = [c for c in (_sp(nt[a], nt[b], f"{a}~{b}") for a, b in pairs) if c]
        ex = fr.exercises
        if len(ex):
            st = ex.start_ts.dt.tz_convert(tz)
            ld = set(_shift(st[st.dt.hour >= 21].dt.strftime("%Y-%m-%d").unique(), 1))
            flag = nt.index.isin(ld)
            if flag.any() and (~flag).any():
                late = {"nights_after_late_exercise": int(flag.sum()), "other_nights": int((~flag).sum()),
                        **{f"{c}_late": nt[c][flag].mean() for c in ("sleep_h", "score", "deep")},
                        **{f"{c}_other": nt[c][~flag].mean() for c in ("sleep_h", "score", "deep")}}

    series = {
        "nights": [{"date": d, "bedtime": _clock(18 * 60 + r.bed_off), "wake": _clock(r.wake_min), "asleep_min": r.minutes_asleep,
                    "efficiency": r.eff, "score": r.score_overall, "deep": r.deep_min, "rem": r.rem_min, "light": r.light_min,
                    "awake": r.awake_min, "type": r.sleep_type} for d, r in nights.iterrows()],
        "daily": [{"date": d, **{c: r[c] for c in ("resting_hr", "hrv_ms", "readiness_score", "acwr", "steps", "active_zone_min",
                                                     "spo2_avg", "resp_rate", "skin_temp_c", "is_partial") if c in D}}
                  for d, r in D.iterrows()],
    }
    all_dates = pd.date_range(start, end).strftime("%Y-%m-%d")
    cov = {"days_in_period": len(all_dates), "partial_days": list(D.index[D.is_partial]),
           "nights_missing": [d for d in all_dates if d not in nights.index and d != D.index.max()],
           "hrv_missing": [d for d in D.index if "hrv_ms" in D and pd.isna(D.hrv_ms[d])],
           "nights_without_stages": [d for d, r in nights.iterrows() if r.sleep_type != "STAGES"],
           "stress_score_available": bool(fr.stats.get("stress_score_rows", 0)),
           "irregular_rhythm_windows": fr.stats.get("afib_windows"), "irregular_rhythm_flagged": fr.stats.get("afib_flagged")}
    return _json({"meta": {"start": start, "end": end, "timezone": tz, "age": age, "sex": fr.profile.get("sex"), "max_hr": max_hr},
                  "coverage": cov, "sleep": sleep, "recovery": rec, "activity": act, "runs": {"summary": run_sum, "list": runs},
                  "vo2": vo2, "correlations": corr, "late_exercise": late, "series": series})
