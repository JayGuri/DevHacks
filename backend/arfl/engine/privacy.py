"""Client-level central differential privacy.

Every update is clipped to norm C, and Gaussian noise is added to each aggregate. The noise
is `multiplier` times the L2 sensitivity of the aggregate to swapping one client's update.

Sensitivity, with n updates of norm at most C:
  mean          2C / n
  trimmed mean  2C / (n - 2k), because each coordinate is a non-expansive function of one
                input, scaled by the number of values kept
  other rules   2C, because one update can change which rows are selected

One noisy aggregate is then 1/multiplier-Gaussian-DP. A client that contributed to T of them
has mu = sqrt(T)/multiplier (Dong, Roth & Su, 2022). We report the most-exposed client and
claim no subsampling amplification: arrivals in an asynchronous system are not random samples.
"""

from math import erfc, exp, sqrt

from .aggregate import trim_count

DELTA = 1e-5


def sensitivity(method: str, n: int, clip: float, byzantine_fraction: float) -> float:
    if method == "fedavg":
        return 2 * clip / n
    if method == "trimmed_mean":
        return 2 * clip / (n - 2 * trim_count(n, byzantine_fraction))
    return 2 * clip


def expected_contributions(rounds: int, buffer_size: int, clients: int, slow_fraction: float) -> int:
    """Roughly how often the busiest device contributes. Slow ones take part a quarter as often,
    and the quickest about 25% more than the average fast one. Never more than once a round."""
    per_round = buffer_size / (clients * (1 - 0.75 * slow_fraction))
    return min(rounds, max(1, round(1.25 * rounds * per_round)))


def _phi(x: float) -> float:
    return erfc(-x / sqrt(2)) / 2  # keeps precision far into the tail


def epsilon(contributions: int, multiplier: float, delta: float = DELTA) -> float:
    """Smallest epsilon such that (epsilon, delta)-DP holds, from the exact GDP curve."""
    if contributions == 0:
        return 0.0
    mu = sqrt(contributions) / multiplier

    def delta_at(eps: float) -> float:
        tail = _phi(-eps / mu - mu / 2)
        # e^eps overflows only where the matching tail has already underflowed to zero.
        return _phi(-eps / mu + mu / 2) - (exp(min(eps, 700)) * tail if tail else 0.0)

    low, high = 0.0, mu * mu / 2 + 10 * mu + 10
    for _ in range(80):
        mid = (low + high) / 2
        low, high = (mid, high) if delta_at(mid) > delta else (low, mid)
    return high
