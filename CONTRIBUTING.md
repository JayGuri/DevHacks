# Contributing

Set the project up with the [quick start](README.md#without-docker), then make sure the checks pass before you change
anything:

```bash
cd backend  && ruff check . && ruff format --check . && pytest
cd frontend && npm run lint && npm test && npm run build && npm run e2e
```

## Ground rules

- **Nothing pretends.** No placeholder buttons, invented numbers or simulated results presented as real. If something
  does not work, the interface says so.
- **Claims need a benchmark.** If you change the engine, rerun `python benchmarks/run.py 3` and update
  [docs/BENCHMARKS.md](docs/BENCHMARKS.md), including where it got worse.
- **A bug fix comes with a test** that fails without it.
- **Plain words** in the interface. Someone with no machine learning background should follow it.

## Common changes

**An attack.** Add it to `ATTACKS` and `poison` in `backend/arfl/engine/attacks.py`, to the `Attack` type in
`backend/arfl/runs.py`, and give it a name and a sentence in `frontend/src/format.ts`.

**An averaging rule.** Add it to `backend/arfl/engine/aggregate.py`, to the `Aggregator` type in `runs.py`, and to
`format.ts`. Allow it in private runs only if you can state its sensitivity in `engine/privacy.py`.

**The network or its training.** `engine/model.py` and `frontend/src/node/mlp.ts` must stay identical. The parity test
fails if they drift.

**The database.** Change `arfl/db.py`, then run `alembic revision --autogenerate -m "what changed"` and read the result
before you commit it.

## Commits and pull requests

Use short, imperative messages with a type: `fix(runner): free the training slot while paused`. Keep a pull request to
one subject and say how you checked it. For changes to the interface, include a screenshot in both themes.
