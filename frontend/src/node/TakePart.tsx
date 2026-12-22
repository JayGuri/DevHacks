import { useRef, useState } from "react";
import { request, useAction, type Run, type UpdateEvent } from "../api";
import { late, plural, REASONS } from "../format";
import { Field, Problem, useSession } from "../ui";
import { clearPad, Digit, DrawPad, readPad, sampleDigits } from "./DrawPad";
import { sizeOf } from "./mlp";
import { centreInk, TASKS, textExamples } from "./tasks";
import type { Job } from "./worker";

const EXAMPLE = "I have trained upon the words of better men,\nand send thee what I learned, but not the lines.";
type Behaviour = "honest" | "flip" | "labels";

/** The model, and which version it is. */
export async function fetchModel(runId: string, twin = false) {
  const response = await request("GET", `/runs/${runId}/model${twin ? "?twin=true" : ""}`);
  return { version: Number(response.headers.get("X-Model-Version")), params: new Float32Array(await response.arrayBuffer()) };
}

const train = (job: Job) =>
  new Promise<{ delta: Float32Array; loss: number }>((resolve, reject) => {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }) => { worker.terminate(); resolve(data); };
    worker.onerror = () => { worker.terminate(); reject(new Error("Your browser could not finish the training.")); };
    worker.postMessage(job);
  });

export function TakePart({ run, detecting }: { run: Run; detecting: boolean }) {
  const { user } = useSession();
  const { shape, lr } = TASKS[run.config.task];
  const digits = run.config.task === "digits";
  const pad = useRef<HTMLCanvasElement>(null);
  const [inked, setInked] = useState(false);
  const [drawings, setDrawings] = useState<{ pixels: Float32Array; label: number }[]>([]);
  const [text, setText] = useState(EXAMPLE);
  const [behaviour, setBehaviour] = useState<Behaviour>("honest");
  const [sent, setSent] = useState<{ after: number; examples: number; version: number; honest: boolean } | null>(null);

  const id = `live-${user?.id}`;
  const mine = run.events.filter((e): e is UpdateEvent => e.type === "update" && e.node === id);
  const verdict = sent && mine[sent.after];
  const ready = digits ? drawings.length >= 3 : text.length > 30;

  const add = (label: number) => {
    const { ink, side } = readPad(pad.current!);
    const pixels = centreInk(ink, side);
    if (pixels) setDrawings([...drawings, { pixels, label }]);
    clearPad(pad.current!);
    setInked(false);
  };

  const addSamples = () => {
    const pool = sampleDigits("train");
    const from = Math.floor(Math.random() * (pool.length - 5));
    setDrawings([...drawings, ...pool.slice(from, from + 5)]);
  };

  const send = useAction(async () => {
    const examples = digits
      ? { x: Float32Array.from(drawings.flatMap((d) => [...d.pixels])), y: drawings.map((d) => d.label) }
      : textExamples(text.slice(0, 3000));
    if (behaviour === "labels") examples.y = examples.y.map((y) => shape.classes - 1 - y);
    const { version, params } = await fetchModel(run.id);
    const { delta } = await train({ shape, start: params, ...examples, options: { epochs: digits ? 5 : 2, lr, batch: 32, prox: 0.01 } });
    if (behaviour === "flip") delta.forEach((v, i) => (delta[i] = -v));
    await request("POST", `/runs/${run.id}/updates?version=${version}&samples=${examples.y.length}`, delta.buffer as ArrayBuffer);
    setSent({ after: mine.length, examples: examples.y.length, version, honest: behaviour === "honest" });
  });

  return (
    <div className="stack">
      <p>Your browser downloads the current model, trains it on what you enter here and sends back only the change in weights: {sizeOf(shape).toLocaleString()} numbers. The {digits ? "drawings stay" : "text stays"} on this device.</p>
      {digits ? (
        <div className="workbench">
          <div className="stack" style={{ gap: "0.75rem" }}>
            <DrawPad padRef={pad} onStroke={() => setInked(true)} label="Drawing area. Draw a digit with a mouse, pen or finger." />
            <button className="button quiet small" disabled={!inked} onClick={() => { clearPad(pad.current!); setInked(false); }}>Clear</button>
          </div>
          <div className="stack">
            <fieldset>
              <legend>{inked ? "Which digit is that?" : "Draw a digit, then say which it is"}</legend>
              <div className="keys">{Array.from({ length: 10 }, (_, n) => <button key={n} disabled={!inked} onClick={() => add(n)}>{n}</button>)}</div>
            </fieldset>
            <div><button className="button quiet small" onClick={addSamples}>Add five sample digits</button></div>
            <div>
              <p className="soft" style={{ marginBottom: "0.5rem" }}>{drawings.length ? `${plural(drawings.length, "example")}. Select one to remove it.` : "Three or more examples are needed. More variety gives a more useful update."}</p>
              <div className="thumbs">{drawings.map((d, i) => <button key={i} className="thumb" aria-label={`Remove example ${i + 1}, a ${d.label}`} onClick={() => setDrawings(drawings.filter((_, j) => j !== i))}><Digit pixels={d.pixels} />{d.label}</button>)}</div>
            </div>
          </div>
        </div>
      ) : (
        <Field label="Text to train on" hint="Letters, spaces and common punctuation are used. The first 3,000 characters count.">{(p) => <textarea {...p} rows={6} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
      )}
      <Field label="How will you behave?" hint={behaviour === "honest" ? undefined : run.config.privacy
        ? "Private runs don't judge updates, so this will get through. The size limit is all that holds it back."
        : detecting ? "One update is not enough to judge anyone, so the first may get through. Keep going and the defence should notice."
        : "Detection is off, so nothing will refuse this. Watch what it does to the accuracy."}>
        {(p) => (
          <select {...p} style={{ maxWidth: "24rem" }} value={behaviour} onChange={(e) => setBehaviour(e.target.value as Behaviour)}>
            <option value="honest">Honestly</option><option value="flip">Send the opposite of what I learned</option><option value="labels">Train on the wrong labels</option>
          </select>
        )}
      </Field>
      <Problem error={send.error} />
      <div className="actions">
        <button className="button" disabled={!ready || send.busy || run.status !== "running"} onClick={() => send.run()}>{send.busy ? "Training in your browser…" : "Train and send"}</button>
        {run.status !== "running" && <span className="soft">{run.status === "queued" ? "You can send once the run starts." : run.role === "lead" ? "Resume the run to send an update." : "The run is paused. You can send once the lead resumes it."}</span>}
      </div>
      <div role="status">
        {sent && (verdict
          ? <p className={`note ${verdict.accepted ? "clear" : "stop"}`}><strong>{REASONS[verdict.reason]}</strong>{verdict.accepted ? ` and averaged into the shared model, ${late(verdict.staleness)}.` : "."}{verdict.norm > 0 && ` Agreement with the other devices: ${verdict.alignment.toFixed(2)}.`}
              {sent.honest && verdict.reason === "direction" && " Judgement rests on your last few updates, so earlier bad ones still count. Late in training, a few examples also say too little to look clearly honest: add more, or join a run earlier."}
              {!sent.honest && verdict.accepted && detecting && " Your record is still too short or too good to refuse. Send another."}</p>
          : <p className="note">Trained on {plural(sent.examples, "example")} from version {sent.version} and sent. Waiting for the verdict.</p>)}
      </div>
    </div>
  );
}
