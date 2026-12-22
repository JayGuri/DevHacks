import { useMemo, useState } from "react";
import { percent } from "../format";
import { useWidth } from "../ui";

export interface Series {
  name: string;
  color: string;
  dashed?: boolean;
  points: [round: number, value: number][];
}

const TOP = 12;
const BOTTOM = 28;
const LEFT = 40;

export function AccuracyChart({ series, rounds, marks = [], height = 260, label }: {
  series: Series[]; rounds: number; marks?: { round: number; text: string }[]; height?: number; label: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [at, setAt] = useState<number | null>(null);
  const narrow = width < 520;
  const right = narrow ? 12 : 132;
  const x = (round: number) => LEFT + (round / rounds) * (width - LEFT - right);
  const y = (v: number) => TOP + (1 - v) * (height - TOP - BOTTOM);

  const lines = useMemo(() => series.map((s) => ({ ...s, last: s.points.at(-1) })), [series]);
  // Push end labels apart so they never overlap.
  const ends = lines.flatMap((s) => (s.last ? [{ s, y: y(s.last[1]) }] : [])).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 34);
  const over = ends.length ? Math.max(0, ends[ends.length - 1].y - (height - BOTTOM)) : 0;
  ends.forEach((e, i) => (e.y = Math.max(e.y - over, TOP + 8 + i * 34)));

  const newest = Math.max(0, ...lines.map((s) => s.last?.[0] ?? 0));
  const move = (clientX: number, box: DOMRect) => {
    const round = Math.round(((clientX - box.left - LEFT) / (width - LEFT - right)) * rounds);
    setAt(Math.min(Math.max(round, 1), newest));
  };
  const step = Math.max(1, Math.ceil(rounds / (narrow ? 4 : 8) / 5) * 5);
  const ticks = Array.from({ length: Math.floor(rounds / step) + 1 }, (_, i) => i * step);
  const values = at === null ? [] : lines.map((s) => ({ s, v: s.points.find((p) => p[0] === at)?.[1] }));

  return (
    <figure className="chart">
      {(narrow || lines.length > 2) && (
        <figcaption className="legend">
          {lines.map((s) => (
            <span key={s.name}><svg width="22" height="8" aria-hidden><line x1="0" x2="22" y1="4" y2="4" stroke={s.color} strokeWidth="3" strokeDasharray={s.dashed ? "5 4" : undefined} /></svg>{s.name}</span>
          ))}
        </figcaption>
      )}
      <div ref={ref} className="plot" style={{ height }}>
        {width > 0 && (
          <svg
            width={width} height={height} role="img" tabIndex={newest ? 0 : undefined}
            aria-label={`${label}. ${lines.map((s) => `${s.name}: ${s.last ? percent(s.last[1]) : "no data yet"}`).join(". ")}`}
            onPointerMove={(e) => newest && move(e.clientX, e.currentTarget.getBoundingClientRect())}
            onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
            onKeyDown={(e) => {
              const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
              if (!by) return;
              e.preventDefault();
              setAt(Math.min(Math.max((at ?? newest) + by, 1), newest));
            }}
          >
            {[0, 0.25, 0.5, 0.75, 1].map((v) => (
              <g key={v}>
                <line className="grid" x1={LEFT} x2={width - right} y1={y(v)} y2={y(v)} />
                <text className="tick" x={LEFT - 8} y={y(v) + 4} textAnchor="end">{v * 100}%</text>
              </g>
            ))}
            {ticks.map((t) => <text key={t} className="tick" x={x(t)} y={height - 8} textAnchor="middle">{t === 0 ? "Round 0" : t}</text>)}
            {marks.map((m, i) => <line key={i} className="mark" x1={x(m.round)} x2={x(m.round)} y1={TOP} y2={height - BOTTOM}><title>{m.text}</title></line>)}
            {lines.map((s) => (
              <path
                key={s.name} fill="none" stroke={s.color} strokeWidth={s.dashed ? 2 : 2.5} strokeLinejoin="round" strokeDasharray={s.dashed ? "6 5" : undefined}
                d={s.points.map(([r, v], i) => `${i ? "L" : "M"}${x(r).toFixed(1)},${y(v).toFixed(1)}`).join("")}
              />
            ))}
            {lines.map((s) => s.last && <circle key={s.name} cx={x(s.last[0])} cy={y(s.last[1])} r="4.5" fill={s.color} stroke="var(--surface)" strokeWidth="2" />)}
            {!narrow && ends.map(({ s, y: at }) => (
              <text key={s.name} className="end" x={x(s.last![0]) + 12} y={at}>
                <tspan className="value">{percent(s.last![1])}</tspan>
                <tspan x={x(s.last![0]) + 12} dy="15">{s.name}</tspan>
              </text>
            ))}
            {at !== null && (
              <g>
                <line className="cross" x1={x(at)} x2={x(at)} y1={TOP} y2={height - BOTTOM} />
                {values.map(({ s, v }) => v !== undefined && <circle key={s.name} cx={x(at)} cy={y(v)} r="5" fill={s.color} stroke="var(--surface)" strokeWidth="2" />)}
              </g>
            )}
          </svg>
        )}
        {at !== null && (
          <div className="tip" style={{ left: Math.min(Math.max(x(at), 90), width - 90), top: 0 }}>
            <strong>Round {at}</strong>
            {values.map(({ s, v }) => <span key={s.name}><i style={{ background: s.color }} />{s.name}<b>{percent(v)}</b></span>)}
          </div>
        )}
      </div>
    </figure>
  );
}
