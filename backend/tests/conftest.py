import os
import tempfile
import time

folder = tempfile.mkdtemp()
os.environ |= {
    "DATABASE_URL": os.environ.get("TEST_DATABASE_URL") or f"sqlite:///{folder}/test.db",
    "SESSION_SECRET": "test-secret-that-is-long-enough-to-pass",
    "ENVIRONMENT": "test",
}

import pytest
from fastapi.testclient import TestClient

from arfl import auth, projects
from arfl.db import Base, engine
from arfl.main import app
from arfl.runner import manager

manager.pace = 0.002
QUICK = {"clients": 6, "rounds": 5, "buffer_size": 3, "local_epochs": 1}


@pytest.fixture
def clean_state():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    for limit in (auth.login_limit, auth.signup_limit, projects.code_limit):
        limit.hits.clear()
    yield
    for run_id in list(manager.live):
        manager.stop(run_id)
    deadline = time.time() + 20
    while manager.live and time.time() < deadline:
        time.sleep(0.02)


@pytest.fixture
def person(clean_state):
    """Return a factory for signed-in clients, one cookie jar each."""

    def make(name: str) -> TestClient:
        client = TestClient(app)
        body = {"name": name, "email": f"{name}@example.com", "password": "correct horse"}
        assert client.post("/api/auth/signup", json=body).status_code == 201
        return client

    return make


@pytest.fixture
def lead(person):
    return person("lead")


@pytest.fixture
def project(lead):
    return lead.post("/api/projects", json={"name": "Clinic network"}).json()


def finish(client: TestClient, run_id: str, timeout: float = 40) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        run = client.get(f"/api/runs/{run_id}").json()
        if run["status"] not in ("queued", "running", "paused"):
            return run
        time.sleep(0.05)
    raise AssertionError(f"run still {run['status']}")
