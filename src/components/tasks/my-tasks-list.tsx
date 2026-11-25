"use client";

import { getStageLabel } from "@/lib/task-stages";

import Link from "next/link";
import { ChevronDown, FolderKanban, SlidersHorizontal, X } from "lucide-react";
import { useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { LifecycleDot } from "@/components/projects/project-lifecycle-dot";
import { getActiveCorrection } from "@/lib/task-corrections";
import { TaskReviewBadge } from "@/components/tasks/task-review-badge";
import { TaskDetailsDrawer } from "@/components/tasks/task-details-drawer";
import { Select, SelectItem } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import type { MyOfficeAssignment } from "@/data/queries/office-assignments";
import { getMyTasksInbox, type InboxFilters, type InboxItem } from "@/lib/my-tasks-inbox";
import { canWorkOnTaskInProject, isProjectLifecycleStatus } from "@/lib/project-lifecycle";
import { getTaskStatusBadgeStyle } from "@/lib/semantic-styles";
import { mergeProjectTask } from "@/lib/tasks";
import { formatDateOnly } from "@/lib/utils";
import type { MyTask, ProjectTask } from "@/types/tasks";
import { Tooltip } from "@/components/ui/tooltip";

const periods: InboxFilters["period"][] = ["all", "overdue", "today", "week"];
const states: InboxFilters["state"][] = ["active", "completed", "all"];
const defaultFilters: InboxFilters = { period: "all", search: "", project: "all", type: "all", state: "active" };

export function MyTasksList({ currentUserId, tasks: initialTasks, assignments, stageNames, today }: { currentUserId: string; tasks: MyTask[]; assignments: MyOfficeAssignment[]; stageNames: Record<string, string>; today: string }) {
  const t = useTranslations("Tasks");
  const status = useTranslations("Status");
  const stages = useTranslations("TaskStages");
  const office = useTranslations("OfficeAssignments");
  const common = useTranslations("Common");
  const locale = useLocale();
  const [tasks, setTasks] = useState(initialTasks);
  const [filters, setFilters] = useState<InboxFilters>(defaultFilters);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filtersMounted, setFiltersMounted] = useState(false);
  const activeFilterCount = Number(filters.project !== "all") + Number(filters.type !== "all");
  const hasActiveFilters = filters.period !== defaultFilters.period || filters.state !== defaultFilters.state || filters.search !== defaultFilters.search || activeFilterCount > 0;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [isTaskDrawerOpen, setIsTaskDrawerOpen] = useState(false);
  const isTaskDrawerOpenRef = useRef(false);
  const groups = getMyTasksInbox(tasks.map(task => ({ ...task, corrections: task.corrections?.filter(c => c.status === "closed" || c.assignee_id === currentUserId) })), assignments, filters, today);
  const projects = [...new Map(tasks.filter((task) => task.status !== "cancelled").map((task) => [task.project_id, task.project])).entries()]
    .sort((left, right) => left[1].name.localeCompare(right[1].name));
  const selectedTask = selectedTaskId ? tasks.find((task) => task.id === selectedTaskId) ?? null : null;
  const controlClass = "ui-form-control h-9 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 text-sm text-[var(--ui-text)]";

  function secondaryFilters(mobile = false) {
    return <>
      <label className={mobile ? "block min-w-0" : "contents"}>
        <span className={mobile ? "mb-1.5 block text-sm font-medium text-[var(--ui-text-secondary)]" : "sr-only"}>{t("inboxProject")}</span>
        <Select aria-label={t("inboxProject")} value={filters.project} onValueChange={(project) => setFilters((current) => ({ ...current, project }))} size={mobile ? "default" : "compact"} width={mobile ? "full" : "content"} className={mobile ? "text-sm" : "h-9 max-w-52 text-sm"}>
          <SelectItem value="all">{t("inboxAllProjects")}</SelectItem>
          {projects.map(([id, project]) => <SelectItem key={id} value={id}>{project.name}</SelectItem>)}
          {assignments.length ? <SelectItem value="office">{t("inboxOffice")}</SelectItem> : null}
        </Select>
      </label>
      <label className={mobile ? "block min-w-0" : "contents"}>
        <span className={mobile ? "mb-1.5 block text-sm font-medium text-[var(--ui-text-secondary)]" : "sr-only"}>{t("inboxType")}</span>
        <Select aria-label={t("inboxType")} value={filters.type} onValueChange={(value) => { if (value === "all" || value === "project" || value === "office") setFilters((current) => ({ ...current, type: value })); }} size={mobile ? "default" : "compact"} width={mobile ? "full" : "content"} className={mobile ? "text-sm" : "h-9 text-sm"}>
          <SelectItem value="all">{t("inboxTypes.all")}</SelectItem><SelectItem value="project">{t("inboxTypes.project")}</SelectItem><SelectItem value="office">{t("inboxTypes.office")}</SelectItem>
        </Select>
      </label>
    </>;
  }

  function openTaskDrawer(taskId: string) {
    isTaskDrawerOpenRef.current = true;
    setSelectedTaskId(taskId);
    setIsTaskDrawerOpen(true);
  }

  function closeTaskDrawer() {
    isTaskDrawerOpenRef.current = false;
    setIsTaskDrawerOpen(false);
  }

  function clearExitedTask() {
    if (!isTaskDrawerOpenRef.current) setSelectedTaskId(null);
  }

  function updateTask(updatedTask: ProjectTask) {
    setTasks((currentTasks) => mergeProjectTask(currentTasks, updatedTask));
  }

  function toggle(setter: typeof setCollapsed, id: string) {
    setter((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function rowContent(item: InboxItem) {
    const correction = item.kind === "project" ? getActiveCorrection(item.task) : null;
    const itemStatus = correction ? t(correction.status === "review" ? "correctionClientReview" : correction.status === "internal_review" ? "correctionReview" : "correctionInProgress") : item.kind === "project" ? status(item.task.status === "in_progress" ? "inProgress" : item.task.status) : office(`statuses.${item.assignment.status}`);
    const statusClass = item.kind === "project" ? getTaskStatusBadgeStyle(correction?.status ?? item.task.status).className : item.assignment.status === "done" ? "bg-[var(--ui-success-surface)] text-[var(--ui-success-text)]" : item.assignment.status === "in_progress" ? "bg-[var(--ui-info-surface)] text-[var(--ui-info-text)]" : "bg-[var(--ui-surface-muted)] text-[var(--ui-text-secondary)]";
    return <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5 text-left lg:grid lg:grid-cols-[minmax(0,1fr)_max-content_8rem_10rem]">
      <span className="min-w-0 flex-[1_1_15rem] break-words text-sm font-medium text-[var(--ui-text)]">{item.title}{item.kind === "project" ? <span className="ml-2 inline-flex"><TaskReviewBadge task={item.task} /></span> : null}</span>
      <span data-inbox-deadline className={`ui-numeric shrink-0 text-xs lg:justify-self-end ${item.overdue ? "font-semibold text-[var(--ui-danger-text)]" : item.deadline === today ? "font-medium text-[var(--ui-warning-text)]" : "text-[var(--ui-text-muted)]"}`}>
        {item.overdue ? `${t("overdue")} · ` : null}{item.deadline ? formatDateOnly(item.deadline, locale) : t("noDueDate")}
      </span>
      {item.kind === "project" ? <Tooltip content={stageNames[`${item.task.project_id}:${item.task.stage}`] ?? getStageLabel(item.task.stage, stages, item.task.stageName)}><span data-inbox-stage className="min-w-0 truncate text-xs text-[var(--ui-text-muted)]" tabIndex={0}>{stageNames[`${item.task.project_id}:${item.task.stage}`] ?? getStageLabel(item.task.stage, stages, item.task.stageName)}</span></Tooltip> : <span aria-hidden="true" className="hidden lg:block" />}
      <span data-inbox-status className={`min-w-0 w-fit max-w-full truncate rounded-full px-2 py-0.5 text-xs font-medium ${statusClass}`}>{itemStatus}</span>
    </span>;
  }

  return <>
    <div className="space-y-4">
      <div className="grid gap-2 sm:flex sm:flex-wrap sm:items-center" aria-label={t("inboxFilters")}>
        <div className="flex min-w-0 gap-1 rounded-[var(--ui-radius-control)] bg-[var(--ui-surface-muted)] p-1 sm:flex-wrap" role="group" aria-label={t("inboxPeriod")}>
          {periods.map((period) => <button key={period} type="button" aria-pressed={filters.period === period} onClick={() => setFilters((current) => ({ ...current, period }))} className={`min-h-11 min-w-11 cursor-pointer whitespace-nowrap rounded-[var(--ui-radius-control)] px-2 text-sm font-medium transition-colors duration-200 sm:min-h-9 sm:min-w-0 sm:px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] ${filters.period === period ? "bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-sm" : "text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]"}`}>{t(`inboxPeriods.${period}`)}</button>)}
        </div>
        <div className="flex gap-1 rounded-[var(--ui-radius-control)] bg-[var(--ui-surface-muted)] p-1 sm:flex-wrap" role="group" aria-label={t("inboxState")}>
          {states.map((state) => <button key={state} type="button" aria-pressed={filters.state === state} onClick={() => setFilters((current) => ({ ...current, state }))} className={`min-h-11 cursor-pointer rounded-[var(--ui-radius-control)] px-3 text-sm font-medium transition-colors duration-200 sm:min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] ${filters.state === state ? "bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-sm" : "text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]"}`}>{t(`inboxStates.${state}`)}</button>)}
        </div>
        <div className="flex min-w-0 gap-2 sm:contents">
          <input type="search" aria-label={t("inboxSearch")} placeholder={t("inboxSearch")} value={filters.search} onChange={(event) => setFilters((current) => ({ ...current, search: event.target.value }))} className={`${controlClass} min-w-0 flex-1 max-sm:h-11 sm:min-w-40 sm:max-w-64`} />
          <Button type="button" variant="outline" className="h-11 shrink-0 gap-2 px-3 sm:hidden" aria-label={t("inboxFilters")} aria-haspopup="dialog" aria-expanded={filtersOpen} onClick={() => { setFiltersMounted(true); setFiltersOpen(true); }}><SlidersHorizontal className="size-4" aria-hidden="true" />{t("inboxMoreFilters")}{activeFilterCount ? <span className="ui-numeric text-xs">{activeFilterCount}</span> : null}</Button>
        </div>
        <div className="hidden sm:contents">{secondaryFilters()}</div>
        {activeFilterCount > 0 ? <div className="flex min-w-0 flex-wrap gap-x-2 gap-y-1 text-xs text-[var(--ui-text-muted)] sm:hidden" aria-live="polite">
          {filters.project !== "all" ? <span className="min-w-0 break-words">{filters.project === "office" ? t("inboxOffice") : projects.find(([id]) => id === filters.project)?.[1].name}</span> : null}
          {filters.type !== "all" ? <span>{t(`inboxTypes.${filters.type}`)}</span> : null}
        </div> : null}
      </div>
      {groups.length ? <div className="divide-y divide-[var(--ui-border)] border-y border-[var(--ui-border)] bg-[var(--ui-surface)]">
        {groups.map((group) => {
          const isCollapsed = collapsed.has(group.id);
          const isExpanded = expanded.has(group.id);
          const visible = isExpanded ? group.items : group.items.slice(0, 5);
          const more = group.items.length - visible.length;
          const name = group.id === "office" ? t("inboxOffice") : group.name;
          return <section key={group.id} aria-label={name} data-inbox-group={group.id}>
            <div className="flex min-h-11 items-center gap-2 bg-[var(--ui-surface-subtle)] px-3 sm:px-4">
              <h2 className="min-w-0 flex-1"><button type="button" aria-expanded={!isCollapsed} aria-label={t("inboxToggleGroup", { name })} onClick={() => toggle(setCollapsed, group.id)} className="flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">
                {group.status ? <LifecycleDot label={status(group.status)} status={group.status} /> : <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--ui-violet-text)]" />}
                <span className="min-w-0 truncate text-sm font-semibold text-[var(--ui-text)]">{name}</span>
                <span className="ui-numeric rounded-full bg-[var(--ui-surface-muted)] px-2 py-0.5 text-xs text-[var(--ui-text-secondary)]">{group.items.length}</span>
                <ChevronDown className={`ml-auto size-4 shrink-0 text-[var(--ui-text-muted)] transition-transform ${isCollapsed ? "-rotate-90" : ""}`} aria-hidden="true" />
              </button></h2>
              {group.id !== "office" ? <Link href={`/projects/${group.id}`} aria-label={t("goToProject")} className="flex size-9 shrink-0 items-center justify-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"><FolderKanban className="size-4" aria-hidden="true" /></Link> : null}
            </div>
            {!isCollapsed ? <div className="divide-y divide-[var(--ui-border-subtle)]">
              {visible.map((item) => <div key={`${item.kind}-${item.kind === "project" ? item.task.id : item.assignment.id}`} className="flex items-center gap-1 px-3 hover:bg-[var(--ui-surface-subtle)] focus-within:bg-[var(--ui-surface-subtle)] sm:px-4">
                {item.kind === "project" ? <><button type="button" aria-label={t("openTask", { name: item.title })} onClick={() => openTaskDrawer(item.task.id)} className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">{rowContent(item)}</button><Link href={`/projects/${item.task.project_id}?task=${item.task.id}`} aria-label={t("goToProject")} onClick={(event) => event.stopPropagation()} className="flex size-9 shrink-0 items-center justify-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"><FolderKanban className="size-4" aria-hidden="true" /></Link></> : <Link href={`/office/assignments?item=${item.assignment.id}`} className="flex min-h-11 min-w-0 flex-1 items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">{rowContent(item)}</Link>}
              </div>)}
              {more > 0 ? <button type="button" onClick={() => toggle(setExpanded, group.id)} className="min-h-10 w-full cursor-pointer px-4 text-left text-xs font-medium text-[var(--ui-action-primary)] hover:bg-[var(--ui-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">{t("inboxMore", { count: more })}</button> : isExpanded && group.items.length > 5 ? <button type="button" onClick={() => toggle(setExpanded, group.id)} className="min-h-10 w-full cursor-pointer px-4 text-left text-xs font-medium text-[var(--ui-action-primary)] hover:bg-[var(--ui-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">{t("inboxLess")}</button> : null}
            </div> : null}
          </section>;
        })}
      </div> : <p className="py-10 text-center text-sm text-[var(--ui-text-muted)]">{t("inboxEmpty")}</p>}
    </div>
    {filtersMounted ? <Drawer isOpen={filtersOpen} onClose={() => setFiltersOpen(false)} onExited={() => setFiltersMounted(false)} title={t("inboxFilters")} className="duration-200">
      <header className="flex items-center justify-between gap-2 border-b border-[var(--ui-border)] p-4">
        <h3 className="font-semibold">{t("inboxFilters")}</h3><Button type="button" variant="ghost" aria-label={common("close")} className="size-11 shrink-0 p-0" onClick={() => setFiltersOpen(false)}><X className="size-4" aria-hidden="true" /></Button>
      </header>
      <div className="grid min-h-0 content-start gap-4 overflow-y-auto p-4">{secondaryFilters(true)}</div>
      <footer className="mt-auto space-y-2 border-t border-[var(--ui-border)] p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {hasActiveFilters ? <Button type="button" variant="ghost" className="min-h-11 w-full" onClick={() => setFilters(defaultFilters)}>{t("inboxResetFilters")}</Button> : null}
        <Button type="button" className="min-h-11 w-full" onClick={() => setFiltersOpen(false)}>{common("close")}</Button>
      </footer>
    </Drawer> : null}
    {selectedTask ? <TaskDetailsDrawer key={selectedTask.id} projectStatus={isProjectLifecycleStatus(selectedTask.project.status) ? selectedTask.project.status : undefined} canManageTasks={false} currentUserId={currentUserId} isProjectReadOnly={!canWorkOnTaskInProject({ projectStatus: selectedTask.project.status, archivedAt: selectedTask.project.archived_at, stage: selectedTask.stage, stageKind: selectedTask.stageKind })} members={[]} isOpen={isTaskDrawerOpen} onClose={closeTaskDrawer} onExited={clearExitedTask} onTaskUpdated={updateTask} task={selectedTask} /> : null}
  </>;
}
