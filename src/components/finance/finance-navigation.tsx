"use client";
import * as Popover from "@radix-ui/react-popover";
import { Settings2, Tags, WalletCards, BriefcaseBusiness } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { ScrollableTabs } from "@/components/ui/scrollable-tabs";

export function FinanceNavigation() {
  const t = useTranslations("Finance");
  const pathname = usePathname();
  const manageActive = pathname.startsWith("/finance/trips") || pathname === "/finance/accounts" || pathname === "/finance/categories";
  const linkClassName = "flex min-h-11 items-center rounded-[var(--ui-radius-control)] px-3 py-2 text-[var(--ui-text-secondary)] transition-colors duration-[220ms] hover:bg-[var(--ui-surface-subtle)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ui-focus)] motion-reduce:transition-none aria-[current=page]:bg-[var(--ui-surface)] aria-[current=page]:font-semibold aria-[current=page]:text-[var(--ui-text)] aria-[current=page]:shadow-[var(--ui-shadow-panel)]";
  return <nav data-finance-navigation aria-label={t("title")} className="mb-7 flex w-full min-w-0 items-start gap-2 rounded-[var(--ui-radius-panel)] bg-[var(--ui-surface-muted)] p-1.5 text-sm">
    <ScrollableTabs activeKey={pathname} className="flex-1" contentClassName="flex gap-1 sm:flex-wrap [&>a]:shrink-0 max-sm:[&>a]:max-w-[calc(100%-2.5rem)]">
      {[["/finance", t("overview.title")], ["/finance/reports", t("management.title")], ["/finance/planning", t("forecast.title")], ["/finance/movements", t("movements.title")], ["/finance/expected", t("planning.title")], ["/finance/schedules", t("schedules.title")]].map(([href, label]) => <Link key={href} href={href} title={label} aria-current={pathname === href ? "page" : undefined} className={linkClassName}><span className="truncate">{label}</span></Link>)}
    </ScrollableTabs>
    <Popover.Root><Popover.Trigger asChild><button type="button" aria-current={manageActive ? "page" : undefined} aria-haspopup="menu" aria-label={t("manageFinance")} className="flex size-11 shrink-0 items-center justify-center rounded-[var(--ui-radius-control)] text-[var(--ui-text-secondary)] transition-colors duration-[220ms] hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] motion-reduce:transition-none aria-[current=page]:text-[var(--ui-text)]"><Settings2 className="size-4" aria-hidden="true"/></button></Popover.Trigger>
      <Popover.Portal><Popover.Content role="menu" align="end" sideOffset={6} collisionPadding={8} className="z-[80] min-w-52 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-1 shadow-[var(--ui-shadow-popover)]">
        <Popover.Close asChild><Link role="menuitem" href="/finance/accounts" className="flex min-h-11 items-center gap-2 rounded-[calc(var(--ui-radius-control)-2px)] px-3 text-sm font-medium text-[var(--ui-text)] transition-colors duration-[220ms] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] motion-reduce:transition-none sm:min-h-9"><WalletCards className="size-4 text-[var(--ui-text-muted)]" aria-hidden="true"/>{t("accounts")}</Link></Popover.Close>
        <Popover.Close asChild><Link role="menuitem" href="/finance/accounts#recognition-posting" className="flex min-h-11 items-center gap-2 rounded-[calc(var(--ui-radius-control)-2px)] px-3 text-sm font-medium text-[var(--ui-text)] transition-colors duration-[220ms] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] motion-reduce:transition-none sm:min-h-9"><Settings2 className="size-4 text-[var(--ui-text-muted)]" aria-hidden="true"/>{t("settings")}</Link></Popover.Close>
        <Popover.Close asChild><Link role="menuitem" href="/finance/trips" className="flex min-h-11 items-center gap-2 rounded-[calc(var(--ui-radius-control)-2px)] px-3 text-sm font-medium text-[var(--ui-text)] transition-colors duration-[220ms] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] motion-reduce:transition-none sm:min-h-9"><BriefcaseBusiness className="size-4 text-[var(--ui-text-muted)]" aria-hidden="true"/>{t("trips.title")}</Link></Popover.Close>
        <Popover.Close asChild><Link role="menuitem" href="/finance/categories" className="flex min-h-11 items-center gap-2 rounded-[calc(var(--ui-radius-control)-2px)] px-3 text-sm font-medium text-[var(--ui-text)] transition-colors duration-[220ms] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] motion-reduce:transition-none sm:min-h-9"><Tags className="size-4 text-[var(--ui-text-muted)]" aria-hidden="true"/>{t("planning.categories")}</Link></Popover.Close>
      </Popover.Content></Popover.Portal>
    </Popover.Root>
  </nav>;
}
