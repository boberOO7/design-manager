"use client";

import { DragDropProvider, DragOverlay, PointerSensor, useDragDropManager, useDroppable, type DragEndEvent, type DragMoveEvent, type DragOverEvent, type DragStartEvent } from "@dnd-kit/react";
import { Scroller } from "@dnd-kit/dom";
import { useSortable } from "@dnd-kit/react/sortable";
import * as Popover from "@radix-ui/react-popover";
import { ArrowLeft, Check, ChevronDown, Copy, GitFork, GripVertical, Link2, Link2Off, ListChecks, Minus, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form-field";
import { Select, SelectItem } from "@/components/ui/select";
import { createClient } from "@/lib/supabase/client";
import { createProjectTemplateCopy, getActiveProjectTemplates, getTemplateDependencyIssue, getTemplateStageTasks, getTemplateTaskDirectDependencies, mergeSavedProjectTemplate, reduceTemplateDirectDependencies, PROJECT_TEMPLATE_STAGES, type ProjectTemplate, type ProjectTemplateStage, type ProjectTemplateTask } from "@/lib/project-templates";
import { getProjectTemplateTaskDestination, isProjectTemplateTaskDestinationChange, moveProjectTemplateTask, type ProjectTemplateTaskDestination } from "@/lib/project-template-task-order";
import { isProjectTypeKey, PROJECT_TYPE_KEYS, type ProjectTypeKey } from "@/lib/validation/project";
import { cn } from "@/lib/utils";
import type { StudioChecklistTemplate } from "@/lib/studio-checklist-templates";
import { ChecklistTemplatePicker } from "@/components/tasks/checklist-template-picker";
import { TemplateStageProgressFields } from "./template-stage-progress-fields";
import { Tooltip } from "@/components/ui/tooltip";
import { TemplateCatalog } from "@/components/shared/template-catalog";
import { ALL_TEMPLATE_FOLDERS, filterTemplatesByFolder, getNewTemplateFolderId, moveTemplatesInCatalog, type TemplateFolder } from "@/lib/template-folders";

type Draft = { stageNames?: ProjectTemplate["stageNames"]; stageProgressMethods?: ProjectTemplate["stageProgressMethods"]; id: string | null; folderId?: string | null; isActive: boolean; isDefault: boolean; name: string; projectType: ProjectTypeKey; tasks: ProjectTemplateTask[] };
type Mode = "preview" | "edit" | "create";
type TemplateCategory = "all" | ProjectTypeKey;
type PendingTask = { stage: ProjectTemplateStage; title: string };

const templateTaskPointerSensor = PointerSensor.configure({});
const templateTaskSensors = [templateTaskPointerSensor];
const templateTaskTitleClassName = "ui-form-control min-h-9 max-h-none min-w-0 flex-1 resize-none overflow-hidden rounded-[var(--ui-radius-control)] border border-transparent bg-transparent px-2 py-1.5 text-sm leading-5 text-[var(--ui-text)] [field-sizing:content] focus-visible:bg-[var(--ui-surface)]";

function draftFrom(template: ProjectTemplate | null): Draft {
  return template ? { id: template.id, name: template.name, folderId: template.folderId, projectType: template.projectType, isActive: template.isActive, isDefault: template.isDefault, stageNames: { ...template.stageNames }, stageProgressMethods: template.stageProgressMethods, tasks: template.tasks.map((task) => ({ ...task })) } : { id: null, name: "", projectType: "private", isActive: true, isDefault: false, tasks: [] };
}

function newTask(stage: ProjectTemplateStage, position: number): ProjectTemplateTask {
  const id = crypto.randomUUID();
  return { id, stage, title: "", priority: "normal", position, checklistTemplateId: null, includeInProductivity: true, expectedWorkdays: null, dependencyMode: position > 0 ? "after_previous" : "independent", dependsOnIds: [] };
}

function templatesOfType(templates: ProjectTemplate[], category: TemplateCategory) {
  return category === "all" ? templates : templates.filter(template => template.projectType === category);
}

export function ProjectTemplateManager({ initialTemplates, studioId, checklistTemplates, initialFolders }: { initialTemplates: ProjectTemplate[]; studioId: string; checklistTemplates: StudioChecklistTemplate[]; initialFolders: TemplateFolder[] }) {
  const projectTypes = useTranslations("ProjectTypes");
  const projectTemplates = useTranslations("ProjectTemplates");
  const [templates, setTemplates] = useState(initialTemplates);
  const [selectedId, setSelectedId] = useState<string | null>(initialTemplates[0]?.id ?? null);
  const [category, setCategory] = useState<TemplateCategory>("all");
  const [folders, setFolders] = useState(initialFolders);
  const [folder, setFolder] = useState(ALL_TEMPLATE_FOLDERS);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [mode, setMode] = useState<Mode>("preview");
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);
  const mobilePreviewRef = useRef<HTMLDivElement>(null);
  const listTriggerRef = useRef<HTMLButtonElement | null>(null);
  const checklistCopy = useTranslations("Templates");
  const sidebarHidden = mode !== "preview";
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [pendingTask, setPendingTask] = useState<PendingTask | null>(null);
  const activeTemplates = useMemo(() => getActiveProjectTemplates(templates), [templates]);
  const categoryCounts = useMemo(() => new Map(PROJECT_TYPE_KEYS.map((projectType) => [projectType, activeTemplates.filter((template) => template.projectType === projectType).length])), [activeTemplates]);
  const visibleTemplates = filterTemplatesByFolder(templatesOfType(activeTemplates, category), folder);
  const selected = useMemo(() => activeTemplates.find((template) => template.id === selectedId) ?? null, [activeTemplates, selectedId]);

  useLayoutEffect(() => {
    if (window.matchMedia("(min-width: 640px)").matches || !listTriggerRef.current) return;
    if (mobilePreviewOpen) {
      mobilePreviewRef.current?.scrollIntoView({ block: "start" });
      mobilePreviewRef.current?.focus({ preventScroll: true });
    } else {
      listTriggerRef.current.focus();
    }
  }, [mobilePreviewOpen]);

  function openMobilePreview(trigger: HTMLButtonElement) {
    if (window.matchMedia("(min-width: 640px)").matches) return;
    listTriggerRef.current = trigger;
    setMobilePreviewOpen(true);
  }
  function select(templateId: string, trigger: HTMLButtonElement) {
    setSelectedId(templateId); setDraft(null); setPendingTask(null); setError(""); setMode("preview");
    openMobilePreview(trigger);
  }
  function selectCategory(nextCategory: TemplateCategory) {
    setCategory(nextCategory);
    setSelectedId(filterTemplatesByFolder(templatesOfType(activeTemplates, nextCategory), folder)[0]?.id ?? null);
    setDraft(null); setError(""); setMode("preview");
  }
  function selectFolder(nextFolder: string) {
    setFolder(nextFolder);
    setSelectedId(filterTemplatesByFolder(templatesOfType(activeTemplates, category), nextFolder)[0]?.id ?? null);
    setError("");
    return true;
  }
  function applyFolderMove(ids: string[], folderId: string | null, nextFolder = folder) {
    const next = moveTemplatesInCatalog(templates, ids, folderId);
    const visible = filterTemplatesByFolder(templatesOfType(getActiveProjectTemplates(next), category), nextFolder);
    setTemplates(next);
    setFolder(nextFolder);
    if (!visible.some(template => template.id === selectedId)) setSelectedId(visible[0]?.id ?? null);
  }
  function removeFolder(folderId: string) {
    applyFolderMove(templates.filter(template => template.folderId === folderId).map(template => template.id), null, ALL_TEMPLATE_FOLDERS);
  }
  function beginEdit() { if (selected) { setDraft(draftFrom(selected)); setPendingTask(null); setError(""); setMode("edit"); } }
  function beginCreate(trigger: HTMLButtonElement) {
    setSelectedId(null); setDraft({ ...draftFrom(null), folderId: getNewTemplateFolderId(folder) }); setPendingTask(null); setError(""); setMode("create");
    openMobilePreview(trigger);
  }
  function beginDuplicate() {
    if (!selected) return;
    setDraft(createProjectTemplateCopy(selected, projectTemplates("copyName", { name: selected.name })));
    setPendingTask(null); setError(""); setMode("create");
  }
  function updateTask(taskId: string, patch: Partial<ProjectTemplateTask>) {
    setDraft((current) => current ? { ...current, tasks: current.tasks.map((task) => {
      if (task.id === taskId) return { ...task, ...patch, dependsOnIds: patch.expectedWorkdays === null || (patch.dependencyMode && patch.dependencyMode !== "custom") ? [] : patch.dependsOnIds ?? task.dependsOnIds };
      if (patch.expectedWorkdays === null && task.dependencyMode === "custom") {
        const dependsOnIds = task.dependsOnIds.filter((id) => id !== taskId);
        return { ...task, dependencyMode: dependsOnIds.length ? "custom" : "independent", dependsOnIds };
      }
      return task;
    }) } : current);
  }
  function beginTaskDraft(stage: ProjectTemplateStage) { if (!pendingTask) setPendingTask({ stage, title: "" }); }
  function updatePendingTask(title: string) { setPendingTask((current) => current ? { ...current, title } : current); }
  function commitPendingTask() {
    const title = pendingTask?.title.trim();
    if (!pendingTask || !title) return;
    setDraft((current) => {
      if (!current) return current;
      const lastPosition = Math.max(-1, ...current.tasks.filter((task) => task.stage === pendingTask.stage).map((task) => task.position));
      return { ...current, tasks: [...current.tasks, { ...newTask(pendingTask.stage, lastPosition + 1), title }] };
    });
    setPendingTask({ ...pendingTask, title: "" });
  }
  function closeEmptyTaskDraft() { setPendingTask((current) => current?.title.trim() ? current : null); }
  function cancelTaskDraft() { setPendingTask(null); }
  function moveTask(sourceId: string, destination: ProjectTemplateTaskDestination) {
    if (!draft) return false;
    const moved = moveProjectTemplateTask(draft.tasks, sourceId, destination);
    const tasks = moved.map((task) => {
      const first = getTemplateStageTasks({ tasks: moved }, task.stage)[0]?.id === task.id;
      if (first && task.dependencyMode === "after_previous") return { ...task, dependencyMode: "independent" as const };
      return task;
    });
    const orderedByStage = new Map(PROJECT_TEMPLATE_STAGES.map((stage) => [stage, getTemplateStageTasks({ tasks }, stage)]));
    const positions = new Map(tasks.map((task) => [task.id, orderedByStage.get(task.stage)?.findIndex((candidate) => candidate.id === task.id) ?? -1]));
    const invalid = tasks.some((task) => task.dependsOnIds.some((dependencyId) => {
      const dependency = tasks.find((candidate) => candidate.id === dependencyId);
      return !dependency || dependency.stage !== task.stage || (positions.get(dependencyId) ?? -1) >= (positions.get(task.id) ?? -1);
    }));
    if (invalid) return false;
    setDraft({ ...draft, tasks: tasks.map((task) => task.dependencyMode === "custom" ? { ...task, dependsOnIds: reduceTemplateDirectDependencies(tasks, task.dependsOnIds) } : task) });
    return true;
  }
  function removeDraftTask(taskId: string) {
    if (!draft) return;
    const remaining = draft.tasks.filter((task) => task.id !== taskId);
    setDraft({ ...draft, tasks: remaining.map((task) => {
      const dependsOnIds = task.dependsOnIds.filter((dependencyId) => dependencyId !== taskId);
      const first = getTemplateStageTasks({ tasks: remaining }, task.stage)[0]?.id === task.id;
      return { ...task, dependsOnIds, dependencyMode: first || (task.dependencyMode === "custom" && !dependsOnIds.length) ? "independent" : task.dependencyMode };
    }) });
  }

  async function save() {
    if (!draft || saving) return;
    setSaving(true); setError("");
    const pendingTitle = pendingTask?.title.trim();
    const tasksToSave = pendingTask && pendingTitle
      ? [...draft.tasks, { ...newTask(pendingTask.stage, Math.max(-1, ...draft.tasks.filter((task) => task.stage === pendingTask.stage).map((task) => task.position)) + 1), title: pendingTitle }]
      : draft.tasks;
    const orderedTasks = PROJECT_TEMPLATE_STAGES.flatMap((stage) => getTemplateStageTasks({ tasks: tasksToSave }, stage));
    const issue = getTemplateDependencyIssue(orderedTasks);
    if (issue) {
      const taskTitle = orderedTasks.find((task) => task.id === issue.taskId)?.title || "Задача";
      const explanation = {
        first_task: "Перша задача етапу має бути незалежною.",
        missing_duration: "Задайте тривалість попередньої задачі або виберіть «Незалежно».",
        empty_custom: "Виберіть хоча б одну попередню задачу.",
        invalid_edge: "Залежності мають вести лише до попередніх задач цього етапу.",
        redundant_edge: "Приберіть зайву залежність.",
      }[issue.reason];
      setError(`${taskTitle}: ${explanation}`); setSaving(false); return;
    }
    const stageNames = Object.fromEntries(Object.entries(draft.stageNames ?? {}).map(([stage, name]) => [stage, name.trim()]).filter(([, name]) => name));
    const { data, error: saveError } = await createClient().rpc("save_project_template", { p_studio_id: studioId, p_name: draft.name.trim(), p_project_type: draft.projectType, p_is_active: draft.isActive, p_is_default: draft.isDefault, p_stage_progress_methods: draft.stageProgressMethods ?? {}, p_stage_names: stageNames, p_tasks: orderedTasks.map((task) => ({ stage: task.stage, title: task.title, priority: "normal", checklist_template_id: task.checklistTemplateId, include_in_productivity: task.includeInProductivity ?? true, expected_workdays: task.expectedWorkdays, dependency_mode: task.dependencyMode, depends_on_positions: getTemplateTaskDirectDependencies(orderedTasks, task.id).map((dependencyId) => orderedTasks.findIndex((candidate) => candidate.id === dependencyId)) })), ...(draft.id === null ? { p_folder_id: draft.folderId ?? undefined } : { p_template_id: draft.id }) });
    if (saveError || !data) { setError(saveError?.message ?? "Не вдалося зберегти шаблон."); setSaving(false); return; }
    const next: ProjectTemplate = { id: data, name: draft.name.trim(), folderId: draft.folderId, projectType: draft.projectType, isActive: draft.isActive, isDefault: draft.isDefault, stageNames, stageProgressMethods: draft.stageProgressMethods, tasks: orderedTasks.map((task, position) => ({ ...task, priority: "normal", position })) };
    setTemplates((current) => mergeSavedProjectTemplate(current, next));
    setSelectedId(data); setDraft(null); setPendingTask(null); setMode("preview"); setSaving(false);
  }

  async function remove(template: ProjectTemplate) {
    if (!window.confirm(`Видалити шаблон “${template.name}”?`)) return;
    const { error: deleteError } = await createClient().rpc("delete_project_template", { p_template_id: template.id });
    if (deleteError) { setError(deleteError.message); return; }
    const next = templates.filter((item) => item.id !== template.id);
    setTemplates(next); setSelectedId(visibleTemplates.find(item => item.id !== template.id)?.id ?? null); setDraft(null); setMode("preview");
  }

  return <div data-project-template-manager className={cn("grid min-w-0 grid-cols-1 gap-5 transition-[grid-template-columns,gap] duration-200 ease-out motion-reduce:transition-none xl:grid-cols-[19rem_minmax(0,1fr)]", sidebarHidden && "gap-0 xl:grid-cols-[0rem_minmax(0,1fr)]")}>
    <div aria-hidden={sidebarHidden} inert={sidebarHidden} className={cn("min-w-0 overflow-hidden transition-opacity duration-200 ease-out motion-reduce:transition-none", sidebarHidden && "pointer-events-none opacity-0", mobilePreviewOpen && "max-sm:hidden")}>
      <div className={cn("grid min-h-0 transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none xl:grid-rows-[1fr]", sidebarHidden && "grid-rows-[0fr] xl:grid-rows-[1fr]")}>
        <div className="min-h-0 overflow-hidden">
          <aside className="w-full min-w-0 self-start rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-3 xl:w-[19rem]">
            <div className="flex items-center justify-between gap-2 px-1 pb-2"><h2 className="text-sm font-semibold text-[var(--ui-text)]">Шаблони</h2><Tooltip content="Створити шаблон"><Button type="button" size="sm" className="size-11 p-0 sm:size-9" onClick={event => beginCreate(event.currentTarget)} aria-label="Створити шаблон"><Plus className="size-4" aria-hidden="true" /></Button></Tooltip></div>
            <div><div className="border-b border-[var(--ui-border)] px-1 pb-2"><label htmlFor="project-template-type-filter" className="mb-1 block text-xs font-medium text-[var(--ui-text-muted)]">Тип проєкту</label><Select id="project-template-type-filter" value={category} onValueChange={(value) => { if (value === "all" || isProjectTypeKey(value)) selectCategory(value); }}><SelectItem value="all">Усі ({activeTemplates.length})</SelectItem>{PROJECT_TYPE_KEYS.map((projectType) => <SelectItem key={projectType} value={projectType}>{projectTypes(projectType)} ({categoryCounts.get(projectType) ?? 0})</SelectItem>)}</Select></div>
              {error ? <p role="alert" className="mb-2 mt-3 rounded-[var(--ui-radius-control)] bg-[var(--ui-danger-surface)] px-2 py-2 text-xs text-[var(--ui-danger-text)]">{error}</p> : null}
              <TemplateCatalog key={category} kind="project" studioId={studioId} folders={folders} onFoldersChange={setFolders} folder={folder} onFolderChange={selectFolder}
                templates={visibleTemplates} selectedId={selectedId} onOpen={select} onMove={applyFolderMove} onDeleteFolder={removeFolder}
                emptyLabel={checklistCopy(folder === ALL_TEMPLATE_FOLDERS ? "noTemplates" : "folders.empty")} saving={saving} editing={sidebarHidden}
                renderTemplate={template => <>
                  <span className="flex min-w-0 items-start justify-between gap-2"><span className="min-w-0 break-words text-sm font-semibold text-[var(--ui-text)] sm:truncate">{template.name}</span>{template.isDefault ? <span className="shrink-0 rounded-full bg-[var(--ui-success-surface)] px-2 py-0.5 text-xs font-medium text-[var(--ui-success-text)]">За замовчуванням</span> : null}</span>
                  <span className="mt-1 block text-sm text-[var(--ui-text-secondary)]">{projectTypes(template.projectType)}</span>
                  <span className="mt-1 block ui-numeric text-xs text-[var(--ui-text-muted)]">{template.tasks.length} задач</span>
                </>} />
            </div>
          </aside>
        </div>
      </div>
    </div>
    <div ref={mobilePreviewRef} tabIndex={-1} className={cn("min-w-0 scroll-mt-4 outline-none xl:[&>section]:h-full", mode === "preview" && !mobilePreviewOpen && "max-sm:hidden")}>
      {mode === "preview" ? <Button type="button" variant="ghost" className="mb-2 min-h-11 gap-2 px-2 sm:hidden" onClick={() => setMobilePreviewOpen(false)}><ArrowLeft className="size-4" aria-hidden="true" />{checklistCopy("mobile.backToList")}</Button> : null}
      {mode === "preview" ? <TemplatePreview checklistTemplates={checklistTemplates} template={selected} onDelete={remove} onDuplicate={beginDuplicate} onEdit={beginEdit} projectTypeLabel={projectTypes} /> : draft ? <TemplateEditor checklistTemplates={checklistTemplates} draft={draft} error={error} onAddTask={beginTaskDraft} onClosePendingTask={closeEmptyTaskDraft} onCancelPendingTask={cancelTaskDraft} onCancel={() => { setDraft(null); setPendingTask(null); setMode("preview"); setError(""); if (!selected) setMobilePreviewOpen(false); }} onCommitPendingTask={commitPendingTask} onMoveTask={moveTask} onPendingTaskChange={updatePendingTask} onRemoveTask={removeDraftTask} onUpdate={(patch) => setDraft({ ...draft, ...patch })} onUpdateTask={updateTask} onSave={() => void save()} pendingTask={pendingTask} projectTypeLabel={projectTypes} saving={saving} /> : null}
    </div>
  </div>;
}

