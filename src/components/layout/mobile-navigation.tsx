"use client";

import Link from "next/link";
import { ProjectsListLink } from "@/components/projects/projects-list-link";
import { Menu, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { formatNavigationAttentionCount, getNavigationItems, isNavigationItemActive, navigationIcons } from "@/constants/navigation";
import { StudioFlowMark } from "@/components/brand/studioflow-mark";
import { Drawer } from "@/components/ui/drawer";
import { ShellControl } from "@/components/layout/shell-control";
import { cn } from "@/lib/utils";
import { AppearanceSettings } from "./appearance-settings";
import { ThemeSwitch } from "@/components/layout/theme-switch";
import { SignOutButton } from "@/components/auth/sign-out-button";

const mobileNavigationId = "mobile-application-navigation";

export function MobileNavigation({ account, crmAttentionCount, leaderboardVisibleToEmployees, systemRole }: { account?: { fullName: string; roleLabel: string; href: string }; crmAttentionCount: number; leaderboardVisibleToEmployees: boolean; systemRole: string }) {
  const pathname = usePathname();
  const t = useTranslations("Navigation");
  const accountLabels = useTranslations("Account");
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const items = getNavigationItems(systemRole, leaderboardVisibleToEmployees);

  return <>
    <ShellControl
      ref={triggerRef}
      type="button"
      aria-controls={mobileNavigationId}
      aria-expanded={open}
      aria-label={t("open")}
      className="size-11 lg:hidden"
      onClick={() => setOpen(true)}
    >
      <Menu size={20} aria-hidden="true" />
    </ShellControl>
    <Drawer isOpen={open} onClose={() => setOpen(false)} returnFocusRef={triggerRef} side="left" title={t("title")}>
      <div id={mobileNavigationId} className="flex min-h-0 flex-1 flex-col">
        <div className="flex items-center justify-between border-b border-[var(--ui-border)] px-5 py-4">
          <Link
            href="/dashboard"
            aria-label={t("home")}
            className="flex items-center gap-3 rounded-[var(--ui-radius-control)] text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"
            onClick={() => setOpen(false)}
          >
            <StudioFlowMark className="h-6" />
            <span>
              <span className="block text-sm font-semibold">StudioFlow</span>
              <span className="block text-xs text-[var(--ui-text-muted)]">{t("tagline")}</span>
            </span>
          </Link>
          <button type="button" aria-label={t("close")} className="inline-flex size-11 items-center justify-center rounded-[var(--ui-radius-control)] text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]" onClick={() => setOpen(false)}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <nav aria-label={t("main")} className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
          {items.map((item) => {
            const Icon = navigationIcons[item.href];
            const NavigationLink = item.href === "/projects" ? ProjectsListLink : Link;
            const active = isNavigationItemActive(pathname, item.href);
            const attentionCount = item.href === "/crm" ? crmAttentionCount : 0;
            return <NavigationLink key={item.href} href={item.href} aria-current={active ? "page" : undefined} onClick={() => setOpen(false)} className={cn("flex min-h-11 items-center gap-3 rounded-[var(--ui-radius-control)] px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]", active ? "bg-[var(--ui-action-primary)] text-[var(--ui-action-primary-text)]" : "text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)]")}>
              <Icon size={18} aria-hidden="true" />
              {t(item.messageKey)}
              {attentionCount > 0 ? <><span aria-hidden="true" className="ml-auto min-w-4 rounded-full border border-[var(--ui-danger-border)] bg-[var(--ui-danger-surface)] px-1 text-center text-[10px] font-bold leading-[14px] text-[var(--ui-danger-text)]">{formatNavigationAttentionCount(attentionCount)}</span><span className="sr-only">{t("crmAttention", { count: attentionCount })}</span></> : null}
            </NavigationLink>;
          })}
        </nav>
        <div className="max-h-[60dvh] shrink-0 space-y-3 overflow-y-auto border-t border-[var(--ui-border)] px-5 py-4">
          {account ? <Link href={account.href} aria-label={`${accountLabels("viewProfile")}: ${account.fullName} · ${account.roleLabel}`} onClick={() => setOpen(false)} className="flex min-h-11 flex-col justify-center rounded-[var(--ui-radius-control)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">
            <span className="break-words text-sm font-semibold text-[var(--ui-text)]">{account.fullName}</span>
            <span className="break-words text-xs text-[var(--ui-text-muted)]">{account.roleLabel}</span>
          </Link> : null}
          <details className="group"><summary className="cursor-pointer py-2 text-sm font-medium">{accountLabels("appearance")}</summary><AppearanceSettings embedded /></details>
          <div className="flex flex-wrap items-center gap-2"><ThemeSwitch /><SignOutButton /></div>
        </div>
      </div>
    </Drawer>
  </>;
}
