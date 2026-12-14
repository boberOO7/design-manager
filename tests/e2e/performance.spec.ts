import { expect, test, type Page } from "@playwright/test";
import { automaticLaborSql as sql } from "../helpers/automatic-labor-fixture";
import { createFinanceReadFixture, financeSnapshot } from "../helpers/finance-readonly-fixture";
import { measureFinanceOverview } from "../helpers/finance-overview-timing";
import { signInLocalTestUser } from "../helpers/auth";
import { reviewTimerSnapshotSchema } from "../../src/lib/review-timer";

test.skip(process.env.STUDIOFLOW_PERF !== "1", "Opt-in local production benchmark");
test.use({ trace: "off", screenshot: "off", serviceWorkers: "block" });

// Local Chromium, warm server, fixed fixture. See docs/performance.md before
// recalibrating. Only the timer API has enough observations for a tail budget.
const medianLimits = {
  "desktop.dashboard": 550, "mobile.dashboard": 550,
  "desktop.warmDashboard": 350, "mobile.warmDashboard": 350,
  "desktop.projects": 500, "mobile.projects": 500,
  "desktop.statistics": 500, "mobile.statistics": 500,
  "desktop.return": 500, "mobile.return": 500,
  "desktop.prefetches": 8, "mobile.prefetches": 4,
  "desktop.jsBytes": 600_000, "mobile.jsBytes": 600_000,
  "statistics.document": 250, "tasks.document": 300, "tasks.filter": 60,
  "calendar.document": 350, "finance.both": 700, "timer.api": 70,
};

type Fixture = Awaited<ReturnType<typeof createFinanceReadFixture>>;

// Local random tenant only. Keep the historical fanout even when no timer is running.
function seed(f: Fixture) {
  sql(`begin;
    insert into public.projects(studio_id,name,project_type,total_area_m2,start_date,status,created_by)
      select '${f.studioId}','Perf '||i,'private',10,current_date,'active','${f.admin.id}' from generate_series(1,58) i;
    insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at)
      values('${f.projectId}','${f.admin.id}','designer',0,current_date);
    insert into public.tasks(project_id,title,stage,status,priority,assignee_id,created_by)
      select '${f.projectId}','Bench task '||i,'stage_1','in_progress','normal','${f.admin.id}','${f.admin.id}'
      from generate_series(1,150) i;
    insert into public.task_review_rounds(task_id,project_id,round_number,reviewer_id,submitted_at,completed_at,result)
      select '${f.taskId}','${f.projectId}',i,'${f.employee.id}',now()-interval '1 day',now(),'approved'
      from generate_series(1,12) i;
    insert into public.review_timer_sessions(id,studio_id,user_id,state,started_at,elapsed_us)
      select gen_random_uuid(),'${f.studioId}','${f.employee.id}','completed',now()-i*interval '1 minute',1000000
      from generate_series(1,170) i;
    insert into public.review_timer_members(session_id,round_id,finished_at)
      select s.id,r.id,now() from public.review_timer_sessions s cross join public.task_review_rounds r
      where s.studio_id='${f.studioId}' and r.task_id='${f.taskId}';
    commit;`);
}

const dashboard = '[data-dashboard-ready="workload"][data-dashboard-hydrated]';
const projects = '[data-instaload-ready="projects"][data-instaload-entrance="ready"] [data-project-list]';
const statistics = '[data-instaload-ready="credits"][data-instaload-entrance="ready"]';

// Sample the first visible frame in Chromium. Locator retries back off by
// hundreds of milliseconds, which would quantize the measured latency.
async function readyFrame(page: Page, selector: string) {
  const frame = await page.waitForFunction(selector => {
    const node = document.querySelector(selector);
    return node?.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && performance.now();
  }, selector, { polling: "raf", timeout: 15_000 });
  try { return await frame.jsonValue(); } finally { await frame.dispose(); }
}

async function open(page: Page, path: string, selector: string) {
  const response = await page.goto(path, { waitUntil: "commit" });
  expect(response?.ok()).toBe(true);
  const ready = await readyFrame(page, selector);
  if (!ready) throw new Error("Missing content");
  return page.evaluate(ready => {
    const [nav] = performance.getEntriesByType("navigation");
    if (!(nav instanceof PerformanceNavigationTiming)) throw new Error("Missing navigation timing");
    const js = performance.getEntriesByType("resource")
      .filter(r => r instanceof PerformanceResourceTiming && r.name.includes(".js"))
      .reduce((sum, r) => sum + (r instanceof PerformanceResourceTiming ? r.transferSize : 0), 0);
    return { ready, ttfb: nav.responseStart, js };
  }, ready);
}

async function navigate(page: Page, path: string, selector: string, mobile: boolean) {
  if (mobile) await page.locator('[aria-controls="mobile-application-navigation"]').click();
  const link = page.locator(`${mobile ? "#mobile-application-navigation" : "#desktop-navigation"} nav a[href="${path}"]`);
  await link.evaluate(element => element.addEventListener("click", () => performance.mark("nav-click"), { once: true }));
  await link.click();
  const ready = await readyFrame(page, selector);
  if (!ready) throw new Error("Missing navigation target");
  return page.evaluate(end => performance.measure("navigation", { start: "nav-click", end }).duration, ready);
}

