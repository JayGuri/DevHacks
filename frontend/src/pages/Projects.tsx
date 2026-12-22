import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api, useAction, useApi, type ProjectCard } from "../api";
import { Bot, paintFor } from "../Bot";
import { plural } from "../format";
import { Dialog, Field, Loading, Problem, useSession, useTitle } from "../ui";

function Create({ onClose }: { onClose: () => void }) {
  const [form, setForm] = useState({ name: "", description: "", public: false });
  const go = useNavigate();
  const save = useAction(async () => void go(`/projects/${(await api<ProjectCard>("POST", "/projects", form)).id}`));
  return (
    <Dialog title="New project" onClose={onClose}>
      <form className="form" onSubmit={(e: FormEvent) => { e.preventDefault(); void save.run(); }}>
        <Field label="Name" error={save.error?.fields.name}>{(p) => <input {...p} autoFocus required maxLength={80} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />}</Field>
        <Field label="Description" hint="Optional. What are you trying to find out?">{(p) => <textarea {...p} maxLength={500} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />}</Field>
        <label className="check"><input type="checkbox" checked={form.public} onChange={(e) => setForm({ ...form, public: e.target.checked })} />Anyone can find it and ask to join</label>
        <Problem error={save.error} />
        <div className="actions"><button className="button" disabled={save.busy}>Create project</button><button type="button" className="button quiet" onClick={onClose}>Cancel</button></div>
      </form>
    </Dialog>
  );
}

function JoinByCode() {
  const [code, setCode] = useState("");
  const go = useNavigate();
  const join = useAction(async () => void go(`/projects/${(await api<ProjectCard>("POST", "/join", { code })).id}`));
  return (
    <form className="sheet form" onSubmit={(e: FormEvent) => { e.preventDefault(); void join.run(); }}>
      <Field label="Have an invite code?" hint="Eight characters from a project lead." error={join.error?.message}>
        {(p) => <input {...p} required minLength={8} maxLength={8} autoComplete="off" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value.toUpperCase().trim())} />}
      </Field>
      <button className="button quiet" disabled={join.busy}>Join project</button>
    </form>
  );
}

const Row = ({ p }: { p: ProjectCard }) => (
  <li className={paintFor(p.id)}>
    <Bot paint={paintFor(p.id)} size={64} />
    <div>
      <Link to={`/projects/${p.id}`}>{p.name}</Link>
      {p.description && <p>{p.description}</p>}
      <p className="soft">{plural(p.members, "person", "people")}, {plural(p.runs, "run")}{p.role === "lead" ? ". You lead this." : p.role ? ". You contribute." : p.requested ? ". You asked to join." : ""}</p>
    </div>
    <span className="soft">{p.public ? "Public" : "Private"}</span>
  </li>
);

export default function Projects() {
  useTitle("Projects");
  const { user } = useSession();
  const { data, error, reload } = useApi<{ mine: ProjectCard[]; open: ProjectCard[] }>("/projects");
  const [creating, setCreating] = useState(false);
  if (!data) return error ? <Problem error={error} retry={reload} /> : <Loading what="projects" />;
  return (
    <div className="stack">
      <div className="title">
        <h1>Projects</h1>
        {user && <button className="button" onClick={() => setCreating(true)}>New project</button>}
      </div>
      <div className="split">
        <div className="stack">
          {user ? (
            <section className="sheet">
              <header><h2>Yours</h2></header>
              {data.mine.length ? <ul className="projects">{data.mine.map((p) => <Row key={p.id} p={p} />)}</ul>
                : <div className="empty"><Bot paint="yellow" size={96} /><p>A project holds your training runs and the people who can take part in them.</p><button className="button" onClick={() => setCreating(true)}>Create your first project</button></div>}
            </section>
          ) : <p className="note"><Link to="/signin?next=/projects">Sign in</Link> to create a project or join one. You can look around public projects without an account.</p>}
          <section className="sheet">
            <header><h2>Open to everyone</h2></header>
            {data.open.length ? <ul className="projects">{data.open.map((p) => <Row key={p.id} p={p} />)}</ul> : <p className="soft">No other public projects right now.</p>}
          </section>
        </div>
        {user && <JoinByCode />}
      </div>
      {creating && <Create onClose={() => setCreating(false)} />}
    </div>
  );
}
