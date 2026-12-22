import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, isActive, useAction, useApi, useRun, type ControlEvent, type NodeInfo, type RoundEvent, type Run, type RunConfig } from "../api";
import { AccuracyChart, type Series } from "../charts/AccuracyChart";
import { Timetable } from "../charts/Timetable";
import { AGGREGATORS, ATTACKS, KIND, nodeName, percent, plural, TASKS } from "../format";
import { Digit } from "../node/DrawPad";
import { Playground } from "../node/Playground";
import { TakePart } from "../node/TakePart";
import { Confirm, Field, Loading, Problem, Slider, StatusTag, useSession, useTitle } from "../ui";

type Samples = Record<string, { pixels?: string; labels?: number[]; speakers?: string[] }>;

const unpack = (pixels: string) => {
  const bytes = Uint8Array.from(atob(pixels), (c) => c.charCodeAt(0));
  return Array.from({ length: bytes.length / 784 }, (_, i) => Float32Array.from(bytes.subarray(i * 784, (i + 1) * 784), (v) => v / 255));
};

function describe({ change, by }: ControlEvent, nodes: NodeInfo[]): string {
  const did: string[] = [];
  if (change.aggregator) did.push(`switched averaging to ${AGGREGATORS[change.aggregator][0].toLowerCase()}`);
  if (change.detection !== undefined) did.push(`turned detection ${change.detection ? "on" : "off"}`);
  if (change.strictness !== undefined) did.push(`set strictness to ${Math.round(change.strictness * 100)}%`);
  if (change.node) {
    const node = nodes.find((n) => n.id === change.node);
    did.push(`${change.blocked ? "blocked" : "unblocked"} ${node ? nodeName(node) : "a device"}`);
  }
  return `${by} ${did.join(" and ")}`;
}

function NodePanel({ node, run, samples }: { node: NodeInfo; run: Run; samples?: Samples }) {
  const data = samples?.[node.id];
  const digits = useMemo(() => (data?.pixels ? unpack(data.pixels) : []), [data]);
  const block = useAction(() => api("PUT", `/runs/${run.id}/nodes/${node.id}/block`, { blocked: !node.blocked }));
  return (
    <section className="sheet stack" aria-label={nodeName(node)}>
      <header className="title">
        <div><h2>{nodeName(node)}</h2><p className="soft">{KIND[node.kind]}{node.blocked && ", blocked"}. Holds {plural(node.samples, "example")}.</p></div>
        {run.role === "lead" && isActive(run.status) && <button className="button small quiet" disabled={block.busy} onClick={() => block.run()}>{node.blocked ? "Unblock device" : "Block device"}</button>}
      </header>
      <Problem error={block.error} />
      <dl className="facts">
        <div><dt>Updates accepted</dt><dd>{node.accepted}</dd></div>
        <div><dt>Updates refused</dt><dd>{node.rejected}</dd></div>
        {!run.config.privacy && <div><dt>Trust so far</dt><dd>{percent(node.trust, 0)}</dd></div>}
        <div><dt>Rounds late, last time</dt><dd>{node.staleness}</dd></div>
      </dl>
      {digits.length > 0 && (
        <div>
          <p style={{ marginBottom: "0.5rem" }}>{node.kind === "byzantine" && run.config.attack === "label_flipping" ? "What it trains on. The labels are wrong on purpose:" : "Some of what it trains on:"}</p>
          <div className="thumbs">{digits.map((d, i) => <span key={i} className="thumb"><Digit pixels={d} />{data!.labels![i]}</span>)}</div>
        </div>
      )}
      {data?.speakers && <p>Trains on lines spoken by {data.speakers.join(", ")}.</p>}
    </section>
  );
}

function Defence({ run }: { run: Run }) {
  const now = useMemo(() => run.events.reduce<RunConfig>((c, e) => (e.type === "control" ? { ...c, ...e.change } : c), run.config), [run.events, run.config]);
  const [strictness, setStrictness] = useState<number | null>(null);
  const tune = useAction((change: Partial<RunConfig>) => api("PATCH", `/runs/${run.id}/tuning`, change));
  return (
    <section className="sheet form">
      <header style={{ margin: 0 }}><h2>Change the defence</h2></header>
      <p className="soft">Takes effect from the next update.</p>
      <Field label="Averaging" hint={AGGREGATORS[now.aggregator][1]}>
        {(p) => <select {...p} value={now.aggregator} disabled={tune.busy} onChange={(e) => tune.run({ aggregator: e.target.value })}>{Object.entries(AGGREGATORS).map(([k, v]) => <option key={k} value={k} disabled={now.privacy && !["fedavg", "trimmed_mean"].includes(k)}>{v[0]}</option>)}</select>}
      </Field>
      {!now.privacy && (
        <>
          <label className="check"><input type="checkbox" checked={now.detection} disabled={tune.busy} onChange={(e) => tune.run({ detection: e.target.checked })} />Refuse suspicious updates</label>
          <Slider label="Strictness" value={strictness ?? now.strictness} show={`${Math.round((strictness ?? now.strictness) * 100)}%`} min={0.05} max={0.9} step={0.05} disabled={!now.detection} onChange={setStrictness} />
          {strictness !== null && strictness !== now.strictness && <div><button className="button small" disabled={tune.busy} onClick={() => tune.run({ strictness })}>Apply strictness</button></div>}
        </>
      )}
      <Problem error={tune.error} />
    </section>
  );
}

