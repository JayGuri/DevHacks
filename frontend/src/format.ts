import type { NodeInfo, RunConfig, Status, UpdateEvent } from "./api";

export const percent = (v: number | null | undefined, digits = 1) => (v == null ? "–" : `${(v * 100).toFixed(digits)}%`);
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function ago(iso: string): string {
  const time = new Date(/[Z+]/.test(iso.slice(10)) ? iso : `${iso}Z`).getTime(); // SQLite drops the zone; it is always UTC
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return plural(Math.round(minutes / 60), "hour") + " ago";
  return new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export const ATTACKS: Record<string, [name: string, what: string]> = {
  none: ["No attack", "Every device is honest."],
  sign_flipping: ["Flipped direction", "Attackers send the opposite of what they learned, so the model unlearns."],
  gradient_scaling: ["Oversized updates", "Attackers multiply their update so it drowns out everyone else."],
  gaussian_noise: ["Added noise", "Attackers bury their update in random noise."],
  random_noise: ["Pure noise", "Attackers send random numbers instead of an update."],
  zero_gradient: ["Silence", "Attackers send nothing useful and hold progress back."],
  label_flipping: ["Wrong labels", "Attackers train properly, but on data they mislabelled."],
  a_little_is_enough: ["Stealth", "Attackers stay just inside the honest range. Detection does not catch this one."],
};

export const AGGREGATORS: Record<string, [name: string, what: string]> = {
  fedavg: ["Plain average", "Every update counts equally, apart from a cap on its length. A few attackers can still wreck it."],
  trimmed_mean: ["Trimmed mean", "Drops the highest and lowest values for each weight, then averages."],
  coordinate_median: ["Median", "Takes the middle value for each weight."],
  multi_krum: ["Multi-Krum", "Keeps the updates that sit closest to one another."],
  reputation: ["Reputation average", "Weighs each device by how well it has behaved so far."],
};

export const TASKS: Record<RunConfig["task"], [name: string, what: string]> = {
  digits: ["Handwritten digits", "Each device holds the handwriting of a few real people (FEMNIST)."],
  shakespeare: ["Shakespeare", "Each device holds the lines of a few characters. The model predicts the next letter."],
};

export const STATUS: Record<Status, [label: string, tone: "clear" | "caution" | "stop" | "plain"]> = {
  queued: ["Waiting for a free slot", "caution"],
  running: ["Training", "clear"],
  paused: ["Paused", "caution"],
  finished: ["Finished", "plain"],
  stopped: ["Stopped", "plain"],
  failed: ["Failed", "stop"],
  interrupted: ["Interrupted", "stop"],
};

export const REASONS: Record<UpdateEvent["reason"], string> = {
  "": "Accepted",
  size: "Refused: far larger than its peers",
  silent: "Refused: almost nothing in it",
  direction: "Refused: pulls against where the model is going",
  invalid: "Refused: contains broken numbers",
  blocked: "Refused: this device is blocked",
  stale: "Refused: too many rounds late",
};

export const nodeName = (node: NodeInfo) => (node.kind === "live" ? (node.owner ?? "Browser") : `Device ${Number(node.id.slice(1))}`);
export const KIND: Record<NodeInfo["kind"], string> = { honest: "Honest", slow: "Honest, slow", byzantine: "Attacker", live: "Person" };
export const late = (rounds: number) => (rounds === 0 ? "on time" : `${plural(rounds, "round")} late`);

/** Place a tip at `x`, shifted by the same share of its own width so it always stays inside the chart. */
export const tipAt = (x: number, width: number) => {
  const share = Math.min(Math.max(x / width, 0), 1) * 100;
  return { left: `${share}%`, transform: `translateX(-${share}%)` };
};
