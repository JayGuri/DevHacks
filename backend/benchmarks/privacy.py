"""Reproduce "What privacy costs" in docs/BENCHMARKS.md: python benchmarks/privacy.py"""

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from arfl.engine.simulation import Config, Simulation

SEEDS = range(1, 6)  # the noise is truly random, so repeats differ by a few points


def one(job: tuple[float, int]) -> tuple[float, float]:
    noise, seed = job
    private = {"privacy": True, "noise_multiplier": noise, "clip": 0.5} if noise else {}
    config = Config(clients=24, byzantine_fraction=0, attack="none", aggregator="fedavg", detection=False)
    sim = Simulation(Config(**(vars(config) | {"buffer_size": 12, "twin": False, "seed": seed} | private)))
    rounds = [e for e in sim.events() if e["type"] == "round"]
    return rounds[-1]["epsilon"] or 0, float(np.mean([e["accuracy"] for e in rounds[-3:]]))


if __name__ == "__main__":
    levels = (0, 0.3, 0.5, 1.0)
    print("| Noise | Epsilon | Accuracy |\n|---:|---:|---:|")
    with ProcessPoolExecutor(3) as pool:
        jobs = [(noise, seed) for noise in levels for seed in SEEDS]
        results = np.array(list(pool.map(one, jobs))).reshape(len(levels), len(SEEDS), 2).mean(1)
        for noise, (epsilon, accuracy) in zip(levels, results, strict=True):
            print(f"| {noise or 'none'} | {f'{epsilon:.0f}' if noise else 'none'} | {accuracy:.0%} |")
