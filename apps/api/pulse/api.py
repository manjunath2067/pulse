"""Minimal API (Phase 1): upload a zip, poll the import job, fetch the report. Auth: bearer token."""
from __future__ import annotations

import os
import tempfile
import threading
from functools import lru_cache

from fastapi import Depends, FastAPI, File, Header, HTTPException, Query, UploadFile

from . import db
from .service import report_from_db, run_import

app = FastAPI(title="Pulse API", version="0.1.0")
MAX_MB = int(os.getenv("PULSE_MAX_UPLOAD_MB", "2048"))


@lru_cache
def engine():
    e = db.make_engine()
    db.init_db(e)
    return e


def auth(authorization: str | None = Header(default=None)):
    token = os.getenv("PULSE_API_TOKEN")
    if not token:
        if os.getenv("PULSE_DEV") == "1":
            return
        raise HTTPException(503, "Server not configured: set PULSE_API_TOKEN (or PULSE_DEV=1 for local dev).")
    if authorization != f"Bearer {token}":
        raise HTTPException(401, "Unauthorized")


@app.get("/api/health")
def health():
    return {"ok": True}


@app.post("/api/imports", dependencies=[Depends(auth)], status_code=202)
async def upload(file: UploadFile = File(...)):
    if not (file.filename or "").lower().endswith(".zip"):
        raise HTTPException(400, "Please upload the .zip file from Google Takeout.")
    fd, path = tempfile.mkstemp(suffix=".zip")
    size = 0
    with os.fdopen(fd, "wb") as out:
        while chunk := await file.read(1024 * 1024):
            size += len(chunk)
            if size > MAX_MB * 1024 * 1024:
                out.close(); os.remove(path)
                raise HTTPException(413, f"File is larger than {MAX_MB} MB.")
            out.write(chunk)
    iid = db.create_import(engine(), file.filename)
    threading.Thread(target=run_import, args=(engine(), path, iid, True), daemon=True).start()
    return {"id": iid, "status": "queued"}


@app.get("/api/imports", dependencies=[Depends(auth)])
def imports():
    return db.list_imports(engine())


@app.get("/api/imports/{import_id}", dependencies=[Depends(auth)])
def import_status(import_id: int):
    r = db.get_import(engine(), import_id)
    if not r:
        raise HTTPException(404, "Import not found")
    return r


@app.get("/api/report", dependencies=[Depends(auth)])
def report(start: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$"), end: str | None = Query(None, pattern=r"^\d{4}-\d{2}-\d{2}$")):
    try:
        return report_from_db(engine(), start, end)
    except ValueError as e:
        raise HTTPException(404, str(e))
