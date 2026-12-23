# Testing report

What was run, on 22 and 23 December 2026, on Windows 11 with Python 3.12 and Node 20, plus the Linux container.

| Check | Result |
|---|---|
| Engine tests: gradients, data split, attacks, averaging, detector, privacy accounting | 39 passed |
| Settings tests: the development session secret | 2 passed |
| API tests: accounts, permissions, runs, streaming, browser updates, queueing, migrations, proxy headers | 43 passed |
| Interface unit tests, including training parity with Python | 5 passed |
| Lint and types: Ruff, ESLint, TypeScript | Clean |
| The same API tests against Postgres 17, in CI | 43 passed |
| Browser journeys against the container with Postgres | 14 passed |
| 30 quick pause-and-resume pairs over HTTP against the container | None lost |
| Lighthouse on the front page and How it works, mobile | 100 for accessibility, best practices and SEO |
| 3D scene on integrated graphics (Intel UHD), 1280 x 760 | 144 frames a second, slowest frame 14 ms, no console errors |
| 3D scene with reduced motion, and without graphics hardware | Holds still; falls back to flat robots |
| `npm audit` | 0 vulnerabilities |
| `pip-audit` | Nothing in the app's dependencies; advisories only for the local `pip` tool |

## Browser journeys

1. A guest starts a run, draws digits, trains in the browser, has the update accepted, blocks a device, changes
   the averaging rule, pauses, resumes, stops, then has the model read a hand-drawn 7. No console errors.
2. Two people: ask to join, notification, approval, watching the same run, sending an update, removal.
3. A private project is invisible to strangers, opens with the code, and is gone after deletion.
4. Wrong password, sign out, sign in, return to the page you came from.
5. The live view recovers from a proxy error, and says so when access is lost.
6. Taking part and reading a verdict with the keyboard alone.
7. Six pages at 320, 360, 768 and 1440 pixels in both themes, with no sideways scrolling.
8. On a phone, the note on any update stays inside the page.
9. The front page still works when its recording cannot load.
10. Public pages show at once while the server sleeps, and a run started meanwhile begins when it wakes.
11. Search engines get full HTML for public pages and a noindex shell for the rest.

## Independent review

A second agent, which had not written any of it, used every screen and probed the engine. It reported 28 findings: 1
blocker, 11 major, 11 minor and 5 polish. IMPLEMENTATION_LOG.md lists what was done about them.

It then checked every fix and looked again. The second pass found one blocker (a run lost when paused and resumed
within a moment) and 11 smaller points. All were fixed, and the blocker has a test that fails on the old code.

## Free-tier rehearsal

The container limited to a tenth of a CPU and 512 MB took about a minute to start and reached round 30 of 40
in 55 seconds. Memory in normal use was about 105 MB. A real host's CPU may be slower.

## Public site

On https://arfl.vercel.app a guest started a run, watched it live, trained in the browser and had the update accepted,
with no console errors. The first run took 24 seconds to open because the free server had gone to sleep.

Repeated wrong passwords are refused after ten tries. The limit follows the visitor's own address, whether they come through
Vercel or straight to Render, and forged address headers do not get round it. If the host answers with an error page while
the server wakes, the site keeps trying for 90 seconds.

## A clean copy

A fresh clone from GitHub was set up by following the README, once with Docker and once without. Both started. The backend
tests passed in it, and all 14 browser journeys passed against its Docker copy. Every link in the documents works.

## Phones

Every screen was walked through by touch at iPhone 13 size in WebKit, the engine Safari uses, and at Galaxy S9+ size in
Chromium: starting a run, drawing, sending an update, stopping. No errors and no sideways scrolling. The front page was also
checked with an iPhone on its side and on an iPad Mini. This found and fixed overlapping labels, text over the robots, cards
hiding the robot they describe, and small tap targets.

## Not tested

- Firefox, and Safari itself. WebKit was driven at phone size only.
- The 3D scene on a physical phone. Phone sizes were checked with a laptop's graphics.
- A screen reader. Names, roles and keyboard use were checked, but not by ear.
- Many simultaneous viewers. The design expects tens, not thousands.