function TemplateHeader({ children, compact = false }: { children: React.ReactNode; compact?: boolean }) {
  return <header className={cn("flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-[var(--ui-border)]", compact ? "py-0" : "min-h-16 py-2")}>{children}</header>;
}

function TemplatePreview({ checklistTemplates, onDelete, onDuplicate, onEdit, projectTypeLabel, template }: { checklistTemplates: StudioChecklistTemplate[]; onDelete: (template: ProjectTemplate) => void; onDuplicate: () => void; onEdit: () => void; projectTypeLabel: (key: ProjectTypeKey) => string; template: ProjectTemplate | null }) {
  const projectTemplates = useTranslations("ProjectTemplates");
  if (!template) return <section className="rounded-[var(--ui-radius-panel)] border border-dashed border-[var(--ui-border-strong)] bg-[var(--ui-surface-subtle)] p-6 text-sm text-[var(--ui-text-muted)]">Оберіть шаблон зі списку або створіть новий.</section>;
  return <section className="min-w-0 rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-4 sm:p-5"><TemplateHeader compact><div className="min-w-0"><h1 className="break-words text-xl font-semibold sm:truncate tracking-tight text-[var(--ui-text)]">{template.name}</h1><div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-[var(--ui-text-muted)]"><span>{projectTypeLabel(template.projectType)}</span><span className="ui-numeric">{template.tasks.length} задач</span>{template.isDefault ? <span className="text-[var(--ui-success-text)]">За замовчуванням</span> : null}</div></div><div className="flex shrink-0 gap-1"><Tooltip content="Редагувати"><Button type="button" size="sm" variant="ghost" className="size-10 p-0 text-[var(--ui-text-secondary)]" onClick={onEdit} aria-label={`Редагувати ${template.name}`}><Pencil className="size-4" aria-hidden="true" /></Button></Tooltip><Tooltip content={projectTemplates("duplicateTemplate")}><Button type="button" size="sm" variant="ghost" className="size-10 p-0 text-[var(--ui-text-secondary)]" onClick={onDuplicate} aria-label={projectTemplates("duplicateTemplate")}><Copy className="size-4" aria-hidden="true" /></Button></Tooltip><Tooltip content="Видалити"><Button type="button" size="sm" variant="ghost" className="size-10 p-0 text-[var(--ui-text-secondary)] hover:text-[var(--ui-danger-text)]" onClick={() => onDelete(template)} aria-label={`Видалити ${template.name}`}><Trash2 className="size-4" aria-hidden="true" /></Button></Tooltip></div></TemplateHeader><TemplateStageGrid checklistTemplates={checklistTemplates} stageNames={template.stageNames} tasks={template.tasks} /></section>;
}

