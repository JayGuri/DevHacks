"""Run endpoints: start, watch, steer, and take part from a browser."""

import asyncio
import base64
import json
import time
from datetime import datetime
from functools import lru_cache
from math import ceil
from typing import Annotated, Literal

import numpy as np
from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationInfo, field_validator, model_validator
from sqlalchemy import select

from .auth import CurrentUser, Db, Viewer, optional_user
from .db import Run, Session, User
from .engine.aggregate import AGGREGATORS
from .engine.attacks import ATTACKS
from .engine.privacy import epsilon, expected_contributions
from .engine.simulation import MAX_STALENESS, Config, Simulation
from .engine.tasks import load_task
from .projects import project_for
from .runner import ACTIVE, manager, unpack

router = APIRouter(prefix="/api", tags=["runs"])
Aggregator = Literal["fedavg", "trimmed_mean", "coordinate_median", "multi_krum", "reputation"]
Attack = Literal[
    "none",
    "sign_flipping",
    "gradient_scaling",
    "gaussian_noise",
    "random_noise",
    "zero_gradient",
    "label_flipping",
    "a_little_is_enough",
]
# One update can swing the other rules so far that the noise they need drowns the model.
PRIVATE_AGGREGATORS = ("fedavg", "trimmed_mean")
KEEP_RUNS = 40  # per project
REAUTHORIZE = 10  # seconds between access checks on an open stream


class RunConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")

    task: Literal["digits", "shakespeare"] = "digits"
    clients: Annotated[int, Field(ge=6, le=24)] = 16
    byzantine_fraction: Annotated[float, Field(ge=0, le=0.45)] = 0.25
    slow_fraction: Annotated[float, Field(ge=0, le=0.6)] = 0.25
    attack: Attack = "sign_flipping"
    aggregator: Aggregator = "trimmed_mean"
    detection: bool = True
    strictness: Annotated[float, Field(ge=0.05, le=0.9)] = 0.2
    rounds: Annotated[int, Field(ge=5, le=100)] = 40
    buffer_size: Annotated[int, Field(ge=3, le=12)] = 8
    skew: Annotated[float, Field(ge=0.05, le=10)] = 0.5
    local_epochs: Annotated[int, Field(ge=1, le=5)] = 2
    privacy: bool = False
    noise_multiplier: Annotated[float, Field(ge=0.01, le=10)] = 1.0
    clip: Annotated[float, Field(ge=0.05, le=20)] = 1.0
    epsilon_budget: Annotated[float, Field(gt=0, le=10_000)] | None = None
    seed: Annotated[int, Field(ge=0, le=2**31)] = 7

    @model_validator(mode="after")
    def buffer_fits(self):
        if self.buffer_size > self.clients:
            raise ValueError("Buffer size cannot exceed the number of clients")
        if self.privacy and self.aggregator not in PRIVATE_AGGREGATORS:
            raise ValueError("Private runs support the plain average and trimmed mean only")
        return self

    @field_validator("epsilon_budget")
    @classmethod
    def budget_covers_a_round(cls, budget: float | None, info: ValidationInfo):
        noise = info.data.get("noise_multiplier")
        if budget and noise and info.data.get("privacy") and (least := epsilon(1, noise)) > budget:
            raise ValueError(f"The budget is too small: one round at this noise already costs about {ceil(least)}")
        return budget


