const PAINT = { cream: "#f3cf97", blue: "#5bb8ff", yellow: "#ffc93c", mint: "#6fdcaa", red: "#ff4f43" };
export type Paint = keyof typeof PAINT;
const FRIENDLY: Paint[] = ["blue", "yellow", "mint", "cream"];

/** The same colour every time for the same thing. */
export const paintFor = (id: string) => FRIENDLY[[...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % FRIENDLY.length];

/** A flat drawing of the robots in the 3D view. Decoration, so it is hidden from screen readers. */
export function Bot({ paint, size = 72 }: { paint: Paint; size?: number }) {
  const evil = paint === "red";
  const ink = evil ? "#ff8a7e" : "#7ff3cf";
  return (
    <svg className="bot" width={size} height={size * 1.15} viewBox="0 0 100 115" aria-hidden fill="none" strokeLinecap="round">
      {evil ? <path d="M22 32 14 10l22 15zM78 32l8-22-22 15z" fill="#fff1d6" /> : <><path d="M50 26V13" stroke="#10243e" strokeWidth="4" /><circle cx="50" cy="10" r="6" fill="#19c98b" /></>}
      <path d="M12 62 5 78M88 62l7 16" stroke={PAINT[paint]} strokeWidth="11" />
      <path d="M36 98v8M64 98v8" stroke="#10243e" strokeWidth="13" />
      <rect x="11" y="24" width="78" height="74" rx="17" fill={PAINT[paint]} />
      <rect x="18" y="32" width="64" height="44" rx="9" fill="#0b1a30" />
      <g stroke={ink} strokeWidth="4.5">
        <g className="eyes" fill={ink} stroke="none"><ellipse cx="37" cy="50" rx="4" ry="6" /><ellipse cx="63" cy="50" rx="4" ry="6" /></g>
        <path className="lids" d="M31 51h12M57 51h12" />
        {evil ? <path d="m29 40 13 5m29-5-13 5M39 67l5-4 6 4 6-4 5 4" /> : <path d="M42 62q8 8 16 0" />}
      </g>
    </svg>
  );
}