function TemplateEditor({ checklistTemplates, draft, error, onAddTask, onCancel, onCancelPendingTask, onClosePendingTask, onCommitPendingTask, onMoveTask, onPendingTaskChange, onRemoveTask, onSave, onUpdate, onUpdateTask, pendingTask, projectTypeLabel, saving }: { checklistTemplates: StudioChecklistTemplate[]; draft: Draft; error: string; onAddTask: (stage: ProjectTemplateStage) => void; onCancel: () => void; onClosePendingTask: () => void; onCancelPendingTask: () => void; onCommitPendingTask: () => void; onMoveTask: (sourceId: string, destination: ProjectTemplateTaskDestination) => boolean; onPendingTaskChange: (title: string) => void; onRemoveTask: (taskId: string) => void; onSave: () => void; onUpdate: (patch: Partial<Draft>) => void; onUpdateTask: (taskId: string, patch: Partial<ProjectTemplateTask>) => void; pendingTask: PendingTask | null; projectTypeLabel: (key: ProjectTypeKey) => string; saving: boolean }) {
  const projectTemplates = useTranslations("ProjectTemplates");
  const actions = <><Button type="button" variant="outline" disabled={saving} onClick={onCancel}>Скасувати</Button><Button type="button" disabled={saving} onClick={onSave}>{saving ? "Збереження…" : "Зберегти"}</Button></>;
  return <section className="min-w-0 rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-4 sm:p-5"><TemplateHeader><div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 max-sm:basis-full"><label className="grid w-full min-w-0 max-w-[34rem] sm:min-w-[15rem] flex-[1_1_24rem] text-sm font-medium text-[var(--ui-text-secondary)]"><span className="sr-only">Назва</span><Input className="max-sm:text-base" aria-label="Назва" value={draft.name} maxLength={120} disabled={saving} onChange={(event) => onUpdate({ name: event.target.value })} /></label><label className="grid w-full min-w-0 max-w-[20rem] sm:min-w-[13rem] flex-[1_1_16rem] text-sm font-medium text-[var(--ui-text-secondary)]"><span className="sr-only">Тип проєкту</span><Select aria-label="Тип проєкту" value={draft.projectType} disabled={saving} onValueChange={(value) => { if (isProjectTypeKey(value)) onUpdate({ projectType: value }); }}>{PROJECT_TYPE_KEYS.map((type) => <SelectItem key={type} value={type}>{projectTypeLabel(type)}</SelectItem>)}</Select></label><button type="button" role="switch" aria-checked={draft.isDefault} aria-label={projectTemplates("defaultTemplate")} disabled={saving} onClick={() => onUpdate({ isDefault: !draft.isDefault })} className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-2 text-sm font-medium text-[var(--ui-text-secondary)] transition-colors hover:bg-[var(--ui-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] disabled:cursor-not-allowed disabled:opacity-60"><span>{projectTemplates("defaultTemplate")}</span><span aria-hidden="true" className={`relative h-6 w-11 rounded-full transition-colors duration-200 motion-reduce:transition-none ${draft.isDefault ? "bg-[var(--ui-action-primary)]" : "bg-[var(--ui-surface-strong)]"}`}><span className={`absolute left-1 top-1 size-4 rounded-full bg-[var(--ui-surface)] shadow-[var(--ui-shadow-panel)] transition-transform duration-200 ease-out motion-reduce:transition-none ${draft.isDefault ? "translate-x-5" : ""}`} /></span></button></div><div className="ml-auto hidden shrink-0 gap-2 sm:flex">{actions}</div></TemplateHeader>{error ? <p role="alert" className="mt-3 rounded-[var(--ui-radius-control)] bg-[var(--ui-danger-surface)] px-3 py-2 text-sm text-[var(--ui-danger-text)]">{error}</p> : null}<TemplateStageProgressFields stageNames={draft.stageNames} methods={draft.stageProgressMethods ?? {}} onChange={stageProgressMethods => onUpdate({ stageProgressMethods })} disabled={saving}/><TemplateStageGrid checklistTemplates={checklistTemplates} stageNames={draft.stageNames} onRenameStage={saving ? undefined : (stage, name) => onUpdate({ stageNames: { ...draft.stageNames, [stage]: name } })} editable onAddTask={onAddTask} onClosePendingTask={onClosePendingTask} onCancelPendingTask={onCancelPendingTask} onCommitPendingTask={onCommitPendingTask} onMoveTask={onMoveTask} onPendingTaskChange={onPendingTaskChange} onRemoveTask={onRemoveTask} onUpdateTask={onUpdateTask} pendingTask={pendingTask} tasks={draft.tasks} />
    <footer className="sticky bottom-0 z-20 mt-4 flex flex-wrap justify-end gap-2 border-t border-[var(--ui-border)] bg-[var(--ui-surface)] py-2 sm:hidden">{actions}</footer>
  </section>;
}

