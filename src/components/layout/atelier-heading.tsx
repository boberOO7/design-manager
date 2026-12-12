"use client";

import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { usePathname } from "next/navigation";
import { navigationItems, isNavigationItemActive } from "@/constants/navigation";
import { toggleRail, useCompactRail } from "./interface-preference";

export function AtelierHeading() {
  const path = usePathname();
  const t = useTranslations("Navigation");
  const account = useTranslations("Account");
  const locale = useLocale();
  const compact = useCompactRail();
  const active = navigationItems.find(item => isNavigationItemActive(path, item.href));
  const label = account(compact ? "pinNavigation" : "collapseNavigation");
  const Icon = compact ? PanelLeftOpen : PanelLeftClose;
  return <div data-atelier-heading className="hidden">
    <button aria-controls="desktop-navigation" aria-expanded={!compact} aria-label={label} title={label} type="button" onClick={toggleRail}><Icon size={18} aria-hidden /></button>
    <span>{active ? t(active.messageKey) : "StudioFlow"}</span>
    {path === "/dashboard" && <time suppressHydrationWarning>{new Intl.DateTimeFormat(locale, { timeZone: "Europe/Kyiv", day: "numeric", month: "long", year: "numeric" }).format(new Date())}</time>}
  </div>;
}
