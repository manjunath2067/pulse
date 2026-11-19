import time

import pytest
from fastapi.testclient import TestClient

from .conftest import make_zip


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("PULSE_DB_URL", f"sqlite:///{tmp_path}/api.db")
    monkeypatch.setenv("PULSE_API_TOKEN", "secret")
    from pulse import api
    api.engine.cache_clear()
    return TestClient(api.app)


H = {"Authorization": "Bearer secret"}


def test_requires_token(client):
    assert client.get("/api/imports").status_code == 401
    assert client.get("/api/health").status_code == 200


def test_rejects_non_zip(client):
    r = client.post("/api/imports", headers=H, files={"file": ("a.txt", b"x")})
    assert r.status_code == 400


def test_upload_poll_report(client):
    r = client.post("/api/imports", headers=H, files={"file": ("takeout.zip", make_zip(4))})
    assert r.status_code == 202
    iid = r.json()["id"]
    for _ in range(100):
        s = client.get(f"/api/imports/{iid}", headers=H).json()
        if s["status"] in ("done", "failed"):
            break
        time.sleep(0.1)
    assert s["status"] == "done", s
    rep = client.get("/api/report", headers=H).json()
    assert rep["metrics"]["sleep"]["nights"] == 4 and rep["insights"]
    assert client.get("/api/report?start=bad", headers=H).status_code == 422


def test_bad_zip_reports_plain_error(client):
    r = client.post("/api/imports", headers=H, files={"file": ("takeout.zip", b"not a zip")})
    iid = r.json()["id"]
    for _ in range(100):
        s = client.get(f"/api/imports/{iid}", headers=H).json()
        if s["status"] != "queued" and s["status"] != "running":
            break
        time.sleep(0.1)
    assert s["status"] == "failed" and "valid zip" in s["error"]
