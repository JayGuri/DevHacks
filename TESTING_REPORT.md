# Testing report

What was run, on 22 December 2026, on Windows 11 with Python 3.12 and Node 20, plus the Linux container.

| Check | Result |
|---|---|
| Engine tests: gradients, data split, attacks, averaging, detector, privacy accounting | 39 passed |
| API tests: accounts, permissions, runs, streaming, browser updates, migrations | 32 passed |
| Interface unit tests, including training parity with Python | 5 passed |
| Lint and types: Ruff, ESLint, TypeScript | Clean |
| The same API tests against Postgres 17 | 32 passed |
| Browser journeys against the container with Postgres | 7 passed |
| `npm audit` | 0 vulnerabilities |
| `pip-audit` | Nothing in the app's dependencies; advisories only for the local `pip` tool |

## Browser journeys

1. A guest starts a run, draws digits, trains in the browser, has the update accepted, blocks a device, changes
   the averaging rule, pauses, resumes, stops, then has the model read a hand-drawn 7. No console errors.
2. Two people: ask to join, notification, approval, watching the same run, sending an update, removal.
3. A private project is invisible to strangers, opens with the code, and is gone after deletion.
4. Wrong password, sign out, sign in, return to the page you came from.
5. Six pages at 360, 768 and 1440 pixels in both themes, with no sideways scrolling.

## Free-tier rehearsal

The container limited to a tenth of a CPU and 512 MB took about a minute to start and reached round 30 of 40
in 55 seconds. Memory in normal use was about 105 MB. A real host's CPU may be slower.

## Not tested

- Safari and Firefox. Only Chromium was driven.
- A screen reader. Names, roles and keyboard use were checked, but not by ear.
- Many simultaneous viewers. The design expects tens, not thousands.
- The CI workflow itself, which needs a push to GitHub.
