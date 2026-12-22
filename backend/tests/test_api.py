import json
import subprocess
import sys
import time
from datetime import timedelta
from pathlib import Path

import numpy as np
import pytest
from conftest import QUICK, finish
from fastapi import Request
from fastapi.testclient import TestClient

from arfl.auth import client_address
from arfl.db import Project, Run, Session, User, now
from arfl.engine.privacy import epsilon
from arfl.main import CSP, app
from arfl.runner import manager
from arfl.settings import settings

pytestmark = pytest.mark.usefixtures("clean_state")


def start(client, project, **config):
    body = {"name": "First run", "config": QUICK | config}
    return client.post(f"/api/projects/{project['id']}/runs", json=body)


# -- accounts ---------------------------------------------------------------------------


def test_signup_login_logout(person):
    client = person("ana")
    assert client.get("/api/auth/me").json()["email"] == "ana@example.com"
    client.post("/api/auth/logout")
    assert client.get("/api/auth/me").json() is None
    for password, status in (("wrong", 401), ("correct horse", 200)):
        body = {"email": "ANA@example.com ", "password": password}
        assert client.post("/api/auth/login", json=body).status_code == status


def test_session_cookie_is_not_readable_by_scripts():
    response = TestClient(app).post("/api/auth/guest")
    assert "HttpOnly" in response.headers["set-cookie"] and "samesite=lax" in response.headers["set-cookie"].lower()


@pytest.mark.parametrize(
    ("field", "value"), [("name", "  "), ("email", "notanemail"), ("password", "short"), ("password", "é" * 40)]
)
def test_signup_names_the_bad_field(field, value):
    body = {"name": "Ana", "email": "ana@example.com", "password": "correct horse"} | {field: value}
    response = TestClient(app).post("/api/auth/signup", json=body)
    assert response.status_code == 422 and field in response.json()["fields"]


def test_duplicate_email(person):
    person("ana")
    body = {"name": "x", "email": "Ana@Example.com", "password": "correct horse"}
    assert TestClient(app).post("/api/auth/signup", json=body).status_code == 409


def test_guest_keeps_projects_after_signing_up():
    client = TestClient(app)
    client.post("/api/auth/guest")
    client.post("/api/projects", json={"name": "Scratch"})
    client.post("/api/auth/signup", json={"name": "Ana", "email": "ana@example.com", "password": "correct horse"})
    assert [p["name"] for p in client.get("/api/projects").json()["mine"]] == ["Scratch"]


def test_login_is_rate_limited():
    client = TestClient(app)
    codes = [client.post("/api/auth/login", json={"email": "a@b.co", "password": "x"}).status_code for _ in range(12)]
    assert codes[0] == 401 and codes[-1] == 429


def test_forged_session_is_ignored():
    client = TestClient(app, cookies={"arfl_session": "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0."})
    assert client.get("/api/auth/me").json() is None


# -- projects: every hole found in the audit of the original has a test here -----------------


def test_private_project_is_invisible_to_strangers(project, person):
    stranger, url = person("mallory"), f"/api/projects/{project['id']}"
    assert stranger.get("/api/projects").json() == {"mine": [], "open": []}
    assert stranger.get(url).status_code == 404
    assert stranger.patch(url, json={"name": "mine now"}).status_code == 404
    assert stranger.delete(url).status_code == 404


def test_public_project_can_be_read_but_not_changed(lead, project, person):
    url = f"/api/projects/{project['id']}"
    lead.patch(url, json={"public": True})
    stranger = person("mallory")
    seen = stranger.get(url).json()
    assert seen["invite_code"] is None and seen["requests"] == []
    assert stranger.patch(url, json={"name": "x"}).status_code == 403
    assert start(stranger, project).status_code == 403
    assert TestClient(app).get(url).status_code == 200
    assert TestClient(app).post("/api/projects", json={"name": "x"}).status_code == 401


