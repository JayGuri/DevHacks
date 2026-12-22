import { Pause, Play } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, useAction, type NodeInfo, type ProjectCard, type RoundEvent, type RunCard, type User } from "../api";
import { useRecording } from "../arena/recording";
import type { Chapter } from "../arena/stage";
import { Bot } from "../Bot";
import { AccuracyChart } from "../charts/AccuracyChart";
import { Timetable } from "../charts/Timetable";
import { percent } from "../format";
import { Problem, useSession, Waking } from "../ui";

const Arena = lazy(() => import("../arena/Arena"));
const CHAPTERS: Chapter[] = ["overview", "data", "lie", "result", "join"];
/** The visitor, who joins the circle in the last chapter. */
const YOU: NodeInfo = { id: "you", kind: "live", samples: 0, updates: 0, accepted: 0, rejected: 0, flagged: false, blocked: false, trust: 0.5, alignment: 0, staleness: 0, owner: "You" };

/** For machines that can't draw the 3D scene. */
const Crowd = () => <div className="flat-crowd">{(["mint", "blue", "red", "yellow", "cream", "red", "blue", "mint", "yellow"] as const).map((paint, i) => <Bot key={i} paint={paint} size={110} />)}</div>;

export function Landing() {
  useEffect(() => { document.title = "ARFL: federated learning that survives liars"; }, []);
  const { user, setUser } = useSession();
  const go = useNavigate();
  const { nodes, events, failed, done, playing, toggle } = useRecording();
  const [chapter, setChapter] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [wide, setWide] = useState(true);
  const story = useRef<HTMLDivElement>(null);
  const rounds = events.filter((e): e is RoundEvent => e.type === "round");
  const last = rounds.at(-1);
  const joined = chapter === 4;
  const cast = useMemo(() => nodes && (joined ? [...nodes, YOU] : nodes), [nodes, joined]);

  useEffect(() => {
    setMounted(true); // the 3D view exists only in browsers, not in the prerendered page
    const list = matchMedia("(min-width: 60rem), (orientation: landscape)");
    const update = () => setWide(list.matches);
    update();
    list.addEventListener("change", update);
    const watcher = new IntersectionObserver((seen) => {
      for (const s of seen) if (s.isIntersecting) setChapter([...story.current!.querySelectorAll(".chapter")].indexOf(s.target));
    }, { rootMargin: "-50% 0px -50% 0px" });
    story.current!.querySelectorAll(".chapter").forEach((c) => watcher.observe(c));
    return () => {
      list.removeEventListener("change", update);
      watcher.disconnect();
    };
  }, []);

  const start = useAction(async () => {
    // The server may still be waking up, so ask who this is before making a new guest.
    const me = user ?? (await api<User | null>("GET", "/auth/me"));
    if (me) setUser(me);
    else setUser(await api<User>("POST", "/auth/guest"));
    const { mine } = await api<{ mine: ProjectCard[] }>("GET", "/projects");
    const project = mine.find((p) => p.role === "lead") ?? (await api<ProjectCard>("POST", "/projects", { name: "My first project" }));
    const run = await api<RunCard>("POST", `/projects/${project.id}/runs`, { name: "Direction flippers, defended", config: {} });
    void go(`/runs/${run.id}`);
  });
  const begin = <button className="button big" disabled={start.busy} onClick={() => start.run()}>{start.busy ? "Starting…" : "Start a run now"}</button>;
  const outcome = (
    <>
      {start.busy && <Waking />}
      {start.error?.runId ? <p className="note">You already have a run in progress. <Link to={`/runs/${start.error.runId}`}>Open it</Link></p> : <Problem error={start.error} />}
    </>
  );

  return (
    <div className="landing">
      <div className="story" ref={story}>
        <div className="scene">
          {mounted && cast && (
            <Suspense fallback={null}>
              <Arena nodes={cast} selected={joined ? "you" : null} paused={!playing} won={done} events={events} shield twin chapter={CHAPTERS[chapter]} shift={wide ? 0.22 : 0} drop={wide ? 0 : chapter === 0 ? 0.285 : chapter === 2 || joined ? -0.31 : -0.14} fallback={<Crowd />} />
            </Suspense>
          )}
          {nodes && (
            <button className="button quiet small scene-pause" onClick={toggle}>
              {playing ? <><Pause size={16} />Pause</> : <><Play size={16} />Play</>}
            </button>
          )}
        </div>
        <section className="chapter hero">
          <div>
            <h1>Train one model on many devices, even when some of them lie</h1>
            <p>Sixteen devices are teaching one model to read handwriting. Four are sabotaging it. Watch the shield.</p>
            <div className="actions">
              {begin}
              <Link className="button quiet big" to="/learn">How it works</Link>
            </div>
            {!user && <p className="soft">Free, and no account needed.</p>}
            {!joined && outcome}
          </div>
        </section>
        <section className="chapter">
          <div>
            <h2>Your data never leaves you</h2>
            <p>Each device learns from its own handwriting and keeps it. What it throws to the middle is only the change it would make to the model. That's federated learning.</p>
          </div>
        </section>
        <section className="chapter">
          <div>
            <h2>But some of them lie</h2>
            <p>The ones with horns send the exact opposite of what they learned. Nobody tells the defence who they are. It works that out from what they send, without mistaking a slow device for a hostile one.</p>
          </div>
        </section>
        <section className="chapter">
          <div>
            <h2>One learns. The other is wrecked.</h2>
            <p>Both models were offered the same updates. Only the left one was protected. The clearer the digit, the more its model gets right.</p>
            {last && (
              <dl className="versus">
                <div><dt>Protected</dt><dd className="good">{percent(last.accuracy, 0)}</dd></div>
                <div><dt>Unprotected</dt><dd className="bad">{percent(last.twinAccuracy, 0)}</dd></div>
              </dl>
            )}
          </div>
        </section>
        <section className="chapter">
          <div>
            <h2>There's a space for you</h2>
            <p>Start a real run, draw a few digits, and your own robot drops into the circle. Help the model, or try to wreck it.</p>
            <div className="actions">{begin}</div>
            {joined && outcome}
          </div>
        </section>
      </div>

      <div className="wide">
        {!failed && (
          <section className="sheet replay stack" aria-label="Recorded training run">
            <header className="title">
              <div>
                <h2>Every throw, on the record</h2>
                <p className="soft">The recorded run you just watched, update by update. The dashed line is the same training with no defence.</p>
              </div>
            </header>
            {!nodes && <p className="soft" role="status">Loading a recorded run…</p>}
            {nodes && (
              <>
                <AccuracyChart
                  label="Digits recognised correctly, by round" rounds={40} height={230}
                  series={[
                    { name: "With the defence", color: "var(--defended)", points: rounds.map((r) => [r.round, r.accuracy]) },
                    { name: "Without it", color: "var(--undefended)", dashed: true, points: rounds.map((r) => [r.round, r.twinAccuracy ?? 0]) },
                  ]}
                />
                <Timetable nodes={nodes} events={events} live={!done} />
              </>
            )}
          </section>
        )}
        <div className="ways">
          <section className="coral"><Bot paint="red" size={92} /><h2>Attack your own model</h2><p>Pick from seven attacks and five ways of averaging. Change the defence or block a device while training is under way, and see the effect in the next round.</p></section>
          <section className="blue"><Bot paint="yellow" size={92} /><h2>Join from your browser</h2><p>Draw a few digits and your own robot joins the circle. Your browser trains on them and sends only the change. You can also cheat, and see if you get caught.</p></section>
          <section className="mint"><Bot paint="cream" size={92} /><h2>Put a number on privacy</h2><p>Private runs clip every update, add calibrated noise and report a provable upper bound on what the run could reveal about any one device.</p></section>
        </div>
      </div>
    </div>
  );
}