function Outcome({ run, last }: { run: Run; last?: RoundEvent }) {
  const c = run.config;
  const caught = last && last.tp + last.fn > 0 ? last.tp / (last.tp + last.fn) : null;
  const wronged = last && last.fp + last.tn > 0 ? last.fp / (last.fp + last.tn) : null;
  return (
    <section className="sheet">
      <header><h2>{c.privacy ? "Privacy so far" : "How detection is doing"}</h2></header>
      {c.privacy ? (
        <>
          <dl className="facts"><div><dt>Epsilon spent{c.epsilon_budget ? ` of ${c.epsilon_budget}` : ""}</dt><dd>{last?.epsilon ?? 0}</dd></div></dl>
          <p className="soft" style={{ marginTop: "0.75rem" }}>
            {(last?.epsilon ?? 0) <= 1 ? "A strong guarantee: one device's data barely changes the result." : (last?.epsilon ?? 0) <= 10 ? "A moderate guarantee, in the range many deployed systems use." : "A weak guarantee. It has mathematical meaning, but would not protect a determined target. Raise the noise or run fewer rounds."}
            {" "}Delta is 0.00001. Only the averaged model is protected; the server still sees each update.
          </p>
        </>
      ) : (
        <>
          <dl className="facts">
            {caught !== null && <div><dt>Attacks spotted</dt><dd>{percent(caught, 0)}</dd></div>}
            <div><dt>Honest updates suspected</dt><dd>{percent(wronged, 0)}</dd></div>
          </dl>
          {caught !== null && caught < 0.3 && last!.round > 5 && <p className="soft" style={{ marginTop: "0.75rem" }}>{c.attack === "a_little_is_enough" ? "Stealth updates look honest one at a time, so this detector misses them. In our benchmark it also did little harm." : "Most attacks are getting past detection. Try a higher strictness."}</p>}
        </>
      )}
    </section>
  );
}

