"""Runs training in worker threads and keeps the database and live viewers up to date."""

import logging
import time
from collections import deque
from contextlib import suppress
from datetime import timedelta
from threading import Condition, Thread

import numpy as np
from sqlalchemy import delete, select, update
from sqlalchemy.orm.exc import StaleDataError

from .db import Member, Project, Run, Session, User, now
from .engine.model import Array
from .engine.simulation import Config, Simulation
from .settings import settings

log = logging.getLogger("arfl.runner")
ACTIVE = ("queued", "running", "paused")
CHECKPOINT_EVERY = 5  # rounds between saves, so a restart loses little
PAUSE_LIMIT = 15 * 60  # seconds before a forgotten pause ends the run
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

    def set_status(self, status: str, only_from: tuple[str, ...] | None = None) -> bool:
        with self.changed:
            if only_from and self.status not in only_from:
                return False
            self.status = status
            self.changed.notify_all()
            return True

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
        self.slots = Condition()  # guards the two fields below
        self.waiting: deque[LiveRun] = deque()
        self.training = 0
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
                    heir = db.scalar(others.order_by(Member.role.desc(), Member.joined_at).limit(1))
                    if heir is None:
                        db.execute(delete(Project).where(Project.id == project_id))
                    else:  # an existing lead sorts first; otherwise the longest-standing member
                        heir.role = "lead"
                db.execute(delete(User).where(User.id == guest.id))
            db.commit()

    def start(self, run_id: str, config: Config) -> None:
        live = self.live[run_id] = LiveRun(run_id, config)
        Thread(target=self._run, args=(live,), name=f"run-{run_id[:8]}", daemon=True).start()

    def _enter(self, live: LiveRun) -> bool:
        """Wait in line for a training slot. False if the run was stopped meanwhile."""
        with self.slots:
            self.waiting.append(live)
            while live.status == "queued" and (
                self.training >= settings.max_active_runs or self.waiting[0] is not live
            ):
                self.slots.wait(0.5)
            self.waiting.remove(live)
            entered = live.set_status("running", only_from=("queued",))
            self.training += entered
            self.slots.notify_all()
            return entered

    def _leave(self) -> None:
        with self.slots:
            self.training -= 1
            self.slots.notify_all()

    def _paused(self, live: LiveRun) -> bool:
        """Hand the slot to someone else while paused. False if the run should end."""
        self._leave()
        deadline = time.monotonic() + PAUSE_LIMIT
        with live.changed:
            while live.status == "paused":
                if not live.changed.wait(max(0, deadline - time.monotonic())) and time.monotonic() >= deadline:
                    live.note = "Stopped after being paused for 15 minutes, so others could train."
                    live.status = "stopped"
        return self._enter(live)

    def _run(self, live: LiveRun) -> None:
        holding = False
        try:
            if not (holding := self._enter(live)):
                return
            sim = Simulation(live.config)
            with live.changed:
                live.sim = sim
            self._save(live)
            for event in sim.events():
                live.record(event)
                if event["type"] == "round" and event["round"] % CHECKPOINT_EVERY == 0:
                    self._save(live)
                with live.changed:
                    live.changed.wait_for(lambda: live.status != "running", timeout=self.pace)
                if live.status in ("paused", "queued"):  # queued: resumed before this thread woke
                    self._save(live)
                    holding = self._paused(live)
                if live.status not in ACTIVE:
                    break
            with live.changed:
                if live.status in ACTIVE:
                    if sim.version < live.config.rounds:
                        live.note = (
                            "Stopped early: the privacy budget is spent."
                            if sim.exhausted
                            else "Stopped early: too many updates were refused for the model to advance."
                        )
                    live.status = "finished"
        except Exception:
            log.exception("run %s failed", live.id)
            live.status, live.note = "failed", "Training hit an unexpected error."
        finally:
            if holding:
                self._leave()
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
                run.model = _pack(live.sim.params)
                run.twin = _pack(live.sim.twin) if live.sim.has_twin else None
            if live.status not in ACTIVE:
                run.finished_at = now()
            with suppress(StaleDataError):  # the run was deleted while we were saving
                db.commit()

    # -- controls ------------------------------------------------------------------------

    def control(self, run_id: str, action: str) -> bool:
        live = self.live.get(run_id)
        allowed = {"pause": ("running",), "resume": ("paused",), "stop": ACTIVE}[action]
        after = {"pause": "paused", "resume": "queued", "stop": "stopped"}[action]
        if live is None or not live.set_status(after, only_from=allowed):
            return False
        with self.slots:
            self.slots.notify_all()
        return True

    def stop(self, run_id: str) -> None:
        self.control(run_id, "stop")

    def running(self, run_id: str) -> LiveRun | None:
        live = self.live.get(run_id)
        return live if live and live.sim and live.status in ACTIVE else None


def _pack(params: Array) -> bytes:
    """Half precision halves storage; accuracy is unchanged to the third decimal."""
    with np.errstate(over="ignore"):
        return np.nan_to_num(params.astype("<f2"), posinf=6e4, neginf=-6e4).tobytes()


def unpack(blob: bytes) -> bytes:
    return np.frombuffer(blob, "<f2").astype("<f4").tobytes()


manager = Manager()
