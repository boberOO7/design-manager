"use client";

import { DragDropProvider, DragOverlay, KeyboardSensor, PointerSensor, useDraggable, useDroppable, type DragEndEvent, type DragStartEvent } from "@dnd-kit/react";
import { ArrowDown, ArrowLeft, ArrowUp, Copy, GripVertical, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form-field";
import { Tooltip } from "@/components/ui/tooltip";
import { TemplateCatalog } from "@/components/shared/template-catalog";
import { createClient } from "@/lib/supabase/client";
import { cloneChecklistTemplateStages, getChecklistTemplateWeight, moveChecklistTemplateStage, type ChecklistTemplateStage, type StudioChecklistTemplate } from "@/lib/studio-checklist-templates";
import { cn } from "@/lib/utils";
import { ALL_TEMPLATE_FOLDERS, filterTemplatesByFolder, getNewTemplateFolderId, getTemplateCopyName, moveTemplatesInCatalog, type TemplateFolder } from "@/lib/template-folders";
import styles from "./checklist-template-manager.module.css";

type Draft = { id: string | null; name: string; folderId: string | null; stages: ChecklistTemplateStage[] };

const stagePointerSensor = PointerSensor.configure({});
const stageKeyboardSensor = KeyboardSensor.configure({ offset: 72 });
const stageSensors = [stagePointerSensor, stageKeyboardSensor];

function createStage(): ChecklistTemplateStage { return { id: crypto.randomUUID(), title: "", weight: 1 }; }
function toDraft(template: StudioChecklistTemplate | null): Draft { return template ? { id: template.id, name: template.name, folderId: template.folderId ?? null, stages: cloneChecklistTemplateStages(template) } : { id: null, name: "", folderId: null, stages: [createStage()] }; }

export function ChecklistTemplateManager({ studioId, templates, initialFolders }: { studioId: string; templates: StudioChecklistTemplate[]; initialFolders: TemplateFolder[] }) {
  const t = useTranslations("Templates");
  const [items, setItems] = useState(templates);
  const [folders, setFolders] = useState(initialFolders);
  const [folder, setFolder] = useState(ALL_TEMPLATE_FOLDERS);
  const [selectedId, setSelectedId] = useState<string | null>(templates[0]?.id ?? null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [mobileEditorOpen, setMobileEditorOpen] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const listTriggerRef = useRef<HTMLButtonElement | null>(null);
  const listScrollRef = useRef({ window: 0, main: 0 });
  const hasOpenedEditor = useRef(false);
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const selected = useMemo(() => items.find((template) => template.id === selectedId) ?? null, [selectedId, items]);
  const visibleTemplates = filterTemplatesByFolder(items, folder);
  const isDirty = draft !== null && (draft.name !== (selected?.name ?? "") || getChecklistTemplateWeight({ stages: draft.stages }) !== getChecklistTemplateWeight({ stages: selected?.stages ?? [] }) || draft.stages.some((stage, index) => stage.title !== selected?.stages[index]?.title || stage.weight !== selected?.stages[index]?.weight) || draft.stages.length !== (selected?.stages.length ?? 0));

  useEffect(() => {
    if (!isDirty) return;
    function beforeUnload(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = ""; }
    function leavePage(event: MouseEvent) {
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
      if (!link || (link.target && link.target !== "_self") || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const next = new URL(link.href);
      if (next.pathname === location.pathname && next.search === location.search) return;
      if (!window.confirm(t("discardConfirm"))) { event.preventDefault(); event.stopPropagation(); }
    }
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", leavePage, true);
    return () => { window.removeEventListener("beforeunload", beforeUnload); document.removeEventListener("click", leavePage, true); };
  }, [isDirty, t]);

  useLayoutEffect(() => {
    if (window.matchMedia("(min-width: 1280px)").matches || !hasOpenedEditor.current) return;
    if (mobileEditorOpen) {
      editorRef.current?.scrollIntoView({ block: "start" });
      editorRef.current?.focus({ preventScroll: true });
    } else {
      window.scrollTo(0, listScrollRef.current.window);
      const main = document.getElementById("main-content");
      if (main) main.scrollTop = listScrollRef.current.main;
      listTriggerRef.current?.focus({ preventScroll: true });
    }
  }, [mobileEditorOpen]);

  function openMobileEditor(trigger?: HTMLButtonElement) {
    if (window.matchMedia("(min-width: 1280px)").matches) return;
    if (!mobileEditorOpen) {
      listScrollRef.current = { window: window.scrollY, main: document.getElementById("main-content")?.scrollTop ?? 0 };
      listTriggerRef.current = trigger ?? null;
    }
    hasOpenedEditor.current = true;
    setMobileEditorOpen(true);
  }

  function discardChanges() { return !isDirty || window.confirm(t("discardConfirm")); }
  function select(templateId: string, trigger: HTMLButtonElement) {
    if (selectedId !== templateId) {
      if (!discardChanges()) return;
      setSelectedId(templateId);
      setDraft(window.matchMedia("(min-width: 1280px)").matches ? null : toDraft(items.find(item => item.id === templateId) ?? null));
    } else if (!draft && !window.matchMedia("(min-width: 1280px)").matches) setDraft(toDraft(selected));
    setError("");
    openMobileEditor(trigger);
  }
  function create(trigger: HTMLButtonElement) { if (!discardChanges()) return; setSelectedId(null); setDraft({ ...toDraft(null), folderId: getNewTemplateFolderId(folder) }); setError(""); openMobileEditor(trigger); }
  function edit() { if (selected) { setDraft(toDraft(selected)); setError(""); } }
  function duplicate() {
    if (!selected || !discardChanges()) return;
    setDraft({ ...toDraft(selected), id: null, name: getTemplateCopyName(selected.name, t("copyLabel"), items.map(item => item.name)) });
    setError("");
  }
  function cancel() { if (!discardChanges()) return; setDraft(null); setError(""); setMobileEditorOpen(false); }

  function selectFolder(nextFolder: string) {
    if (!discardChanges()) return false;
    setFolder(nextFolder);
    setSelectedId(filterTemplatesByFolder(items, nextFolder)[0]?.id ?? null);
    setDraft(null); setError("");
    return true;
  }

  function applyFolderMove(ids: string[], folderId: string | null, nextFolder = folder) {
    const next = moveTemplatesInCatalog(items, ids, folderId);
    const visible = filterTemplatesByFolder(next, nextFolder);
    setItems(next);
    setFolder(nextFolder);
    setDraft(null);
    if (!visible.some(template => template.id === selectedId)) setSelectedId(visible[0]?.id ?? null);
  }
  function removeFolder(folderId: string) {
    applyFolderMove(items.filter(template => template.folderId === folderId).map(template => template.id), null, ALL_TEMPLATE_FOLDERS);
  }

  async function save() {
    if (!draft || isSaving) return;
    setIsSaving(true); setError("");
    const { data, error: saveError } = await createClient().rpc("save_checklist_template", { p_studio_id: studioId, p_name: draft.name.trim(), p_stages: draft.stages.map(({ title, weight }) => ({ title, weight })), ...(draft.id === null ? { p_folder_id: draft.folderId ?? undefined } : { p_template_id: draft.id }) });
    if (saveError || !data) { setError(t(saveError?.code === "23505" ? "nameExists" : "saveFailed")); setIsSaving(false); return; }
    const next: StudioChecklistTemplate = { id: data, name: draft.name.trim(), folderId: draft.folderId, archivedAt: draft.id ? selected?.archivedAt ?? null : null, stages: draft.stages.map((stage) => ({ ...stage, title: stage.title.trim() })) };
    setItems((current) => [...current.filter(template => template.id !== data), next].sort((left, right) => left.name.localeCompare(right.name)));
    setSelectedId(data); setDraft(null); setIsSaving(false);
  }

  async function setArchived(template: StudioChecklistTemplate, archived: boolean) {
    if (archived && !window.confirm(t("archiveConfirm", { name: template.name }))) return;
    setError("");
    const { data, error: archiveError } = await createClient().rpc("set_checklist_template_archived", { p_template_id: template.id, p_archived: archived });
    if (archiveError) { setError(t("archiveFailed")); return; }
    setItems((current) => current.map((item) => item.id === template.id ? { ...item, archivedAt: data } : item));
  }

  const archiveAction = selected ? <Button type="button" size="sm" variant="ghost" disabled={isSaving} className="size-11 shrink-0 p-0 xl:size-10" onClick={() => void setArchived(selected, !selected.archivedAt)} aria-label={selected.archivedAt ? t("restoreTemplate", { name: selected.name }) : t("archiveTemplate", { name: selected.name })}>{selected.archivedAt ? <RotateCcw className="size-4" aria-hidden="true" /> : <Trash2 className="size-4 text-[var(--ui-danger-text)]" aria-hidden="true" />}</Button> : null;
  const duplicateAction = selected ? <Tooltip content={t("duplicateTemplate")}><Button type="button" size="sm" variant="ghost" disabled={isSaving} className="size-11 shrink-0 p-0 xl:size-10" onClick={duplicate} aria-label={t("duplicateTemplate")}><Copy className="size-4" aria-hidden="true" /></Button></Tooltip> : null;
  return <div className="grid min-w-0 grid-cols-1 gap-5 xl:grid-cols-[19rem_minmax(0,1fr)]">
    <aside className={cn("min-w-0 self-start rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-3", mobileEditorOpen ? "hidden xl:block" : styles.pane)}>
      <div className="flex items-center justify-between gap-2 px-1 pb-3"><h2 className="text-sm font-semibold text-[var(--ui-text)]">{t("checklistTemplates")}</h2><Button type="button" size="sm" disabled={isSaving} className="size-11 shrink-0 p-0 xl:size-9" onClick={event => create(event.currentTarget)} aria-label={t("newTemplate")}><Plus className="size-4" aria-hidden="true" /></Button></div>
      {draft?.id === null ? <Button type="button" variant="outline" className="mb-2 h-auto min-h-11 w-full justify-start whitespace-normal break-words text-left xl:hidden" onClick={event => openMobileEditor(event.currentTarget)}>{draft.name || t("newTemplate")} · {t("mobile.unsaved")}</Button> : null}
      <TemplateCatalog kind="checklist" studioId={studioId} folders={folders} onFoldersChange={setFolders} folder={folder} onFolderChange={selectFolder}
        templates={visibleTemplates} selectedId={selectedId} onOpen={select} onMove={applyFolderMove} onDeleteFolder={removeFolder}
        emptyLabel={t(folder === ALL_TEMPLATE_FOLDERS ? "noTemplates" : "folders.empty")} saving={isSaving} editing={isDirty}
        renderTemplate={template => <>
          <span className="flex min-w-0 items-start justify-between gap-2"><span className="min-w-0 break-words text-sm font-semibold text-[var(--ui-text)] xl:truncate">{template.name}</span>{template.archivedAt ? <span className="shrink-0 rounded-full border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-2 py-0.5 text-xs font-medium text-[var(--ui-text-secondary)]">{t("archived")}</span> : null}</span>
          <span className="mt-1 block ui-numeric text-xs text-[var(--ui-text-muted)]">{t("stages", { count: template.stages.length })}{draft?.id === template.id && isDirty ? <> · {t("mobile.unsaved")}</> : null}</span>
        </>} />
    </aside>
    <div ref={editorRef} tabIndex={-1} className={cn("min-w-0 scroll-mt-20 outline-none xl:scroll-mt-0 xl:[&>section]:h-full", mobileEditorOpen ? styles.pane : "hidden xl:block")}>
      <Button type="button" variant="ghost" disabled={isSaving} className="mb-2 min-h-11 gap-2 px-2 xl:hidden" onClick={() => setMobileEditorOpen(false)}><ArrowLeft className="size-4" aria-hidden="true" />{t("mobile.backToList")}</Button>
      {draft ? <section className="min-w-0 rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-4 sm:p-5">
        <header className="sticky top-0 z-10 flex flex-wrap items-start justify-between gap-3 border-b border-[var(--ui-border)] bg-[var(--ui-surface)] pb-4 xl:static xl:z-auto">
          <h1 className="min-w-0 break-words text-xl font-semibold tracking-tight text-[var(--ui-text)]">{draft.id ? t("editTemplate") : t("newTemplate")}</h1>
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 xl:w-auto"><Button type="button" variant="outline" className="h-auto min-h-11 min-w-0 flex-1 whitespace-normal px-3 xl:h-10 xl:min-h-0 xl:flex-none xl:whitespace-nowrap xl:px-4" disabled={isSaving} onClick={cancel}>{t("cancel")}</Button><Button type="button" className="h-auto min-h-11 min-w-0 flex-1 whitespace-normal px-3 xl:h-10 xl:min-h-0 xl:flex-none xl:whitespace-nowrap xl:px-4" disabled={isSaving} onClick={() => void save()}>{isSaving ? t("saving") : t("saveTemplate")}</Button>{draft.id ? <span className="flex xl:hidden">{duplicateAction}{archiveAction}</span> : null}</div>
        </header>
        {error ? <p role="alert" className="mt-4 rounded-[var(--ui-radius-control)] bg-[var(--ui-danger-surface)] p-3 text-sm text-[var(--ui-danger-text)]">{error}</p> : null}
        <div className="mt-5 min-w-0 max-w-[34rem]"><TemplateEditor draft={draft} setDraft={setDraft} isSaving={isSaving} /></div>
      </section> : selected ? <section className="min-w-0 rounded-[var(--ui-radius-panel)] border border-[var(--ui-border)] bg-[var(--ui-surface)] p-4 sm:p-5">
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--ui-border)] pb-4"><div className="min-w-0"><h1 className="break-words text-xl font-semibold tracking-tight text-[var(--ui-text)]">{selected.name}</h1><div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm text-[var(--ui-text-muted)]"><span className="ui-numeric">{t("stages", { count: selected.stages.length })}</span><span className="ui-numeric">{t("totalWeight", { weight: getChecklistTemplateWeight(selected) })}</span>{selected.archivedAt ? <span>{t("archived")}</span> : null}</div></div><div className="flex gap-2"><Button type="button" size="sm" variant="outline" className="min-h-11 xl:min-h-0" onClick={edit}><Pencil className="mr-1 size-4" aria-hidden="true" />{t("editTemplate")}</Button>{duplicateAction}{archiveAction}</div></header>
        {error ? <p role="alert" className="mt-4 rounded-[var(--ui-radius-control)] bg-[var(--ui-danger-surface)] p-3 text-sm text-[var(--ui-danger-text)]">{error}</p> : null}
        <ol className="mt-4 divide-y divide-[var(--ui-border-subtle)]">{selected.stages.map((stage, index) => <li key={stage.id} className="flex items-center gap-3 py-3 text-sm"><span className="ui-numeric w-6 shrink-0 text-right text-[var(--ui-text-muted)]">{index + 1}</span><span className="min-w-0 flex-1 break-words font-medium text-[var(--ui-text)]">{stage.title}</span><span className="ui-numeric shrink-0 text-[var(--ui-text-muted)]">{stage.weight}</span></li>)}</ol>
      </section> : <section className="rounded-[var(--ui-radius-panel)] border border-dashed border-[var(--ui-border-strong)] bg-[var(--ui-surface-subtle)] p-6 text-sm text-[var(--ui-text-muted)]">{t("chooseTemplate")}</section>}
    </div>
  </div>;
}

function TemplateEditor({ draft, isSaving, setDraft }: { draft: Draft; isSaving: boolean; setDraft: (draft: Draft) => void }) {
  const t = useTranslations("Templates");
  const [activeStageId, setActiveStageId] = useState<string | null>(null);
  const focusStageId = useRef<string | null>(null);
  const stagesRef = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (!focusStageId.current) return;
    stagesRef.current?.querySelector<HTMLInputElement>(`[data-stage-id="${focusStageId.current}"]`)?.focus();
    focusStageId.current = null;
  }, [draft.stages]);
  function updateStage(index: number, update: Partial<ChecklistTemplateStage>) { setDraft({ ...draft, stages: draft.stages.map((stage, stageIndex) => stageIndex === index ? { ...stage, ...update } : stage) }); }
  function handleDragStart(event: DragStartEvent) { setActiveStageId(String(event.operation.source?.id ?? "")); }
  function handleDragEnd(event: DragEndEvent) { const sourceId = String(event.operation.source?.id ?? ""); const targetId = String(event.operation.target?.id ?? "").replace("template-stage-drop:", ""); setActiveStageId(null); if (!event.canceled && sourceId && targetId) setDraft({ ...draft, stages: moveChecklistTemplateStage(draft.stages, sourceId, targetId) }); }
  function moveStage(index: number, offset: -1 | 1) {
    const source = draft.stages[index];
    const target = draft.stages[index + offset];
    if (source && target) setDraft({ ...draft, stages: moveChecklistTemplateStage(draft.stages, source.id, target.id) });
  }
  const activeStage = draft.stages.find((stage) => stage.id === activeStageId) ?? null;
  const addStage = (focus = false) => { const stage = createStage(); if (focus) focusStageId.current = stage.id; setDraft({ ...draft, stages: [...draft.stages, stage] }); };
  return <div className="space-y-3"><label className="grid min-w-0 gap-1.5 text-sm font-medium text-[var(--ui-text)]">{t("templateName")}<Input value={draft.name} maxLength={120} disabled={isSaving} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label><div><div className="flex items-center justify-between gap-2"><div className="min-w-0"><h3 className="text-sm font-semibold text-[var(--ui-text)]">{t("stagesHeading")}</h3><p className="mt-0.5 text-xs text-[var(--ui-text-muted)]"><span className="xl:hidden">{t("mobile.reorderHelp")}</span><span className="hidden xl:inline">{t("reorderHelp")}</span></p></div><Button type="button" size="sm" variant="ghost" className="min-h-11 shrink-0 xl:min-h-0" disabled={isSaving} onClick={() => addStage()}><Plus className="mr-1 size-4" />{t("addStage")}</Button></div><DragDropProvider sensors={stageSensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}><ul ref={stagesRef} className="mt-2 divide-y divide-[var(--ui-border)] border-y border-[var(--ui-border)]">{draft.stages.map((stage, index) => <SortableStageRow key={stage.id} index={index} isSaving={isSaving} onAddStage={() => addStage(true)} isLast={index === draft.stages.length - 1} onMoveUp={() => moveStage(index, -1)} onMoveDown={() => moveStage(index, 1)} onRemove={() => setDraft({ ...draft, stages: draft.stages.filter((_, stageIndex) => stageIndex !== index) })} onUpdate={updateStage} stage={stage} />)}</ul><DragOverlay>{activeStage ? <StageRowOverlay stage={activeStage} /> : null}</DragOverlay></DragDropProvider></div></div>;
}

