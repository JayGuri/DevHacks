"""Runs training in worker threads and keeps the database and live viewers up to date."""

import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from threading import Condition

import numpy as np
from sqlalchemy import delete, select, update

from .db import Member, Project, Run, Session, User, now
from .engine.model import Array
from .engine.simulation import Config, Simulation
from .settings import settings

log = logging.getLogger("arfl.runner")
ACTIVE = ("queued", "running", "paused")
CHECKPOINT_EVERY = 5  # rounds between saves, so a restart loses little
PACE = 0.12  # seconds per update, so people can follow along and live nodes can take part


class LiveRun:
    """One run in progress. `changed` guards everything that other threads touch."""

    def __init__(self, run_id: str, config: Config):
        self.id = run_id
        self.config = config
        self.changed = Condition()
        self.status = "queued"
        self.note = ""
        self.sim: Simulation | None = None
        self.events: list[dict] = []

    def of_type(self, *types: str) -> list[dict]:
        return [e for e in self.events if e["type"] in types]

    def record(self, event: dict) -> None:
        with self.changed:
            self.events.append(event)
            self.changed.notify_all()

    def set_status(self, status: str) -> None:
        with self.changed:
            self.status = status
            self.changed.notify_all()

    def view(self, after: int = 0) -> dict:
        """Everything since event number `after`, plus current nodes and status."""
        with self.changed:
            return {
                "seq": len(self.events),
                "status": self.status,
                "note": self.note,
                "nodes": self.sim.snapshot() if self.sim else [],
                "events": self.events[after:],
            }


def summarize(rounds: list[dict]) -> dict:
    if not rounds:
        return {}
    last = rounds[-1]
    keys = ("round", "accuracy", "loss", "twinAccuracy", "epsilon", "tp", "fp", "tn", "fn")
    return {k: last[k] for k in keys} | {"best": max(r["accuracy"] for r in rounds)}


class Manager:
    def __init__(self):
        self.live: dict[str, LiveRun] = {}
        self.pool = ThreadPoolExecutor(settings.max_active_runs, thread_name_prefix="run")
        self.pace = PACE

    def recover(self) -> None:
        """At startup: close runs that died with the last process, and clear out old guests."""
        with Session() as db:
            message = "The server restarted while this run was in progress."
            db.execute(update(Run).where(Run.status.in_(ACTIVE)).values(status="interrupted", note=message))
            stale = select(User).where(User.email.is_(None), User.created_at < now() - timedelta(days=7))
            for guest in db.scalars(stale).all():
                led = select(Member.project_id).where(Member.user_id == guest.id, Member.role == "lead")
                for project_id in db.scalars(led).all():
                    others = select(Member).where(Member.project_id == project_id, Member.user_id != guest.id)
                    if db.scalar(others.limit(1)) is None:
                        db.execute(delete(Project).where(Project.id == project_id))
                db.execute(delete(User).where(User.id == guest.id))
            db.commit()

    def start(self, run_id: str, config: Config) -> None:
        live = self.live[run_id] = LiveRun(run_id, config)
        self.pool.submit(self._run, live)

    def _run(self, live: LiveRun) -> None:
        try:
            if live.status == "stopped":
                return
            sim = Simulation(live.config)
            with live.changed:
                live.sim = sim
            live.set_status("running")
            self._save(live)
            for event in sim.events():
                live.record(event)
                if event["type"] == "round" and event["round"] % CHECKPOINT_EVERY == 0:
                    self._save(live)
                with live.changed:
                    live.changed.wait_for(lambda: live.status != "running", timeout=self.pace)
                    while live.status == "paused":
                        live.changed.wait(1)
                    if live.status == "stopped":
                        break
            if live.status == "running":
                if sim.version < live.config.rounds:
                    live.note = (
                        "Stopped early: the privacy budget is spent."
                        if live.config.privacy and live.config.epsilon_budget is not None
                        else "Stopped early: too many updates were refused for the model to advance."
                    )
                live.status = "finished"
        except Exception:
            log.exception("run %s failed", live.id)
            live.status, live.note = "failed", "Training hit an unexpected error."
        finally:
            try:
                self._save(live)
            except Exception:
                log.exception("could not save run %s", live.id)
            live.set_status(live.status)  # wake viewers only once the result is stored
            self.live.pop(live.id, None)

    def _save(self, live: LiveRun) -> None:
        with Session() as db:
            run = db.get(Run, live.id)
            if run is None:  # the project was deleted meanwhile
                return
            rounds = live.of_type("round")
            run.status, run.note = live.status, live.note
            run.summary, run.rounds = summarize(rounds), rounds
            run.updates = live.of_type("update", "control")
            if live.sim:
                run.nodes = live.sim.snapshot()
                run.model, run.twin = (_pack(p) for p in (live.sim.params, live.sim.twin))
            if live.status not in ACTIVE:
                run.finished_at = now()
            db.commit()

    # -- controls ------------------------------------------------------------------------

    def control(self, run_id: str, action: str) -> bool:
        live = self.live.get(run_id)
        allowed = {"pause": ("running",), "resume": ("paused",), "stop": ACTIVE}[action]
        if live is None or live.status not in allowed:
            return False
        live.set_status({"pause": "paused", "resume": "running", "stop": "stopped"}[action])
        if live.sim is None and action == "stop":
            self._save(live)
        return True

    def stop(self, run_id: str) -> None:
        self.control(run_id, "stop")

    def running(self, run_id: str) -> LiveRun | None:
        live = self.live.get(run_id)
        return live if live and live.sim and live.status in ("running", "paused") else None


def _pack(params: Array) -> bytes:
    """Half precision halves storage; accuracy is unchanged to the third decimal."""
    with np.errstate(over="ignore"):
        return np.nan_to_num(params.astype("<f2"), posinf=6e4, neginf=-6e4).tobytes()


def unpack(blob: bytes) -> bytes:
    return np.frombuffer(blob, "<f2").astype("<f4").tobytes()


manager = Manager()
