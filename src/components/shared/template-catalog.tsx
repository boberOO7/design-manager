"use client";

import { FolderPlus, ListChecks, MoreHorizontal, X } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { TaskSelectionButton } from "@/components/tasks/task-selection-button";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/form-field";
import { Select, SelectItem } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { createClient } from "@/lib/supabase/client";
import { ALL_TEMPLATE_FOLDERS, NO_TEMPLATE_FOLDER, getNewTemplateFolderId, type TemplateFolder, type TemplateFolderKind } from "@/lib/template-folders";
import { getTaskSelectionRange } from "@/lib/task-selection-range";
import { cn } from "@/lib/utils";

type CatalogDialog = { type: "folder"; folder?: TemplateFolder } | { type: "move" };

export function TemplateCatalog<T extends { id: string; name: string; folderId?: string | null }>({
  studioId, kind, folders, onFoldersChange, folder, onFolderChange, templates, selectedId, onOpen, onMove, onDeleteFolder, renderTemplate, emptyLabel, saving = false, editing = false,
}: {
  studioId: string;
  kind: TemplateFolderKind;
  folders: TemplateFolder[];
  onFoldersChange: (folders: TemplateFolder[]) => void;
  folder: string;
  onFolderChange: (folder: string) => boolean;
  templates: T[];
  selectedId: string | null;
  onOpen: (id: string, trigger: HTMLButtonElement) => void;
  onMove: (ids: string[], folderId: string | null) => void;
  onDeleteFolder: (folderId: string) => void;
  renderTemplate: (template: T) => ReactNode;
  emptyLabel: string;
  saving?: boolean;
  editing?: boolean;
}) {
  const t = useTranslations("Templates");
  const fieldId = useId();
  const [selecting, setSelecting] = useState(false);
  const [selection, setSelection] = useState<{ ids: string[]; anchorId?: string }>({ ids: [] });
  const [dialog, setDialog] = useState<CatalogDialog | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const activeFolder = folders.find(item => item.id === folder);
  const folderEditing = dialog?.type === "folder" ? dialog.folder : undefined;
  const selected = templates.filter(template => selection.ids.includes(template.id));
  const selectionMode = !editing && (selecting || selected.length > 0);
  const disabled = saving || busy;

  function clearSelection() {
    setSelecting(false);
    setSelection({ ids: [] });
  }

  function selectTemplate(id: string, range: boolean) {
    if (disabled || editing) return;
    if (range) {
      setSelection(current => getTaskSelectionRange(templates.map(item => item.id), current.anchorId, id));
      return;
    }
    const ids = selected.map(item => item.id);
    const next = ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id];
    setSelection({ ids: next, anchorId: next.length ? id : undefined });
  }

  function openDialog(next: CatalogDialog, value: string) {
    setError("");
    setValue(value);
    setDialog(next);
  }

  async function saveFolder() {
    if (!value.trim() || disabled) return;
    setBusy(true);
    setError("");
    try {
      const query = createClient().from("template_folders");
      const mutation = folderEditing
        ? query.update({ name: value.trim() }).eq("id", folderEditing.id).eq("studio_id", studioId).eq("kind", kind)
        : query.insert({ name: value.trim(), studio_id: studioId, kind });
      const { data } = await mutation.select("id, name").single().throwOnError();
      onFoldersChange([...folders.filter(item => item.id !== data.id), data].sort((a, b) => a.name.localeCompare(b.name)));
      setDialog(null);
    } catch (cause) {
      setError(typeof cause === "object" && cause !== null && "code" in cause && cause.code === "23505" ? t("folders.nameExists") : t("folders.saveFailed"));
    } finally { setBusy(false); }
  }

  async function deleteFolder(item: TemplateFolder) {
    if (disabled || !window.confirm(t("folders.deleteConfirm", { name: item.name }))) return;
    setBusy(true);
    setError("");
    try {
      await createClient().from("template_folders").delete().eq("id", item.id).eq("studio_id", studioId).eq("kind", kind).select("id").single().throwOnError();
      onFoldersChange(folders.filter(folder => folder.id !== item.id));
      onDeleteFolder(item.id);
      clearSelection();
      setDialog(null);
    } catch { setError(t("folders.deleteFailed")); }
    finally { setBusy(false); }
  }

  async function moveTemplates() {
    if (disabled || !selected.length || !value) return;
    setBusy(true);
    setError("");
    try {
      const folderId = getNewTemplateFolderId(value);
      const ids = selected.map(item => item.id);
      await createClient().rpc("move_templates_to_folder", {
        p_studio_id: studioId, p_kind: kind, p_template_ids: ids, p_folder_id: folderId ?? undefined,
      }).throwOnError();
      onMove(ids, folderId);
      clearSelection();
      setDialog(null);
    } catch { setError(t("folders.moveFailed")); }
    finally { setBusy(false); }
  }

  const iconClass = "size-10 shrink-0 p-0 sm:size-8";
  return <>
    <div className="flex items-center gap-1 border-b border-[var(--ui-border)] px-1 pb-2">
      {folders.length ? <Select size="compact" className="min-w-0 flex-1" value={folder} aria-label={t("folders.label")} disabled={disabled || editing} onValueChange={value => {
        if (onFolderChange(value)) clearSelection();
      }}>
        <SelectItem value={ALL_TEMPLATE_FOLDERS}>{t("folders.all")}</SelectItem>
        <SelectItem value={NO_TEMPLATE_FOLDER}>{t("folders.unfiled")}</SelectItem>
        {folders.map(item => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
      </Select> : <Button type="button" variant="ghost" size="sm" className="min-h-10 justify-start gap-2 px-2 sm:min-h-8" disabled={disabled || editing} onClick={() => openDialog({ type: "folder" }, "")}><FolderPlus className="size-4" aria-hidden="true" />{t("folders.create")}</Button>}
      {folders.length ? <Tooltip content={t("folders.create")}><Button type="button" variant="ghost" size="sm" className={iconClass} disabled={disabled || editing} aria-label={t("folders.create")} onClick={() => openDialog({ type: "folder" }, "")}><FolderPlus className="size-4" aria-hidden="true" /></Button></Tooltip> : null}
      {activeFolder ? <Tooltip content={t("folders.manage")}><Button type="button" variant="ghost" size="sm" className={iconClass} disabled={disabled || editing} aria-label={t("folders.manage")} onClick={() => openDialog({ type: "folder", folder: activeFolder }, activeFolder.name)}><MoreHorizontal className="size-4" aria-hidden="true" /></Button></Tooltip> : null}
      {templates.length && folders.length ? <Tooltip content={t("folders.select")}><Button type="button" variant="ghost" size="sm" className={cn(iconClass, "ml-auto")} aria-pressed={selectionMode} disabled={disabled || editing} aria-label={t("folders.select")} onClick={() => selectionMode ? clearSelection() : setSelecting(true)}><ListChecks className="size-4" aria-hidden="true" /></Button></Tooltip> : null}
    </div>
    {selectionMode ? <div className="flex min-w-0 flex-wrap items-center gap-1 border-b border-[var(--ui-border)] px-1 py-1.5">
      <span role="status" className="mr-auto text-xs text-[var(--ui-text-muted)]">{t("folders.selected", { count: selected.length })}</span>
      {selected.length ? <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => openDialog({ type: "move" }, "")}>{t("folders.move")}</Button> : null}
      <Button type="button" size="sm" variant="ghost" className={iconClass} disabled={disabled} aria-label={t("folders.clearSelection")} onClick={clearSelection}><X className="size-4" aria-hidden="true" /></Button>
    </div> : null}
    {templates.length ? <ul className="mt-1 space-y-1">{templates.map(template => {
      const checked = selectionMode && selection.ids.includes(template.id);
      return <li key={template.id} className="flex min-w-0 items-center gap-2">
        {selectionMode ? <input type="checkbox" className="ml-2 size-4 shrink-0 accent-[var(--ui-action-primary)]" disabled={disabled} checked={checked} onChange={() => selectTemplate(template.id, false)} aria-label={t("folders.selectItem", { name: template.name })} /> : null}
        <TaskSelectionButton disabled={disabled} onSelect={range => selectTemplate(template.id, range)} onOpen={event => selectionMode ? selectTemplate(template.id, false) : onOpen(template.id, event.currentTarget)}
          aria-current={!selectionMode && selectedId === template.id ? "true" : undefined} aria-pressed={selectionMode ? checked : undefined}
          className={cn("min-h-11 w-full min-w-0 rounded-[var(--ui-radius-control)] px-3 py-2.5 text-left transition-colors duration-200 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--ui-focus)] motion-reduce:transition-none", checked || !selectionMode && selectedId === template.id ? "bg-[var(--ui-surface-muted)]" : "hover:bg-[var(--ui-surface-subtle)]")}>
          {renderTemplate(template)}
        </TaskSelectionButton>
      </li>;
    })}</ul> : <p className="px-2 py-5 text-sm text-[var(--ui-text-muted)]">{emptyLabel}</p>}
    <Dialog isOpen={dialog !== null} title={dialog?.type === "move" ? t("folders.move") : folderEditing ? t("folders.manage") : t("folders.create")}
      closeDisabled={busy} closeLabel={t("cancel")} onRequestClose={() => { if (!busy) setDialog(null); }} className="max-w-md">
      <form className="space-y-4 p-4" onSubmit={event => { event.preventDefault(); void (dialog?.type === "move" ? moveTemplates() : saveFolder()); }}>
        {dialog?.type === "move" ? <Select value={value} aria-label={t("folders.destination")} placeholder={t("folders.destination")} disabled={busy} onValueChange={setValue} data-dialog-initial-focus>
          <SelectItem value={NO_TEMPLATE_FOLDER}>{t("folders.unfiled")}</SelectItem>
          {folders.map(item => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
        </Select> : <label htmlFor={fieldId} className="grid gap-1.5 text-sm font-medium">{t("folders.name")}<Input id={fieldId} data-dialog-initial-focus maxLength={120} value={value} disabled={busy} onChange={event => setValue(event.target.value)} /></label>}
        {error ? <p role="alert" className="text-sm text-[var(--ui-danger-text)]">{error}</p> : null}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {folderEditing ? <Button type="button" size="sm" variant="ghost" disabled={busy} className="mr-auto text-[var(--ui-danger-text)]" onClick={() => void deleteFolder(folderEditing)}>{t("folders.delete")}</Button> : null}
          <Button type="submit" size="sm" disabled={busy || !value.trim()}>{dialog?.type === "move" ? t("folders.move") : t("folders.save")}</Button>
        </div>
      </form>
    </Dialog>
  </>;
}
