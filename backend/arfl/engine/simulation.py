"""An event-driven asynchronous federation.

Simulated clients run real SGD on real, disjoint data. Time is virtual: each client has its
own speed, so staleness *emerges* from slow clients instead of being drawn from a formula.
Live browser nodes join the same pipeline through `submit`.

Next to the defended model the simulation trains an undefended twin: the same clients, data,
attack and arrival order, averaged with no checks. The gap between them is what defence buys.

Private runs publish only the noisy model. They have no twin (a noise-free copy would leak
what the noise hides), no detector scores, and noise from the operating system rather than the
run's seed, which would let anyone subtract it.
"""

import heapq
import secrets
from collections import deque
from collections.abc import Iterator
from dataclasses import asdict, dataclass

import numpy as np

from .aggregate import aggregate, staleness_weight
from .attacks import flip_labels, poison
from .model import Array, local_update
from .privacy import epsilon, sensitivity
from .sabd import Detector
from .tasks import load_task, partition

MAX_STALENESS = 20
BATCH = 20


@dataclass
class Config:
    task: str = "digits"
    clients: int = 16
    byzantine_fraction: float = 0.25
    slow_fraction: float = 0.25
    attack: str = "sign_flipping"
    aggregator: str = "trimmed_mean"
    detection: bool = True
    strictness: float = 0.2
    rounds: int = 40
    buffer_size: int = 8
    skew: float = 0.5  # Dirichlet alpha: lower means less alike
    samples: int | None = None  # per device; None takes the task's default
    local_epochs: int = 2
    privacy: bool = False
    noise_multiplier: float = 1.0
    clip: float = 1.0
    epsilon_budget: float | None = None
    twin: bool = True  # benchmarks switch the twin off to halve the work
    seed: int = 7


@dataclass
class Node:
    id: str
    kind: str  # "honest", "slow", "byzantine" or "live"
    samples: int = 0
    updates: int = 0
    accepted: int = 0
    rejected: int = 0
    flagged: bool = False
    blocked: bool = False
    trust: float = 0.5
    alignment: float = 0.0
    staleness: int = 0
    owner: str | None = None


