import { useEffect, useRef, type RefObject } from "react";
import samples from "./samples.json";

const SIDE = 280;

export const unpackDigits = (pixels: string) => {
  const bytes = Uint8Array.from(atob(pixels), (c) => c.charCodeAt(0));
  return Array.from({ length: bytes.length / 784 }, (_, i) => Float32Array.from(bytes.subarray(i * 784, (i + 1) * 784), (v) => v / 255));
};

/** Real digits for people who can't or would rather not draw. "test" ones are from writers no device holds. */
export const sampleDigits = (set: "train" | "test") => unpackDigits(samples[set].pixels).map((pixels, i) => ({ pixels, label: samples[set].labels[i] }));

/** Put a 28 x 28 digit on the pad, as if it had been drawn. */
export function showOnPad(pad: HTMLCanvasElement, pixels: Float32Array) {
  const small = new OffscreenCanvas(28, 28);
  small.getContext("2d")!.putImageData(toImage(pixels), 0, 0);
  clearPad(pad);
  pad.getContext("2d")!.drawImage(small, 0, 0, SIDE, SIDE);
}

function toImage(pixels: ArrayLike<number>) {
  const image = new ImageData(28, 28);
  for (let i = 0; i < 784; i++) image.data.set([255, 255, 255, pixels[i] * 255], i * 4);
  return image;
}

export const clearPad = (pad: HTMLCanvasElement) => pad.getContext("2d")!.clearRect(0, 0, SIDE, SIDE);

/** Ink from 0 to 1 for every pixel of the pad. */
export function readPad(pad: HTMLCanvasElement): { ink: Float32Array; side: number } {
  const { data } = pad.getContext("2d")!.getImageData(0, 0, SIDE, SIDE);
  return { ink: Float32Array.from({ length: SIDE * SIDE }, (_, i) => data[i * 4 + 3] / 255), side: SIDE };
}

export function DrawPad({ padRef, onStroke, label }: { padRef: RefObject<HTMLCanvasElement | null>; onStroke: () => void; label: string }) {
  const last = useRef<[number, number] | null>(null);
  const at = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const box = e.currentTarget.getBoundingClientRect();
    return [((e.clientX - box.left) / box.width) * SIDE, ((e.clientY - box.top) / box.height) * SIDE];
  };
  const draw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!last.current) return;
    const ctx = e.currentTarget.getContext("2d")!;
    const to = at(e);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 24;
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(...last.current);
    ctx.lineTo(...to);
    ctx.stroke();
    last.current = to;
  };
  const end = () => {
    if (last.current) onStroke();
    last.current = null;
  };
  return (
    <canvas
      ref={padRef} className="pad" width={SIDE} height={SIDE} role="img" aria-label={label}
      onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); last.current = at(e); draw(e); }}
      onPointerMove={draw} onPointerUp={end} onPointerCancel={end}
    />
  );
}

/** A 28 x 28 digit, as the model sees it. */
export function Digit({ pixels }: { pixels: ArrayLike<number> }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    ref.current!.getContext("2d")!.putImageData(toImage(pixels), 0, 0);
  }, [pixels]);
  return <canvas ref={ref} width={28} height={28} aria-hidden />;
}
