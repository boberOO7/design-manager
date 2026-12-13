"use client";

import { getStageLabel } from "@/lib/task-stages";

import Link from "next/link";
import { ArrowDownWideNarrow, ChevronDown, Flag, FolderKanban, Layers3, RotateCcw, Search, SlidersHorizontal, X } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { LifecycleDot } from "@/components/projects/project-lifecycle-dot";
import { getActiveCorrection } from "@/lib/task-corrections";
import { TaskReviewBadge } from "@/components/tasks/task-review-badge";
import { TaskDetailsDrawer } from "@/components/tasks/task-details-drawer";
import { TaskPriorityIcon, taskPrioritySelectItem } from "@/components/tasks/task-select-presentation";
import { Select, SelectItem } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Drawer } from "@/components/ui/drawer";
import type { MyOfficeAssignment } from "@/data/queries/office-assignments";
import { getInboxPreviewCount, getMyTasksInbox, INBOX_SORT_OPTIONS, type InboxFilters, type InboxItem, type InboxSort } from "@/lib/my-tasks-inbox";
import { canWorkOnTaskInProject, isProjectLifecycleStatus } from "@/lib/project-lifecycle";
import { getPriorityBadgeStyle, getTaskStatusBadgeStyle } from "@/lib/semantic-styles";
import { isTaskPriority, mergeProjectTask } from "@/lib/tasks";
import { cn, formatDateOnly } from "@/lib/utils";
import { TASK_PRIORITY_VALUES, type MyTask, type ProjectTask } from "@/types/tasks";

const periods: InboxFilters["period"][] = ["all", "overdue", "today", "week"];
const states: InboxFilters["state"][] = ["active", "completed", "all"];
const defaultFilters: InboxFilters = { period: "all", search: "", project: "all", type: "all", state: "active", priority: "all" };
// Keep the hidden rows laid out at their natural width so they can still be measured.
const hiddenPreviewClass = "invisible h-0 overflow-hidden";

