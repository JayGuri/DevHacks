import { Copy } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, isActive, useAction, useApi, type Project, type RoundEvent, type Run, type RunCard } from "../api";
import { AccuracyChart } from "../charts/AccuracyChart";
import { ago, AGGREGATORS, ATTACKS, percent, TASKS } from "../format";
import { Confirm, Dialog, Field, Loading, Problem, StatusTag, useSession, useTitle } from "../ui";
import { NewRun } from "./NewRun";

const COLORS = ["var(--defended)", "var(--undefended)", "var(--third)"];

function Compare({ ids, version }: { ids: string[]; version: string }) {
  const [runs, setRuns] = useState<Run[]>([]);
  const load = useAction(async () => setRuns(await Promise.all(ids.map((id) => api<Run>("GET", `/runs/${id}`)))));
  const key = ids.join();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- load is rebuilt on every render; only which runs, and how far they are, matter
  useEffect(() => void load.run(), [key, version]);
  if (load.error && !runs.length) return <Problem error={load.error} retry={() => load.run()} />;
  const shown = runs.filter((r) => ids.includes(r.id));
  if (!shown.length) return <Loading what="comparison" />;
  const label = (r: Run) => (shown.filter((o) => o.name === r.name).length > 1 ? `${r.name} (${shown.indexOf(r) + 1})` : r.name);
  return (
    <AccuracyChart
      label="Accuracy by round" rounds={Math.max(...shown.map((r) => r.config.rounds))}
      series={shown.map((r) => ({
        name: label(r), color: COLORS[ids.indexOf(r.id)],
        points: r.events.filter((e): e is RoundEvent => e.type === "round").map((e) => [e.round, e.accuracy]),
      }))}
    />
  );
}

