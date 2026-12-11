"use client";

import * as Popover from "@radix-ui/react-popover";
import { CalendarDays, Check, ChevronDown, CircleMinus, CircleX, Clock3, Ellipsis, Flag, Layers3, Minus, Pencil, RotateCcw, Ruler, SlidersHorizontal, Trash2, UserRound, Users, X } from "lucide-react";
import { useEffect, useRef, useState, type TextareaHTMLAttributes } from "react";
import { useLocale, useTranslations } from "next-intl";
import { useProjectWorkspaceRouter as useRouter } from "@/components/projects/project-workspace-navigation";
import { deleteProjectTask } from "@/app/(app)/projects/[projectId]/task-actions";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { Dialog } from "@/components/ui/dialog";
import { Drawer } from "@/components/ui/drawer";
import { FormField, Input, Textarea } from "@/components/ui/form-field";
import { Select, SelectItem } from "@/components/ui/select";
import { UserAvatar } from "@/components/ui/user-avatar";
import { TaskPriorityIcon, taskPrioritySelectItem, taskStatusSelectItem } from "@/components/tasks/task-select-presentation";
import type { AssignableProjectMember } from "@/data/queries/project-members";
import { isValidChecklistWeightInput } from "@/lib/checklist-interaction";
import { getChecklistAutosaveStore, type ChecklistChange } from "@/lib/checklist-autosave";
import { BOARD_COLUMNS, canEditTaskDetails, canEditTaskWork, getOptimisticTaskForStatus, isTaskStatus } from "@/lib/tasks";
import { getTaskDeadlinePresentation, toTaskDeadlineInputs, type TaskDeadlineInput } from "@/lib/task-deadlines";
import { TaskCollaboratorMultiSelect } from "@/components/tasks/task-collaborator-multi-select";
import { TaskFieldLabel } from "@/components/tasks/task-field-label";
import { TaskPersonSelect } from "@/components/tasks/task-person-select";
import { getActiveCorrection, getTaskDisplayStatus } from "@/lib/task-corrections";
import { TaskReviewSection } from "@/components/tasks/task-review-section";
import { getActiveTaskReview, getTaskReviewerIds } from "@/lib/task-reviews";
import { TaskDeadlineEditor } from "@/components/tasks/task-deadline-editor";
import { calculateTaskProgress } from "@/lib/project-progress";
import { cn, formatDate, formatDateOnlyDayMonth, formatNumber } from "@/lib/utils";
import { getCurrentStatusDuration } from "@/lib/dashboard";
import type { TaskEditField } from "@/lib/validation/task";
import { TASK_PRIORITY_VALUES } from "@/types/tasks";
import { getStageLabel, isTaskStage, TASK_STAGES } from "@/lib/task-stages";
import type { ConfiguredProjectStage, ProjectStageColumns } from "@/data/queries/project-stage-columns";
import { getTaskStatusBadgeStyle } from "@/lib/semantic-styles";
import type { ProjectTask, TaskChecklistItem } from "@/types/tasks";
import { isProjectLifecycleStatus, type ProjectLifecycleStatus } from "@/lib/project-lifecycle";
import { getCanonicalRoleTranslationKey } from "@/lib/professional-roles";
import type { StudioChecklistTemplate } from "@/lib/studio-checklist-templates";
import { TaskCorrectionsSection } from "@/components/tasks/task-corrections-section";
import { TaskSpentTime } from "@/components/tasks/task-spent-time";
import { TaskComments } from "@/components/tasks/task-comments";
import { Tooltip } from "@/components/ui/tooltip";

type TaskEditResponse =
  | { success: true; task: ProjectTask; projectStatus: string }
  | { success?: false; formError?: string; fieldErrors?: Partial<Record<TaskEditField, string>> };

function isTaskEditResponse(value: unknown): value is TaskEditResponse {
  return typeof value === "object" && value !== null && "success" in value;
}

type TaskWorkResponse = { success: true; task: ProjectTask } | { success?: false; formError?: string };
function isTaskWorkResponse(value: unknown): value is TaskWorkResponse {
  return typeof value === "object" && value !== null && "success" in value;
}

function makeFormValues(task: ProjectTask): {
  title: string;
  description: string;
  assignee_id: string | null;
  collaborator_ids: string[];
  priority: ProjectTask["priority"];
  stage: ProjectTask["stage"];
  deadlines: TaskDeadlineInput[];
  completed_area_m2: string;
  include_in_productivity: boolean;
  progress_weight: string;
  completed_at: string;
  reviewer_ids: string[];
} {
  return {
    title: task.title,
    description: task.description ?? "",
    assignee_id: task.assignee_id,
    collaborator_ids: task.collaborators.map((collaborator) => collaborator.id),
    priority: task.priority,
    stage: task.stage,
    deadlines: toTaskDeadlineInputs(task.deadlines ?? []),
    completed_area_m2: task.completed_area_m2?.toString() ?? "",
    include_in_productivity: task.include_in_productivity ?? true,
    progress_weight: task.progress_weight.toString(),
    completed_at: task.completed_at ?? "",
    reviewer_ids: getTaskReviewerIds(task),
  };
}

