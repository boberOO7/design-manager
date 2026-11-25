import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { expect, it, vi } from "vitest";
import en from "../../../messages/en.json";
import { buildProjectProfitability } from "@/lib/finance-profitability";
import { laborDataSchema } from "@/lib/finance-labor";
import { parseManagementFilters } from "@/lib/finance-management";
import { ProjectReportComparison } from "./project-report-comparison";

const route = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(route.query) }));

const projectId = "10000000-0000-4000-8000-000000000001";
const from = "2026-11-01", to = "2026-11-13";
const rows = buildProjectProfitability({
  projects: [{ id: projectId, name: "Project with incomplete costs", startsOn: "2026-10-01" }],
  entries: [], projectRows: [
    { id: "recorded", source_entry_id: "recorded", allocation_id: null, project_id: projectId, classification: "direct_cost", recognized_on: "2026-11-05", display_amount: "123456789.12" },
    { id: "earlier", source_entry_id: "earlier", allocation_id: null, project_id: projectId, classification: "direct_cost", recognized_on: "2026-10-05", display_amount: "10.00" },
  ],
  calculated: [{ id: "pending", sourceId: "pending", project_id: projectId, classification: "labor", recognized_on: "2026-11-06", display_amount: "1.25", href: "/finance/reports#labor", label: "Payroll", incomplete: true, unresolved: null }],
  labor: laborDataSchema.parse({ sources: [], pools: [], allocations: [] }), coverage: [],
  reporting: { receipts: [], events: [], estimates: [], contracts: [], matched: [], costStates: [], cashHistory: [] },
  cash: [], from, to, start: from, today: to, currency: "USD", digits: 2, baseDigits: 2,
  rates: new Map(), referenceRates: new Map(),
});

function render(metric: string, scope: "period" | "lifetime") {
  route.query = new URLSearchParams({ mobileMetric: metric, mobileScope: scope }).toString();
  return renderToStaticMarkup(<NextIntlClientProvider locale="en" timeZone="Europe/Kyiv" messages={en}>
    <ProjectReportComparison data={{ projectProfitability: rows, currency: { code: "USD", minor_units: 2 }, displayCurrency: "USD", filters: parseManagementFilters({ from, to, report: "projects" }, to) }} />
  </NextIntlClientProvider>);
}

it.each([
  ["result", "period", "-123,456,789.12 USD"],
  ["result", "lifetime", "-123,456,799.12 USD"],
  ["recognizedResult", "period", "-123,456,789.12 USD"],
  ["pendingResult", "period", "-1.25 USD"],
  ["combinedResult", "period", "-123,456,790.37 USD"],
  ["margin", "period", "—"],
] as const)("preserves %s / %s including negative, large and unknown values", (metric, scope, expected) => {
  const html = render(metric, scope);
  const value = html.match(/data-project-comparison-value="true"[^>]*>(.*?)<\/span>/)?.[1];
  expect(value).toBe(expected);
  expect(html).toContain(en.Finance.profitability.incompleteCosts);
  expect(html).toContain(`project=${projectId}&amp;from=${from}&amp;to=${to}&amp;mobileMetric=${metric}&amp;mobileScope=${scope}`);
});
