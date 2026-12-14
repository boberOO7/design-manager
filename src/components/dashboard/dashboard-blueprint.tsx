import { useTranslations } from "next-intl";
import { DashboardSection, MetricPanel } from "./dashboard-patterns";
import type { DashboardMetric } from "@/lib/dashboard-presentation";
import { DashboardPlaceholderRows } from "./dashboard-placeholder-rows";
import { DashboardGrid } from "./dashboard-grid";
import { WorkloadHeader } from "./team-workload";

export function MetricBlueprint({ labelKey }: { labelKey: DashboardMetric["labelKey"] }) {
  const t = useTranslations("Dashboard");
  return <div aria-busy="true" className="dashboard-metric-cell dashboard-blueprint">
    <p className="text-xs font-medium leading-4 text-[var(--ui-text-muted)]">{t(labelKey)}</p>
    <div aria-hidden="true" className="mt-auto flex h-9 items-end gap-1.5 pt-2"><span className="blueprint-mark h-5 w-8" /><span className="blueprint-mark h-5 w-5" /></div>
  </div>;
}

export function BlueprintRows(props: Omit<Parameters<typeof DashboardPlaceholderRows>[0], "header">) {
  return <DashboardPlaceholderRows {...props} header={props.kind === "workload" && <WorkloadHeader />} />;
}

export function DashboardBlueprint({ employee = false }: { employee?: boolean }) {
  const t = useTranslations("Dashboard");
  const common = useTranslations("Common");
  const metrics: DashboardMetric["labelKey"][] = employee
    ? ["metricInProgress", "metricInReview", "metricOverdueTasks", "metricCompletedMonth", "metricProductivity", "metricVacationBalance"]
    : ["metricActiveProjects", "metricOpenTasks", "metricOverdueTasks", "metricActiveLeads", "metricExpectedInflow", "metricProfitLoss"];
  const cells = metrics.map(labelKey => <MetricBlueprint key={labelKey} labelKey={labelKey} />);
  return <div className="space-y-5" data-dashboard-shell="blueprint">
    <p role="status" className="sr-only">{common("loading")}</p>
    <section className="space-y-3"><h1 className="text-2xl font-semibold tracking-tight text-[var(--ui-text)]">{t("title")}</h1><MetricPanel>
      {employee ? cells : <>
        <div className="contents dashboard-counts">{cells.slice(0, 4)}</div>
        <div className="contents dashboard-finance-metrics [&>*:last-child]:border-r-0">{cells.slice(4)}</div>
      </>}
    </MetricPanel></section>
    <DashboardGrid employee={employee}
      attention={<DashboardSection className="dashboard-attention" title={t("needsAttention")}><BlueprintRows kind="attention" rows={6} /></DashboardSection>}
      work={<DashboardSection className={employee ? undefined : "dashboard-workload"} flushContent={!employee} title={t(employee ? "myWork" : "teamWorkload")}><BlueprintRows kind={employee ? "tasks" : "workload"} rows={employee ? 3 : 10} /></DashboardSection>}
      upcoming={<DashboardSection className="dashboard-upcoming" title={t("upcoming")}><BlueprintRows rows={6} /></DashboardSection>}
      projects={<DashboardSection className="dashboard-projects" title={t(employee ? "currentProjects" : "attentionProjects")} description={t(employee ? "projectsDescription" : "attentionProjectsDescription")}><BlueprintRows kind="projects" rows={6} /></DashboardSection>}
    >
      {!employee ? <DashboardSection title={t("myTasks")} description={t("myTasksDescription")}><BlueprintRows kind="tasks" rows={5} /></DashboardSection> : null}
    </DashboardGrid>
  </div>;
}
