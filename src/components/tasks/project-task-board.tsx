"use client";

import {
  DragDropProvider,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/react";
import * as Popover from "@radix-ui/react-popover";
import styles from "./project-task-board.module.css";
import { directionWorkspaceHeaderClass, directionWorkspaceHeadingClass } from "@/components/projects/direction-workspace-layout";
import { ProjectWorkTimeSummary } from "@/components/projects/project-work-time";
import { ArrowLeft, CalendarClock, Clock3, Columns3, Equal, Gauge, Layers, ListTodo, MessageCircle, MoreHorizontal, Pause, Play, Ruler, Scale, Check, ChevronDown, Ellipsis, FolderInput, GripVertical, Info, LoaderCircle, Plus, ShieldCheck, Signal, UserPlus, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type MouseEvent as ReactMouseEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AddTaskDialog, type AddTaskDialogHandle } from "@/components/tasks/add-task-dialog";
import { ProjectTemplateStageDialog } from "@/components/tasks/project-template-stage-dialog";
import { StageTaskEditor } from "@/components/tasks/stage-task-editor";
import { BulkTaskReviewerEditor } from "@/components/tasks/bulk-task-reviewer-editor";
import { canConfigureTaskReview, getActiveTaskReview } from "@/lib/task-reviews";
import { getActiveCorrection } from "@/lib/task-corrections";
import { TaskReviewBadge } from "@/components/tasks/task-review-badge";
import { isTaskSelectionGesture, TaskSelectionButton } from "@/components/tasks/task-selection-button";
import { TaskDetailsDrawer } from "@/components/tasks/task-details-drawer";
import { TaskPriorityIcon, taskPriorityLabel } from "@/components/tasks/task-select-presentation";
import { ActionErrorToast } from "@/components/ui/action-error-toast";
import { createTaskActionError, getTaskActionErrorCode } from "@/lib/task-action-errors";
import { UserAvatar } from "@/components/ui/user-avatar";
import type { AssignableProjectMember } from "@/data/queries/project-members";
import type { ProjectWorkTime } from "@/data/queries/project-work-time";
import type { ConfiguredProjectStage, StageSchedulePause } from "@/data/queries/project-stage-columns";
import {
  BOARD_COLUMNS,
  canMoveTask,
  canDragTaskOnBoard,
  getTaskBoardDropStatus,
  getBoardColumn,
  groupTasksByBoardColumn,
  isBoardColumnId,
  isTaskOverdue,
  mergeProjectTask,
  reconcileProjectTasks,
  setProjectTaskStatus,
  shouldOpenTaskDrawer,
  type BoardColumnId,
  type WritableTaskStatus,
} from "@/lib/tasks";
import { cn, formatDateOnly, formatDateShort, formatNumber } from "@/lib/utils";
import { getTaskStatusBadgeStyle, getTaskStatusBulkDragStyle, getTaskStatusColumnStyle, getTaskStatusCountBadgeClassName } from "@/lib/semantic-styles";
import { TASK_PRIORITY_VALUES, type ProjectTask, type TaskPriority } from "@/types/tasks";
import { getBoardTaskProgressSummary } from "@/lib/task-card-presentation";
import type { StudioChecklistTemplate } from "@/lib/studio-checklist-templates";
import { getAutomaticProjectStatus, getTaskCreationStagesForProject, isProjectLifecycleStatus, type ProjectLifecycleStatus } from "@/lib/project-lifecycle";
import { calculateProjectSummary, getTodayDateOnly, isProjectProgressStage, type ProjectProgressSummary, type ProjectStageProgressMethods, type StageProgressMethod } from "@/lib/project-progress";
import { getStageLabel, isTaskStage, type TaskStage } from "@/lib/task-stages";
import type { ProjectStageColumns } from "@/data/queries/project-stage-columns";
import { StageColumnsDialog } from "@/components/tasks/stage-columns-dialog";
import { DatePicker } from "@/components/ui/date-picker";
import { Select, SelectItem } from "@/components/ui/select";
import { TASK_MILESTONE_STATUSES, isTaskMilestoneStatus, type TaskDeadlineInput } from "@/lib/task-deadlines";
import { getBulkMoveBatch, selectTaskBoardRange, toggleTaskBoardSelection, type TaskBoardSelection } from "@/lib/task-board-selection";
import { getTaskBoardMoveColumns } from "@/lib/task-board-movement";
import type { ProjectTemplate } from "@/lib/project-templates";
import { Tooltip } from "@/components/ui/tooltip";

const COLUMN_DROP_ID_PREFIX = "task-column:";
type MobileStatusFilter = BoardColumnId | "all";
const mobileBoardQuery = "(width < 640px)";
function subscribeMobileBoard(onChange: () => void) {
  const media = window.matchMedia(mobileBoardQuery);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
}
const getMobileBoardSnapshot = () => window.matchMedia(mobileBoardQuery).matches;
const getServerMobileBoardSnapshot = () => false;
const interactiveSelector = [
  "button",
  "a",
  "input",
  "select",
  "textarea",
  "[contenteditable='true']",
  "[role]",
  "[data-no-drag]",
].join(",");

const pointerSensor = PointerSensor.configure({
  activationConstraints(event, source) {
    const constraints = PointerSensor.defaults.activationConstraints;
    return typeof constraints === "function" ? constraints(event, source) : constraints;
  },
  preventActivation(event, source) {
    if (isTaskSelectionGesture(event)) return true;
    if (!(event.target instanceof Element)) return false;
    const interactiveElement = event.target.closest(interactiveSelector);
    return interactiveElement !== null && interactiveElement !== source.element;
  },
});

const keyboardSensor = KeyboardSensor.configure({
  offset: 320,
  preventActivation: (event, source) => isTaskSelectionGesture(event) || Boolean(KeyboardSensor.defaults.preventActivation?.(event, source)),
});
const sensors = [pointerSensor, keyboardSensor];

function getTaskCardId(taskId: string) {
  return `project-task-${taskId}`;
}

type BulkDragSource = {
  columnId: BoardColumnId;
  kind: "column" | "selection";
  previewOffset?: { x: number; y: number };
  stage: TaskStage;
  taskIds: string[];
};

type TaskContextMenuState = { x: number; y: number };

function getColumnDropId(stage: TaskStage, columnId: BoardColumnId): string {
  return `${COLUMN_DROP_ID_PREFIX}${stage}:${columnId}`;
}

function getBulkPreviewOffset(event: DragStartEvent) {
  const activatorEvent = event.operation.activatorEvent;
  const sourceElement = event.operation.source?.element;
  if (!(activatorEvent instanceof MouseEvent) || !sourceElement) return undefined;
  const sourceRect = sourceElement.getBoundingClientRect();
  const handleRadius = 14;
  return {
    x: Math.round(activatorEvent.clientX - sourceRect.left - handleRadius),
    y: Math.round(activatorEvent.clientY - sourceRect.top - handleRadius),
  };
}

function formatTaskCount(count: number, locale: string) {
  if (!locale.startsWith("uk")) return `${count} ${count === 1 ? "task" : "tasks"}`;
  const pluralCategory = new Intl.PluralRules("uk").select(count);
  const noun = pluralCategory === "one" ? "задачу" : pluralCategory === "few" ? "задачі" : "задач";
  return `${count} ${noun}`;
}

function getDropTarget(id: string | number | undefined): { stage: TaskStage; columnId: BoardColumnId } | null {
  if (id === undefined) return null;
  const value = String(id);
  if (!value.startsWith(COLUMN_DROP_ID_PREFIX)) return null;
  const [stage, columnId] = value.slice(COLUMN_DROP_ID_PREFIX.length).split(":");
  return isTaskStage(stage) && isBoardColumnId(columnId)
    ? { stage, columnId }
    : null;
}

function appendTasksInOrder(tasks: ProjectTask[], taskIds: string[]): ProjectTask[] {
  const taskIdSet = new Set(taskIds);
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  return [...tasks.filter((task) => !taskIdSet.has(task.id)), ...taskIds.flatMap((taskId) => {
    const task = taskById.get(taskId);
    return task ? [task] : [];
  })];
}

function isSuccessfulTaskStatusResponse(value: unknown): value is { success: true; projectStatus: string; task: ProjectTask } {
  return typeof value === "object"
    && value !== null
    && "success" in value
    && value.success === true
    && "projectStatus" in value
    && typeof value.projectStatus === "string"
    && "task" in value
    && typeof value.task === "object"
    && value.task !== null;
}

function isSuccessfulBulkTaskStageAssignmentResponse(value: unknown): value is { success: true; tasks: ProjectTask[] } {
  return typeof value === "object"
    && value !== null
    && "success" in value
    && value.success === true
    && "tasks" in value
    && Array.isArray(value.tasks);
}

function isSuccessfulStageSchedulePauseResponse(value: unknown): value is { success: true; tasks: ProjectTask[]; pause: StageSchedulePause } {
  return isSuccessfulBulkTaskStageAssignmentResponse(value)
    && "pause" in value
    && (value.pause === null || (typeof value.pause === "object" && value.pause !== null
      && "startedOn" in value.pause && typeof value.pause.startedOn === "string"
      && "reason" in value.pause && (value.pause.reason === null || typeof value.pause.reason === "string")));
}

function isSuccessfulStageProgressMethodResponse(value: unknown): value is { success: true; progressMethod: StageProgressMethod } {
  return typeof value === "object"
    && value !== null
    && "success" in value
    && value.success === true
    && "progressMethod" in value
    && (value.progressMethod === "equal" || value.progressMethod === "area" || value.progressMethod === "weighted");
}

type BulkAssignmentScope = "unassigned" | "all";

function StageAssigneePopover({
  currentUserId,
  members,
  onAssign,
  stage,
  tasks,
}: {
  currentUserId: string;
  members: AssignableProjectMember[];
  onAssign: (assignee: AssignableProjectMember, scope: BulkAssignmentScope, taskIds: string[]) => Promise<boolean>;
  stage: TaskStage;
  tasks: ProjectTask[];
}) {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [assigneeId, setAssigneeId] = useState<string | null>(null);
  const [scope, setScope] = useState<BulkAssignmentScope>("unassigned");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isUkrainian = locale === "uk";
  const assigneeLabel = isUkrainian ? "Призначити виконавця" : "Assign assignee";
  const selectedAssignee = members.find((member) => member.id === assigneeId) ?? null;
  const eligibleTasks = tasks.filter((task) => task.status !== "cancelled" && (scope === "all" || task.assignee_id === null) && task.assignee_id !== assigneeId);
  const overwrittenCount = scope === "all" ? eligibleTasks.filter((task) => task.assignee_id !== null).length : 0;
  const filteredMembers = members.filter((member) => member.id !== currentUserId && member.full_name.toLocaleLowerCase(locale).includes(query.trim().toLocaleLowerCase(locale)));
  const currentMember = members.find((member) => member.id === currentUserId) ?? null;

  async function submit() {
    if (!selectedAssignee || eligibleTasks.length === 0 || isSubmitting) return;
    setIsSubmitting(true);
    const succeeded = await onAssign(selectedAssignee, scope, eligibleTasks.map((task) => task.id));
    setIsSubmitting(false);
    if (succeeded) {
      setOpen(false);
      setQuery("");
      setAssigneeId(null);
      setScope("unassigned");
    }
  }

  return <Popover.Root open={open} onOpenChange={(nextOpen) => { setOpen(nextOpen); if (!nextOpen) setQuery(""); }}><Tooltip content={assigneeLabel}><Popover.Trigger asChild><button type="button" onClick={(event) => event.stopPropagation()} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-surface-strong)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]" aria-label={assigneeLabel}><UserPlus className="size-4" aria-hidden="true" /></button></Popover.Trigger></Tooltip><Popover.Portal><Popover.Content align="end" sideOffset={6} onClick={(event) => event.stopPropagation()} className="z-50 w-80 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] p-3 shadow-[var(--ui-shadow-popover)]"><div className="space-y-3"><div><p className="text-sm font-semibold text-[var(--ui-text)]">{assigneeLabel}</p><p className="mt-0.5 text-xs text-[var(--ui-text-muted)]">{isUkrainian ? "Оберіть активного учасника проєкту." : "Choose an active project member."}</p></div>{currentMember ? <button type="button" onClick={() => setAssigneeId(currentMember.id)} className={cn("flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]", assigneeId === currentMember.id ? "bg-[var(--ui-surface-strong)] text-[var(--ui-text)]" : "text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-muted)]")}><UserAvatar decorative imageUrl={currentMember.avatar_url} name={currentMember.full_name} size="board" />{isUkrainian ? "Призначити мене" : "Assign me"}</button> : null}<input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={isUkrainian ? "Пошук учасника" : "Search members"} aria-label={isUkrainian ? "Пошук учасника" : "Search members"} className="ui-form-control h-9 w-full rounded-md border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] px-2.5 text-sm text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)]" /><div className="max-h-40 space-y-0.5 overflow-y-auto pr-1">{filteredMembers.map((member) => <button key={member.id} type="button" onClick={() => setAssigneeId(member.id)} className={cn("flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]", assigneeId === member.id ? "bg-[var(--ui-surface-strong)]" : "hover:bg-[var(--ui-surface-muted)]")}><UserAvatar decorative imageUrl={member.avatar_url} name={member.full_name} size="board" /><span className="min-w-0"><span className="block truncate text-sm font-medium text-[var(--ui-text)]">{member.full_name}</span><span className="block truncate text-xs text-[var(--ui-text-muted)]">{member.job_title}</span></span></button>)}{filteredMembers.length === 0 ? <p className="px-2 py-3 text-center text-xs text-[var(--ui-text-muted)]">{isUkrainian ? "Учасників не знайдено." : "No members found."}</p> : null}</div><fieldset className="space-y-1.5 border-t border-[var(--ui-border-subtle)] pt-3"><legend className="text-xs font-medium text-[var(--ui-text-secondary)]">{isUkrainian ? "Застосувати до" : "Apply to"}</legend>{(["unassigned", "all"] as const).map((value) => <label key={value} className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-1 text-sm text-[var(--ui-text-secondary)]"><input checked={scope === value} onChange={() => setScope(value)} name={`stage-assignment-scope-${stage}`} type="radio" className="mt-0.5 accent-[var(--ui-action-primary)]" /><span>{value === "unassigned" ? (isUkrainian ? "Лише задачі без виконавця" : "Only unassigned tasks") : (isUkrainian ? "Усі задачі етапу" : "All stage tasks")}</span></label>)}</fieldset>{scope === "all" && overwrittenCount > 0 ? <p className="text-xs leading-5 text-[var(--ui-warning-text)]">{isUkrainian ? `Буде змінено виконавця у ${overwrittenCount} задачах.` : `The assignee will change on ${overwrittenCount} tasks.`}</p> : null}<div className="flex items-center justify-between gap-3 border-t border-[var(--ui-border-subtle)] pt-3"><p className="text-xs text-[var(--ui-text-muted)]">{eligibleTasks.length > 0 ? (isUkrainian ? `${eligibleTasks.length} задач буде призначено` : `${eligibleTasks.length} tasks will be assigned`) : (isUkrainian ? "Немає доступних задач для цього вибору." : "No eligible tasks for this selection.")}</p><button type="button" disabled={!selectedAssignee || eligibleTasks.length === 0 || isSubmitting} onClick={() => void submit()} className="inline-flex h-9 shrink-0 items-center justify-center rounded-md bg-[var(--ui-action-primary)] px-3 text-sm font-semibold text-[var(--ui-action-primary-text)] transition-colors hover:bg-[var(--ui-action-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] disabled:cursor-not-allowed disabled:opacity-60">{isSubmitting ? (isUkrainian ? "Призначення…" : "Assigning…") : (isUkrainian ? "Призначити" : "Assign")}</button></div></div></Popover.Content></Popover.Portal></Popover.Root>;
}

