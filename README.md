<div align="center">

<img src="docs/images/banner.png" alt="ARFL: federated learning that survives liars" width="100%">

<br>

[![CI](https://github.com/JayGuri/DevHacks/actions/workflows/ci.yml/badge.svg)](https://github.com/JayGuri/DevHacks/actions/workflows/ci.yml)
![Python 3.12](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white)
![NumPy](https://img.shields.io/badge/NumPy-013243?logo=numpy&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-20232A?logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![three.js](https://img.shields.io/badge/three.js-000000?logo=threedotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)

**A working lab for asynchronous, robust federated learning.**<br>
Train one real model across many devices without collecting their data, attack it, and watch the defence work.

**[Try it live](https://arfl.vercel.app)** &nbsp;|&nbsp; [Quick start](#quick-start) &nbsp;|&nbsp; [Features](#features) &nbsp;|&nbsp; [Results](#results) &nbsp;|&nbsp; [How it works](#how-it-works) &nbsp;|&nbsp; [Architecture](ARCHITECTURE.md) &nbsp;|&nbsp; [Contributing](CONTRIBUTING.md)

</div>

<br>

<div align="center">
<img src="docs/images/demo.gif" alt="Sixteen small robots stand in a circle and throw updates at two models. A shield shatters what the four horned ones send. The shielded model learns a clear digit; the other is a scattered cloud at about 10%." width="820">
<br>
<sub>A recorded run on real handwriting. Four of sixteen devices send poisoned updates. The right-hand model gets the same updates with no protection.</sub>
</div>

## Why

Federated learning trains a shared model on data that never leaves the devices holding it. Only model updates
travel. That creates two problems that most demos skip:

- **Devices are not equally fast.** Waiting for everyone means waiting for the slowest one.
- **Devices are not all honest.** The server cannot see the data, so it cannot simply ask whether an update is genuine.
  With a plain average, a quarter of the devices lying is enough to reduce a 90% accurate model to guessing.

The two make each other worse, because a *late* update and a *hostile* one look alike. ARFL trains without waiting,
tells the two apart, and shows you every decision as it is made.

## Features

| | |
|---|---|
| **Real training** | Handwritten digits from 120 real writers (FEMNIST), or next-letter prediction on the lines of 40 Shakespeare characters. No scripted numbers. |
| **Seven attacks** | Flipped direction, oversized, added noise, pure noise, silence, wrong labels, and the stealthy "a little is enough". |
| **Five averaging rules** | Plain average, trimmed mean, median, Multi-Krum, reputation-weighted. |
| **SABD detection** | Staleness-Aware Byzantine Detection uses an update's lateness as evidence, not as an excuse. |
| **Live control** | Change the defence, block a device, pause or stop, and see the effect in the next round. |
| **Your browser as a device** | Draw digits or paste text. Your browser trains on them and sends only the change in weights. You may cheat on purpose. |
| **An honest baseline** | Every ordinary run trains an unprotected copy alongside, with the same devices, data and attack. |
| **Differential privacy** | Clipping, calibrated noise, a provable bound per run, and a budget that stops training. |
| **Projects and people** | Accounts or instant guest sessions, private and public projects, invite codes, join requests, roles, notifications. |

## See it

**Watch a run.** Every robot is a device, and every parcel is an update it really sent. Attackers have horns, slow devices
have shells, and people have hats. The digit in the middle gets clearer as the model gets more accurate. Below it are
the exact figures: accuracy, a timetable of every update, and the controls.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/run-dark.png">
  <img src="docs/images/run-light.png" alt="The run page: robots in a circle throw updates at the shielded model, at 89%, beside the unprotected one, at 10%.">
</picture>

<table>
<tr>
<td width="50%" valign="top"><img src="docs/images/take-part.png" alt="Taking part from the browser: ten digits, and the verdict that the update was accepted."><br><b>Take part.</b> Train in your browser and get a verdict.</td>
<td width="50%" valign="top"><img src="docs/images/device.png" alt="Details of an attacking device: its refused updates with reasons, and the digits it trains on."><br><b>Inspect a device.</b> See why each update was refused.</td>
</tr>
<tr>
<td colspan="2"><img src="docs/images/try-model.png" alt="Both models reading the same digit side by side."><br><b>Try the result.</b> The protected and unprotected models read the same digit, side by side.</td>
</tr>
</table>

## Results

Sixteen devices, four attacking and four slow, 40 rounds, trimmed mean, mean of three seeds. Accuracy is measured on
2,961 digits from 25 people whose writing no device ever saw. Guessing scores 10%.

| Attack | No protection | ARFL | Attacks refused | Honest updates refused |
|---|---:|---:|---:|---:|
| None | 89.2% | **90.2%** | n/a | 3.0% |
| Flipped direction | 10.3% | **89.4%** | 97.0% | 4.8% |
| Oversized updates | 9.7% | **89.6%** | 99.1% | 4.9% |
| Wrong labels | 73.2% | **89.6%** | 91.9% | 3.9% |
| Added noise | 87.5% | **89.9%** | 98.2% | 4.7% |
| Pure noise | **90.1%** | 89.9% | 96.3% | 4.6% |
| Silence | **90.0%** | 89.8% | 100.0% | 5.0% |
| A little is enough | **90.0%** | 89.2% | **0.0%** | 6.0% |

The last three rows matter as much as the first. Noise and silence barely hurt this model, so refusing them saves
little, and the stealth attack is never caught. Full tables, Shakespeare results, privacy costs and limits are in
**[docs/BENCHMARKS.md](docs/BENCHMARKS.md)**.

## Quick start

### With Docker

```bash
git clone https://github.com/JayGuri/DevHacks.git
cd DevHacks
docker compose up --build
```

Open **http://localhost:8080** and press **Start a run now**. No account needed.

### Without Docker

You need Python 3.12 and Node 22.

```bash
# 1. Build the interface
cd frontend
npm ci && npm run build

# 2. Start the server, which also serves the interface
cd ../backend
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
alembic upgrade head
uvicorn arfl.main:app              # http://localhost:8000
```

To work on the interface with live reload, also run `npm run dev` in `frontend/`. It passes `/api` to port 8000.
Interactive API documentation is at `/api/docs`.

## How it works

```mermaid
sequenceDiagram
    participant D as Device (simulated, or your browser)
    participant S as Server
    participant V as Viewers
    D->>S: Download the model (version 12)
    Note over D: Trains on its own data
    Note over S: Others finish first. The model moves on to version 15
    D->>S: Send only the change in weights
    Note over S: Compare it with where the model went between 12 and 15
    alt Broadly agrees
        S->>S: Accept, at half weight for being 3 rounds late
    else Pulls the other way, update after update
        S->>S: Refuse, with a reason
    end
    S->>S: Enough accepted? Cap, trim, average: version 16
    S-->>V: Every verdict, live
```

1. **No waiting.** A new version is made whenever enough updates have been accepted (buffered asynchronous averaging, as
   in FedBuff). Late updates count for less.
2. **Lateness as evidence.** The server knows where the model went after a slow device downloaded it. Honest training
   should have pushed in broadly that direction.
3. **A track record, not one strike.** Honest devices hold different data and do disagree, so verdicts rest on a running
   score for each device.
4. **Averaging that resists what gets through.** Every update is capped, then combined with a rule that resists outliers.

The detector is under 100 lines, comments included: [`backend/arfl/engine/sabd.py`](backend/arfl/engine/sabd.py). The longer explanation is
in the app under **How it works**, and in [ARCHITECTURE.md](ARCHITECTURE.md).

## Project structure

```text
backend/
  arfl/engine/       Training, attacks, averaging, detection, privacy. Knows nothing of the web
  arfl/              API, accounts, projects, live runs, database
  benchmarks/        Reproduces every number above
  migrations/        Database schema (Alembic)
  tests/             Engine and API tests
frontend/
  src/charts/        The timetable and the accuracy chart, drawn as SVG
  src/node/          Training and prediction in the browser
  src/pages/         One file per screen
  e2e/               Browser journeys (Playwright)
docs/                Benchmarks, attribution, images
```

## Configuration

Everything has a sensible default in development. Set these as environment variables or in `backend/.env`.

| Variable | Default | Purpose |
|---|---|---|
| `ENVIRONMENT` | `development` | `production` turns on secure cookies and requires a secret |
| `DATABASE_URL` | SQLite file | Any PostgreSQL URL in production |
| `SESSION_SECRET` | generated and kept in `state/` | Signs sessions. Required in production, 32 characters or more |
| `SESSION_HOURS` | `168` | How long people stay signed in |
| `MAX_ACTIVE_RUNS` | `2` | Runs that train at once. Others wait in line |
| `CLIENT_IP_HEADER` | empty | Behind a trusted proxy, the header holding the real address, for rate limits |

## Testing

```bash
cd backend  && ruff check . && pytest
cd frontend && npm run lint && npm test && npm run build
cd frontend && npx playwright install chromium && npm run e2e    # real server, real browser
```

[Continuous integration](.github/workflows/ci.yml) runs all of it on every push, with the API tests on both SQLite and
PostgreSQL. A shared fixture holds the Python and TypeScript training code to the same numbers. See
[TESTING_REPORT.md](TESTING_REPORT.md) for what was and was not checked.

## Deployment

Vercel serves the website, Render runs the training and Neon holds the data, all on free plans.
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) has the steps. The [Dockerfile](Dockerfile) also builds a single image that
does everything, for any host with a PostgreSQL database.

## Documentation

| | |
|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the pieces fit together, and why |
| [docs/BENCHMARKS.md](docs/BENCHMARKS.md) | What the defence does and does not stop |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Setting up, conventions, adding an attack or a rule |
| [TESTING_REPORT.md](TESTING_REPORT.md) | What was checked, and how |
| [PROJECT_AUDIT.md](PROJECT_AUDIT.md) and [IMPLEMENTATION_LOG.md](IMPLEMENTATION_LOG.md) | How the hackathon version became this one |

## Team

Started at CSI-ACE DevHacks 2026 by [@JayGuri](https://github.com/JayGuri),
[@ayushptl1810](https://github.com/ayushptl1810), [@bvnaik05](https://github.com/bvnaik05) and
[@sakshat193](https://github.com/sakshat193). The original versions are kept at the tags
[`legacy-hackathon`](https://github.com/JayGuri/DevHacks/tree/legacy-hackathon) and
[`legacy-team-main`](https://github.com/JayGuri/DevHacks/tree/legacy-team-main).

## Acknowledgements

Built on published work: LEAF and FEMNIST (Caldas et al.), FedBuff (Nguyen et al.), FedProx (Li et al.), trimmed mean
and median (Yin et al.), Multi-Krum (Blanchard et al.), Gaussian differential privacy (Dong, Roth and Su), and "A little
is enough" (Baruch et al.). Full references are in [docs/ATTRIBUTION.md](docs/ATTRIBUTION.md).

## Licence

[MIT](LICENSE). The datasets, fonts and libraries keep their own terms; their sources are in
[docs/ATTRIBUTION.md](docs/ATTRIBUTION.md).