function TemplateStageGrid({ stageNames, onRenameStage, checklistTemplates, editable = false, onAddTask, onCancelPendingTask, onClosePendingTask, onCommitPendingTask, onMoveTask, onPendingTaskChange, onRemoveTask, onUpdateTask, pendingTask, tasks }: { stageNames?: ProjectTemplate["stageNames"]; onRenameStage?: (stage: ProjectTemplateStage, name: string) => void; checklistTemplates: StudioChecklistTemplate[]; editable?: boolean; onAddTask?: (stage: ProjectTemplateStage) => void; onClosePendingTask?: () => void; onCancelPendingTask?: () => void; onCommitPendingTask?: () => void; onMoveTask?: (sourceId: string, destination: ProjectTemplateTaskDestination) => boolean; onPendingTaskChange?: (title: string) => void; onRemoveTask?: (taskId: string) => void; onUpdateTask?: (taskId: string, patch: Partial<ProjectTemplateTask>) => void; pendingTask?: PendingTask | null; tasks: ProjectTemplateTask[] }) {
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [dropDestination, setDropDestination] = useState<ProjectTemplateTaskDestination | null>(null);
  const [selectedTaskIds, setSelectedTaskIds] = useState<Set<string>>(() => new Set());
  const [focusedStage, setFocusedStage] = useState<ProjectTemplateStage | null>(null);
  const [scheduleNotice, setScheduleNotice] = useState("");
  const stageGridRef = useRef<HTMLDivElement>(null);
  const documentHeightBeforeDragRef = useRef<number | null>(null);
  const tasksByStage = useMemo(() => new Map(PROJECT_TEMPLATE_STAGES.map((stage) => [stage, getTemplateStageTasks({ tasks }, stage)])), [tasks]);
  const activeTask = tasks.find((task) => task.id === activeTaskId) ?? null;
  const selectedTasks = tasks.filter((task) => selectedTaskIds.has(task.id));

  useEffect(() => {
    if (!editable) return;
    const clearSelection = (event: KeyboardEvent) => { if (event.key === "Escape" && !(event.target instanceof Element && event.target.closest("[data-task-composer]"))) { setSelectedTaskIds(new Set()); setFocusedStage(null); } };
    document.addEventListener("keydown", clearSelection);
    return () => document.removeEventListener("keydown", clearSelection);
  }, [editable]);

  function toggleTaskSelection(taskId: string) {
    setSelectedTaskIds((current) => {
      const next = new Set(current);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });
  }

  function applyChecklistToSelection(templateId: string) {
    const replacements = selectedTasks.filter((task) => task.checklistTemplateId && task.checklistTemplateId !== templateId).length;
    if (replacements && !window.confirm(`Замінити чекліст у ${replacements} задачах?`)) return;
    selectedTasks.forEach((task) => onUpdateTask?.(task.id, { checklistTemplateId: templateId }));
    setSelectedTaskIds(new Set());
  }

  function getDestination(event: DragMoveEvent | DragOverEvent | DragEndEvent) {
    const sourceId = String(event.operation.source?.id ?? "");
    if (!sourceId) return null;

    const { x, y } = event.operation.position.current;
    const stageElement = [...(stageGridRef.current?.querySelectorAll<HTMLElement>("[data-template-stage]") ?? [])].find((element) => {
      const bounds = element.getBoundingClientRect();
      return x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
    });
    const stage = PROJECT_TEMPLATE_STAGES.find((item) => item === stageElement?.dataset.templateStage);
    if (!stage || !stageElement) return null;

    const targetRow = [...stageElement.querySelectorAll<HTMLElement>("[data-template-task-id]")].find((element) => {
      const bounds = element.getBoundingClientRect();
      return y < bounds.top + bounds.height / 2;
    });
    const destination = getProjectTemplateTaskDestination(tasks, sourceId, stage, targetRow?.dataset.templateTaskId ?? null, !targetRow);
    return destination && isProjectTemplateTaskDestinationChange(tasks, sourceId, destination) ? destination : null;
  }

  function handleDragStart(event: DragStartEvent) {
    setActiveTaskId(String(event.operation.source?.id ?? ""));
    setDropDestination(null);
  }
  function handleDragOver(event: DragOverEvent) {
    const nextDestination = getDestination(event);
    setDropDestination((current) => current?.stage === nextDestination?.stage && current?.index === nextDestination?.index ? current : nextDestination);
  }
  function handleDragMove(event: DragMoveEvent) {
    const nextDestination = getDestination(event);
    setDropDestination((current) => current?.stage === nextDestination?.stage && current?.index === nextDestination?.index ? current : nextDestination);
  }
  function handleDragEnd(event: DragEndEvent) {
    const sourceId = String(event.operation.source?.id ?? "");
    const destination = getDestination(event);
    setActiveTaskId(null);
    setDropDestination(null);
    documentHeightBeforeDragRef.current = null;
    if (!event.canceled && sourceId && destination) move(sourceId, destination);
  }

  function move(sourceId: string, destination: ProjectTemplateTaskDestination) {
    setScheduleNotice(onMoveTask?.(sourceId, destination) ? "" : "Переміщення заблоковано: спершу приберіть залежність або виберіть інший порядок.");
  }

  return <DragDropProvider sensors={templateTaskSensors} onBeforeDragStart={() => { documentHeightBeforeDragRef.current = document.scrollingElement?.scrollHeight ?? null; }} onDragStart={handleDragStart} onDragMove={handleDragMove} onDragOver={handleDragOver} onDragEnd={handleDragEnd}><TemplateAutoScrollBoundary stageGridRef={stageGridRef} documentHeightBeforeDragRef={documentHeightBeforeDragRef} />{scheduleNotice ? <p role="status" className="mt-3 rounded-[var(--ui-radius-control)] bg-[var(--ui-warning-surface)] px-3 py-2 text-xs text-[var(--ui-warning-text)]">{scheduleNotice}</p> : null}<div ref={stageGridRef} className="mt-4 grid min-w-0 gap-4 xl:flex xl:items-stretch">{PROJECT_TEMPLATE_STAGES.map(stage => <TemplateStageColumn stageNames={stageNames} onRenameStage={onRenameStage} checklistTemplates={checklistTemplates} key={stage} activeTaskId={activeTaskId} dropDestination={dropDestination} editable={editable} focused={focusedStage === stage} hasFocusedStage={focusedStage !== null} onFocusStage={() => setFocusedStage((current) => current === stage ? null : stage)} hasPendingTask={Boolean(pendingTask)} onAddTask={onAddTask} onCommitPendingTask={onCommitPendingTask} onPendingTaskChange={onPendingTaskChange} onClosePendingTask={onClosePendingTask} onCancelPendingTask={onCancelPendingTask} onRemoveTask={onRemoveTask} onUpdateTask={onUpdateTask} onMoveTask={move} allTasks={tasks} onToggleTaskSelection={toggleTaskSelection} selectedTaskIds={selectedTaskIds} pendingTask={pendingTask?.stage === stage ? pendingTask : null} stage={stage} tasks={tasksByStage.get(stage) ?? []} />)}</div>{editable && selectedTasks.length > 1 ? <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[70] flex justify-center px-4"><div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-1.5 shadow-[var(--ui-shadow-popover)]"><span className="px-2 text-xs font-medium text-[var(--ui-text-muted)]">Вибрано {selectedTasks.length} задач</span><ChecklistTemplatePicker checklistTemplates={checklistTemplates} label="Застосувати чекліст" bulkAction onSelect={applyChecklistToSelection} /></div></div> : null}<div className="pointer-events-none fixed inset-0 z-50 overflow-clip [contain:paint]"><DragOverlay>{activeTask ? <TemplateTaskOverlay task={activeTask} /> : null}</DragOverlay></div></DragDropProvider>;
}

