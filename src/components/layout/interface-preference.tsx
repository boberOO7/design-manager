"use client";

import { syncThemeColor } from "@/lib/theme";
import { useServerInsertedHTML } from "next/navigation";
import { createContext, useContext, useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { ATELIER_ENABLED, interfaceBootstrapScript, railKey, resolveInterface, UI_VERSION_KEY, type InterfaceVersion } from "@/lib/interface-version";

const changeEvent = "studioflow-interface-change";

function apply(version: InterfaceVersion) {
  document.documentElement.dataset.uiVersion = version;
  syncThemeColor();
  window.dispatchEvent(new Event(changeEvent));
}

function subscribe(listener: () => void) {
  window.addEventListener(changeEvent, listener);
  return () => window.removeEventListener(changeEvent, listener);
}

export function useInterfaceVersion() {
  return useSyncExternalStore<InterfaceVersion>(subscribe, () => resolveInterface(document.documentElement.dataset.uiVersion ?? null), () => "classic");
}

export function useCompactRail() {
  return useSyncExternalStore(subscribe, () => document.documentElement.dataset.atelierRail === "compact", () => false);
}

export function toggleRail() {
  const root = document.documentElement;
  const next = root.dataset.atelierRail === "compact" ? "pinned" : "compact";
  root.dataset.atelierRail = next;
  try {
    if (root.dataset.interfaceKey) localStorage.setItem(railKey(root.dataset.interfaceKey), next);
  } catch { /* Keep the current tab's layout. */ }
  window.dispatchEvent(new Event(changeEvent));
}

export function chooseInterface(version: InterfaceVersion) {
  const root = document.documentElement;
  const next = resolveInterface(version);
  try {
    if (root.dataset.interfaceKey) localStorage.setItem(root.dataset.interfaceKey, next);
    localStorage.setItem(UI_VERSION_KEY, next);
  } catch { /* Keep switching available when storage is blocked. */ }
  apply(next);
}

const AtelierAccess = createContext(false);

export function useAtelierAccess() {
  return useContext(AtelierAccess);
}

export function AccountInterface({ userId, allowAtelier, children }: { userId: string; allowAtelier: boolean; children: ReactNode }) {
  const enabled = ATELIER_ENABLED && allowAtelier;
  const key = `${UI_VERSION_KEY}:${userId}`;
  const inserted = useRef(false);
  useServerInsertedHTML(() => {
    if (inserted.current || !ATELIER_ENABLED) return null;
    inserted.current = true;
    return <script id="account-interface" dangerouslySetInnerHTML={{ __html: interfaceBootstrapScript(key, enabled) }} />;
  });

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (!enabled) {
      delete root.dataset.interfaceKey;
      delete root.dataset.atelierRail;
      apply("classic");
      return;
    }
    root.dataset.interfaceKey = key;
    function restore() {
      let value = null;
      let rail = null;
      try {
        value = localStorage.getItem(key);
        rail = localStorage.getItem(railKey(key));
      } catch { /* Default to Classic. */ }
      root.dataset.atelierRail = rail === "compact" ? "compact" : "pinned";
      apply(resolveInterface(value));
    }
    restore();
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === railKey(key) || event.key === null) restore();
    }
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("storage", sync);
      delete root.dataset.interfaceKey;
    };
  }, [key, enabled]);

  return <AtelierAccess.Provider value={enabled}>{children}</AtelierAccess.Provider>;
}
