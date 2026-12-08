import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const headerPath = new URL("./app-header.tsx", import.meta.url);
const sidebarPath = new URL("./app-sidebar.tsx", import.meta.url);
const mobileNavigationPath = new URL("./mobile-navigation.tsx", import.meta.url);
const controlPath = new URL("./shell-control.tsx", import.meta.url);
const dashboardPath = new URL("../../app/(app)/dashboard/page.tsx", import.meta.url);
const layoutPath = new URL("../../app/(app)/layout.tsx", import.meta.url);
const rootLayoutPath = new URL("../../app/layout.tsx", import.meta.url);
const stylesPath = new URL("../../app/globals.css", import.meta.url);

describe("application shell cleanup", () => {
  it("uses a single shared shell-control primitive for persistent header actions", async () => {
    const [control, header] = await Promise.all([
      readFile(controlPath, "utf8"),
      readFile(headerPath, "utf8"),
    ]);
    expect(control).toContain("min-h-11");
    expect(control).toContain("focus-visible:ring-2");
    expect(header).toContain("NotificationBell");
    expect(header).toContain("ThemeSwitch");
  });

  it("keeps desktop navigation persistent with automatic compact and expanded states", async () => {
    const [sidebar, dashboard] = await Promise.all([
      readFile(sidebarPath, "utf8"),
      readFile(dashboardPath, "utf8"),
    ]);
    expect(sidebar).not.toContain("PanelLeft");
    expect(sidebar).toContain('isExpanded ? "18rem" : "5rem"');
    expect(sidebar).toContain('className="relative hidden w-20 shrink-0 lg:block"');
    expect(sidebar).toContain("top-[var(--ui-shell-header-height)] z-40");
    expect(sidebar).toContain("transition-[width,box-shadow,--sidebar-label-progress]");
    expect(sidebar).toContain("duration-[320ms]");
    expect(sidebar).toContain("motion-reduce:transition-none");
    expect(sidebar).toContain("left-[23px]");
    expect(sidebar).toContain("pointer-events-none ml-[52px]");
    expect(sidebar).not.toContain("translate-x-[-0.25rem]");
    expect(sidebar).toContain("onPointerEnter");
    expect(sidebar).toContain("onPointerLeave");
    expect(sidebar).toContain("blurAfterPointerNavigation");
    expect(sidebar).toContain("onPointerUp={blurAfterPointerNavigation}");
    expect(sidebar).toContain("onFocusCapture");
    expect(sidebar).toContain("onBlurCapture");
    expect(sidebar).not.toContain("studioName");
    expect(sidebar).toContain("StudioFlowMark");
    expect(sidebar).not.toContain("SpaceLogoFull");
    expect(sidebar).not.toContain("SidebarVariant");
    expect(sidebar).not.toContain("FlyoutSidebar");
    expect(sidebar).toContain("content={label}");
    expect(sidebar).not.toContain("toLocaleUpperCase");
    expect(sidebar).toContain('t("poweredBy", { product: "StudioFlow" })');
    expect(sidebar).not.toContain('t("tagline")');
    expect(sidebar).toContain("overflow-y-auto");
    expect(dashboard).not.toContain("Welcome back, ${dashboard.profile.full_name}");
  });

  it("shows the CRM attention count in desktop and mobile navigation independently of notifications", async () => {
    const [layout, sidebar, mobileNavigation] = await Promise.all([
      readFile(layoutPath, "utf8"),
      readFile(sidebarPath, "utf8"),
      readFile(mobileNavigationPath, "utf8"),
    ]);
    expect(layout).toContain("getCrmOverdueLeadFollowUpCount");
    expect(layout).toContain('studio.system_role === "admin"');
    expect(sidebar).toContain('item.href === "/crm" ? crmAttentionCount : 0');
    expect(mobileNavigation).toContain('item.href === "/crm" ? crmAttentionCount : 0');
    expect(sidebar).toContain("formatNavigationAttentionCount(attentionCount)");
    expect(sidebar).not.toContain("unreadNotificationCount");
  });

  it("uses one tokenized height and divider for both desktop shell headers", async () => {
    const [header, sidebar, styles] = await Promise.all([
      readFile(headerPath, "utf8"),
      readFile(sidebarPath, "utf8"),
      readFile(stylesPath, "utf8"),
    ]);
    expect(styles).toContain("--ui-shell-header-height: 4.75rem");
    expect(header).toContain("h-[var(--ui-shell-header-height)]");
    expect(sidebar).toContain("h-[var(--ui-shell-header-height)]");
    expect(header).toContain("border-b border-[var(--ui-border)]");
    expect(sidebar).toContain("border-b border-[var(--ui-border)]");
  });

  it("keeps the desktop shell stationary while its main content owns vertical scrolling", async () => {
    const [layout, rootLayout] = await Promise.all([
      readFile(layoutPath, "utf8"),
      readFile(rootLayoutPath, "utf8"),
    ]);

    expect(layout).toContain("lg:h-dvh lg:overflow-hidden");
    expect(layout).toContain("lg:min-h-0");
    expect(layout).toContain('id="main-content"');
    expect(layout).toContain("lg:min-h-0 lg:overflow-y-auto");
    expect(rootLayout).toContain("lg:h-dvh lg:overflow-hidden");
  });

  it("uses the same slimmer scrollbar treatment for every scroll container", async () => {
    const styles = await readFile(stylesPath, "utf8");

    expect(styles).toContain("--ui-scrollbar-size: 0.625rem");
    expect(styles).toContain("html,\nbody,\n*");
    expect(styles).toContain("scrollbar-color: var(--ui-border-strong) var(--ui-page)");
    expect(styles).toContain("*::-webkit-scrollbar");
    expect(styles).toContain("width: var(--ui-scrollbar-size)");
    expect(styles).toContain("height: var(--ui-scrollbar-size)");
  });

  it("keeps functional transitions when system reduced motion is active", async () => {
    const styles = await readFile(stylesPath, "utf8");

    const reducedMotion = styles.slice(styles.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(reducedMotion).toContain("animation-duration: 0.01ms !important");
    expect(reducedMotion).not.toContain("transition-duration");
    expect(reducedMotion).not.toContain("transition: none");
  });

  it("derives authenticated page titles from the active studio context", async () => {
    const [layout, dashboard] = await Promise.all([
      readFile(layoutPath, "utf8"),
      readFile(dashboardPath, "utf8"),
    ]);

    expect(layout).toContain("resolveActiveStudioMembership");
    expect(layout).toContain("%s · ${studio.studioName} · ${productTitle}");
    expect(dashboard).toContain('return { title: t("metadata") }');
  });

  it("centralizes active-studio access routing at the authenticated layout boundary", async () => {
    const layout = await readFile(layoutPath, "utf8");
    expect(layout).toContain('access.status === "UNAUTHENTICATED"');
    expect(layout).toContain('redirect("/access-unavailable")');
    expect(layout).toContain('access.status === "MULTIPLE_ACTIVE_STUDIOS"');
    expect(layout.indexOf('access.status === "NO_ACTIVE_STUDIO"')).toBeLessThan(layout.indexOf("getCurrentUserProfile()"));
  });
});
