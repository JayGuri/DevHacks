import { expect, test } from "vitest";
import parity from "../../../backend/tests/fixtures/parity.json";
import { gradient, predict, sizeOf } from "./mlp";
import { centreInk, encodeContext, TASKS, textExamples, VOCAB } from "./tasks";

test("training matches the Python engine step for step", () => {
  const [inputs, hidden, classes] = parity.shape;
  const shape = { inputs, hidden, classes };
  const start = Float32Array.from(parity.start);
  const x = Float32Array.from(parity.x);
  const params = start.slice();
  for (let step = 0; step < 3; step++) {
    const grad = new Float32Array(params.length);
    gradient(shape, params, x, parity.y, [0, 1, 2, 3, 4, 5], grad);
    for (let i = 0; i < params.length; i++) params[i] -= 0.1 * (grad[i] + 0.01 * (params[i] - start[i]));
  }
  parity.delta.forEach((want, i) => expect(params[i] - start[i]).toBeCloseTo(want, 5));
  predict(shape, params, x.slice(0, inputs)).forEach((p, k) => expect(p).toBeCloseTo(parity.probabilities[k], 5));
});

test("model sizes match the server", () => {
  expect(sizeOf(TASKS.digits.shape)).toBe(50890);
  expect(sizeOf(TASKS.shakespeare.shape)).toBe(45889);
  expect(new Set(VOCAB).size).toBe(65);
});

test("a destroyed model says it has no idea", () => {
  const shape = { inputs: 2, hidden: 2, classes: 2 };
  expect([...predict(shape, new Float32Array(12).fill(NaN), new Float32Array(2))]).toEqual([0.5, 0.5]);
});

test("a drawing is scaled and centred wherever it was drawn", () => {
  const draw = (dx: number, dy: number) => {
    const ink = new Float32Array(280 * 280);
    for (let y = 0; y < 90; y++) for (let x = 0; x < 20; x++) ink[(y + dy) * 280 + x + dx] = 1;
    return centreInk(ink, 280)!;
  };
  const a = draw(5, 5);
  expect([...a]).toEqual([...draw(200, 150)]);
  const rows = new Set([...a].flatMap((v, i) => (v > 0.5 ? [Math.floor(i / 28)] : [])));
  expect(rows.size).toBe(20);
  expect(centreInk(new Float32Array(100), 10)).toBeNull();
});

test("text becomes ten characters in, one out", () => {
  const { x, y } = textExamples("hello world!");
  expect(y.map((i) => VOCAB[i]).join("")).toBe("d!");
  expect(x.reduce((a, b) => a + b, 0)).toBe(20);
  expect(textExamples("short").y).toEqual([]);
  expect(encodeContext("hi").reduce((a, b) => a + b, 0)).toBe(10);
});