class RunIn(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    config: RunConfig


class RunCard(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    project_id: str
    name: str
    config: dict
    status: str
    note: str
    summary: dict
    created_at: datetime
    finished_at: datetime | None


class RunOut(RunCard):
    project_name: str
    role: str | None
    seq: int
    nodes: list[dict]
    events: list[dict]


class Control(BaseModel):
    action: Literal["pause", "resume", "stop"]


class Tuning(BaseModel):
    aggregator: Aggregator | None = None
    detection: bool | None = None
    strictness: Annotated[float, Field(ge=0.05, le=0.9)] | None = None


class Block(BaseModel):
    blocked: bool


def run_for(db, run_id: str, user: User | None, need: str = "view") -> tuple[Run, str | None, str]:
    run = db.get(Run, run_id)
    if run is None:
        raise HTTPException(404, "Run not found.")
    try:
        project, role = project_for(db, run.project_id, user, need)
    except HTTPException as error:
        raise HTTPException(404, "Run not found.") if error.status_code == 404 else error from None
    return run, role, project.name


def card(run: Run) -> RunCard:
    out = RunCard.model_validate(run)
    if live := manager.live.get(run.id):  # the database lags a few rounds behind
        out.status = live.status
    return out


def live_or_409(run_id: str):
    if live := manager.running(run_id):
        return live
    raise HTTPException(409, "This run is not in progress.")


@router.get("/options")
def options() -> dict:
    return {"attacks": ATTACKS, "aggregators": AGGREGATORS}


@router.get("/projects/{project_id}/runs")
def list_runs(project_id: str, user: Viewer, db: Db) -> list[RunCard]:
    project, _ = project_for(db, project_id, user)
    return [card(r) for r in project.runs]


@router.get("/privacy/estimate")
def estimate_privacy(
    noise: Annotated[float, Query(ge=0.01, le=10)],
    rounds: Annotated[int, Query(ge=1, le=100)],
    buffer_size: Annotated[int, Query(ge=1, le=12)],
    clients: Annotated[int, Query(ge=1, le=24)],
    slow_fraction: Annotated[float, Query(ge=0, le=0.6)],
    budget: float | None = None,
) -> dict:
    """What a private run is likely to spend, and how many rounds a budget allows."""

    def spent(r: int) -> float:
        return epsilon(expected_contributions(r, buffer_size, clients, slow_fraction), noise)

    allowed = rounds if budget is None else sum(spent(r) <= budget for r in range(1, rounds + 1))
    return {"epsilon": round(spent(max(allowed, 1)), 1), "rounds": allowed}


@router.post("/projects/{project_id}/runs", status_code=201, response_model=RunCard)
def start_run(project_id: str, body: RunIn, user: CurrentUser, db: Db):
    project, _ = project_for(db, project_id, user, "lead")
    active = db.scalar(select(Run.id).where(Run.created_by == user.id, Run.status.in_(ACTIVE)).limit(1))
    if active:
        problem = "You already have a run in progress. Stop it or let it finish first."
        return JSONResponse({"detail": problem, "run_id": active}, 409)
    if len(project.runs) >= KEEP_RUNS:
        raise HTTPException(409, f"This project has {KEEP_RUNS} runs, the most it can hold. Delete one first.")
    if len(manager.live) >= 20:
        raise HTTPException(503, "The training queue is full. Try again in a few minutes.")
    run = Run(project_id=project.id, created_by=user.id, name=body.name, config=body.config.model_dump())
    db.add(run)
    db.commit()
    manager.start(run.id, Config(**run.config))
    return card(run)


@router.get("/runs/{run_id}")
def get_run(run_id: str, user: Viewer, db: Db) -> RunOut:
    run, role, project_name = run_for(db, run_id, user)
    live = manager.live.get(run_id)
    if live:
        view = live.view()
    else:
        db.refresh(run, ["status", "note", "summary", "rounds", "updates", "nodes", "finished_at"])
        view = {"seq": 0, "nodes": run.nodes, "events": run.updates + run.rounds}
    base = card(run).model_dump() | {k: v for k, v in view.items() if k in ("status", "note")}
    return RunOut(**base, project_name=project_name, role=role, **{k: view[k] for k in ("seq", "nodes", "events")})


@router.delete("/runs/{run_id}", status_code=204)
def delete_run(run_id: str, user: CurrentUser, db: Db) -> None:
    run, _, _ = run_for(db, run_id, user, "lead")
    manager.stop(run_id)
    db.delete(run)
    db.commit()


@router.get("/runs/{run_id}/stream")
async def stream(run_id: str, request: Request, after: int = 0) -> StreamingResponse:
    """Server-sent events: batches of everything new, at most four times a second."""

    def authorize() -> None:
        with Session() as db:  # closed before streaming, so viewers do not hold connections
            run_for(db, run_id, optional_user(request, db))

    await asyncio.to_thread(authorize)
    live = manager.live.get(run_id)

    async def batches():
        seq, status, quiet, checked = max(after, 0), None, 0.0, time.monotonic()
        while live and not await request.is_disconnected():
            if time.monotonic() - checked > REAUTHORIZE:  # access may have been revoked since
                try:
                    await asyncio.to_thread(authorize)
                except HTTPException:
                    break
                checked = time.monotonic()
            if len(live.events) > seq or live.status != status:
                view = live.view(seq)
                seq, status, quiet = view["seq"], view["status"], 0.0
                yield f"data: {json.dumps(view)}\n\n"
                if status not in ACTIVE:
                    break
            elif quiet >= 15:
                quiet = 0.0
                yield ": still here\n\n"  # keeps proxies from closing the connection
            await asyncio.sleep(0.25)
            quiet += 0.25
        yield "event: done\ndata: {}\n\n"

    headers = {"Cache-Control": "no-cache", "X-Accel-Buffering": "no"}
    return StreamingResponse(batches(), media_type="text/event-stream", headers=headers)


@router.post("/runs/{run_id}/control", status_code=204)
def control(run_id: str, body: Control, user: CurrentUser, db: Db) -> None:
    run_for(db, run_id, user, "lead")
    if not manager.control(run_id, body.action):
        raise HTTPException(409, f"This run cannot {body.action} right now.")


@router.patch("/runs/{run_id}/tuning", status_code=204)
def tune(run_id: str, body: Tuning, user: CurrentUser, db: Db) -> None:
    """Change the defence while training. Applies from the next update."""
    run_for(db, run_id, user, "lead")
    live = live_or_409(run_id)
    changes = body.model_dump(exclude_none=True)
    if live.config.privacy and changes.get("aggregator", "fedavg") not in PRIVATE_AGGREGATORS:
        raise HTTPException(409, "Private runs support the plain average and trimmed mean only.")
    for key, value in changes.items():
        setattr(live.sim.config, key, value)
    if "strictness" in changes:
        live.sim.detector.strictness = changes["strictness"]
    if changes:
        live.record({"type": "control", "round": live.sim.version, "by": user.name, "change": changes})


@router.put("/runs/{run_id}/nodes/{node_id}/block", status_code=204)
def block(run_id: str, node_id: str, body: Block, user: CurrentUser, db: Db) -> None:
    run_for(db, run_id, user, "lead")
    live = live_or_409(run_id)
    if node_id not in live.sim.nodes:
        raise HTTPException(404, "That node is not in this run.")
    live.sim.set_blocked(node_id, body.blocked)
    change = {"node": node_id, "blocked": body.blocked}
    live.record({"type": "control", "round": live.sim.version, "by": user.name, "change": change})


@router.get("/runs/{run_id}/model")
def download_model(run_id: str, user: Viewer, db: Db, twin: bool = False) -> Response:
    """The global model as little-endian float32, for browser nodes and the playground."""
    run, _, _ = run_for(db, run_id, user)
    if twin and run.config.get("privacy"):
        raise HTTPException(409, "Private runs have no undefended copy, because it would leak what the noise hides.")
    if live := manager.running(run_id):
        version, params = live.sim.version, live.sim.twin if twin else live.sim.params
        blob = params.astype("<f4").tobytes()
    else:
        stored = run.twin if twin else run.model
        if stored is None:
            raise HTTPException(409, "This run has no model yet.")
        version, blob = run.summary.get("round", 0), unpack(stored)
    headers = {"X-Model-Version": str(version), "Cache-Control": "no-store"}
    return Response(blob, media_type="application/octet-stream", headers=headers)


@router.post("/runs/{run_id}/updates", status_code=202)
async def contribute(run_id: str, version: int, samples: int, request: Request) -> dict:
    """A browser node's update: the change in weights, never the data it learned from."""

    def authorize() -> User:
        with Session() as db:
            user = optional_user(request, db)
            if user is None:
                raise HTTPException(401, "Sign in to continue.")
            run_for(db, run_id, user, "member")
            return user

    user = await asyncio.to_thread(authorize)
    live = live_or_409(run_id)
    expected = load_task(live.config.task).model.size * 4
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > expected:
            break
    if len(body) != expected:
        raise HTTPException(422, "The update has the wrong size for this model.")
    delta = np.frombuffer(bytes(body), "<f4").astype(np.float32)
    if not np.isfinite(delta).all():
        raise HTTPException(422, "The update contains invalid numbers.")
    if not live.sim.version - MAX_STALENESS <= version <= live.sim.version:
        raise HTTPException(409, "That model version is too old. Fetch the latest and train again.")
    node = f"live-{user.id}"
    waiting = [entry[0] for entry in [*live.sim.inbox, *live.sim.buffer]]
    if node in waiting:  # one vote per person per round
        raise HTTPException(409, "Your last update is still waiting to be averaged.")
    live.sim.submit(node, version, delta, max(1, min(samples, 10_000)), user.name)
    return {"node": node}


@lru_cache(maxsize=32)
def _samples(config: str) -> dict:
    """What each simulated node trains on. Rebuilt from the seed, so nothing extra is stored."""
    sim = Simulation(Config(**json.loads(config)))
    out = {}
    for node, shard in sim.shards.items():
        if sim.task.name == "digits":
            pixels = base64.b64encode(sim.task.x[shard[:8]].tobytes()).decode()
            out[node] = {"pixels": pixels, "labels": sim.labels_seen(node)[:8]}
        else:
            speakers = [sim.task.people[i].title() for i in np.unique(sim.task.owner[shard])]
            out[node] = {"speakers": speakers}
    return out


@router.get("/runs/{run_id}/samples")
def samples(run_id: str, user: Viewer, db: Db) -> dict:
    run, _, _ = run_for(db, run_id, user)
    return _samples(json.dumps(run.config, sort_keys=True))
