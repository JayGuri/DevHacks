# Project audit

State of the repository at tag `legacy-hackathon` (December 2026). Findings marked **ran** were
confirmed by running the code, the rest by reading it.

## What it was meant to be

ARFL: *Asynchronous Robust Federated Learning*. Several people train one model together without
sharing data. Slow participants do not hold up the rest, malicious participants cannot wreck the
model, and a dashboard shows it happening. The hackathon demo was planned for four laptops: a server,
two honest clients and "Mallory".

## What was actually there

| Part | Reality |
|---|---|
| `async_federated_learning/` (engine) | Some sound pieces (FedBuff buffer, aggregation rules, attacks), but it could not start. |
| `backend/` (web API) | Auth and projects worked. Training was a random-number generator. |
| `frontend/` | A React dashboard that showed mock data by default. |

## Critical findings

1. **The dashboard's results were simulated, not trained.** `coordinator._simulate_aggregation_accuracy` returned a preset curve
   per method: FedAvg capped at 30%, trimmed mean climbing to 93%. Loss, detection rates and cosine
   distances were `random.gauss` around numbers chosen by reading the attacker flag. The browser had a
   second set of placeholder curves in `mockData.js`. No model was ever trained for the UI.
2. **The real engine could not run (ran).** `.gitignore` listed `data/`, so the `data` package that
   `main.py` and `fl_client.py` import was never committed on any branch. Half the test files failed at
   import. The only stored result, a smoke test, reached 9.3% on ten classes, which is chance.
3. **No authorization (ran).** Any signed-in user could read private projects and their invite codes,
   archive other people's projects, reset their training, block their nodes and approve their own join
   requests. The WebSocket never checked its token.
4. **No validation (ran).** `byzantineFraction: 9` was accepted and logged "90 byzantine, -81 honest".
   `"notanemail"` with password `"x"` and an empty name created an account.
5. **The privacy claim was wrong.** The formula had an arbitrary 0.01 factor. With the default noise of
   0.1, the correct epsilon after ten rounds is above 500: effectively no protection.
6. **The signature algorithm helped attackers.** SABD added the model's drift to every stale update
   before comparing it. That excuses slow honest clients, and stale attackers with them. Measured on
   stale random-noise attackers, it separated them no better than chance (AUC 0.47).
   See [docs/BENCHMARKS.md](docs/BENCHMARKS.md).
7. **Nobody could become a Team Lead.** Sign-up always created contributors, and only a lead could
   promote. In API mode the admin half of the product was unreachable.

## Other findings

- Approvals, role changes and "Recover key" lived only in browser memory or did nothing.
- Training state was in memory only; a restart lost it.
- A default JWT secret was in the source. CORS allowed every origin with credentials.
- Join-request and notification ids came from the clock, so two in one millisecond collided.
- 5.5 MB of JavaScript, mostly a decorative Spline scene on the login page, loaded for everyone.
- The login page showed "14,282 nodes active", "99.9982% uptime" and "AES-256". None were real.
- The sign-in heading was black on near-black. ESLint reported 43 errors.
- Leftovers: `__MACOSX/`, five one-off scripts in the engine root, docs for features not wired in.

## What to keep

The idea, and with it the project, membership and invite model; buffered asynchronous aggregation;
the five aggregation rules and the attack list; SABD's goal; FEMNIST and Shakespeare as the two tasks;
the undefended comparison line; a timeline that shows who trained when.

## What to replace

The simulated coordinator (with real training), PyTorch (about 700 MB installed, for a 51k-parameter
model), both mock layers, the global-role system (a project lead is enough), the 3D scene, and the
visual design.

Secure aggregation is dropped on purpose. It hides individual updates from the server, and inspecting
individual updates is the whole point of SABD.
