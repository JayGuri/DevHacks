"""Record the run replayed on the landing page: `python scripts/record_demo.py` from backend/."""

import json
from pathlib import Path

from arfl.engine.simulation import Config, Simulation

OUT = Path(__file__).parents[2] / "frontend" / "public" / "demo.json"

if __name__ == "__main__":
    sim = Simulation(Config())
    events = list(sim.events())
    OUT.write_text(json.dumps({"nodes": sim.snapshot(), "events": events}, separators=(",", ":")))
    print(events[-1], OUT.stat().st_size)
