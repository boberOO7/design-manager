"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

export function ScrollableTabs({ activeKey, children, className, contentClassName, label }: {
  activeKey: string; children: ReactNode; className?: string; contentClassName?: string; label?: string;
}) {
  const tabs = useRef<HTMLElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  useEffect(() => {
    const root = tabs.current;
    if (!root) return;
    const update = () => {
      const start = root.scrollLeft > 1;
      const end = root.scrollWidth - root.clientWidth - root.scrollLeft > 1;
      setEdges(current => current.start === start && current.end === end ? current : { start, end });
    };
    const reveal = () => {
      if (window.matchMedia("(width < 640px)").matches) {
        const active = root.querySelector<HTMLElement>('[aria-current="page"], [aria-pressed="true"]');
        if (active) {
          const item = active.getBoundingClientRect(), viewport = root.getBoundingClientRect();
          // Reveal only along the tab strip; never move the page vertically.
          const delta = item.left < viewport.left + 20 ? item.left - viewport.left - 20
            : item.right > viewport.right - 20 ? item.right - viewport.right + 20 : 0;
          if (delta) root.scrollLeft += delta;
        }
      }
      update();
    };
    const resize = new ResizeObserver(reveal);
    resize.observe(root);
    Array.from(root.children).forEach(child => resize.observe(child));
    root.addEventListener("scroll", update, { passive: true });
    reveal();
    return () => { resize.disconnect(); root.removeEventListener("scroll", update); };
  }, [activeKey]);

  const Content = label ? "nav" : "div";
  return <div data-scrollable-tabs className={cn("relative min-w-0 max-w-full", className)}>
    <Content ref={(node: HTMLElement | null) => { tabs.current = node; }} aria-label={label} className={cn("max-w-full min-w-0 scroll-px-5 overflow-x-auto max-sm:flex-nowrap max-sm:[&>a]:shrink-0 max-sm:[&>a]:flex-none max-sm:[&>a]:whitespace-nowrap", contentClassName)}>{children}</Content>
    {(["start", "end"] as const).map(edge => {
      const Icon = edge === "start" ? ChevronLeft : ChevronRight;
      return <span key={edge} data-tab-overflow={edge} data-visible={edges[edge]} aria-hidden="true" className={cn("pointer-events-none absolute top-1/2 flex size-4 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--ui-border)] bg-[var(--ui-surface)] text-[var(--ui-text-secondary)] transition-opacity duration-200 motion-reduce:transition-none sm:hidden", edge === "start" ? "left-0" : "right-0", edges[edge] ? "opacity-100" : "opacity-0")}><Icon className="size-3" /></span>;
    })}
  </div>;
}
