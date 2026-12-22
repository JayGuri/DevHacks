import { X } from "lucide-react";
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ApiError, Status, User } from "./api";
import { STATUS } from "./format";

export const Session = createContext<{ user: User | null; setUser: (user: User | null) => void; pending: boolean }>({ user: null, setUser: () => {}, pending: false });
export const useSession = () => useContext(Session);

export function useTitle(title: string) {
  useEffect(() => {
    document.title = `${title} | ARFL`;
  }, [title]);
}

/** The element's width, kept current. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)));
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Tabs with the keyboard behaviour people expect: arrows move, Tab enters the panel. */
export function Tabs<K extends string>({ label, tabs, current, onChange, children }: {
  label: string; tabs: [key: K, title: string][]; current: K; onChange: (key: K) => void; children: ReactNode;
}) {
  const id = useId();
  const onKeyDown = (e: React.KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (!by) return;
    e.preventDefault();
    const next = (tabs.findIndex(([k]) => k === current) + by + tabs.length) % tabs.length;
    onChange(tabs[next][0]);
    (e.currentTarget.children[next] as HTMLElement).focus();
  };
  return (
    <>
      <div className="tabs" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {tabs.map(([key, title]) => (
          <button key={key} role="tab" id={`${id}-${key}`} aria-controls={`${id}-panel`} aria-selected={key === current} tabIndex={key === current ? 0 : -1} onClick={() => onChange(key)}>{title}</button>
        ))}
      </div>
      <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${current}`}>{children}</div>
    </>
  );
}

export function StatusTag({ status }: { status: Status }) {
  const [label, tone] = STATUS[status];
  return <span className={`status ${tone}`}>{label}</span>;
}

export function Problem({ error, retry }: { error: ApiError | null | undefined; retry?: () => void }) {
  if (!error) return null;
  return (
    <p className="problem" role="alert">
      {error.message}
      {retry && <button className="link" onClick={retry}>Try again</button>}
    </p>
  );
}

/** Label, control, hint and error, wired together for screen readers. */
export function Field({ label, hint, error, children }: {
  label: string; hint?: ReactNode; error?: string;
  children: (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => ReactNode;
}) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({ id, "aria-describedby": note ? `${id}-note` : undefined, "aria-invalid": error ? true : undefined })}
      {note && <p id={`${id}-note`} className={error ? "hint bad" : "hint"}>{note}</p>}
    </div>
  );
}

export function Slider({ label, hint, value, show, ...range }: {
  label: string; hint?: string; value: number; show: string; min: number; max: number; step: number;
  disabled?: boolean; onChange: (value: number) => void;
}) {
  return (
    <Field label={label} hint={hint}>
      {(props) => (
        <div className="slider">
          <input {...props} type="range" {...range} value={value} aria-valuetext={show} onChange={(e) => range.onChange(Number(e.target.value))} />
          <output htmlFor={props.id}>{show}</output>
        </div>
      )}
    </Field>
  );
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current!;
    const opener = document.activeElement as HTMLElement | null;
    if (!dialog.open) dialog.showModal();
    return () => {
      dialog.close();
      // React removes the dialog before the browser can hand focus back.
      if (opener?.isConnected) opener.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref} aria-labelledby={heading} className={wide ? "wide" : undefined}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      onMouseDown={(e) => e.target === ref.current && onClose()}
    >
      <div className="dialog-body">
        <header>
          <h2 id={heading}>{title}</h2>
          <button className="icon" aria-label="Close" onClick={onClose}><X size={20} /></button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

export function Confirm({ title, children, action, busy, error, onConfirm, onClose }: {
  title: string; children: ReactNode; action: string; busy: boolean; error: ApiError | null; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Dialog title={title} onClose={onClose}>
      <p>{children}</p>
      <Problem error={error} />
      <div className="actions">
        <button className="button danger" disabled={busy} onClick={onConfirm}>{action}</button>
        <button className="button quiet" onClick={onClose}>Cancel</button>
      </div>
    </Dialog>
  );
}

export const Loading = ({ what }: { what: string }) => <div className="loading" role="status">Loading {what}…<Waking /></div>;

/** Explains a long wait. A free host stops the server when nobody has used it for a while. */
export function Waking() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 4000);
    return () => clearTimeout(timer);
  }, []);
  return slow && <p className="soft" role="status">The training server sleeps when nobody is using it. Waking it can take a minute.</p>;
}
