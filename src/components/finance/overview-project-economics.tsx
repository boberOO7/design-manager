"use client";

import { useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ArrowUpRight, CircleHelp, Clock } from "lucide-react";
import { canChartFinanceAmount, formatFinanceAmount, formatFinanceDecimal } from "@/lib/finance";
import type { OverviewEconomicsScope } from "@/lib/finance-overview-economics";
import type { getFinanceOverviewProjectEconomics } from "@/data/queries/finance-overview-economics";
import { formatStatisticsDuration } from "@/lib/statistics";
import { StatisticsMotion } from "@/components/statistics/statistics-motion";
import { AnimatedDisclosure } from "@/components/ui/animated-form-content";
import { Panel } from "@/components/ui/panel";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Tooltip } from "@/components/ui/tooltip";
import { OverviewDetail } from "./overview-detail";
import { cashOutColor } from "./overview-cash-chart";
import { formatDateOnly } from "@/lib/utils";

type EconomicsData = NonNullable<Awaited<ReturnType<typeof getFinanceOverviewProjectEconomics>>>;
type EconomicsProject = EconomicsData["projects"][number];
const scopes: OverviewEconomicsScope[] = ["all", "active", "completed"];
const projectHref = (id: string) => `/projects/${id}?view=finance&financeTab=result`;
const link = "rounded transition-colors duration-[180ms] hover:text-[var(--ui-text)] focus-visible:outline-2 focus-visible:outline-[var(--ui-focus)] motion-reduce:transition-none";

const series = (project: EconomicsProject) => [
  { key: "contract", value: project.contract, color: "var(--ui-info-accent)" },
  { key: "knownCosts", value: project.knownCosts ?? "0", color: cashOutColor },
] as const;

function EconomicsPreview({ project, currency, money, percent }: {
  project: EconomicsProject;
  currency: string;
  money: (value: string | null) => string;
  percent: (value: string | null) => string;
}) {
  const t = useTranslations("Finance.overview.economics");
  const breakdown = ([
    ["costs", project.costs],
    ["recordedCosts", project.recordedCosts],
    ["provisionalCosts", project.provisionalCosts],
    ["historicalCostsCompact", project.historicalCosts],
    ["pendingExpenseCostsCompact", project.pendingExpenseCosts],
  ] as const).filter(([, amount]) => amount !== null);

  return <div data-testid="economics-tooltip">
    <div className="flex items-start justify-between gap-3 px-3.5 py-3">
      <p className="min-w-0 break-words text-sm font-semibold leading-snug">{project.name}</p>
      <span className="shrink-0 text-xs text-[var(--ui-text-secondary)]">{currency}</span>
    </div>
    <dl className="grid grid-cols-2 divide-x divide-[var(--ui-border)] border-y border-[var(--ui-border)] bg-[var(--ui-surface-subtle)]">
      {series(project).map(({ key, value, color }) => <div key={key} className="min-w-0 px-3.5 py-2.5">
        <dt className="flex items-baseline gap-1.5 text-xs leading-tight text-[var(--ui-text-secondary)]">
          <span aria-hidden="true" className="size-1.5 shrink-0 self-center rounded-full" style={{ background: color }}/>{t(key)}
        </dt>
        <dd className="mt-1 text-base font-semibold leading-tight tabular-nums [overflow-wrap:anywhere]">
          {money(key === "knownCosts" ? project.knownCosts : value)}
        </dd>
      </div>)}
    </dl>
    {breakdown.length > 0 ? <dl aria-label={t("costBreakdown")} className="space-y-1.5 px-3.5 py-2.5 text-xs leading-snug">
      {breakdown.map(([key, amount]) => <div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,auto)] gap-3">
        <dt className="text-[var(--ui-text-secondary)]">{t(key)}</dt>
        <dd className="max-w-28 text-right font-medium tabular-nums [overflow-wrap:anywhere]">{money(amount)}</dd>
      </div>)}
    </dl> : null}
    <div className={`${breakdown.length > 0 ? "border-t border-[var(--ui-border)] " : ""}px-3.5 py-2.5`}>
      {project.margin !== null ? <dl className="grid grid-cols-2 gap-3 text-xs leading-tight">
        <div className="min-w-0"><dt className="text-[var(--ui-text-secondary)]">{t("contribution")}</dt><dd className="mt-1 font-semibold tabular-nums [overflow-wrap:anywhere]">{money(project.contribution)}</dd></div>
        <div className="min-w-0"><dt className="text-[var(--ui-text-secondary)]">{t("margin")}</dt><dd className="mt-1 font-semibold tabular-nums [overflow-wrap:anywhere]">{percent(project.margin)}</dd></div>
      </dl> : <p className="flex items-center gap-1.5 text-xs text-[var(--ui-text-secondary)]"><CircleHelp aria-hidden="true" className="size-3.5 shrink-0"/>{t("marginPending")}</p>}
    </div>
  </div>;
}