def test_join_with_code(lead, project, person):
    bob = person("bob")
    assert bob.post("/api/join", json={"code": "AAAAAAAA"}).status_code == 404
    joined = bob.post("/api/join", json={"code": project["invite_code"].lower()}).json()
    assert joined["role"] == "contributor" and joined["invite_code"] is None
    lead.post(f"/api/projects/{project['id']}/code")
    assert person("eve").post("/api/join", json={"code": project["invite_code"]}).status_code == 404


def test_request_approve_and_notify(lead, project, person):
    url = f"/api/projects/{project['id']}"
    lead.patch(url, json={"public": True})
    bob = person("bob")
    assert bob.post(f"{url}/requests", json={"message": "hi"}).json()["requested"]
    assert bob.post(f"{url}/requests", json={}).status_code == 409
    request = lead.get(url).json()["requests"][0]
    assert bob.post(f"{url}/requests/{request['id']}/approve").status_code == 403
    assert len(lead.post(f"{url}/requests/{request['id']}/approve").json()["people"]) == 2
    assert lead.post(f"{url}/requests/{request['id']}/approve").status_code == 404
    assert "approved" in bob.get("/api/notifications").json()[0]["message"]
    assert "asked to join" in lead.get("/api/notifications").json()[0]["message"]
    lead.post("/api/notifications/read")
    assert lead.get("/api/notifications").json()[0]["read"]


def test_a_project_always_keeps_a_lead(lead, project, person):
    url = f"/api/projects/{project['id']}"
    me = lead.get("/api/auth/me").json()["id"]
    assert lead.delete(f"{url}/members/{me}").status_code == 409
    assert lead.patch(f"{url}/members/{me}", json={"role": "contributor"}).status_code == 409
    bob = person("bob")
    bob.post("/api/join", json={"code": project["invite_code"]})
    bob_id = bob.get("/api/auth/me").json()["id"]
    assert bob.patch(f"{url}/members/{bob_id}", json={"role": "lead"}).status_code == 403
    lead.patch(f"{url}/members/{bob_id}", json={"role": "lead"})
    assert lead.delete(f"{url}/members/{me}").status_code == 204


# -- runs -------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    "bad", [{"byzantine_fraction": 9}, {"aggregator": "lol"}, {"clients": 6, "buffer_size": 12}, {"unknown": 1}]
)
def test_invalid_configs_are_refused(lead, project, bad):
    assert start(lead, project, **bad).status_code == 422


def test_run_finishes_and_survives_in_the_database(lead, project):
    run = finish(lead, start(lead, project).json()["id"])
    rounds = [e for e in run["events"] if e["type"] == "round"]
    assert run["status"] == "finished" and len(rounds) == 5
    assert run["summary"]["accuracy"] == rounds[-1]["accuracy"]
    assert len(run["nodes"]) == 6
    model = lead.get(f"/api/runs/{run['id']}/model")
    assert len(model.content) == 50890 * 4 and model.headers["x-model-version"] == "5"
    assert np.isfinite(np.frombuffer(model.content, "<f4")).all()
    assert lead.delete(f"/api/runs/{run['id']}").status_code == 204
    assert lead.get(f"/api/runs/{run['id']}").status_code == 404


def test_stream_delivers_every_event_then_closes(lead, project):
    run_id = start(lead, project).json()["id"]
    with lead.stream("GET", f"/api/runs/{run_id}/stream") as response:
        assert response.headers["content-type"].startswith("text/event-stream")
        text = "".join(response.iter_text())
    assert text.count('"type": "round"') == 5 and '"status": "finished"' in text
    assert text.rstrip().endswith("event: done\ndata: {}")