function StageRowOverlay({ stage }: { stage: ChecklistTemplateStage }) {
  const t = useTranslations("Templates");
  return <div className="grid w-[min(30rem,calc(100vw-2rem))] grid-cols-[2.75rem_minmax(0,1fr)_4.5rem_2.75rem] items-center gap-1 rounded-[var(--ui-radius-control)] border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] py-1.5 shadow-[var(--ui-shadow-panel)]"><div className="flex size-11 items-center justify-center text-[var(--ui-text-muted)]"><GripVertical className="size-4" aria-hidden="true" /></div><p className="truncate px-3 text-sm text-[var(--ui-text)]">{stage.title || t("untitledStage")}</p><span className="flex h-11 items-center rounded-[var(--ui-radius-control)] border border-[var(--ui-border-strong)] bg-[var(--ui-surface)] px-3 text-sm text-[var(--ui-text)]">{stage.weight}</span><div className="flex size-11 items-center justify-center text-[var(--ui-danger-text)]"><Trash2 className="size-4" aria-hidden="true" /></div></div>;
}

function SortableStageRow({ index, isLast, isSaving, onAddStage, onMoveUp, onMoveDown, onRemove, onUpdate, stage }: { index: number; isLast: boolean; isSaving: boolean; onAddStage: () => void; onMoveUp: () => void; onMoveDown: () => void; onRemove: () => void; onUpdate: (index: number, update: Partial<ChecklistTemplateStage>) => void; stage: ChecklistTemplateStage }) {
  const t = useTranslations("Templates");
  const { isDragging, ref: dragRef } = useDraggable({ id: stage.id, type: "template-stage", disabled: isSaving, data: { stageId: stage.id } });
  const { isDropTarget, ref: dropRef } = useDroppable({ id: `template-stage-drop:${stage.id}`, type: "template-stage-drop", accept: "template-stage" });
  return <li ref={dropRef} className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)_4.5rem_2.75rem] items-center gap-1 py-1.5 xl:grid-cols-[2.75rem_minmax(0,1fr)_4.5rem_2.75rem] transition-[background-color,opacity] duration-150", isDropTarget && "rounded-[var(--ui-radius-control)] bg-[var(--ui-surface-muted)]", isDragging && "opacity-40")}><button ref={dragRef} type="button" disabled={isSaving} aria-label={t("reorderStage", { title: stage.title || t("untitledStage") })} className={cn("hidden size-11 touch-none cursor-grab items-center justify-center rounded-[var(--ui-radius-control)] text-[var(--ui-text-muted)] outline-none hover:bg-[var(--ui-surface-muted)] focus-visible:ring-2 focus-visible:ring-[var(--ui-focus)] active:cursor-grabbing xl:flex", isDragging && "cursor-grabbing")}><GripVertical className="size-4" aria-hidden="true" /></button><Input data-stage-id={stage.id} value={stage.title} maxLength={200} disabled={isSaving} className="col-span-3 min-w-0 xl:col-span-1" aria-label={t("stageTitle")} placeholder={t("stageTitle")} onChange={(event) => onUpdate(index, { title: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); onAddStage(); } }} /><div className="flex min-w-0 items-center gap-1 xl:hidden"><span className="ui-numeric mr-1 text-xs text-[var(--ui-text-muted)]">{index + 1}</span><Button type="button" size="sm" variant="ghost" className="size-11 shrink-0 p-0" disabled={isSaving || index === 0} aria-label={t("mobile.moveUp", { title: stage.title || t("untitledStage") })} onClick={onMoveUp}><ArrowUp className="size-4" aria-hidden="true" /></Button><Button type="button" size="sm" variant="ghost" className="size-11 shrink-0 p-0" disabled={isSaving || isLast} aria-label={t("mobile.moveDown", { title: stage.title || t("untitledStage") })} onClick={onMoveDown}><ArrowDown className="size-4" aria-hidden="true" /></Button></div><Input type="number" min="1" max="1000" step="1" inputMode="numeric" value={stage.weight} disabled={isSaving} className="w-full" aria-label={t("stageWeight", { title: stage.title || t("untitledStage") })} onChange={(event) => onUpdate(index, { weight: Number(event.target.value) })} /><Button type="button" size="sm" variant="ghost" disabled={isSaving} className="size-11 p-0 text-[var(--ui-danger-text)]" aria-label={t("removeStage", { title: stage.title || t("untitledStage") })} onClick={onRemove}><Trash2 className="size-4" /></Button></li>;
}
