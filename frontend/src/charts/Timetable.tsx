import { Ban, CircleUser, Skull, Turtle } from "lucide-react";
import { memo, useMemo, useState } from "react";
import type { NodeInfo, RoundEvent, RunEvent, UpdateEvent } from "../api";
import { KIND, late, nodeName, REASONS } from "../format";
import { useWidth } from "../ui";

const ROW = 30;
const HEAD = 26;

/**
 * Every device against time. A bar is one training job; vertical lines are new versions of
 * the shared model, so a bar that crosses three lines arrived three rounds late.
 */
export const Timetable = memo(function Timetable({ nodes, events, live, selected, onSelect }: {
  nodes: NodeInfo[]; events: RunEvent[]; live: boolean; selected?: string | null; onSelect?: (id: string) => void;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [scroll, setScroll] = useState<number | null>(null); // null follows the newest round
  const [whole, setWhole] = useState(false);
  const [hover, setHover] = useState<UpdateEvent | null>(null);

  const { rounds, updates, now } = useMemo(() => {
    const rounds = events.filter((e): e is RoundEvent => e.type === "round");
    const updates = events.filter((e): e is UpdateEvent => e.type === "update");
    return { rounds, updates, now: Math.max(rounds.at(-1)?.time ?? 0, updates.at(-1)?.end ?? 0) };
  }, [events]);

  const visible = Math.max(4, Math.round(width / 72));
  const fits = whole || rounds.length <= visible;
  const last = fits ? rounds.length : Math.min(scroll ?? rounds.length, rounds.length);
  const from = fits ? 0 : (rounds[last - visible]?.time ?? 0);
  const to = Math.max(last === rounds.length ? now : rounds[last - 1].time, from + 0.5);
  const x = (t: number) => ((t - from) / (to - from)) * (width - 14);
  const row = new Map(nodes.map((n, i) => [n.id, i]));
  const height = HEAD + nodes.length * ROW;
  const shown = updates.filter((u) => u.end >= from && u.start <= to && row.has(u.node));
  const lines = rounds.filter((r) => r.time >= from && r.time <= to);
  const every = Math.max(1, Math.ceil((lines.length * 30) / Math.max(width, 1)));
  const lastEnd = new Map(updates.map((u) => [u.node, u.end]));
  // A live node reports only when it arrives, so draw it from when its model version was made.
  const startOf = (u: UpdateEvent) => {
    if (u.start < u.end) return u.start;
    const version = rounds.filter((r) => r.time <= u.end).length - u.staleness;
    return version > 0 ? (rounds[version - 1]?.time ?? 0) : 0;
  };

  const seek = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const node = nodes[Math.floor((e.clientY - box.top - HEAD) / ROW)]?.id;
    const px = e.clientX - box.left;
    setHover(shown.find((u) => u.node === node && x(startOf(u)) - 3 <= px && px <= x(u.end) + 8) ?? null);
  };

  return (
    <div className="timetable">
      <div className="board">
        <ul className="rows" style={{ paddingTop: HEAD }}>
          {nodes.map((n) => {
            const Icon = n.blocked ? Ban : n.kind === "byzantine" ? Skull : n.kind === "slow" ? Turtle : n.kind === "live" ? CircleUser : null;
            const about = `${KIND[n.kind]}${n.blocked ? ", blocked" : ""}`;
            const inside = <><span className="who">{nodeName(n)}</span>{Icon && <Icon size={15} aria-hidden />}</>;
            return (
              <li key={n.id} className={`${n.kind} ${n.blocked ? "blocked" : ""}`} style={{ height: ROW }}>
                {onSelect ? (
                  <button aria-pressed={selected === n.id} title={about} aria-label={`${nodeName(n)}, ${about}. ${n.accepted} accepted, ${n.rejected} refused`} onClick={() => onSelect(n.id)}>{inside}</button>
                ) : <span className="plain" title={about}>{inside}</span>}
              </li>
            );
          })}
        </ul>
        <div ref={ref} className="tracks">
          {width > 0 && (
            <svg width={width} height={height} onPointerMove={seek} onPointerDown={seek} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)} role="img"
              aria-label={`Timetable of ${updates.length} updates from ${nodes.length} devices over ${rounds.length} rounds. ${updates.filter((u) => !u.accepted).length} were refused.`}>
              {nodes.map((n, i) => <line key={n.id} className={selected === n.id ? "track on" : "track"} x1="0" x2={width} y1={HEAD + i * ROW + ROW / 2} y2={HEAD + i * ROW + ROW / 2} />)}
              {lines.map((r, i) => (
                <g key={r.round}>
                  <line className="version" x1={x(r.time)} x2={x(r.time)} y1={HEAD - 6} y2={height} />
                  {i % every === 0 && <text className="tick" x={x(r.time)} y={HEAD - 10} textAnchor={x(r.time) < 12 ? "start" : "middle"}>{r.round}</text>}
                </g>
              ))}
              {live && last === rounds.length && nodes.map((n, i) => {
                const start = lastEnd.get(n.id) ?? 0;
                const cy = HEAD + i * ROW + ROW / 2;
                return n.kind !== "live" && <line key={n.id} className="pending" x1={Math.max(0, x(start) + 9)} x2={width} y1={cy} y2={cy} />;
              })}
              {shown.map((u) => {
                const cy = HEAD + row.get(u.node)! * ROW + ROW / 2;
                const [a, b] = [Math.max(0, x(startOf(u)) + 7), x(u.end)];
                return (
                  <g key={`${u.node}${u.end}`} className={`job ${u.accepted ? "ok" : "no"} ${hover === u ? "on" : ""}`}>
                    <line x1={Math.min(a, b)} x2={b} y1={cy} y2={cy} />
                    {u.accepted ? <circle cx={b} cy={cy} r="4.5" /> : <path d={`M${b - 4},${cy - 4}l8,8m0,-8l-8,8`} />}
                  </g>
                );
              })}
            </svg>
          )}
          {hover && row.has(hover.node) && (
            <div className="tip" style={{ left: Math.min(Math.max(x(hover.end), 120), Math.max(width - 120, 120)), top: HEAD + (row.get(hover.node)! + 1) * ROW }}>
              <strong>{nodeName(nodes[row.get(hover.node)!])}, {late(hover.staleness)}</strong>
              <span>{REASONS[hover.reason]}</span>
              {hover.norm > 0 && <span>Agreement with the others<b>{hover.alignment.toFixed(2)}</b></span>}
            </div>
          )}
        </div>
      </div>
      <div className="board-foot">
        <span className="key"><svg width="30" height="12" className="job ok" aria-hidden><line x1="0" x2="24" y1="6" y2="6" /><circle cx="24" cy="6" r="4.5" /></svg>Accepted</span>
        <span className="key"><svg width="30" height="12" className="job no" aria-hidden><line x1="0" x2="24" y1="6" y2="6" /><path d="M20,2l8,8m0,-8l-8,8" /></svg>Refused</span>
        <span className="key"><svg width="12" height="14" aria-hidden><line className="version" x1="6" x2="6" y1="0" y2="14" /></svg>New model version</span>
        {nodes.some((n) => n.kind === "byzantine") && <span className="key"><Skull size={15} aria-hidden />Set up as an attacker</span>}
        {nodes.some((n) => n.kind === "slow") && <span className="key"><Turtle size={15} aria-hidden />Slow device</span>}
        {rounds.length > visible && (
          <span className="scrub">
            {!whole && <input type="range" aria-label="Scroll through rounds" min={visible} max={rounds.length} value={last} onChange={(e) => setScroll(Number(e.target.value) === rounds.length ? null : Number(e.target.value))} />}
            <button className="link" onClick={() => setWhole(!whole)}>{whole ? "Zoom in" : "Fit whole run"}</button>
          </span>
        )}
      </div>
    </div>
  );
});
