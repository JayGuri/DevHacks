import { useCallback, useEffect, useRef, useState } from "react";
import type { Run } from "../api";
import { useAction } from "../api";
import { Field, Problem } from "../ui";
import { clearPad, DrawPad, readPad, sampleDigits, showOnPad } from "./DrawPad";
import { predict } from "./mlp";
import { fetchModel } from "./TakePart";
import { centreInk, encodeContext, TASKS, VOCAB } from "./tasks";

interface Models { version: number; main: Float32Array; twin: Float32Array | null }

function writeOn(params: Float32Array, prompt: string, length = 180): string {
  const { shape } = TASKS.shakespeare;
  let text = prompt;
  for (let i = 0; i < length; i++) {
    const p = predict(shape, params, encodeContext(text));
    const sharp = Array.from(p, (v) => v ** 1.6); // favour likely letters, so the output reads better
    let pick = Math.random() * sharp.reduce((a, b) => a + b, 0);
    text += VOCAB[Math.max(0, sharp.findIndex((v) => (pick -= v) <= 0))];
  }
  return text.slice(prompt.length);
}

function Guess({ title, color, odds }: { title: string; color: string; odds: Float32Array | null }) {
  const best = odds ? odds.indexOf(Math.max(...odds)) : -1;
  return (
    <div className="guess">
      <b>{title}: {odds ? (Math.max(...odds) < 0.11 ? "no idea" : best) : "waiting for a digit"}</b>
      {Array.from({ length: 10 }, (_, n) => [
        <span key={`n${n}`}>{n}</span>,
        <i key={`b${n}`} style={{ width: `${(odds?.[n] ?? 0) * 100}%`, background: color }} />,
        <span key={`p${n}`} className="num">{odds ? `${Math.round(odds[n] * 100)}%` : ""}</span>,
      ])}
    </div>
  );
}

export function Playground({ run, round }: { run: Run; round: number }) {
  const digits = run.config.task === "digits";
  const [models, setModels] = useState<Models>();
  const [odds, setOdds] = useState<[Float32Array, Float32Array | null] | null>(null);
  const [prompt, setPrompt] = useState("My lord, the ");
  const [verse, setVerse] = useState<[string, string | null] | null>(null);
  const pad = useRef<HTMLCanvasElement>(null);
  const load = useAction(async () => {
    const [main, twin] = await Promise.all([fetchModel(run.id), run.config.privacy ? null : fetchModel(run.id, true)]);
    setModels({ version: main.version, main: main.params, twin: twin?.params ?? null });
  });
  const { run: refresh } = load;
  const stale = round > 0 && (!models || round - models.version >= 5 || run.status === "finished") && models?.version !== round;
  useEffect(() => {
    if (stale && !load.busy && !load.error) void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- refresh is rebuilt on every render
  }, [stale, load.busy, load.error]);

  const read = useCallback(() => {
    if (!models || !pad.current) return;
    const { ink, side } = readPad(pad.current);
    const pixels = centreInk(ink, side);
    const { shape } = TASKS.digits;
    setOdds(pixels && [predict(shape, models.main, pixels), models.twin && predict(shape, models.twin, pixels)]);
  }, [models]);
  useEffect(read, [read]);

  if (!round) return <p className="soft">The model is ready to try after the first round.</p>;
  if (!models) return load.error ? <Problem error={load.error} retry={() => load.run()} /> : <p className="soft">Fetching the model…</p>;
  return (
    <div className="stack">
      <p>{digits ? "Draw a digit and see what each model makes of it. Samples come from people whose writing no device has seen." : "Give both models a start and see how they carry on. They predict one letter at a time from the last ten."} This is the model from round {models.version}, running in your browser.</p>
      {digits ? (
        <div className="workbench">
          <div className="stack" style={{ gap: "0.75rem" }}>
            <DrawPad padRef={pad} onStroke={read} label="Drawing area. Draw a digit to test the model." />
            <button className="button quiet small" onClick={() => { const pool = sampleDigits("test"); showOnPad(pad.current!, pool[Math.floor(Math.random() * pool.length)].pixels); read(); }}>Use a sample digit</button>
            <button className="button quiet small" disabled={!odds} onClick={() => { clearPad(pad.current!); setOdds(null); }}>Clear</button>
          </div>
          <div className="pair">
            <Guess title="This run" color="var(--defended)" odds={odds?.[0] ?? null} />
            {models.twin && <Guess title="No protection" color="var(--undefended)" odds={odds?.[1] ?? null} />}
          </div>
        </div>
      ) : (
        <>
          <Field label="Opening words">{(p) => <input {...p} value={prompt} maxLength={80} onChange={(e) => setPrompt(e.target.value)} />}</Field>
          <div><button className="button" disabled={!prompt.trim()} onClick={() => setVerse([writeOn(models.main, prompt), models.twin && writeOn(models.twin, prompt)])}>Continue the line</button></div>
          {verse && (
            <div className="pair">
              <div><h3>This run</h3><p className="verse" style={{ borderColor: "var(--defended)" }}><b>{prompt}</b>{verse[0]}</p></div>
              {verse[1] !== null && <div><h3>No protection</h3><p className="verse" style={{ borderColor: "var(--undefended)" }}><b>{prompt}</b>{verse[1]}</p></div>}
            </div>
          )}
        </>
      )}
    </div>
  );
}
