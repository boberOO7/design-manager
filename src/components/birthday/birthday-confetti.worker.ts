import { startConfetti } from "./birthday-confetti-renderer";

export type ConfettiMessage = { width: number; height: number; canvas?: OffscreenCanvas };

let animation: ReturnType<typeof startConfetti> = null;

self.onmessage = ({ data }: MessageEvent<ConfettiMessage>) => {
  const { canvas, width, height } = data;
  if (!canvas) {
    animation?.resize(width, height);
    return;
  }
  animation = typeof requestAnimationFrame === "function"
    ? startConfetti(canvas, width, height, () => self.postMessage("end"))
    : null;
  if (!animation) self.postMessage("unavailable");
};
