import { Fragment, type ReactNode } from "react";
import { MetricAction, type MetricBar } from "./dashboard-metric-cell";
import { Panel } from "@/components/ui/panel";
import { Tooltip } from "@/components/ui/tooltip";
import { ArrowUpRight, Banknote, BriefcaseBusiness, CalendarDays, CheckCircle2, CircleAlert, Handshake, Info, ListChecks, Play, TrendingUp, ClipboardCheck, type LucideIcon } from "lucide-react";
import { cn, formatNumber } from "@/lib/utils";
import type { DashboardMetric } from "@/lib/dashboard-presentation";
import { useLocale, useTranslations } from "next-intl";

const metricToneClasses = {
  neutral: "text-[var(--ui-text)]",
  warning: "text-[var(--ui-warning-text)]",
  danger: "text-[var(--ui-danger-text)]",
} as const;

const metricIcons: Partial<Record<DashboardMetric["labelKey"], LucideIcon>> = {
  metricActiveProjects: BriefcaseBusiness,
  metricOpenTasks: ListChecks,
  metricOverdueTasks: CircleAlert,
  metricActiveLeads: Handshake,
  metricExpectedInflow: Banknote,
  metricProfitLoss: ArrowUpRight,
  metricInProgress: Play,
  metricInReview: ClipboardCheck,
  metricCompletedMonth: CheckCircle2,
  metricProductivity: TrendingUp,
  metricVacationBalance: CalendarDays,
  metricNextAbsence: CalendarDays,
};

export function MetricPanel({ children, count = 6 }: { children: ReactNode; count?: number }) {
  return <Panel className={cn("dashboard-metric-panel", count === 5 && "dashboard-metric-panel--five")}>{children}</Panel>;
}

export function MetricCell({ metric, bars }: { metric: DashboardMetric; bars?: MetricBar[] }) {
  const t = useTranslations("Dashboard");
  const locale = useLocale();
  const value = typeof metric.value === "number" ? formatNumber(metric.value, locale) : metric.value;
  const groupSeparator = new Intl.NumberFormat(locale).formatToParts(1000).find(part => part.type === "group")?.value;
  const Icon = metricIcons[metric.labelKey];
  return <MetricAction labelKey={metric.labelKey} label={`${t(metric.labelKey)} · ${value}`} bars={bars}>
    {Icon ? <Icon className="dashboard-metric-icon hidden" aria-hidden="true" /> : null}
    <p className="text-xs font-medium leading-4 text-[var(--ui-text-muted)]">{t(metric.labelKey)}</p>
    <p data-dashboard-value data-tone={metric.tone} className={cn("ui-numeric mt-auto pt-2 text-xl font-semibold tracking-tight", metricToneClasses[metric.tone])}>
      {/* Wrap at localized group separators while keeping short units and currency codes intact. */}
      {value.split(/(\s+)/).map((part, index) => index % 2 ? " " : <span key={index} data-currency={/^[A-Z]{3}$/.test(part) || undefined} className="inline-block max-w-full [overflow-wrap:anywhere]">
        {(groupSeparator ? part.split(groupSeparator) : [part]).map((group, groupIndex) => <Fragment key={groupIndex}>{groupIndex > 0 ? <>{groupSeparator}<wbr /></> : null}{group}</Fragment>)}
      </span>)}
    </p>
  </MetricAction>;
}

export function MetricStrip({ metrics }: { metrics: DashboardMetric[] }) {
  return <MetricPanel count={metrics.length}>{metrics.map(metric => <MetricCell key={metric.labelKey} metric={metric} />)}</MetricPanel>;
}

export function DashboardOverview({ metrics }: { metrics: DashboardMetric[] }) {
  const t = useTranslations("Dashboard");
  return <section className="space-y-3"><h1 className="text-2xl font-semibold tracking-tight text-[var(--ui-text)]">{t("title")}</h1><MetricStrip metrics={metrics} /></section>;
}

export function DashboardSection({ children, className, description, flushContent = false, title }: { children: ReactNode; className?: string; description?: string; flushContent?: boolean; title: string }) {
  const t = useTranslations("Dashboard");
  return <section className={cn("min-w-0", className)}>
    <OperationalSurface className={cn("p-4", flushContent && "pb-0")}>
      <div className="mb-2 flex items-center gap-1.5">
        <h2 className="min-w-0 text-sm font-semibold leading-6 tracking-wide text-[var(--ui-text-secondary)]">{title}</h2>
        {description ? <Tooltip content={description} openOnClick>
          <button type="button" aria-label={t("sectionHelp", { section: title })} className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--ui-radius-control)] text-[var(--ui-text-muted)] transition-colors duration-200 hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text-secondary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">
            <Info className="size-3.5" aria-hidden="true" />
          </button>
        </Tooltip> : null}
      </div>
      {/* Rows supply their own horizontal padding; keep them aligned with the header. */}
      <div className={cn("-mx-3", flushContent && "-mx-4")}>{children}</div>
    </OperationalSurface>
  </section>;
}

export function OperationalSurface({ children, className }: { children: ReactNode; className?: string }) {
  return <Panel className={cn("overflow-hidden", className)}>{children}</Panel>;
}