test("authenticated performance budgets", async ({ page, browser, baseURL }) => {
  test.setTimeout(240_000);
  const f = await createFinanceReadFixture();
  try {
    seed(f);
    const before = financeSnapshot(f.studioId);
    await signInLocalTestUser(page, f.admin);
    const storageState = await page.context().storageState();
    await page.close();
    const metrics: Record<string, number[]> = {};
    function record(key: string, value: number) {
      (metrics[key] ??= []).push(Math.round(value));
    }
    const errors: string[] = [];
    for (const mobile of [false, true]) {
      const device = mobile ? "mobile" : "desktop";
      const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 };
      for (let run = 0; run < 7; run++) {
        const context = await browser.newContext({ baseURL, storageState, viewport, isMobile: mobile, hasTouch: mobile, serviceWorkers: "block" });
        try {
          const tab = await context.newPage();
          let speculative = 0;
          tab.on("request", request => {
            if (request.headers()["next-router-prefetch"]) speculative++;
          });
          await tab.addInitScript(() => {
            new PerformanceObserver(list => {
              for (const entry of list.getEntries()) performance.measure("busy", { start: entry.startTime, duration: entry.duration });
            }).observe({ type: "longtask", buffered: true });
          });
          tab.on("pageerror", error => errors.push(error.message));
          const cold = await open(tab, "/dashboard", dashboard);
          record(device + ".dashboard", cold.ready);
          record(device + ".ttfb", cold.ttfb);
          record(device + ".jsBytes", cold.js);
          record(device + ".projects", await navigate(tab, "/projects", projects, mobile));
          await expect(tab.locator("[data-project-list] li:visible")).toHaveCount(60);
          record(device + ".statistics", await navigate(tab, "/statistics", statistics, mobile));
          record(device + ".return", await navigate(tab, "/projects", projects, mobile));
          record(device + ".prefetches", speculative);
          record(device + ".blockingMs", await tab.evaluate(() =>
            performance.getEntriesByName("busy").reduce((sum, entry) => sum + entry.duration - 50, 0)));
          record(device + ".warmDashboard", (await open(tab, "/dashboard", dashboard)).ready);
          if (!mobile) {
            record("statistics.document", (await open(tab, "/statistics?period=3", statistics)).ready);
            record("tasks.document", (await open(tab, "/my-tasks", "[data-inbox-row]")).ready);
            const search = tab.locator('[data-task-results] input[type="search"]');
            await search.evaluate(el => el.addEventListener("input", () => performance.mark("filter"), { once: true }));
            await search.fill("Bench task 149");
            const filtered = await tab.waitForFunction(() => {
              const rows = document.querySelectorAll("[data-inbox-row]");
              return rows.length === 1 && rows[0].checkVisibility() && rows[0].textContent?.includes("Bench task 149")
                && performance.measure("filtered", "filter").duration;
            }, undefined, { polling: "raf", timeout: 15_000 });
            try {
              const duration = await filtered.jsonValue();
              if (typeof duration !== "number") throw new Error("Missing filter timing");
              record("tasks.filter", duration);
            } finally { await filtered.dispose(); }
            record("calendar.document", (await open(tab, "/calendar?view=month", "[data-calendar-workspace]:not([data-calendar-loading]) .calendar-month-day")).ready);
            const finance = await measureFinanceOverview(tab, "/finance");
            expect([finance.cash.outcome, finance.economics.outcome]).toEqual(["ready", "ready"]);
            record("finance.both", Math.max(finance.cash.durationMs, finance.economics.durationMs));
            for (let i = 0; i < 4; i++) {
              const start = performance.now();
              const response = await tab.request.get("/api/review-timers");
              const json = await response.json();
              record("timer.api", performance.now() - start);
              expect(response.ok()).toBe(true);
              const snapshot = reviewTimerSnapshotSchema.parse(json);
              expect(snapshot.userId).toBe(f.admin.id);
              expect(snapshot.sessions.length).toBe(170);
              expect(snapshot.sessions.reduce((n, s) => n + s.members.length, 0)).toBe(2040);
            }
          }
        } finally { await context.close(); }
      }
    }
    expect(errors).toEqual([]);
    expect(financeSnapshot(f.studioId)).toBe(before);
    const summary = Object.fromEntries(Object.entries(metrics).map(([key, samples]) => {
      const sorted = [...samples].sort((a, b) => a - b);
      const percentile = (p: number) => sorted[Math.ceil(p * sorted.length) - 1];
      return [key, { samples, p50: percentile(.5), p95: samples.length >= 20 ? percentile(.95) : undefined }];
    }));
    console.log("PERFORMANCE", JSON.stringify(summary));
    await test.info().attach("measurements", { body: JSON.stringify(summary, null, 2), contentType: "application/json" });
    for (const [key, limit] of Object.entries(medianLimits)) {
      expect.soft(summary[key].p50, key + " p50").toBeLessThanOrEqual(limit);
    }
    expect.soft(summary["timer.api"].p95, "timer.api p95").toBeLessThanOrEqual(100);
  } finally { await f.dispose(); }
});
