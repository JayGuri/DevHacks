"""Staleness-Aware Byzantine Detection (SABD).

In asynchronous training a slow but honest client sends an update computed from an old model.
Compared with today's consensus it looks wrong, so naive detectors punish the slow.

The original SABD added a share of the model's drift to every stale update before comparing.
That does rescue slow honest clients, but it hands *stale attackers* the honest direction too:
in our benchmark it separated stale noise attackers no better than a coin flip.

This version uses staleness as evidence. If a client started from version s and the model is
now at t > s, the server already knows where the network went from that same starting point:
theta_t - theta_s. An honest update should broadly agree with it, and an attacker cannot see it.
A fresh update has no such future, so it is compared with the median of recent accepted peers.

One update from skewed data is weak evidence, so verdicts use a running score per node.
Measured results: docs/BENCHMARKS.md.
"""

from collections import deque
from dataclasses import dataclass, field

import numpy as np

from .model import Array

MEMORY = 0.75  # share of the old score kept at each update
MIN_UPDATES = 2  # never judge a node's direction on fewer updates than this
MIN_PEERS = 4


def cosine(a: Array, b: Array) -> float:
    return float(a @ b / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-12))


@dataclass
class Verdict:
    accepted: bool
    reason: str  # "" when accepted, otherwise "size", "silent", "direction" or "invalid"
    alignment: float
    norm: float


@dataclass
class Detector:
    """`strictness` in (0, 1): the share of the typical node's score needed to be trusted."""

    strictness: float = 0.2
    scores: dict[str, float] = field(default_factory=dict)
    seen: dict[str, int] = field(default_factory=dict)
    peers: deque = field(default_factory=lambda: deque(maxlen=10))
    norms: deque = field(default_factory=lambda: deque(maxlen=30))

    def typical_norm(self) -> float | None:
        return float(np.median(self.norms)) if len(self.norms) >= MIN_PEERS else None

    def typical_score(self) -> float:
        judged = [s for n, s in self.scores.items() if self.seen[n] >= MIN_UPDATES]
        # The upper half stays honest while attackers are a minority.
        return float(np.percentile(judged, 70)) if judged else 0.0

    def trust(self, node: str) -> float:
        typical = self.typical_score()
        if self.seen.get(node, 0) < MIN_UPDATES or typical <= 0:
            return 0.5  # undecided
        return float(np.clip(self.scores[node] / typical, 0, 1))

    def inspect(self, node: str, delta: Array, path: Array | None) -> Verdict:
        """Judge one update. `path` is theta_now - theta_start, or None if the node is fresh."""
        norm = float(np.linalg.norm(delta))
        if not np.isfinite(norm):
            return Verdict(False, "invalid", 0.0, 0.0)
        typical = self.typical_norm()
        reference = path
        if reference is None and len(self.peers) >= MIN_PEERS:
            reference = np.median(np.stack(self.peers), axis=0)
        alignment = cosine(delta, reference) if reference is not None else 0.0

        reason = ""
        if typical is not None and norm > 4 * typical:
            reason = "size"
        elif norm < 0.05 * (typical or 1e-6):
            reason = "silent"
        if reference is not None:
            old = self.scores.get(node)
            self.scores[node] = alignment if old is None else MEMORY * old + (1 - MEMORY) * alignment
            self.seen[node] = self.seen.get(node, 0) + 1
            if (
                not reason
                and self.seen[node] >= MIN_UPDATES
                and self.scores[node] < self.strictness * self.typical_score()
            ):
                reason = "direction"
        if not reason:
            self.norms.append(norm)
            self.peers.append(delta)
        return Verdict(not reason, reason, alignment, norm)
