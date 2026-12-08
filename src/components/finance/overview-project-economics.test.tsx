import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import en from "../../../messages/en.json";
import { OverviewProjectEconomics } from "./overview-project-economics";
import { summarizeOverviewProjectEconomics } from "@/lib/finance-overview-economics";
vi.mock("@/components/statistics/statistics-motion", () => ({ StatisticsMotion: ({ children }: { children: React.ReactNode }) => children }));

it("renders missing costs as zero with the regular bar style and exposes the missing labor schedule", () => {
  const projects = [null, "0.00", "125.00"].map((knownCosts, index) => ({
    id: `project-${index}`, name: `Project ${index}`, contract: "1000.00", costs: knownCosts, knownCosts,
    pendingExpenseCosts: null, missingPendingExpenseFx: 0, pendingExpenseIncomplete: false, recordedCosts: null, recordedCount: 0,
    provisionalCosts: null, historicalCosts: null, historicalIncomplete: index === 0, historicalIssues: index === 0 ? ["missing_capacity"] : [],
    costsIncomplete: index !== 1, missingRecognizedFx: 0, missingRecordedFx: 0, provisionalIncomplete: false,
    reasons: [], contribution: null, margin: null, area: "100", completed: false, status: "active", trackedMinutes: 0,
  }));
  const data = {
    currency: { code: "UAH", minor_units: 2 }, asOf: "2026-10-21", projects,
    ...summarizeOverviewProjectEconomics(projects, 2),
    scopes: { active: summarizeOverviewProjectEconomics(projects, 2), completed: summarizeOverviewProjectEconomics([], 2) },
  };
  const html = renderToStaticMarkup(<NextIntlClientProvider locale="en" timeZone="Europe/Kyiv" messages={en}><OverviewProjectEconomics data={data}/></NextIntlClientProvider>);
  const label = (index: number) => html.match(new RegExp(`data-economics-point="project-${index}" aria-label="([^"]+)"`))?.[1];
  expect(label(0)).toContain("Known costs: 0.00");
  expect(label(1)).toContain("Known costs: 0.00");
  expect(label(2)).toContain("Known costs: 125.00");
  expect(label(2)).toContain(en.Finance.overview.economics.incompleteShort);
  expect(label(0)).toContain(`${en.Finance.overview.economics.margin}: —`);
  expect(html).not.toContain("border-dashed");
  expect(html).toContain(en.Finance.historicalLabor.issue.missing_capacity);
  expect(html).toContain('href="/finance/reports#labor"');

  const expanded = [{ ...projects[2], id: "large", contract: "1000000000000000.00" }, ...projects, ...Array.from({ length: 4 }, (_, index) => ({
    ...projects[2], id: `tracked-${index}`, name: `Tracked ${index}`, contract: null, trackedMinutes: 95,
  }))];
  const expandedHtml = renderToStaticMarkup(<NextIntlClientProvider locale="en" timeZone="Europe/Kyiv" messages={en}>
    <OverviewProjectEconomics data={{ ...data, ...summarizeOverviewProjectEconomics(expanded, 2), projects: expanded }}/>
  </NextIntlClientProvider>);
  expect(expandedHtml).toContain('data-economics-point="tracked-3"');
  expect(expandedHtml).toContain("Contract value: —");
  expect(expandedHtml).toContain("1:35 in Worklog");
  expect(expandedHtml).toContain(">Completed</button>");
  expect(expandedHtml.match(/data-economics-point="project-0"[^]*?<\/button>/)?.[0]).toContain("data-statistics-progress");
});
