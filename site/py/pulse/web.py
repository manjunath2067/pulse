"""Entry points used by the in-browser (Pyodide) build."""
import json

from .ingest import WANTED_RX, ingest_dir
from .insights import build_insights
from .metrics import compute_report


def wanted_members(joined: str) -> str:
    """Newline-joined zip member names -> JSON list of the ones worth extracting."""
    return json.dumps([n for n in joined.split("\n") if WANTED_RX.match(n)])


def analyze_dir(path: str) -> str:
    m = compute_report(ingest_dir(path))
    return json.dumps({"metrics": m, "insights": build_insights(m)}, default=str)
