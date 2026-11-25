"use client";

import type { ReactNode, RefObject, TransitionEvent } from "react";
import { useCallback, useEffect, useEffectEvent, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { lockAppScroll, unlockAppScroll } from "@/components/ui/app-scroll-lock";
import { cn } from "@/lib/utils";
import { useOverlayViewport } from "@/components/ui/use-overlay-viewport";

export const focusableSelector = "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

export function getOverlayFocusableElements(panel: HTMLElement) {
  return Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector)).filter(element => element.getClientRects().length > 0 && !element.closest('[inert], [aria-hidden="true"]') && element.getAttribute("type") !== "hidden");
}

export function isTopmostModal(panel: HTMLElement | null) {
  const dialogs = document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]:not([aria-hidden="true"])');
  return panel === dialogs.item(dialogs.length - 1);
}

function subscribeToPortalTarget() {
  return () => {};
}

function getPortalTarget() {
  return document.body;
}

function getServerPortalTarget() {
  return null;
}

export function getDrawerTabFocusTarget({ activeElement, focusable, shiftKey, panel }: { activeElement: Element | null; focusable: HTMLElement[]; shiftKey: boolean; panel: HTMLElement }) {
  if (!focusable.length) return panel;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!focusable.some(element => element === activeElement)) return shiftKey ? last : first;
  if (shiftKey && activeElement === first) return last;
  if (!shiftKey && activeElement === last) return first;
  return null;
}

export function Drawer({ children, className, description, focusKey, initialFocusRef, isOpen, isTopLayer = true, onClose, onExited, returnFocusRef, side = "right", title }: { children: ReactNode; className?: string; description?: string; focusKey?: string | number; initialFocusRef?: RefObject<HTMLElement | null>; isOpen: boolean; isTopLayer?: boolean; onClose: () => void; onExited?: () => void; returnFocusRef?: RefObject<HTMLElement | null>; side?: "left" | "right"; title: string }) {
  const panelRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [isVisible, setIsVisible] = useState(false);
  const portalTarget = useSyncExternalStore(subscribeToPortalTarget, getPortalTarget, getServerPortalTarget);
  useOverlayViewport(viewportRef, isOpen && Boolean(portalTarget));
  const isClosingRef = useRef(false);
  const hasExitedRef = useRef(false);
  const isDrawerScrollLockedRef = useRef(false);
  const requestClose = useEffectEvent(onClose);
  const getFocusElements = useEffectEvent(() => ({
    initial: initialFocusRef?.current ?? panelRef.current,
    returnTo: returnFocusRef?.current
      ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null),
  }));

  useEffect(() => {
    if (!isOpen || !portalTarget || isDrawerScrollLockedRef.current) return;
    lockAppScroll();
    isDrawerScrollLockedRef.current = true;
  }, [isOpen, portalTarget]);

  useEffect(() => () => {
    if (!isDrawerScrollLockedRef.current) return;
    unlockAppScroll();
    isDrawerScrollLockedRef.current = false;
  }, []);

  useEffect(() => {
    if (!isOpen || !isTopLayer || !portalTarget) return;
    const { initial: initialFocusElement, returnTo: returnFocusElement } = getFocusElements();
    const panel = panelRef.current;
    initialFocusElement?.focus({ preventScroll: true });

    function suppressOperationalAutofill() {
      panel?.querySelectorAll("input, textarea").forEach((field) => {
        if (!field.hasAttribute("autocomplete")) field.setAttribute("autocomplete", "off");
      });
    }
    suppressOperationalAutofill();
    const autofillObserver = new MutationObserver(suppressOperationalAutofill);
    if (panel) autofillObserver.observe(panel, { childList: true, subtree: true });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      if (!isTopmostModal(panel)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key !== "Tab") return;
      const currentPanel = panelRef.current;
      if (!currentPanel) return;
      const focusable = getOverlayFocusableElements(currentPanel);
      const target = getDrawerTabFocusTarget({ activeElement: document.activeElement, focusable, shiftKey: event.shiftKey, panel: currentPanel });
      if (target) {
        event.preventDefault();
        target.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      autofillObserver.disconnect();
      returnFocusElement?.focus({ preventScroll: true });
    };
  }, [focusKey, isOpen, isTopLayer, portalTarget]);

  const completeExit = useCallback(() => {
    if (hasExitedRef.current) return;
    hasExitedRef.current = true;
    if (isDrawerScrollLockedRef.current) {
      unlockAppScroll();
      isDrawerScrollLockedRef.current = false;
    }
    onExited?.();
  }, [onExited]);

  useEffect(() => {
    if (isOpen) {
      isClosingRef.current = false;
      hasExitedRef.current = false;
      const frame = window.requestAnimationFrame(() => setIsVisible(true));
      return () => window.cancelAnimationFrame(frame);
    }
    if (!isVisible && !isClosingRef.current) {
      const frame = window.requestAnimationFrame(() => {
        completeExit();
      });
      return () => window.cancelAnimationFrame(frame);
    }
    isClosingRef.current = true;
    const frame = window.requestAnimationFrame(() => setIsVisible(false));
    return () => window.cancelAnimationFrame(frame);
  }, [completeExit, isOpen, isVisible]);

  function handleExitTransition(event: TransitionEvent<HTMLElement>) {
    if (event.target !== event.currentTarget || isOpen) return;
    completeExit();
  }

  if (!portalTarget) return null;

  return createPortal(<div ref={viewportRef} aria-hidden={!isOpen || !isTopLayer} inert={!isOpen || !isTopLayer} className={cn("fixed left-0 top-[var(--overlay-top,0px)] z-50 h-[var(--overlay-height,100dvh)] w-screen", (!isVisible || !isTopLayer) && "pointer-events-none")}>
    <div aria-hidden="true" className={cn("absolute inset-0 bg-[var(--ui-overlay)] transition-opacity duration-[320ms] ease-[cubic-bezier(0.65,0,0.35,1)]", isVisible ? "opacity-100" : "opacity-0")} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }} onTransitionCancel={handleExitTransition} onTransitionEnd={handleExitTransition} />
    <section ref={panelRef} aria-describedby={description ? descriptionId : undefined} aria-hidden={!isOpen || !isTopLayer} aria-labelledby={titleId} aria-modal={isTopLayer ? "true" : undefined} role="dialog" tabIndex={-1} onTransitionCancel={handleExitTransition} onTransitionEnd={handleExitTransition} className={cn("absolute top-0 flex h-full min-w-0 w-[min(22rem,calc(100%-1rem))] flex-col bg-[var(--ui-surface)] shadow-2xl outline-none transition-transform duration-[320ms] ease-[cubic-bezier(0.65,0,0.35,1)]", side === "left" ? (isVisible ? "left-0 translate-x-0 rounded-r-[var(--ui-radius-drawer)]" : "left-0 -translate-x-full rounded-r-[var(--ui-radius-drawer)]") : (isVisible ? "right-0 translate-x-0 rounded-l-[var(--ui-radius-drawer)]" : "right-0 translate-x-full rounded-l-[var(--ui-radius-drawer)]"), className)}>
      <h2 id={titleId} className="sr-only">{title}</h2>
      {description ? <p id={descriptionId} className="sr-only">{description}</p> : null}
      {children}
    </section>
  </div>, portalTarget);
}
