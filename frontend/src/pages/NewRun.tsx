import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { api, useAction, type RunCard, type RunConfig } from "../api";
import { AGGREGATORS, ATTACKS, TASKS } from "../format";
import { Dialog, Field, Problem, Slider } from "../ui";

/** The server's defaults, spelled out so the form can show them. */
const BASE: RunConfig = {
  task: "digits", clients: 16, byzantine_fraction: 0.25, slow_fraction: 0.25, attack: "sign_flipping", aggregator: "trimmed_mean",
  detection: true, strictness: 0.2, rounds: 40, buffer_size: 8, skew: 0.5, local_epochs: 2,
  privacy: false, noise_multiplier: 1, clip: 1, epsilon_budget: null, seed: 7,
};

const PICKS: [name: string, what: string, change: Partial<RunConfig>][] = [
  ["Direction flippers, defended", "A quarter of the devices push the model backwards. Detection and a trimmed mean are on.", {}],
  ["Direction flippers, no defence", "The same attack against a plain average with detection off.", { aggregator: "fedavg", detection: false }],
  ["Stealth attack", "Attackers hide inside the honest range. This is the one detection misses.", { attack: "a_little_is_enough" }],
  ["Very uneven data", "Each device sees only a couple of digits, so honest updates disagree too.", { skew: 0.1, attack: "label_flipping" }],
  ["What privacy costs", "Noise hides what each device contributed. Expect about half the usual accuracy, and still only weak privacy: 24 devices are too few to hide among.", { privacy: true, attack: "none", noise_multiplier: 1, clip: 0.5, clients: 24, buffer_size: 12, aggregator: "fedavg" }],
  ["Learning Shakespeare", "Devices hold different characters' lines and learn to guess the next letter. About a third right is what to expect here; always guessing a space gets 16%.", { task: "shakespeare", local_epochs: 1 }],
];

