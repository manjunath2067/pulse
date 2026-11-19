import argparse
import json
import sys

from . import db
from .ingest import IngestError, ingest_zip
from .service import report_from_db, report_from_frames, run_import


def main(argv=None):
    p = argparse.ArgumentParser("pulse", description="Personal health report engine")
    p.add_argument("--db", help="database URL (default $PULSE_DB_URL or sqlite:///pulse.db)")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("init-db")
    i = sub.add_parser("ingest", help="import a Takeout zip into the database")
    i.add_argument("zip")
    r = sub.add_parser("report", help="compute the report from the database")
    r.add_argument("--start"); r.add_argument("--end"); r.add_argument("--out", default="-")
    a = sub.add_parser("analyze", help="quick analysis of a zip, no database")
    a.add_argument("zip"); a.add_argument("--start"); a.add_argument("--end"); a.add_argument("--out", default="-")
    args = p.parse_args(argv)
    try:
        if args.cmd == "analyze":
            out = report_from_frames(ingest_zip(args.zip), args.start, args.end)
        else:
            eng = db.make_engine(args.db)
            db.init_db(eng)
            if args.cmd == "init-db":
                print("database ready"); return 0
            if args.cmd == "ingest":
                iid = db.create_import(eng, args.zip.split("/")[-1])
                run_import(eng, args.zip, iid)
                imp = db.get_import(eng, iid)
                if imp["status"] != "done":
                    print("Import failed:", imp["error"], file=sys.stderr); return 1
                print(json.dumps({"import_id": iid, **imp["stats"]}, indent=2, default=str)); return 0
            out = report_from_db(eng, args.start, args.end)
    except (IngestError, ValueError) as e:
        print("Error:", e, file=sys.stderr); return 1
    text = json.dumps(out, indent=2, default=str)
    if args.out == "-":
        print(text)
    else:
        open(args.out, "w").write(text); print("wrote", args.out)
    return 0