export function OverviewProjectEconomics({ data }: { data: EconomicsData }) {
  const t = useTranslations("Finance.overview.economics"), historical = useTranslations("Finance.historicalLabor"), locale = useLocale();
  const money = (value: string | null) => value === null ? "—" : formatFinanceAmount(value, data.currency, locale, "decimal");
  const percent = (value: string | null) => value === null ? "—" : `${formatFinanceDecimal(value, locale, { maximumFractionDigits: 1 })}%`;
  const [scope, setScope] = useState<OverviewEconomicsScope>("all");
  const summaryData = scope === "all" ? data : data.scopes[scope];
  const points = scope === "all" ? data.projects : data.projects.filter(project => scope === "completed" ? project.completed : project.status === "active");
  const chartable = (value: string | null): value is string => value !== null && canChartFinanceAmount(value, data.currency.minor_units);
  const values = points.flatMap(project => series(project).flatMap(item => chartable(item.value) ? [Number(item.value)] : []));
  const min = Math.min(0, ...values), max = Math.max(1, ...values);
  const metrics = [
    { key: "averageContract", value: money(summaryData.averageContract), unit: data.currency.code, count: summaryData.counts.priced },
    { key: "averageMargin", value: percent(summaryData.averageMargin), unit: null, count: summaryData.counts.costed },
    { key: "contractPerArea", value: money(summaryData.contractPerArea), unit: `${data.currency.code}/${t("squareMetre")}`, count: summaryData.counts.withArea },
    { key: "contributionPerArea", value: money(summaryData.contributionPerArea), unit: `${data.currency.code}/${t("squareMetre")}`, count: summaryData.counts.costedWithArea },
  ];
  const ranked = summaryData.highlights;
  const highlights = [
    ...(ranked.mostExpensive ? ["mostExpensive"] as const : []),
    ...(ranked.leastExpensive?.id !== ranked.mostExpensive?.id ? ["leastExpensive"] as const : []),
    ...(ranked.highestMargin ? ["highestMargin"] as const : []),
    ...(ranked.lowestMargin && ranked.lowestMargin.id !== ranked.highestMargin?.id ? ["lowestMargin"] as const : []),
  ] as const;
  const trackedTime = (minutes: number) => t("trackedTime", { duration: formatStatisticsDuration(minutes / 60) });
  const summary = (project: typeof points[number]) => `${project.name} · ${series(project).map(item => `${t(item.key)}: ${money(item.value)}`).join(" · ")} · ${t("margin")}: ${percent(project.margin)}${project.costsIncomplete ? ` · ${t("incompleteShort")}` : ""}${project.trackedMinutes ? ` · ${trackedTime(project.trackedMinutes)}` : ""}`;
  return <section aria-labelledby="overview-economics-heading" data-testid="overview-economics" className="min-w-0">
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div className="flex items-center gap-1"><h2 id="overview-economics-heading" className="text-lg font-semibold">{t("title")}</h2><OverviewDetail info title={t("title")}><div className="space-y-2 text-xs leading-5 text-[var(--ui-text-secondary)]"><p>{t("basisHelp")}</p><p>{t("costHelp")}</p><p>{t("fxHelp", { date: formatDateOnly(data.asOf, locale) })}</p></div></OverviewDetail></div><SegmentedControl ariaLabel={t("scopeLabel")} items={scopes.map(value => ({ value, label: t(`scopes.${value}`) }))} value={scope} onValueChange={setScope} itemClassName="min-h-11 px-2 text-xs sm:min-h-9 sm:px-3"/></div>
    <StatisticsMotion section="overview" period="all">
      <Panel data-statistics-reveal="0" className="min-w-0">
        <dl className="grid grid-cols-2 divide-x divide-[var(--ui-border)] border-b border-[var(--ui-border)] lg:grid-cols-4">{metrics.map(metric => <div key={metric.key} className="min-w-0 p-4 odd:border-b even:border-b lg:border-b-0 xl:p-5 border-[var(--ui-border)]">
          <dt className="flex min-h-9 items-center justify-between gap-1 text-xs font-medium text-[var(--ui-text-secondary)]"><span>{t(metric.key)}</span><OverviewDetail info title={t(metric.key)}><p className="text-xs leading-5 text-[var(--ui-text-secondary)]">{t(`${metric.key}Help`)}</p><p className="mt-2 text-xs text-[var(--ui-text-muted)]">{t("sample", { count: metric.count })}</p></OverviewDetail></dt>
          <dd className="mt-1 flex flex-wrap items-baseline gap-x-1.5 font-semibold tracking-tight tabular-nums"><span className="break-all text-2xl">{metric.value}</span>{metric.unit ? <span className="text-xs font-normal tracking-normal text-[var(--ui-text-muted)]">{metric.unit}</span> : null}</dd>
          <p className="mt-2 text-xs text-[var(--ui-text-muted)]">{t("sample", { count: metric.count })}</p>
        </div>)}</dl>
        {points.length ? <div className="grid min-w-0 xl:grid-cols-[minmax(0,2.1fr)_minmax(19rem,1fr)]">
          <div className="min-w-0 p-5" data-testid="economics-chart">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><h3 className="text-sm font-semibold">{t("comparison")}</h3><span className="text-xs text-[var(--ui-text-muted)]">{t("sample", { count: points.length })} · {t("scope")}</span></div>
            <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--ui-text-secondary)]">{(["contract", "knownCosts"] as const).map(label => <span key={label} className="inline-flex items-center gap-2"><span aria-hidden="true" className="size-2.5 rounded-sm" style={{ background: label === "contract" ? "var(--ui-info-accent)" : cashOutColor }}/>{t(label)}</span>)}<span className="ml-auto text-[var(--ui-text-muted)]">{data.currency.code}</span></div>
            <p className="mb-4 text-xs leading-5 text-[var(--ui-text-muted)]">{t("knownCostHelp")}</p>
            <ol key={scope} className="max-h-[36rem] divide-y divide-[var(--ui-border-subtle)] overflow-y-auto [scrollbar-gutter:stable]">
              {points.map(project => <li key={project.id} className="rounded-[var(--ui-radius-control)] px-2.5 py-2.5 transition-colors duration-[180ms] hover:bg-[var(--ui-surface-subtle)] focus-within:bg-[var(--ui-surface-subtle)] motion-reduce:transition-none">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                  <Link href={projectHref(project.id)} prefetch={false} title={project.name} className={`${link} inline-flex min-w-0 items-center gap-1.5 text-sm font-semibold text-[var(--ui-text)]`}>
                    <span className="truncate">{project.name}</span>
                    <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ui-text-muted)]"/>
                  </Link>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {project.trackedMinutes > 0 ? <span title={trackedTime(project.trackedMinutes)} data-economics-worklog className="inline-flex items-center gap-1.5 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-2 py-0.5 text-[var(--ui-text)]">
                      <Clock aria-hidden="true" className="size-3.5 shrink-0 text-[var(--ui-text-secondary)]"/>
                      <span className="text-sm font-semibold tabular-nums">{formatStatisticsDuration(project.trackedMinutes / 60)}</span>
                      <span className="text-xs font-medium text-[var(--ui-text-secondary)]">{t("worklogLabel")}</span>
                    </span> : null}
                    {project.costsIncomplete ? <span className="inline-flex items-center gap-1.5 text-xs text-[var(--ui-text-secondary)]">
                      <span aria-hidden="true" className="size-1.5 rounded-full bg-[var(--ui-warning-accent)]"/>{t("incompleteShort")}
                    </span> : project.margin !== null ? <span className="text-xs font-semibold tabular-nums text-[var(--ui-text-secondary)]">{percent(project.margin)}</span> : null}
                  </div>
                </div>
                <Tooltip align="end" openOnClick interactive contentLabel={t("costBreakdown")}
                  contentClassName="w-[21rem] max-w-[min(21rem,var(--radix-tooltip-content-available-width))] whitespace-normal rounded-[var(--ui-radius-panel)] p-0"
                  content={<EconomicsPreview project={project} currency={data.currency.code} money={money} percent={percent}/>}>
                  <button type="button" data-economics-point={project.id} aria-label={summary(project)} className="block min-h-11 w-full rounded-[var(--ui-radius-control)] text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ui-focus)]">
                    {series(project).map(({ key, value, color }) => <span key={key} data-cost-kind={key} className="grid grid-cols-[minmax(0,1fr)_6rem] items-center gap-2.5 py-1 sm:grid-cols-[minmax(0,1fr)_7rem] sm:gap-3">
                      <span className="min-w-0">
                        <span className="mb-1 block text-xs leading-tight text-[var(--ui-text-secondary)]">{t(key)}</span>
                        <span aria-hidden="true" className={`relative block h-2 rounded-sm ${value === null ? "border border-dashed border-[var(--ui-border-strong)]" : "bg-[var(--ui-surface-muted)]"}`}>
                          {chartable(value) ? <span data-statistics-progress className="absolute inset-y-0 block rounded-sm" style={{ color, background: color, left: `${(Math.min(0, Number(value)) - min) / (max - min) * 100}%`, width: `${Math.abs(Number(value)) / (max - min) * 100}%` }}/> : null}
                        </span>
                      </span>
                      <span className={`text-right text-sm font-semibold tabular-nums [overflow-wrap:anywhere] ${value === null ? "text-[var(--ui-text-muted)]" : "text-[var(--ui-text)]"}`}>{money(value)}</span>
                    </span>)}
                  </button>
                </Tooltip>
                {project.historicalIssues.includes("missing_capacity") ? <p className="mt-1 text-xs leading-5 text-[var(--ui-text-secondary)]">{historical("issue.missing_capacity")}. <Link href="/finance/reports#labor" className={`${link} underline underline-offset-2`}>{t("configureLabor")}</Link></p> : null}
              </li>)}
            </ol>
            {values.length ? <div aria-hidden="true" className="mt-3 mr-[6.75rem] flex justify-between px-2.5 text-[10px] tabular-nums text-[var(--ui-text-muted)] sm:mr-[7.75rem]">{[min, (min + max) / 2, max].map((value, index) => <span key={index}>{new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value)}</span>)}</div> : null}
          </div>
          <div className="self-start border-t border-[var(--ui-border)] p-4 xl:border-t-0 xl:border-l xl:p-5" data-testid="economics-highlights">
            <div className="grid grid-cols-2 gap-x-4 gap-y-5">
              {highlights.map(key => {
                const project = ranked[key], isMargin = key === "highestMargin" || key === "lowestMargin";
                return <div key={key} className="min-w-0"><h3 className="text-xs leading-5 text-[var(--ui-text-muted)]">{t(key)}</h3>{project ? <>
                  <p className="mt-1 flex flex-wrap items-baseline gap-x-1 font-semibold tabular-nums"><span className="break-all text-lg" style={{ color: isMargin ? project.contribution?.startsWith("-") ? cashOutColor : "var(--ui-success-text)" : undefined }}>{isMargin ? percent(project.margin) : money(project.contract)}</span>{!isMargin ? <span className="text-xs font-normal text-[var(--ui-text-muted)]">{data.currency.code}</span> : null}</p>
                  <Link href={projectHref(project.id)} prefetch={false} className={`${link} mt-1 inline-flex max-w-full items-start gap-1 text-xs leading-5 text-[var(--ui-text-secondary)]`} title={project.name}><span className="min-w-0 break-words">{project.name}</span><ArrowUpRight aria-hidden="true" className="mt-1 size-3 shrink-0"/></Link>
                  {!project.completed ? <p className="mt-1 text-xs leading-5 text-[var(--ui-text-muted)]">{t("provisionalShort")}</p> : null}
                </> : <p className="mt-2 text-xs text-[var(--ui-text-muted)]">—</p>}</div>;
              })}
              {!ranked.highestMargin && !ranked.lowestMargin ? <p className="col-span-2 flex items-start gap-2 border-t border-[var(--ui-border-subtle)] pt-3 text-xs leading-5 text-[var(--ui-text-muted)]"><CircleHelp aria-hidden="true" className="mt-0.5 size-3.5 shrink-0"/>{t("marginsUnavailable")}</p> : null}
            </div>
          </div>
        </div> : <p className="flex items-center gap-2 px-5 py-6 text-sm text-[var(--ui-text-secondary)]"><CircleHelp className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true"/>{t("empty")}</p>}
        <div className="border-t border-[var(--ui-border)] px-5 py-1"><AnimatedDisclosure title={t("coverage", { known: points.filter(project => project.knownCosts !== null).length, costed: summaryData.counts.costed })} className="[&>button]:text-xs"><div className="space-y-3 pb-4 text-xs leading-5 text-[var(--ui-text-secondary)]">
          <p>{t("coverageHelp", { recognized: summaryData.coverage.recognized, recorded: summaryData.coverage.recorded, provisional: summaryData.coverage.provisional })}</p>
          <p>{t("costHelp")}</p><p>{t("directExpenseHelp")}</p><p>{t("fxHelp", { date: formatDateOnly(data.asOf, locale) })}</p>
          {summaryData.coverage.reasons.length ? <div><p className="font-medium">{t("unavailableReasons")}</p><ul className="mt-1 list-disc space-y-1 pl-4">{summaryData.coverage.reasons.map(reason => <li key={reason}>{t(`reasons.${reason}`)}</li>)}</ul></div> : null}
          {points.length ? <div className="max-h-80 overflow-auto"><table className="w-full text-left [&_th]:p-2 [&_td]:p-2"><caption className="sr-only">{t("title")}</caption><thead><tr><th>{t("project")}</th><th>{t("submittedTime")}</th><th>{t("costs")}</th><th>{t("recordedCosts")}</th><th>{t("provisionalCosts")}</th><th>{t("historicalCosts")}</th><th>{t("pendingExpenseCosts")}</th><th>{t("margin")}</th></tr></thead><tbody>{points.map(project => <tr key={project.id} className="border-t border-[var(--ui-border)]"><th className="min-w-40 font-normal"><Link href={projectHref(project.id)} prefetch={false} className={link}>{project.name}</Link>{project.reasons.length ? <p className="mt-1 text-[var(--ui-text-muted)]">{project.reasons.map(reason => t(`reasons.${reason}`)).join(" · ")}</p> : null}{project.historicalIssues.length ? <p className="mt-1 text-[var(--ui-text-muted)]">{project.historicalIssues.map(issue => historical.has(`issue.${issue}`) ? historical(`issue.${issue}`) : historical("missingInput")).join(" · ")}</p> : null}</th><td className="tabular-nums">{project.trackedMinutes ? formatStatisticsDuration(project.trackedMinutes / 60) : "—"}</td><td className="tabular-nums">{money(project.costs)}{project.missingRecognizedFx ? <span className="block">{t("partialValuation")}</span> : null}</td><td className="tabular-nums">{money(project.recordedCosts)}{project.missingRecordedFx ? <span className="block">{t("partialValuation")}</span> : null}</td><td className="tabular-nums">{money(project.provisionalCosts)}{project.provisionalIncomplete ? <span className="block">{t("partialLabor")}</span> : null}</td><td className="tabular-nums">{money(project.historicalCosts)}{project.historicalIncomplete ? <span className="block">{t("partialLabor")}</span> : null}</td><td className="tabular-nums">{money(project.pendingExpenseCosts)}{project.missingPendingExpenseFx ? <span className="block">{t("partialValuation")}</span> : null}</td><td className="tabular-nums">{percent(project.margin)}</td></tr>)}</tbody></table></div> : null}
        </div></AnimatedDisclosure></div>
      </Panel>
    </StatisticsMotion>
  </section>;
}
