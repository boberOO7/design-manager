"use client";

import { Pin } from "lucide-react";
import { toggleRail, useCompactRail, useInterfaceVersion } from "./interface-preference";
import { SignOutButton } from "@/components/auth/sign-out-button";
import { UserAvatar } from "@/components/ui/user-avatar";
import Link from "next/link";
import { ProjectsListLink } from "@/components/projects/projects-list-link";
import { usePathname } from "next/navigation";
import { type PointerEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { StudioFlowMark } from "@/components/brand/studioflow-mark";
import { cn } from "@/lib/utils";
import { formatNavigationAttentionCount, getNavigationItems, isNavigationItemActive, navigationIcons } from "@/constants/navigation";
import { Tooltip } from "@/components/ui/tooltip";

const labelSegmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

function trackLink(nav: HTMLElement, target: EventTarget | null) {
  const link = target instanceof Element ? target.closest("a") : null;
  if (!link || link.hasAttribute("aria-current")) {
    delete nav.dataset.tracking;
    return;
  }
  nav.style.setProperty("--at-link-top", `${link.offsetTop}px`);
  nav.dataset.tracking = "";
}

export function AppSidebar({ account, crmAttentionCount, leaderboardVisibleToEmployees, systemRole }: { account: { name: string; role: string; avatar: string | null; href: string; birthday: boolean }; crmAttentionCount: number; leaderboardVisibleToEmployees: boolean; systemRole: string }) {
  const pathname = usePathname();
  const t = useTranslations("Navigation");
  const labels = useTranslations("Account");
  const items = useMemo(() => getNavigationItems(systemRole, leaderboardVisibleToEmployees), [leaderboardVisibleToEmployees, systemRole]);
  const [isHovering, setIsHovering] = useState(false);
  const [hasFocusWithin, setHasFocusWithin] = useState(false);
  const atelier = useInterfaceVersion() === "atelier";
  const compact = useCompactRail() && atelier;
  const pointerTimer = useRef<number | null>(null);
  const isExpanded = isHovering || hasFocusWithin;

  const clearPointerTimer = useCallback(() => {
    if (pointerTimer.current !== null) window.clearTimeout(pointerTimer.current);
    pointerTimer.current = null;
  }, []);

  const expandForInteraction = (event: PointerEvent<HTMLElement>) => {
    clearPointerTimer();
    if (!atelier) return setIsHovering(true);
    if (!compact || event.pointerType === "touch" || !window.matchMedia("(any-hover: hover)").matches) return;
    // Ignore brief crossings of the compact rail on the way to a control.
    pointerTimer.current = window.setTimeout(() => setIsHovering(true), 68);
  };

  const collapseAfterPointerLeave = () => {
    clearPointerTimer();
    if (isHovering) pointerTimer.current = window.setTimeout(() => setIsHovering(false), 80);
  };

  const blurAfterPointerNavigation = (event: PointerEvent<HTMLAnchorElement>) => {
    event.currentTarget.blur();
  };

  useEffect(() => clearPointerTimer, [clearPointerTimer]);

  const dismissPeek = useCallback(() => {
    clearPointerTimer();
    setIsHovering(false);
    setHasFocusWithin(false);
    if (document.activeElement?.closest("[data-app-sidebar]")) {
      document.querySelector<HTMLButtonElement>("[data-atelier-heading] button")?.focus({ preventScroll: true });
    }
  }, [clearPointerTimer]);

  useEffect(() => {
    if (!compact || !isExpanded) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      dismissPeek();
    }
    function outside(event: globalThis.PointerEvent) {
      if (event.target instanceof Element && !event.target.closest("[data-app-sidebar]")) dismissPeek();
    }
    document.addEventListener("keydown", escape);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("pointerdown", outside);
    };
  }, [compact, dismissPeek, isExpanded]);

  const brand = <>
    <StudioFlowMark className="absolute left-[17.5px] h-7 text-[var(--ui-text)]" />
    <span aria-hidden className="hidden">StudioFlow</span>
  </>;
  const logo = (
    <div data-rail-brand className="flex h-[var(--ui-shell-header-height)] shrink-0 items-center border-b border-[var(--ui-border)] px-2">
      {atelier ? <button type="button" className="relative flex h-11 w-full items-center rounded-[var(--ui-radius-control)]"
        aria-label={labels(compact ? "pinNavigation" : "collapseNavigation")} aria-expanded={!compact || isExpanded}
        onClick={() => { dismissPeek(); toggleRail(); }}>
        {brand}<Pin size={15} aria-hidden />
      </button> : <Link
        href="/dashboard"
        aria-label={t("home")}
        onPointerUp={blurAfterPointerNavigation}
        className="relative flex h-11 w-full items-center rounded-[var(--ui-radius-control)] text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"
      >
        {brand}
      </Link>}
    </div>
  );

  return (
    <aside
      className="relative hidden w-20 shrink-0 lg:block"
      id="desktop-navigation"
      data-app-sidebar
      data-state={isExpanded ? "open" : "closed"}
      onPointerEnter={expandForInteraction}
      onPointerLeave={collapseAfterPointerLeave}
      onClickCapture={event => {
        if (compact && event.target instanceof Element && event.target.closest("a")) dismissPeek();
      }}
      onFocusCapture={event => {
        setHasFocusWithin(!atelier || (compact && event.target.matches(":focus-visible")));
      }}
      onBlurCapture={(event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setHasFocusWithin(false);
      }}
    >
      <div data-rail-top className="absolute inset-x-0 top-0 overflow-hidden border-r border-[var(--ui-border)] bg-[var(--ui-surface-subtle)]">{logo}</div>
      <div
        data-sidebar-panel
        className={cn(
          "absolute bottom-0 left-0 top-[var(--ui-shell-header-height)] z-40 flex flex-col overflow-hidden border-r border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] [clip-path:inset(0_-40px_-40px_0)] transition-[width,box-shadow,--sidebar-label-progress] duration-[320ms] ease-[cubic-bezier(0.65,0,0.35,1)] motion-reduce:transition-none",
          isExpanded ? "[--sidebar-label-progress:1] shadow-[var(--ui-shadow-popover)]" : "[--sidebar-label-progress:0]",
        )}
        style={{ width: isExpanded ? "18rem" : "5rem" }}
      >
        <nav aria-label={t("main")} className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 py-4"
          onPointerOver={event => { if (atelier && event.pointerType !== "touch") trackLink(event.currentTarget, event.target); }}
          onPointerLeave={event => trackLink(event.currentTarget, null)}
          onFocus={event => { if (atelier && event.target.matches(":focus-visible")) trackLink(event.currentTarget, event.target); }}
          onBlur={event => trackLink(event.currentTarget, null)}
        >
          {items.map((item) => {
            const Icon = navigationIcons[item.href];
            const NavigationLink = item.href === "/projects" ? ProjectsListLink : Link;
            const active = isNavigationItemActive(pathname, item.href);
            const attentionCount = item.href === "/crm" ? crmAttentionCount : 0;
            const label = t(item.messageKey);
            const link = (
              <NavigationLink key={item.href} href={item.href} aria-current={active ? "page" : undefined} onPointerUp={blurAfterPointerNavigation} className={cn("relative flex min-h-11 items-center overflow-hidden rounded-[var(--ui-radius-control)] text-sm font-medium transition-[background-color,color] duration-[200ms] ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]", active ? "bg-[var(--ui-action-primary)] text-[var(--ui-action-primary-text)]" : "text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-strong)] hover:text-[var(--ui-text)]")}>
                <Icon className="absolute left-[23px] top-1/2 size-[18px] -translate-y-1/2" aria-hidden="true" />
                <span className="sr-only">{label}</span>
                <span data-nav-label aria-hidden="true" className="pointer-events-none ml-[52px] shrink-0 whitespace-nowrap">
                  {atelier ? label : Array.from(labelSegmenter.segment(label)).map(({ segment: letter }, index, letters) => (
                    <span
                      key={index}
                      style={{ opacity: `clamp(0, calc(var(--sidebar-label-progress) * ${letters.length} - ${index}), 1)` }}
                    >
                      {letter}
                    </span>
                  ))}
                </span>
                {attentionCount > 0 ? <><span data-nav-count aria-hidden="true" className="absolute right-3 top-1/2 min-w-4 -translate-y-1/2 rounded-full border border-[var(--ui-danger-border)] bg-[var(--ui-danger-surface)] px-1 text-center text-[10px] font-bold leading-[14px] text-[var(--ui-danger-text)]">{formatNavigationAttentionCount(attentionCount)}</span><span className="sr-only">{t("crmAttention", { count: attentionCount })}</span></> : null}
              </NavigationLink>
            );
            return atelier ? link : <Tooltip content={label} contentClassName={isExpanded ? "hidden" : undefined} key={item.href}>{link}</Tooltip>;
          })}
        </nav>
        <div data-rail-account className="hidden">
          <Link href={account.href} aria-label={`${labels("viewProfile")}: ${account.name}`} title={`${account.name} · ${account.role}`} onPointerUp={blurAfterPointerNavigation}>
            <UserAvatar birthday={account.birthday} imageUrl={account.avatar} name={account.name} size="header" decorative />
            <span><b>{account.name}</b><small>{account.role}</small></span>
          </Link>
          <SignOutButton />
        </div>
        <div data-rail-credit aria-hidden={!isExpanded} className={cn("shrink-0 overflow-hidden border-t border-[var(--ui-border)] transition-[opacity,border-color] duration-[320ms] ease-[cubic-bezier(0.65,0,0.35,1)] motion-reduce:transition-none", isExpanded ? "opacity-100" : "border-transparent opacity-0")}>
          <p className="whitespace-nowrap px-5 py-3 text-xs text-[var(--ui-text-muted)]">{t("poweredBy", { product: "StudioFlow" })}</p>
        </div>
      </div>
    </aside>
  );
}