function Runs({ project, onNew }: { project: Project; onNew: () => void }) {
  const { data, error, reload } = useApi<RunCard[]>(`/projects/${project.id}/runs`);
  const [picked, setPicked] = useState<string[]>([]);
  const task = data?.find((r) => r.id === picked[0])?.config.task; // different tasks have no common scale
  const training = data?.some((r) => isActive(r.status));
  useEffect(() => {
    if (!training) return;
    const timer = setInterval(() => void reload(), 3000);
    return () => clearInterval(timer);
  }, [training, reload]);
  if (!data) return error ? <Problem error={error} retry={reload} /> : <Loading what="runs" />;
  if (!data.length) {
    return (
      <div className="empty">
        <p>{project.role === "lead" ? "A run trains one shared model across simulated devices, with the attack and defence you choose. It takes about a minute." : "The project lead has not started a run yet."}</p>
        {project.role === "lead" && <button className="button" onClick={onNew}>Start the first run</button>}
      </div>
    );
  }
  return (
    <>
      <div className="scroll">
        <table className="runs">
          <thead><tr><th><span className="sr">Compare</span></th><th>Run</th><th>Setup</th><th>Status</th><th className="num">Accuracy</th><th className="num">No protection</th></tr></thead>
          <tbody>
            {data.map((r) => (
              <tr key={r.id}>
                <td><input type="checkbox" aria-label={`Compare ${r.name}`} checked={picked.includes(r.id)} disabled={!picked.includes(r.id) && (!r.summary.round || picked.length === 3 || (task !== undefined && r.config.task !== task))} onChange={(e) => setPicked(e.target.checked ? [...picked, r.id] : picked.filter((i) => i !== r.id))} /></td>
                <td><Link to={`/runs/${r.id}`}>{r.name}</Link><br /><span className="soft">{ago(r.created_at)}</span></td>
                <td className="setup">{TASKS[r.config.task][0]}<br /><span className="soft">{ATTACKS[r.config.attack][0]}, {AGGREGATORS[r.config.aggregator][0].toLowerCase()}{r.config.privacy ? ", private" : r.config.detection ? " and detection" : ""}</span></td>
                <td className="state"><StatusTag status={r.status} /></td>
                <td className="num main"><strong>{percent(r.summary.accuracy)}</strong></td>
                <td className="num twin"><span className="only-small">No protection </span>{percent(r.summary.twinAccuracy)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.length > 1 && (picked.length > 1
        ? <div style={{ marginTop: "1.5rem" }}><h3 style={{ marginBottom: "0.75rem" }}>Comparison</h3><Compare ids={picked} version={data.filter((r) => picked.includes(r.id)).map((r) => `${r.status}${r.summary.round}`).join()} /></div>
        : <p className="soft" style={{ marginTop: "0.9rem" }}>Tick two or three runs of the same task to compare them.</p>)}
    </>
  );
}

function Settings({ project, onClose, onSaved }: { project: Project; onClose: () => void; onSaved: () => Promise<void> }) {
  const [form, setForm] = useState({ name: project.name, description: project.description, public: project.public });
  const [deleting, setDeleting] = useState(false);
  const go = useNavigate();
  const save = useAction(async () => { await api("PATCH", `/projects/${project.id}`, form); await onSaved(); onClose(); });
  const remove = useAction(async () => { await api("DELETE", `/projects/${project.id}`); void go("/projects"); });
  if (deleting) {
    return <Confirm title={`Delete ${project.name}?`} action="Delete project" busy={remove.busy} error={remove.error} onConfirm={() => remove.run()} onClose={() => setDeleting(false)}>This removes the project, every run and every saved model for everyone in it. It can't be undone.</Confirm>;
  }
  return (
    <Dialog title="Project settings" onClose={onClose}>
      <form className="form" onSubmit={(e: FormEvent) => { e.preventDefault(); void save.run(); }}>
        <Field label="Name" error={save.error?.fields.name}>{(p) => <input {...p} required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        <Field label="Description">{(p) => <textarea {...p} maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}</Field>
        <label className="check"><input type="checkbox" checked={form.public} onChange={(e) => setForm({ ...form, public: e.target.checked })} />Anyone can find it, watch runs and ask to join</label>
        <Problem error={save.error} />
        <div className="actions">
          <button className="button" disabled={save.busy}>Save changes</button>
          <button type="button" className="link" style={{ marginLeft: "auto", color: "var(--stop)" }} onClick={() => setDeleting(true)}>Delete project</button>
        </div>
      </form>
    </Dialog>
  );
}

function People({ project, reload }: { project: Project; reload: () => Promise<void> }) {
  const { user } = useSession();
  const go = useNavigate();
  const lead = project.role === "lead";
  const [removing, setRemoving] = useState<Project["people"][number] | null>(null);
  const [copied, setCopied] = useState(false);
  const act = useAction(async (method: string, path: string, body?: unknown) => { await api(method, `/projects/${project.id}${path}`, body); await reload(); });
  const remove = useAction(async () => {
    await api("DELETE", `/projects/${project.id}/members/${removing!.user_id}`);
    if (removing!.user_id === user?.id) void go("/projects");
    else await reload();
    setRemoving(null);
  });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(project.invite_code!);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* clipboard refused; the code is on screen to copy by hand */ }
  };
  const leaving = removing?.user_id === user?.id;
  return (
    <aside className="stack">
      {project.requests.length > 0 && (
        <section className="sheet">
          <header><h2>Asking to join</h2></header>
          <ul className="list">
            {project.requests.map((r) => (
              <li key={r.id}>
                <div><strong>{r.name}</strong>{r.message && <p>{r.message}</p>}</div>
                <div className="actions">
                  <button className="button small" disabled={act.busy} onClick={() => act.run("POST", `/requests/${r.id}/approve`)}>Approve</button>
                  <button className="button quiet small" disabled={act.busy} onClick={() => act.run("POST", `/requests/${r.id}/decline`)}>Decline</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="sheet">
        <header><h2>People</h2></header>
        <ul className="list">
          {project.people.map((m) => (
            <li key={m.user_id}>
              <span>{m.name}{m.user_id === user?.id && " (you)"}</span>
              {lead && m.user_id !== user?.id
                ? <span className="actions">
                    <select aria-label={`Role of ${m.name}`} style={{ width: "auto" }} value={m.role} disabled={act.busy} onChange={(e) => act.run("PATCH", `/members/${m.user_id}`, { role: e.target.value })}><option value="lead">Lead</option><option value="contributor">Contributor</option></select>
                    <button className="link" onClick={() => setRemoving(m)}>Remove</button>
                  </span>
                : <span className="soft">{m.role === "lead" ? "Lead" : "Contributor"}</span>}
            </li>
          ))}
        </ul>
        <Problem error={act.error} />
        {project.invite_code && (
          <div style={{ marginTop: "1rem" }}>
            <p className="soft">Invite code</p>
            <div className="actions"><span className="code">{project.invite_code}</span><button className="icon" aria-label="Copy invite code" onClick={copy}><Copy size={18} /></button><span role="status">{copied && "Copied"}</span></div>
            <button className="link" disabled={act.busy} onClick={() => act.run("POST", "/code")}>Make a new code</button>
          </div>
        )}
        {project.role && <button className="link" style={{ marginTop: "0.75rem" }} onClick={() => setRemoving(project.people.find((m) => m.user_id === user?.id) ?? null)}>Leave project</button>}
      </section>
      {removing && (
        <Confirm title={leaving ? `Leave ${project.name}?` : `Remove ${removing.name}?`} action={leaving ? "Leave project" : "Remove person"} busy={remove.busy} error={remove.error} onConfirm={() => remove.run()} onClose={() => setRemoving(null)}>
          {leaving ? "You will need a new invite to come back." : "They lose access straight away, and the invite code changes so the old one can't be reused."}
        </Confirm>
      )}
    </aside>
  );
}

function AskToJoin({ project, reload }: { project: Project; reload: () => Promise<void> }) {
  const { user } = useSession();
  const [message, setMessage] = useState("");
  const ask = useAction(async () => { await api("POST", `/projects/${project.id}/requests`, { message }); await reload(); });
  if (project.requested) return <p className="note">You asked to join. You'll get a notification when a lead answers.</p>;
  if (!user) return <p className="note"><Link to={`/signin?next=/projects/${project.id}`}>Sign in</Link> to ask to join. Members can train on their own data and send updates.</p>;
  return (
    <form className="sheet form" onSubmit={(e: FormEvent) => { e.preventDefault(); void ask.run(); }}>
      <Field label="Message to the lead" hint="Optional.">{(p) => <input {...p} maxLength={280} value={message} onChange={(e) => setMessage(e.target.value)} />}</Field>
      <Problem error={ask.error} />
      <div><button className="button" disabled={ask.busy}>Ask to join</button></div>
    </form>
  );
}

export default function ProjectPage() {
  const { id = "" } = useParams();
  const { data: project, error, reload } = useApi<Project>(`/projects/${id}`);
  const [open, setOpen] = useState<"run" | "settings" | null>(null);
  useTitle(project?.name ?? "Project");
  if (!project) {
    if (error?.status === 404) return <div className="empty"><h1>Project not found</h1><p>It may be private or deleted. If someone invited you, join with their code.</p><Link className="button" to="/projects">Go to projects</Link></div>;
    return error ? <Problem error={error} retry={reload} /> : <Loading what="project" />;
  }
  const lead = project.role === "lead";
  return (
    <div className="stack">
      <div className="title">
        <div><Link className="crumb" to="/projects">All projects</Link><h1>{project.name}</h1>{project.description && <p style={{ marginTop: "0.5rem" }}>{project.description}</p>}</div>
        {lead && <div className="actions"><button className="button" onClick={() => setOpen("run")}>New run</button><button className="button quiet" onClick={() => setOpen("settings")}>Settings</button></div>}
      </div>
      {!project.role && <AskToJoin project={project} reload={reload} />}
      <div className="split">
        <section className="sheet"><header><h2>Runs</h2></header><Runs project={project} onNew={() => setOpen("run")} /></section>
        <People project={project} reload={reload} />
      </div>
      {open === "run" && <NewRun projectId={id} onClose={() => setOpen(null)} />}
      {open === "settings" && <Settings project={project} onClose={() => setOpen(null)} onSaved={reload} />}
    </div>
  );
}