export function TaskDetailsDrawer({
  canManageTasks,
  currentUserId,
  isProjectReadOnly: projectReadOnly,
  isOpen,
  members,
  onClose,
  onExited,
  onTaskDeleted,
  onTaskUpdated,
  onProjectStatusUpdated,
  projectStatus,
  stageColumns,
  configuredStages,
  task,
  templates = [],
}: {
  canManageTasks: boolean;
  currentUserId: string;
  isProjectReadOnly: boolean;
  isOpen: boolean;
  members: AssignableProjectMember[];
  onClose: () => void;
  onExited: () => void;
  onTaskDeleted?: (taskId: string) => void;
  onTaskUpdated: (task: ProjectTask) => void;
  onProjectStatusUpdated?: (status: ProjectLifecycleStatus) => void;
  projectStatus?: ProjectLifecycleStatus;
  stageColumns?: ProjectStageColumns;
  configuredStages?: ConfiguredProjectStage[];
  task: ProjectTask;
  templates?: StudioChecklistTemplate[];
}) {
  const isProjectReadOnly = projectReadOnly || (task.directionStatus === "completed" && task.stageKind === "work");
  const router = useRouter();
  const t = useTranslations("Tasks");
  const checklistT = useTranslations("Checklists");
  const templatesT = useTranslations("Templates");
  const statusT = useTranslations("Status");
  const priorityT = useTranslations("Priority");
  const stagesT = useTranslations("TaskStages");
  const validation = useTranslations("Validation");
  const roles = useTranslations("Roles");
  const roleLabel = (value: string) => { const roleKey = getCanonicalRoleTranslationKey(value); return roleKey ? roles(roleKey) : value; };
  const locale = useLocale();
  const panelRef = useRef<HTMLDivElement>(null);
  const checklistStoreRef = useRef<ReturnType<typeof getChecklistAutosaveStore> | null>(null);
  if (!checklistStoreRef.current) checklistStoreRef.current = getChecklistAutosaveStore(task.id);
  const checklistStore = checklistStoreRef.current;
  checklistStore.seed(task);
  const taskRef = useRef(task);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [showDiscardPrompt, setShowDiscardPrompt] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<TaskEditField, string>>>({});
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [, setChecklistRevision] = useState(0);
  const [manualProgress, setManualProgress] = useState(task.production_completion.toString());
  const [isEditingManualProgress, setIsEditingManualProgress] = useState(false);
  const [values, setValues] = useState(() => makeFormValues(task));
  const [isApplyingChecklistTemplate, setIsApplyingChecklistTemplate] = useState(false);
  const statusLabel = (status: ProjectTask["status"]) => statusT(status === "in_progress" ? "inProgress" : status);
  const enabledTaskStatuses = stageColumns?.[task.stage] ?? BOARD_COLUMNS.map((column) => column.status);
  const activeCorrection = getActiveCorrection(task);
  const displayStatus = getTaskDisplayStatus(task);
  const currentStatusDuration = activeCorrection ? null : getCurrentStatusDuration(task.currentStatusEnteredAt ?? null, new Date().toISOString());
  const currentStatusDurationLabel = currentStatusDuration === null ? null : currentStatusDuration.days === 0 && currentStatusDuration.hours === 0 ? t("statusDurationUnderHour") : currentStatusDuration.days === 0 ? t("statusDurationHours", { count: currentStatusDuration.hours }) : t("statusDurationDaysHours", { days: currentStatusDuration.days, hours: currentStatusDuration.hours });

  const canEditTaskFields = canEditTaskDetails({ isAdmin: canManageTasks, isProjectReadOnly });
  const canEditCompletionAccounting = canManageTasks && task.status === "completed" && projectStatus !== "archived";
  const canEdit = canEditTaskFields || canEditCompletionAccounting;
  const canUpdateStatus = task.status !== "completed" && !isProjectReadOnly
    && (canManageTasks || task.assignee_id === currentUserId);
  const canEditWork = canEditTaskWork({ assigneeId: task.assignee_id, currentUserId, isAdmin: canManageTasks, isProjectReadOnly, status: task.status });
  taskRef.current = task;
  const checklistSnapshot = checklistStore.getSnapshot();
  const displayedChecklistItems = checklistSnapshot.items;
  const taskProgress = calculateTaskProgress({ ...task, checklist_items: displayedChecklistItems });
  const isDirty = JSON.stringify(values) !== JSON.stringify(makeFormValues(task));

  useEffect(() => {
    panelRef.current?.focus();
  }, []);

  useEffect(() => {
    return checklistStore.subscribe(() => {
      setChecklistRevision((revision) => revision + 1);
      onTaskUpdated({ ...taskRef.current, checklist_items: checklistStore.getSnapshot().items });
    });
  }, [checklistStore, onTaskUpdated]);

  function requestClose() {
    if (isSaving) return;
    if (isEditing && isDirty) {
      setShowDiscardPrompt(true);
      return;
    }
    onClose();
  }

  function discardChangesAndClose() {
    if (isSaving) return;
    onClose();
  }

  async function deleteTask() {
    if (isDeleting) return;
    setIsDeleting(true);
    setFormError(null);
    try {
      const result = await deleteProjectTask(task.id);
      if (!result.success) {
        setFormError(result.formError ?? t("deleteFailed"));
        return;
      }
      onTaskDeleted?.(task.id);
      setIsDeleteDialogOpen(false);
      onClose();
    } catch {
      setFormError(t("deleteFailed"));
    } finally {
      setIsDeleting(false);
    }
  }

  async function saveTaskDetails() {
    if (canEditCompletionAccounting && !isDirty) {
      setIsEditing(false);
      setShowDiscardPrompt(false);
      return;
    }
    setIsSaving(true);
    setFormError(null);
    setFieldErrors({});
    setSuccessMessage(null);

    try {
      const original = makeFormValues(task);
      const updatedInclusion = values.include_in_productivity === original.include_in_productivity ? undefined : values.include_in_productivity;
      const accountingOnly = canEditCompletionAccounting && (!canEditTaskFields || JSON.stringify({
        ...values, completed_at: original.completed_at, include_in_productivity: original.include_in_productivity,
      }) === JSON.stringify(original));
      const endpoint = `/api/tasks/${encodeURIComponent(task.id)}`;
      const response = await fetch(accountingOnly ? `${endpoint}/completion-date` : endpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(accountingOnly
          ? { completed_at: values.completed_at === original.completed_at ? undefined : values.completed_at, include_in_productivity: updatedInclusion }
          : { ...values, include_in_productivity: updatedInclusion, deadlines: toTaskDeadlineInputs(values.deadlines), review_round_id: getActiveTaskReview(task)?.id, review_reviewer_id: getActiveTaskReview(task)?.reviewer_id }),
      });
      let result: unknown = null;
      try {
        result = await response.json();
      } catch {
        // The safe fallback below covers malformed API responses.
      }
      if (response.ok && isTaskEditResponse(result) && result.success) {
        onTaskUpdated(result.task);
        const reviewersChanged = JSON.stringify(values.reviewer_ids) !== JSON.stringify(makeFormValues(task).reviewer_ids);
        if (reviewersChanged) window.dispatchEvent(new Event("review-timer-change"));
        if (task.schedule || reviewersChanged) router.refresh();
        checklistStore.seed(result.task);
        if (isProjectLifecycleStatus(result.projectStatus)) onProjectStatusUpdated?.(result.projectStatus);
        setValues(makeFormValues(result.task));
        setIsEditing(false);
        setSuccessMessage(t("taskChangesSaved"));
      } else {
        const errorResult = isTaskEditResponse(result) && !result.success ? result : null;
        setFormError(errorResult?.fieldErrors?.include_in_productivity ? null : errorResult?.formError ?? t("updateFailed"));
        setFieldErrors(errorResult?.fieldErrors ?? {});
      }
    } catch {
      setFormError(t("updateFailed"));
    } finally {
      setIsSaving(false);
    }
  }

  async function saveEmployeeStatus(status: string) {
    if (!isTaskStatus(status)) {
      setFormError(t("updateFailed"));
      return;
    }
    setIsSaving(true);
    setFormError(null);
    setSuccessMessage(null);
    const updatedTask = getOptimisticTaskForStatus(task, status);
    onTaskUpdated(updatedTask);
    try {
      const response = await fetch(`/api/tasks/${encodeURIComponent(task.id)}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      let result: unknown = null;
      try {
        result = await response.json();
      } catch {
        // The safe fallback below covers malformed API responses.
      }
      if (!response.ok || typeof result !== "object" || result === null || !("success" in result) || result.success !== true || !("projectStatus" in result) || typeof result.projectStatus !== "string") {
        onTaskUpdated(task);
        checklistStore.seed(task);
        const formError = typeof result === "object" && result !== null && "formError" in result && typeof result.formError === "string"
          ? result.formError
          : t("updateFailed");
        setFormError(formError);
        return;
      }
      if (isTaskWorkResponse(result) && result.success) {
        onTaskUpdated(result.task);
        if (task.schedule) router.refresh();
        checklistStore.seed(result.task);
      }
      setSuccessMessage(t("statusSaved"));
      if (isProjectLifecycleStatus(result.projectStatus)) onProjectStatusUpdated?.(result.projectStatus);
    } catch {
      onTaskUpdated(task);
      checklistStore.seed(task);
      setFormError(t("updateFailed"));
    } finally {
      setIsSaving(false);
    }
  }

  async function mutateTaskWork(url: string, init: RequestInit, success: string) {
    setIsSaving(true); setFormError(null); setSuccessMessage(null);
    try {
      const response = await fetch(url, init);
      let result: unknown = null;
      try { result = await response.json(); } catch { /* Safe fallback below. */ }
      if (!response.ok || !isTaskWorkResponse(result) || !result.success) {
        throw new Error(isTaskWorkResponse(result) && !result.success ? result.formError ?? t("updateFailed") : t("updateFailed"));
      }
      onTaskUpdated(result.task);
      setManualProgress(result.task.production_completion.toString());
      setSuccessMessage(success);
      return true;
    } catch (cause) {
      setFormError(cause instanceof Error ? cause.message : t("updateFailed"));
      return false;
    } finally { setIsSaving(false); }
  }

  async function saveManualProgress() {
    const saved = await mutateTaskWork(`/api/tasks/${encodeURIComponent(task.id)}/progress`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ production_completion: manualProgress }) }, t("progressSaved"));
    if (saved) setIsEditingManualProgress(false);
  }

  function updateChecklistItem(itemId: string, change: ChecklistChange, immediate = false) {
    const update = change.title === undefined ? change : { ...change, title: change.title.trim() };
    checklistStore.update(taskRef.current, itemId, update, immediate);
  }

  async function deleteChecklistItem(itemId: string) {
    setSuccessMessage(null);
    await checklistStore.remove(taskRef.current, itemId);
  }

  async function assignChecklistTemplate(templateId: string) {
    if (isApplyingChecklistTemplate || templateId === (task.checklist_template_id ?? "")) return;
    setIsApplyingChecklistTemplate(true);
    setFormError(null);
    setSuccessMessage(null);
    try {
      const response = await fetch(`/api/tasks/${encodeURIComponent(task.id)}/checklist`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ checklist_template_id: templateId || null }),
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok || !isTaskWorkResponse(result) || !result.success) {
        throw new Error(checklistT("autosaveFailed"));
      }
      taskRef.current = result.task;
      checklistStore.seed(result.task, true);
      onTaskUpdated(result.task);
    } catch {
      setFormError(checklistT("autosaveFailed"));
    } finally {
      setIsApplyingChecklistTemplate(false);
    }
  }

  const productivitySetting = task.status !== "cancelled" ? <div className="mt-3">
    <label className="flex min-h-9 items-center gap-2 text-sm">
      <input type="checkbox" checked={values.include_in_productivity} disabled={isSaving} aria-describedby="task-edit-productivity-help" aria-invalid={Boolean(fieldErrors.include_in_productivity)} onChange={(event) => setValues((current) => ({ ...current, include_in_productivity: event.target.checked }))} className="size-4 shrink-0 accent-[var(--ui-action-primary)]" />
      <span>{t("includeInProductivity")}</span>
    </label>
    <p id="task-edit-productivity-help" role={fieldErrors.include_in_productivity ? "alert" : undefined} className="pl-6 text-xs text-[var(--ui-text-muted)]">{t(fieldErrors.include_in_productivity ? "productivityChangeFailed" : task.status === "completed" ? "completedTaskProductivityHelp" : "includeInProductivityHelp")}</p>
  </div> : null;
  const reviewSection = <TaskReviewSection task={task} canManageTasks={canManageTasks} currentUserId={currentUserId} isEditing={isEditing} isReadOnly={isProjectReadOnly} disabled={isSaving} reviewerIds={values.reviewer_ids} onReviewersChange={(reviewer_ids) => setValues((current) => ({ ...current, reviewer_ids }))} className={isEditing ? "mt-3 border-b-0 border-t border-[var(--ui-border-subtle)] pt-3 pb-0" : undefined} fieldError={fieldErrors.reviewer_ids} onPendingChange={setIsSaving} onUpdated={(updatedTask, updatedProjectStatus) => {
    onTaskUpdated(updatedTask);
    checklistStore.seed(updatedTask);
    if (isProjectLifecycleStatus(updatedProjectStatus)) onProjectStatusUpdated?.(updatedProjectStatus);
    router.refresh();
  }} />;

  return (
    <Drawer isOpen={isOpen} onClose={() => { if (!isDeleteDialogOpen) requestClose(); }} onExited={onExited} initialFocusRef={panelRef} title={t("taskDetails")} className="w-full max-w-[40rem]">
      <div
        ref={panelRef}
        tabIndex={-1}
        className="flex h-full min-h-0 flex-col bg-[var(--ui-surface)] text-[var(--ui-text)] outline-none"
      >
        <header className="sticky top-0 z-10 border-b border-[var(--ui-border-subtle)] bg-[var(--ui-surface)] px-5 py-4 sm:px-6">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <h2 id="task-details-title" className="break-words text-xl font-semibold leading-7 text-[var(--ui-text)]">{task.title}</h2>
              <div className="mt-2 flex flex-wrap gap-2">
                <span className={cn(getTaskStatusBadgeStyle(displayStatus).className, "inline-flex items-center rounded-md border-0 px-2 py-1 text-xs font-medium")}>{statusLabel(displayStatus)}</span>
                {currentStatusDurationLabel ? <span className="inline-flex items-center gap-1 self-center text-xs text-[var(--ui-text-muted)]"><Clock3 className="size-3" aria-hidden="true" />{t("currentStatusDuration", { duration: currentStatusDurationLabel })}</span> : null}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {canEdit && !isEditing ? <Tooltip content={t("editTask")}><Button type="button" size="sm" variant="ghost" disabled={isSaving || isDeleting} onClick={() => setIsEditing(true)} aria-label={t("editTask")} className="size-9 p-0">
                <Pencil className="size-4" aria-hidden="true" />
              </Button></Tooltip> : null}
              {canManageTasks ? <Popover.Root><Popover.Trigger asChild><button type="button" disabled={isSaving || isDeleting} aria-label={t("taskActions")} className="flex size-9 items-center justify-center rounded-[var(--ui-radius-control)] text-[var(--ui-text-secondary)] transition-colors hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] disabled:cursor-not-allowed disabled:opacity-50"><Ellipsis className="size-4" aria-hidden="true" /></button></Popover.Trigger><Popover.Portal><Popover.Content align="end" sideOffset={8} className="z-[70] min-w-40 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-1 shadow-[var(--ui-shadow-popover)]"><button type="button" onClick={() => setIsDeleteDialogOpen(true)} className="flex min-h-10 w-full items-center gap-2 rounded-[calc(var(--ui-radius-control)-2px)] px-3 text-left text-sm font-medium text-[var(--ui-danger-text)] transition-colors hover:bg-[var(--ui-danger-surface)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"><Trash2 className="size-4" aria-hidden="true" />{t("deleteTask")}</button></Popover.Content></Popover.Portal></Popover.Root> : null}
              <Button type="button" size="sm" variant="ghost" disabled={isSaving || isDeleting} onClick={requestClose} aria-label={t("closeTaskDetails")} className="size-9 p-0">
                <X className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
        </header>
        <main className="@container min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          {successMessage ? <p role="status" className="mb-3 rounded-xl bg-[var(--ui-success-surface)] px-3 py-2 text-sm text-[var(--ui-success-text)]">{successMessage}</p> : null}
          {formError ? <p role="alert" className="mb-3 rounded-xl bg-[var(--ui-danger-surface)] px-3 py-2 text-sm text-[var(--ui-danger-text)]">{formError}</p> : null}
          {isEditing ? (
            <div className="space-y-5">
              {!canEditTaskFields ? <section aria-labelledby="task-edit-completion-date">
                <h3 id="task-edit-completion-date" className="text-sm font-semibold text-[var(--ui-text)]">{t("taskInformation")}</h3>
                <div className="mt-2">
                  <FormField label={t("completionDate")} error={fieldErrors.completed_at ? validation("correctFields") : undefined}>
                    <DatePicker value={values.completed_at} disabled={isSaving} invalid={Boolean(fieldErrors.completed_at)} locale={locale} onValueChange={(completed_at) => setValues((current) => ({ ...current, completed_at }))} />
                  </FormField>
                </div>
                {productivitySetting}
              </section> : null}
              {canEditTaskFields ? <>
              <section aria-labelledby="task-edit-main-information">
                <h3 id="task-edit-main-information" className="sr-only">{t("taskInformation")}</h3>
                <div className="space-y-3">
                  <FormField label={t("title")} error={fieldErrors.title ? validation("correctFields") : undefined}>
                    <Input className="font-semibold" autoComplete="off" value={values.title} maxLength={200} disabled={isSaving} onChange={(event) => setValues({ ...values, title: event.target.value })} />
                  </FormField>
                  <FormField label={t("description")} optional optionalLabel={t("optional")} error={fieldErrors.description ? validation("correctFields") : undefined}>
                    <AutoGrowingTextarea autoComplete="off" value={values.description} maxLength={5000} disabled={isSaving} onChange={(event) => setValues({ ...values, description: event.target.value })} />
                  </FormField>
                </div>
              </section>
              <section aria-labelledby="task-edit-planning" className="border-t border-[var(--ui-border-subtle)] pt-4">
                <h3 id="task-edit-planning" className="sr-only">{t("taskDetails")}</h3>
                <div className="grid gap-3 @md:grid-cols-2">
                  <FormField as="div" label={<TaskFieldLabel label={t("assignee")} icon={UserRound} />} error={fieldErrors.assignee_id ? validation("correctFields") : undefined}>
                    <TaskPersonSelect label={t("assignee")} value={values.assignee_id ?? ""} emptyLabel={t("unassigned")} disabled={isSaving} people={members} roleLabel={roleLabel} onChange={(assigneeId) => setValues((current) => ({ ...current, assignee_id: assigneeId || null, collaborator_ids: current.collaborator_ids.filter((id) => id !== assigneeId) }))} />
                  </FormField>
                  <FormField as="div" label={<TaskFieldLabel label={t("coAssignees")} icon={Users} />} error={fieldErrors.collaborator_ids ? validation("correctFields") : undefined}>
                    <TaskCollaboratorMultiSelect assigneeId={values.assignee_id} disabled={isSaving} members={members} selectedIds={values.collaborator_ids} onSelectedIdsChange={(collaborator_ids) => setValues((current) => ({ ...current, collaborator_ids }))} />
                  </FormField>
                </div>
                {reviewSection}
                <div className="mt-4 grid gap-3 @md:grid-cols-2">
                  <FormField label={<TaskFieldLabel label={t("priority")} icon={Flag} />}>
                    <Select aria-label={t("priority")} value={values.priority} disabled={isSaving} onValueChange={(nextPriority) => setValues({ ...values, priority: nextPriority })}>
                      {TASK_PRIORITY_VALUES.map((priority) => taskPrioritySelectItem(priority, priorityT(priority)))}
                    </Select>
                  </FormField>
                  <FormField label={<TaskFieldLabel label={t("stage")} icon={Layers3} />}>
                    <Select aria-label={t("stage")} value={values.stage} disabled={isSaving || Boolean(task.schedule)} onValueChange={(stage) => { if (isTaskStage(stage)) setValues((current) => ({ ...current, stage })); }}>
                      {(configuredStages ?? TASK_STAGES.map((stage) => ({ stage, displayName: null }))).map(({ stage, displayName }) => <SelectItem key={stage} value={stage}>{getStageLabel(stage, stagesT, displayName)}</SelectItem>)}
                    </Select>
                  </FormField>
                  <section aria-labelledby="task-edit-progress" className="contents">
                    <h3 id="task-edit-progress" className="sr-only">{t("progress")}</h3>
                    <FormField as="div" className="gap-1" label={<TaskFieldLabel label={`${t("taskArea")} (${t("areaUnit")})`} icon={Ruler} htmlFor="task-edit-area" help={t("taskAreaEditHelp")} />} error={fieldErrors.completed_area_m2 ? validation("correctFields") : undefined}>
                      <Input id="task-edit-area" autoComplete="off" type="number" min="0.01" step="0.01" inputMode="decimal" value={values.completed_area_m2} disabled={isSaving} onChange={(event) => setValues({ ...values, completed_area_m2: event.target.value })} />
                    </FormField>
                    <FormField as="div" className="gap-1" label={<TaskFieldLabel label={t("progressWeight")} icon={SlidersHorizontal} htmlFor="task-edit-weight" help={t("progressWeightHelp")} />} error={fieldErrors.progress_weight ? validation("correctFields") : undefined}>
                      <Input id="task-edit-weight" autoComplete="off" type="number" min="0.01" max="1000" step="0.01" inputMode="decimal" value={values.progress_weight} disabled={isSaving} onChange={(event) => setValues({ ...values, progress_weight: event.target.value })} />
                    </FormField>
                  </section>
                  {canManageTasks && task.status === "completed" ? <FormField label={t("completionDate")} error={fieldErrors.completed_at ? validation("correctFields") : undefined}>
                    <DatePicker value={values.completed_at} disabled={isSaving} invalid={Boolean(fieldErrors.completed_at)} locale={locale} onValueChange={(completed_at) => setValues((current) => ({ ...current, completed_at }))} />
                  </FormField> : null}
                </div>
                {productivitySetting}
                <TaskDeadlineEditor className="mt-4 border-t-0 pt-0" deadlines={values.deadlines} disabled={isSaving} scheduledReview={Boolean(task.schedule)} error={fieldErrors.deadlines} locale={locale} onChange={(deadlines) => setValues((current) => ({ ...current, deadlines }))} statusLabel={statusLabel} />
              </section>
              <section aria-labelledby="task-edit-checklist" className="border-t border-[var(--ui-border-subtle)] pt-4">
                <div><h3 id="task-edit-checklist" className="text-sm font-semibold text-[var(--ui-text)]">{checklistT("checklist")}</h3><p className="mt-1 text-xs leading-4 text-[var(--ui-text-muted)]">{checklistT("description")}</p></div>
                <FormField className="mt-2 gap-1 text-xs" label={templatesT("checklistTemplate")}>
                  <Select value={task.checklist_template_id ?? ""} disabled={!canEditWork || isSaving || isApplyingChecklistTemplate || checklistSnapshot.pendingItemIds.size > 0} onValueChange={(templateId) => void assignChecklistTemplate(templateId)}>
                    <SelectItem value="">{templatesT("noChecklistTemplate")}</SelectItem>
                    {templates.filter((template) => !template.archivedAt || template.id === task.checklist_template_id).map((template) => <SelectItem key={template.id} value={template.id} disabled={Boolean(template.archivedAt)}>{template.name}</SelectItem>)}
                  </Select>
                </FormField>
                {checklistSnapshot.error ? <p role="alert" className="mt-2 text-sm text-[var(--ui-danger-text)]">{checklistT("autosaveFailed")}</p> : null}
                {checklistSnapshot.items.length ? <ul className="mt-2 divide-y divide-[var(--ui-border-subtle)] border-y border-[var(--ui-border-subtle)]">{checklistSnapshot.items.map((item) => <ChecklistItemEditorRow key={item.id} item={item} canEdit={canEditWork && !isApplyingChecklistTemplate} pending={checklistSnapshot.pendingItemIds.has(item.id)} onDelete={deleteChecklistItem} onUpdate={updateChecklistItem} />)}</ul> : <p className="mt-2 flex min-h-9 items-center rounded-lg border border-dashed border-[var(--ui-border-strong)] px-3 py-2 text-xs leading-4 text-[var(--ui-text-muted)]">{checklistT("empty")}</p>}
              </section>
              </> : null}
            </div>
          ) : (
            <div className="space-y-6">
              <section aria-labelledby="task-progress-heading">
                <div className="flex items-end justify-between gap-3"><h3 id="task-progress-heading" className="text-sm font-semibold text-[var(--ui-text)]">{t("progress")}</h3><span className="ui-numeric text-lg font-semibold text-[var(--ui-text)]">{formatNumber(taskProgress.presentedOverallPercent, locale)}%</span></div>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-[var(--ui-progress-track)]" role="progressbar" aria-label={t("overallProgressAria", { name: task.title })} aria-valuemin={0} aria-valuemax={100} aria-valuenow={taskProgress.presentedOverallPercent}><div className="h-full rounded-full bg-[var(--ui-action-primary)] transition-[width] duration-300 ease-out motion-reduce:transition-none" style={{ width: `${taskProgress.overallPercent}%` }} /></div>
                {task.status === "in_progress" && displayedChecklistItems.length === 0 ? <div className="mt-4 border-t border-[var(--ui-border-subtle)] pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm font-medium text-[var(--ui-text-secondary)]">{t("manualProduction")}</span><div className="flex items-center gap-2"><span className="ui-numeric text-sm font-semibold text-[var(--ui-text)]">{formatNumber(taskProgress.presentedProductionPercent, locale)}%</span>{canEditWork && !isEditingManualProgress ? <Button type="button" size="sm" variant="ghost" disabled={isSaving} onClick={() => setIsEditingManualProgress(true)}>{t("change")}</Button> : null}</div></div>
                  {isEditingManualProgress ? <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center"><input id={`manual-progress-${task.id}`} aria-label={t("manualProductionCompletion")} type="range" min="0" max="100" step="1" value={manualProgress} disabled={isSaving} onChange={(event) => setManualProgress(event.target.value)} className="min-h-11 flex-1 accent-[var(--ui-action-primary)]" /><div className="flex items-center gap-2"><input aria-label={t("manualProductionPercentage")} type="number" min="0" max="100" step="1" value={manualProgress} disabled={isSaving} onChange={(event) => setManualProgress(event.target.value)} className="ui-form-control h-11 w-20 rounded-lg border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] px-2 text-right ui-numeric" /><span className="text-sm text-[var(--ui-text-muted)]">%</span><Button type="button" size="sm" variant="outline" disabled={isSaving} onClick={() => { setManualProgress(task.production_completion.toString()); setIsEditingManualProgress(false); }}>{t("cancel")}</Button><Button type="button" size="sm" disabled={isSaving || Number(manualProgress) === task.production_completion} onClick={() => void saveManualProgress()}>{t("save")}</Button></div></div> : null}
                </div> : task.status === "review" ? <p className="mt-3 text-xs text-[var(--ui-text-secondary)]">{t("productionAwaitingApproval")}</p> : task.status === "completed" ? <p className="mt-3 text-xs text-[var(--ui-text-secondary)]">{t("productionApproved")}</p> : null}
              </section>
              {reviewSection}
              {displayedChecklistItems.length ? <section className="border-t border-[var(--ui-border-subtle)] pt-5" aria-labelledby="task-checklist-heading">
                <div className="flex items-end justify-between gap-3"><h3 id="task-checklist-heading" className="text-sm font-semibold text-[var(--ui-text)]">{checklistT("checklist")}</h3><span className="ui-numeric text-xs font-medium text-[var(--ui-text-secondary)]">{t("checklistProgress", { completed: taskProgress.completedChecklistCount, total: taskProgress.checklistCount })}</span></div>
                {checklistSnapshot.error ? <p role="alert" className="mt-3 text-sm text-[var(--ui-danger-text)]">{checklistT("autosaveFailed")}</p> : null}
                <ul className="mt-3 divide-y divide-[var(--ui-border-subtle)] border-y border-[var(--ui-border-subtle)]">{displayedChecklistItems.map((item) => <ChecklistItemRow key={item.id} item={item} canToggle={canEditWork} pending={checklistSnapshot.pendingItemIds.has(item.id)} onToggle={(is_completed) => updateChecklistItem(item.id, { is_completed }, true)} onToggleNotNeeded={(is_not_needed) => updateChecklistItem(item.id, { is_not_needed }, true)} />)}</ul>
              </section> : null}
              {task.description?.trim() ? <section>
                <h3 className="text-sm font-semibold text-[var(--ui-text)]">{t("description")}</h3>
                <p className="mt-2 max-w-prose whitespace-pre-wrap text-sm leading-7 text-[var(--ui-text-secondary)] [overflow-wrap:anywhere]">{task.description}</p>
              </section> : null}
              {isOpen ? <TaskComments key={task.id} taskId={task.id} currentUserId={currentUserId} locale={locale} readOnly={isProjectReadOnly} /> : null}
              <section className="border-t border-[var(--ui-border-subtle)] pt-5">
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
                  <h3 className="text-sm font-semibold text-[var(--ui-text)]">{t("taskInformation")}</h3>
                  {isOpen ? <TaskSpentTime key={task.id} taskId={task.id} /> : null}
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-x-5 gap-y-5 text-sm">
                  <div><dt className="text-xs text-[var(--ui-text-muted)]"><TaskFieldLabel label={t("assignee")} icon={UserRound} /></dt><dd className="mt-2 flex min-w-0 items-start gap-2 font-medium text-[var(--ui-text)]">{task.assignee ? <><UserAvatar decorative imageUrl={task.assignee.avatar_url} name={task.assignee.full_name} size="boardCard" /><span className="min-w-0 break-words leading-6">{task.assignee.full_name}</span></> : <span className="font-normal text-[var(--ui-text-muted)]">{t("unassigned")}</span>}</dd></div>
                  <div><dt className="text-xs text-[var(--ui-text-muted)]"><TaskFieldLabel label={t("coAssignees")} icon={Users} /></dt><dd className="mt-2"><TaskCollaboratorSummary collaborators={task.collaborators} emptyLabel={t("noCollaborators")} /></dd></div>
                  <div><dt className="text-xs text-[var(--ui-text-muted)]"><TaskFieldLabel label={t("stage")} icon={Layers3} /></dt><dd className="mt-1 font-medium text-[var(--ui-text)]">{getStageLabel(task.stage, stagesT, task.stageName)}</dd></div>
                  <div><dt className="text-xs text-[var(--ui-text-muted)]"><TaskFieldLabel label={t("priority")} icon={Flag} /></dt><dd className="mt-1.5 inline-flex items-center gap-1.5 font-medium text-[var(--ui-text)]"><TaskPriorityIcon priority={task.priority} />{priorityT(task.priority)}</dd></div>
                  {task.schedule ? <div className="col-span-2"><dt className="text-xs text-[var(--ui-text-muted)]"><TaskFieldLabel label={t("schedule")} icon={CalendarDays} /></dt><dd className="mt-1 space-y-1 text-sm text-[var(--ui-text)]">
                    <p>{t("scheduleDuration", { count: task.schedule.expected_workdays })}</p>
                    <details className="group">
                      <summary className="w-fit cursor-pointer list-none font-medium marker:hidden focus-visible:rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">{t("scheduleDue")}: {formatDateOnlyDayMonth(task.schedule.current_due, locale)}{task.schedule.current_due > task.schedule.baseline_due ? <span className="ml-2 text-xs font-normal text-[var(--ui-text-secondary)]">{t("scheduleDrift", { count: scheduleWorkdayDrift(task.schedule.baseline_due, task.schedule.current_due) })}</span> : null}<ChevronDown className="ml-1 inline size-3 text-[var(--ui-text-muted)] transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" /></summary>
                      <p className="mt-1 text-xs text-[var(--ui-text-muted)]">{t("scheduleBaseline")}: {formatDate(task.schedule.baseline_start, locale)} – {formatDate(task.schedule.baseline_due, locale)}<br />{t("scheduleCurrent")}: {formatDate(task.schedule.current_start, locale)} – {formatDate(task.schedule.current_due, locale)}</p>
                    </details>
                    {task.schedule.is_paused ? <p className="text-xs text-[var(--ui-text-secondary)]">{t("schedulePaused")}</p> : task.schedule.is_blocked ? <p className="text-xs text-[var(--ui-text-secondary)]">{t("scheduleWaitingFor")}: {task.schedule.predecessors.filter((predecessor) => !predecessor.scheduleCompleted).map((predecessor) => predecessor.title).join(", ")}</p> : null}
                  </dd></div> : null}
                  <div><dt className="text-xs text-[var(--ui-text-muted)]"><TaskFieldLabel label={t("deadlines")} icon={CalendarDays} /></dt><dd className="mt-2"><TaskDeadlineSummary deadlines={task.deadlines ?? []} locale={locale} noDeadlinesLabel={t("noDueDate")} schedule={task.schedule} status={task.status} statusLabel={statusLabel} /></dd></div>
                  <div><dt className="text-xs text-[var(--ui-text-muted)]"><TaskFieldLabel label={t("taskArea")} icon={Ruler} /></dt><dd className="mt-1.5 ui-numeric text-base font-semibold text-[var(--ui-text)]">{task.completed_area_m2 !== null ? <>{formatNumber(task.completed_area_m2, locale)} <span className="text-sm font-normal text-[var(--ui-text-secondary)]">{t("areaUnit")}</span></> : <span className="text-sm font-normal text-[var(--ui-text-muted)]">—</span>}</dd></div>
                </dl>
                <dl className="mt-5 grid grid-cols-2 gap-x-5 gap-y-3 border-t border-[var(--ui-border-subtle)] pt-4 text-xs text-[var(--ui-text-muted)]">
                  <div><dt className="text-[var(--ui-text-muted)]">{t("createdBy")}</dt><dd className="mt-2 flex min-w-0 items-center gap-2 text-[var(--ui-text-secondary)]">{task.creator ? <><UserAvatar decorative imageUrl={task.creator.avatar_url} name={task.creator.full_name} size="boardCard" /><span className="min-w-0 break-words">{task.creator.full_name}</span></> : t("unknown")}</dd></div>
                  <div><dt className="text-[var(--ui-text-muted)]">{t("created")}</dt><dd className="mt-2 leading-7 text-[var(--ui-text-secondary)]">{formatDate(task.created_at, locale)}</dd></div>
                  {task.status === "completed" && task.completed_at ? <div><dt className="text-[var(--ui-text-muted)]">{t("originalCompletionDate")}</dt><dd className="mt-1 font-medium text-[var(--ui-text)]">{formatDate(task.completed_at, locale)}</dd></div> : null}
                </dl>
              </section>
              <TaskCorrectionsSection task={task} currentUserId={currentUserId} canManageTasks={canManageTasks} isReadOnly={projectStatus === "archived"} canCancelCompletion={!isProjectReadOnly} disabled={isSaving} onPendingChange={setIsSaving} onUpdated={updatedTask => { onTaskUpdated(updatedTask); checklistStore.seed(updatedTask); router.refresh(); }} />
              {!canManageTasks && canUpdateStatus && !(task.requires_review && task.status === "internal_review") ? <section className="border-t border-[var(--ui-border-subtle)] pt-5">
                <label className="grid gap-1.5 text-sm font-semibold text-[var(--ui-text)]">{t("updateStatus")}
                  <Select value={task.status} disabled={isSaving} onValueChange={(status) => void saveEmployeeStatus(status)} className="font-normal">
                    {taskStatusSelectItem(task.status, statusLabel(task.status))}
                    {BOARD_COLUMNS.filter((column) => column.status !== task.status && enabledTaskStatuses.includes(column.status)).map((column) => taskStatusSelectItem(column.status, statusLabel(column.status)))}
                  </Select>
                </label>
              </section> : null}
            </div>
          )}
        </main>
        {canEdit && isEditing ? <footer className="sticky bottom-0 flex flex-col gap-2 border-t border-[var(--ui-border)] bg-[var(--ui-surface)] px-5 py-3 shadow-[var(--ui-shadow-sticky)] sm:px-6">
          {showDiscardPrompt ? <div className="rounded-xl bg-[var(--ui-warning-surface)] px-3 py-2 text-sm text-[var(--ui-warning-text)]">{t("unsavedChanges")}
            <div className="mt-2 flex justify-end gap-2"><Button type="button" size="sm" variant="outline" disabled={isSaving} onClick={discardChangesAndClose}>{t("discardChanges")}</Button><Button type="button" size="sm" disabled={isSaving} onClick={() => void saveTaskDetails()}>{t("saveChanges")}</Button></div>
          </div> : null}
          <div className="flex justify-end gap-3"><Button type="button" variant="outline" disabled={isSaving} onClick={() => { setValues(makeFormValues(task)); setIsEditing(false); setFieldErrors({}); setFormError(null); setShowDiscardPrompt(false); }}>{t("cancel")}</Button><Button type="button" disabled={isSaving} onClick={() => void saveTaskDetails()}>{isSaving ? t("saving") : t("saveChanges")}</Button></div>
        </footer> : null}
        <Dialog ariaLabel={t("deleteTask")} closeDisabled={isDeleting} closeLabel={t("closeTaskDeleteConfirmation")} description={t("deleteTaskDescription", { name: task.title })} isOpen={isDeleteDialogOpen} onRequestClose={() => { if (!isDeleting) setIsDeleteDialogOpen(false); }} title={t("deleteTask")} className="max-w-md">
          <div className="p-4 sm:p-6"><div className="flex justify-end gap-3"><Button type="button" variant="outline" disabled={isDeleting} onClick={() => setIsDeleteDialogOpen(false)}>{t("cancel")}</Button><Button type="button" disabled={isDeleting} onClick={() => void deleteTask()} className="bg-[var(--ui-danger-text)] text-white hover:opacity-90">{isDeleting ? t("deleting") : t("deleteTask")}</Button></div></div>
        </Dialog>
      </div>
    </Drawer>
  );
}

function TaskDeadlineSummary({ deadlines, locale, noDeadlinesLabel, schedule, status, statusLabel }: {
  deadlines: NonNullable<ProjectTask["deadlines"]>;
  locale: string;
  noDeadlinesLabel: string;
  schedule?: ProjectTask["schedule"];
  status: ProjectTask["status"];
  statusLabel: (status: ProjectTask["status"]) => string;
}) {
  const t = useTranslations("Tasks");
  const deadlinesWithState = getTaskDeadlinePresentation({ status, deadlines, schedule }, new Date().toISOString().slice(0, 10));

  if (!deadlinesWithState.length) return <span className="font-medium text-[var(--ui-text)]">{noDeadlinesLabel}</span>;

  return <ul className="space-y-1.5">
    {deadlinesWithState.map(({ deadline, state }) => {
      const workflowStyle = getTaskStatusBadgeStyle(deadline.target_status);
      const isCompleted = state === "completed_on_time" || state === "completed_late";
      const isCompletedLate = state === "completed_late";
      const isOverdue = state === "overdue";
      return <li key={deadline.id} className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-sm", isCompleted && "text-[var(--ui-text-muted)]")}>
        {isCompletedLate ? <CircleX aria-label="Completed late" className="size-4 shrink-0 text-[var(--ui-danger-text)]" /> : isCompleted ? <Check aria-label="Completed on time" className="size-4 shrink-0 text-[var(--ui-success-text)]" /> : null}
        <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", workflowStyle.className, isCompleted && "opacity-70")}>{statusLabel(deadline.target_status)}</span>
        <span className={cn("ui-numeric font-medium", isCompleted && "line-through", (isOverdue || isCompletedLate) && "text-[var(--ui-danger-text)]")}>{formatDate(deadline.due_date, locale)}</span>
        {state === "blocked" || state === "paused" ? <span className="text-xs text-[var(--ui-info-text)]">{locale === "uk" ? state === "paused" ? "Пауза графіка" : "Очікує попередні задачі" : state === "paused" ? "Schedule paused" : "Waiting for predecessors"}</span> : null}
        {state === "unrecorded" ? <span className="text-xs text-[var(--ui-text-muted)]">{t("scheduleHandoffUnrecorded")}</span> : null}
      </li>;
    })}
  </ul>;
}

function AutoGrowingTextarea({ className, value, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 240)}px`;
    textarea.style.overflowY = textarea.scrollHeight > 240 ? "auto" : "hidden";
  }, [value]);

  return <Textarea ref={textareaRef} value={value} rows={2} className={cn("min-h-[4.5rem] max-h-60 resize-none", className)} {...props} />;
}

