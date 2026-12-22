import { Pause, Play } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { api, useAction, type NodeInfo, type ProjectCard, type RoundEvent, type RunCard, type RunEvent, type User } from "../api";
import { AccuracyChart } from "../charts/AccuracyChart";
import { Timetable } from "../charts/Timetable";
import { Problem, useSession, Waking } from "../ui";

function Replay() {
  const [demo, setDemo] = useState<{ nodes: NodeInfo[]; events: RunEvent[] }>();
  const [failed, setFailed] = useState(false);
  const [seen, setSeen] = useState(0);
  const [playing, setPlaying] = useState(() => typeof matchMedia === "undefined" || !matchMedia("(prefers-reduced-motion: reduce)").matches);
  useEffect(() => {
    let gone = false;
    fetch("/demo.json").then((r) => (r.ok ? r.json() : Promise.reject(r))).then((d) => {
      if (gone) return;
      setDemo(d);
      setSeen(matchMedia("(prefers-reduced-motion: reduce)").matches ? d.events.length : 90);
    }).catch(() => gone || setFailed(true));
    return () => { gone = true; };
  }, []);
  const total = demo?.events.length ?? 0;
  const done = total > 0 && seen >= total;
  useEffect(() => {
    if (!playing || !total || done) return;
    const timer = setInterval(() => setSeen((n) => Math.min(n + 1, total)), 90);
    return () => clearInterval(timer);
  }, [playing, total, done]);
  const events = useMemo(() => demo?.events.slice(0, seen) ?? [], [demo, seen]);
  const rounds = events.filter((e): e is RoundEvent => e.type === "round");
  if (failed) return null; // the page reads fine without the recording
  return (
    <section className="sheet replay stack" aria-label="Recorded training run" style={{ minHeight: "54rem" }}>
      {!demo && <p className="soft" role="status">Loading a recorded run…</p>}
      {demo && (
        <>
          <header className="title">
            <div>
              <h2>Four of these sixteen devices are attacking</h2>
              <p className="soft">A recorded run on real handwriting. The dashed line is the same training with no defence.</p>
            </div>
            <button className="button quiet small" onClick={() => { if (done) setSeen(0); setPlaying(done || !playing); }}>
              {playing && !done ? <><Pause size={16} />Pause</> : <><Play size={16} />{done ? "Replay" : "Play"}</>}
            </button>
          </header>
          <AccuracyChart
            label="Digits recognised correctly, by round" rounds={40} height={230}
            series={[
              { name: "With the defence", color: "var(--defended)", points: rounds.map((r) => [r.round, r.accuracy]) },
              { name: "Without it", color: "var(--undefended)", dashed: true, points: rounds.map((r) => [r.round, r.twinAccuracy ?? 0]) },
            ]}
          />
          <Timetable nodes={demo.nodes} events={events} live={!done} />
        </>
      )}
    </section>
  );
}

export function Landing() {
  useEffect(() => { document.title = "ARFL: federated learning that survives liars"; }, []);
  const { user, setUser } = useSession();
  const go = useNavigate();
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
  return (
    <>
      <div className="hero">
        <h1>Train one model on many devices, even when some of them lie</h1>
        <p>In federated learning, data stays where it is and only model updates travel. That also means anyone can send a bad one. ARFL averages updates as they arrive, spots the harmful ones and keeps learning.</p>
        <div className="actions">
          <button className="button" disabled={start.busy} onClick={() => start.run()}>{start.busy ? "Starting…" : "Start a run now"}</button>
          <Link className="button quiet" to="/learn">How it works</Link>
          {!user && <span className="soft">No account needed.</span>}
        </div>
        {start.busy && <Waking />}
        {start.error?.runId ? <p className="note">You already have a run in progress. <Link to={`/runs/${start.error.runId}`}>Open it</Link></p> : <Problem error={start.error} />}
      </div>
      <Replay />
      <div className="ways">
        <section><h2>Attack your own model</h2><p>Pick from seven attacks and five ways of averaging. A skull marks a device set up as an attacker, which the defence is never told. Change the defence or block a device while training is under way, and see the effect in the next round.</p></section>
        <section><h2>Join from your browser</h2><p>Draw a few digits or paste some text. Your browser trains on them and sends the change in weights. The drawings never leave your device. You can also send a bad update on purpose.</p></section>
        <section><h2>Put a number on privacy</h2><p>Private runs clip every update, add calibrated noise and report a provable upper bound on what the run could reveal about any one device. They can stop at a limit you set.</p></section>
      </div>
    </>
  );
}
