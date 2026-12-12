"use client";

import { syncThemeColor } from "@/lib/theme";
import { useServerInsertedHTML } from "next/navigation";
import { useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { ATELIER_ENABLED, interfaceBootstrapScript, resolveInterface, UI_VERSION_KEY, type InterfaceVersion } from "@/lib/interface-version";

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

export function chooseInterface(version: InterfaceVersion) {
  const root = document.documentElement;
  const next = resolveInterface(version);
  try {
    if (root.dataset.interfaceKey) localStorage.setItem(root.dataset.interfaceKey, next);
    localStorage.setItem(UI_VERSION_KEY, next);
  } catch { /* Keep switching available when storage is blocked. */ }
  apply(next);
}

export function AccountInterface({ userId }: { userId: string }) {
  const key = `${UI_VERSION_KEY}:${userId}`;
  const inserted = useRef(false);
  useServerInsertedHTML(() => {
    if (inserted.current || !ATELIER_ENABLED) return null;
    inserted.current = true;
    return <script id="account-interface" dangerouslySetInnerHTML={{ __html: interfaceBootstrapScript(key) }} />;
  });

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.interfaceKey = key;
    function restore() {
      let value = null;
      try { value = localStorage.getItem(key); } catch { /* Default to Classic. */ }
      apply(resolveInterface(value));
    }
    restore();
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) restore();
    }
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener("storage", sync);
      delete root.dataset.interfaceKey;
    };
  }, [key]);

  return null;
}
