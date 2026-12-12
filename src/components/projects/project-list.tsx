"use client";

import Link from "next/link";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { SortableListHeader } from "@/components/shared/sortable-list-header";
import { LifecycleDot } from "./project-lifecycle-dot";
import { useSearchParams } from "next/navigation";
import { ProjectListControls, resetProjectListFilters, updateProjectListFilters } from "./project-list-controls";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { useLocale, useTranslations } from "next-intl";
import { getPriorityBadgeStyle, getProjectHealthBadgeStyle } from "@/lib/semantic-styles";
import { filterAndSortProjects, getNextProjectListSort, getProjectListEmptyState, getProjectListFilters, hasActiveProjectListFilters, getProjectHref, getProjectProgressLabel, PROJECT_LIST_FILTER_KEYS, type PresentedProject } from "@/lib/project-list-presentation";
import { cn, formatDateOnly } from "@/lib/utils";
import { UserAvatar } from "@/components/ui/user-avatar";
import type { AccessibleProjectWithTasks } from "@/data/queries/project-progress";
import { Tooltip } from "@/components/ui/tooltip";
import { WorkDirectionIcon } from "./work-direction-icon";
import { directionName } from "@/lib/work-directions";

type ProjectItem = Pick<PresentedProject<AccessibleProjectWithTasks>, "id" | "name" | "client_name" | "status" | "priority" | "due_date" | "participants" | "directions" | "progress" | "health" | "healthReason">;

const healthKeys = { on_track: "healthOnTrack", needs_attention: "healthNeedsAttention", deadline_soon: "healthDeadlineSoon", overdue: "healthOverdue", completed: "healthCompleted" } as const;

import { projectListDesktopGridClassName } from "./project-list-layout";
const deadlineContentClassName = "justify-self-center text-center";

function useProjectListFilters() {
  const params = useSearchParams();
  return getProjectListFilters(Object.fromEntries(
    PROJECT_LIST_FILTER_KEYS.map((key) => [key, params.getAll(key).length > 1 ? params.getAll(key) : params.get(key) ?? undefined]),
  ));
}

export function ProjectListToolbar({ action, secondaryAction }: { action?: ReactNode; secondaryAction?: ReactNode }) {
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => setReady(true), []);
  return <ProjectListControls action={action} secondaryAction={secondaryAction} disabled={!ready} filters={useProjectListFilters()} />;
}

export function ProjectListResults({ loadError = false, projects }: { loadError?: boolean; projects: readonly ProjectItem[] }) {
  const t = useTranslations("Projects");
  const filters = useProjectListFilters();
  const visibleProjects = filterAndSortProjects(projects, filters);
  const emptyState = getProjectListEmptyState(filters);
  return <>
    {loadError ? <EmptyState title={t("loadTitle")} description={t("loadDescription")} className="border-[var(--ui-danger-border)] bg-[var(--ui-danger-surface)]" /> : projects.length === 0 ? <EmptyState title={t("empty")} description={t("emptyDescription")} /> : visibleProjects.length ? <ProjectList filters={filters} projects={visibleProjects} /> : <EmptyState title={t(emptyState.titleKey)} description={t("emptyFilteredDescription")} action={emptyState.canReset ? <Button variant="outline" onClick={resetProjectListFilters}>{t("resetFilters")}</Button> : undefined} />}
    {!loadError && hasActiveProjectListFilters(filters) ? <p className="text-sm text-[var(--ui-text-muted)]">{t("filteredCount", { visible: visibleProjects.length, total: projects.length })}</p> : null}
  </>;
}

export function ProjectList({ filters, projects }: { filters: ReturnType<typeof getProjectListFilters>; projects: readonly ProjectItem[] }) {
  const t = useTranslations("Projects");
  return <div data-project-list className="@container">
    <div className="@min-[70rem]:overflow-hidden @min-[70rem]:rounded-[var(--ui-radius-panel)] @min-[70rem]:border @min-[70rem]:border-[var(--ui-border)] @min-[70rem]:bg-[var(--ui-surface)]">
      <div role="group" aria-label={t("sortProjects")} className={`mb-3 hidden flex-wrap items-center gap-x-2 gap-y-1 px-1 text-left text-xs font-medium text-[var(--ui-text-muted)] sm:flex sm:gap-x-5 @min-[70rem]:mb-0 @min-[70rem]:grid ${projectListDesktopGridClassName} @min-[70rem]:gap-x-4 @min-[80rem]:gap-x-7 @min-[70rem]:border-b @min-[70rem]:border-[var(--ui-border)] @min-[70rem]:bg-[var(--ui-surface-muted)] @min-[70rem]:px-4 @min-[70rem]:py-1`}>
        <SortableProjectHeader filters={filters} label={t("project")} sort="name" />
        <span className="hidden @min-[70rem]:block">{t("participants")}</span>
        <SortableProjectHeader filters={filters} label={t("progress")} sort="progress" />
        <SortableProjectHeader className={deadlineContentClassName} filters={filters} label={t("deadline")} sort="deadline" />
        <SortableProjectHeader className="justify-self-center" filters={filters} label={t("health")} sort="health" />
      </div>
      <ul className="hidden divide-y divide-[var(--ui-border)] @min-[70rem]:block">{projects.map((project) => <ProjectDesktopRow filters={filters} key={project.id} project={project} />)}</ul>
    </div>
    <ul className="grid gap-3 sm:grid-cols-2 @min-[70rem]:hidden">{projects.map((project) => <ProjectMobileCard filters={filters} key={project.id} project={project} />)}</ul>
  </div>;
}