function isSuccessfulBulkTaskStatusResponse(value: unknown): value is { success: true; projectStatus: string; tasks: ProjectTask[] } {
  return typeof value === "object" && value !== null && "success" in value && value.success === true
    && "projectStatus" in value && typeof value.projectStatus === "string"
    && "tasks" in value && Array.isArray(value.tasks);
}

function BulkTaskContextMenu({
  canManageTasks,
  canMoveSelection,
  canConfigureReviews,
  selectedTasks,
  onReviewers,
  enabledStatuses,
  members,
  onAssign,
  onClear,
  onClose,
  onDeadline,
  onMove,
  onPriority,
  position,
  selectedCount,
  selectedStatuses,
}: {
  canManageTasks: boolean;
  canMoveSelection: boolean;
  canConfigureReviews: boolean;
  selectedTasks: ProjectTask[];
  onReviewers: (reviewerIds: string[]) => Promise<boolean>;
  enabledStatuses: WritableTaskStatus[];
  members: AssignableProjectMember[];
  onAssign: (assignee: AssignableProjectMember) => Promise<boolean>;
  onClear: () => void;
  onClose: () => void;
  onDeadline: (deadline: TaskDeadlineInput) => Promise<boolean>;
  onMove: (status: WritableTaskStatus) => Promise<boolean>;
  onPriority: (priority: TaskPriority) => Promise<boolean>;
  position: TaskContextMenuState;
  selectedCount: number;
  selectedStatuses: Set<string>;
}) {
  const locale = useLocale();
  const statusT = useTranslations("Status");
  const priorityT = useTranslations("Priority");
  const taskT = useTranslations("Tasks");
  const isUkrainian = locale === "uk";
  const [view, setView] = useState<"actions" | "assignee" | "reviewers" | "deadline" | "priority" | "move">("actions");
  const [query, setQuery] = useState("");
  const availableDeadlineStatuses = TASK_MILESTONE_STATUSES.filter((status) => enabledStatuses.includes(status));
  const [deadlineStatus, setDeadlineStatus] = useState<TaskDeadlineInput["target_status"] | null>(availableDeadlineStatuses[0] ?? null);
  const [dueDate, setDueDate] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const filteredMembers = members.filter((member) => member.full_name.toLocaleLowerCase(locale).includes(query.trim().toLocaleLowerCase(locale)));
  const moveStatuses = enabledStatuses.filter((status) => !selectedStatuses.has(status) || selectedStatuses.size > 1);
  const statusLabel = (status: WritableTaskStatus) => statusT(status === "in_progress" ? "inProgress" : status);

  useEffect(() => {
    panelRef.current?.focus();
    function handlePointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !panelRef.current?.contains(event.target)) onClose();
    }
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [onClose]);

  async function submit(action: () => Promise<boolean>) {
    if (isSubmitting) return;
    setIsSubmitting(true);
    const succeeded = await action();
    setIsSubmitting(false);
    if (succeeded) onClose();
  }

  const actionClassName = "flex min-h-10 w-full items-center gap-2 rounded-md px-3 text-left text-sm font-medium text-[var(--ui-text)] transition-colors hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] disabled:cursor-not-allowed disabled:opacity-45";
  const heading = view === "reviewers" ? taskT("reviewAssign") : view === "priority"
    ? (isUkrainian ? "Змінити пріоритет" : "Change priority")
    : view === "assignee"
    ? (isUkrainian ? "Призначити виконавця" : "Assign assignee")
    : view === "deadline"
      ? (isUkrainian ? "Встановити дедлайн" : "Set deadline")
      : (isUkrainian ? "Перемістити до…" : "Move to…");

  return <div
    ref={panelRef}
    role="dialog"
    aria-label={isUkrainian ? `Масові дії: ${selectedCount} задач` : `Bulk actions: ${selectedCount} tasks`}
    tabIndex={-1}
    data-bulk-menu
    className={`fixed z-50 ${view === "reviewers" ? "w-[26rem]" : "w-80"} max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] p-1 shadow-[var(--ui-shadow-popover)] outline-none transition-[width,left] duration-200 motion-reduce:transition-none`}
    style={{ left: view === "reviewers" ? `min(${position.x}px, max(8px, calc(100vw - 26rem - 8px)))` : position.x, top: position.y, maxHeight: `calc(100dvh - ${position.y + 8}px)` }}
    onContextMenu={(event) => event.preventDefault()}
  >
    {view === "actions" ? <>
      <p className="px-3 pb-1 pt-2 text-xs font-semibold text-[var(--ui-text-muted)]">{isUkrainian ? `${selectedCount} задач вибрано` : `${selectedCount} tasks selected`}</p>
      <button type="button" className={actionClassName} disabled={!canManageTasks || isSubmitting} onClick={() => setView("assignee")}><UserPlus className="size-4" aria-hidden="true" />{isUkrainian ? "Призначити виконавця" : "Assign assignee"}</button>
      <Tooltip content={canManageTasks && !canConfigureReviews ? taskT("bulkReviewUnavailable") : undefined}><button type="button" className={actionClassName} disabled={!canManageTasks || !canConfigureReviews || isSubmitting} onClick={() => setView("reviewers")}><ShieldCheck className="size-4" aria-hidden="true" />{taskT("reviewAssign")}</button></Tooltip>
      <button type="button" className={actionClassName} disabled={!canManageTasks || availableDeadlineStatuses.length === 0 || isSubmitting} onClick={() => setView("deadline")}><CalendarClock className="size-4" aria-hidden="true" />{isUkrainian ? "Встановити дедлайн" : "Set deadline"}</button>
      <button type="button" className={actionClassName} disabled={!canManageTasks || isSubmitting} onClick={() => setView("priority")}><Signal className="size-4" aria-hidden="true" />{isUkrainian ? "Змінити пріоритет" : "Change priority"}</button>
      <button type="button" className={actionClassName} disabled={!canMoveSelection || moveStatuses.length === 0 || isSubmitting} onClick={() => setView("move")}><FolderInput className="size-4" aria-hidden="true" />{isUkrainian ? "Перемістити до…" : "Move to…"}</button>
      <div className="mt-1 border-t border-[var(--ui-border-subtle)] pt-1"><button type="button" className={actionClassName} onClick={onClear}><X className="size-4" aria-hidden="true" />{isUkrainian ? "Зняти вибір" : "Clear selection"}</button></div>
    </> : <>
      <div className="flex items-center gap-1 px-1 py-1">
        <button type="button" className="inline-flex size-9 shrink-0 items-center justify-center rounded-md text-[var(--ui-text-secondary)] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]" aria-label={isUkrainian ? "Назад" : "Back"} onClick={() => setView("actions")}><ArrowLeft className="size-4" aria-hidden="true" /></button>
        <p className="text-sm font-semibold text-[var(--ui-text)]">{heading}</p>
        {view === "reviewers" ? <Tooltip content={taskT("bulkReviewHelp")} openOnClick>
          <button type="button" aria-label={taskT("fieldHelp", { field: heading })} className="inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--ui-radius-control)] text-[var(--ui-text-muted)] transition-colors duration-200 hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">
            <Info className="size-3.5" aria-hidden="true" />
          </button>
        </Tooltip> : null}
      </div>
      {view === "reviewers" ? <BulkTaskReviewerEditor tasks={selectedTasks} disabled={isSubmitting} onApply={(reviewerIds) => submit(() => onReviewers(reviewerIds))} /> : null}
      {view === "assignee" ? <div className="space-y-2 p-2 pt-1">
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={isUkrainian ? "Пошук учасника" : "Search members"} aria-label={isUkrainian ? "Пошук учасника" : "Search members"} className="ui-form-control h-9 w-full rounded-md border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] px-2.5 text-sm text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)]" />
        <div className="max-h-56 space-y-0.5 overflow-y-auto">{filteredMembers.map((member) => <button key={member.id} type="button" disabled={isSubmitting} onClick={() => void submit(() => onAssign(member))} className={actionClassName}><UserAvatar decorative imageUrl={member.avatar_url} name={member.full_name} size="board" /><span className="min-w-0"><span className="block truncate">{member.full_name}</span><span className="block truncate text-xs font-normal text-[var(--ui-text-muted)]">{member.job_title}</span></span></button>)}{filteredMembers.length === 0 ? <p className="py-4 text-center text-xs text-[var(--ui-text-muted)]">{isUkrainian ? "Учасників не знайдено." : "No members found."}</p> : null}</div>
      </div> : null}
      {view === "deadline" ? <div className="space-y-3 p-2 pt-1">
        <label className="block text-xs font-medium text-[var(--ui-text-secondary)]">{isUkrainian ? "Етап процесу" : "Workflow step"}</label>
        <Select value={deadlineStatus ?? undefined} disabled={isSubmitting} onValueChange={(value) => { if (isTaskMilestoneStatus(value)) setDeadlineStatus(value); }}>
          {availableDeadlineStatuses.map((status) => <SelectItem key={status} value={status} className={getTaskStatusBadgeStyle(status).className}>{statusLabel(status)}</SelectItem>)}
        </Select>
        <label className="block text-xs font-medium text-[var(--ui-text-secondary)]">{isUkrainian ? "Дата" : "Date"}</label>
        <DatePicker value={dueDate} disabled={isSubmitting} locale={locale} onValueChange={setDueDate} />
        <button type="button" disabled={!deadlineStatus || !dueDate || isSubmitting} onClick={() => deadlineStatus && void submit(() => onDeadline({ target_status: deadlineStatus, due_date: dueDate }))} className="inline-flex h-10 w-full items-center justify-center rounded-md bg-[var(--ui-action-primary)] px-3 text-sm font-semibold text-[var(--ui-action-primary-text)] hover:bg-[var(--ui-action-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] disabled:cursor-not-allowed disabled:opacity-60">{isSubmitting ? (isUkrainian ? "Збереження…" : "Saving…") : (isUkrainian ? "Застосувати" : "Apply")}</button>
      </div> : null}
      {view === "priority" ? <div className="space-y-0.5 p-1">{TASK_PRIORITY_VALUES.map((priority) => <button key={priority} type="button" disabled={isSubmitting} onClick={() => void submit(() => onPriority(priority))} className={actionClassName}>{taskPriorityLabel(priority, priorityT(priority))}</button>)}</div> : null}
      {view === "move" ? <div className="max-h-64 space-y-0.5 overflow-y-auto p-1">{moveStatuses.map((status) => <button key={status} type="button" disabled={isSubmitting} onClick={() => void submit(() => onMove(status))} className={actionClassName}>{statusLabel(status)}</button>)}</div> : null}
    </>}
  </div>;
}

