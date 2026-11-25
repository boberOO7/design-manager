import { expect, test, type Page } from "@playwright/test";
import en from "../../messages/en.json";
import uk from "../../messages/uk.json";
import { signInLocalTestUser } from "../helpers/auth";
import { captureVisualCase } from "./capture";
import type { VisualCase } from "./run";

const profiles = [
  { viewport: { width: 1440, height: 1000 }, theme: "light", locale: "en", states: ["closed", "hover", "keyboard"] },
  { viewport: { width: 1024, height: 560 }, theme: "dark", locale: "uk", states: ["closed", "hover", "scroll"] },
  { viewport: { width: 390, height: 844 }, theme: "light", locale: "uk", states: ["menu-closed", "menu-open"] },
] as const;

const stateCriteria: Record<string, string> = {
  closed: "The desktop rail remains collapsed with the current Calendar link marked.",
  hover: "Hover expands the rail below the header without moving the main content or leading icon.",
  keyboard: "Keyboard focus opens the sidebar. Enter navigates and moving focus away closes it.",
  scroll: "The short sidebar scrolls to Administration and preserves its position on close and reopen.",
  "menu-closed": "The mobile menu dismisses with Escape and returns focus to its trigger.",
  "menu-open": "The mobile menu opens as a dialog and closes on route selection.",
};

export const sidebarCases: VisualCase[] = ["/calendar"].flatMap((route) => profiles.flatMap(({ states, ...profile }) =>
  states.map((state) => ({
    ...profile,
    id: [route.slice(1), state, profile.viewport.width + "x" + profile.viewport.height, profile.theme, profile.locale].join("-"),
    route,
    state,
    comparison: state.startsWith("menu-") ? "assertions" : "pixel",
    criteria: [
      { id: "capture", description: "Capture the settled state with loaded fonts.", kind: "structure" },
      { id: "environment", description: "Render the planned route context, theme, and language.", kind: "structure" },
      { id: "state", description: stateCriteria[state], kind: state === "closed" ? "structure" : "function" },
      { id: "visual", description: "Rendered navigation is readable, unobscured, and coherent at this width.", kind: "visual" },
    ],
  })),
));

