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
