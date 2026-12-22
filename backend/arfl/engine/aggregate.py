"""Combining a buffer of client updates into one step.

Every rule takes `rows`, a (clients, parameters) matrix already scaled for staleness.
"""

import numpy as np

from .model import Array

AGGREGATORS: dict[str, str] = {
    "fedavg": "Plain average. Fast, and one liar can steer it",
    "trimmed_mean": "Drops the extremes of every weight, averages the rest",
    "coordinate_median": "Takes the middle value of every weight",
    "multi_krum": "Keeps the updates that sit closest together",
    "reputation": "Averages, weighted by each node's earned trust",
}


def staleness_weight(staleness: int) -> float:
    """FedBuff's polynomial discount for updates computed from an old model."""
    return float((1 + staleness) ** -0.5)


def trim_count(n: int, byzantine_fraction: float) -> int:
    """How many rows to drop at each end: enough for the expected attackers, never all."""
    return min(int(np.ceil(byzantine_fraction * n)), (n - 1) // 2)


def aggregate(method: str, rows: Array, trust: Array, byzantine_fraction: float) -> Array:
    n = len(rows)
    if method == "fedavg":
        return rows.mean(axis=0)
    if method == "trimmed_mean":
        k = trim_count(n, byzantine_fraction)
        return np.sort(rows, axis=0)[k : n - k].mean(axis=0)
    if method == "coordinate_median":
        return np.median(rows, axis=0).astype(np.float32)
    if method == "multi_krum":  # Blanchard et al., NeurIPS 2017
        f = trim_count(n, byzantine_fraction)
        gram = rows @ rows.T
        sq = np.diag(gram)
        distance = np.maximum(sq[:, None] + sq[None] - 2 * gram, 0)
        np.fill_diagonal(distance, np.inf)
        neighbours = max(n - f - 2, 1)
        score = np.sort(distance, axis=1)[:, :neighbours].sum(axis=1)
        return rows[np.argsort(score)[: n - f]].mean(axis=0)
    if method == "reputation":
        total = trust.sum()
        if total <= 0:
            return np.zeros_like(rows[0])
        return (trust[:, None] * rows).sum(axis=0) / total
    raise ValueError(f"unknown aggregator {method!r}")
