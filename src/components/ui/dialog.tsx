"use client";

import { X } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { useEffect, useEffectEvent, useId, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lockAppScroll, unlockAppScroll } from "@/components/ui/app-scroll-lock";
import { getDrawerTabFocusTarget, getOverlayFocusableElements, isTopmostModal } from "@/components/ui/drawer";
import { useOverlayViewport } from "@/components/ui/use-overlay-viewport";
import { cn } from "@/lib/utils";

export type DialogCloseReason = "escape" | "outside" | "explicit";

function subscribeToPortalTarget() {
  return () => {};
}

function getPortalTarget() {
  return document.body;
}

function getServerPortalTarget() {
  return null;
}

export function Dialog({ ariaLabel, children, className, closeDisabled = false, closeLabel, compact = false, description, headerActions, headerClassName, hideHeader = false, isOpen, onRequestClose, returnFocusRef, title }: {
  ariaLabel?: string;
  children: ReactNode;
  className?: string;
  closeDisabled?: boolean;
  closeLabel: string;
  compact?: boolean;
  description?: string;
  headerActions?: ReactNode;
  headerClassName?: string;
  hideHeader?: boolean;
  isOpen: boolean;
  onRequestClose: (reason: DialogCloseReason) => void;
  returnFocusRef?: RefObject<HTMLElement | null>;
  title?: string;
}) {
  const panelRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const requestClose = useEffectEvent(onRequestClose);
  const portalTarget = useSyncExternalStore(subscribeToPortalTarget, getPortalTarget, getServerPortalTarget);
  useOverlayViewport(viewportRef, isOpen && Boolean(portalTarget));

  useEffect(() => {
    if (!isOpen || !portalTarget) return;
    const returnTo = returnFocusRef?.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    lockAppScroll();
    const panel = panelRef.current;
    const initialFocus = panel?.querySelector<HTMLElement>("[data-dialog-initial-focus]") ?? panel;
    initialFocus?.focus({ preventScroll: true });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || !isTopmostModal(panel)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        requestClose("escape");
        return;
      }
      if (event.key !== "Tab" || !panel) return;
      const focusable = getOverlayFocusableElements(panel);
      const target = getDrawerTabFocusTarget({ activeElement: document.activeElement, focusable, shiftKey: event.shiftKey, panel });
      if (target) {
        event.preventDefault();
        target.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      unlockAppScroll();
      document.removeEventListener("keydown", handleKeyDown);
      returnTo?.focus({ preventScroll: true });
    };
  }, [isOpen, portalTarget, returnFocusRef]);

  if (!isOpen || !portalTarget) return null;
  return createPortal(<div ref={viewportRef} className="fixed left-0 top-[var(--overlay-top,0px)] z-[60] flex h-[var(--overlay-height,100dvh)] w-screen items-center justify-center bg-[var(--ui-overlay)] p-2 sm:p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) onRequestClose("outside"); }}>
    <section ref={panelRef} aria-describedby={description ? descriptionId : undefined} aria-label={title ? undefined : ariaLabel} aria-labelledby={title ? titleId : undefined} aria-modal="true" role="dialog" tabIndex={-1} className={cn("flex h-full max-h-full w-full min-w-0 max-w-[50rem] flex-col overflow-hidden rounded-[var(--ui-radius-drawer)] border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] shadow-2xl outline-none focus:outline-none focus-visible:outline-none sm:h-auto sm:max-h-[calc(100dvh-2rem)]", compact && "h-auto", className)}>
      {!hideHeader && title ? <header className={cn("flex shrink-0 items-center justify-between gap-4 border-b border-[var(--ui-border)] px-4 py-3 sm:px-6 sm:py-4", compact && "px-4 py-0.5 sm:px-5 sm:py-1 [&_h2]:text-base sm:pointer-fine:[&_button]:size-8", headerClassName)}>
        <div className="min-w-0"><h2 id={titleId} className="text-lg font-semibold text-[var(--ui-text)]">{title}</h2>{description ? <p id={descriptionId} className="mt-1 text-sm text-[var(--ui-text-muted)]">{description}</p> : null}</div>
        <div className="flex shrink-0 items-center gap-1">{headerActions}<button type="button" aria-label={closeLabel} disabled={closeDisabled} className="flex size-11 shrink-0 items-center justify-center rounded-[var(--ui-radius-control)] text-[var(--ui-text-secondary)] transition-colors hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] disabled:cursor-not-allowed disabled:opacity-50" onClick={() => onRequestClose("explicit")}><X aria-hidden="true" className="size-5" /></button></div>
      </header> : null}
      {children}
    </section>
  </div>, portalTarget);
}
