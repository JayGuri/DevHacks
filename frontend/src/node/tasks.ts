import type { Shape } from "./mlp";

/** Kept in step with backend/arfl/engine/tasks.py. */
export const VOCAB = "\n !'&,-.:;?ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz3$";
export const CONTEXT = 10;
const V = VOCAB.length;

export const TASKS: Record<"digits" | "shakespeare", { shape: Shape; lr: number }> = {
  digits: { shape: { inputs: 784, hidden: 64, classes: 10 }, lr: 0.1 },
  shakespeare: { shape: { inputs: CONTEXT * V, hidden: 64, classes: V }, lr: 0.5 },
};

export interface Examples {
  x: Float32Array;
  y: number[];
}

const clean = (text: string) =>
  [...text.replace(/[\u2018\u2019]/g, "'").replace(/\r/g, "")].map((c) => VOCAB.indexOf(c)).filter((i) => i >= 0);

export function textExamples(text: string): Examples {
  const codes = clean(text);
  const count = Math.max(0, codes.length - CONTEXT);
  const x = new Float32Array(count * CONTEXT * V);
  for (let row = 0; row < count; row++) {
    for (let i = 0; i < CONTEXT; i++) x[row * CONTEXT * V + i * V + codes[row + i]] = 1;
  }
  return { x, y: codes.slice(CONTEXT) };
}

export function encodeContext(text: string): Float32Array {
  const codes = clean(text.padStart(CONTEXT, " ")).slice(-CONTEXT);
  const x = new Float32Array(CONTEXT * V);
  codes.forEach((code, i) => (x[(i + CONTEXT - codes.length) * V + code] = 1));
  return x;
}

/**
 * Prepare a drawing the way the training digits were prepared: fit the ink in a 20x20 box,
 * then centre its mass in 28x28. Returns null for a blank pad.
 */
export function centreInk(ink: Float32Array, side: number): Float32Array | null {
  let [top, left, bottom, right] = [side, side, -1, -1];
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      if (ink[y * side + x] <= 0.16) continue;
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  if (bottom < 0) return null;
  const [h, w] = [bottom - top + 1, right - left + 1];
  const scale = 20 / Math.max(h, w);
  const [rows, cols] = [Math.max(1, Math.round(h * scale)), Math.max(1, Math.round(w * scale))];
  const small = new Float32Array(rows * cols);
  let [peak, total, my, mx] = [0, 0, 0, 0];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      // Average the source area under each target pixel.
      const [y0, y1] = [top + (r * h) / rows, top + ((r + 1) * h) / rows];
      const [x0, x1] = [left + (c * w) / cols, left + ((c + 1) * w) / cols];
      let [sum, n] = [0, 0];
      for (let y = Math.floor(y0); y < Math.max(y1, Math.floor(y0) + 1); y++) {
        for (let x = Math.floor(x0); x < Math.max(x1, Math.floor(x0) + 1); x++) {
          sum += ink[y * side + x] ?? 0;
          n++;
        }
      }
      small[r * cols + c] = sum / n;
      peak = Math.max(peak, sum / n);
    }
  }
  small.forEach((v, i) => {
    small[i] = v / peak;
    total += small[i];
    my += small[i] * Math.floor(i / cols);
    mx += small[i] * (i % cols);
  });
  const clamp = (v: number, max: number) => Math.min(Math.max(Math.round(v), 0), max);
  const y = clamp(13.5 - my / total, 28 - rows);
  const x = clamp(13.5 - mx / total, 28 - cols);
  const out = new Float32Array(784);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out[(y + r) * 28 + x + c] = small[r * cols + c];
  return out;
}