function TaskCollaboratorSummary({ collaborators, emptyLabel }: {
  collaborators: ProjectTask["collaborators"];
  emptyLabel: string;
}) {
  if (!collaborators.length) return <span className="font-normal text-[var(--ui-text-muted)]">{emptyLabel}</span>;

  if (collaborators.length <= 2) {
    return <div className="flex flex-wrap gap-x-3 gap-y-1.5">
      {collaborators.map((collaborator) => <span key={collaborator.id} className="flex min-w-0 items-center gap-1.5 font-medium text-[var(--ui-text)]"><UserAvatar decorative imageUrl={collaborator.avatar_url} name={collaborator.full_name} size="board" /><span className="truncate">{collaborator.full_name}</span></span>)}
    </div>;
  }

  const visibleCollaborators = collaborators.slice(0, 3);
  const hiddenCollaborators = collaborators.slice(3);
  return <div className="flex items-center" aria-label={collaborators.map((collaborator) => collaborator.full_name).join(", ")}>
    <div className="flex -space-x-1.5">
      {visibleCollaborators.map((collaborator) => <Tooltip content={collaborator.full_name} key={collaborator.id}><span tabIndex={0} className="rounded-full ring-2 ring-[var(--ui-surface)]"><UserAvatar decorative imageUrl={collaborator.avatar_url} name={collaborator.full_name} size="boardCard" /></span></Tooltip>)}
      <Tooltip content={hiddenCollaborators.map((collaborator) => collaborator.full_name).join(", ")}><span tabIndex={0} className="inline-flex size-7 items-center justify-center rounded-full bg-[var(--ui-surface-strong)] text-[10px] font-semibold text-[var(--ui-text-secondary)] ring-2 ring-[var(--ui-surface)]">+{hiddenCollaborators.length}</span></Tooltip>
    </div>
  </div>;
}

