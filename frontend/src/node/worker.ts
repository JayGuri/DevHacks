/** Trains off the main thread, so the page never freezes. */
import { localUpdate, type Shape, type Training } from "./mlp";

export interface Job {
  shape: Shape;
  start: Float32Array;
  x: Float32Array;
  y: number[];
  options: Training;
}

self.onmessage = ({ data }: MessageEvent<Job>) => {
  const result = localUpdate(data.shape, data.start, data.x, data.y, data.options);
  self.postMessage(result, { transfer: [result.delta.buffer] });
};
