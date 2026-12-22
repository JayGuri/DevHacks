"""Pick the digits behind the "sample digit" buttons: `python scripts/pick_samples.py` from backend/."""

import base64
import json
from pathlib import Path

import numpy as np

from arfl.engine.tasks import load_task

OUT = Path(__file__).parents[2] / "frontend" / "src" / "node" / "samples.json"


def pick(x, y, each: int) -> dict:
    rng = np.random.default_rng(3)
    rows = np.concatenate([rng.choice(np.flatnonzero(y == n), each, replace=False) for n in range(10)])
    rows = rng.permutation(rows)
    return {"labels": y[rows].tolist(), "pixels": base64.b64encode(x[rows].astype(np.uint8).tobytes()).decode()}


if __name__ == "__main__":
    task = load_task("digits")
    # To teach with: from the training writers. To test with: writers no device has seen.
    data = {"train": pick(task.x, task.y, 3), "test": pick(task.x_test, task.y_test, 3)}
    OUT.write_text(json.dumps(data) + "\n", encoding="utf8")
    print(OUT.stat().st_size)
