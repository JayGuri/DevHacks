# Master plan

**Goal:** turn ARFL into a working lab where anyone can run real asynchronous federated training, attack
it, defend it, and join it from a browser tab.

**Audience:** students, engineers and teachers who want to see how federated learning behaves under
attack, without setting up four laptops.

A box is ticked only when its check has been run.

## Decisions

| Decision | Why |
|---|---|
| NumPy engine, flat parameter vectors | Fits a free 512 MB host, and the same maths ports to the browser |
| Event-driven virtual clock | Staleness emerges from slow clients instead of being scripted |
| Undefended twin trained beside every run | Makes the value of defence visible, on the same data and order |
| Browser tab as a live node | The original "four PCs" idea with no installation |
| One service: FastAPI serves API and frontend | One free host, no CORS, cookie sessions |
| Server-sent events | Traffic is one-way, and browsers reconnect by themselves |
| Postgres in production, SQLite locally | Free hosts have disposable disks |

## Milestones

- [x] **M1 Audit.** Old system run and probed. See PROJECT_AUDIT.md.
- [x] **M2 Engine.** Real data, training, attacks, aggregation, privacy accounting. *Check:* gradient test,
      defended run beats its twin by 30 points or more.
- [x] **M3 Detection.** Alternatives benchmarked, SABD redesigned on the evidence. *Check:* benchmark table.
- [x] **M4 Backend.** Accounts, projects, runs, live nodes, migrations. *Check:* a test for every hole in the audit.
- [x] **M5 Frontend.** New design, every screen real. *Check:* type check, unit tests, browser journeys.
- [x] **M6 Browser node.** Draw digits or paste text, train in a worker, contribute. *Check:* gradients match
      Python, and an update sent from a real browser is accepted.
- [ ] **M7 Independent review.** A second agent critiques everything; findings are fixed and re-checked.
- [ ] **M8 Delivery.** Docker image, CI, free-tier deployment files, docs. *Check:* the image runs the full journey.
- [ ] **M9 Public deployment.** Needs the owner's hosting account.

## Agents

Two in total. The main agent builds and integrates. The second is an independent reviewer, so the work is
judged by someone who did not write it.

## Risks

| Risk | Response |
|---|---|
| Free CPU is slow (0.1 core on Render) | Small model, two runs at most, a queue |
| Free Postgres is small (Neon) | Half-precision models, 40 runs per project, old guests removed |
| Some attacks stay undetected | Say so in the product and the benchmark |
