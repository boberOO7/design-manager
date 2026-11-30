import "server-only";

import { z } from "zod";
import { getActiveStudioAdmin } from "@/data/queries/active-studio-admin";
import { createClient } from "@/lib/supabase/server";
import { defineDomainAction, defineDomainRead, previewTextFields, type DomainAction, type DomainActor } from "../domain-tools";

const templateFolderKind = z.enum(["project", "checklist"]);
const folderName = z.string().trim().min(1).max(120);

export const listTemplateFoldersInput = z.strictObject({
  kind: templateFolderKind.optional(),
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).max(5000).default(0),
});

export const listTemplateFolders = defineDomainRead({
  name: "list_template_folders",
  title: "Template folders",
  description: "Page project and checklist template folders by stable ID and supported kind. Administrator access required.",
  adminOnly: true,
  inputSchema: listTemplateFoldersInput,
  async execute(input, actor) {
    const client = await createClient();
    let query = client.from("template_folders").select("id,kind,name", { count: "exact" }).eq("studio_id", actor.studioId)
      .in("kind", input.kind ? [input.kind] : ["project", "checklist"]);
    const { data, error, count } = await query.order("kind").order("name").order("id")
      .range(input.offset, input.offset + input.limit - 1);
    if (error) throw new Error("Unable to load template folders.", { cause: error });
    const total = count ?? 0;
    return {
      items: (data ?? []).map(({ id, kind, name }) => ({ id, kind: templateFolderKind.parse(kind), name })),
      total,
      nextOffset: input.offset + input.limit < total ? input.offset + input.limit : null,
    };
  },
});

const createFolderRequest = z.strictObject({ kind: templateFolderKind, name: folderName });
const renameFolderRequest = z.strictObject({ folderId: z.uuid(), name: folderName });
const moveTemplatesRequest = z.strictObject({
  kind: templateFolderKind,
  templateIds: z.array(z.uuid()).min(1).max(50)
    .refine((ids) => new Set(ids).size === ids.length, "Choose each template once."),
  destinationFolderId: z.uuid().nullable(),
});
const createSnapshot = z.strictObject({ newFolder: z.literal(true) });
const renameSnapshot = z.strictObject({ folderId: z.uuid(), kind: templateFolderKind, name: z.string() });
const moveSnapshot = z.strictObject({
  kind: templateFolderKind,
  destinationFolderId: z.uuid().nullable(),
  destinationFolderName: z.string().nullable(),
  templates: z.array(z.strictObject({
    id: z.uuid(),
    name: z.string(),
    folderId: z.uuid().nullable(),
    folderName: z.string().nullable(),
    updatedAt: z.string(),
  })).min(1).max(50),
});

async function requireActiveAdmin(actor: DomainActor) {
  const membership = await getActiveStudioAdmin();
  if (!membership || membership.authenticatedUserId !== actor.userId || membership.studio_id !== actor.studioId) {
    throw new Error("Only an active studio administrator can organize template folders.");
  }
}

function escapedLike(value: string) {
  return value.replace(/[\\%_]/g, "\\$&");
}

async function assertFolderNameAvailable(
  client: Awaited<ReturnType<typeof createClient>>,
  studioId: string,
  kind: "project" | "checklist",
  name: string,
  exceptId?: string,
) {
  let query = client.from("template_folders").select("id").eq("studio_id", studioId).eq("kind", kind)
    .ilike("name", escapedLike(name));
  if (exceptId) query = query.neq("id", exceptId);
  const { data, error } = await query.maybeSingle();
  if (error || data) throw new Error("A folder with this name already exists in the catalog.");
}

const createTemplateFolder = defineDomainAction({
  name: "create_template_folder",
  title: "Create a template folder",
  adminOnly: true,
  endpoint: "POST /rest/v1/template_folders",
  requestSchema: createFolderRequest,
  async prepare(input, actor) {
    await requireActiveAdmin(actor);
    const client = await createClient();
    await assertFolderNameAvailable(client, actor.studioId, input.kind, input.name);
    return {
      summary: `Create ${input.kind} template folder “${input.name}”`,
      fields: [
        { label: "Catalog", value: input.kind === "project" ? "Project templates" : "Checklist templates" },
        { label: "Folder name", value: input.name },
      ],
      snapshot: { newFolder: true },
    };
  },
  async execute(input, actor, context) {
    if (!createSnapshot.safeParse(context.snapshot).success) return { status: "failed" as const };
    const client = await createClient();
    const { data, error } = await client.from("template_folders")
      .insert({ studio_id: actor.studioId, kind: input.kind, name: input.name })
      .select("id,kind,name").maybeSingle();
    if (error || !data) return { status: "failed" as const };
    return { status: "completed" as const, result: { id: data.id, kind: data.kind, name: data.name } };
  },
});