function TemplateAutoScrollBoundary({ stageGridRef, documentHeightBeforeDragRef }: { stageGridRef: RefObject<HTMLDivElement | null>; documentHeightBeforeDragRef: RefObject<number | null> }) {
  const manager = useDragDropManager();

  useEffect(() => {
    const scroller = manager?.registry.plugins.get(Scroller);
    if (!scroller) return;
    const getScrollableElements = scroller.getScrollableElements;
    // dnd-kit can continue from the page scroller to the document when the pointer leaves the viewport.
    scroller.getScrollableElements = () => {
      const ancestors = getScrollableElements();
      if (!ancestors) return null;

      const page = stageGridRef.current?.closest("#main-content");
      if (page && /(auto|scroll)/.test(getComputedStyle(page).overflowY)) {
        return ancestors.has(page) ? new Set([page]) : null;
      }

      const documentRoot = document.scrollingElement;
      return documentRoot && documentHeightBeforeDragRef.current !== null && documentRoot.scrollHeight <= documentHeightBeforeDragRef.current && ancestors.has(documentRoot)
        ? new Set([documentRoot])
        : null;
    };
    return () => { scroller.getScrollableElements = getScrollableElements; };
  }, [manager, stageGridRef, documentHeightBeforeDragRef]);

  return null;
}

