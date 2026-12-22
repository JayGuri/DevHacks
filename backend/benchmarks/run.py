"""Reproduce docs/BENCHMARKS.md.   python benchmarks/run.py [seeds]"""

import os

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from arfl.engine.aggregate import AGGREGATORS
from arfl.engine.attacks import ATTACKS
from arfl.engine.simulation import Config, Simulation


def one(job: tuple[str, str, bool, int]) -> tuple:
    attack, aggregator, detection, seed = job
    sim = Simulation(Config(attack=attack, aggregator=aggregator, detection=detection, seed=seed))
    last = [e for e in sim.events() if e["type"] == "round"][-3:]
    c = sim.confusion
    recall = c["tp"] / max(c["tp"] + c["fn"], 1)
    fpr = c["fp"] / max(c["fp"] + c["tn"], 1)
    return np.mean([e["accuracy"] for e in last]), np.mean([e["twinAccuracy"] for e in last]), recall, fpr


def main() -> None:
    seeds = range(1, 1 + int(sys.argv[1] if len(sys.argv) > 1 else 3))
    modes = [(a, d) for d in (False, True) for a in AGGREGATORS]
    jobs = [(atk, a, d, s) for atk in ATTACKS for a, d in modes for s in seeds]
    with ProcessPoolExecutor(max(1, (os.cpu_count() or 4) // 2)) as pool:
        results = dict(zip(jobs, pool.map(one, jobs), strict=True))

    def cell(attack: str, a: str, d: bool, i: int) -> float:
        return float(np.mean([results[attack, a, d, s][i] for s in seeds]))

    for detection in (False, True):
        print(f"\nTest accuracy, SABD {'on' if detection else 'off'} (mean of {len(seeds)} seeds)\n")
        print("| Attack | " + " | ".join(AGGREGATORS) + " |\n|---|" + "---:|" * len(AGGREGATORS))
        for attack in ATTACKS:
            print(f"| {attack} | " + " | ".join(f"{cell(attack, a, detection, 0):.1%}" for a in AGGREGATORS) + " |")
    print("\nDetection (SABD on, trimmed mean) and the undefended twin\n")
    print("| Attack | Attack updates caught | Honest updates refused | Undefended accuracy |\n|---|---:|---:|---:|")
    for attack in ATTACKS:
        tm = [cell(attack, "trimmed_mean", True, i) for i in range(4)]
        caught = "n/a" if attack == "none" else f"{tm[2]:.1%}"
        print(f"| {attack} | {caught} | {tm[3]:.1%} | {tm[1]:.1%} |")


if __name__ == "__main__":
    main()