function TaskCardContent({
  compact = false,
  mobile = false,
  isOverlay = false,
  isPending = false,
  isSelected = false,
  showGrip = false,
  task: originalTask,
}: {
  compact?: boolean;
  mobile?: boolean;
  isOverlay?: boolean;
  isPending?: boolean;
  isSelected?: boolean;
  showGrip?: boolean;
  task: ProjectTask;
}) {
  const t = useTranslations("Tasks");
  const card = useTranslations("BoardTaskCard");
  const priority = useTranslations("Priority");
  const status = useTranslations("Status");
  const locale = useLocale();
  const correction = getActiveCorrection(originalTask);
  const task = correction ? { ...originalTask, assignee: correction.assignee, collaborators: [], due_date: correction.due_date } : originalTask;
  const overdue = correction ? Boolean(task.due_date && task.due_date < getTodayDateOnly()) : isTaskOverdue(task);
  const scheduleLabel = task.status === "completed" || task.status === "cancelled" ? null : task.schedule?.is_paused ? t("schedulePaused") : task.schedule?.is_blocked ? t("scheduleBlocked") : task.schedule && task.schedule.current_due !== task.schedule.baseline_due ? t("scheduleShifted") : null;
  const progress = correction ? null : getBoardTaskProgressSummary(task);
  const hasTaskParticipants = task.assignee !== null || task.collaborators.length > 0;
  const visibleCollaboratorCount = task.assignee ? 3 : 4;
  const priorityIndicator = <Tooltip content={priority(task.priority)}><span role="img" aria-label={`${t("priority")}: ${priority(task.priority)}`} tabIndex={isOverlay || mobile ? undefined : 0} className={cn("inline-flex shrink-0 items-center justify-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]", mobile ? "gap-1" : "size-5")}><TaskPriorityIcon priority={task.priority} />{mobile ? <span aria-hidden="true">{priority(task.priority)}</span> : null}</span></Tooltip>;

  return (
    <div className={cn(styles.taskCard, "relative rounded-xl border border-[var(--ui-border)] transition-[border-color,box-shadow] duration-200 motion-reduce:transition-none", compact ? "p-2" : "p-3", isOverlay && "scale-[1.02] shadow-xl", isSelected ? "border-[var(--ui-focus)]" : "hover:border-[var(--ui-border-strong)]")}>
      {isSelected ? <span aria-hidden="true" className="absolute -right-1.5 -top-1.5 inline-flex size-5 items-center justify-center rounded-full bg-[var(--ui-action-primary)] text-[var(--ui-action-primary-text)] shadow-sm"><Check className="size-3" /></span> : null}
      <div className={cn("flex min-w-0 items-start gap-1.5", mobile && "pr-8")}>
        {showGrip ? <GripVertical className="mt-0.5 size-4 shrink-0 text-[var(--ui-text-subtle)]" aria-hidden="true" /> : null}
        <Tooltip content={compact ? undefined : task.title}><h4 className={cn("min-w-0 flex-1 text-sm font-medium leading-5 text-[var(--ui-text)] [overflow-wrap:anywhere]", !compact && "line-clamp-2")} tabIndex={compact || mobile ? undefined : 0}>{task.title}</h4></Tooltip>
      </div>
      <div className={cn("grid grid-cols-[minmax(0,1fr)_auto] text-xs leading-4", compact ? "mt-1.5 items-center gap-1.5" : "mt-2 items-center gap-2")}>
        <div className="flex min-w-0 items-center gap-1.5 text-[var(--ui-text-muted)]">
          {hasTaskParticipants ? <span className="flex shrink-0 -space-x-1.5" aria-label={[task.assignee, ...task.collaborators].filter(Boolean).map((person) => person!.full_name).join(", ")}>
            {task.assignee ? <Tooltip content={task.assignee.full_name}><span tabIndex={mobile ? undefined : 0} className="rounded-full ring-2 ring-[var(--board-card-surface)]"><UserAvatar imageUrl={task.assignee.avatar_url} name={task.assignee.full_name} size="boardCard" decorative /></span></Tooltip> : null}
            {task.collaborators.slice(0, visibleCollaboratorCount).map((collaborator) => <Tooltip content={collaborator.full_name} key={collaborator.id}><span tabIndex={mobile ? undefined : 0} className="rounded-full ring-2 ring-[var(--board-card-surface)]"><UserAvatar imageUrl={collaborator.avatar_url} name={collaborator.full_name} size="boardCard" decorative /></span></Tooltip>)}
            {task.collaborators.length > visibleCollaboratorCount ? <span className="inline-flex size-5 items-center justify-center rounded-full bg-[var(--ui-surface-strong)] text-[9px] font-semibold text-[var(--ui-text-secondary)] ring-2 ring-[var(--board-card-surface)]">+{task.collaborators.length - visibleCollaboratorCount}</span> : null}
          </span> : <UserAvatar decorative size="boardCard" />}
          <span className="truncate">{task.assignee?.full_name ?? t("unassigned")}</span>
          {compact && progress ? <span className="ui-numeric shrink-0 whitespace-nowrap font-medium text-[var(--ui-text-secondary)]">{progress.kind === "checklist"
            ? card("checklistProgress", { completed: progress.completed, total: progress.total, percent: formatNumber(progress.percent, locale) })
            : card("manualProgress", { percent: formatNumber(progress.percent, locale) })}</span> : null}
        </div>
        {!compact && progress ? <span className="ui-numeric whitespace-nowrap font-medium text-[var(--ui-text-secondary)]">{progress.kind === "checklist"
          ? card("checklistProgress", { completed: progress.completed, total: progress.total, percent: formatNumber(progress.percent, locale) })
          : card("manualProgress", { percent: formatNumber(progress.percent, locale) })}</span> : null}
        {compact ? <div className="flex shrink-0 items-center justify-end gap-1.5 text-[var(--ui-text-muted)]">
          <span className="whitespace-nowrap">{task.due_date ? t("due", { date: formatDateShort(task.due_date, locale) }) : t("noDueDate")}</span>
          {overdue ? <span className="rounded-full bg-[var(--ui-danger-surface)] px-1.5 py-0.5 font-medium leading-4 text-[var(--ui-danger-text)]">{t("overdue")}</span> : null}
          {scheduleLabel ? <span className="rounded-full bg-[var(--ui-info-surface)] px-1.5 py-0.5 font-medium leading-4 text-[var(--ui-info-text)]">{scheduleLabel}</span> : null}
          <TaskReviewBadge task={task} />
          {task.status === "cancelled" ? <span className={`rounded-full px-1.5 py-0.5 font-medium leading-4 ${getTaskStatusBadgeStyle(task.status).className}`}>{status("cancelled")}</span> : null}
          {isPending ? <LoaderCircle className="size-3 animate-spin text-[var(--ui-info-text)]" aria-label={t("saving")} /> : null}
          {priorityIndicator}
        </div> : null}
      </div>
      {!compact ? <div className="mt-1.5 flex items-center justify-between gap-2 text-xs leading-4 text-[var(--ui-text-muted)]"><div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {task.due_date ? <span>{t("due", { date: formatDateShort(task.due_date, locale) })}</span> : <span>{t("noDueDate")}</span>}
        {overdue ? <span className="rounded-full bg-[var(--ui-danger-surface)] px-1.5 py-0.5 font-medium leading-4 text-[var(--ui-danger-text)]">{t("overdue")}</span> : null}
        {scheduleLabel ? <span className="rounded-full bg-[var(--ui-info-surface)] px-1.5 py-0.5 font-medium leading-4 text-[var(--ui-info-text)]">{scheduleLabel}</span> : null}
        <TaskReviewBadge task={task} />
        {task.status === "cancelled" ? <span className={`rounded-full px-1.5 py-0.5 font-medium leading-4 ${getTaskStatusBadgeStyle(task.status).className}`}>{status("cancelled")}</span> : null}
        {isPending ? (
          <span className="inline-flex h-4 items-center gap-1 rounded-full bg-[var(--ui-info-surface)] px-1.5 font-medium leading-4 text-[var(--ui-info-text)]">
            <LoaderCircle className="size-3 animate-spin" aria-hidden="true" /> {t("saving")}
          </span>
        ) : null}
      </div>{priorityIndicator}</div> : null}
    </div>
  );
}

function DraggableTaskCard({
  compact,
  isGroupDragging,
  isPending,
  isSelected,
  onContextMenu,
  onOpen,
  onSelect,
  shouldSuppressOpen,
  task,
}: {
  compact: boolean;
  isGroupDragging: boolean;
  isPending: boolean;
  isSelected: boolean;
  onContextMenu: (event: ReactMouseEvent<HTMLButtonElement>, task: ProjectTask) => void;
  onOpen: (taskId: string) => void;
  onSelect: (task: ProjectTask, range: boolean) => void;
  shouldSuppressOpen: () => boolean;
  task: ProjectTask;
}) {
  const t = useTranslations("Tasks");
  const { isDragging, ref } = useDraggable({
    id: task.id,
    disabled: isPending,
    data: { taskId: task.id },
    type: "project-task",
  });

  return (
    <TaskSelectionButton
      ref={ref}
      role="button"
      tabIndex={isPending ? -1 : 0}
      aria-label={t("openTaskDrag", { name: task.title })}
      aria-disabled={isPending}
      aria-busy={isPending}
      aria-pressed={isSelected}
      data-task-card
      id={getTaskCardId(task.id)}
      onContextMenu={(event) => onContextMenu(event, task)}
      onSelect={range => onSelect(task, range)}
      onOpen={() => {
        if (shouldOpenTaskDrawer(shouldSuppressOpen())) onOpen(task.id);
      }}
      className={cn(
        styles.desktopTaskCard,
        "w-full select-none rounded-xl text-left transition-[opacity,transform,box-shadow]",
        isPending ? "cursor-wait" : "cursor-grab active:cursor-grabbing",
        (isDragging || isGroupDragging) && "cursor-grabbing opacity-30",
      )}
      style={{ touchAction: "pan-x pan-y" }}
    >
      <TaskCardContent compact={compact} task={task} isPending={isPending} isSelected={isSelected} showGrip />
    </TaskSelectionButton>
  );
}

function ReadOnlyTaskCard({ compact, isSelected, task, onContextMenu, onOpen, onSelect }: { compact: boolean; isSelected: boolean; task: ProjectTask; onContextMenu: (event: ReactMouseEvent<HTMLButtonElement>, task: ProjectTask) => void; onOpen: (taskId: string) => void; onSelect: (task: ProjectTask, range: boolean) => void }) {
  const t = useTranslations("Tasks");
  return (
    <TaskSelectionButton data-task-card id={getTaskCardId(task.id)} aria-pressed={isSelected} onContextMenu={(event) => onContextMenu(event, task)} onSelect={range => onSelect(task, range)} onOpen={() => onOpen(task.id)} className={cn(styles.desktopTaskCard, "w-full cursor-pointer rounded-xl text-left")} aria-label={t("openTask", { name: task.title })}>
      <TaskCardContent compact={compact} task={task} isSelected={isSelected} />
    </TaskSelectionButton>
  );
}

function MobileTaskCard({ task, columns, isPending, onMove, onOpen, onReturnFocus }: {
  task: ProjectTask;
  columns: ReturnType<typeof getTaskBoardMoveColumns>;
  isPending: boolean;
  onMove: (taskId: string, columnId: BoardColumnId) => void;
  onOpen: (taskId: string) => void;
  onReturnFocus: () => void;
}) {
  const t = useTranslations("Tasks");
  const status = useTranslations("Status");
  const [open, setOpen] = useState(false);
  const movingRef = useRef(false);
  const openingDrawerRef = useRef(false);

  return <div className={styles.mobileTaskRow}>
    <button type="button" id={getTaskCardId(task.id)} data-task-card aria-label={t("openTask", { name: task.title })} aria-busy={isPending} disabled={isPending} onClick={() => onOpen(task.id)} className={styles.mobileTaskCard}>
      <TaskCardContent mobile task={task} isPending={isPending} />
    </button>
    <Popover.Root open={open} onOpenChange={nextOpen => { setOpen(nextOpen); if (nextOpen) { movingRef.current = false; openingDrawerRef.current = false; } }}>
      <Popover.Trigger asChild><button type="button" disabled={isPending} aria-label={t("mobileTaskActions", { name: task.title })} className={styles.mobileTaskActions} onClick={event => event.stopPropagation()}><Ellipsis className="size-4" aria-hidden="true" /></button></Popover.Trigger>
      <Popover.Portal><Popover.Content align="end" sideOffset={4} collisionPadding={12} className={cn(styles.stageMenu, styles.mobileMoveMenu)} aria-label={t("taskActions")} onCloseAutoFocus={event => {
        if (movingRef.current || openingDrawerRef.current) event.preventDefault();
        if (movingRef.current) onReturnFocus();
      }}>
        <div className={styles.stageMenuActions}>
          {columns.length ? <p>{t("updateStatus")}</p> : null}
          {columns.map(column => <button key={column.id} type="button" disabled={isPending} onClick={event => {
            event.stopPropagation(); movingRef.current = true; setOpen(false); onReturnFocus(); onMove(task.id, column.id);
          }}>{status(column.status === "in_progress" ? "inProgress" : column.status)}</button>)}
          <button type="button" onClick={() => { openingDrawerRef.current = true; setOpen(false); onOpen(task.id); }}><Info aria-hidden="true" />{t("taskDetails")}</button>
        </div>
      </Popover.Content></Popover.Portal>
    </Popover.Root>
  </div>;
}

function MobileStageTasks({ columns, groups, getMoveColumns, onMove, onFilterChange, onOpen, pendingTaskIds, selectedFilter, stage, stageLabel }: {
  columns: typeof BOARD_COLUMNS[number][];
  groups: ReturnType<typeof groupTasksByBoardColumn>;
  getMoveColumns: (task: ProjectTask) => ReturnType<typeof getTaskBoardMoveColumns>;
  onMove: (taskId: string, columnId: BoardColumnId) => void;
  onFilterChange: (filter: MobileStatusFilter) => void;
  onOpen: (taskId: string) => void;
  pendingTaskIds: Set<string>;
  selectedFilter: MobileStatusFilter;
  stage: TaskStage;
  stageLabel: string;
}) {
  const t = useTranslations("Tasks");
  const status = useTranslations("Status");
  const filterRef = useRef<HTMLButtonElement>(null);
  const filter = selectedFilter === "all" || columns.some(column => column.id === selectedFilter) ? selectedFilter : "all";
  const taskCount = columns.reduce((count, column) => count + groups[column.id].length, 0);
  const visibleColumns = columns.filter(column => filter === "all" ? groups[column.id].length > 0 : column.id === filter);
  const statusLabel = (value: WritableTaskStatus) => status(value === "in_progress" ? "inProgress" : value);

  return <div className={styles.mobileStageTasks}>
    <Select ref={filterRef} aria-label={`${stageLabel} · ${t("taskStatus")}`} value={filter} endAdornment={<span className="ui-numeric"><span className="sr-only">{filter === "all" ? t("mobileAllStatuses") : statusLabel(columns.find(column => column.id === filter)?.status ?? "todo")}: </span>{filter === "all" ? taskCount : groups[filter].length}</span>} onValueChange={value => { if (value === "all" || isBoardColumnId(value)) onFilterChange(value); }} className={styles.mobileStatusFilter}>
      <SelectItem value="all" endAdornment={<span className="ui-numeric">{taskCount}</span>}>{t("mobileAllStatuses")}</SelectItem>
      {columns.map(column => <SelectItem key={column.id} value={column.id} endAdornment={<span className="ui-numeric">{groups[column.id].length}</span>}>{statusLabel(column.status)}</SelectItem>)}
    </Select>
    <div key={filter} className={styles.mobileTaskGroups}>
      {visibleColumns.length === 0 ? <p className={styles.mobileEmpty}>{t("noTasks")}</p> : visibleColumns.map(column => <section key={column.id} aria-labelledby={`mobile-${stage}-${column.id}`}>
        <h3 id={`mobile-${stage}-${column.id}`} className={filter === "all" ? cn(styles.mobileGroupHeading, getTaskStatusColumnStyle(column.status).headerClassName) : "sr-only"}>
          <span>{statusLabel(column.status)}</span><span className="ui-numeric">{groups[column.id].length}</span>
        </h3>
        <div className={styles.mobileTaskList}>
          {groups[column.id].length === 0 ? <p className={styles.mobileEmpty}>{t("noTasks")}</p> : groups[column.id].map(task => <MobileTaskCard key={task.id} task={task} columns={getMoveColumns(task)} isPending={pendingTaskIds.has(task.id)} onMove={onMove} onOpen={onOpen} onReturnFocus={() => filterRef.current?.focus({ preventScroll: true })} />)}
        </div>
      </section>)}
    </div>
  </div>;
}

