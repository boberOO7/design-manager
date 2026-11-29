import { artifactPath } from "../helpers/local-artifacts.cjs";
import { mkdir } from "node:fs/promises";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { expect, test } from "@playwright/test";
import { MCP_APP_HTML_MIME_TYPE, registerStudioFlowApps } from "../../src/lib/studioflow-ai/apps";

const studioOrigin = "https://studio.example";

declare global {
  interface Window {
    preview: {
      calls: Array<{ name: string; arguments?: Record<string, unknown> }>;
      opened: string[];
    };
    loadStudioFlowView?: (value: string) => void;
  }
}

async function getAppView(uri: string) {
  const server = new McpServer({ name: "StudioFlow preview", version: "1.0.0" });
  registerStudioFlowApps(server, { studioflowOrigin: studioOrigin });
  const handler = createMcpHandler(() => server);
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
    fetch: (input, init) => handler.fetch(new Request(input, init)),
  });
  const client = new Client({ name: "StudioFlow preview host", version: "1.0.0" });

  try {
    await client.connect(transport);
    const resource = await client.readResource({ uri });
    const view = resource.contents[0];
    expect(view.mimeType).toBe(MCP_APP_HTML_MIME_TYPE);
    if (!("text" in view)) throw new Error("Expected an inline HTML resource");
    return view.text;
  } finally {
    await client.close();
  }
}

const projectHealthData = (overdueOpenTasks: number, hostile = false) => ({
  project: {
    id: "project-1",
    name: hostile ? '<img src=x onerror="window.compromised=true"> & Partners' : "Northstar Workspace",
    status: "in_progress",
    dueDate: "2026-12-18",
    href: studioOrigin + "/projects/project-1",
  },
  totalTasks: 12,
  overdueOpenTasks,
  taskCounts: { todo: 4, in_progress: 5, done: 3 },
  dataGaps: hostile ? ['Imported label: <script>window.compromised=true</script>'] : [],
  interpretation: "Recorded workflow only.",
});

const productivityData = (period: string, focusHours: number, hostile = false) => ({
  period,
  workLog: { design: 12.5, meetings: 4, focusHours, review: 2 },
  recordsRead: 18,
  recordsAvailable: 20,
  dataGaps: [],
  dataSource: hostile ? 'Imported note: <img src=x onerror="window.compromised=true">' : "Recorded values from StudioFlow.",
});

function hostPageFor(initial: unknown, refreshed: unknown, title: string) {
  const serialize = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");
  return hostPageTemplate.replaceAll("__APP_TITLE__", title)
    .replace("__BRIEFING_INITIAL__", serialize(initial))
    .replace("__BRIEFING_REFRESHED__", serialize(refreshed));
}

const briefingData = (overdueCount: number) => ({
  date: "2026-11-29",
  dueToday: [{
    id: "task-1",
    title: "Confirm supplier choices",
    dueDate: "2026-11-29",
    status: "in_progress",
    href: studioOrigin + "/projects/project-1?task=task-1",
  }],
  overdue: Array.from({ length: overdueCount }, (_, index) => ({
    id: "overdue-" + (index + 1),
    title: "Follow up " + (index + 1),
    dueDate: "2026-11-28",
    status: "todo",
    href: studioOrigin + "/projects/project-1?task=overdue-" + (index + 1),
  })),
  unreadNotifications: 2,
  dataGaps: [],
});

const hostPageTemplate = [
  "<!doctype html>",
  "<html lang=\"en\"><head><meta charset=\"utf-8\"><title>StudioFlow MCP Apps preview host</title></head>",
  "<body style=\"margin:0;background:#eee\">",
  "<iframe id=\"app\" title=\"__APP_TITLE__\" sandbox=\"allow-scripts\" style=\"display:block;width:100%;height:560px;border:0\"></iframe>",
  "<script>",
  "(() => {",
  " const iframe = document.getElementById('app');",
  " window.preview = { origin: '__STUDIO_ORIGIN__', calls: [], opened: [] };",
  " const send = (message) => iframe.contentWindow.postMessage(message, '*');",
  " const sendToolResult = (data) => send({ jsonrpc: '2.0', method: 'ui/notifications/tool-result', params: { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: { data, studioflowOrigin: window.preview.origin, timezone: 'Europe/Kyiv' } } });",
  " window.addEventListener('message', (event) => {",
  "  if (event.source !== iframe.contentWindow || !event.data || event.data.jsonrpc !== '2.0') return;",
  "  const message = event.data;",
  "  if (message.method === 'ui/initialize') {",
  "   send({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2026-01-26', capabilities: { serverTools: {} }, serverInfo: { name: 'StudioFlow preview host', version: '1.0.0' }, hostContext: { theme: 'light', locale: 'en', timeZone: 'Europe/Kyiv', platform: 'web' } } });",
  "  } else if (message.method === 'ui/notifications/initialized') {",
  "   send({ jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: { arguments: {} } });",
  "   sendToolResult(__BRIEFING_INITIAL__);",
  "  } else if (message.method === 'tools/call') {",
  "   window.preview.calls.push(message.params);",
  "   const result = __BRIEFING_REFRESHED__;",
  "   send({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: { data: result, studioflowOrigin: window.preview.origin, timezone: 'Europe/Kyiv' } } });",
  "   sendToolResult(result);",
  "  } else if (message.method === 'ui/open-link') {",
  "   window.preview.opened.push(message.params.url);",
  "   send({ jsonrpc: '2.0', id: message.id, result: {} });",
  "  }",
  " });",
  " window.loadStudioFlowView = (html) => { iframe.srcdoc = html; };",
  "})();",
  "</script></body></html>",
].join("").replaceAll("__STUDIO_ORIGIN__", studioOrigin);