function SortableProjectHeader({ className = "", filters, label, sort }: { className?: string; filters: ReturnType<typeof getProjectListFilters>; label: string; sort: Exclude<ReturnType<typeof getProjectListFilters>["sort"], "operational"> }) {
  const active = filters.sort === sort;
  const next = getNextProjectListSort(filters, sort);
  return <SortableListHeader active={active} className={`max-sm:min-h-11 max-sm:min-w-11 ${className}`} direction={filters.direction} label={label} nextDirection={next.direction} onClick={() => updateProjectListFilters(next)} />;
}

function ProjectDesktopRow({ filters, project }: { filters: ReturnType<typeof getProjectListFilters>; project: ProjectItem }) { const paused = project.status === "paused"; return <li data-instaload-arrival={project.id}><Link prefetch={false} href={getProjectHref(project.id, filters)} className={`grid min-h-24 ${projectListDesktopGridClassName} items-center gap-x-4 @min-[80rem]:gap-x-7 px-4 py-3 text-left transition-colors hover:bg-[var(--ui-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ui-focus)]`}><ProjectIdentity project={project} /><ProjectParticipants participants={project.participants} /><div className="min-w-0"><ProjectProgress project={project} compact muted={paused} /></div><div className={`min-w-0 ${deadlineContentClassName}`}><ProjectDeadlines project={project} compact muted={paused} /></div><ProjectSignals centered project={project} /></Link></li>; }
function ProjectMobileCard({ filters, project }: { filters: ReturnType<typeof getProjectListFilters>; project: ProjectItem }) {
  const t = useTranslations("Projects");
  const paused = project.status === "paused";
  return <li data-instaload-arrival={project.id} className="min-w-0"><Link prefetch={false} href={getProjectHref(project.id, filters)} className="flex h-full min-h-56 flex-col rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-4 transition-colors hover:border-[var(--ui-border-strong)] hover:bg-[var(--ui-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">
    <ProjectIdentity project={project} />
    <div className="mt-3 flex min-h-10 items-start justify-between gap-3">
      <ProjectSignals project={project} />
      <span className={`shrink-0 text-xs font-medium ${paused ? "text-[var(--ui-text-muted)]" : "text-[var(--ui-text-secondary)]"}`}>{t("openProject")}</span>
    </div>
    <div className="mt-4 min-h-8"><ProjectParticipants participants={project.participants} /></div>
    <div className="mt-auto min-h-16 pt-4"><ProjectProgress project={project} compact muted={paused} /></div>
    <div className="mt-3 border-t border-[var(--ui-border-subtle)] pt-3"><ProjectDeadlines project={project} flush muted={paused} /></div>
  </Link></li>;
}
function ProjectIdentity({ project }: { project: ProjectItem }) {
  const status = useTranslations("Status"), t = useTranslations("Projects"), directions = useTranslations("ProjectWorkspace.directions");
  return <div className="min-w-0">
    <p className="flex flex-wrap items-center gap-2 break-words font-semibold text-[var(--ui-text)]"><LifecycleDot status={project.status} label={status(project.status)} />{project.name}{project.status === "paused" ? <Badge className="border border-[var(--ui-info-border)] bg-[var(--ui-info-surface)] text-[var(--ui-info-text)]" label={t("pausedBadge")} /> : null}</p>
    {project.client_name || project.directions.length > 0 ? <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
      {project.client_name ? <p className="min-w-0 break-words text-sm text-[var(--ui-text-muted)]">{project.client_name}</p> : null}
      {project.directions.length > 0 ? <span className="inline-flex flex-wrap items-center gap-1 text-[var(--ui-text-muted)]">{project.directions.map(direction => {
        const label = directionName(direction, directions);
        return <Tooltip key={direction.id} content={label}><span role="img" aria-label={label} tabIndex={0} className="inline-flex size-5 shrink-0 items-center justify-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"><WorkDirectionIcon kind={direction.kind} className="size-4" /></span></Tooltip>;
      })}</span> : null}
    </div> : null}
  </div>;
}
function ProjectParticipants({ participants }: { participants: ProjectItem["participants"] }) { const t = useTranslations("Projects"); const visibleParticipants = participants.slice(0, 5); const hiddenCount = participants.length - visibleParticipants.length; if (visibleParticipants.length === 0) return <span className="text-sm text-[var(--ui-text-subtle)]" aria-label={t("noParticipants")}>—</span>; return <div className="flex min-w-0 items-center" aria-label={t("participants")}>{visibleParticipants.map((participant, index) => <Tooltip content={participant.full_name} key={participant.id}><span className={index === 0 ? "relative shrink-0" : "relative -ml-1.5 shrink-0"} tabIndex={0}><UserAvatar className="ring-2 ring-[var(--ui-surface)]" decorative imageUrl={participant.avatar_url} name={participant.full_name} size="projectList" /></span></Tooltip>)}{hiddenCount > 0 ? <Tooltip content={t("moreParticipants", { count: hiddenCount })}><span className="-ml-1.5 inline-flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-[var(--ui-surface)] bg-[var(--ui-surface-muted)] text-[10px] font-semibold text-[var(--ui-text-secondary)]" tabIndex={0}>+{hiddenCount}</span></Tooltip> : null}</div>; }
function ProjectSignals({ centered = false, project }: { centered?: boolean; project: ProjectItem }) { const t = useTranslations("Projects"); const priority = useTranslations("Priority"); const healthLabel = t(healthKeys[project.health]); const needsAttention = project.health !== "on_track" && project.health !== "completed"; return <div className={`flex min-w-0 flex-col ${centered ? "justify-self-center items-center text-center" : "items-start text-left"}`}>{needsAttention ? <Badge className={`font-semibold ${getProjectHealthBadgeStyle(project.health).className}`} label={healthLabel} title={project.healthReason ?? healthLabel} /> : null}<PrioritySignal priority={project.priority} label={priority(project.priority)} className={needsAttention ? "mt-1.5" : ""} /></div>; }
function PrioritySignal({ className = "", label, priority }: { className?: string; label: string; priority: string }) { if (priority === "normal" || priority === "low") return <span className={`text-xs font-medium text-[var(--ui-text-muted)] ${className}`}>{label}</span>; return <Badge className={`${getPriorityBadgeStyle(priority).className} ${className}`} label={label} />; }
function ProjectProgress({ compact = false, muted = false, project }: { compact?: boolean; muted?: boolean; project: ProjectItem }) { const t = useTranslations("Projects"); const label = project.progress.eligibleTaskCount === 0 ? t("noTasks") : getProjectProgressLabel(project.progress); const markerOffset = project.progress.progressPercent === 100 ? "calc(100% - 0.375rem)" : `${project.progress.progressPercent}%`; return <div className={compact ? "min-w-0" : "mt-4"}><div className="flex items-center gap-3"><div className="relative h-3 min-w-0 flex-1" role="progressbar" aria-label={t("progressAria", { name: project.name, progress: label })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={project.progress.progressPercent}><div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full bg-[var(--ui-progress-track)]" /><div className={`absolute left-0 top-1/2 h-2 -translate-y-1/2 rounded-full ${muted ? "bg-[var(--ui-text-subtle)]" : "bg-[var(--ui-action-primary)]"}`} style={{ width: `${project.progress.progressPercent}%` }} />{project.progress.progressPercent > 0 ? <span aria-hidden="true" className={`absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--ui-surface)] shadow-[var(--ui-shadow-panel)] ${muted ? "bg-[var(--ui-text-subtle)]" : "bg-[var(--ui-action-primary)]"}`} style={{ left: markerOffset }} /> : null}</div><span className={`ui-numeric min-w-10 text-left text-sm font-semibold ${muted ? "text-[var(--ui-text-secondary)]" : "text-[var(--ui-text)]"}`}>{project.progress.progressPercent}%</span></div><div className="ui-numeric mt-2 flex flex-wrap gap-1.5 text-xs leading-4">
  <span className="whitespace-nowrap rounded-md bg-[var(--ui-success-surface)] px-2 py-1 font-semibold text-[var(--ui-success-text)]">{t("completedCount", { count: project.progress.completedTaskCount })}</span>
  <span className="whitespace-nowrap rounded-md bg-[var(--ui-info-surface)] px-2 py-1 font-semibold text-[var(--ui-info-text)]">{t("openCount", { count: project.progress.openTaskCount })}</span>
  <span className={`whitespace-nowrap rounded-md px-2 py-1 font-semibold ${project.progress.overdueTaskCount ? "bg-[var(--ui-danger-surface)] text-[var(--ui-danger-text)]" : "bg-[var(--ui-neutral-surface)] text-[var(--ui-neutral-text)]"}`}>{t("overdueCount", { count: project.progress.overdueTaskCount })}</span>
</div></div>; }
function ProjectDeadlines({ compact = false, flush = false, muted = false, project }: { compact?: boolean; flush?: boolean; muted?: boolean; project: ProjectItem }) { const t = useTranslations("Projects"); const locale = useLocale(); return <div className={`${compact ? "text-xs" : flush ? "text-sm" : "mt-4 text-sm"} ${muted ? "text-[var(--ui-text-subtle)]" : "text-[var(--ui-text-muted)]"}`}><p>{project.due_date ? t("projectDeadline", { date: formatDateOnly(project.due_date, locale) }) : "—"}</p></div>; }
function Badge({ className, label, title }: { className: string; label: string; title?: string }) { return <Tooltip content={title}><span tabIndex={title ? 0 : undefined} className={cn("inline-flex max-w-full items-center px-2 py-1 text-xs font-medium leading-4", className, "rounded-md border-0")}>{label}</span></Tooltip>; }