function ChecklistItemAction({ canEdit, item, onToggleNotNeeded }: { canEdit: boolean; item: TaskChecklistItem; onToggleNotNeeded: (isNotNeeded: boolean) => void }) {
  const t = useTranslations("Checklists");
  if (!canEdit) return null;
  const label = t(item.is_not_needed ? "markPending" : "markNotNeeded");
  const Icon = item.is_not_needed ? RotateCcw : CircleMinus;
  return <Tooltip content={label}><button type="button" aria-label={label} onClick={() => onToggleNotNeeded(!item.is_not_needed)} className="flex size-9 shrink-0 items-center justify-center rounded-[var(--ui-radius-control)] text-[var(--ui-text-muted)] opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"><Icon className="size-4" aria-hidden="true" /></button></Tooltip>;
}

function ChecklistItemRow({ canToggle, item, onToggle, onToggleNotNeeded, pending }: {
  canToggle: boolean;
  item: TaskChecklistItem;
  onToggle: (isCompleted: boolean) => void;
  onToggleNotNeeded: (isNotNeeded: boolean) => void;
  pending: boolean;
}) {
  const t = useTranslations("Checklists");
  return <li className="group py-2.5">
    <div className="flex min-w-0 items-center gap-2">
      <label className="flex size-11 shrink-0 items-center justify-center text-[var(--ui-text-secondary)]">
        {item.is_not_needed ? <span className="flex size-5 items-center justify-center rounded border border-[var(--ui-border-strong)] text-[var(--ui-text-muted)]" role="img" aria-label={t("notNeeded")}><Minus className="size-3.5" aria-hidden="true" /></span> : <input type="checkbox" checked={item.is_completed} disabled={!canToggle} onChange={(event) => onToggle(event.target.checked)} aria-label={item.is_completed ? t("markIncomplete", { title: item.title }) : t("markComplete", { title: item.title })} className="m-0 size-5 shrink-0 accent-[var(--ui-action-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]" />}
      </label>
      <p className={cn("min-w-0 flex-1 break-words text-sm font-medium", item.is_completed ? "text-[var(--ui-text-muted)] line-through" : item.is_not_needed ? "text-[var(--ui-text-muted)]" : "text-[var(--ui-text)]")}>{item.title}</p>
      <ChecklistItemAction canEdit={canToggle} item={item} onToggleNotNeeded={onToggleNotNeeded} />
      {pending ? <span className="sr-only" role="status">{t("savingItem")}</span> : null}
    </div>
  </li>;
}