def test_pause_tune_block_resume_stop(lead, project, person):
    run_id = start(lead, project, rounds=100).json()["id"]
    while not manager.running(run_id):
        pass
    url = f"/api/runs/{run_id}"
    assert start(lead, project).status_code == 409  # one at a time
    bob = person("bob")
    bob.post("/api/join", json={"code": project["invite_code"]})
    assert bob.post(f"{url}/control", json={"action": "stop"}).status_code == 403
    assert bob.put(f"{url}/nodes/n01/block", json={"blocked": True}).status_code == 403
    assert lead.post(f"{url}/control", json={"action": "pause"}).status_code == 204
    assert lead.post(f"{url}/control", json={"action": "pause"}).status_code == 409
    assert lead.patch(f"{url}/tuning", json={"aggregator": "multi_krum"}).status_code == 204
    assert lead.put(f"{url}/nodes/n01/block", json={"blocked": True}).status_code == 204
    assert lead.put(f"{url}/nodes/nope/block", json={"blocked": True}).status_code == 404
    lead.post(f"{url}/control", json={"action": "resume"})
    lead.post(f"{url}/control", json={"action": "stop"})
    run = finish(lead, run_id)
    assert run["status"] == "stopped" and run["nodes"][0]["blocked"]
    assert len([e for e in run["events"] if e["type"] == "control"]) == 2


def test_browser_node_takes_part_through_the_same_checks(lead, project, person):
    run_id = start(lead, project, rounds=100, attack="none").json()["id"]
    while not (live := manager.running(run_id)):
        time.sleep(0.01)
    bob, url = person("bob"), f"/api/runs/{run_id}/updates"
    good = np.full(50890, 1e-4, "<f4").tobytes()
    params = {"version": 0, "samples": 5}
    assert bob.post(url, params=params, content=good).status_code == 404  # not a member
    assert TestClient(app).post(url, params=params, content=good).status_code == 401
    bob.post("/api/join", json={"code": project["invite_code"]})
    assert bob.post(url, params=params, content=good[:-4]).status_code == 422
    assert bob.post(url, params=params, content=good + b"1234").status_code == 422
    assert bob.post(url, params=params, content=np.full(50890, np.nan, "<f4").tobytes()).status_code == 422
    assert bob.post(url, params={"version": 999, "samples": 5}, content=good).status_code == 409
    node = bob.post(url, params=params, content=good)
    assert node.status_code == 202
    name = node.json()["node"]
    for _ in range(500):
        if name in live.sim.nodes and live.sim.nodes[name].updates:
            break
        time.sleep(0.01)
    lead.post(f"/api/runs/{run_id}/control", json={"action": "stop"})
    run = finish(lead, run_id)
    mine = next(n for n in run["nodes"] if n["id"] == name)
    assert mine["kind"] == "live" and mine["owner"] == "bob" and mine["updates"] == 1


def test_restart_marks_unfinished_runs(lead, project):
    with Session() as db:
        db.add(Run(id="ghost", project_id=project["id"], name="x", config={}, status="running"))
        db.commit()
    manager.recover()
    assert lead.get("/api/runs/ghost").json()["status"] == "interrupted"


def test_deleting_a_project_removes_its_runs(lead, project):
    run_id = start(lead, project, rounds=100).json()["id"]
    assert lead.delete(f"/api/projects/{project['id']}").status_code == 204
    assert lead.get(f"/api/runs/{run_id}").status_code == 404


def test_removed_member_loses_the_stream_and_the_code(lead, project, person, monkeypatch):
    monkeypatch.setattr("arfl.runs.REAUTHORIZE", 0.1)
    run_id = start(lead, project, rounds=100).json()["id"]
    bob, url = person("bob"), f"/api/projects/{project['id']}"
    bob.post("/api/join", json={"code": project["invite_code"]})
    bob_id = bob.get("/api/auth/me").json()["id"]
    lead.post(f"/api/runs/{run_id}/control", json={"action": "pause"})
    lead.delete(f"{url}/members/{bob_id}")
    assert bob.get(f"/api/runs/{run_id}/stream").status_code == 404
    assert bob.post("/api/join", json={"code": project["invite_code"]}).status_code == 404


def test_private_runs_refuse_the_twin_and_unsafe_rules(lead, project):
    assert start(lead, project, privacy=True, aggregator="multi_krum").status_code == 422
    run = finish(lead, start(lead, project, privacy=True).json()["id"])
    assert run["summary"]["twinAccuracy"] is None and run["summary"]["epsilon"] > 0
    assert lead.get(f"/api/runs/{run['id']}/model?twin=true").status_code == 409