class Simulation:
    """Iterate over `events()`; each event is a JSON-ready dict of type "update" or "round"."""

    def __init__(self, config: Config):
        self.config = c = config
        self.task = load_task(c.task)
        self.model = self.task.model
        self.rng = np.random.default_rng(c.seed)
        self.noise = np.random.default_rng(secrets.randbits(128))
        self.exhausted = False  # the privacy budget is spent
        self.has_twin = c.twin and not c.privacy
        self.detector = Detector(strictness=c.strictness)
        self.params = self.twin = self.model.init(self.rng)
        self.version = 0
        self.history: dict[int, Array] = {0: self.params}
        self.clock = 0.0
        self.buffer: list[tuple[str, Array, int, float]] = []
        self.twin_buffer: list[Array] = []
        self.inbox: deque = deque()
        self.recent_honest: deque = deque(maxlen=8)
        self.confusion = {"tp": 0, "fp": 0, "tn": 0, "fn": 0}
        self.exposure: dict[str, int] = {}
        self.x_test = self.task.encode(self.task.x_test)
        self.nodes: dict[str, Node] = {}

        shards = partition(self.task, c.clients, c.skew, c.samples or self.task.per_client, self.rng)
        attackers = round(c.clients * c.byzantine_fraction) if c.attack != "none" else 0
        order = self.rng.permutation(c.clients)
        bad = set(order[:attackers].tolist())
        # Slowness is independent of malice, so some attackers are stale too.
        slow = set(self.rng.permutation(c.clients)[: round(c.clients * c.slow_fraction)].tolist())
        self.shards: dict[str, Array] = {}
        self._shards, self._speed, self._queue = {}, {}, []
        for i, shard in enumerate(shards):
            node = f"n{i + 1:02d}"
            y = self.task.y[shard]
            if i in bad and c.attack == "label_flipping":
                y = flip_labels(y, self.model.classes)
            self.shards[node] = shard
            self._shards[node] = (self.task.encode(self.task.x[shard]), y)
            self._speed[node] = float(self.rng.lognormal(0, 0.2)) * (4 if i in slow else 1)
            kind = "byzantine" if i in bad else "slow" if i in slow else "honest"
            self.nodes[node] = Node(node, kind, samples=len(shard))
            self._dispatch(node)

    # -- controls, called from other threads. Each one is a single atomic write, and the loop
    #    reads every tunable setting at most once per step.

    def submit(self, node: str, version: int, delta: Array, samples: int, owner: str) -> None:
        """Queue an update from a live node. It meets the same checks as every other node."""
        self.inbox.append((node, version, delta, samples, owner))

    def set_blocked(self, node: str, blocked: bool) -> None:
        self.nodes[node].blocked = blocked

    # -- internals -----------------------------------------------------------------------

    def _dispatch(self, node: str) -> None:
        duration = self._speed[node] * float(self.rng.uniform(0.8, 1.2))
        entry = (self.clock + duration, node, self.clock, self.version, self.params, self.twin)
        heapq.heappush(self._queue, entry)

    def _train(self, node: Node, start: Array) -> Array:
        x, y = self._shards[node.id]
        delta, _ = local_update(
            self.model,
            start,
            x,
            y,
            epochs=self.config.local_epochs,
            lr=self.task.lr,
            batch=BATCH,
            prox=0.01,
            rng=self.rng,
        )
        if node.kind == "byzantine":
            return poison(self.config.attack, delta, lambda: np.array(self.recent_honest), self.rng)
        return delta

    def _receive(self, node: Node, version: int, delta: Array, started: float) -> dict:
        c = self.config
        staleness = self.version - version
        node.updates += 1
        node.staleness = staleness
        reason, alignment, norm = "", 0.0, 0.0
        if node.blocked:
            reason = "blocked"
        elif version not in self.history:
            reason = "stale"
        elif c.privacy:
            # Scores computed from the raw update would reveal it, so only refuse broken ones.
            reason = "" if np.isfinite(delta).all() else "invalid"
        else:
            path = self.params - self.history[version] if staleness > 0 else None
            verdict = self.detector.inspect(node.id, delta, path)
            alignment, norm = verdict.alignment, verdict.norm
            node.flagged = not verdict.accepted
            node.trust = self.detector.trust(node.id)
            node.alignment = alignment
            if node.kind != "live":
                hit = "t" if node.flagged == (node.kind == "byzantine") else "f"
                self.confusion[hit + ("p" if node.flagged else "n")] += 1
            if c.detection or verdict.reason == "invalid":
                reason = verdict.reason
        if reason:
            node.rejected += 1
        else:
            node.accepted += 1
            self.buffer.append((node.id, delta, staleness, node.trust))
        return {
            "type": "update",
            "node": node.id,
            "start": round(started, 3),
            "end": round(self.clock, 3),
            "staleness": staleness,
            "alignment": round(alignment, 4),
            "norm": round(norm, 4),
            "trust": round(node.trust, 4),
            "accepted": not reason,
            "reason": reason,
        }

    def _aggregate(self) -> dict:
        c = self.config
        rows = np.stack([d for _, d, _, _ in self.buffer])
        norms = np.linalg.norm(rows, axis=1)
        limit = c.clip if c.privacy else 2 * float(np.median(norms))
        rows *= np.minimum(1, limit / (norms + 1e-12))[:, None]
        rows *= np.array([staleness_weight(s) for _, _, s, _ in self.buffer], np.float32)[:, None]
        trust = np.array([t for _, _, _, t in self.buffer], np.float32)
        rule = c.aggregator  # read once: it can change meanwhile, and the noise must match the rule
        step = aggregate(rule, rows, trust, c.byzantine_fraction)
        contributors = [n for n, _, _, _ in self.buffer]
        if c.privacy:
            bound = sensitivity(rule, len(rows), c.clip, c.byzantine_fraction)
            for n in set(contributors):  # one release each; repeats raise the noise below
                self.exposure[n] = self.exposure.get(n, 0) + 1
            # A client appearing twice in one buffer moves it twice as far.
            repeats = max(contributors.count(n) for n in contributors)
            sigma = c.noise_multiplier * bound * repeats
            step = step + self.noise.normal(0, sigma, step.shape).astype(np.float32)
        self.params = (self.params + step).astype(np.float32)
        self.buffer = []
        self.version += 1
        self.history[self.version] = self.params
        self.history.pop(self.version - MAX_STALENESS - 1, None)
        accuracy, loss = self.model.evaluate(self.params, self.x_test, self.task.y_test)
        twin = None
        if self.has_twin:
            twin = self.model.evaluate(self.twin, self.x_test, self.task.y_test)
        return {
            "type": "round",
            "round": self.version,
            "time": round(self.clock, 3),
            "accuracy": round(accuracy, 4),
            "loss": round(loss, 4),
            "twinAccuracy": round(twin[0], 4) if twin else None,
            "twinLoss": round(min(twin[1], 99), 4) if twin else None,
            "epsilon": round(self.spent(), 3) if c.privacy else None,
            "aggregator": rule,
            "contributors": contributors,
            **self.confusion,
        }

    def spent(self) -> float:
        most = max(self.exposure.values(), default=0)
        return epsilon(most, self.config.noise_multiplier)

    def _affordable(self) -> bool:
        """Would releasing the current buffer stay within the privacy budget?"""
        budget = self.config.epsilon_budget
        if not self.config.privacy or budget is None:
            return True
        after = max([self.exposure.get(n, 0) + 1 for n, _, _, _ in self.buffer] + [*self.exposure.values(), 1])
        return epsilon(after, self.config.noise_multiplier) <= budget

    def _absorb(
        self, node: Node, version: int, delta: Array, twin_delta: Array | None, started: float
    ) -> Iterator[dict]:
        yield self._receive(node, version, delta, started)
        if self.has_twin and twin_delta is not None:
            self.twin_buffer.append(twin_delta)
        if len(self.twin_buffer) >= self.config.buffer_size:
            with np.errstate(all="ignore"):
                self.twin = (self.twin + np.mean(self.twin_buffer, axis=0)).astype(np.float32)
            self.twin_buffer = []
        if len(self.buffer) >= self.config.buffer_size and self.version < self.config.rounds:
            if self._affordable():
                yield self._aggregate()
            else:
                self.exhausted = True

    def events(self) -> Iterator[dict]:
        c = self.config
        # If nearly everything is refused the model cannot advance, so bound the work.
        budget = c.rounds * c.buffer_size * 6
        while self.version < c.rounds and budget > 0 and not self.exhausted:
            budget -= 1
            while self.inbox and not self.exhausted:
                name, version, delta, samples, owner = self.inbox.popleft()
                node = self.nodes.setdefault(name, Node(name, "live", owner=owner))
                node.samples = samples
                yield from self._absorb(node, version, delta, delta, self.clock)
            self.clock, name, started, version, start, twin_start = heapq.heappop(self._queue)
            node = self.nodes[name]
            delta = self._train(node, start)
            twin_delta = self._train(node, twin_start) if self.has_twin else None
            if node.kind != "byzantine":
                self.recent_honest.append(delta)
            yield from self._absorb(node, version, delta, twin_delta, started)
            self._dispatch(name)

    def labels_seen(self, node: str) -> list[int]:
        """The labels this node trains on, which a label-flipping attacker has changed."""
        return self._shards[node][1].tolist()

    def snapshot(self) -> list[dict]:
        return [asdict(n) for n in self.nodes.values()]