function TemplateStageColumn({ stageNames, onRenameStage, checklistTemplates, activeTaskId, dropDestination, editable, focused, hasFocusedStage, hasPendingTask, onAddTask, onCommitPendingTask, onFocusStage, onPendingTaskChange, onClosePendingTask, onCancelPendingTask, onRemoveTask, onUpdateTask, onMoveTask, onToggleTaskSelection, selectedTaskIds, pendingTask, stage, tasks, allTasks }: { stageNames?: ProjectTemplate["stageNames"]; onRenameStage?: (stage: ProjectTemplateStage, name: string) => void; checklistTemplates: StudioChecklistTemplate[]; allTasks: ProjectTemplateTask[]; activeTaskId: string | null; dropDestination: ProjectTemplateTaskDestination | null; editable: boolean; focused: boolean; hasFocusedStage: boolean; hasPendingTask: boolean; onAddTask?: (stage: ProjectTemplateStage) => void; onCommitPendingTask?: () => void; onFocusStage: () => void; onPendingTaskChange?: (title: string) => void; onClosePendingTask?: () => void; onCancelPendingTask?: () => void; onRemoveTask?: (taskId: string) => void; onMoveTask: (sourceId: string, destination: ProjectTemplateTaskDestination) => void; onUpdateTask?: (taskId: string, patch: Partial<ProjectTemplateTask>) => void; onToggleTaskSelection?: (taskId: string) => void; selectedTaskIds: Set<string>; pendingTask: PendingTask | null; stage: ProjectTemplateStage; tasks: ProjectTemplateTask[] }) {
  const stageT = useTranslations("TaskStages"), t = useTranslations("ProjectTemplates");
  const label = stageNames?.[stage]?.trim() || stageT(stage);
  const sourceIndex = activeTaskId ? tasks.findIndex((task) => task.id === activeTaskId) : -1;
  const previewIndex = dropDestination?.stage === stage ? Math.min(dropDestination.index + (sourceIndex >= 0 && sourceIndex < dropDestination.index ? 1 : 0), tasks.length) : null;
  const acceptsDrop = editable;
  const { ref } = useDroppable({ id: `template-task-stage:${stage}`, type: "template-task-stage", accept: "template-task", collisionPriority: -1, disabled: !acceptsDrop });
  const showEditor = editable && focused;
  return <section ref={ref} data-template-stage={stage} onClick={(event) => { if (!editable || focused || event.ctrlKey || event.metaKey) return; if (event.target instanceof Element && event.target.closest("button, input, textarea, select, [role=button]")) return; onFocusStage(); }} style={{ flexGrow: hasFocusedStage && focused ? 3.25 : 1 }} className={cn("flex min-w-0 min-h-44 flex-col rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface-subtle)] p-3 transition-colors duration-150 xl:basis-0 xl:transition-[flex-grow,border-color] xl:duration-200 xl:ease-out motion-reduce:transition-none", editable && !focused && "cursor-pointer hover:border-[var(--ui-border-strong)]")}><div className="flex min-w-0 items-center gap-2">{showEditor ? <div className="flex min-w-0 flex-1 items-center gap-2"><textarea aria-label={t("stageName")} rows={1} value={stageNames?.[stage] ?? stageT(stage)} placeholder={stageT(stage)} maxLength={80} disabled={!onRenameStage} onChange={event => onRenameStage?.(stage, event.target.value.replace(/\s*\n\s*/g, " "))} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }} className="ui-form-control min-h-9 min-w-0 max-w-[calc(100%-2rem)] resize-none overflow-hidden rounded border border-transparent bg-transparent px-1 py-1.5 text-sm font-semibold leading-5 text-[var(--ui-text)] placeholder:text-[var(--ui-text)] transition-colors duration-150 hover:bg-[var(--ui-surface-muted)] focus-visible:bg-[var(--ui-surface)] motion-reduce:transition-none [field-sizing:content]" /><button type="button" onClick={onFocusStage} aria-pressed={focused} aria-label={`Повернути огляд: ${label}`} className="flex min-h-9 min-w-0 flex-1 items-center rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"><span className="ui-numeric shrink-0 text-xs text-[var(--ui-text-muted)]">· {tasks.length}</span></button></div> : editable ? <button type="button" onClick={onFocusStage} aria-pressed={focused} aria-label={`Редагувати: ${label}`} className="flex min-h-9 min-w-0 flex-1 items-center gap-2 rounded px-1 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] motion-reduce:transition-none"><span className="truncate text-sm font-semibold text-[var(--ui-text)]">{label}</span><span className="ui-numeric shrink-0 text-xs text-[var(--ui-text-muted)]">· {tasks.length}</span><span className="flex-1" aria-hidden="true" /></button> : <div className="flex min-w-0 flex-1 items-center gap-2 px-1"><h2 className="truncate text-sm font-semibold text-[var(--ui-text)]">{label}</h2><span className="ui-numeric shrink-0 text-xs text-[var(--ui-text-muted)]">· {tasks.length}</span></div>}{showEditor ? <Button type="button" size="sm" variant="ghost" disabled={hasPendingTask} className="size-9 shrink-0 p-0" onClick={() => onAddTask?.(stage)} aria-label={`Додати задачу: ${label}`}><Plus className="size-4" /></Button> : null}</div><div className="mt-2 min-h-16 flex-1"><div className="space-y-0.5">{tasks.length === 0 && !pendingTask ? editable && !focused ? <button type="button" onClick={onFocusStage} className="flex min-h-16 w-full items-center justify-center rounded-[var(--ui-radius-control)] border border-dashed border-[var(--ui-border)] text-xs text-[var(--ui-text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]">Відкрити етап</button> : <p className="flex min-h-16 items-center justify-center rounded-[var(--ui-radius-control)] border border-dashed border-[var(--ui-border)] text-xs text-[var(--ui-text-muted)]">Перетягніть задачу сюди</p> : null}{pendingTask ? <PendingTemplateTask title={pendingTask.title} onChange={onPendingTaskChange} onCommit={onCommitPendingTask} onCloseEmpty={onClosePendingTask} onCancel={onCancelPendingTask} /> : null}{tasks.map((task, order) => <TemplateTaskCard key={task.id} checklistTemplates={checklistTemplates} dropDisabled={!acceptsDrop} editable={editable} focused={showEditor} onFocusStage={onFocusStage} onRemoveTask={onRemoveTask} onUpdateTask={onUpdateTask} allTasks={allTasks} eligibleTasks={tasks.slice(0, order)} onToggleTaskSelection={onToggleTaskSelection} selected={selectedTaskIds.has(task.id)} order={order + 1} moveControl={showEditor ? <TemplateTaskMoveControl task={task} index={order} count={tasks.length} allTasks={allTasks} stageNames={stageNames} onMove={destination => onMoveTask(task.id, destination)} /> : null} previewBefore={previewIndex === order} previewAfter={previewIndex === tasks.length && order === tasks.length - 1} stage={stage} task={task} />)}</div></div></section>;
}

function TemplateDropPreview({ after = false }: { after?: boolean }) { return <div aria-hidden="true" className={cn("pointer-events-none absolute inset-x-0 z-10 border-t-2 border-[var(--ui-border-strong)]", after ? "bottom-0" : "top-0")} />; }

function PendingTemplateTask({ onChange, onCommit, onCloseEmpty, onCancel, title }: { onChange?: (title: string) => void; onCommit?: () => void; onCloseEmpty?: () => void; onCancel?: () => void; title: string }) {
  return <article className="flex min-w-0 items-center gap-2 rounded-[var(--ui-radius-control)] border-b border-[var(--ui-border-subtle)] px-1 py-1.5"><span className="w-4 shrink-0" aria-hidden="true" /><span className="size-6 shrink-0" aria-hidden="true" /><textarea autoFocus data-task-composer aria-label="Назва нової задачі" rows={1} value={title} maxLength={200} placeholder="Нова задача" onChange={(event) => onChange?.(event.target.value.replace(/\s*\n\s*/g, " "))} onBlur={() => { if (!title.trim()) onCloseEmpty?.(); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (!event.repeat) onCommit?.(); } else if (event.key === "Escape") { event.preventDefault(); onCancel?.(); } }} className={templateTaskTitleClassName} /><div aria-hidden="true" className="invisible flex min-w-0 max-w-[35%] shrink-0"><span className="flex min-h-8 max-w-full min-w-0 items-center gap-1 rounded px-1 text-xs"><Plus className="size-3.5 shrink-0" /><span className="hidden truncate 2xl:inline">Додати чекліст</span><ChevronDown className="size-3.5 shrink-0" /></span></div><span className="size-8 shrink-0" aria-hidden="true" /></article>;
}

