import "server-only";

import { getActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import type { StudioChecklistTemplate } from "@/lib/studio-checklist-templates";

export async function getStudioChecklistTemplates({ includeArchived = false }: { includeArchived?: boolean } = {}): Promise<StudioChecklistTemplate[]> {
  return (await loadStudioChecklistTemplates(includeArchived)).items;
}

export async function getStudioChecklistTemplatePage(page: { offset: number; limit: number }) {
  return loadStudioChecklistTemplates(true, page);
}

async function loadStudioChecklistTemplates(includeArchived: boolean, page?: { offset: number; limit: number }): Promise<{ items: StudioChecklistTemplate[]; total: number }> {
  const membership = await getActiveStudioMembership();
  if (!membership) return { items: [], total: 0 };
  const supabase = await createClient();
  let templateQuery = supabase.from("checklist_templates")
    .select("id, name, archived_at, folder_id, folder:template_folders(name)", page ? { count: "exact" } : undefined)
    .eq("studio_id", membership.studio_id).order("name");
  if (!includeArchived) templateQuery = templateQuery.is("archived_at", null);
  if (page) templateQuery = templateQuery.order("id").range(page.offset, page.offset + page.limit - 1);
  const { data: templates, count, error: templateError } = await templateQuery;
  if (page && templateError?.code === "PGRST103") {
    let totalQuery = supabase.from("checklist_templates").select("id", { count: "exact", head: true })
      .eq("studio_id", membership.studio_id);
    if (!includeArchived) totalQuery = totalQuery.is("archived_at", null);
    const current = await totalQuery;
    if (!current.error && current.count !== null && page.offset >= current.count) return { items: [], total: current.count };
  }
  if (templateError) throw new Error("Unable to load checklist templates.", { cause: templateError });
  const total = count ?? templates?.length ?? 0;
  if (!templates?.length) return { items: [], total };
  const ids = templates.map((template) => template.id);
  const { data: stages, error: stageError } = await supabase.from("checklist_template_items").select("id, template_id, title, weight, position").in("template_id", ids).order("position").order("id");
  if (stageError) throw new Error("Unable to load checklist template stages.", { cause: stageError });
  const items = templates.map((template) => ({
    id: template.id,
    name: template.name,
    folderId: template.folder_id,
    folderName: template.folder?.name ?? null,
    archivedAt: template.archived_at,
    stages: (stages ?? []).filter((stage) => stage.template_id === template.id).map((stage) => ({ id: stage.id, title: stage.title, weight: stage.weight })),
  }));
  return { items, total };
}
