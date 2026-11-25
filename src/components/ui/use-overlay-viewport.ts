"use client";

import { useEffect, type RefObject } from "react";

// Mobile keyboards resize the visual viewport without changing dvh on iOS/Android.
export function useOverlayViewport(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    const viewport = window.visualViewport;
    const element = ref.current;
    if (!active || !viewport || !element) return;
    let frame = 0;
    function sync() {
      if (!viewport || !element) return;
      if (window.matchMedia("(min-width: 640px)").matches || viewport.scale !== 1) {
        element.style.removeProperty("--overlay-top");
        element.style.removeProperty("--overlay-height");
        return;
      }
      element.style.setProperty("--overlay-top", `${viewport.offsetTop}px`);
      element.style.setProperty("--overlay-height", `${viewport.height}px`);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const field = document.activeElement;
        if (field instanceof HTMLElement && element.contains(field) && field.matches("input, textarea, [contenteditable='true']")) {
          field.scrollIntoView({ block: "nearest", inline: "nearest" });
        }
      });
    }
    sync();
    viewport.addEventListener("resize", sync);
    viewport.addEventListener("scroll", sync);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", sync);
      viewport.removeEventListener("scroll", sync);
    };
  }, [active, ref]);
}