function TemplateTaskCard({ checklistTemplates, dropDisabled, editable, focused, onFocusStage, onRemoveTask, onUpdateTask, onToggleTaskSelection, allTasks, eligibleTasks, selected, order, moveControl, previewBefore, previewAfter, stage, task }: { checklistTemplates: StudioChecklistTemplate[]; dropDisabled: boolean; allTasks: ProjectTemplateTask[]; eligibleTasks: ProjectTemplateTask[]; editable: boolean; focused: boolean; onFocusStage: () => void; onRemoveTask?: (taskId: string) => void; onUpdateTask?: (taskId: string, patch: Partial<ProjectTemplateTask>) => void; onToggleTaskSelection?: (taskId: string) => void; selected: boolean; order: number; moveControl: React.ReactNode; previewBefore: boolean; previewAfter: boolean; stage: ProjectTemplateStage; task: ProjectTemplateTask }) {
  const { handleRef, isDragging, ref } = useSortable({ id: task.id, index: order - 1, group: stage, type: "template-task", accept: "template-task", disabled: { draggable: !focused, droppable: !editable || dropDisabled }, data: { stage, taskId: task.id }, plugins: [] });
  const compact = !focused;
  if (!editable) return <div ref={ref} className="relative"><article className="rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface)] px-2.5 py-1.5"><div className="flex min-w-0 items-center gap-2"><span className="ui-numeric w-4 shrink-0 text-right text-xs font-medium text-[var(--ui-text-muted)]">{order}</span><p className="min-w-0 flex-1 break-words text-sm font-medium text-[var(--ui-text)]">{task.title}</p></div>{task.checklistTemplateId ? <p className="mt-1 pl-6 text-xs text-[var(--ui-text-muted)]">{checklistTemplates.find((template) => template.id === task.checklistTemplateId)?.name ?? "Шаблон чекліста"}</p> : null}{task.expectedWorkdays !== null ? <p className="mt-1 pl-6 text-xs text-[var(--ui-text-muted)]">{task.expectedWorkdays} роб. дн. · {templateDependencyLabel(task, allTasks)}</p> : null}</article></div>;
  return <div ref={ref} data-template-task-id={task.id} className="relative">{previewBefore ? <TemplateDropPreview /> : null}<article role={editable && compact ? "button" : undefined} tabIndex={editable && compact ? 0 : undefined} aria-label={editable && compact ? `Редагувати ${task.title || "задачу"} в етапі ${stage.slice(-1)}` : undefined} onKeyDown={(event) => { if (!editable || !compact) return; if (event.key === "Enter" || event.key === " ") { event.preventDefault(); if (event.ctrlKey || event.metaKey) onToggleTaskSelection?.(task.id); else onFocusStage(); } }} onMouseDownCapture={(event) => { if (editable && (event.ctrlKey || event.metaKey) && !(event.target as HTMLElement).closest("[data-drag-handle]")) event.preventDefault(); }} onClickCapture={(event) => { if (editable && (event.ctrlKey || event.metaKey) && !(event.target as HTMLElement).closest("[data-drag-handle]")) { event.preventDefault(); event.stopPropagation(); onToggleTaskSelection?.(task.id); } }} onClick={(event) => { if (editable && compact && !event.ctrlKey && !event.metaKey) onFocusStage(); }} className={cn("group min-w-0 rounded-[var(--ui-radius-control)] transition-[background-color,opacity] duration-200 motion-reduce:transition-none", focused ? "flex flex-wrap items-center gap-2 border-b border-[var(--ui-border-subtle)] px-1 py-1.5 sm:flex-nowrap" : "flex items-center gap-2 px-2 py-2 hover:bg-[var(--ui-surface-muted)]", editable && compact && "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]", isDragging && "opacity-35", selected && "bg-[var(--ui-surface-muted)] ring-1 ring-[var(--ui-border-strong)]")}><span className="ui-numeric w-4 shrink-0 text-right text-xs font-medium text-[var(--ui-text-muted)]">{order}</span><button ref={handleRef} data-drag-handle type="button" aria-label={`Перетягнути ${task.title || "задачу"}`} className={cn("flex size-6 shrink-0 cursor-grab items-center justify-center rounded text-[var(--ui-text-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] active:cursor-grabbing", compact && "hidden")}><GripVertical className="size-4" aria-hidden="true" /></button>{focused ? <><textarea aria-label="Назва задачі" rows={1} value={task.title} maxLength={200} onChange={(event) => onUpdateTask?.(task.id, { title: event.target.value.replace(/\s*\n\s*/g, " ") })} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} className={templateTaskTitleClassName} /><TemplateTaskChecklistControl checklistTemplates={checklistTemplates} task={task} onUpdateTask={onUpdateTask} /><TemplateScheduleControl task={task} eligibleTasks={eligibleTasks} allTasks={allTasks} onUpdateTask={onUpdateTask} /><TemplateTaskProductivityControl task={task} onUpdateTask={onUpdateTask} /><Button type="button" size="sm" variant="ghost" className="size-8 shrink-0 p-0 text-[var(--ui-danger-text)]" onClick={() => onRemoveTask?.(task.id)} aria-label={`Видалити ${task.title || "задачу"}`}><Trash2 className="size-4" /></Button>{moveControl}</> : <><span className="min-w-0 flex-1 text-sm leading-5 text-[var(--ui-text-secondary)] line-clamp-2 max-sm:[overflow-wrap:anywhere]">{task.title || "Нова задача"}</span>{task.checklistTemplateId ? <Tooltip content={checklistTemplates.find((template) => template.id === task.checklistTemplateId)?.name ?? "Шаблон чекліста"}><span tabIndex={0} aria-label="Є чекліст" className="shrink-0 text-[var(--ui-text-muted)]"><ListChecks className="size-3.5" aria-hidden="true" /></span></Tooltip> : null}</>}</article>{previewAfter ? <TemplateDropPreview after /> : null}</div>;
}

function TemplateTaskMoveControl({ task, index, count, allTasks, stageNames, onMove }: {
  task: ProjectTemplateTask;
  index: number;
  count: number;
  allTasks: ProjectTemplateTask[];
  stageNames: ProjectTemplate["stageNames"];
  onMove: (destination: ProjectTemplateTaskDestination) => void;
}) {
  const t = useTranslations("ProjectTemplates");
  const stages = useTranslations("TaskStages");
  const moveLabel = t("moveTask");
  return <div className="order-last w-full sm:hidden">
    <Select aria-label={t("moveTaskNamed", { name: task.title })} placeholder={moveLabel} value="" onValueChange={value => {
      if (value === "up" || value === "down") {
        const nextIndex = index + (value === "up" ? -1 : 1);
        onMove({ stage: task.stage, index: nextIndex });
      } else {
        const target = PROJECT_TEMPLATE_STAGES.find(stage => stage === value);
        if (target) onMove({ stage: target, index: getTemplateStageTasks({ tasks: allTasks }, target).length });
      }
    }}>
      <SelectItem value="up" disabled={index === 0}>{t("moveTaskUp")}</SelectItem>
      <SelectItem value="down" disabled={index === count - 1}>{t("moveTaskDown")}</SelectItem>
      {PROJECT_TEMPLATE_STAGES.filter(stage => stage !== task.stage).map(stage => <SelectItem key={stage} value={stage}>{t("moveTaskToStage", { stage: stageNames?.[stage]?.trim() || stages(stage) })}</SelectItem>)}
    </Select>
  </div>;
}

function templateDependencyLabel(task: ProjectTemplateTask, allTasks: ProjectTemplateTask[]): string {
  if (task.dependencyMode === "after_previous") return "Після попередньої";
  if (task.dependencyMode === "independent") return "Незалежно";
  const direct = getTemplateTaskDirectDependencies(allTasks, task.id);
  if (direct.length === 1) return `Після «${allTasks.find((item) => item.id === direct[0])?.title || "задачі"}»`;
  return direct.length ? `Після ${direct.length} задач` : "Оберіть задачі";
}