export default function RunPage() {
  const { id = "" } = useParams();
  const { run, error, connected, reload } = useRun(id);
  const { user } = useSession();
  const go = useNavigate();
  const [picked, setPicked] = useState<string | null>(null);
  const [tab, setTab] = useState<"join" | "try" | null>(null);
  const [deleting, setDeleting] = useState(false);
  const { data: samples } = useApi<Samples>(run && picked ? `/runs/${id}/samples` : null);
  const control = useAction((action: string) => api("POST", `/runs/${id}/control`, { action }));
  const remove = useAction(async () => { await api("DELETE", `/runs/${id}`); void go(`/projects/${run!.project_id}`); });
  useTitle(run?.name ?? "Run");
  const rounds = useMemo(() => run?.events.filter((e): e is RoundEvent => e.type === "round") ?? [], [run?.events]);

  if (!run) {
    if (error?.status === 404) return <div className="empty"><h1>Run not found</h1><p>It may be in a private project, or deleted.</p><Link className="button" to="/projects">Go to projects</Link></div>;
    return error ? <Problem error={error} retry={reload} /> : <Loading what="run" />;
  }
  const c = run.config;
  const active = isActive(run.status);
  const lead = run.role === "lead";
  const last = rounds.at(-1);
  const node = run.nodes.find((n) => n.id === picked);
  const attackers = run.nodes.filter((n) => n.kind === "byzantine").length;
  const controls = run.events.filter((e): e is ControlEvent => e.type === "control");
  const series: Series[] = [{ name: c.privacy ? "Private model" : "Defended", color: "var(--defended)", points: rounds.map((r) => [r.round, r.accuracy]) }];
  if (!c.privacy) series.push({ name: "Undefended", color: "var(--undefended)", dashed: true, points: rounds.map((r) => [r.round, r.twinAccuracy ?? 0]) });
  const canJoin = active && run.role !== null;
  const shown = tab ?? (canJoin ? "join" : "try");
  const again = active ? null : <button className="button quiet" onClick={() => setDeleting(true)}>Delete run</button>;

  return (
    <div className="stack">
      <div className="title">
        <div>
          <Link className="crumb" to={`/projects/${run.project_id}`}>{run.project_name}</Link>
          <h1>{run.name}</h1>
          <p className="soft" style={{ marginTop: "0.4rem" }}>
            {TASKS[c.task][0]} on {c.clients} devices{attackers > 0 ? `, ${attackers} attacking (${ATTACKS[c.attack][0].toLowerCase()})` : ", all honest"}. {c.privacy ? "Differentially private." : c.detection ? "Detection was on at the start." : "Detection was off at the start."}
          </p>
        </div>
        <div className="actions">
          <StatusTag status={run.status} /><span>Round {last?.round ?? 0} of {c.rounds}</span>
          {lead && active && (
            <>
              <button className="button quiet" disabled={control.busy || run.status === "queued"} onClick={() => control.run(run.status === "paused" ? "resume" : "pause")}>{run.status === "paused" ? "Resume" : "Pause"}</button>
              <button className="button quiet" disabled={control.busy} onClick={() => control.run("stop")}>Stop</button>
            </>
          )}
          {lead && again}
        </div>
      </div>
      <Problem error={control.error} />
      {active && !connected && <p className="note" role="status">Connection lost. Reconnecting; training carries on without you.</p>}
      {run.note && <p className="note">{run.note}</p>}

      <section className="sheet">
        <header><h2>{c.task === "digits" ? "Digits recognised correctly" : "Next letters predicted correctly"}</h2>{!c.privacy && <p className="soft">The dashed model gets the same updates with a plain average and no checks.</p>}</header>
        <AccuracyChart label="Accuracy by round" rounds={c.rounds} series={series} marks={controls.map((e) => ({ round: e.round, text: describe(e, run.nodes) }))} />
        <details><summary>Show as a table</summary>
          <div className="scroll" style={{ maxHeight: "20rem" }}><table><thead><tr><th>Round</th><th className="num">{series[0].name}</th>{!c.privacy && <th className="num">Undefended</th>}<th>Averaging</th></tr></thead>
            <tbody>{rounds.map((r) => <tr key={r.round}><td>{r.round}</td><td className="num">{percent(r.accuracy)}</td>{!c.privacy && <td className="num">{percent(r.twinAccuracy)}</td>}<td>{AGGREGATORS[r.aggregator][0]}</td></tr>)}</tbody></table></div>
        </details>
      </section>

      <div className={lead && active ? "split" : "stack"}>
        <div className="stack">
          <section className="sheet">
            <header><h2>Who sent what, and when</h2><p className="soft">A bar that crosses three lines arrived three rounds late. Select a device for detail.</p></header>
            {run.nodes.length ? <Timetable nodes={run.nodes} events={run.events} live={active} selected={picked} onSelect={(n) => setPicked(n === picked ? null : n)} /> : <p className="soft">Devices appear when training starts.</p>}
          </section>
          {node && <NodePanel key={node.id} node={node} run={run} samples={samples} />}
        </div>
        <div className={lead && active ? "stack" : "fields"}>
          {lead && active && <Defence run={run} />}
          <Outcome run={run} last={last} />
          {controls.length > 0 && <section className="sheet"><header><h2>Changes made</h2></header><ul className="list">{controls.map((e, i) => <li key={i}>{describe(e, run.nodes)}<span className="soft">Round {e.round}</span></li>)}</ul></section>}
        </div>
      </div>

      <section className="sheet">
        {canJoin && (
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={shown === "join"} onClick={() => setTab("join")}>Take part</button>
            <button role="tab" aria-selected={shown === "try"} onClick={() => setTab("try")}>Try the model</button>
          </div>
        )}
        {!canJoin && <header><h2>Try the model</h2></header>}
        {shown === "join" && canJoin ? <TakePart run={run} /> : <Playground run={run} round={last?.round ?? 0} />}
        {active && !run.role && <p className="soft" style={{ marginTop: "1rem" }}>{user ? "Join the project to send updates of your own." : "Sign in and join the project to send updates of your own."}</p>}
      </section>
      {deleting && <Confirm title={`Delete ${run.name}?`} action="Delete run" busy={remove.busy} error={remove.error} onConfirm={() => remove.run()} onClose={() => setDeleting(false)}>This removes the run and its trained model for everyone. It can't be undone.</Confirm>}
    </div>
  );
}