test("daily briefing MCP App works inside a sandboxed host at desktop and mobile sizes", async ({ page }) => {
  const html = await getAppView("ui://studioflow/daily-briefing");
  await page.setContent(hostPageFor(briefingData(1), briefingData(2), "StudioFlow daily briefing"));
  await page.evaluate((document) => {
    window.loadStudioFlowView?.(document);
  }, html);

  const app = page.frameLocator("#app");
  await expect(app.getByRole("heading", { name: "Daily briefing" })).toBeVisible();
  await expect(app.getByRole("heading", { name: "Due today · 1" })).toBeVisible();
  await expect(app.getByRole("heading", { name: "Overdue · 1" })).toBeVisible();
  await expect(app.getByRole("heading", { name: "Unread notifications" }).locator("..").getByText("2")).toBeVisible();
  await expect(app.locator("img")).toHaveCount(0);

  const desktopCards = app.locator(".grid > .card");
  await expect(desktopCards).toHaveCount(3);
  const desktopWidths = await desktopCards.evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().width));
  expect(Math.min(...desktopWidths)).toBeGreaterThan(160);

  const taskLink = app.getByRole("link", { name: "Confirm supplier choices" });
  const refresh = app.getByRole("button", { name: "Refresh" });
  await refresh.focus();
  await refresh.press("Tab");
  await expect(taskLink).toBeFocused();
  await taskLink.press("Shift+Tab");
  await expect(refresh).toBeFocused();
  await expect(refresh).toBeVisible();
  await refresh.press("Enter");
  await expect(app.getByRole("heading", { name: "Overdue · 2" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.preview.calls))
    .toEqual([{ name: "daily_briefing", arguments: {} }]);

  await taskLink.click();
  await expect.poll(() => page.evaluate(() => window.preview.opened))
    .toEqual([studioOrigin + "/projects/project-1?task=task-1"]);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(app.getByRole("heading", { name: "Daily briefing" })).toBeVisible();
  const mobileState = await app.locator("body").evaluate((body) => ({
    viewport: document.documentElement.clientWidth,
    body: body.scrollWidth,
    cards: [...body.querySelectorAll(".grid > .card")].map((card) => {
      const rect = card.getBoundingClientRect();
      return { left: rect.left, right: rect.right, width: rect.width };
    }),
  }));
  expect(mobileState.body).toBeLessThanOrEqual(mobileState.viewport);
  expect(mobileState.cards).toHaveLength(3);
  expect(mobileState.cards.every((card) => card.left >= 0 && card.right <= mobileState.viewport)).toBe(true);

  const screenshotDirectory = artifactPath("studioflow-ai", "previews");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.setViewportSize({ width: 1180, height: 850 });
  await page.screenshot({ path: screenshotDirectory + "/daily-briefing-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: screenshotDirectory + "/daily-briefing-mobile.png", fullPage: true });
});

test("project health MCP App keeps hostile labels inert and works by keyboard at desktop and mobile sizes", async ({ page }) => {
  const html = await getAppView("ui://studioflow/project-health");
  await page.setContent(hostPageFor(projectHealthData(2, true), projectHealthData(3, true), "StudioFlow project health"));
  await page.evaluate((document) => {
    window.loadStudioFlowView?.(document);
  }, html);

  const app = page.frameLocator("#app");
  await expect(app.getByRole("heading", { name: '<img src=x onerror="window.compromised=true"> & Partners' })).toBeVisible();
  await expect(app.getByRole("heading", { name: "Tasks" }).locator("..").getByText("12")).toBeVisible();
  await expect(app.getByRole("heading", { name: "Overdue open tasks" }).locator("..").getByText("2")).toBeVisible();
  await expect(app.getByText("todo", { exact: true })).toBeVisible();
  await expect(app.locator("img")).toHaveCount(0);
  await app.getByText("Data coverage").click();
  await expect(app.getByText('Imported label: <script>window.compromised=true</script>')).toBeVisible();
  expect(await app.locator("body").evaluate((body) => (body as HTMLElement).innerText)).toContain("<script>");

  const desktopCards = app.locator(".grid > .card");
  await expect(desktopCards).toHaveCount(3);
  const desktopWidths = await desktopCards.evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().width));
  expect(Math.min(...desktopWidths)).toBeGreaterThan(160);

  const refresh = app.getByRole("button", { name: "Refresh" });
  await refresh.focus();
  await refresh.press("Enter");
  await expect(app.getByRole("heading", { name: "Overdue open tasks" }).locator(".." ).getByText("3")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.preview.calls))
    .toEqual([{ name: "project_health", arguments: {} }]);

  await page.setContent(hostPageFor(projectHealthData(2), projectHealthData(3), "StudioFlow project health"));
  await page.evaluate((document) => {
    window.loadStudioFlowView?.(document);
  }, html);
  const normalApp = page.frameLocator("#app");
  await expect(normalApp.getByRole("heading", { name: "Northstar Workspace" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  const mobileState = await normalApp.locator("body").evaluate((body) => ({
    viewport: document.documentElement.clientWidth,
    body: body.scrollWidth,
    cards: [...body.querySelectorAll(".grid > .card")].map((card) => {
      const rect = card.getBoundingClientRect();
      return { left: rect.left, right: rect.right };
    }),
  }));
  expect(mobileState.body).toBeLessThanOrEqual(mobileState.viewport);
  expect(mobileState.cards).toHaveLength(3);
  expect(mobileState.cards.every((card) => card.left >= 0 && card.right <= mobileState.viewport)).toBe(true);

  const screenshotDirectory = artifactPath("studioflow-ai", "previews");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.setViewportSize({ width: 1180, height: 850 });
  await page.screenshot({ path: screenshotDirectory + "/project-health-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: screenshotDirectory + "/project-health-mobile.png", fullPage: true });
});

test("productivity MCP App changes period by keyboard and fits mobile", async ({ page }) => {
  const html = await getAppView("ui://studioflow/productivity-overview");
  await page.setContent(hostPageFor(productivityData("month", 8, true), productivityData("quarter", 14, true), "StudioFlow productivity overview"));
  await page.evaluate((document) => {
    window.loadStudioFlowView?.(document);
  }, html);

  const app = page.frameLocator("#app");
  await expect(app.getByRole("heading", { name: "Productivity overview" })).toBeVisible();
  await expect(app.getByRole("heading", { name: "Time by activity" })).toBeVisible();
  await expect(app.getByText("18 of 20 records read")).toBeVisible();
  await expect(app.locator("img")).toHaveCount(0);
  expect(await app.locator("body").evaluate((body) => (body as HTMLElement).innerText)).toContain('Imported note: <img src=x onerror="window.compromised=true">');

  const period = app.getByLabel("Period");
  await period.focus();
  await period.press("ArrowDown");
  await period.press("Enter");
  await expect.poll(() => page.evaluate(() => window.preview.calls))
    .toEqual([{ name: "personal_productivity", arguments: { period: "quarter" } }]);
  await expect(app.locator("#period")).toHaveValue("quarter");

  await page.setContent(hostPageFor(productivityData("month", 8), productivityData("quarter", 14), "StudioFlow productivity overview"));
  await page.evaluate((document) => {
    window.loadStudioFlowView?.(document);
  }, html);
  const normalApp = page.frameLocator("#app");
  await expect(normalApp.getByRole("heading", { name: "Productivity overview" })).toBeVisible();

  const screenshotDirectory = artifactPath("studioflow-ai", "previews");
  await mkdir(screenshotDirectory, { recursive: true });
  await page.setViewportSize({ width: 1180, height: 850 });
  await page.screenshot({ path: screenshotDirectory + "/productivity-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileState = await normalApp.locator("body").evaluate((body) => ({
    viewport: document.documentElement.clientWidth,
    body: body.scrollWidth,
    bars: [...body.querySelectorAll(".bar")].map((bar) => {
      const rect = bar.getBoundingClientRect();
      return { left: rect.left, right: rect.right };
    }),
  }));
  expect(mobileState.body).toBeLessThanOrEqual(mobileState.viewport);
  expect(mobileState.bars.every((bar) => bar.left >= 0 && bar.right <= mobileState.viewport)).toBe(true);
  await page.screenshot({ path: screenshotDirectory + "/productivity-mobile.png", fullPage: true });
});
