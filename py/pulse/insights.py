"""Deterministic insight rules. Each rule returns {id, severity, headline, evidence, suggestion}. Cautious wording, never diagnostic."""
from __future__ import annotations

DISCLAIMER = "Consumer-tracker estimates, not medical advice. If something worries you, talk to a clinician."


def _i(id, sev, headline, evidence, suggestion=None):
    return {"id": id, "severity": sev, "headline": headline, "evidence": evidence, "suggestion": suggestion}


def build_insights(m: dict) -> list[dict]:
    out: list[dict] = []
    s, r, a, runs, vo2 = m.get("sleep", {}), m.get("recovery", {}), m.get("activity", {}), m.get("runs", {}), m.get("vo2", {})
    cov = m.get("coverage", {})
    if s.get("nights"):
        if (s["pct_nights_lt_6h"] >= 40) or s["asleep_h_mean"] < 6.5:
            out.append(_i("short_sleep", "action", f"You sleep {s['asleep_h_mean']:.1f} h on average",
                          f"{s['nights_lt_6h']} of {s['nights']} nights were under 6 h; only {s['nights_ge_7h']} reached 7 h.",
                          "Move lights-out earlier. Wake time barely changes, so bedtime is the lever."))
        if s["bedtime_sd_min"] > 60:
            out.append(_i("irregular_bedtime", "watch", f"Bedtime varies by about ±{s['bedtime_sd_min']:.0f} min",
                          f"Range {s['bedtime_earliest']}–{s['bedtime_latest']}, average {s['bedtime_mean']}.",
                          "Pick a target bedtime window and keep it within ~30 min."))
        w = s.get("weekend_vs_weekday")
        if w and (w["asleep_h_weekday"] - w["asleep_h_weekend"] >= 0.75 or w["bedtime_gap_min"] >= 60):
            out.append(_i("weekend_slip", "watch", "Fri/Sat nights are later and shorter",
                          f"{w['asleep_h_weekend']:.1f} h vs {w['asleep_h_weekday']:.1f} h on other nights; bedtime {w['bedtime_weekend']} vs {w['bedtime_weekday']}.",
                          "Protect Friday and Saturday bedtime, or plan a recovery nap earlier in the day."))
        if s.get("deep_pct") is not None:
            out.append(_i("sleep_quality", "info", "Sleep quality looks fine; quantity is the issue" if s["asleep_h_mean"] < 7 else "Sleep stage mix looks typical",
                          f"Deep {s['deep_pct']:.0f}%, REM {s['rem_pct']:.0f}% of sleep, efficiency {s['efficiency_pct']:.0f}% (Fitbit stage estimates, not lab-grade)."))
    rhr, hrv, lr, rd = r.get("rhr"), r.get("hrv"), r.get("load_ratio"), r.get("readiness")
    strain = []
    if lr and lr["latest"] is not None and lr["latest"] >= 1.3:
        strain.append(f"load ratio {lr['latest']:.2f} ({lr.get('latest_label')})")
    if rd and rd.get("change_last7") is not None and rd["change_last7"] <= -15:
        strain.append(f"readiness down {abs(rd['change_last7']):.0f} points over the last week")
    if rhr and hrv and rhr["last7_mean"] >= rhr["baseline"] + 3 and hrv["last7_mean"] <= hrv["baseline"] * 0.85:
        strain.append("resting HR up and HRV down versus your baseline")
    if strain:
        out.append(_i("strain", "action", "Your body shows signs of accumulated strain", "; ".join(strain) + ".",
                      "Take a rest day or two, keep runs easy, and watch whether resting HR returns toward "
                      f"{rhr['baseline']:.0f} bpm." if rhr else "Take a rest day or two and keep runs easy."))
    elif rhr:
        out.append(_i("recovery_ok", "info", "No clear strain signal", f"Resting HR {rhr['latest']:.0f} bpm (best {rhr['min']:.0f})."))
    if runs.get("summary", {}).get("share_time_above_80pct_max") and runs["summary"]["share_time_above_80pct_max"] > 50:
        out.append(_i("hard_running", "watch", "Most of your running time is at a hard effort",
                      f"{runs['summary']['share_time_above_80pct_max']:.0f}% of run time was above 80% of max HR.",
                      "Make roughly 2 of 3 runs easy (conversational, ~70-75% of max HR) and add at most one interval session a week."))
    if runs.get("summary", {}).get("longest_consecutive_run_days", 0) >= 3:
        out.append(_i("run_streak", "watch", f"{runs['summary']['longest_consecutive_run_days']} runs in a row",
                      "Back-to-back hard days leave little time to adapt.", "Insert a rest or easy-walk day after two runs."))
    lst = [x for x in runs.get("list", []) if x.get("km") and x["km"] >= 4.5 and x.get("pace_min_per_km") and x.get("avg_hr")]
    if len(lst) >= 2 and abs(lst[-1]["pace_min_per_km"] - lst[0]["pace_min_per_km"]) <= 1.1 and lst[0]["avg_hr"] - lst[-1]["avg_hr"] >= 4:
        out.append(_i("fitness_up", "info", "Same or faster pace at a lower heart rate: fitness is likely improving",
                      f"{lst[0]['date']}: {lst[0]['pace_min_per_km']:.2f} min/km at {lst[0]['avg_hr']:.0f} bpm; "
                      f"{lst[-1]['date']}: {lst[-1]['pace_min_per_km']:.2f} min/km at {lst[-1]['avg_hr']:.0f} bpm."))
    az = a.get("active_zone")
    if az:
        if az["per_week"] > 300:
            out.append(_i("high_volume", "info", f"Very high activity volume (~{az['per_week']:.0f} Active Zone Minutes a week)",
                          "Guideline is 150 moderate-equivalent minutes; above ~300 more rest becomes important.",
                          "Keep a recovery buffer while sleep is short."))
        elif az["per_week"] < 150:
            out.append(_i("low_volume", "watch", f"Activity below guideline (~{az['per_week']:.0f} Active Zone Minutes a week)", "Guideline is 150+.",
                          "Add brisk walking or an easy run."))
    for c in m.get("correlations", []):
        if c["pair"] == "eve_hr~hrv" and c["p"] < 0.05 and c["rho"] <= -0.5:
            out.append(_i("evening_arousal", "watch", "Higher evening heart rate went with lower HRV that night",
                          f"rho {c['rho']:.2f}, p {c['p']:.3f}, n {c['n']} (exploratory).", "Try a calmer wind-down; note caffeine, late meals, screens."))
    g = vo2.get("google")
    if g:
        rb = vo2.get("run_based_latest")
        ev = f"Google estimate {g['value']:.1f} ± {g['error']:.1f}" + (f"; run-based cross-check {rb['low']:.1f}-{rb['high']:.1f}" if rb else "")
        out.append(_i("vo2", "info", f"VO2 max about {g['value']:.0f} mL/kg/min" + (f" ({vo2['category']} for your age)" if vo2.get("category") else ""), ev,
                      "Raise it with one interval session a week plus easy volume; retest after a rested week (fatigue can bias it low)."))
    # data quality
    dq = []
    if cov.get("partial_days"):
        dq.append(f"last day ({', '.join(cov['partial_days'])}) is partial and excluded from daily averages")
    if cov.get("nights_without_stages"):
        dq.append(f"no stage data for {', '.join(cov['nights_without_stages'])}")
    if cov.get("hrv_missing"):
        dq.append(f"no HRV for {', '.join(cov['hrv_missing'])}")
    if cov.get("nights_missing"):
        dq.append(f"no sleep recorded for {', '.join(cov['nights_missing'])}")
    if any(v for v in (r.get("calibration_remaining_days") or {}).values()):
        dq.append("Google is still calibrating readiness/load")
    if not cov.get("stress_score_available", True):
        dq.append("Google did not provide a stress score")
    if cov.get("irregular_rhythm_flagged"):
        dq.append(f"Google flagged {cov['irregular_rhythm_flagged']} irregular-rhythm windows; consider checking with a clinician")
    elif cov.get("irregular_rhythm_windows"):
        dq.append(f"irregular-rhythm screening: {cov['irregular_rhythm_windows']} windows checked, none flagged")
    if dq:
        out.append(_i("data_quality", "info", "Data notes", "; ".join(dq) + "."))
    out.append(_i("disclaimer", "info", "About these numbers", DISCLAIMER))
    return out