def test_samples_show_what_nodes_train_on(lead, project):
    run_id = start(lead, project).json()["id"]
    samples = lead.get(f"/api/runs/{run_id}/samples").json()
    assert len(samples) == 6 and len(samples["n01"]["labels"]) == 8


def until(check, seconds=20):
    deadline = time.time() + seconds
    while time.time() < deadline:
        if check():
            return
        time.sleep(0.02)
    raise AssertionError("it never happened")


def test_paused_runs_do_not_hold_up_other_people(person):
    for i in range(3):  # more than there are training slots
        client = person(f"idle{i}")
        mine = client.post("/api/projects", json={"name": "P"}).json()
        run_id = start(client, mine, rounds=100).json()["id"]
        until(lambda c=client, r=run_id: c.get(f"/api/runs/{r}").json()["status"] == "running")
        assert client.post(f"/api/runs/{run_id}/control", json={"action": "pause"}).status_code == 204
    busy = person("busy")
    mine = busy.post("/api/projects", json={"name": "P"}).json()
    assert finish(busy, start(busy, mine).json()["id"])["status"] == "finished"
    client.post(f"/api/runs/{run_id}/control", json={"action": "resume"})
    until(lambda: client.get(f"/api/runs/{run_id}").json()["status"] == "running")


def test_a_quick_pause_and_resume_does_not_lose_the_run(lead, project):
    run_id = start(lead, project).json()["id"]
    until(lambda: manager.running(run_id) and manager.live[run_id].status == "running")
    with manager.live[run_id].changed:  # the training thread cannot look in between
        assert manager.control(run_id, "pause") and manager.control(run_id, "resume")
    run = finish(lead, run_id)
    assert run["status"] == "finished" and manager.training == 0


def test_a_run_stopped_in_the_queue_leaves_no_trace(person, monkeypatch):
    monkeypatch.setattr("arfl.settings.settings.max_active_runs", 0)
    client = person("waiting")
    mine = client.post("/api/projects", json={"name": "P"}).json()
    run_id = start(client, mine).json()["id"]
    client.post(f"/api/runs/{run_id}/control", json={"action": "stop"})
    until(lambda: not manager.live)
    assert client.get(f"/api/runs/{run_id}").json()["status"] == "stopped"


def test_a_forgotten_pause_ends(lead, project, monkeypatch):
    monkeypatch.setattr("arfl.runner.PAUSE_LIMIT", 0.1)
    run_id = start(lead, project, rounds=100).json()["id"]
    until(lambda: lead.get(f"/api/runs/{run_id}").json()["status"] == "running")
    lead.post(f"/api/runs/{run_id}/control", json={"action": "pause"})
    run = finish(lead, run_id)
    assert run["status"] == "stopped" and "15 minutes" in run["note"]


def test_a_second_run_points_to_the_first(lead, project):
    first = start(lead, project, rounds=100).json()["id"]
    second = start(lead, project)
    assert second.status_code == 409 and second.json()["run_id"] == first


def test_full_projects_refuse_instead_of_deleting(lead, project, monkeypatch):
    monkeypatch.setattr("arfl.runs.KEEP_RUNS", 1)
    first = finish(lead, start(lead, project).json()["id"])
    assert start(lead, project).status_code == 409
    assert lead.get(f"/api/runs/{first['id']}").status_code == 200


def test_privacy_budget_is_checked_before_starting(lead, project):
    refused = start(lead, project, privacy=True, noise_multiplier=0.3, epsilon_budget=5)
    problem = refused.json()
    assert refused.status_code == 422 and problem["detail"].startswith("The budget is too small")
    assert "epsilon_budget" in problem["fields"]
    query = {"noise": 1, "rounds": 40, "buffer_size": 12, "clients": 24, "slow_fraction": 0.25}
    free = lead.get("/api/privacy/estimate", params=query).json()
    capped = lead.get("/api/privacy/estimate", params=query | {"budget": 20}).json()
    everyone = lead.get("/api/privacy/estimate", params=query | {"clients": 12}).json()
    assert everyone["epsilon"] == round(epsilon(40, 1), 1)  # at most one contribution a round
    assert free["rounds"] == 40 and capped["rounds"] < 40 and capped["epsilon"] <= 20


