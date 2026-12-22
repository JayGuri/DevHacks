"""Reproduce docs/BENCHMARKS.md and the table on the How it works page.

python benchmarks/run.py [seeds] [digits|shakespeare]
"""

import os

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")

import json
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from arfl.engine.aggregate import AGGREGATORS
from arfl.engine.attacks import ATTACKS
from arfl.engine.simulation import Config, Simulation

NAMES = {
    "sign_flipping": "Flipped direction",
    "gradient_scaling": "Oversized",
    "gaussian_noise": "Added noise",
    "random_noise": "Pure noise",
    "zero_gradient": "Silence",
    "label_flipping": "Wrong labels",
    "a_little_is_enough": "A little is enough",
    "none": "None",
}
RULES = {
    "fedavg": "Plain average",
    "trimmed_mean": "Trimmed mean",
    "coordinate_median": "Median",
    "multi_krum": "Multi-Krum",
    "reputation": "Reputation",
}
TASK = sys.argv[2] if len(sys.argv) > 2 else "digits"


def one(job: tuple[str, str, bool, int]) -> tuple:
    attack, aggregator, detection, seed = job
    extra = {"task": TASK, "local_epochs": 1} if TASK == "shakespeare" else {}
    twin = detection and aggregator == "trimmed_mean"  # the undefended copy is the same in every column
    sim = Simulation(Config(attack=attack, aggregator=aggregator, detection=detection, seed=seed, twin=twin, **extra))
    last = [e for e in sim.events() if e["type"] == "round"][-3:]
    c = sim.confusion
    recall = c["tp"] / max(c["tp"] + c["fn"], 1)
    fpr = c["fp"] / max(c["fp"] + c["tn"], 1)
    return np.mean([e["accuracy"] for e in last]), np.mean([e["twinAccuracy"] or 0 for e in last]), recall, fpr


def main() -> None:
    seeds = range(1, 1 + int(sys.argv[1] if len(sys.argv) > 1 else 3))
    aggregators = list(AGGREGATORS) if TASK == "digits" else ["trimmed_mean"]  # the slower task: one rule
    modes = [(a, d) for d in (False, True) for a in aggregators]
    jobs = [(atk, a, d, s) for atk in ATTACKS for a, d in modes for s in seeds]
    with ProcessPoolExecutor(min(3, os.cpu_count() or 1)) as pool:
        results = dict(zip(jobs, pool.map(one, jobs), strict=True))

    def cell(attack: str, a: str, d: bool, i: int) -> float:
        return float(np.mean([results[attack, a, d, s][i] for s in seeds]))

    for detection in (False, True):
        print(f"\nTest accuracy, SABD {'on' if detection else 'off'} (mean of {len(seeds)} seeds)\n")
        print("| Attack | " + " | ".join(RULES[a] for a in aggregators) + " |\n|---|" + "---:|" * len(aggregators))
        for attack in ATTACKS:
            print(
                f"| {NAMES[attack]} | " + " | ".join(f"{cell(attack, a, detection, 0):.1%}" for a in aggregators) + " |"
            )
    print("\nDetection (SABD on, trimmed mean) and the undefended twin\n")
    print("| Attack | Attack updates caught | Honest updates refused | Undefended accuracy |\n|---|---:|---:|---:|")
    for attack in ATTACKS:
        tm = [cell(attack, "trimmed_mean", True, i) for i in range(4)]
        caught = "n/a" if attack == "none" else f"{tm[2]:.1%}"
        print(f"| {NAMES[attack]} | {caught} | {tm[3]:.1%} | {tm[1]:.1%} |")

    rows = [
        {
            "attack": attack,
            "undefended": round(cell(attack, "trimmed_mean", True, 1), 3),
            "averaging": round(cell(attack, "trimmed_mean", False, 0), 3),
            "defended": round(cell(attack, "trimmed_mean", True, 0), 3),
            "caught": None if attack == "none" else round(cell(attack, "trimmed_mean", True, 2), 3),
            "refused": round(cell(attack, "trimmed_mean", True, 3), 3),
        }
        for attack in ATTACKS
    ]
    out = Path(__file__).resolve().parents[2] / "frontend" / "src" / "benchmarks.json"
    data = json.loads(out.read_text(encoding="utf8")) if out.is_file() else {}
    data[TASK] = {"seeds": len(seeds), "rows": rows}
    out.write_text(json.dumps(data, indent=2) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
