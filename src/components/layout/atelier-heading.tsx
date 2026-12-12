"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import { navigationItems, isNavigationItemActive } from "@/constants/navigation";
import { RAIL_KEY } from "@/lib/interface-version";

const railEvent = "studioflow-rail-change";

function subscribe(listener: () => void) {
  window.addEventListener(railEvent, listener);
  return () => window.removeEventListener(railEvent, listener);
}

export function toggleRail() {
  const root = document.documentElement;
  const next = root.dataset.atelierRail === "compact" ? "pinned" : "compact";
  root.dataset.atelierRail = next;
  try { localStorage.setItem(RAIL_KEY, next); } catch { /* Keep the current tab's layout. */ }
  window.dispatchEvent(new Event(railEvent));
}

export function AtelierHeading() {
  const path = usePathname();
  const t = useTranslations("Navigation");
  const account = useTranslations("Account");
  const locale = useLocale();
  const compact = useSyncExternalStore(subscribe, () => document.documentElement.dataset.atelierRail === "compact", () => false);
  const active = navigationItems.find(item => isNavigationItemActive(path, item.href));
  const label = account(compact ? "pinNavigation" : "collapseNavigation");
  const Icon = compact ? PanelLeftOpen : PanelLeftClose;
  return <div data-atelier-heading className="hidden">
    <button aria-controls="desktop-navigation" aria-label={label} title={label} type="button" onClick={toggleRail}><Icon size={18} aria-hidden /></button>
    <span>{active ? t(active.messageKey) : "StudioFlow"}</span>
    {path === "/dashboard" && <time suppressHydrationWarning>{new Intl.DateTimeFormat(locale, { timeZone: "Europe/Kyiv", day: "numeric", month: "long", year: "numeric" }).format(new Date())}</time>}
  </div>;
}
