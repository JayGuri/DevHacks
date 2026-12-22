# Architecture

One process serves everything: a JSON API, a live event stream and the built interface.

```mermaid
flowchart LR
  subgraph Browser
    UI[React interface]
    W[Web worker: trains on your drawings or text]
  end
  subgraph Server [FastAPI process]
    API[API: accounts, projects, runs]
    M[Run manager: up to 2 training threads]
    S[Simulation: clock, devices, detector, averaging]
  end
  DB[(Postgres or SQLite)]
  UI -- requests --> API
  API -- server-sent events --> UI
  W -- change in weights --> API
  API --> M --> S
  API --> DB
  M -- every 5 rounds --> DB
```

## Backend (`backend/arfl`)

| File | Job |
|---|---|
| `engine/simulation.py` | The training loop. Yields `update` and `round` events and knows nothing of HTTP or databases |
| `engine/model.py` | One-hidden-layer network over a single flat float32 vector |
| `engine/tasks.py` | Loads the two datasets and splits them between devices |
| `engine/{attacks,aggregate,sabd,privacy}.py` | Attacks, averaging rules, the detector, noise and accounting |
| `runner.py` | Runs simulations on threads, collects events, saves checkpoints, handles pause and stop |
| `runs.py`, `projects.py`, `auth.py` | API routes. Access always goes through `project_for` or `run_for` |
| `db.py`, `migrations/` | Tables and Alembic migrations |

**Time is simulated.** Devices finish jobs on a priority queue ordered by a virtual clock. Lateness follows
from slow devices and is not scripted. A run is reproducible from its seed, except for privacy noise, which
comes from the operating system because a known seed would let anyone subtract it.

**Training slots.** At most `MAX_ACTIVE_RUNS` runs train at once and the rest wait in line. A paused run gives up its
slot, rejoins the line when resumed, and is stopped after 15 minutes so that nobody can hold the server up.

**The undefended copy.** Each device also trains from an undefended model with the same data, attack and
arrival order. That model takes a plain average with no checks and no cap on size, so the gap between the lines is what the defence is worth.

**The detector.** See the docstring of `engine/sabd.py`. A late update is compared with where the model went
after that device downloaded it; a fresh one with the median of recent accepted updates. Verdicts use a
running score per device.

**Privacy.** Each update is clipped, and each average gets Gaussian noise scaled to the most one device can
change it. Accounting uses the exact Gaussian-DP formula per device. Private runs publish no detector scores
and keep no undefended copy, since both depend on the raw updates. The server is trusted: it sees every update.

## Interface (`frontend/src`)

| Path | Job |
|---|---|
| `api.ts` | Types, requests, and `useRun`, which loads a run and then follows its event stream |
| `arena/stage.ts` | The 3D scene (three.js), drawn from code with no model files. It knows nothing about React or the API |
| `arena/Arena.tsx` | Connects the scene to a run or to the recording: labels, selection, pausing, confetti |
| `Bot.tsx` | The same robot as a flat SVG, for cards and for machines without 3D |
| `charts/` | The accuracy chart and the timetable, drawn as SVG |
| `node/mlp.ts` | The same network as `engine/model.py`. A shared fixture, `backend/tests/fixtures/parity.json`, holds both to the same numbers |
| `node/{TakePart,Playground}.tsx` | Training in the browser, and trying the model |
| `pages/` | One file per screen |

Everything that moves in the scene comes from an event. A parcel is one update, its colour is the verdict, the ring on the
floor is a new model version, and the digit's clarity is the measured accuracy. three.js is loaded after the page, in
its own file. The scene lowers its resolution if frames are slow, stops when off screen, and holds still for people who
ask for reduced motion. Where there is no real graphics hardware, flat robots take its place. Nothing depends on the
scene: each device can also be selected in the timetable, which works by keyboard and screen reader.

## A browser taking part

1. `GET /api/runs/{id}/model` returns the weights and their version.
2. A worker trains on the local examples.
3. `POST /api/runs/{id}/updates` sends the change as raw float32. The server checks membership, size, finite
   values, version, and that the person has nothing already waiting.
4. The update enters the same queue as every simulated device and meets the same detector.

## Security

- Sessions are signed tokens in HttpOnly, SameSite=Lax cookies, Secure in production. The API accepts JSON
  or raw bytes, so other sites cannot submit forms to it.
- A project you may not see returns 404, the same as one that does not exist.
- Removing a person changes the invite code and closes their open streams within 10 seconds.
- A strict content security policy; fonts and scripts are served from the same origin.
- Sign-in, sign-up and invite codes are rate limited per address, in memory.

## Limits to know about

- A person taking part can read the model's history, so in principle they can work out which direction looks honest.
  Lateness is evidence, not proof.
- The privacy bound covers one run. Runs that reuse the same device data add up.
- One process. Live runs are in memory, so a restart interrupts them; the last checkpoint is kept.
- Rate limits are per process. Move them to the database before running more than one.
