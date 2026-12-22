import { Bot } from "../Bot";
import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { api, useAction, type User } from "../api";
import { Field, Problem, useSession, useTitle } from "../ui";

export function Account({ mode }: { mode: "signin" | "signup" }) {
  const joining = mode === "signup";
  useTitle(joining ? "Create an account" : "Sign in");
  const { user, setUser } = useSession();
  const go = useNavigate();
  const [query] = useSearchParams();
  const wanted = query.get("next") ?? "";
  const next = /^\/(?![/\\])/.test(wanted) ? wanted : "/projects"; // only ever within this site
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const submit = useAction(async () => {
    setUser(await api<User>("POST", joining ? "/auth/signup" : "/auth/login", joining ? form : { email: form.email, password: form.password }));
    void go(next);
  });
  if (user && !user.guest && !submit.busy) return <Navigate to={next} replace />;
  const fields = submit.error?.fields ?? {};
  const bind = (key: keyof typeof form) => ({ value: form[key], required: true, onChange: (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value }) });
  const suffix = query.size ? `?${query}` : "";
  return (
    <div className="gate">
    <div className="crowd"><Bot paint="mint" size={104} /><Bot paint="blue" size={128} /><Bot paint="red" size={104} /></div>
    <div className="auth sheet stack">
      <h1>{joining ? "Create an account" : "Sign in"}</h1>
      {joining && user?.guest && <p>Your guest projects and runs move to the new account.</p>}
      <form className="form" onSubmit={(e: FormEvent) => { e.preventDefault(); void submit.run(); }}>
        {joining && <Field label="Name" hint="Shown to people in your projects." error={fields.name}>{(p) => <input {...p} {...bind("name")} maxLength={60} autoComplete="name" />}</Field>}
        <Field label="Email" error={fields.email}>{(p) => <input {...p} {...bind("email")} type="email" autoComplete="email" />}</Field>
        <Field label="Password" hint={joining ? "At least 8 characters." : undefined} error={fields.password}>
          {(p) => <input {...p} {...bind("password")} type="password" minLength={joining ? 8 : undefined} autoComplete={joining ? "new-password" : "current-password"} />}
        </Field>
        {!Object.keys(fields).length && <Problem error={submit.error} />}
        <button className="button" disabled={submit.busy}>{joining ? "Create account" : "Sign in"}</button>
      </form>
      <p>{joining ? <>Have an account? <Link to={`/signin${suffix}`}>Sign in</Link></> : <>New here? <Link to={`/signup${suffix}`}>Create an account</Link></>}</p>
    </div>
    </div>
  );
}