function BulkColumnDragHandle({ columnId, disabled, label, stage, status, taskIds }: { columnId: BoardColumnId; disabled: boolean; label: string; stage: TaskStage; status: WritableTaskStatus; taskIds: string[] }) {
  const locale = useLocale();
  const handleLabel = disabled
    ? (locale === "uk" ? `Масове переміщення для «${label}» недоступне` : `Bulk move for ${label} is unavailable`)
    : (locale === "uk" ? `Перемістити всі ${taskIds.length} задач зі статусу «${label}»` : `Move all ${taskIds.length} tasks from ${label}`);
  const bulkDragStyle = getTaskStatusBulkDragStyle(status);
  const { isDragging, ref } = useDraggable({ id: `bulk-column:${stage}:${columnId}`, disabled, data: { columnId, stage, taskIds }, type: "project-task-bulk" });
  return <Tooltip content={disabled ? undefined : handleLabel}><button ref={ref} type="button" disabled={disabled} className={cn("inline-flex size-7 shrink-0 items-center justify-center rounded-md transition-[color,background-color,opacity,transform] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] active:scale-95", disabled ? "cursor-not-allowed text-current opacity-35" : "cursor-grab opacity-60 hover:opacity-100 focus-visible:opacity-100 active:cursor-grabbing", !disabled && bulkDragStyle.handleClassName, isDragging && "cursor-grabbing opacity-100")} aria-label={handleLabel} style={{ touchAction: "pan-x pan-y" }}><GripVertical className="size-4" aria-hidden="true" /></button></Tooltip>;
}

function StatusColumnHeader({ canBulkDrag, columnId, label, status, stage, taskIds, taskCount }: {
  canBulkDrag: boolean;
  columnId: BoardColumnId;
  label: string;
  status: WritableTaskStatus;
  stage: TaskStage;
  taskIds: string[];
  taskCount: number;
}) {
  const columnStyle = getTaskStatusColumnStyle(status);

  return (
    <div className={cn("mb-2 grid min-h-11 min-w-0 grid-cols-[1.75rem_minmax(0,1fr)_auto] items-center gap-1.5 rounded-lg border px-2 py-2", columnStyle.headerClassName, styles.columnHeader)}>
      <BulkColumnDragHandle columnId={columnId} disabled={!canBulkDrag} label={label} stage={stage} status={status} taskIds={taskIds} />
      <h3 id={`column-${columnId}`} className="min-w-0 break-words text-sm font-semibold">{label}</h3>
      <span data-empty={taskCount === 0} className={cn("ui-numeric justify-self-end rounded-full px-1.5 py-0.5 text-xs font-medium leading-4", getTaskStatusCountBadgeClassName(status, taskCount), styles.columnCount)}>{taskCount}</span>
    </div>
  );
}

function BoardColumn({
  activeBulkDrag,
  activeTask,
  canManageTasks,
  compactCards,
  columnId,
  currentUserId,
  isProjectReadOnly,
  correctionsReadOnly,
  label,
  status,
  stage,
  onOpenTask,
  onTaskContextMenu,
  onSelectTask,
  pendingTaskIds,
  selectedTaskIds,
  shouldSuppressOpen,
  tasks,
}: {
  activeBulkDrag: BulkDragSource | null;
  activeTask: ProjectTask | null;
  canManageTasks: boolean;
  compactCards: boolean;
  columnId: BoardColumnId;
  currentUserId: string;
  isProjectReadOnly: boolean;
  correctionsReadOnly: boolean;
  label: string;
  status: WritableTaskStatus;
  stage: TaskStage;
  onOpenTask: (taskId: string) => void;
  onTaskContextMenu: (event: ReactMouseEvent<HTMLButtonElement>, task: ProjectTask) => void;
  onSelectTask: (task: ProjectTask, range: boolean) => void;
  pendingTaskIds: Set<string>;
  selectedTaskIds: Set<string>;
  shouldSuppressOpen: () => boolean;
  tasks: ProjectTask[];
}) {
  const t = useTranslations("Tasks");
  const acceptsActiveTask = activeTask !== null
    && activeTask.stage === stage
    && getTaskBoardDropStatus(activeTask, columnId) !== null;
  const acceptsActiveBulk = activeBulkDrag !== null && activeBulkDrag.stage === stage && activeBulkDrag.columnId !== columnId;
  const acceptsDrop = acceptsActiveTask || acceptsActiveBulk;
  const { isDropTarget, ref } = useDroppable({
    id: getColumnDropId(stage, columnId),
    disabled: (activeTask !== null || activeBulkDrag !== null) && !acceptsDrop,
    data: { columnId, stage },
    type: "task-column",
    accept: ["project-task", "project-task-bulk"],
  });
  const isHighlighted = acceptsDrop && isDropTarget;
  const canBulkDrag = tasks.length === 1 && getActiveCorrection(tasks[0])
    ? canDragTaskOnBoard({ task: tasks[0], currentUserId, isAdmin: canManageTasks, isProjectReadOnly, correctionsReadOnly })
    : tasks.length > 0 && !isProjectReadOnly && tasks.every((task) => task.status !== "completed" && canMoveTask({ assigneeId: task.assignee_id, currentUserId, isAdmin: canManageTasks, isProjectReadOnly }));
  return (
    <section
      ref={ref}
      aria-labelledby={`column-${columnId}`}
      className={cn(
        "flex min-h-72 min-w-0 flex-col rounded-xl border p-3 transition-[border-color,background-color,box-shadow] duration-200 motion-reduce:transition-none",
        isHighlighted
          ? "border-[var(--ui-focus)] bg-[var(--ui-surface-strong)] ring-2 ring-[var(--ui-focus)] shadow-md"
          : styles.columnSurface,
      )}
    >
      <StatusColumnHeader canBulkDrag={canBulkDrag} columnId={columnId} label={label} status={status} stage={stage} taskIds={tasks.map((task) => task.id)} taskCount={tasks.length} />
      {isHighlighted ? <p className="mb-2 rounded-lg border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] px-2 py-1.5 text-center text-xs font-medium leading-4 text-[var(--ui-text-secondary)]">{t("releaseToMove", { status: label })}</p> : null}
      <div className="flex flex-1 flex-col gap-2">
        {tasks.length === 0 ? (
          <div className={cn("flex min-h-28 flex-1 items-center justify-center rounded-xl border border-dashed border-[var(--ui-border-strong)] bg-[var(--ui-surface)] p-4 text-center text-sm text-[var(--ui-text-muted)]", styles.emptyColumn)}>{t("noTasks")}</div>
        ) : tasks.map((task) => {
          const canDrag = canDragTaskOnBoard({ task, currentUserId, isAdmin: canManageTasks, isProjectReadOnly, correctionsReadOnly });
          const isSelected = selectedTaskIds.has(task.id);
          const isGroupDragging = activeBulkDrag?.kind === "selection" && activeBulkDrag.taskIds.includes(task.id);
          return canDrag
            ? <DraggableTaskCard key={task.id} compact={compactCards} task={task} isGroupDragging={isGroupDragging} isPending={pendingTaskIds.has(task.id)} isSelected={isSelected} onContextMenu={onTaskContextMenu} onOpen={onOpenTask} onSelect={onSelectTask} shouldSuppressOpen={shouldSuppressOpen} />
            : <ReadOnlyTaskCard key={task.id} compact={compactCards} isSelected={isSelected} task={task} onContextMenu={onTaskContextMenu} onOpen={onOpenTask} onSelect={onSelectTask} />;
        })}
      </div>
    </section>
  );
}

// Preserve desktop travel speed; keep mobile list expansion short.
function StageContent({ children, expanded, keepMounted, mobile, stage }: { children: ReactNode; expanded: boolean; keepMounted: boolean; mobile: boolean; stage: TaskStage }) {
  const nodeRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const initializedRef = useRef(false);
  const [initialHeight] = useState(expanded ? "auto" : "0px");
  const [retained, setRetained] = useState(expanded);
  useLayoutEffect(() => {
    const node = nodeRef.current;
    const content = contentRef.current;
    if (!node || !content) return;
    let cancelled = false;
    const from = node.getBoundingClientRect().height;
    const to = expanded ? content.scrollHeight : 0;
    node.style.transition = "none";
    node.style.height = `${from}px`;
    node.getBoundingClientRect();
    node.style.removeProperty("transition");
    // Desktop averages 3 px/ms, including partial-toggle reversals.
    node.style.transitionDuration = initializedRef.current ? `${mobile ? 180 : Math.abs(to - from) / 3}ms` : "0ms";
    node.style.height = `${to}px`;
    initializedRef.current = true;
    if (expanded) queueMicrotask(() => { if (!cancelled) setRetained(true); });
    void Promise.allSettled(node.getAnimations().map((animation) => animation.finished)).then(() => {
      if (cancelled) return;
      // Natural height keeps edits, wrapping and presentation switches responsive.
      node.style.height = expanded ? "auto" : "0px";
      if (!expanded && !keepMounted) setRetained(false);
    });
    return () => { cancelled = true; };
  }, [expanded, keepMounted, mobile]);
  return <div ref={nodeRef} id={`project-stage-${stage}`} aria-hidden={!expanded} inert={!expanded && !keepMounted} style={{ height: initialHeight }} className={cn("overflow-hidden transition-[height] motion-reduce:transition-none", expanded ? "ease-in-out" : "ease-[cubic-bezier(0.23,1,0.32,1)]")}>
    <div ref={contentRef} className="overflow-hidden">{expanded || retained ? children : null}</div>
  </div>;
}

