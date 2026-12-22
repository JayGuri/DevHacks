import { useEffect, useRef, useState, type ReactNode } from "react";
import type { NodeInfo, RoundEvent, RunEvent, Task } from "../api";
import { late, nodeName, percent, REASONS } from "../format";
import { sampleDigits } from "../node/DrawPad";
import type { Chapter, Stage } from "./stage";

const LETTERS = "tobeornttobe";

/** A 28 by 28 picture of a letter, for runs that learn to write rather than read. */
function letter(char: string) {
  const g = Object.assign(document.createElement("canvas"), { width: 28, height: 28 }).getContext("2d", { willReadFrequently: true })!;
  g.font = "700 27px Georgia, serif";
  g.textAlign = "center";
  g.fillStyle = "#fff";
  g.fillText(char, 14, 21);
  return Float32Array.from({ length: 784 }, (_, i) => g.getImageData(i % 28, Math.floor(i / 28), 1, 1).data[3] / 255);
}

const useMedia = (query: string) => {
  const [on, setOn] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const list = matchMedia(query);
    const update = () => setOn(list.matches);
    list.addEventListener("change", update);
    return () => list.removeEventListener("change", update);
  }, [query]);
  return on;
};

const useDark = () => {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === "dark");
  useEffect(() => {
    const watcher = new MutationObserver(() => setDark(document.documentElement.dataset.theme === "dark"));
    watcher.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    return () => watcher.disconnect();
  }, []);
  return dark;
};

export interface ArenaProps {
  nodes: NodeInfo[]; events: RunEvent[]; task?: Task; shield: boolean; twin: boolean; chapter?: Chapter; shift?: number; drop?: number; paused?: boolean; won?: boolean;
  selected?: string | null; onSelect?: (id: string) => void; onReady?: () => void; fallback?: ReactNode;
}

/** The run in 3D. Machines that can't draw it smoothly get the fallback. */
export default function Arena({ nodes, events, task = "digits", shield, twin, chapter = "overview", shift = 0, drop = 0, paused = false, won = false, selected = null, onSelect, onReady, fallback = null }: ArenaProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [failed, setFailed] = useState(false);
  const made = useRef<Stage | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const played = useRef(events.length);
  const dark = useDark();
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const ready = useRef(onReady);
  const rounds = events.filter((e): e is RoundEvent => e.type === "round");
  const last = rounds.at(-1);

  useEffect(() => {
    let gone = false;
    const size = new ResizeObserver(([entry]) => entry.contentRect.width && made.current?.resize(entry.contentRect.width, entry.contentRect.height));
    // The numbers on the robots are drawn with the display font, so it has to be there first.
    Promise.all([import("./stage"), document.fonts.load("700 50px 'Bricolage Grotesque Variable'")]).then(([{ createStage }]) => {
      if (gone || !canvas.current) return;
      made.current = createStage(canvas.current, () => setFailed(true));
      size.observe(box.current!);
      setStage(made.current);
      ready.current?.();
    }).catch(() => gone || setFailed(true)); // no usable graphics hardware
    return () => {
      gone = true;
      size.disconnect();
      made.current?.dispose();
      made.current = null;
    };
  }, []);

  useEffect(() => stage?.nodes(nodes), [stage, nodes]);
  useEffect(() => stage?.options({ dark, shield, selected: over ?? selected, still, shift, drop, paused }), [stage, dark, shield, selected, over, still, shift, drop, paused]);
  useEffect(() => stage?.chapter(chapter), [stage, chapter]);
  useEffect(() => stage?.accuracy(last?.accuracy ?? 0.1, twin ? (last?.twinAccuracy ?? 0.1) : null), [stage, last, twin, chapter]);
  useEffect(() => {
    if (!stage) return;
    const step = Math.floor((last?.round ?? 0) / 4);
    const digits = sampleDigits("test");
    stage.symbol(task === "digits" ? digits[(step * 3 + 1) % digits.length].pixels : letter(LETTERS[step % LETTERS.length]));
  }, [stage, last?.round, task]);
  useEffect(() => {
    if (events.length < played.current) played.current = events.length; // a replay started over
    // A burst, such as the history of a run just opened, is not worth throwing one by one.
    events.slice(Math.max(played.current, events.length - 6)).forEach((e) => stage?.play(e));
    played.current = events.length;
  }, [stage, events]);

  useEffect(() => {
    if (!failed) return;
    made.current?.dispose();
    made.current = null;
    setStage(null);
  }, [failed]);

  // Celebrate a win that happens while someone watches, not one from last week.
  const before = useRef(won);
  useEffect(() => {
    if (won && !before.current) stage?.cheer();
    before.current = won;
  }, [stage, won]);

  // Labels follow their models without going through React on every frame.
  useEffect(() => {
    if (!stage) return;
    let frame = 0;
    const follow = () => {
      for (const label of labels.current?.children ?? []) {
        const spot = stage.place((label as HTMLElement).dataset.at!);
        (label as HTMLElement).style.transform = spot ? `translate(${spot.x}px, ${spot.y}px) translate(-50%, -100%)` : "translate(-999px, 0)";
      }
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [stage]);

  if (failed) return fallback; // unmounting the canvas also stops the drawing
  const named = nodes.find((n) => n.id === (over ?? selected));
  const recent = named && events.findLast((e) => e.type === "update" && e.node === named.id);
  const split = (chapter === "result" || chapter === "run") && twin;
  return (
    <div ref={box} className={`arena ${stage ? "on" : ""}`}>
      <canvas ref={canvas} role="img" aria-label={`${nodes.length} devices around a shared model${last ? `. Round ${last.round}, ${percent(last.accuracy)} correct` : ""}. The timetable lists the same updates.`}
        style={{ cursor: over ? "pointer" : undefined }}
        onPointerMove={(e) => e.pointerType === "mouse" && setOver(stage?.at(e.clientX, e.clientY) ?? null)} onPointerLeave={() => setOver(null)}
        onClick={(e) => { const id = stage?.at(e.clientX, e.clientY); if (id) { stage?.poke(id); onSelect?.(id); } }} />
      <div ref={labels} className="arena-labels" aria-hidden>
        <div data-at="model" key="model">{last && split && <b className="good">{percent(last.accuracy)}<small>{chapter === "run" ? "This run" : "Protected"}</small></b>}</div>
        <div data-at="twin" key="twin">{last && split && <b className="bad">{percent(last.twinAccuracy)}<small>{chapter === "run" ? "No protection" : "Unprotected"}</small></b>}</div>
        {named && <div data-at={named.id} key="named"><span><strong>{nodeName(named)}</strong>{recent?.type === "update" ? `${REASONS[recent.reason]}, ${late(recent.staleness)}` : named.kind === "live" ? "Nothing sent yet" : "Training"}</span></div>}
      </div>
    </div>
  );
}
