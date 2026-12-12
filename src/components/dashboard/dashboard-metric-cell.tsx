"use client";

import Link from "next/link";
import { ArrowUpRight, UsersRound } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useLayoutEffect, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useInterfaceVersion } from "@/components/layout/interface-preference";
import { UserAvatar } from "@/components/ui/user-avatar";
import type { DashboardMetric } from "@/lib/dashboard-presentation";

type MetricKey = DashboardMetric["labelKey"];
export type MetricBar = { id: string; label: string; value: number };

// The server has already selected the metrics available to this account.
const destinations: Partial<Record<MetricKey, string>> = {
  metricActiveProjects: "/projects",
  metricActiveLeads: "/crm/leads",
  metricExpectedInflow: "/finance",
  metricProfitLoss: "/finance",
  metricInProgress: "/my-tasks",
  metricInReview: "/my-tasks",
  metricOverdueTasks: "/my-tasks?period=overdue",
  metricCompletedMonth: "/my-tasks?state=completed",
  metricProductivity: "/leaderboard",
  metricVacationBalance: "/calendar",
  metricNextAbsence: "/calendar",
};

type MetricProps = { labelKey: MetricKey; label: string; children: ReactNode };

export function MetricAction({ labelKey, label, bars, children }: MetricProps & { bars?: MetricBar[] }) {
  const atelier = useInterfaceVersion() === "atelier";
  if (atelier && bars) {
    return <WorkloadMetric labelKey={labelKey} label={label} bars={bars}>{children}</WorkloadMetric>;
  }
  const href = destinations[labelKey];
  if (!atelier || !href) return <div className="dashboard-metric-cell" data-dashboard-arrival={labelKey}>{children}</div>;
  return <Link href={href} prefetch={false} className="dashboard-metric-cell" data-dashboard-arrival={labelKey} aria-label={label}>
    {children}<span className="dashboard-metric-action" aria-hidden><ArrowUpRight size={15} /></span>
  </Link>;
}

function WorkloadMetric({ labelKey, label, bars, children }: MetricProps & { bars: MetricBar[] }) {
  const t = useTranslations("Dashboard");
  const hintId = useId();
  const [reading, setReading] = useState<{ team: HTMLElement; index: number } | null>(null);
  const category = labelKey === "metricOverdueTasks" ? "overdue" : "in_progress";
  const categoryLabel = t(category === "overdue" ? "workloadOverdue" : "workloadInProgress");
  const selected = reading && bars[reading.index];
  const peak = bars.reduce((max, bar) => Math.max(max, bar.value), 1);

  function read(index = -1) {
    const team = document.getElementById("team-workload");
    if (team) setReading({ team, index });
  }

  useLayoutEffect(() => {
    if (!reading) return;
    const { team } = reading;
    const row = selected ? team.querySelector(`[data-dashboard-arrival="workload:${selected.id}"]`) : null;
    team.setAttribute("data-trace", category);
    row?.setAttribute("data-tracked", "");
    const clear = () => setReading(null);
    window.addEventListener("scroll", clear, true);
    window.addEventListener("resize", clear);
    return () => {
      team.removeAttribute("data-trace");
      row?.removeAttribute("data-tracked");
      window.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
    };
  }, [reading, selected, category]);

  function move(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Escape") return setReading(null);
    if (!bars.length) return;
    const current = reading?.index ?? -1;
    const last = bars.length - 1;
    switch (event.key) {
      case "Home": read(0); break;
      case "End": read(last); break;
      case "ArrowRight": read((current + 1) % bars.length); break;
      case "ArrowLeft": read(current <= 0 ? last : current - 1); break;
      default: return;
    }
    event.preventDefault();
  }

  function openWorkload(event: MouseEvent<HTMLButtonElement>) {
    const team = document.getElementById("team-workload");
    if (!team) return;
    // Touch pointers can leave a bar before the browser dispatches its click.
    const bar = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-person]") : null;
    const member = event.detail === 0 ? selected : bars[Number(bar?.dataset.person)];
    const target = member && team.querySelector<HTMLButtonElement>(
      `[data-dashboard-arrival="workload:${member.id}"] button[data-category="${category}"]`,
    );
    setReading(null);
    // Reuse the table's own category selection, filtering and expansion.
    target?.click();
    (target || team).focus({ preventScroll: true });
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off";
    const behavior = reduced ? "instant" : "smooth";
    team.scrollIntoView({ block: "start", behavior });
    if (!target) return;
    // The previously expanded row can be above this one. Wait for its height
    // to settle before positioning the new selection below the sticky header.
    requestAnimationFrame(async () => {
      const list = target.closest(".dashboard-workload-list");
      const row = target.closest("[data-workload-member]");
      if (!list || !row) return;
      const transitions = list.getAnimations({ subtree: true })
        .filter(animation => animation instanceof CSSTransition && animation.transitionProperty === "grid-template-rows");
      await Promise.allSettled(transitions.map(animation => animation.finished));
      if (document.activeElement !== target) return;
      const header = list.querySelector(".dashboard-workload-header");
      const top = list.scrollTop + row.getBoundingClientRect().top - list.getBoundingClientRect().top - (header?.clientHeight ?? 0);
      list.scrollTo({ top, behavior });
    });
  }

  const description = selected ? `${selected.label} · ${categoryLabel} · ${selected.value}` : categoryLabel;
  return <button type="button" className="dashboard-metric-cell" data-dashboard-arrival={labelKey} aria-controls="team-workload"
    aria-label={`${label}. ${t("teamWorkload")}. ${t("metricChartInstructions")}`} aria-describedby={reading ? hintId : undefined}
    aria-keyshortcuts="ArrowLeft ArrowRight Home End" onClick={openWorkload} onKeyDown={move}
    onFocus={event => { if (event.target.matches(":focus-visible") && !selected) read(); }} onBlur={() => setReading(null)}
    onPointerEnter={() => read()} onPointerLeave={() => setReading(null)}>
    {children}
    <UsersRound className="dashboard-metric-people" size={16} aria-hidden />
    <span className="dashboard-metric-bars" aria-hidden onPointerLeave={() => read()}>
      {bars.map((bar, index) => <span key={bar.id} data-person={index} data-selected={reading?.index === index || undefined}
        onPointerEnter={() => read(index)}><i style={{ height: `${bar.value / peak * 100}%` }} /></span>)}
    </span>
    {reading && <>
      <span id={hintId} className="dashboard-metric-chart-label" role="tooltip">{description}</span>
      {createPortal(<span className="dashboard-trace" aria-hidden>
        {selected && <><UserAvatar name={selected.label} size="boardCard" decorative /><b>{selected.label}</b></>}
        <span>{categoryLabel}{selected && ` · ${selected.value}`}</span>
      </span>, reading.team)}
    </>}
  </button>;
}