export function NewRun({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const [pick, setPick] = useState(0);
  const [name, setName] = useState(PICKS[0][0]);
  const [c, setConfig] = useState(BASE);
  const go = useNavigate();
  const set = (change: Partial<RunConfig>) => setConfig((old) => {
    const next = { ...old, ...change };
    if (next.privacy && !["fedavg", "trimmed_mean"].includes(next.aggregator)) next.aggregator = "trimmed_mean";
    return { ...next, buffer_size: Math.min(next.buffer_size, next.clients) };
  });
  const choose = (i: number) => {
    setPick(i);
    setName(PICKS[i][0]);
    setConfig({ ...BASE, ...PICKS[i][2] });
  };
  const start = useAction(async () => {
    const run = await api<RunCard>("POST", `/projects/${projectId}/runs`, { name, config: c });
    void go(`/runs/${run.id}`);
  });
  const [cost, setCost] = useState<{ epsilon: number; rounds: number }>();
  const query = c.privacy ? new URLSearchParams({
    noise: String(c.noise_multiplier), rounds: String(c.rounds), buffer_size: String(c.buffer_size), clients: String(c.clients),
    slow_fraction: String(c.slow_fraction), ...(c.epsilon_budget ? { budget: String(c.epsilon_budget) } : {}),
  }).toString() : null;
  useEffect(() => {
    if (!query) return setCost(undefined);
    let old = false;
    const timer = setTimeout(() => api<typeof cost>("GET", `/privacy/estimate?${query}`).then((e) => old || setCost(e), () => old || setCost(undefined)), 200);
    return () => { old = true; clearTimeout(timer); };
  }, [query]);
  const attackers = c.attack === "none" ? 0 : Math.round(c.clients * c.byzantine_fraction);
  return (
    <Dialog title="New run" onClose={onClose} wide>
      <form className="form" onSubmit={(e: FormEvent) => { e.preventDefault(); void start.run(); }}>
        <fieldset>
          <legend>Start from</legend>
          <div className="picks">
            {PICKS.map(([title, what], i) => (
              <label key={title} className="pick"><input type="radio" name="pick" checked={pick === i} onChange={() => choose(i)} /><b>{title}</b><span className="soft">{what}</span></label>
            ))}
          </div>
        </fieldset>
        <Field label="Run name" error={start.error?.fields.name}>{(p) => <input {...p} required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <details>
          <summary>Change the settings</summary>
          <div className="stack">
            <div className="fields">
              <Field label="What to learn" hint={TASKS[c.task][1]}>{(p) => <select {...p} value={c.task} onChange={(e) => set({ task: e.target.value as RunConfig["task"] })}>{Object.entries(TASKS).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select>}</Field>
              <Slider label="Rounds" value={c.rounds} show={String(c.rounds)} min={5} max={100} step={5} onChange={(rounds) => set({ rounds })} />
              <Slider label="Devices" value={c.clients} show={String(c.clients)} min={6} max={24} step={1} onChange={(clients) => set({ clients })} />
              <Slider label="Slow devices" hint="These take about four times as long, so their updates arrive late." value={c.slow_fraction} show={String(Math.round(c.clients * c.slow_fraction))} min={0} max={0.6} step={0.05} onChange={(slow_fraction) => set({ slow_fraction })} />
              <Field label="Attack" hint={ATTACKS[c.attack][1]}>{(p) => <select {...p} value={c.attack} onChange={(e) => set({ attack: e.target.value })}>{Object.entries(ATTACKS).map(([k, v]) => <option key={k} value={k}>{v[0]}</option>)}</select>}</Field>
              <Slider label="Attackers" value={c.byzantine_fraction} show={`${attackers} of ${c.clients}`} min={0} max={0.45} step={0.05} disabled={c.attack === "none"} onChange={(byzantine_fraction) => set({ byzantine_fraction })} />
              <Field label="Averaging" hint={AGGREGATORS[c.aggregator][1]}>{(p) => <select {...p} value={c.aggregator} onChange={(e) => set({ aggregator: e.target.value })}>{Object.entries(AGGREGATORS).map(([k, v]) => <option key={k} value={k} disabled={c.privacy && !["fedavg", "trimmed_mean"].includes(k)}>{v[0]}</option>)}</select>}</Field>
              <Slider label="Updates per round" hint="A new model version is made each time this many are accepted. Each is capped at twice the typical length." value={c.buffer_size} show={String(c.buffer_size)} min={3} max={12} step={1} onChange={(buffer_size) => set({ buffer_size })} />
              <Slider label="Evenness of data" hint="Low: each device sees only a few of the digits or speakers." value={Math.log10(c.skew)} show={c.skew < 0.3 ? "Uneven" : c.skew < 2 ? "Mixed" : "Even"} min={-1.3} max={1} step={0.1} onChange={(v) => set({ skew: Number((10 ** v).toFixed(2)) })} />
              <Slider label="Passes over local data" value={c.local_epochs} show={String(c.local_epochs)} min={1} max={5} step={1} onChange={(local_epochs) => set({ local_epochs })} />
            </div>
            {!c.privacy && (
              <div className="fields">
                <label className="check"><input type="checkbox" checked={c.detection} onChange={(e) => set({ detection: e.target.checked })} />Refuse suspicious updates</label>
                <Slider label="Strictness" hint="Higher refuses more attackers, and more honest devices too." value={c.strictness} show={`${Math.round(c.strictness * 100)}%`} min={0.05} max={0.9} step={0.05} disabled={!c.detection} onChange={(strictness) => set({ strictness })} />
              </div>
            )}
            <label className="check"><input type="checkbox" checked={c.privacy} onChange={(e) => set({ privacy: e.target.checked })} />Differential privacy</label>
            {c.privacy && (
              <>
                <p className="hint">Detection is off in private runs, because its scores would reveal the updates the noise is there to hide.</p>
                {cost && <p className={cost.rounds < c.rounds ? "note" : "hint"} role="status">{cost.rounds === 0 ? "This budget doesn't cover a single round. Raise it, or add noise."
                  : cost.rounds < c.rounds ? `This budget lasts about ${cost.rounds} of ${c.rounds} rounds.`
                  : `Expect epsilon to end near ${Math.round(cost.epsilon)}. ${cost.epsilon <= 10 ? "That is a useful guarantee." : "Below 10 is generally considered useful."}`}</p>}
                <div className="fields">
                  <Slider label="Noise" hint="More noise, stronger privacy, lower accuracy." value={c.noise_multiplier} show={c.noise_multiplier.toFixed(1)} min={0.1} max={6} step={0.1} onChange={(noise_multiplier) => set({ noise_multiplier })} />
                  <Slider label="Largest update allowed" hint="Longer updates are scaled down to this length." value={c.clip} show={c.clip.toFixed(1)} min={0.1} max={5} step={0.1} onChange={(clip) => set({ clip })} />
                  <Field label="Privacy budget (epsilon)" hint="Training stops before passing this. Leave blank for no limit." error={start.error?.fields.epsilon_budget}>{(p) => <input {...p} type="number" min={0.1} max={10000} step="any" value={c.epsilon_budget ?? ""} onChange={(e) => set({ epsilon_budget: e.target.value ? Number(e.target.value) : null })} />}</Field>
                </div>
              </>
            )}
            <Field label="Random seed" hint={c.privacy ? "Fixes the data and timing. The privacy noise is always different." : "The same seed and settings give the same run, unless someone changes the defence or takes part."}>{(p) => <input {...p} type="number" min={0} max={2147483648} required value={c.seed} onChange={(e) => set({ seed: Number(e.target.value) })} />}</Field>
          </div>
        </details>
        {start.error?.runId ? <p className="note">You already have a run in progress. <Link to={`/runs/${start.error.runId}`}>Open it</Link></p> : !start.error?.fields.epsilon_budget && <Problem error={start.error} />}
        <div className="actions"><button className="button" disabled={start.busy || (c.privacy && cost?.rounds === 0)}>Start run</button><button type="button" className="button quiet" onClick={onClose}>Cancel</button></div>
      </form>
    </Dialog>
  );
}
