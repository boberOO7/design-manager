"use client";

import { useEffect, useRef } from "react";
import { startConfetti } from "./birthday-confetti-renderer";
import type { ConfettiMessage } from "./birthday-confetti.worker";
import styles from "./birthday.module.css";

export function BirthdayConfetti({ onEnd }: { onEnd: () => void }) {
  const layer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const overlay = layer.current;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!overlay || document.hidden || reducedMotion.matches) {
      onEnd();
      return;
    }

    const viewport = window.visualViewport;
    let width = 0;
    let height = 0;
    let worker: Worker | null = null;
    let animation: ReturnType<typeof startConfetti> = null;
    let stopped = false;
    // A transferred canvas belongs to its worker for life. Give each effect
    // (including a Strict Mode remount or fallback) a fresh drawing surface.
    const mountCanvas = () => {
      const canvas = document.createElement("canvas");
      canvas.dataset.birthdayConfetti = "canvas";
      overlay.replaceChildren(canvas);
      return canvas;
    };

    function stop() {
      stopped = true;
      worker?.terminate();
      worker = null;
      animation?.stop();
      animation = null;
    }
    function finish() {
      if (stopped) return;
      stop();
      onEnd();
    }
    function fallback() {
      if (stopped) return;
      worker?.terminate();
      worker = null;
      animation = startConfetti(mountCanvas(), width, height, finish);
      if (!animation) finish();
    }

    const resize = () => {
      const nextWidth = viewport?.width ?? document.documentElement.clientWidth;
      const nextHeight = viewport?.height ?? document.documentElement.clientHeight;
      if (nextWidth <= 0 || nextHeight <= 0) return;
      overlay.style.transform = `translate(${viewport?.offsetLeft ?? 0}px, ${viewport?.offsetTop ?? 0}px)`;
      if (width === nextWidth && height === nextHeight) return;
      width = nextWidth;
      height = nextHeight;
      overlay.style.width = `${width}px`;
      overlay.style.height = `${height}px`;
      worker?.postMessage({ width, height } satisfies ConfettiMessage);
      animation?.resize(width, height);
    };
    function stopWhenHidden() {
      if (document.hidden || reducedMotion.matches) finish();
    }

    resize();
    if (width <= 0 || height <= 0) {
      onEnd();
      return;
    }
    if (typeof Worker !== "undefined" && "transferControlToOffscreen" in HTMLCanvasElement.prototype) {
      try {
        worker = new Worker(new URL("./birthday-confetti.worker.ts", import.meta.url), { type: "module" });
        worker.onmessage = ({ data }: MessageEvent<"end" | "unavailable">) => {
          if (data === "end") finish();
          else fallback();
        };
        worker.onerror = (event) => {
          event.preventDefault();
          fallback();
        };
        const canvas = mountCanvas().transferControlToOffscreen();
        worker.postMessage({ canvas, width, height } satisfies ConfettiMessage, [canvas]);
      } catch {
        fallback();
      }
    } else {
      fallback();
    }

    window.addEventListener("resize", resize);
    viewport?.addEventListener("resize", resize);
    viewport?.addEventListener("scroll", resize);
    document.addEventListener("visibilitychange", stopWhenHidden);
    reducedMotion.addEventListener("change", stopWhenHidden);
    return () => {
      stop();
      overlay.replaceChildren();
      window.removeEventListener("resize", resize);
      viewport?.removeEventListener("resize", resize);
      viewport?.removeEventListener("scroll", resize);
      document.removeEventListener("visibilitychange", stopWhenHidden);
      reducedMotion.removeEventListener("change", stopWhenHidden);
    };
  }, [onEnd]);

  return <div ref={layer} className={styles.confetti} aria-hidden="true" />;
}
