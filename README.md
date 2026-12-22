# ARFL: federated learning that survives liars

Train one model across many devices without collecting their data, attack it, and watch the defence work.

ARFL is a working lab for **asynchronous, robust federated learning**. A server trains a real neural
network across simulated devices that each hold different real data. Some are slow. Some are hostile. You
choose the attack, the averaging rule and the detector, change them while training runs, and compare the
result with an undefended copy trained on the same updates. You can also join a run yourself: draw a few
digits, and your browser trains on them and sends back only the change in weights.

![A run in progress](docs/run.png)

## Run it

With Docker:

```bash
docker compose up --build      # then open http://localhost:8080
```

Without Docker you need Python 3.12 and Node 22 (20.19 also works, with engine warnings):

```bash
cd frontend && npm ci && npm run build && cd ../backend
python -m venv .venv && . .venv/bin/activate     # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
alembic upgrade head
uvicorn arfl.main:app                            # then open http://localhost:8000
```

While working on the interface, also run `npm run dev` in `frontend/`. It passes `/api` to port 8000.

## What is in it

| | |
|---|---|
| Tasks | Handwritten digits from 120 real writers (FEMNIST); next-letter prediction on 40 Shakespeare characters |
| Attacks | Flipped direction, oversized, added noise, pure noise, silence, wrong labels, "a little is enough" |
| Averaging | Plain, trimmed mean, median, Multi-Krum, reputation-weighted |
| Detection | SABD, which uses an update's lateness as evidence. [Measured results](docs/BENCHMARKS.md) |
| Privacy | Clipping and Gaussian noise with exact accounting and a budget that stops the run |
| People | Accounts or guest sessions, private and public projects, invite codes, join requests, roles |

## Test it

```bash
cd backend  && ruff check . && pytest
cd frontend && npm run lint && npm test && npm run build && npm run e2e
```

The end-to-end tests start the real server and drive it with a browser. Run `npx playwright install
chromium` once first.

## Deploy it for free

One container serves the API and the interface. `render.yaml` describes a free
[Render](https://render.com) web service, with the database on [Neon](https://neon.com)'s free plan because
Render's free disk is wiped on every restart.

1. Create a Neon project and copy its connection string.
2. In Render choose **New, Blueprint**, pick this repository, and paste the string as `DATABASE_URL`.

A free Render service sleeps after 15 idle minutes, so the first visit takes a while, and a run in progress
is marked as interrupted if the service restarts. Training is slower than on a laptop.

Settings are environment variables, listed in [backend/.env.example](backend/.env.example).

## Read more

- [ARCHITECTURE.md](ARCHITECTURE.md): how the pieces fit and why
- [docs/BENCHMARKS.md](docs/BENCHMARKS.md): what the defence does and does not stop
- [TESTING_REPORT.md](TESTING_REPORT.md): what was checked, and how
- [PROJECT_AUDIT.md](PROJECT_AUDIT.md): the state of the hackathon version this replaced (tag `legacy-hackathon`)
- [docs/ATTRIBUTION.md](docs/ATTRIBUTION.md): papers and datasets
