import { useEffect, useMemo, useState } from "react";
import type { NodeInfo, RunEvent } from "../api";

const calm = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Plays a recorded run, over and over, one event at a time. */
export function useRecording() {
  const [demo, setDemo] = useState<{ nodes: NodeInfo[]; events: RunEvent[] }>();
  const [failed, setFailed] = useState(false);
  const [seen, setSeen] = useState(0);
  const [playing, setPlaying] = useState(() => !calm());
  useEffect(() => {
    let gone = false;
    fetch("/demo.json").then((r) => (r.ok ? r.json() : Promise.reject(r))).then((d) => {
      if (gone) return;
      setDemo(d);
      setSeen(calm() ? d.events.length : 90);
    }).catch(() => gone || setFailed(true));
    return () => { gone = true; };
  }, []);
  const total = demo?.events.length ?? 0;
  const done = total > 0 && seen >= total;
  useEffect(() => {
    if (!playing || !total) return;
    const timer = done ? setTimeout(() => setSeen(24), 6000) : setTimeout(() => setSeen(seen + 1), 190);
    return () => clearTimeout(timer);
  }, [playing, total, done, seen]);
  const events = useMemo(() => demo?.events.slice(0, seen) ?? [], [demo, seen]);
  return { nodes: demo?.nodes, events, failed, done, playing, toggle: () => setPlaying(!playing) };
}