function ChecklistItemEditorRow({ canEdit, item, onDelete, onUpdate, pending }: {
  canEdit: boolean;
  item: TaskChecklistItem;
  onDelete: (itemId: string) => Promise<void>;
  onUpdate: (itemId: string, change: ChecklistChange, immediate?: boolean) => void;
  pending: boolean;
}) {
  const t = useTranslations("Checklists");
  const [title, setTitle] = useState(item.title);
  const [weight, setWeight] = useState(item.weight.toString());

  return <li className="group py-2.5">
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2 sm:flex-nowrap">
      <label className="flex size-11 shrink-0 items-center justify-center text-[var(--ui-text-secondary)]">
        {item.is_not_needed ? <span className="flex size-5 items-center justify-center rounded border border-[var(--ui-border-strong)] text-[var(--ui-text-muted)]" role="img" aria-label={t("notNeeded")}><Minus className="size-3.5" aria-hidden="true" /></span> : <input type="checkbox" checked={item.is_completed} disabled={!canEdit} onChange={(event) => onUpdate(item.id, { is_completed: event.target.checked }, true)} aria-label={item.is_completed ? t("markIncomplete", { title: item.title }) : t("markComplete", { title: item.title })} className="m-0 size-5 shrink-0 accent-[var(--ui-action-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]" />}
      </label>
      {canEdit ? <><label className="min-w-0 flex-1"><span className="sr-only">{t("itemTitle")}</span><input value={title} maxLength={200} onChange={(event) => { const value = event.target.value; setTitle(value); if (value.trim()) onUpdate(item.id, { title: value }); }} onBlur={() => { if (!title.trim()) setTitle(item.title); }} className={cn("ui-form-control h-11 w-full min-w-0 rounded-lg border border-transparent bg-transparent px-2 text-sm", item.is_not_needed ? "text-[var(--ui-text-muted)]" : "text-[var(--ui-text)]")} /></label><label className="flex w-20 shrink-0 items-center gap-1 text-xs text-[var(--ui-text-muted)]"><span className="sr-only">{t("weight")}</span><input type="number" min="1" max="1000" step="1" inputMode="numeric" value={weight} onChange={(event) => { const value = event.target.value; setWeight(value); if (isValidChecklistWeightInput(value)) onUpdate(item.id, { weight: Number(value) }); }} onBlur={() => { if (!isValidChecklistWeightInput(weight)) setWeight(item.weight.toString()); }} className="ui-form-control h-11 w-full rounded-lg border border-transparent bg-transparent px-2 text-right text-sm ui-numeric" /><span aria-hidden="true">{t("weightAbbreviation")}</span></label><Button type="button" size="sm" variant="ghost" className="size-11 shrink-0 p-0 text-[var(--ui-danger-text)]" aria-label={t("delete", { title: item.title })} onClick={() => { if (window.confirm(t("confirmDelete", { title: item.title }))) void onDelete(item.id); }}><Trash2 className="size-4" aria-hidden="true" /></Button></> : <div className="min-w-0 flex-1"><p className={item.is_completed ? "break-words text-sm text-[var(--ui-text-muted)] line-through" : item.is_not_needed ? "break-words text-sm text-[var(--ui-text-muted)]" : "break-words text-sm font-medium text-[var(--ui-text)]"}>{item.title}</p><p className="text-xs text-[var(--ui-text-muted)]">{t("itemWeight", { weight: item.weight })}</p></div>}
      <ChecklistItemAction canEdit={canEdit} item={item} onToggleNotNeeded={(isNotNeeded) => onUpdate(item.id, { is_not_needed: isNotNeeded }, true)} />
      {pending ? <span className="sr-only" role="status">{t("savingItem")}</span> : null}
    </div>
  </li>;
}

function scheduleWorkdayDrift(from: string, to: string): number {
  const day = new Date(`${from}T12:00:00Z`);
  const end = new Date(`${to}T12:00:00Z`);
  let count = 0;
  while (day < end) {
    day.setUTCDate(day.getUTCDate() + 1);
    if (day.getUTCDay() !== 0 && day.getUTCDay() !== 6) count++;
  }
  return count;
}
