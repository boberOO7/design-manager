"use client";

import { Trash2 } from "lucide-react";
import { forwardRef, useActionState, useEffect, useImperativeHandle, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { createProjectTask } from "@/app/(app)/projects/[projectId]/task-actions";
import { Button } from "@/components/ui/button";
import { FormField, Input, Textarea } from "@/components/ui/form-field";
import { Select, SelectItem } from "@/components/ui/select";
import { TaskCollaboratorMultiSelect } from "@/components/tasks/task-collaborator-multi-select";
import { TaskDeadlineEditor } from "@/components/tasks/task-deadline-editor";
import { taskPrioritySelectItem } from "@/components/tasks/task-select-presentation";
import type { AssignableProjectMember } from "@/data/queries/project-members";
import type { TaskActionState } from "@/lib/validation/task";
import { TASK_PRIORITY_VALUES } from "@/types/tasks";
import { getStageLabel, isTaskStage, TASK_STAGES, type TaskStage } from "@/lib/task-stages";
import { type TaskDeadlineInput } from "@/lib/task-deadlines";
import { cloneChecklistTemplateStages, getChecklistTemplateWeight, isChecklistTemplateDraftCustomized, type ChecklistTemplateStage, type StudioChecklistTemplate } from "@/lib/studio-checklist-templates";
import { getCanonicalRoleTranslationKey } from "@/lib/professional-roles";
import { getTaskCreationProgressField } from "@/lib/productivity";
import type { ProductivityRole } from "@/lib/work-directions";

export type AddTaskDialogHandle = {
  open: (stage?: TaskStage) => void;
};

export const AddTaskDialog = forwardRef<AddTaskDialogHandle, {
  allowedStages?: readonly TaskStage[];
  stageNames?: Record<string, string>;
  productivityRoles?: Record<string, ProductivityRole | undefined>;
  members: AssignableProjectMember[];
  defaultStage?: TaskStage;
  projectId: string;
  templates: StudioChecklistTemplate[];
}>(function AddTaskDialog({
  allowedStages = TASK_STAGES,
  stageNames = {},
  productivityRoles = {},
  members,
  defaultStage = "stage_1",
  projectId,
  templates,
}, ref) {
  const t = useTranslations("Tasks");
  const locale = useLocale();
  const priority = useTranslations("Priority");
  const statusT = useTranslations("Status");
  const stages = useTranslations("TaskStages");
  const checklist = useTranslations("Checklists");
  const templatesT = useTranslations("Templates");
  const validation = useTranslations("Validation");
  const roles = useTranslations("Roles");
  const availableStages = allowedStages.length > 0 ? allowedStages : TASK_STAGES;
  const initialStage = availableStages.includes(defaultStage) ? defaultStage : availableStages[0];
  const isStageLocked = availableStages.length === 1;
  const roleLabel = (value: string) => { const roleKey = getCanonicalRoleTranslationKey(value); return roleKey ? roles(roleKey) : value; };
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const hasSubmittedRef = useRef(false);
  const action = createProjectTask.bind(null, projectId);
  const [state, formAction, isPending] = useActionState<TaskActionState, FormData>(action, {});
  const [templateId, setTemplateId] = useState("");
  const [checklistItems, setChecklistItems] = useState<ChecklistTemplateStage[]>([]);
  const [isCustomizerOpen, setIsCustomizerOpen] = useState(false);
  const [selectedStage, setSelectedStage] = useState<TaskStage>(initialStage);
  const [selectedAssigneeId, setSelectedAssigneeId] = useState<string | null>(null);
  const [collaboratorIds, setCollaboratorIds] = useState<string[]>([]);
  const [deadlines, setDeadlines] = useState<TaskDeadlineInput[]>([]);
  const [completedAreaM2, setCompletedAreaM2] = useState("");
  const [progressWeight, setProgressWeight] = useState("1");
  const [includeInProductivity, setIncludeInProductivity] = useState(true);
  const progressField = getTaskCreationProgressField(selectedStage, productivityRoles[selectedStage]);
  const selectedTemplate = templates.find((template) => template.id === templateId);
  const isCustomized = templateId !== "" && isChecklistTemplateDraftCustomized(selectedTemplate, checklistItems);
  const totalWeight = getChecklistTemplateWeight({ stages: checklistItems });

  useEffect(() => {
    if (state.success) {
      formRef.current?.reset();
      dialogRef.current?.close();
    }
    if (state.success || state.formError || state.fieldErrors) hasSubmittedRef.current = false;
  }, [state]);

  function openDialog(stage = initialStage) {
    formRef.current?.reset();
    setSelectedStage(availableStages.includes(stage) ? stage : initialStage);
    setSelectedAssigneeId(null);
    setCollaboratorIds([]);
    setDeadlines([]);
    setCompletedAreaM2("");
    setProgressWeight("1");
    setIncludeInProductivity(true);
    setTemplateId("");
    setChecklistItems([]);
    setIsCustomizerOpen(false);
    dialogRef.current?.showModal();
  }

  useImperativeHandle(ref, () => ({ open: openDialog }));

  return (
    <>
      <Button size="sm" onClick={() => openDialog()}>{t("addTask")}</Button>
      <dialog
        ref={dialogRef}
        aria-labelledby="add-task-title"
        className="m-auto max-h-[calc(100dvh-2rem)] w-[min(92vw,34rem)] overflow-y-auto rounded-[var(--ui-radius-drawer)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-0 text-[var(--ui-text)] shadow-2xl backdrop:bg-[var(--ui-overlay)]"
      >
        <div className="flex items-center justify-between border-b border-[var(--ui-border-subtle)] px-5 py-4">
          <h2 id="add-task-title" className="font-semibold">{t("addTask")}</h2>
          <Button type="button" size="sm" variant="ghost" onClick={() => dialogRef.current?.close()} aria-label={t("closeAddTask")}>{t("cancel")}</Button>
        </div>
        <form ref={formRef} action={formAction} autoComplete="off" onSubmit={(event) => { if (hasSubmittedRef.current) event.preventDefault(); else hasSubmittedRef.current = true; }} className="space-y-4 p-5">
          <FormField label={t("title")} error={state.fieldErrors?.title ? validation("correctFields") : undefined}>
            <Input name="title" required maxLength={200} disabled={isPending} autoComplete="off" />
          </FormField>
          <FormField label={t("description")} optional error={state.fieldErrors?.description ? validation("correctFields") : undefined}>
            <Textarea name="description" rows={3} maxLength={5000} disabled={isPending} autoComplete="off" />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t("assignee")} optional error={state.fieldErrors?.assignee_id ? validation("correctFields") : undefined}>
              <Select name="assignee_id" value={selectedAssigneeId ?? ""} placeholder={t("selectProjectMember")} disabled={isPending} onValueChange={(assigneeId) => { setSelectedAssigneeId(assigneeId || null); setCollaboratorIds((current) => current.filter((id) => id !== assigneeId)); }}>
                <SelectItem value="">{t("unassigned")}</SelectItem>
                {members.map((member) => <SelectItem key={member.id} value={member.id}>{member.full_name}{member.job_title ? ` — ${roleLabel(member.job_title)}` : ""}</SelectItem>)}
              </Select>
            </FormField>
            <FormField label={t("coAssignees")} optional error={state.fieldErrors?.collaborator_ids ? validation("correctFields") : undefined}>
              <TaskCollaboratorMultiSelect assigneeId={selectedAssigneeId} disabled={isPending} members={members} selectedIds={collaboratorIds} onSelectedIdsChange={setCollaboratorIds} />
              <input type="hidden" name="collaborator_ids" value={JSON.stringify(collaboratorIds)} />
            </FormField>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField label={t("priority")}>
              <Select name="priority" defaultValue="normal" disabled={isPending}>
                {TASK_PRIORITY_VALUES.map((value) => taskPrioritySelectItem(value, priority(value)))}
              </Select>
            </FormField>
            <FormField label={t("stage")} error={state.fieldErrors?.stage ? validation("correctFields") : undefined}>
              <Select aria-readonly={isStageLocked || undefined} name={isStageLocked ? undefined : "stage"} value={selectedStage} disabled={isPending || isStageLocked} onValueChange={(stage) => { if (isTaskStage(stage) && availableStages.includes(stage)) { setSelectedStage(stage); const nextProgressField = getTaskCreationProgressField(stage, productivityRoles[stage]); setCompletedAreaM2(""); setProgressWeight(nextProgressField === "weight" ? "1" : ""); } }}>
                {availableStages.map((stage) => <SelectItem key={stage} value={stage}>{getStageLabel(stage, stages, stageNames[stage])}</SelectItem>)}
              </Select>
              {isStageLocked ? <input type="hidden" name="stage" value={selectedStage} /> : null}
            </FormField>
          </div>
          <TaskDeadlineEditor deadlines={deadlines} disabled={isPending} error={state.fieldErrors?.deadlines} locale={locale} onChange={setDeadlines} statusLabel={(status) => statusT(status === "in_progress" ? "inProgress" : status)} />
          <input type="hidden" name="deadlines" value={JSON.stringify(deadlines)} />
          {progressField === "area" ? <FormField label={t("taskArea")} optional error={state.fieldErrors?.completed_area_m2 ? validation("correctFields") : undefined}>
            <Input type="number" name="completed_area_m2" min="0.01" step="0.01" inputMode="decimal" placeholder="m²" value={completedAreaM2} onChange={(event) => setCompletedAreaM2(event.target.value)} disabled={isPending} autoComplete="off" />
          </FormField> : null}
          {progressField === "weight" ? <FormField label={t("progressWeight")} error={state.fieldErrors?.progress_weight ? validation("correctFields") : undefined}>
            <Input type="number" name="progress_weight" min="0.01" max="1000" step="0.01" inputMode="decimal" value={progressWeight} onChange={(event) => setProgressWeight(event.target.value)} disabled={isPending} autoComplete="off" />
          </FormField> : null}
          <div>
            <label className="flex min-h-9 items-center gap-2 text-sm">
              <input type="checkbox" checked={includeInProductivity} disabled={isPending} aria-describedby="task-create-productivity-help" onChange={(event) => setIncludeInProductivity(event.target.checked)} className="size-4 shrink-0 accent-[var(--ui-action-primary)]" />
              <span>{t("includeInProductivity")}</span>
            </label>
            <p id="task-create-productivity-help" className="pl-6 text-xs text-[var(--ui-text-muted)]">{t("includeInProductivityHelp")}</p>
          </div>
          <input type="hidden" name="include_in_productivity" value={String(includeInProductivity)} />
          <section aria-labelledby="checklist-template-heading" className="border-t border-[var(--ui-border-subtle)] pt-4">
            <div className="flex flex-wrap items-end justify-between gap-2"><div><h3 id="checklist-template-heading" className="text-sm font-medium text-[var(--ui-text)]">{templatesT("checklistTemplate")}</h3><p className="mt-1 text-xs leading-5 text-[var(--ui-text-muted)]">{templatesT("optionalStages")}</p></div></div>
            <label className="mt-3 grid gap-1 text-sm font-medium text-[var(--ui-text-secondary)]"><span className="sr-only">{templatesT("checklistTemplate")}</span><Select value={templateId} disabled={isPending} onValueChange={(nextTemplateId) => { if (templateId && nextTemplateId !== templateId && isCustomized && !window.confirm(templatesT("changingConfirm"))) return; const nextTemplate = templates.find((template) => template.id === nextTemplateId); setTemplateId(nextTemplateId); setChecklistItems(cloneChecklistTemplateStages(nextTemplate)); setIsCustomizerOpen(false); }}><SelectItem value="">{templatesT("noChecklistTemplate")}</SelectItem>{templates.filter((template) => !template.archivedAt).map((template) => <SelectItem key={template.id} value={template.id}>{template.name}</SelectItem>)}</Select></label>
            <input type="hidden" name="checklist_template_id" value={templateId} />
            <input type="hidden" name="checklist_items" value={JSON.stringify(checklistItems.map(({ title, weight }) => ({ title, weight })))} />
            {selectedTemplate ? <div className="mt-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] px-3 py-2.5"><div className="flex flex-wrap items-center justify-between gap-2"><p className="min-w-0 text-sm font-medium text-[var(--ui-text)]">{selectedTemplate.name} <span className="font-normal text-[var(--ui-text-muted)]">· {templatesT("stages", { count: checklistItems.length })} · {templatesT("totalWeight", { weight: totalWeight })}</span>{isCustomized ? <span className="ml-2 text-xs font-medium text-[var(--ui-warning-text)]">{templatesT("customized")}</span> : null}</p><Button type="button" size="sm" variant="outline" disabled={isPending} aria-expanded={isCustomizerOpen} onClick={() => setIsCustomizerOpen((open) => !open)}>{isCustomizerOpen ? templatesT("collapse") : templatesT("customize")}</Button></div>{isCustomizerOpen ? <ul className="mt-3 divide-y divide-[var(--ui-border)] border-y border-[var(--ui-border)]">{checklistItems.map((item, index) => <li key={item.id} className="flex min-w-0 flex-wrap items-center gap-2 py-2"><label className="min-w-0 flex-1"><span className="sr-only">{templatesT("itemTitle")}</span><Input value={item.title} maxLength={200} disabled={isPending} onChange={(event) => setChecklistItems((current) => current.map((candidate, candidateIndex) => candidateIndex === index ? { ...candidate, title: event.target.value } : candidate))} /></label><label className="flex w-20 items-center gap-1 text-xs text-[var(--ui-text-muted)]"><span className="sr-only">{templatesT("itemWeight")}</span><Input type="number" min="1" max="1000" step="1" inputMode="numeric" value={item.weight} disabled={isPending} onChange={(event) => setChecklistItems((current) => current.map((candidate, candidateIndex) => candidateIndex === index ? { ...candidate, weight: Number(event.target.value) } : candidate))} /><span aria-hidden="true">{checklist("weightAbbreviation")}</span></label><Button type="button" size="sm" variant="ghost" disabled={isPending} onClick={() => setChecklistItems((current) => current.filter((_, candidateIndex) => candidateIndex !== index))} className="size-11 shrink-0 p-0 text-[var(--ui-danger-text)]" aria-label={templatesT("remove", { title: item.title })}><Trash2 className="size-4" aria-hidden="true" /></Button></li>)}</ul> : null}</div> : null}
            {state.fieldErrors?.checklist_items ? <p role="alert" className="mt-2 text-sm text-[var(--ui-danger-text)]">{validation("invalidChecklistItem")}</p> : null}
          </section>
          {state.formError ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{validation("correctFields")}</p> : null}
          <div className="sticky bottom-0 -mx-5 flex justify-end gap-3 border-t border-[var(--ui-border-subtle)] bg-[var(--ui-surface)] px-5 pt-4 pb-1">
            <Button type="button" variant="outline" onClick={() => dialogRef.current?.close()} disabled={isPending}>{t("cancel")}</Button>
            <Button type="submit" disabled={isPending}>{isPending ? t("creating") : t("createTask")}</Button>
          </div>
        </form>
      </dialog>
    </>
  );
});
