"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";
import { ShellControl } from "@/components/layout/shell-control";
import { useTranslations } from "next-intl";
import {
  getNextTheme,
  syncThemeColor,
  parseThemePreference,
  resolveTheme,
  THEME_STORAGE_KEY,
  type ResolvedTheme,
  type ThemePreference,
} from "@/lib/theme";
import { Tooltip } from "@/components/ui/tooltip";

const themeChangeEvent = "studioflow-theme-change";

function applyTheme(theme: ResolvedTheme, preference: ThemePreference) {
  document.documentElement.dataset.themePreference = preference;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
  syncThemeColor();
  window.dispatchEvent(new Event(themeChangeEvent));
}

function subscribeToTheme(onStoreChange: () => void) {
  window.addEventListener(themeChangeEvent, onStoreChange);
  return () => window.removeEventListener(themeChangeEvent, onStoreChange);
}

function getThemeSnapshot(): ResolvedTheme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function getServerThemeSnapshot(): ResolvedTheme {
  return "light";
}

function readPreference() {
  return parseThemePreference(document.documentElement.dataset.themePreference ?? null);
}

export function useThemePreference() {
  return useSyncExternalStore<ThemePreference>(subscribeToTheme, readPreference, () => "system");
}

export function chooseTheme(next: ThemePreference) {
  applyTheme(resolveTheme(next, window.matchMedia("(prefers-color-scheme: dark)").matches), next);
  try { window.localStorage.setItem(THEME_STORAGE_KEY, next); } catch { /* Session only. */ }
}

export function ThemeSwitch() {
  const t = useTranslations("Account");
  const theme = useSyncExternalStore(subscribeToTheme, getThemeSnapshot, getServerThemeSnapshot);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    let preference = readPreference();
    try { preference = parseThemePreference(window.localStorage.getItem(THEME_STORAGE_KEY)); } catch { /* Session only. */ }

    function syncSystemTheme(event?: MediaQueryListEvent) {
      if (readPreference() !== "system") return;
      const resolved = resolveTheme("system", event?.matches ?? media.matches);
      applyTheme(resolved, "system");
    }

    function syncStoredTheme(event: StorageEvent) {
      if (event.key !== THEME_STORAGE_KEY && event.key !== null) return;
      const stored = parseThemePreference(event.newValue);
      applyTheme(resolveTheme(stored, media.matches), stored);
    }

    const resolved = resolveTheme(preference, media.matches);
    applyTheme(resolved, preference);
    media.addEventListener("change", syncSystemTheme);
    window.addEventListener("storage", syncStoredTheme);
    return () => {
      media.removeEventListener("change", syncSystemTheme);
      window.removeEventListener("storage", syncStoredTheme);
    };
  }, []);

  const nextTheme = getNextTheme(theme);
  const label = t("themeSwitch", { theme: t(nextTheme) });

  function toggleTheme() {
    chooseTheme(nextTheme);
  }

  return (
    <Tooltip content={label}><ShellControl
      data-theme-toggle
      aria-label={label}
      onClick={toggleTheme}
      className="group size-11"
    >
      <span className="relative block size-5 overflow-hidden" aria-hidden="true">
        <Sun
          className="theme-switch__icon theme-switch__sun absolute inset-0 size-5"
        />
        <Moon
          className="theme-switch__icon theme-switch__moon absolute inset-0 size-5"
        />
      </span>
    </ShellControl></Tooltip>
  );
}
