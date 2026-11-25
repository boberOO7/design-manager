import type { Database } from "@/types/database.types";

export type TemplateFolder = Pick<Database["public"]["Tables"]["template_folders"]["Row"], "id" | "name">;
export type TemplateFolderKind = "project" | "checklist";

export const ALL_TEMPLATE_FOLDERS = "all";
export const NO_TEMPLATE_FOLDER = "unfiled";

export function filterTemplatesByFolder<T extends { folderId?: string | null }>(templates: T[], folder: string): T[] {
  if (folder === ALL_TEMPLATE_FOLDERS) return templates;
  const folderId = folder === NO_TEMPLATE_FOLDER ? null : folder;
  return templates.filter(template => (template.folderId ?? null) === folderId);
}

export function getNewTemplateFolderId(folder: string): string | null {
  return folder === ALL_TEMPLATE_FOLDERS || folder === NO_TEMPLATE_FOLDER ? null : folder;
}

export function moveTemplatesInCatalog<T extends { id: string; folderId?: string | null }>(templates: T[], ids: string[], folderId: string | null): T[] {
  const selected = new Set(ids);
  return templates.map(template => selected.has(template.id) ? { ...template, folderId } : template);
}

export function getTemplateCopyName(name: string, copyLabel: string, existingNames: string[]) {
  const existing = new Set(existingNames.map(value => value.toLowerCase()));
  for (let number = 1; ; number++) {
    const suffix = number === 1 ? ` (${copyLabel})` : ` (${copyLabel} ${number})`;
    const candidate = `${Array.from(name).slice(0, 120 - Array.from(suffix).length).join("").trimEnd()}${suffix}`;
    if (!existing.has(candidate.toLowerCase())) return candidate;
  }
}
