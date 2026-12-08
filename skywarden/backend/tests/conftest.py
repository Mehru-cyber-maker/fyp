import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import load_settings  # noqa: E402
from app.engine import Engine  # noqa: E402

PW = "Test-pass-12345"


@pytest.fixture()
def engine(tmp_path):
    e = Engine(load_settings(data_dir=tmp_path, autostart=False, demo_password=PW))
    e.prepare()
    yield e
    e.db.close()


@pytest.fixture()
def client(tmp_path):
    from fastapi.testclient import TestClient
    from app.main import create_app
    with TestClient(create_app(load_settings(data_dir=tmp_path, autostart=False, demo_password=PW))) as c:
        yield c


def login(client, role):
    r = client.post("/api/auth/login", json={"email": f"{role}@skywarden.local", "password": PW})
    assert r.status_code == 200, r.text
    return {"Authorization": "Bearer " + r.json()["token"]}
