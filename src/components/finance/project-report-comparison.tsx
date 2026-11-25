"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Select, SelectItem } from "@/components/ui/select";
import { ReportDetails } from "./report-details";
import { formatFinanceAmount } from "@/lib/finance";
import type { FinanceManagementData } from "@/data/queries/finance-management";

export function ProjectReportComparison({ data }: { data: Pick<FinanceManagementData, "projectProfitability" | "currency" | "displayCurrency" | "filters"> }) {
  const t = useTranslations("Finance.profitability"), management = useTranslations("Finance.management"), locale = useLocale();
  const params = useSearchParams();
  const id = useId();
  const [metric, setMetric] = useState(params.get("mobileMetric") ?? "combinedResult");
  const [scope, setScope] = useState<"period" | "lifetime">(params.get("mobileScope") === "lifetime" ? "lifetime" : "period");
  const metrics = [
    ...(["result", "revenue", "directCost", "tripCost", "labor", "margin", "receivedGross"] as const).map(key => ({ key, label: t(key) })),
    { key: "recognizedResult", label: t("recognizedResult") },
    { key: "pendingResult", label: t("pendingResult") },
    { key: "combinedResult", label: t("combinedResult") },
  ];
  const selected = metrics.find(item => item.key === metric) ?? metrics[0];
  const money = (value: string | null) => value === null ? "—" : `${formatFinanceAmount(value, data.currency, locale, "decimal")} ${data.displayCurrency}`;
  return <section data-testid="project-report-comparison" className="space-y-3 sm:hidden" aria-label={t("compareProjects")}>
    <div className="space-y-3 rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-4">
      <div><label htmlFor={`${id}-metric`} className="mb-1.5 block text-xs font-medium text-[var(--ui-text-secondary)]">{t("compareProjects")}</label>
        <Select id={`${id}-metric`} value={selected.key} onValueChange={setMetric}>{metrics.map(item => <SelectItem key={item.key} value={item.key}>{item.label}</SelectItem>)}</Select>
      </div>
      <Select aria-label={t("comparisonScope")} value={scope} onValueChange={value => { if (value === "period" || value === "lifetime") setScope(value); }}>
        <SelectItem value="period">{t("period")}</SelectItem><SelectItem value="lifetime">{t("lifetime")}</SelectItem>
      </Select>
      <ReportDetails className="text-xs leading-5 text-[var(--ui-text-secondary)]"><p>{management("preliminaryHelp")}</p></ReportDetails>
    </div>
    <ul className="divide-y divide-[var(--ui-border)] rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)]">
      {data.projectProfitability.map(row => {
        const values = row[scope];
        const calculated = row.calculated[scope];
        const value = selected.key === "receivedGross" ? money(row.received[scope])
          : selected.key === "margin" ? values.margin === null ? "—" : `${values.margin}%`
            : selected.key === "recognizedResult" ? money(calculated.recognized.rows.length ? calculated.recognized.knownResult : null)
              : selected.key === "pendingResult" ? money(calculated.pending.rows.length ? calculated.pending.knownResult : null)
                : selected.key === "combinedResult" ? money(calculated.combined.rows.length ? calculated.combined.knownResult : null)
                  : money(selected.key === "revenue" ? values.revenue : selected.key === "directCost" ? values.directCost : selected.key === "tripCost" ? values.tripCost : selected.key === "labor" ? values.labor : values.result);
        const detailParams = new URLSearchParams({ report: "projects", project: row.projectId, from: data.filters.from, to: data.filters.to, mobileMetric: selected.key, mobileScope: scope });
        const incomplete = row.historyIncomplete || row.coverageGaps || row.laborIncomplete || row.lifetime.missingFx || row.pendingTripCount;
        return <li key={row.projectId} data-project-id={row.projectId}>
          <Link href={`/finance/reports?${detailParams}#profitability`} className="block space-y-2 p-4 transition-colors duration-200 hover:bg-[var(--ui-surface-subtle)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-focus)] motion-reduce:transition-none">
            <span className="flex items-start justify-between gap-3"><span className="min-w-0 break-words text-sm font-semibold">{row.name}</span><ArrowUpRight aria-label={t("viewReportDetails")} className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-muted)]" /></span>
            <span className="block text-xs leading-5 text-[var(--ui-text-secondary)]">{selected.label} · {t(scope)}</span>
            <span data-project-comparison-value className="block break-words text-lg font-semibold tabular-nums">{value}</span>
            <span className={`block text-xs leading-5 ${incomplete || row.earningIncomplete ? "text-[var(--ui-warning-text)]" : "text-[var(--ui-text-secondary)]"}`}>
              {t(incomplete ? "incompleteCosts" : "knownCosts")}{row.earningIncomplete ? ` · ${t("revenueNeedsReview")}` : ""}
            </span>
            {row.lifetime.missingFx ? <span className="block text-xs text-[var(--ui-warning-text)]">{t("missingFx", { count: row.lifetime.missingFx })}</span> : null}
            {row.pendingTripCount ? <span className="block text-xs text-[var(--ui-warning-text)]">{t("pendingTrips", { count: row.pendingTripCount })}</span> : null}
          </Link>
        </li>;
      })}
    </ul>
  </section>;
}