export function MyTasksList({ currentUserId, tasks: initialTasks, assignments, stageNames, today, initialFilter }: { currentUserId: string; tasks: MyTask[]; assignments: MyOfficeAssignment[]; stageNames: Record<string, string>; today: string; initialFilter?: "overdue" | "completed" }) {
  const t = useTranslations("Tasks");
  const status = useTranslations("Status");
  const priority = useTranslations("Priority");
  const stages = useTranslations("TaskStages");
  const office = useTranslations("OfficeAssignments");
  const common = useTranslations("Common");
  const locale = useLocale();
  const [tasks, setTasks] = useState(initialTasks);
  const [filters, setFilters] = useState<InboxFilters>(() => ({
    ...defaultFilters,
    period: initialFilter === "overdue" ? initialFilter : defaultFilters.period,
    state: initialFilter === "completed" ? initialFilter : defaultFilters.state,
  }));
  const [sort, setSort] = useState<InboxSort>("deadline");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filtersMounted, setFiltersMounted] = useState(false);
  const activeFilterCount = Number(filters.project !== "all") + Number(filters.type !== "all") + Number(filters.priority !== "all");
  const hasActiveFilters = filters.period !== defaultFilters.period || filters.state !== defaultFilters.state || filters.search !== defaultFilters.search || activeFilterCount > 0;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [previewCounts, setPreviewCounts] = useState(() => new Map<string, number>());
  const listRef = useRef<HTMLDivElement>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [isTaskDrawerOpen, setIsTaskDrawerOpen] = useState(false);
  const isTaskDrawerOpenRef = useRef(false);
  const groups = useMemo(() => getMyTasksInbox(tasks.map(task => ({ ...task, corrections: task.corrections?.filter(c => c.status === "closed" || c.assignee_id === currentUserId) })), assignments, filters, today, { sort, locale }), [tasks, currentUserId, assignments, filters, today, sort, locale]);
  const projects = [...new Map(tasks.filter((task) => task.status !== "cancelled").map((task) => [task.project_id, task.project])).entries()]
    .sort((left, right) => left[1].name.localeCompare(right[1].name));
  const selectedTask = selectedTaskId ? tasks.find((task) => task.id === selectedTaskId) ?? null : null;
  const controlClass = "ui-form-control h-9 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface)] px-3 text-sm text-[var(--ui-text)]";

  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const main = list.closest("main");
    const viewport = window.visualViewport;
    const sections = Array.from(list.querySelectorAll<HTMLElement>("[data-inbox-group]")).flatMap((section) => {
      const id = section.dataset.inboxGroup;
      const header = section.querySelector("[data-inbox-header]");
      const disclosure = section.querySelector("[data-inbox-disclosure]");
      if (!id || !header || !disclosure) return [];
      return [{ id, header, disclosure, rows: Array.from(section.querySelectorAll("[data-inbox-row]")) }];
    });

    function measure() {
      if (!list) return;
      const bottom = Math.min(viewport?.height ?? document.documentElement.clientHeight, main?.getBoundingClientRect().bottom ?? Infinity);
      const padding = main ? Number.parseFloat(getComputedStyle(main).paddingBottom) : 0;
      const listTop = window.scrollY + (main && list.offsetParent === main
        ? main.getBoundingClientRect().top + list.offsetTop
        : list.getBoundingClientRect().top + (main?.scrollTop ?? 0));
      const listBorders = list.offsetHeight - list.clientHeight;
      const next = new Map<string, number>();
      for (const { id, header, disclosure, rows } of sections) {
        const available = bottom - listTop - padding - listBorders - header.getBoundingClientRect().height;
        const count = getInboxPreviewCount(rows.map((row) => row.getBoundingClientRect().height), available, disclosure.getBoundingClientRect().height);
        next.set(id, count);
      }
      setPreviewCounts((current) => current.size === next.size && [...next].every(([id, count]) => current.get(id) === count) ? current : next);
    }

    const observer = new ResizeObserver(measure);
    if (main) observer.observe(main);
    if (list.previousElementSibling) observer.observe(list.previousElementSibling);
    for (const { header, disclosure, rows } of sections) {
      observer.observe(header);
      observer.observe(disclosure);
      rows.forEach((row) => observer.observe(row));
    }
    window.addEventListener("resize", measure);
    viewport?.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      viewport?.removeEventListener("resize", measure);
    };
  }, [groups, collapsed]);

  function secondaryFilters(mobile = false) {
    return <>
      <label data-atelier-filter="project" className={mobile ? "block min-w-0" : "contents"}>
        <span className={mobile ? "mb-1.5 block text-sm font-medium text-[var(--ui-text-secondary)]" : "sr-only"}>{t("inboxProject")}</span>
        {!mobile ? <FolderKanban data-atelier-filter-icon aria-hidden="true" className="hidden size-4" /> : null}
        <Select aria-label={t("inboxProject")} value={filters.project} onValueChange={(project) => setFilters((current) => ({ ...current, project }))} size={mobile ? "default" : "compact"} width={mobile ? "full" : "content"} className={mobile ? "text-sm" : "h-9 max-w-52 text-sm"}>
          <SelectItem value="all">{t("inboxAllProjects")}</SelectItem>
          {projects.map(([id, project]) => <SelectItem key={id} value={id}>{project.name}</SelectItem>)}
          {assignments.length ? <SelectItem value="office">{t("inboxOffice")}</SelectItem> : null}
        </Select>
      </label>
      <label data-atelier-filter="type" className={mobile ? "block min-w-0" : "contents"}>
        <span className={mobile ? "mb-1.5 block text-sm font-medium text-[var(--ui-text-secondary)]" : "sr-only"}>{t("inboxType")}</span>
        {!mobile ? <Layers3 data-atelier-filter-icon aria-hidden="true" className="hidden size-4" /> : null}
        <Select aria-label={t("inboxType")} value={filters.type} onValueChange={(value) => { if (value === "all" || value === "project" || value === "office") setFilters((current) => ({ ...current, type: value })); }} size={mobile ? "default" : "compact"} width={mobile ? "full" : "content"} className={mobile ? "text-sm" : "h-9 text-sm"}>
          <SelectItem value="all">{t("inboxTypes.all")}</SelectItem><SelectItem value="project">{t("inboxTypes.project")}</SelectItem><SelectItem value="office">{t("inboxTypes.office")}</SelectItem>
        </Select>
      </label>
      <label data-atelier-filter="priority" className={mobile ? "block min-w-0" : "contents"}>
        <span className={mobile ? "mb-1.5 block text-sm font-medium text-[var(--ui-text-secondary)]" : "sr-only"}>{t("priority")}</span>
        {!mobile ? <Flag data-atelier-filter-icon aria-hidden="true" className="hidden size-4" /> : null}
        <Select aria-label={t("priority")} value={filters.priority} onValueChange={(value) => { if (value === "all" || isTaskPriority(value)) setFilters((current) => ({ ...current, priority: value })); }} size={mobile ? "default" : "compact"} width={mobile ? "full" : "content"} className={mobile ? "text-sm" : "h-9 text-sm"}>
          <SelectItem value="all">{t("inboxAllPriorities")}</SelectItem>
          {TASK_PRIORITY_VALUES.map((value) => taskPrioritySelectItem(value, priority(value)))}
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
    const itemStatusCode = item.kind === "project" ? correction?.status ?? item.task.status : item.assignment.status;
    const statusClass = item.kind === "project" ? getTaskStatusBadgeStyle(correction?.status ?? item.task.status).className : item.assignment.status === "done" ? "bg-[var(--ui-success-surface)] text-[var(--ui-success-text)]" : item.assignment.status === "in_progress" ? "bg-[var(--ui-info-surface)] text-[var(--ui-info-text)]" : "bg-[var(--ui-surface-muted)] text-[var(--ui-text-secondary)]";
    return <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1.5 py-2 text-left lg:grid lg:grid-cols-[minmax(0,1fr)_9.5rem_8rem_10rem]">
      <span className="min-w-0 basis-full [overflow-wrap:anywhere]">
        <span className="text-sm font-medium text-[var(--ui-text)]">{item.title}{item.kind === "project" ? <span className="ml-2 inline-flex"><TaskReviewBadge task={item.task} className="rounded-md" /></span> : null}</span>
        {item.kind === "project" ? <span id={`inbox-stage-${item.task.id}`} data-inbox-stage className="mt-0.5 block text-xs text-[var(--ui-text-muted)]">{stageNames[`${item.task.project_id}:${item.task.stage}`] ?? getStageLabel(item.task.stage, stages, item.task.stageName)}</span> : null}
      </span>
      <span data-inbox-deadline className={`ui-numeric min-w-0 text-xs ${item.overdue ? "font-semibold text-[var(--ui-danger-text)]" : item.deadline === today ? "font-medium text-[var(--ui-warning-text)]" : "text-[var(--ui-text-muted)]"}`}>
        {item.overdue ? `${t("overdue")} · ` : null}{item.deadline ? formatDateOnly(item.deadline, locale) : t("noDueDate")}
      </span>
      <span id={item.kind === "project" ? `inbox-priority-${item.task.id}` : undefined} data-inbox-priority={item.priority} className={cn("inline-flex min-w-0 w-fit max-w-full items-center gap-1 rounded-md px-2 py-1 text-xs font-medium leading-4", getPriorityBadgeStyle(item.priority).className, "border-0")}>
        <TaskPriorityIcon priority={item.priority} /><span className="sr-only">{t("priority")} </span>{isTaskPriority(item.priority) ? priority(item.priority) : t("unknown")}
      </span>
      <span data-inbox-status={itemStatusCode} className={cn("min-w-0 w-fit max-w-full rounded-md px-2 py-1 text-xs font-medium leading-4", statusClass, "border-0")}>{itemStatus}</span>
    </span>;
  }

  return <>
    <div data-task-results className="space-y-4">
      <div data-atelier-task-filterbar data-list-toolbar className="grid gap-2 sm:flex sm:flex-wrap sm:items-center" aria-label={t("inboxFilters")}>
        <div data-atelier-filter-period className="flex min-w-0 gap-1 rounded-[var(--ui-radius-control)] bg-[var(--ui-surface-muted)] p-1 sm:flex-wrap" role="group" aria-label={t("inboxPeriod")}>
          {periods.map((period) => <button key={period} type="button" aria-pressed={filters.period === period} onClick={() => setFilters((current) => ({ ...current, period }))} className={`min-h-11 min-w-11 cursor-pointer whitespace-nowrap rounded-[var(--ui-radius-control)] px-2 text-sm font-medium transition-colors duration-200 sm:min-h-9 sm:min-w-0 sm:px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] ${filters.period === period ? "bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-sm" : "text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]"}`}>{t(`inboxPeriods.${period}`)}</button>)}
        </div>
        <div data-atelier-filter-state className="flex gap-1 rounded-[var(--ui-radius-control)] bg-[var(--ui-surface-muted)] p-1 sm:flex-wrap" role="group" aria-label={t("inboxState")}>
          {states.map((state) => <button key={state} type="button" aria-pressed={filters.state === state} onClick={() => setFilters((current) => ({ ...current, state }))} className={`min-h-11 cursor-pointer rounded-[var(--ui-radius-control)] px-3 text-sm font-medium transition-colors duration-200 sm:min-h-9 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] ${filters.state === state ? "bg-[var(--ui-surface)] text-[var(--ui-text)] shadow-sm" : "text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]"}`}>{t(`inboxStates.${state}`)}</button>)}
        </div>
        <div data-atelier-search-tools className="flex min-w-0 gap-2 sm:contents">
          <label data-atelier-search-field className="contents">
            <Search data-atelier-search-icon aria-hidden="true" className="absolute left-3 top-1/2 hidden size-4 -translate-y-1/2 text-[var(--ui-text-muted)]" />
            <input type="search" aria-label={t("inboxSearch")} placeholder={t("inboxSearch")} value={filters.search} onChange={(event) => setFilters((current) => ({ ...current, search: event.target.value }))} className={`${controlClass} min-w-0 flex-1 max-sm:h-11 sm:min-w-40 sm:max-w-64`} />
          </label>
          <Button type="button" variant="outline" className="h-11 shrink-0 gap-2 px-3 sm:hidden" aria-label={t("inboxFilters")} aria-haspopup="dialog" aria-expanded={filtersOpen} onClick={() => { setFiltersMounted(true); setFiltersOpen(true); }}><SlidersHorizontal className="size-4" aria-hidden="true" />{t("inboxMoreFilters")}{activeFilterCount ? <span className="ui-numeric text-xs">{activeFilterCount}</span> : null}</Button>
        </div>
        <div data-atelier-filter-selects className="hidden sm:contents">{secondaryFilters()}
        <button data-atelier-reset type="button" aria-label={t("inboxResetFilters")} title={t("inboxResetFilters")} onClick={() => { setFilters(defaultFilters); setSort("deadline"); }} className="hidden size-9 items-center justify-center rounded-lg text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"><RotateCcw aria-hidden="true" className="size-4" /></button></div>
        <div data-atelier-sort-wrap className="contents"><ArrowDownWideNarrow data-atelier-sort-icon aria-hidden="true" className="hidden size-4" /><Select aria-label={t("inboxSort")} value={sort} onValueChange={(value) => { const option = INBOX_SORT_OPTIONS.find((option) => option === value); if (option) setSort(option); }} width="content" className="h-11 sm:h-9">
          {INBOX_SORT_OPTIONS.map((option) => <SelectItem key={option} value={option}>{t(`inboxSortOptions.${option}`)}</SelectItem>)}
        </Select></div>
        {activeFilterCount > 0 ? <div className="flex min-w-0 flex-wrap gap-x-2 gap-y-1 text-xs text-[var(--ui-text-muted)] sm:hidden" aria-live="polite">
          {filters.project !== "all" ? <span className="min-w-0 break-words">{filters.project === "office" ? t("inboxOffice") : projects.find(([id]) => id === filters.project)?.[1].name}</span> : null}
          {filters.type !== "all" ? <span>{t(`inboxTypes.${filters.type}`)}</span> : null}
          {filters.priority !== "all" ? <span>{priority(filters.priority)}</span> : null}
        </div> : null}
      </div>
      {groups.length ? <div ref={listRef} data-inbox-list className="divide-y divide-[var(--ui-border)] border-y border-[var(--ui-border)] bg-[var(--ui-surface)]">
        {groups.map((group) => {
          const isCollapsed = collapsed.has(group.id);
          const isExpanded = expanded.has(group.id);
          const previewCount = previewCounts.get(group.id) ?? group.items.length;
          const more = group.items.length - previewCount;
          const name = group.id === "office" ? t("inboxOffice") : group.name;
          return <section key={group.id} aria-label={name} data-inbox-group={group.id}>
            <div data-inbox-header className="flex min-h-11 items-center gap-2 bg-[var(--ui-surface-subtle)] px-3 sm:px-4">
              <h2 className="min-w-0 flex-1"><button type="button" aria-expanded={!isCollapsed} aria-label={t("inboxToggleGroup", { name })} onClick={() => toggle(setCollapsed, group.id)} className="flex min-h-11 w-full min-w-0 cursor-pointer items-center gap-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">
                {group.status ? <LifecycleDot label={status(group.status)} status={group.status} /> : <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--ui-violet-text)]" />}
                <span className="min-w-0 truncate text-sm font-semibold text-[var(--ui-text)]">{name}</span>
                <span data-inbox-group-count className="ui-numeric rounded-md bg-[var(--ui-surface-muted)] px-2 py-0.5 text-xs text-[var(--ui-text-secondary)]">{group.items.length}</span>
                <ChevronDown className={`ml-auto size-4 shrink-0 text-[var(--ui-text-muted)] transition-transform ${isCollapsed ? "-rotate-90" : ""}`} aria-hidden="true" />
              </button></h2>
              {group.id !== "office" ? <Link href={`/projects/${group.id}`} aria-label={t("goToProject")} className="flex size-9 shrink-0 items-center justify-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"><FolderKanban className="size-4" aria-hidden="true" /></Link> : null}
            </div>
            {!isCollapsed ? <div>
              {group.items.map((item, index) => {
                const hidden = !isExpanded && index >= previewCount;
                return <div key={`${item.kind}-${item.kind === "project" ? item.task.id : item.assignment.id}`} className={hidden ? hiddenPreviewClass : undefined} inert={hidden}>
                  <div data-inbox-row className="flex items-center gap-1 border-t border-[var(--ui-border-subtle)] px-3 hover:bg-[var(--ui-surface-subtle)] focus-within:bg-[var(--ui-surface-subtle)] sm:px-4">
                    {item.kind === "project" ? <>
                      <button type="button" aria-label={t("openTask", { name: item.title })} aria-describedby={`inbox-stage-${item.task.id} inbox-priority-${item.task.id}`} onClick={() => openTaskDrawer(item.task.id)} className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">{rowContent(item)}</button>
                      <Link href={`/projects/${item.task.project_id}?task=${item.task.id}`} prefetch={hidden ? false : undefined} aria-label={t("goToProject")} onClick={(event) => event.stopPropagation()} className="flex size-9 shrink-0 items-center justify-center rounded-lg text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"><FolderKanban className="size-4" aria-hidden="true" /></Link>
                    </> : <Link href={`/office/assignments?item=${item.assignment.id}`} prefetch={hidden ? false : undefined} className="flex min-h-11 min-w-0 flex-1 items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] lg:pr-10">{rowContent(item)}</Link>}
                  </div>
                </div>;
              })}
              <div className={more <= 0 ? hiddenPreviewClass : undefined} inert={more <= 0}>
                <button data-inbox-disclosure type="button" aria-expanded={isExpanded} onClick={() => toggle(setExpanded, group.id)} className="block min-h-10 w-full cursor-pointer border-t border-[var(--ui-border-subtle)] px-4 text-left text-xs font-medium text-[var(--ui-action-primary)] hover:bg-[var(--ui-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">{isExpanded ? t("inboxLess") : t("inboxMore", { count: Math.max(0, more) })}</button>
              </div>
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