const renameTemplateFolder = defineDomainAction({
  name: "rename_template_folder",
  title: "Rename a template folder",
  adminOnly: true,
  endpoint: "PATCH /rest/v1/template_folders",
  requestSchema: renameFolderRequest,
  async prepare(input, actor) {
    await requireActiveAdmin(actor);
    const client = await createClient();
    const { data: folder, error } = await client.from("template_folders").select("id,kind,name")
      .eq("id", input.folderId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !folder) throw new Error("Template folder unavailable.");
    const kind = templateFolderKind.parse(folder.kind);
    await assertFolderNameAvailable(client, actor.studioId, kind, input.name, folder.id);
    return {
      summary: `Rename template folder “${folder.name}”`,
      fields: [
        { label: "Catalog", value: kind === "project" ? "Project templates" : "Checklist templates" },
        { label: "Current name", value: folder.name },
        { label: "New name", value: input.name },
      ],
      snapshot: { folderId: folder.id, kind, name: folder.name },
    };
  },
  async execute(input, actor, context) {
    const snapshot = renameSnapshot.safeParse(context.snapshot);
    if (!snapshot.success) return { status: "failed" as const };
    const client = await createClient();
    const { data, error } = await client.from("template_folders").update({ name: input.name })
      .eq("id", input.folderId).eq("studio_id", actor.studioId).eq("kind", snapshot.data.kind)
      .eq("name", snapshot.data.name).select("id,kind,name").maybeSingle();
    if (error || !data) return { status: "failed" as const };
    return { status: "completed" as const, result: { id: data.id, kind: data.kind, name: data.name } };
  },
});

const moveTemplateBatch = defineDomainAction({
  name: "move_templates_to_folder",
  title: "Move templates to a folder",
  adminOnly: true,
  endpoint: "POST /rest/v1/rpc/move_mcp_templates_to_folder",
  requestSchema: moveTemplatesRequest,
  async prepare(input, actor) {
    await requireActiveAdmin(actor);
    const client = await createClient();
    const templatesResult = input.kind === "project"
      ? await client.from("project_templates").select("id,name,folder_id,updated_at").eq("studio_id", actor.studioId).in("id", input.templateIds)
      : await client.from("checklist_templates").select("id,name,folder_id,updated_at").eq("studio_id", actor.studioId).in("id", input.templateIds);
    if (templatesResult.error || !templatesResult.data || templatesResult.data.length !== input.templateIds.length) {
      throw new Error("Every selected template must be available in this catalog.");
    }
    const destinationResult = input.destinationFolderId
      ? await client.from("template_folders").select("id,kind,name").eq("id", input.destinationFolderId)
        .eq("studio_id", actor.studioId).eq("kind", input.kind).maybeSingle()
      : { data: null, error: null };
    if (destinationResult.error || (input.destinationFolderId && !destinationResult.data)) {
      throw new Error("Choose a folder in the selected catalog.");
    }
    const originIds = [...new Set(templatesResult.data.flatMap(({ folder_id }) => folder_id ? [folder_id] : []))];
    const originsResult = originIds.length
      ? await client.from("template_folders").select("id,name,kind").eq("studio_id", actor.studioId).in("id", originIds)
      : { data: [], error: null };
    if (originsResult.error || !originsResult.data || originsResult.data.length !== originIds.length
      || originsResult.data.some((folder) => folder.kind !== input.kind)) {
      throw new Error("Template folder details are unavailable.");
    }
    const originNames = new Map(originsResult.data.map(({ id, name }) => [id, name]));
    const templates = templatesResult.data.map((template) => ({
      id: template.id,
      name: template.name,
      folderId: template.folder_id,
      folderName: template.folder_id ? originNames.get(template.folder_id) ?? null : null,
      updatedAt: template.updated_at,
    })).sort((left, right) => left.name.localeCompare(right.name) || left.id.localeCompare(right.id));
    if (templates.some((template) => template.folderId && !template.folderName)) {
      throw new Error("Template folder details are unavailable.");
    }
    const destinationName = destinationResult.data?.name ?? null;
    return {
      summary: `Move ${templates.length} ${input.kind} template${templates.length === 1 ? "" : "s"}`,
      fields: [
        { label: "Catalog", value: input.kind === "project" ? "Project templates" : "Checklist templates" },
        ...previewTextFields("Template moves", templates.map((template) =>
          `${template.name} (${template.id}) · ${template.folderName ?? "Uncategorized"} → ${destinationName ?? "Uncategorized"}`,
        ).join("\n")),
      ],
      snapshot: {
        kind: input.kind,
        destinationFolderId: input.destinationFolderId,
        destinationFolderName: destinationName,
        templates,
      },
    };
  },
  async execute(input, _actor, context) {
    const snapshot = moveSnapshot.safeParse(context.snapshot);
    if (!snapshot.success || snapshot.data.kind !== input.kind
      || snapshot.data.destinationFolderId !== input.destinationFolderId
      || snapshot.data.templates.length !== input.templateIds.length
      || snapshot.data.templates.some(({ id }) => !input.templateIds.includes(id))) {
      return { status: "failed" as const };
    }
    const client = await createClient();
    const { error } = await client.rpc("move_mcp_templates_to_folder");
    return error
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { kind: input.kind, templateIds: input.templateIds, destinationFolderId: input.destinationFolderId } };
  },
});

export const templateFolderActions: DomainAction[] = [createTemplateFolder, renameTemplateFolder, moveTemplateBatch];