def test_a_shared_project_outlives_its_guest_lead(person):
    guest = TestClient(app)
    guest_id = guest.post("/api/auth/guest").json()["id"]
    shared = guest.post("/api/projects", json={"name": "Shared"}).json()
    alone = guest.post("/api/projects", json={"name": "Alone"}).json()
    bob = person("bob")
    bob.post("/api/join", json={"code": shared["invite_code"]})
    with Session() as db:
        db.get(User, guest_id).created_at = now() - timedelta(days=8)
        db.commit()
    manager.recover()
    assert bob.get(f"/api/projects/{shared['id']}").json()["role"] == "lead"
    with Session() as db:
        assert db.get(Project, alone["id"]) is None and db.get(User, guest_id) is None


# -- app ----------------------------------------------------------------------------------------


def test_health_and_headers():
    response = TestClient(app).get("/api/health")
    assert response.json()["status"] == "ok"
    assert "default-src 'self'" in response.headers["content-security-policy"]
    assert TestClient(app).get("/api/nope").status_code == 404


def test_static_files_cannot_escape_the_folder():
    response = TestClient(app).get("/..%2f..%2fbackend%2fpyproject.toml")
    assert "arfl" not in response.text or "<!doctype html>" in response.text.lower()


def test_production_refuses_to_start_without_a_secret():
    code = "import os; os.environ.update(ENVIRONMENT='production', SESSION_SECRET=''); import arfl.settings"
    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=False)
    assert result.returncode != 0 and "SESSION_SECRET" in result.stderr


def test_migrations_match_the_models(tmp_path):
    code = (
        f"import os; os.environ['DATABASE_URL']='sqlite:///{(tmp_path / 'm.db').as_posix()}';"
        "from alembic.config import main; main(['upgrade','head']); main(['check'])"
    )
    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=False)
    assert result.returncode == 0, result.stdout + result.stderr


# -- behind a proxy ---------------------------------------------------------------------


def test_the_visitor_address_is_trusted_only_from_our_proxy(monkeypatch):
    monkeypatch.setattr(settings, "proxy_secret", "s" * 32)
    monkeypatch.setattr(settings, "client_ip_header", "cf-connecting-ip")

    def address(**headers):
        pairs = [(k.replace("_", "-").encode(), v.encode("latin-1")) for k, v in headers.items()]
        return client_address(Request({"type": "http", "headers": pairs, "client": ("9.9.9.9", 1)}))

    visitor = {"x_vercel_forwarded_for": "1.1.1.1", "cf_connecting_ip": "2.2.2.2"}
    assert address(**visitor, x_proxy_secret="s" * 32) == "1.1.1.1"
    assert address(**visitor, x_proxy_secret="guess") == "2.2.2.2"
    assert address(**visitor, x_proxy_secret="\xe9") == "2.2.2.2"
    assert address(**visitor) == "2.2.2.2"


def test_pages_move_to_the_public_address_but_the_api_stays(monkeypatch):
    monkeypatch.setattr(settings, "public_url", "https://site.example/")
    client = TestClient(app, follow_redirects=False)
    moved = client.get("/projects?a=1")
    assert moved.status_code == 308 and moved.headers["location"] == "https://site.example/projects?a=1"
    assert client.get("//evil.example").headers["location"].startswith("https://site.example/")
    health = client.get("/api/health")
    assert health.status_code == 200 and health.headers["cache-control"] == "private, no-store"


def test_vercel_sends_the_same_content_policy():
    config = json.loads((Path(__file__).parents[2] / "vercel.json").read_text())
    sent = [r["headers"] for r in config["routes"] if "Content-Security-Policy" in r.get("headers", {})]
    assert [h["Content-Security-Policy"] for h in sent] == [CSP]
