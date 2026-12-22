# Implementation log

Newest last. Each entry says what changed and why. Commits hold the detail.

1. **Audit.** Ran the hackathon version. Most of its "training" was scripted numbers, the dataset package had
   never been committed, and strangers could read private invite codes. See PROJECT_AUDIT.md. The original is
   kept at the tag `legacy-hackathon`.
2. **Engine.** Replaced with one that trains for real: FEMNIST digits by writer and Shakespeare by speaker, an
   event-driven clock, seven attacks, five averaging rules, and an undefended copy trained alongside.
3. **Detector.** The original correction for late updates also excused late attackers. Redesigned to use lateness
   as evidence. Measured in docs/BENCHMARKS.md.
4. **Backend.** Accounts, guests, projects, invite codes, join requests, notifications, runs, live steering, an
   event stream, migrations. Global roles were replaced by a role per project.
5. **Security pass.** An automated review found six problems, all fixed: private runs exposed a noise-free copy
   and detector scores; privacy noise came from the public seed; live updates could pass the privacy budget;
   open streams survived losing access; live device ids could collide; old invite codes let removed people back in.
   This removed detection from private runs. It is a real trade-off, stated in the product.
6. **Interface.** Rebuilt from nothing in React and TypeScript with plain CSS. The 3D scene, node matrix and
   Gantt chart became one timetable, which shows the thing that matters: who was late, by how much, and what
   was refused. First load fell from about 5.5 MB of script to 290 kB (94 kB compressed).
7. **Browser training.** The network was ported to TypeScript and pinned to the Python version by a shared
   fixture. People draw digits or paste text, train in a worker, and may misbehave on purpose.
8. **Delivery.** One container, Compose with Postgres, a Render blueprint, and CI on SQLite and Postgres.
9. **Independent review, first pass.** All 28 findings were addressed. The main ones:
   - Paused runs held training slots, so two people could stop everyone. Pausing now frees the slot.
   - Labels said "Defended" whatever the settings. They now say "This run" and "No protection", and the size cap that
     applies even with detection off is disclosed.
   - The privacy preset implied protection it did not give. It is now called "What privacy costs", the dialog estimates
     the final epsilon, and budgets too small for one round are refused.
   - Shakespeare reached 23%, not the 40% claimed. With four times the data per device it reaches a third, and false
     refusals fell from a third to between 0% and 5%. The claim was corrected too.
   - The live view died after any error page. It now reconnects, and says so if access was lost.
   - Changing the averaging rule at the wrong millisecond could under-scale privacy noise. The rule is read once.
   - Full projects silently deleted their oldest run, and old guest accounts could leave a shared project without a lead.
   - Digits can be added without drawing, and verdicts can be read by touch and keyboard.
   - One finding was answered with wording rather than code: a person in a browser can compute the honest direction, so
     the explanation now calls lateness evidence and not proof.
10. **README.** Rewritten with a banner, a recording, screenshots and results. CONTRIBUTING.md added.
11. **Second review pass.** A quick pause and resume no longer loses a run. Chart notes stay on a phone screen, budget
    errors sit beside their field in plain words, the privacy estimate never exceeds one contribution per round, a
    closed page stops reconnecting, and visitors who leave mid-request no longer log errors. The session secret used
    in development is readable by its owner only. The privacy table now has a script and five seeds.
12. **Search and hosting.** The front page and How it works are built as real HTML and no longer wait for the server.
    Added canonical links, preview cards, structured data, a sitemap and icons; app pages are marked noindex. Vercel
    serves the site and passes the API to Render, with a shared secret so rate limits see real addresses.
13. **3D redesign.** The owner found the live site too plain, and was right. The front page now tells the story in a 3D
    scene played from a recorded run: robots drop into a circle, throw their updates, and a shield breaks the hostile
    ones. Five scroll chapters end with a robot for the visitor. The run page shows the same scene live. New colours
    and headline font throughout. This reverses the choice in step 6 to have no 3D: the old scene was decoration, while
    this one shows real events, and the timetable stays for the detail.
