/**
 * The same network as backend/arfl/engine/model.py, over one flat Float32Array.
 * mlp.test.ts checks it against numbers produced by the Python version.
 * Layout: W1 (inputs x hidden), b1, W2 (hidden x classes), b2, row-major.
 */
export interface Shape {
  inputs: number;
  hidden: number;
  classes: number;
}

export const sizeOf = ({ inputs, hidden, classes }: Shape) => (inputs + 1) * hidden + (hidden + 1) * classes;

function forward(shape: Shape, p: Float32Array, x: Float32Array, row: number, h: Float32Array, out: Float32Array) {
  const { inputs, hidden, classes } = shape;
  const b1 = inputs * hidden;
  const w2 = b1 + hidden;
  const b2 = w2 + hidden * classes;
  for (let j = 0; j < hidden; j++) h[j] = p[b1 + j];
  for (let i = 0; i < inputs; i++) {
    const v = x[row * inputs + i];
    if (v === 0) continue; // most pixels are blank and most characters are not this one
    const at = i * hidden;
    for (let j = 0; j < hidden; j++) h[j] += v * p[at + j];
  }
  for (let k = 0; k < classes; k++) out[k] = p[b2 + k];
  for (let j = 0; j < hidden; j++) {
    if (h[j] <= 0) {
      h[j] = 0;
      continue;
    }
    const at = w2 + j * classes;
    for (let k = 0; k < classes; k++) out[k] += h[j] * p[at + k];
  }
  let max = -Infinity;
  for (let k = 0; k < classes; k++) max = Math.max(max, out[k]);
  let sum = 0;
  for (let k = 0; k < classes; k++) sum += out[k] = Math.exp(out[k] - max);
  for (let k = 0; k < classes; k++) out[k] /= sum;
}

export function predict(shape: Shape, params: Float32Array, x: Float32Array): Float32Array {
  const out = new Float32Array(shape.classes);
  forward(shape, params, x, 0, new Float32Array(shape.hidden), out);
  // A model destroyed by an attack yields NaN. Report "no idea" rather than nonsense.
  return out.every(Number.isFinite) ? out : out.fill(1 / shape.classes);
}

/** Add the mean gradient over `rows` into `grad` and return the mean loss. */
export function gradient(
  shape: Shape, p: Float32Array, x: Float32Array, y: ArrayLike<number>, rows: number[], grad: Float32Array,
): number {
  const { inputs, hidden, classes } = shape;
  const b1 = inputs * hidden;
  const w2 = b1 + hidden;
  const b2 = w2 + hidden * classes;
  const h = new Float32Array(hidden);
  const out = new Float32Array(classes);
  const back = new Float32Array(hidden);
  let loss = 0;
  for (const row of rows) {
    forward(shape, p, x, row, h, out);
    loss -= Math.log(out[y[row]] + 1e-12) / rows.length;
    out[y[row]] -= 1;
    for (let k = 0; k < classes; k++) {
      out[k] /= rows.length;
      grad[b2 + k] += out[k];
    }
    for (let j = 0; j < hidden; j++) {
      back[j] = 0;
      if (h[j] === 0) continue;
      const at = w2 + j * classes;
      for (let k = 0; k < classes; k++) {
        back[j] += out[k] * p[at + k];
        grad[at + k] += h[j] * out[k];
      }
      grad[b1 + j] += back[j];
    }
    for (let i = 0; i < inputs; i++) {
      const v = x[row * inputs + i];
      if (v === 0) continue;
      const at = i * hidden;
      for (let j = 0; j < hidden; j++) grad[at + j] += v * back[j];
    }
  }
  return loss;
}

export interface Training {
  epochs: number;
  lr: number;
  batch: number;
  prox: number;
}

/** FedProx training. Returns the change in weights, which is all that leaves the device. */
export function localUpdate(
  shape: Shape, start: Float32Array, x: Float32Array, y: ArrayLike<number>, options: Training, random = Math.random,
): { delta: Float32Array; loss: number } {
  const params = start.slice();
  const order = Array.from(y, (_, i) => i);
  let loss = 0;
  for (let epoch = 0; epoch < options.epochs; epoch++) {
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    for (let at = 0; at < order.length; at += options.batch) {
      const grad = new Float32Array(params.length);
      loss = gradient(shape, params, x, y, order.slice(at, at + options.batch), grad);
      for (let i = 0; i < params.length; i++) {
        params[i] -= options.lr * (grad[i] + options.prox * (params[i] - start[i]));
      }
    }
  }
  for (let i = 0; i < params.length; i++) params[i] -= start[i];
  return { delta: params, loss };
}