function TemplateScheduleControl({ eligibleTasks, allTasks, onUpdateTask, task }: { eligibleTasks: ProjectTemplateTask[]; allTasks: ProjectTemplateTask[]; onUpdateTask?: (taskId: string, patch: Partial<ProjectTemplateTask>) => void; task: ProjectTemplateTask }) {
  const label = templateDependencyLabel(task, allTasks);
  const DependencyIcon = task.dependencyMode === "after_previous" ? Link2 : task.dependencyMode === "independent" ? Link2Off : GitFork;
  const selectableTasks = eligibleTasks.filter((candidate) => candidate.expectedWorkdays !== null);
  const modes = [
    { value: "after_previous", label: "Після попередньої" },
    { value: "independent", label: "Незалежно" },
    { value: "custom", label: "Інші залежності" },
  ] as const;
  return <div className="order-last flex w-full shrink-0 items-center justify-end gap-1 sm:order-none sm:w-auto">
    <div className="ui-form-control flex h-8 shrink-0 items-center overflow-hidden rounded-[var(--ui-radius-control)] border border-[var(--ui-border)] bg-[var(--ui-surface)]">
      <button type="button" aria-label={`Зменшити тривалість ${task.title || "задачі"} на 1 робочий день`} disabled={task.expectedWorkdays === null || task.expectedWorkdays <= 1} onClick={() => onUpdateTask?.(task.id, { expectedWorkdays: (task.expectedWorkdays ?? 1) - 1 })} className="flex size-8 shrink-0 items-center justify-center text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ui-focus)] disabled:cursor-default disabled:opacity-40"><Minus className="size-3.5" aria-hidden="true" /></button>
      <label className="sr-only" htmlFor={`task-duration-${task.id}`}>Тривалість у робочих днях</label>
      <input id={`task-duration-${task.id}`} type="number" min={1} step={1} value={task.expectedWorkdays ?? ""} placeholder="дн." aria-label={`Тривалість ${task.title || "задачі"} у робочих днях`} onChange={(event) => { const value = event.target.value === "" ? null : Number(event.target.value); onUpdateTask?.(task.id, { expectedWorkdays: value !== null && Number.isInteger(value) && value > 0 ? value : null }); }} className="ui-form-control-content h-7 w-10 appearance-none border-x border-[var(--ui-border)] bg-transparent px-0.5 text-center text-xs ui-numeric text-[var(--ui-text)] outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
      <button type="button" aria-label={`Збільшити тривалість ${task.title || "задачі"} на 1 робочий день`} onClick={() => onUpdateTask?.(task.id, { expectedWorkdays: task.expectedWorkdays === null ? 1 : task.expectedWorkdays + 1 })} className="flex size-8 shrink-0 items-center justify-center text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ui-focus)]"><Plus className="size-3.5" aria-hidden="true" /></button>
    </div>
    <Popover.Root><Tooltip content={label}><Popover.Trigger asChild><button type="button" aria-label={`Залежність ${task.title || "задачі"}: ${label}`} disabled={task.expectedWorkdays === null || eligibleTasks.length === 0} className="flex size-8 shrink-0 items-center justify-center rounded text-[var(--ui-text-muted)] transition-colors hover:bg-[var(--ui-surface-subtle)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] disabled:cursor-default"><DependencyIcon className="size-4" aria-hidden="true" /></button></Popover.Trigger></Tooltip><Popover.Portal><Popover.Content align="end" sideOffset={8} collisionPadding={8} className="z-[80] w-[min(19rem,calc(100vw-2rem))] rounded-[var(--ui-radius-control)] border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] p-2 shadow-[var(--ui-shadow-popover)]"><fieldset><legend className="sr-only">Залежність задачі</legend>{modes.map((mode) => <label key={mode.value} className="flex min-h-9 cursor-pointer items-center gap-2 rounded px-2 text-sm text-[var(--ui-text)] hover:bg-[var(--ui-surface-muted)]"><input type="radio" name={`dependency-mode-${task.id}`} value={mode.value} checked={task.dependencyMode === mode.value} onChange={() => onUpdateTask?.(task.id, { dependencyMode: mode.value, dependsOnIds: mode.value === "custom" ? task.dependsOnIds : [] })} className="size-4 accent-[var(--ui-action-primary)]" />{mode.label}</label>)}</fieldset><div inert={task.dependencyMode !== "custom"} aria-hidden={task.dependencyMode !== "custom"} className={cn("grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none", task.dependencyMode === "custom" ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}><div className="overflow-hidden"><div className="mt-2 border-t border-[var(--ui-border-subtle)] pt-2"><p className="px-2 pb-1 text-xs font-medium text-[var(--ui-text-muted)]">Почати після</p>{selectableTasks.length ? <div className="max-h-52 overflow-y-auto">{selectableTasks.map((candidate) => { const checked = task.dependsOnIds.includes(candidate.id); const redundant = !checked && !reduceTemplateDirectDependencies(allTasks, [...task.dependsOnIds, candidate.id]).includes(candidate.id); return <Tooltip content={redundant ? "Уже враховано через іншу задачу" : undefined} key={candidate.id}><label className={cn("flex min-h-9 items-center gap-2 rounded px-2 text-sm text-[var(--ui-text)]", redundant ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:bg-[var(--ui-surface-muted)]")} tabIndex={0}><input type="checkbox" checked={checked} disabled={redundant} onChange={(event) => onUpdateTask?.(task.id, { dependsOnIds: reduceTemplateDirectDependencies(allTasks, event.target.checked ? [...task.dependsOnIds, candidate.id] : task.dependsOnIds.filter((id) => id !== candidate.id)) })} className="size-4 accent-[var(--ui-action-primary)]" /><span className="truncate">{candidate.title || "Нова задача"}</span></label></Tooltip>; })}</div> : <p className="px-2 py-2 text-sm text-[var(--ui-text-muted)]">Спершу задайте тривалість попереднім задачам.</p>}</div></div></div></Popover.Content></Popover.Portal></Popover.Root></div>;
}

function TemplateTaskProductivityControl({ task, onUpdateTask }: {
  task: ProjectTemplateTask;
  onUpdateTask?: (taskId: string, patch: Partial<ProjectTemplateTask>) => void;
}) {
  const t = useTranslations("Tasks");
  return <Tooltip content={t("includeInProductivityHelp")}>
    <label className="flex min-h-8 shrink-0 items-center gap-1 px-1 text-xs text-[var(--ui-text-muted)]">
      <input
        type="checkbox"
        aria-label={t("includeInProductivity")}
        checked={task.includeInProductivity ?? true}
        onChange={(event) => onUpdateTask?.(task.id, { includeInProductivity: event.target.checked })}
        className="size-4 shrink-0 accent-[var(--ui-action-primary)]"
      />
      <span aria-hidden="true">{t("areaUnit")}</span>
    </label>
  </Tooltip>;
}

function TemplateTaskChecklistControl({ checklistTemplates, onUpdateTask, task }: { checklistTemplates: StudioChecklistTemplate[]; onUpdateTask?: (taskId: string, patch: Partial<ProjectTemplateTask>) => void; task: ProjectTemplateTask }) {
  const assigned = checklistTemplates.find((template) => template.id === task.checklistTemplateId);
  return <div className="flex min-w-0 max-w-[35%] shrink-0 items-center gap-0.5 text-xs text-[var(--ui-text-muted)]"><ChecklistTemplatePicker checklistTemplates={checklistTemplates} currentId={task.checklistTemplateId} label={assigned?.name ?? (task.checklistTemplateId ? "Шаблон чекліста" : "Додати чекліст")} taskControl onSelect={(id) => onUpdateTask?.(task.id, { checklistTemplateId: id })} />{task.checklistTemplateId ? <button type="button" onClick={() => onUpdateTask?.(task.id, { checklistTemplateId: null })} aria-label={`Прибрати чекліст із ${task.title || "задачі"}`} className="shrink-0 rounded p-1 text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)]"><X className="size-3.5" aria-hidden="true" /></button> : null}</div>;
}

function TemplateTaskOverlay({ task }: { task: ProjectTemplateTask }) {
  return <article className="flex w-[min(18rem,calc(100vw-2rem))] items-center gap-2 rounded-[var(--ui-radius-control)] border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] px-2.5 py-2 shadow-[var(--ui-shadow-panel)]"><GripVertical className="size-4 shrink-0 text-[var(--ui-text-muted)]" aria-hidden="true" /><p className="min-w-0 truncate text-sm font-medium text-[var(--ui-text)]">{task.title || "Нова задача"}</p></article>;
}
