import { useCallback, useEffect, useRef, useState } from "react";

export interface User { id: string; name: string; email: string | null; guest: boolean }
export type Role = "lead" | "contributor" | null;
export interface ProjectCard {
  id: string; name: string; description: string; public: boolean; role: Role; requested: boolean; members: number; runs: number;
}
export interface Project extends ProjectCard {
  people: { user_id: string; name: string; role: "lead" | "contributor"; joined_at: string }[];
  invite_code: string | null;
  requests: { id: string; name: string; message: string; created_at: string }[];
}
export type Task = "digits" | "shakespeare";
export interface RunConfig {
  task: Task; clients: number; byzantine_fraction: number; slow_fraction: number; attack: string; aggregator: string;
  detection: boolean; strictness: number; rounds: number; buffer_size: number; skew: number; local_epochs: number;
  privacy: boolean; noise_multiplier: number; clip: number; epsilon_budget: number | null; seed: number;
}
export type Status = "queued" | "running" | "paused" | "finished" | "stopped" | "failed" | "interrupted";
export interface Summary {
  round?: number; accuracy?: number; twinAccuracy?: number | null; epsilon?: number | null; best?: number;
  tp?: number; fp?: number; tn?: number; fn?: number;
}
export interface RunCard {
  id: string; project_id: string; name: string; config: RunConfig; status: Status; note: string; summary: Summary;
  created_at: string; finished_at: string | null;
}
export interface NodeInfo {
  id: string; kind: "honest" | "slow" | "byzantine" | "live"; samples: number; updates: number; accepted: number;
  rejected: number; flagged: boolean; blocked: boolean; trust: number; alignment: number; staleness: number; owner: string | null;
}
export interface UpdateEvent {
  type: "update"; node: string; start: number; end: number; staleness: number; alignment: number; norm: number;
  trust: number; accepted: boolean; reason: "" | "size" | "silent" | "direction" | "invalid" | "blocked" | "stale";
}
export interface RoundEvent {
  type: "round"; round: number; time: number; accuracy: number; loss: number; twinAccuracy: number | null;
  twinLoss: number | null; epsilon: number | null; aggregator: string; contributors: string[];
  tp: number; fp: number; tn: number; fn: number;
}
export interface ControlEvent {
  type: "control"; round: number; by: string;
  change: Partial<Pick<RunConfig, "aggregator" | "detection" | "strictness">> & { node?: string; blocked?: boolean };
}
export type RunEvent = UpdateEvent | RoundEvent | ControlEvent;
export interface Run extends RunCard { project_name: string; role: Role; seq: number; nodes: NodeInfo[]; events: RunEvent[] }
export interface Notice { id: string; project_id: string | null; message: string; read: boolean; created_at: string }

export const isActive = (status: Status) => status === "queued" || status === "running" || status === "paused";

export class ApiError extends Error {
  constructor(public status: number, message: string, public fields: Record<string, string> = {}, public runId?: string) {
    super(message);
  }
}

export async function request(method: string, path: string, body?: unknown, giveUp = Date.now() + 90_000): Promise<Response> {
  const raw = body instanceof ArrayBuffer;
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? {} : { "Content-Type": raw ? "application/octet-stream" : "application/json" },
      body: raw ? body : body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  if (response.ok) return response;
  const problem = await response.json().catch(() => null);
  // A 502 or 503 that isn't JSON is the host's own page: the sleeping server never saw the request, so send it again.
  if (!problem && (response.status === 502 || response.status === 503) && Date.now() < giveUp) {
    await new Promise((done) => setTimeout(done, 2500));
    return request(method, path, body, giveUp);
  }
  throw new ApiError(response.status, problem?.detail ?? "The server had a problem. Try again in a moment.", problem?.fields, problem?.run_id);
}

export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await request(method, path, body);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/** GET `path` now and whenever `reload` is called. Pass null to wait. */
export function useApi<T>(path: string | null) {
  const [state, set] = useState<{ path: string | null; data?: T; error?: ApiError }>({ path: null });
  const latest = useRef(0);
  const reload = useCallback(async () => {
    if (path === null) return;
    const call = ++latest.current;
    try {
      const data = await api<T>("GET", path);
      if (call === latest.current) set({ path, data });
    } catch (error) {
      if (call === latest.current) set((s) => ({ path, data: s.path === path ? s.data : undefined, error: error as ApiError }));
    }
  }, [path]);
  useEffect(() => void reload(), [reload]);
  return { ...(state.path === path ? state : { data: undefined, error: undefined }), reload };
}

/** Wrap an async action with busy and error state for a button or form. */
export function useAction<A extends unknown[]>(action: (...args: A) => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const run = async (...args: A) => {
    setBusy(true);
    setError(null);
    try {
      await action(...args);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, (e as Error).message));
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, error, clear: () => setError(null) };
}

/** A run that keeps itself up to date over server-sent events. `gone` means access was lost. */
export function useRun(id: string) {
  const { data, error, reload } = useApi<Run>(`/runs/${id}`);
  const [run, setRun] = useState<Run>();
  const [connected, setConnected] = useState(true);
  useEffect(() => setRun(data), [data]);
  const stream = data && isActive(data.status) ? data.seq : null;
  useEffect(() => {
    if (stream === null) return;
    let retry: ReturnType<typeof setTimeout>;
    let ended = false;
    const source = new EventSource(`/api/runs/${id}/stream?after=${stream}`);
    source.onopen = () => setConnected(true);
    source.onerror = () => {
      setConnected(false);
      // The browser reconnects by itself after a dropped connection, but gives up after an error
      // page, such as a proxy's 502. Loading the run again opens a new stream once that works.
      if (source.readyState !== EventSource.CLOSED) return;
      const again = async () => {
        await reload();
        if (!ended) retry = setTimeout(again, 4000);
      };
      retry = setTimeout(again, 1500);
    };
    source.onmessage = ({ data: text }) => {
      const batch = JSON.parse(text) as Pick<Run, "seq" | "status" | "note" | "nodes" | "events">;
      setRun((now) => {
        if (!now) return now;
        // After a reconnect the server repeats events; keep only the new ones.
        const fresh = batch.events.slice(Math.max(0, now.seq - (batch.seq - batch.events.length)));
        return { ...now, ...batch, events: fresh.length ? [...now.events, ...fresh] : now.events };
      });
    };
    source.addEventListener("done", () => {
      source.close();
      void reload();
    });
    return () => {
      ended = true; // the page closed, or a new stream replaces this one
      clearTimeout(retry);
      source.close();
    };
  }, [id, stream, data, reload]);
  const gone = error?.status === 404 || error?.status === 403;
  return { run: gone ? undefined : run, error, connected: connected || !run || !isActive(run.status), gone: gone && run !== undefined, reload };
}