export function registerSidebarConvergence(
  actor: { email: string; password: string },
  ready: (page: Page, path: string) => Promise<void>,
) {
  const selected = process.env.VISUAL_CONVERGENCE_CASES?.split(",") ?? [];
  for (const visualCase of sidebarCases.filter((entry) => selected.includes(entry.id))) {
    test("Visual Convergence " + visualCase.id, async ({ page, browser }, info) => {
      const { id, viewport, theme, locale, state, route } = visualCase;
      await captureVisualCase(page, info, visualCase, browser.browserType().name() + "/" + browser.version(), async (check) => {
        const origin = new URL(String(info.project.use.baseURL)).origin;
        await page.setViewportSize(viewport);
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
        await page.context().addCookies([{ name: "studioflow-locale", value: locale, url: origin }]);
        await signInLocalTestUser(page, actor);
        if (state.startsWith("menu-")) {
          await page.goto(route);
          await expect(page.locator("h1").first()).toBeVisible();
        } else {
          await ready(page, route);
        }
        const html = page.locator("html");
        await check("environment", async () => {
          expect(new URL(page.url()).pathname).toBe(route);
          expect(page.viewportSize()).toEqual(viewport);
          await expect(html).toHaveAttribute("lang", locale);
          await expect(html).toHaveAttribute("data-theme", theme);
        });

        const header = page.locator("[data-application-header]");
        const sidebar = page.locator("[data-app-sidebar]");
        const panel = page.locator("[data-sidebar-panel]");
        const calendar = sidebar.locator('nav a[href="/calendar"]');
        const trigger = header.locator('button[aria-controls="mobile-application-navigation"]');
        const messages = locale === "uk" ? uk : en;

        if (state.startsWith("menu-")) {
          const dialog = page.getByRole("dialog", { name: messages.Navigation.title });
          await check("state", async () => {
            await expect(sidebar).toBeHidden();
            await trigger.click();
            await expect(trigger).toHaveAttribute("aria-expanded", "true");
            await expect(dialog).toBeVisible();
            await expect(dialog.locator('a[aria-current="page"]')).toHaveAttribute("href", route);
            if (state === "menu-closed") {
              await page.keyboard.press("Escape");
              await expect(dialog).toBeHidden();
              await expect(trigger).toBeFocused();
              // ARIA closes before the portal finishes its visual exit.
              const drawer = page.locator('[role="dialog"]').filter({ has: page.locator("#mobile-application-navigation") });
              await expect.poll(() => drawer.evaluate((element) => element.getBoundingClientRect().right)).toBeLessThanOrEqual(0);
            }
          });
          return state === "menu-closed" ? {} : {
            afterCapture: () => check("navigation", async () => {
              await dialog.locator('nav a[href="/projects"]').click();
              await expect(page).toHaveURL(/\/projects(?:[/?#]|$)/);
              await expect(dialog).toBeHidden();
            }),
          };
        }

        const panelWidth = () => panel.evaluate((element) => element.getBoundingClientRect().width);
        const close = () => page.mouse.move(viewport.width - 30, 110);
        const hover = () => page.mouse.move(40, 160);
        const geometry = async () => {
          const main = await page.locator("#main-content").boundingBox();
          const icon = await calendar.locator("svg").boundingBox();
          return { mainX: main?.x, mainWidth: main?.width, iconX: icon?.x, iconY: icon?.y };
        };
        await check("state", async () => {
          await close();
          await expect(sidebar).toHaveAttribute("data-state", "closed");
          await expect.poll(panelWidth).toBe(80);
          await expect(calendar).toHaveAttribute("aria-current", "page");
          if (state === "closed") return;
          const before = await geometry();
          if (state === "keyboard") {
            await page.keyboard.press("Tab");
            await calendar.focus();
            await expect(calendar).toBeFocused();
            expect(await calendar.evaluate((element) => element.matches(":focus-visible"))).toBe(true);
          } else {
            await hover();
          }
          await expect(sidebar).toHaveAttribute("data-state", "open");
          await expect.poll(panelWidth).toBe(288);
          expect(await geometry()).toEqual(before);
          const headerBox = await header.boundingBox();
          expect(headerBox).not.toBeNull();
          expect((await panel.boundingBox())?.y).toBe((headerBox?.y ?? 0) + (headerBox?.height ?? 0));
          expect(await panel.evaluate((element) => getComputedStyle(element).transitionProperty)).toBe("none");
          if (state === "scroll") {
            const nav = sidebar.locator("nav");
            await page.mouse.wheel(0, 1040);
            await expect(sidebar.locator('nav a[href="/admin"]')).toBeInViewport();
            const position = await nav.evaluate((element) => element.scrollTop);
            expect(position).toBeGreaterThan(0);
            await close();
            await expect(sidebar).toHaveAttribute("data-state", "closed");
            await hover();
            await expect(sidebar).toHaveAttribute("data-state", "open");
            expect(await nav.evaluate((element) => element.scrollTop)).toBe(position);
          }
        });

        if (process.env.VISUAL_CONVERGENCE_PILOT_CONTROL === id) {
          await panel.evaluate((element) => { element.style.backgroundColor = "#b93262"; });
        }
        return { target: panel, afterCapture: state === "keyboard" ? () => check("navigation", async () => {
          const projects = sidebar.locator('nav a[href="/projects"]');
          await projects.focus();
          await projects.press("Enter");
          await expect(page).toHaveURL(/\/projects(?:[/?#]|$)/);
          await header.locator("[data-header-profile]").focus();
          await expect(sidebar).toHaveAttribute("data-state", "closed");
        }) : undefined };
      }, "nextjs-portal { visibility: hidden !important; }");
    });
  }
}

for (const visualCase of sidebarCases.filter(({ state }) => state === "keyboard" || state === "menu-open")) {
  visualCase.criteria.push({ id: "navigation", description: "Activating the link reaches Projects and dismisses the navigation state.", kind: "function" });
}