export function ProjectTaskBoard({
  canCreate,
  canManageTasks,
  currentUserId,
  initialTaskId,
  isProjectReadOnly,
  members,
  projectId,
  projectStatus,
  projectTemplates,
  stageColumns,
  stageProgressMethods,
  onStageProgressMethodChange,
  schedulePause,
  showProgress = true,
  stages,
  visibleStages,
  taskStageOptions,
  tasks,
  templates,
  workTime,
  onSummaryChange,
  onTasksChange,
  onProjectStatusChange,
}: {
  canCreate: boolean;
  canManageTasks: boolean;
  currentUserId: string;
  initialTaskId?: string;
  isProjectReadOnly: boolean;
  members: AssignableProjectMember[];
  projectId: string;
  projectStatus: ProjectLifecycleStatus;
  projectTemplates: ProjectTemplate[];
  stageColumns: ProjectStageColumns;
  stageProgressMethods: ProjectStageProgressMethods;
  onStageProgressMethodChange: (stage: TaskStage, method: StageProgressMethod) => void;
  schedulePause: Record<TaskStage, StageSchedulePause>;
  showProgress?: boolean;
  stages: ConfiguredProjectStage[];
  visibleStages?: TaskStage[];
  taskStageOptions?: ConfiguredProjectStage[];
  tasks: ProjectTask[];
  templates: StudioChecklistTemplate[];
  workTime?: ProjectWorkTime | null;
  onSummaryChange: (summary: ProjectProgressSummary) => void;
  onTasksChange?: (tasks: ProjectTask[]) => void;
  onProjectStatusChange?: (status: ProjectLifecycleStatus) => void;
}) {
  const t = useTranslations("Tasks");
  const statusLabels = useTranslations("Status");
  const stageLabels = useTranslations("TaskStages");
  const projectTemplatesT = useTranslations("ProjectTemplates");
  const stageEditorT = useTranslations("StageTaskEditor");
  const stageName = (stage: TaskStage) => getStageLabel(stage, stageLabels, stages.find((item) => item.stage === stage)?.displayName);
  const isWorkingStage = (stage: string) => isProjectProgressStage(stage, stages);
  const locale = useLocale();
  const configureColumns = locale === "uk" ? "Налаштувати стовпці" : "Configure columns";
  const progressMethodsT = useTranslations("Tasks.stageProgressMethods");
  const progressMethodLabel = progressMethodsT("title");
  const progressMethodOptions = [
    { value: "equal", icon: Equal },
    { value: "area", icon: Ruler },
    { value: "weighted", icon: Scale },
  ] satisfies Array<{ value: StageProgressMethod; icon: typeof Equal }>;
  const boardActions = locale === "uk" ? "Дії дошки" : "Board actions";
  const minimalistBoardLabel = locale === "uk" ? "Мінімалістичний вигляд" : "Minimalist appearance";
  const compactTaskCards = locale === "uk" ? "Компактні картки" : "Compact task cards";
  const [localTasks, setLocalTasks] = useState(tasks);
  const isMobileBoard = useSyncExternalStore(subscribeMobileBoard, getMobileBoardSnapshot, getServerMobileBoardSnapshot);
  const [mobileStatusFilters, setMobileStatusFilters] = useState<Partial<Record<TaskStage, MobileStatusFilter>>>({});
  useEffect(() => { onTasksChange?.(localTasks); }, [localTasks, onTasksChange]);
  const [pendingTaskIds, setPendingTaskIds] = useState<Set<string>>(() => new Set());
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [activeBulkDrag, setActiveBulkDrag] = useState<BulkDragSource | null>(null);
  const [taskSelection, setTaskSelection] = useState<TaskBoardSelection>({ stage: null, taskIds: [] });
  const [taskContextMenu, setTaskContextMenu] = useState<TaskContextMenuState | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [boardError, setBoardError] = useState<{ id: number; message: string } | null>(null);
  const boardErrorIdRef = useRef(0);
  const [stageHeaderVariant, setStageHeaderVariant] = useState<"hairline" | "wash">("hairline");
  const [expandedStages, setExpandedStages] = useState<Record<string, boolean>>(() => Object.fromEntries(stages.map(stage => [stage.stage, stage.stage === (visibleStages?.[0] ?? stages[0]?.stage)])));
  const [stageLayoutReady, setStageLayoutReady] = useState(false);
  const [localStageColumns, setLocalStageColumns] = useState(stageColumns);
  const [localSchedulePause, setLocalSchedulePause] = useState(schedulePause);
  const [savingScheduleStage, setSavingScheduleStage] = useState<TaskStage | null>(null);
  const [settingsStage, setSettingsStage] = useState<TaskStage | null>(null);
  const [templateStage, setTemplateStage] = useState<TaskStage | null>(null);
  const [editingStage, setEditingStage] = useState<TaskStage | null>(null);
  const [savingProgressMethodStage, setSavingProgressMethodStage] = useState<TaskStage | null>(null);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(() => tasks.some((task) => task.id === initialTaskId) ? initialTaskId ?? null : null);
  const [isTaskDrawerOpen, setIsTaskDrawerOpen] = useState(() => tasks.some((task) => task.id === initialTaskId));
  const isTaskDrawerOpenRef = useRef(tasks.some((task) => task.id === initialTaskId));
  const openedInitialTaskIdRef = useRef<string | null>(null);
  const focusedInitialTaskIdRef = useRef<string | null>(null);
  const localTasksRef = useRef(localTasks);
  const pendingTaskIdsRef = useRef(new Set<string>());
  const previousStatusesRef = useRef(new Map<string, ProjectTask["status"]>());
  const previousTasksRef = useRef(new Map<string, ProjectTask>());
  const confirmedStatusesRef = useRef(new Map<string, WritableTaskStatus>());
  const suppressCardOpenRef = useRef(false);
  const suppressSelectionClearRef = useRef(false);
  const addTaskDialogRef = useRef<AddTaskDialogHandle>(null);
  const taskCreationStages = getTaskCreationStagesForProject({ projectStatus, stages: stages.filter((stage) => stage.isEnabled && (!visibleStages || visibleStages.includes(stage.stage))) });
  const defaultTaskCreationStage = taskCreationStages[0];
  const stageLayoutKey = `project-task-board:stages:${projectId}:${currentUserId}`;
  const compactCardsKey = `project-task-board:compact-cards:${currentUserId}`;
  const [compactCards, setCompactCards] = useState(false);
  const [compactCardsReady, setCompactCardsReady] = useState(false);
  const appearanceKey = `project-task-board:appearance:${currentUserId}`;
  const [minimalistBoard, setMinimalistBoard] = useState(false);
  const [appearanceReady, setAppearanceReady] = useState(false);

  useLayoutEffect(() => {
    let saved = false;
    try { saved = window.localStorage.getItem(appearanceKey) === "minimalist"; } catch { /* Use the default when storage is unavailable. */ }
    queueMicrotask(() => { setMinimalistBoard(saved); setAppearanceReady(true); });
  }, [appearanceKey]);

  useEffect(() => {
    if (!appearanceReady) return;
    try { window.localStorage.setItem(appearanceKey, minimalistBoard ? "minimalist" : "classic"); } catch { /* The toggle still works without persistence. */ }
  }, [appearanceKey, appearanceReady, minimalistBoard]);

  useLayoutEffect(() => {
    try {
      const stored = window.localStorage.getItem(stageLayoutKey);
      if (stored) {
        const parsed: unknown = JSON.parse(stored);
        if (typeof parsed === "object" && parsed !== null) {
          window.queueMicrotask(() => {
            const saved = new Map(Object.entries(parsed));
            setExpandedStages((defaults) => Object.fromEntries(stages.map(({ stage }) => {
              const value: unknown = saved.get(stage);
              return [stage, typeof value === "boolean" ? value : defaults[stage] ?? false];
            })));
          });
        }
      }
    } catch {
      // A malformed preference is safely replaced by the default layout.
    }
    window.queueMicrotask(() => setStageLayoutReady(true));
  }, [stageLayoutKey, stages]);

  const firstVisibleStage = visibleStages?.[0];
  useEffect(() => {
    if (firstVisibleStage) setExpandedStages(current => current[firstVisibleStage] ? current : { ...current, [firstVisibleStage]: true });
    setTaskSelection({ stage: null, taskIds: [] });
    setTaskContextMenu(null);
  }, [firstVisibleStage]);

  useEffect(() => {
    if (!stageLayoutReady) return;
    window.localStorage.setItem(stageLayoutKey, JSON.stringify(expandedStages));
  }, [expandedStages, stageLayoutKey, stageLayoutReady]);

  useLayoutEffect(() => {
    try {
      const storedCompactCards = window.localStorage.getItem(compactCardsKey) === "compact";
      window.queueMicrotask(() => setCompactCards(storedCompactCards));
    } catch {
      // Local presentation preferences must not prevent the board from rendering.
    }
    window.queueMicrotask(() => setCompactCardsReady(true));
  }, [compactCardsKey]);

  useEffect(() => {
    if (!compactCardsReady) return;
    window.localStorage.setItem(compactCardsKey, compactCards ? "compact" : "default");
  }, [compactCards, compactCardsKey, compactCardsReady]);

  useEffect(() => {
    localTasksRef.current = localTasks;
  }, [localTasks]);

  useEffect(() => {
    if (!initialTaskId) {
      openedInitialTaskIdRef.current = null;
      focusedInitialTaskIdRef.current = null;
      return;
    }
    if (!stageLayoutReady || openedInitialTaskIdRef.current === initialTaskId) return;
    const task = localTasks.find((item) => item.id === initialTaskId);
    if (!task) return;

    let cancelled = false;
    window.queueMicrotask(() => {
      if (cancelled) return;
      openedInitialTaskIdRef.current = initialTaskId;
      setExpandedStages((current) => current[task.stage] ? current : { ...current, [task.stage]: true });
      setMobileStatusFilters((current) => ({ ...current, [task.stage]: "all" }));
      setTaskSelection({ stage: null, taskIds: [] });
      setTaskContextMenu(null);
      isTaskDrawerOpenRef.current = true;
      setSelectedTaskId(task.id);
      setIsTaskDrawerOpen(true);
    });
    return () => { cancelled = true; };
  }, [initialTaskId, localTasks, stageLayoutReady]);

  useEffect(() => {
    if (!initialTaskId || focusedInitialTaskIdRef.current === initialTaskId || !stageLayoutReady) return;
    const task = localTasks.find((item) => item.id === initialTaskId);
    if (!task || !expandedStages[task.stage]) return;
    const targetTaskId = task.id;
    const stageElement = document.getElementById(`project-stage-${task.stage}`);
    if (!stageElement) return;
    let cancelled = false;

    function focusTaskCard() {
      if (cancelled) return;
      const card = document.getElementById(getTaskCardId(targetTaskId));
      if (!card) return;
      const main = document.getElementById("main-content");
      const viewport = main && window.getComputedStyle(main).overflowY !== "visible"
        ? main.getBoundingClientRect()
        : { top: 0, right: window.innerWidth, bottom: window.innerHeight, left: 0 };
      const horizontalViewport = card.closest<HTMLElement>("[data-task-board-scroll]")?.getBoundingClientRect() ?? viewport;
      const cardRect = card.getBoundingClientRect();
      const verticalInset = (viewport.bottom - viewport.top) * 0.125;
      const isVerticallyComfortable = cardRect.top >= viewport.top + verticalInset && cardRect.bottom <= viewport.bottom - verticalInset;
      const isHorizontallyComfortable = cardRect.left >= Math.max(viewport.left, horizontalViewport.left) + 16
        && cardRect.right <= Math.min(viewport.right, horizontalViewport.right) - 16;
      if (!isVerticallyComfortable || !isHorizontallyComfortable) {
        card.scrollIntoView({
          block: isVerticallyComfortable ? "nearest" : "center",
          inline: isHorizontallyComfortable ? "nearest" : "start",
        });
      }
      focusedInitialTaskIdRef.current = targetTaskId;
    }

    const animations = stageElement.getAnimations();
    if (animations.length === 0) focusTaskCard();
    else void Promise.allSettled(animations.map((animation) => animation.finished)).then(focusTaskCard);
    return () => { cancelled = true; };
  }, [expandedStages, initialTaskId, localTasks, stageLayoutReady]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.key !== "Escape" || taskSelection.taskIds.length === 0) return;
      setTaskSelection({ stage: null, taskIds: [] });
      setTaskContextMenu(null);
      setAnnouncement(locale === "uk" ? "Вибір знято." : "Selection cleared.");
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [locale, taskSelection.taskIds.length]);

  useEffect(() => {
    setLocalTasks((currentTasks) => {
      for (const serverTask of tasks) {
        const confirmedStatus = confirmedStatusesRef.current.get(serverTask.id);
        if (confirmedStatus === serverTask.status) confirmedStatusesRef.current.delete(serverTask.id);
      }

      return reconcileProjectTasks(
        tasks,
        currentTasks,
        pendingTaskIdsRef.current,
        confirmedStatusesRef.current,
      );
    });
  }, [tasks]);

  const groupsByStage = useMemo(() => stages.map((item) => item.stage).reduce<Record<string, ReturnType<typeof groupTasksByBoardColumn>>>((groups, stage) => ({
    ...groups,
    [stage]: groupTasksByBoardColumn(localTasks.filter((task) => task.stage === stage)),
  }), {}), [localTasks, stages]);
  const workTimeByStage = useMemo(() => {
    const totals = new Map<TaskStage, ProjectWorkTime["total"]>();
    if (!workTime) return totals;
    for (const task of localTasks) {
      const minutes = workTime.byTask[task.id];
      if (!minutes) continue;
      const stageTotal = totals.get(task.stage) ?? { taskMinutes: 0, reviewMinutes: 0 };
      stageTotal.taskMinutes += minutes.taskMinutes;
      stageTotal.reviewMinutes += minutes.reviewMinutes;
      totals.set(task.stage, stageTotal);
    }
    return totals;
  }, [localTasks, workTime]);
  const today = getTodayDateOnly();
  const summary = useMemo(() => calculateProjectSummary(localTasks, today, stageProgressMethods, stages), [localTasks, today, stageProgressMethods, stages]);
  const { stageProgress } = summary;
  useEffect(() => { onSummaryChange(summary); }, [summary, onSummaryChange]);
  const activeTask = activeTaskId
    ? localTasks.find((task) => task.id === activeTaskId) ?? null
    : null;
  const selectedTask = selectedTaskId
    ? localTasks.find((task) => task.id === selectedTaskId) ?? null
    : null;
  const selectedTaskIdSet = new Set(taskSelection.taskIds);
  const selectedTasks = localTasks.filter((task) => selectedTaskIdSet.has(task.id));
  const selectedStageIsReadOnly = taskSelection.stage === null
    || isProjectReadOnly
    || (projectStatus === "completed" && isWorkingStage(taskSelection.stage));
  const canMoveSelection = selectedTasks.length === taskSelection.taskIds.length
    && selectedTasks.length > 0
    && selectedTasks.every((task) => task.status !== "completed" && canMoveTask({ assigneeId: task.assignee_id, currentUserId, isAdmin: canManageTasks, isProjectReadOnly: selectedStageIsReadOnly }));

  function clearTaskSelection() {
    setTaskSelection({ stage: null, taskIds: [] });
    setTaskContextMenu(null);
  }

  function selectTask(task: ProjectTask, orderedTaskIds?: string[]) {
    if (pendingTaskIdsRef.current.has(task.id)) return;
    setTaskContextMenu(null);
    setTaskSelection(current => orderedTaskIds ? selectTaskBoardRange(current, task, orderedTaskIds) : toggleTaskBoardSelection(current, task));
  }

  function openTaskContextMenu(event: ReactMouseEvent<HTMLButtonElement>, task: ProjectTask) {
    event.preventDefault();
    event.stopPropagation();
    if (!selectedTaskIdSet.has(task.id)) setTaskSelection({ stage: task.stage, taskIds: [task.id], anchorId: task.id });
    const menuWidth = 320;
    const menuHeight = 430;
    setTaskContextMenu({
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8)),
    });
  }

  function openTaskDrawer(taskId: string) {
    clearTaskSelection();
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

  function toggleStage(stage: TaskStage) {
    const content = document.getElementById(`project-stage-${stage}`);
    if (expandedStages[stage] && content?.contains(document.activeElement)) {
      content.parentElement?.querySelector<HTMLButtonElement>(`button[aria-controls="project-stage-${stage}"]`)?.focus();
    }
    if (expandedStages[stage] && taskSelection.stage === stage) clearTaskSelection();
    setExpandedStages((current) => ({ ...current, [stage]: !current[stage] }));
  }

  function describeTaskError(error: unknown, fallback: string): string {
    const code = getTaskActionErrorCode(error);
    return code ? t(`actionErrors.${code}`) : fallback;
  }

  function showBoardError(message: string) {
    setBoardError({ id: ++boardErrorIdRef.current, message });
  }

  function setTaskPending(taskId: string, pending: boolean) {
    const nextPendingTaskIds = new Set(pendingTaskIdsRef.current);
    if (pending) nextPendingTaskIds.add(taskId);
    else nextPendingTaskIds.delete(taskId);
    pendingTaskIdsRef.current = nextPendingTaskIds;
    setPendingTaskIds(nextPendingTaskIds);
  }

  async function persistTaskMove(
    taskId: string,
    taskTitle: string,
    targetStatus: WritableTaskStatus,
    targetLabel: string,
    previousStatus: ProjectTask["status"],
    previousProjectStatus: ProjectLifecycleStatus,
  ) {
    try {
      const response = await fetch(`/api/tasks/${encodeURIComponent(taskId)}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: targetStatus }),
      });
      let result: unknown = null;
      try {
        result = await response.json();
      } catch {
        // A non-JSON response is handled as a safe failed update below.
      }
      if (!response.ok || !isSuccessfulTaskStatusResponse(result)) {
        throw createTaskActionError(result, response.status);
      }

      confirmedStatusesRef.current.set(taskId, targetStatus);
      const mergedTasks = mergeProjectTask(localTasksRef.current, result.task);
      localTasksRef.current = mergedTasks;
      setLocalTasks(mergedTasks);
      if (isProjectLifecycleStatus(result.projectStatus)) onProjectStatusChange?.(result.projectStatus);
      previousStatusesRef.current.delete(taskId);
      previousTasksRef.current.delete(taskId);
      setTaskPending(taskId, false);
      setAnnouncement(t("taskMoved", { name: taskTitle, status: targetLabel }));
    } catch (error) {
      const rollbackTask = previousTasksRef.current.get(taskId);
      const rollbackStatus = previousStatusesRef.current.get(taskId) ?? previousStatus;
      previousStatusesRef.current.delete(taskId);
      previousTasksRef.current.delete(taskId);
      confirmedStatusesRef.current.delete(taskId);
      const rolledBackTasks = rollbackTask
        ? mergeProjectTask(localTasksRef.current, rollbackTask)
        : setProjectTaskStatus(localTasksRef.current, taskId, rollbackStatus);
      localTasksRef.current = rolledBackTasks;
      setLocalTasks(rolledBackTasks);
      onProjectStatusChange?.(previousProjectStatus);
      setTaskPending(taskId, false);
      const message = describeTaskError(error, t("statusUpdateFailed"));
      const restoredMessage = getTaskActionErrorCode(error) === "savedRefreshFailed" ? message : t("statusRestored", { message });
      showBoardError(restoredMessage);
    }
  }

  async function persistCorrectionMove(task: ProjectTask, correctionId: string, targetStatus: WritableTaskStatus) {
    setTaskPending(task.id, true);
    setBoardError(null);
    try {
      const response = await fetch(`/api/tasks/${encodeURIComponent(task.id)}/corrections`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: targetStatus === "completed" ? "complete" : targetStatus === "in_progress" ? "resume" : "submit", correction_id: correctionId }),
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok || !isSuccessfulTaskStatusResponse(result)) throw createTaskActionError(result, response.status);
      const mergedTasks = mergeProjectTask(localTasksRef.current, result.task);
      localTasksRef.current = mergedTasks;
      setLocalTasks(mergedTasks);
      setAnnouncement(t("taskMoved", { name: task.title, status: statusLabels(targetStatus === "in_progress" ? "inProgress" : targetStatus) }));
      window.dispatchEvent(new Event("review-timer-change"));
    } catch (error) {
      showBoardError(describeTaskError(error, t("statusUpdateFailed")));
    } finally { setTaskPending(task.id, false); }
  }

  async function persistBulkTaskMove(source: BulkDragSource, targetStatus: WritableTaskStatus, targetLabel: string, previousTasks: ProjectTask[], previousProjectStatus: ProjectLifecycleStatus): Promise<boolean> {
    try {
      const sourceStatuses = [...new Set(previousTasks.filter((task) => source.taskIds.includes(task.id)).map((task) => task.status))];
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/tasks/bulk-status`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stage: source.stage, source_statuses: sourceStatuses, target_status: targetStatus, task_ids: source.taskIds }) });
      let result: unknown = null;
      try { result = await response.json(); } catch { /* handled below */ }
      if (!response.ok || !isSuccessfulBulkTaskStatusResponse(result)) throw createTaskActionError(result, response.status);
      const refreshedTasks = appendTasksInOrder(result.tasks, source.taskIds);
      localTasksRef.current = refreshedTasks;
      setLocalTasks(refreshedTasks);
      if (isProjectLifecycleStatus(result.projectStatus)) onProjectStatusChange?.(result.projectStatus);
      for (const taskId of source.taskIds) setTaskPending(taskId, false);
      setAnnouncement(locale === "uk" ? `${source.taskIds.length} задач переміщено до «${targetLabel}».` : `${source.taskIds.length} tasks moved to ${targetLabel}.`);
      if (source.kind === "selection") clearTaskSelection();
      return true;
    } catch (error) {
      localTasksRef.current = previousTasks;
      setLocalTasks(previousTasks);
      onProjectStatusChange?.(previousProjectStatus);
      for (const taskId of source.taskIds) setTaskPending(taskId, false);
      const message = describeTaskError(error, (locale === "uk" ? "Не вдалося перемістити пакет задач." : "The task batch could not be moved."));
      const restoredMessage = getTaskActionErrorCode(error) === "savedRefreshFailed" ? message : t("statusRestored", { message });
      showBoardError(restoredMessage);
      return false;
    }
  }

  async function moveTaskBatch(source: BulkDragSource, targetStatus: WritableTaskStatus): Promise<boolean> {
    const previousTasks = localTasksRef.current;
    const batch = getBulkMoveBatch(previousTasks, { stage: source.stage, taskIds: source.taskIds }, targetStatus);
    if (!batch || batch.taskIds.some((taskId) => pendingTaskIdsRef.current.has(taskId))) return false;
    const targetLabel = statusLabels(targetStatus === "in_progress" ? "inProgress" : targetStatus);
    const movingSource = { ...source, taskIds: batch.taskIds };
    for (const selectedId of batch.taskIds) setTaskPending(selectedId, true);
    setBoardError(null);
    setTaskContextMenu(null);
    const optimisticTasks = appendTasksInOrder(batch.taskIds.reduce((nextTasks, selectedId) => setProjectTaskStatus(nextTasks, selectedId, targetStatus), previousTasks), batch.taskIds);
    localTasksRef.current = optimisticTasks;
    setLocalTasks(optimisticTasks);
    onProjectStatusChange?.(getAutomaticProjectStatus(projectStatus, targetStatus, source.stage, stages));
    return persistBulkTaskMove(movingSource, targetStatus, targetLabel, previousTasks, projectStatus);
  }

  async function assignStageTasks(assignee: AssignableProjectMember, scope: BulkAssignmentScope, taskIds: string[]): Promise<boolean> {
    const previousTasks = localTasksRef.current;
    if (taskIds.length === 0 || taskIds.some((taskId) => pendingTaskIdsRef.current.has(taskId))) return false;
    for (const taskId of taskIds) setTaskPending(taskId, true);
    setBoardError(null);
    const optimisticTasks = previousTasks.map((task) => taskIds.includes(task.id)
      ? { ...task, assignee_id: assignee.id, assignee: { id: assignee.id, full_name: assignee.full_name, job_title: assignee.job_title, avatar_url: assignee.avatar_url } }
      : task);
    localTasksRef.current = optimisticTasks;
    setLocalTasks(optimisticTasks);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/tasks/bulk-assignee`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: optimisticTasks.find((task) => task.id === taskIds[0])?.stage, assignee_id: assignee.id, scope }),
      });
      let result: unknown = null;
      try { result = await response.json(); } catch { /* handled below */ }
      if (!response.ok || !isSuccessfulBulkTaskStageAssignmentResponse(result)) throw createTaskActionError(result, response.status);
      localTasksRef.current = result.tasks;
      setLocalTasks(result.tasks);
      for (const taskId of taskIds) setTaskPending(taskId, false);
      setAnnouncement(locale === "uk" ? `Виконавця призначено для ${taskIds.length} задач.` : `Assignee updated for ${taskIds.length} tasks.`);
      return true;
    } catch (error) {
      localTasksRef.current = previousTasks;
      setLocalTasks(previousTasks);
      for (const taskId of taskIds) setTaskPending(taskId, false);
      const message = describeTaskError(error, (locale === "uk" ? "Не вдалося призначити виконавця для задач етапу." : "The stage tasks could not be assigned."));
      showBoardError(message);
      return false;
    }
  }

  async function assignSelectedTasks(assignee: AssignableProjectMember): Promise<boolean> {
    const taskIds = taskSelection.taskIds;
    const stage = taskSelection.stage;
    const previousTasks = localTasksRef.current;
    if (!stage || taskIds.length === 0 || taskIds.some((taskId) => pendingTaskIdsRef.current.has(taskId))) return false;
    for (const taskId of taskIds) setTaskPending(taskId, true);
    setBoardError(null);
    const optimisticTasks = previousTasks.map((task) => taskIds.includes(task.id)
      ? { ...task, assignee_id: assignee.id, assignee: { id: assignee.id, full_name: assignee.full_name, job_title: assignee.job_title, avatar_url: assignee.avatar_url } }
      : task);
    localTasksRef.current = optimisticTasks;
    setLocalTasks(optimisticTasks);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/tasks/selected-assignee`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stage, assignee_id: assignee.id, task_ids: taskIds }) });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok || !isSuccessfulBulkTaskStageAssignmentResponse(result)) throw createTaskActionError(result, response.status);
      localTasksRef.current = result.tasks;
      setLocalTasks(result.tasks);
      for (const taskId of taskIds) setTaskPending(taskId, false);
      setAnnouncement(locale === "uk" ? `Виконавця призначено для ${taskIds.length} задач.` : `Assignee updated for ${taskIds.length} tasks.`);
      return true;
    } catch (error) {
      localTasksRef.current = previousTasks;
      setLocalTasks(previousTasks);
      for (const taskId of taskIds) setTaskPending(taskId, false);
      const message = describeTaskError(error, (locale === "uk" ? "Не вдалося призначити виконавця для вибраних задач." : "The selected tasks could not be assigned."));
      showBoardError(message);
      return false;
    }
  }

  async function setSelectedTaskReviewers(reviewerIds: string[]): Promise<boolean> {
    const taskIds = taskSelection.taskIds;
    const stage = taskSelection.stage;
    if (!stage || taskIds.length === 0 || taskIds.some((taskId) => pendingTaskIdsRef.current.has(taskId))) return false;
    for (const taskId of taskIds) setTaskPending(taskId, true);
    setBoardError(null);
    try {
      const singleTask = taskIds.length === 1 ? localTasksRef.current.find(task => task.id === taskIds[0]) : undefined;
      const round = singleTask ? getActiveTaskReview(singleTask) : null;
      const response = await fetch(round && singleTask ? `/api/tasks/${encodeURIComponent(singleTask.id)}/review` : `/api/projects/${encodeURIComponent(projectId)}/tasks/bulk-review`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(round
        ? { action: "reassign", round_id: round.id, reviewer_id: round.reviewer_id, reviewer_ids: reviewerIds }
        : { stage, task_ids: taskIds, reviewer_ids: reviewerIds }) });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) throw createTaskActionError(result, response.status);
      if (round && isSuccessfulTaskStatusResponse(result)) {
        localTasksRef.current = mergeProjectTask(localTasksRef.current, result.task);
        window.dispatchEvent(new Event("review-timer-change"));
      } else if (!round && isSuccessfulBulkTaskStageAssignmentResponse(result)) localTasksRef.current = result.tasks;
      else throw createTaskActionError(result, response.status);
      setLocalTasks(localTasksRef.current);
      setAnnouncement(t("bulkReviewSaved", { count: taskIds.length }));
      return true;
    } catch (error) {
      const message = describeTaskError(error, t("bulkReviewFailed"));
      showBoardError(message);
      return false;
    } finally {
      for (const taskId of taskIds) setTaskPending(taskId, false);
    }
  }

  async function setSelectedTaskPriority(priority: TaskPriority): Promise<boolean> {
    const taskIds = taskSelection.taskIds;
    const stage = taskSelection.stage;
    if (!stage || taskIds.length === 0 || taskIds.some((taskId) => pendingTaskIdsRef.current.has(taskId))) return false;
    for (const taskId of taskIds) setTaskPending(taskId, true);
    setBoardError(null);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/tasks/bulk-priority`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stage, task_ids: taskIds, priority }) });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok || !isSuccessfulBulkTaskStageAssignmentResponse(result)) throw createTaskActionError(result, response.status);
      localTasksRef.current = result.tasks;
      setLocalTasks(result.tasks);
      setAnnouncement(locale === "uk" ? `Пріоритет змінено для ${taskIds.length} задач.` : `Priority updated for ${taskIds.length} tasks.`);
      return true;
    } catch (error) {
      const message = describeTaskError(error, (locale === "uk" ? "Не вдалося змінити пріоритет вибраних задач." : "The selected task priorities could not be updated."));
      showBoardError(message);
      return false;
    } finally {
      for (const taskId of taskIds) setTaskPending(taskId, false);
    }
  }

  async function setSelectedTaskDeadline(deadline: TaskDeadlineInput): Promise<boolean> {
    const taskIds = taskSelection.taskIds;
    const stage = taskSelection.stage;
    if (!stage || taskIds.length === 0 || taskIds.some((taskId) => pendingTaskIdsRef.current.has(taskId))) return false;
    for (const taskId of taskIds) setTaskPending(taskId, true);
    setBoardError(null);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/tasks/bulk-deadline`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stage, task_ids: taskIds, ...deadline }) });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok || !isSuccessfulBulkTaskStageAssignmentResponse(result)) throw createTaskActionError(result, response.status);
      localTasksRef.current = result.tasks;
      setLocalTasks(result.tasks);
      for (const taskId of taskIds) setTaskPending(taskId, false);
      setAnnouncement(locale === "uk" ? `Дедлайн встановлено для ${taskIds.length} задач.` : `Deadline updated for ${taskIds.length} tasks.`);
      return true;
    } catch (error) {
      for (const taskId of taskIds) setTaskPending(taskId, false);
      const message = describeTaskError(error, (locale === "uk" ? "Не вдалося встановити дедлайн для вибраних задач." : "The selected task deadlines could not be updated."));
      showBoardError(message);
      return false;
    }
  }

  async function setStageSchedulePaused(stage: TaskStage, paused: boolean, reason: "waiting_for_client" | "internal_pause" | "other" | null = null) {
    if (savingScheduleStage) return;
    setSavingScheduleStage(stage);
    setBoardError(null);
    try {
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/tasks/stage-schedule-pause`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage, paused, reason }),
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok || !isSuccessfulStageSchedulePauseResponse(result)) {
        throw createTaskActionError(result, response.status);
      }
      localTasksRef.current = result.tasks;
      setLocalTasks(result.tasks);
      setLocalSchedulePause((current) => ({ ...current, [stage]: result.pause }));
      setAnnouncement(paused
        ? locale === "uk" ? "Графік етапу призупинено." : "Stage schedule paused."
        : locale === "uk" ? "Графік етапу відновлено." : "Stage schedule resumed.");
    } catch (error) {
      showBoardError(describeTaskError(error, locale === "uk" ? "Не вдалося змінити паузу графіка." : "The schedule pause could not be updated."));
    } finally {
      setSavingScheduleStage(null);
    }
  }

  async function updateStageProgressMethod(stage: TaskStage, method: StageProgressMethod) {
    if (savingProgressMethodStage || stageProgressMethods[stage] === method) return;
    setSavingProgressMethodStage(stage);
    setBoardError(null);
    try {
      const response = await fetch(`/api/projects/${projectId}/stages/${stage}/columns`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ progress_method: method }),
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok || !isSuccessfulStageProgressMethodResponse(result)) throw createTaskActionError(result, response.status);
      onStageProgressMethodChange(stage, result.progressMethod);
      setAnnouncement(locale === "uk" ? "Метод прогресу оновлено." : "Progress method updated.");
    } catch (error) {
      const message = describeTaskError(error, (locale === "uk" ? "Не вдалося зберегти метод прогресу." : "The progress method could not be saved."));
      showBoardError(message);
    } finally {
      setSavingProgressMethodStage(null);
    }
  }

  function handleDragStart(event: DragStartEvent) {
    const taskId = event.operation.source?.id;
    if (taskId === undefined) return;
    suppressSelectionClearRef.current = true;
    if (event.operation.source?.type === "project-task-bulk") {
      const data = event.operation.source?.data as { columnId?: unknown; stage?: unknown; taskIds?: unknown } | undefined;
      if (!data || !isBoardColumnId(String(data.columnId)) || !isTaskStage(String(data.stage)) || !Array.isArray(data.taskIds) || data.taskIds.some((id) => typeof id !== "string") || data.taskIds.length === 0) return;
      const columnId = String(data.columnId);
      const stage = String(data.stage);
      if (!isBoardColumnId(columnId) || !isTaskStage(stage)) return;
      const [onlyTaskId] = data.taskIds;
      const correctionTask = data.taskIds.length === 1 ? localTasksRef.current.find(task => task.id === onlyTaskId && getActiveCorrection(task)) : null;
      if (correctionTask) {
        clearTaskSelection();
        setActiveTaskId(correctionTask.id);
        setActiveBulkDrag(null);
        setBoardError(null);
        setAnnouncement(t("movingTask", { name: correctionTask.title }));
        return;
      }
      clearTaskSelection();
      setActiveBulkDrag({ columnId, kind: "column", stage, taskIds: data.taskIds });
      setBoardError(null);
      setAnnouncement(locale === "uk" ? `Переміщення ${data.taskIds.length} задач.` : `Moving ${data.taskIds.length} tasks.`);
      return;
    }
    const task = localTasksRef.current.find((item) => item.id === String(taskId));
    if (!task) return;
    suppressCardOpenRef.current = true;
    const selectedBatch = taskSelection.taskIds.includes(task.id)
      ? localTasksRef.current.filter((item) => taskSelection.taskIds.includes(item.id))
      : [];
    if (selectedBatch.length === taskSelection.taskIds.length && selectedBatch.length > 0 && selectedBatch.every((item) => item.status !== "completed" && canMoveTask({ assigneeId: item.assignee_id, currentUserId, isAdmin: canManageTasks, isProjectReadOnly: isProjectReadOnly || (projectStatus === "completed" && isWorkingStage(item.stage)) }))) {
      setActiveBulkDrag({ columnId: getBoardColumn(task.status), kind: "selection", previewOffset: getBulkPreviewOffset(event), stage: task.stage, taskIds: taskSelection.taskIds });
      setBoardError(null);
      setAnnouncement(locale === "uk" ? `Переміщення ${taskSelection.taskIds.length} задач.` : `Moving ${taskSelection.taskIds.length} tasks.`);
      return;
    }
    clearTaskSelection();
    setActiveTaskId(task.id);
    setBoardError(null);
    setAnnouncement(t("movingTask", { name: task.title }));
  }

  function handleDragEnd(event: DragEndEvent) {
    const taskId = event.operation.source?.id;
    const target = getDropTarget(event.operation.target?.id);
    const bulkSource = activeBulkDrag;
    const draggedTaskId = activeTaskId ?? taskId;
    setActiveTaskId(null);
    setActiveBulkDrag(null);
    window.setTimeout(() => {
      suppressCardOpenRef.current = false;
      suppressSelectionClearRef.current = false;
    }, 0);
    if (event.canceled || taskId === undefined || !target || !expandedStages[target.stage]) return;

    if (bulkSource) {
      if (!bulkSource || bulkSource.stage !== target.stage || bulkSource.columnId === target.columnId) return;
      const targetStatus = BOARD_COLUMNS.find((column) => column.id === target.columnId)?.status;
      if (!targetStatus) return;
      void moveTaskBatch(bulkSource, targetStatus);
      return;
    }

    const task = localTasksRef.current.find((item) => item.id === String(draggedTaskId));
    if (!task || pendingTaskIdsRef.current.has(task.id)) return;
    if (task.stage !== target.stage) return;
    moveTaskOnBoard(task, target.columnId);
  }

  function getMobileMoveColumns(task: ProjectTask) {
    return getTaskBoardMoveColumns({ task, currentUserId, isAdmin: canManageTasks,
      isProjectReadOnly: isProjectReadOnly || (projectStatus === "completed" && isWorkingStage(task.stage)),
      correctionsReadOnly: isProjectReadOnly || projectStatus === "archived", enabledStatuses: localStageColumns[task.stage] });
  }

  function moveMobileTask(taskId: string, columnId: BoardColumnId) {
    const task = localTasksRef.current.find(item => item.id === taskId);
    if (!task || pendingTaskIdsRef.current.has(taskId) || !getMobileMoveColumns(task).some(column => column.id === columnId)) return;
    moveTaskOnBoard(task, columnId);
  }

  function moveTaskOnBoard(task: ProjectTask, columnId: BoardColumnId) {
    const targetStatus = getTaskBoardDropStatus(task, columnId);
    if (!targetStatus) return;
    const correction = getActiveCorrection(task);
    if (correction) {
      if (!canDragTaskOnBoard({ task, currentUserId, isAdmin: canManageTasks, isProjectReadOnly: isProjectReadOnly || projectStatus === "completed", correctionsReadOnly: isProjectReadOnly || projectStatus === "archived" })) return;
      void persistCorrectionMove(task, correction.id, targetStatus);
      return;
    }
    const targetLabel = statusLabels(targetStatus === "in_progress" ? "inProgress" : targetStatus);
    if (!targetLabel) return;

    previousStatusesRef.current.set(task.id, task.status);
    previousTasksRef.current.set(task.id, task);
    setTaskPending(task.id, true);
    setBoardError(null);
    const optimisticTasks = setProjectTaskStatus(
      localTasksRef.current,
      task.id,
      targetStatus,
    );
    localTasksRef.current = optimisticTasks;
    setLocalTasks(optimisticTasks);
    onProjectStatusChange?.(getAutomaticProjectStatus(projectStatus, targetStatus, task.stage, stages));

    void persistTaskMove(
      task.id,
      task.title,
      targetStatus,
      targetLabel,
      task.status,
      projectStatus,
    );
  }

  function updateLocalTask(updatedTask: ProjectTask) {
    const mergedTasks = mergeProjectTask(localTasksRef.current, updatedTask);
    localTasksRef.current = mergedTasks;
    setLocalTasks(mergedTasks);
  }

  function removeLocalTask(taskId: string) {
    const nextTasks = localTasksRef.current.filter((task) => task.id !== taskId);
    localTasksRef.current = nextTasks;
    setLocalTasks(nextTasks);
    setSelectedTaskId((selectedId) => selectedId === taskId ? null : selectedId);
    setTaskSelection((current) => {
      const taskIds = current.taskIds.filter((selectedId) => selectedId !== taskId);
      return taskIds.length ? { stage: current.stage, taskIds, anchorId: current.anchorId === taskId ? undefined : current.anchorId } : { stage: null, taskIds };
    });
  }

  return (
    <section aria-labelledby="project-board-heading" data-board-appearance={minimalistBoard ? "minimalist" : "classic"} className={cn(styles.board, minimalistBoard && styles.minimalBoard)}>
      <div className={cn("mb-4", styles.boardHeader, visibleStages ? directionWorkspaceHeaderClass : "flex flex-wrap items-center justify-between gap-4")}>
        <div>
          <h2 id="project-board-heading" className={visibleStages ? directionWorkspaceHeadingClass : "font-semibold text-[var(--ui-text)]"}>{visibleStages ? t("directionBoard") : t("board")}</h2>
          <p className={cn("text-sm text-[var(--ui-text-muted)]", styles.boardInstructions)}>{!visibleStages ? `${t("boardInstructions")} ` : null}{t("boardSelectionHelp")}</p>
        </div>
        <div className={cn("flex flex-wrap items-center justify-end gap-2", styles.boardHeaderActions)}>
          {process.env.NODE_ENV === "development" ? <div role="group" aria-label={locale === "uk" ? "Порівняння прогресу етапів" : "Compare stage progress"} className={styles.variantSwitch}>
            {(["hairline", "wash"] as const).map((variant) => <button key={variant} type="button" aria-pressed={stageHeaderVariant === variant} onClick={() => setStageHeaderVariant(variant)} className={styles.variantOption}>{variant === "hairline" ? "Hairline" : "Wash"}</button>)}
          </div> : null}
          {canCreate && defaultTaskCreationStage ? <div className={styles.globalTaskCreate}><AddTaskDialog ref={addTaskDialogRef} allowedStages={taskCreationStages} productivityRoles={Object.fromEntries(stages.map(stage => [stage.stage, stage.productivityRole]))} stageNames={Object.fromEntries(stages.map((stage) => [stage.stage, stageName(stage.stage)]))} defaultStage={defaultTaskCreationStage} members={members} projectId={projectId} templates={templates} /></div> : null}
          <Popover.Root>
            <Popover.Trigger asChild>
              <button type="button" className="inline-flex size-9 items-center justify-center rounded-lg text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-surface-muted)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]" aria-label={boardActions}>
                <Ellipsis className="size-4" aria-hidden="true" />
              </button>
            </Popover.Trigger>
            <Popover.Portal>
              <Popover.Content align="end" sideOffset={6} className="z-50 min-w-52 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface)] p-1 shadow-[var(--ui-shadow-popover)]">
                {!isMobileBoard ? <button type="button" role="menuitemcheckbox" aria-checked={compactCards} onClick={() => setCompactCards((current) => !current)} className="flex min-h-9 w-full items-center gap-2 rounded-md px-3 text-left text-sm font-medium text-[var(--ui-text)] transition-colors hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">
                  <Check className={cn("size-4 shrink-0", compactCards ? "text-[var(--ui-text)]" : "invisible")} aria-hidden="true" />
                  {compactTaskCards}
                </button> : null}
                <button type="button" role="menuitemcheckbox" aria-checked={minimalistBoard} onClick={() => setMinimalistBoard((current) => !current)} className="flex min-h-9 w-full items-center gap-2 rounded-md px-3 text-left text-sm font-medium text-[var(--ui-text)] transition-colors hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">
                  <Check className={cn("size-4 shrink-0", minimalistBoard ? "text-[var(--ui-text)]" : "invisible")} aria-hidden="true" />
                  {minimalistBoardLabel}
                </button>
              </Popover.Content>
            </Popover.Portal>
          </Popover.Root>
        </div>
      </div>
      {boardError ? <ActionErrorToast key={boardError.id} message={boardError.message} dismissLabel={t("dismissActionError")} onDismiss={() => setBoardError(null)} /> : null}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{announcement}</div>
      <DragDropProvider sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
        <div key={visibleStages?.join(":") ?? "all"} className="space-y-3">
          {stages.filter((item) => item.isEnabled && (!visibleStages || visibleStages.includes(item.stage))).map(({ stage }) => {
            const isStageReadOnly = isProjectReadOnly || (projectStatus === "completed" && isWorkingStage(stage));
            const canCreateInStage = canCreate && taskCreationStages.includes(stage);
            const canApplyTemplate = canCreateInStage && !localSchedulePause[stage] && localStageColumns[stage].includes("todo");
            const hasStageSchedule = localTasks.some((task) => task.stage === stage && task.schedule);
            const pause = localSchedulePause[stage];
            const pauseReason = pause?.reason === "waiting_for_client" ? t("schedulePauseReasonClient")
              : pause?.reason === "internal_pause" ? t("schedulePauseReasonInternal")
              : pause?.reason === "other" ? t("schedulePauseReasonOther") : null;
            const isExpanded = expandedStages[stage];
            const hasActiveCorrection = localTasks.some(task => task.stage === stage && getActiveCorrection(task));
            const enabledColumns = BOARD_COLUMNS.filter((column) => localStageColumns[stage].includes(column.status) || hasActiveCorrection && (column.status === "in_progress" || column.status === "internal_review" || groupsByStage[stage][column.id].some(task => getActiveCorrection(task))));
            const taskCount = groupsByStage[stage].todo.length
              + groupsByStage[stage]["in-progress"].length
              + groupsByStage[stage]["internal-review"].length
              + groupsByStage[stage]["client-review"].length
              + groupsByStage[stage].done.length;
            const progress = showProgress && isWorkingStage(stage) ? stageProgress[stage] : null;
            return (
              <section key={stage} className={cn(styles.stagePanel, "rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)]")}>
                <div className={cn("flex min-h-12 cursor-pointer items-center gap-2 px-4", stageHeaderVariant === "wash" && "rounded-xl", styles.stageHeader)} data-stage-expanded={isExpanded} onClick={() => toggleStage(stage)}>
                  {progress ? stageHeaderVariant === "hairline" ? <div className={styles.stageHairline} role="progressbar" aria-label={`${stageName(stage)} ${progress.progressPercent}%`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.progressPercent}>
                    <span aria-hidden="true" className={styles.stageProgressFill} style={{ width: `${progress.progressPercent}%` }} />
                    {progress.progressPercent > 0 && progress.progressPercent < 100 ? <span aria-hidden="true" className={styles.stageRailMarker} style={{ left: `${progress.progressPercent}%` }} /> : null}
                  </div> : <div className={styles.stageWash} role="progressbar" aria-label={`${stageName(stage)} ${progress.progressPercent}%`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress.progressPercent} style={{ width: `${progress.progressPercent}%` }} /> : null}
                  <div className={cn("flex min-w-0 items-center gap-3", styles.stageHeading)}>
                    <button
                      type="button"
                      aria-controls={`project-stage-${stage}`}
                      aria-expanded={isExpanded}
                      onClick={(event) => { event.stopPropagation(); toggleStage(stage); }}
                      className="min-w-0 shrink py-3 text-left font-semibold text-[var(--ui-text)] outline-none transition-colors hover:text-[var(--ui-text-secondary)] focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] focus-visible:ring-inset"
                    >
                      {stageName(stage)}
                      <ChevronDown className={cn(styles.stageToggleIcon, isExpanded && "rotate-180")} aria-hidden="true" />
                    </button>
                    {pause ? <Tooltip content={`${t("schedulePausedStage")}${pauseReason ? ` · ${pauseReason}` : ""} · ${formatDateOnly(pause.startedOn, locale)}`}><span className={cn("min-w-0 max-w-64 truncate rounded-full bg-[var(--ui-info-surface)] px-2 py-0.5 text-xs font-medium text-[var(--ui-info-text)]", styles.stagePauseBadge)} tabIndex={0}>{t("schedulePausedStage")}{pauseReason ? ` · ${pauseReason}` : ""}</span></Tooltip> : null}
                  </div>
                  {progress || workTime ? <div className={styles.stageMetrics} data-show-progress={showProgress}>
                    {progress ? <span className="inline-flex shrink-0 flex-col whitespace-nowrap">
                      <span className="flex items-center gap-1.5 text-xs leading-4 text-[var(--ui-text-secondary)]"><Gauge className="size-3 shrink-0" aria-hidden="true" />{t("progress")}</span>
                      <span className="text-xl leading-5 font-semibold tabular-nums text-[var(--ui-text)]">{progress.progressPercent}<span className="ms-0.5 text-xs font-medium text-[var(--ui-text-secondary)]">%</span></span>
                    </span> : null}
                    {workTime ? <ProjectWorkTimeSummary className={styles.stageWorkTime} minutes={workTimeByStage.get(stage) ?? { taskMinutes: 0, reviewMinutes: 0 }} ownTimeOnly={workTime.ownTimeOnly} /> : null}
                  </div> : null}
                  <span onClick={(event) => event.stopPropagation()} className="ui-numeric ms-auto shrink-0 rounded-full bg-[var(--ui-surface)] px-2 py-0.5 text-xs font-medium text-[var(--ui-text-secondary)]">{taskCount}</span>
                  <div className={cn("flex shrink-0 items-center gap-2", styles.stageHeaderActions)} onClick={(event) => event.stopPropagation()}>
                  {canManageTasks && !isStageReadOnly ? <StageAssigneePopover currentUserId={currentUserId} members={members} onAssign={assignStageTasks} stage={stage} tasks={localTasks.filter((task) => task.stage === stage)} /> : null}
                  {canCreateInStage ? <Tooltip content={t("addTask")}><button type="button" onClick={() => addTaskDialogRef.current?.open(stage)} className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-surface-strong)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]" aria-label={t("addTask")}>
                    <Plus className="size-4" aria-hidden="true" />
                  </button></Tooltip> : null}
                  {canManageTasks && !isStageReadOnly ? <Popover.Root>
                    <Tooltip content={configureColumns}><Popover.Trigger asChild><button type="button" className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-surface-strong)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]" aria-label={configureColumns}><Ellipsis className="size-4" aria-hidden="true" /></button></Popover.Trigger></Tooltip>
                    <Popover.Portal><Popover.Content align="end" sideOffset={8} collisionPadding={12} className={styles.stageMenu} aria-label={stageName(stage)}>
                      <div className={styles.stageMenuActions}>
                        <button type="button" disabled={pendingTaskIds.size > 0} onClick={() => setEditingStage(stage)}><ListTodo aria-hidden="true"/>{stageEditorT("title")}</button>
                        {canApplyTemplate ? <button type="button" onClick={() => setTemplateStage(stage)}><Layers aria-hidden="true"/>{projectTemplatesT("applyStageAction")}</button> : null}
                        {localSchedulePause[stage] ? <>
                          <p>{t("schedulePausedSince", { date: formatDateOnly(localSchedulePause[stage].startedOn, locale) })}</p>
                          <button type="button" disabled={savingScheduleStage === stage} onClick={() => void setStageSchedulePaused(stage, false)}><Play aria-hidden="true"/>{t("resumeSchedule")}</button>
                        </> : hasStageSchedule ? <>
                          <button type="button" disabled={savingScheduleStage === stage} onClick={() => void setStageSchedulePaused(stage, true)}><Pause aria-hidden="true"/>{t("pauseSchedule")}</button>
                          <p>{t("pauseReasonOptional")}</p>
                          {([{ reason: "waiting_for_client", icon: MessageCircle, label: "schedulePauseReasonClient" }, { reason: "internal_pause", icon: Clock3, label: "schedulePauseReasonInternal" }, { reason: "other", icon: MoreHorizontal, label: "schedulePauseReasonOther" }] as const).map(({ reason, icon: Icon, label }) => <button key={reason} type="button" disabled={savingScheduleStage === stage} onClick={() => void setStageSchedulePaused(stage, true, reason)} className={styles.stageMenuSecondary}><Icon aria-hidden="true"/>{t(label)}</button>)}
                        </> : null}
                        <button type="button" onClick={() => setSettingsStage(stage)}><Columns3 aria-hidden="true"/>{configureColumns}</button>
                      </div>
                      {isWorkingStage(stage) ? <fieldset className={styles.progressMethods} aria-disabled={savingProgressMethodStage !== null} aria-busy={savingProgressMethodStage === stage}>
                        <legend>{progressMethodLabel}{savingProgressMethodStage === stage ? <LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true"/> : null}</legend>
                        {progressMethodOptions.map(({ value, icon: Icon }) => <label key={value} className={styles.progressMethodOption}>
                          <Icon className={styles.progressMethodIcon} aria-hidden="true"/>
                          <span className="min-w-0 flex-1"><span className={styles.progressMethodName}>{progressMethodsT(`${value}.label`)}</span><span className={styles.progressMethodDescription} id={`progress-${stage}-${value}-description`}>{progressMethodsT(`${value}.description`)}</span></span>
                          <input type="radio" name={`progress-method-${stage}`} value={value} aria-label={progressMethodsT(`${value}.label`)} aria-describedby={`progress-${stage}-${value}-description`} checked={(stageProgressMethods[stage] ?? "equal") === value} onChange={() => void updateStageProgressMethod(stage, value)}/>
                        </label>)}
                      </fieldset> : null}
                    </Popover.Content></Popover.Portal>
                  </Popover.Root> : null}
                  <button
                    type="button"
                    aria-controls={`project-stage-${stage}`}
                    aria-expanded={isExpanded}
                    onClick={(event) => { event.stopPropagation(); toggleStage(stage); }}
                    className={cn("inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-surface-strong)] hover:text-[var(--ui-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]", styles.stageChevron)}
                    aria-label={stageName(stage)}
                  >
                    <ChevronDown className={cn("size-4 transition-transform duration-200", isExpanded && "rotate-180")} aria-hidden="true" />
                  </button>
                  </div>
                </div>
                <StageContent stage={stage} expanded={isExpanded} keepMounted={activeTaskId !== null || activeBulkDrag !== null} mobile={isMobileBoard}>
                  {isMobileBoard ? <MobileStageTasks columns={enabledColumns} groups={groupsByStage[stage]} getMoveColumns={getMobileMoveColumns} onMove={moveMobileTask} onFilterChange={filter => setMobileStatusFilters(current => ({ ...current, [stage]: filter }))} onOpen={openTaskDrawer} pendingTaskIds={pendingTaskIds} selectedFilter={mobileStatusFilters[stage] ?? "all"} stage={stage} stageLabel={stageName(stage)} /> : (
                    <div data-task-board-scroll className={cn("overflow-x-auto border-t p-3", stageHeaderVariant === "hairline" ? "border-t-transparent" : "border-t-[var(--ui-border-subtle)]")} onClick={(event) => { if (!suppressSelectionClearRef.current && event.target instanceof Element && !event.target.closest("[data-task-card]")) clearTaskSelection(); }}>
                      <div className="grid min-w-0 gap-4" style={{ gridTemplateColumns: `repeat(${enabledColumns.length}, minmax(12rem, 1fr))` }}>
                      {enabledColumns.map((column) => (
                        <BoardColumn
                          activeBulkDrag={activeBulkDrag}
                          key={column.id}
                          activeTask={activeTask}
                          canManageTasks={canManageTasks}
                          compactCards={compactCards}
                          columnId={column.id}
                          currentUserId={currentUserId}
                          isProjectReadOnly={isStageReadOnly || !localStageColumns[stage].includes(column.status)}
                          correctionsReadOnly={isProjectReadOnly || projectStatus === "archived"}
                          label={statusLabels(column.status === "in_progress" ? "inProgress" : column.status)}
                          onOpenTask={openTaskDrawer}
                          onTaskContextMenu={openTaskContextMenu}
                          onSelectTask={(task, range) => selectTask(task, range ? enabledColumns.flatMap(column =>
                            groupsByStage[stage][column.id].filter(item => !pendingTaskIdsRef.current.has(item.id)).map(item => item.id)) : undefined)}
                          pendingTaskIds={pendingTaskIds}
                          selectedTaskIds={selectedTaskIdSet}
                          shouldSuppressOpen={() => suppressCardOpenRef.current}
                          stage={stage}
                          status={column.status}
                          tasks={groupsByStage[stage][column.id]}
                        />
                      ))}
                      </div>
                    </div>
                  )}
                </StageContent>
              </section>
            );
          })}
        </div>
        <DragOverlay dropAnimation={null} className={minimalistBoard ? styles.minimalBoard : undefined}>
          {() => {
            if (activeTask) return <TaskCardContent compact={compactCards} task={activeTask} isOverlay showGrip />;
            if (!activeBulkDrag) return null;
            const sourceStatus = BOARD_COLUMNS.find((column) => column.id === activeBulkDrag.columnId)?.status ?? "todo";
            const sourceLabel = statusLabels(sourceStatus === "in_progress" ? "inProgress" : sourceStatus);
            const bulkDragStyle = getTaskStatusBulkDragStyle(sourceStatus);
            return <div className={cn("w-60 rounded-xl border p-3.5 shadow-[var(--ui-shadow-popover)]", bulkDragStyle.previewClassName)} style={activeBulkDrag.previewOffset ? { transform: `translate(${activeBulkDrag.previewOffset.x}px, ${activeBulkDrag.previewOffset.y}px)` } : undefined}><div className="flex items-start gap-2.5"><span className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-md border border-current/20 bg-[color-mix(in_srgb,currentColor_8%,transparent)]"><GripVertical className="size-4" aria-hidden="true" /></span><div className="min-w-0"><p className="truncate text-sm font-semibold leading-5">{sourceLabel}</p><p className="mt-0.5 text-xs font-medium leading-4 opacity-80">{locale.startsWith("uk") ? `Перемістити ${formatTaskCount(activeBulkDrag.taskIds.length, locale)}` : `Move ${formatTaskCount(activeBulkDrag.taskIds.length, locale)}`}</p></div></div></div>;
          }}
        </DragOverlay>
      </DragDropProvider>
      {taskContextMenu && taskSelection.stage && taskSelection.taskIds.length > 0 ? <BulkTaskContextMenu
        canManageTasks={canManageTasks && !selectedStageIsReadOnly}
        canMoveSelection={canMoveSelection}
        canConfigureReviews={selectedTasks.length === taskSelection.taskIds.length && selectedTasks.every((task) => canConfigureTaskReview(task) && (selectedTasks.length === 1 || !getActiveTaskReview(task)))}
        selectedTasks={selectedTasks}
        onReviewers={setSelectedTaskReviewers}
        enabledStatuses={localStageColumns[taskSelection.stage]}
        members={members}
        onAssign={assignSelectedTasks}
        onClear={() => { clearTaskSelection(); setAnnouncement(locale === "uk" ? "Вибір знято." : "Selection cleared."); }}
        onClose={() => setTaskContextMenu(null)}
        onDeadline={setSelectedTaskDeadline}
        onMove={(status) => {
          const sourceTask = selectedTasks[0];
          if (!sourceTask) return Promise.resolve(false);
          return moveTaskBatch({ columnId: getBoardColumn(sourceTask.status), kind: "selection", stage: sourceTask.stage, taskIds: taskSelection.taskIds }, status);
        }}
        onPriority={setSelectedTaskPriority}
        position={taskContextMenu}
        selectedCount={taskSelection.taskIds.length}
        selectedStatuses={new Set(selectedTasks.map((task) => task.status))}
      /> : null}
      {settingsStage ? <StageColumnsDialog columns={localStageColumns[settingsStage]} onClose={() => setSettingsStage(null)} onSaved={(columns) => { setLocalStageColumns((current) => ({ ...current, [settingsStage]: columns })); setSettingsStage(null); }} projectId={projectId} stage={settingsStage} /> : null}
      {editingStage ? <StageTaskEditor projectId={projectId} stage={editingStage} stageName={stageName(editingStage)} tasks={localTasks.filter((task) => task.stage === editingStage)} templates={templates} canCreate={canCreate && taskCreationStages.includes(editingStage) && localStageColumns[editingStage].includes("todo")} onClose={() => setEditingStage(null)} onSaved={(nextTasks) => { if (nextTasks) { localTasksRef.current = nextTasks; setLocalTasks(nextTasks); } clearTaskSelection(); setAnnouncement(stageEditorT("saved")); setEditingStage(null); }} /> : null}
      {templateStage ? <ProjectTemplateStageDialog destinationStage={templateStage} destinationStageName={stageName(templateStage)} onApplied={(nextTasks, createdCount) => { localTasksRef.current = nextTasks; setLocalTasks(nextTasks); setAnnouncement(projectTemplatesT("appliedStage", { count: createdCount, stage: stageName(templateStage) })); setTemplateStage(null); }} onClose={() => setTemplateStage(null)} projectId={projectId} templates={projectTemplates} /> : null}
      {selectedTask ? <TaskDetailsDrawer
        key={selectedTask.id}
        canManageTasks={canManageTasks}
        currentUserId={currentUserId}
        isOpen={isTaskDrawerOpen}
        isProjectReadOnly={isProjectReadOnly || (projectStatus === "completed" && isWorkingStage(selectedTask.stage))}
        projectStatus={projectStatus}
        members={members}
        onClose={closeTaskDrawer}
        onExited={clearExitedTask}
        onTaskDeleted={removeLocalTask}
        onProjectStatusUpdated={onProjectStatusChange}
        onTaskUpdated={updateLocalTask}
        configuredStages={(taskStageOptions ?? stages).filter((stage) => stage.isEnabled)}
        stageColumns={localStageColumns}
        task={selectedTask}
        templates={templates}
      /> : null}
    </section>
  );
}
