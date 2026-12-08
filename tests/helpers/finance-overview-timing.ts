import { errors, type Page } from "@playwright/test";

type Section = "cash" | "economics";
type Outcome = "ready" | "partial" | "error" | "redirected" | "http-error" | "timeout" | "navigation-error";
type Measurement = { outcome: Outcome; durationMs: number };

export async function measureFinanceOverview(page: Page, url: string) {
  const started = performance.now();
  let clientErrors = 0;
  const onPageError = () => { clientErrors++; };
  page.on("pageerror", onPageError);
  const unavailable = (outcome: Outcome): Measurement => ({ outcome, durationMs: Math.round(performance.now() - started) });

  async function measureSection(section: Section): Promise<Measurement> {
    try {
      const result = await page.waitForFunction((name): Measurement | null => {
        const durationMs = Math.round(performance.now());
        if (location.pathname !== "/finance" && location.pathname !== "/finance/") return { outcome: "redirected", durationMs };
        const panel = document.querySelector<HTMLElement>(`[data-finance-section="${name}"]`);
        const outcome = panel?.dataset.financeLoadState;
        const visible = panel?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        return visible && (outcome === "ready" || outcome === "partial" || outcome === "error") ? { outcome, durationMs } : null;
      }, section);
      try {
        const measurement = await result.jsonValue();
        return measurement ?? unavailable("navigation-error");
      } finally {
        await result.dispose();
      }
    } catch (error) {
      return unavailable(error instanceof errors.TimeoutError ? "timeout" : "navigation-error");
    }
  }

  try {
    const response = await page.goto(url, { waitUntil: "commit" });
    if (response && !response.ok()) {
      const failed = unavailable("http-error");
      return { renderId: null, httpStatus: response.status(), cash: failed, economics: failed, clientErrors };
    }
    const [cash, economics] = await Promise.all([measureSection("cash"), measureSection("economics")]);
    const renderId = await page.evaluate(() => {
      const id = document.querySelector<HTMLElement>("[data-finance-render-id]")?.dataset.financeRenderId;
      return id && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
    }).catch(() => null);
    return { renderId, httpStatus: response?.status() ?? null, cash, economics, clientErrors };
  } catch (error) {
    const failed = unavailable(error instanceof errors.TimeoutError ? "timeout" : "navigation-error");
    return { renderId: null, httpStatus: null, cash: failed, economics: failed, clientErrors };
  } finally {
    page.off("pageerror", onPageError);
  }
}
