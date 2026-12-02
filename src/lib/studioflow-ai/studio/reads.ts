import "server-only";

import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { COUNTRY_CODES } from "@/lib/countries";
import { CONTRACTOR_KINDS } from "@/lib/contractor-profile";
import { createClient } from "@/lib/supabase/server";
import { getStudioProjectTemplatePage } from "@/data/queries/project-templates";
import { getStudioChecklistTemplatePage } from "@/data/queries/checklist-templates";
import { getStudioDirectionPresets } from "@/data/queries/work-direction-presets";
import { feedbackTemplateSchema, defaultFeedbackTemplate } from "@/lib/feedback-template";
import { literalSearchPattern, readPage } from "../reads/shared";
import { submissionPublicFields } from "./submission-privacy";
import { studioWideSurveySummary } from "./survey-privacy";

export const listContractorsInput = readPage.extend({
  query: z.string().trim().min(1).max(120).optional(),
  categoryId: z.uuid().optional(),
  countryCode: z.enum(COUNTRY_CODES).optional(),
  kind: z.enum(CONTRACTOR_KINDS).optional(),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});

/** Professional directory fields only. Contact details are behind the confidential scope. */
export async function listContractors(input: z.input<typeof listContractorsInput>) {
  const { query, categoryId, countryCode, kind, limit, offset } = listContractorsInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const client = await createClient();
  let contractorsQuery = client.from("contractors")
    .select("id,name,description,cooperation_status,is_recommended,country_code,city,kind,blacklist_reason,category:contractor_categories!inner(id,name,color_key),subcategory:contractor_subcategories!contractors_subcategory_category_fkey(id,name)", { count: "exact" })
    .eq("category.studio_id", access.membership.studio_id);
  if (query) contractorsQuery = contractorsQuery.ilike("name", literalSearchPattern(query));
  if (categoryId) contractorsQuery = contractorsQuery.eq("category_id", categoryId);
  if (countryCode) contractorsQuery = contractorsQuery.eq("country_code", countryCode);
  if (kind) contractorsQuery = contractorsQuery.eq("kind", kind);
  const [contractors, categories] = await Promise.all([
    contractorsQuery.order("name").order("id").range(offset, offset + limit - 1),
    client.from("contractor_categories").select("id,name,color_key,subcategories:contractor_subcategories(id,name)")
      .eq("studio_id", access.membership.studio_id).order("name"),
  ]);
  if (contractors.error || categories.error) throw new Error("Unable to load the contractor directory.", { cause: contractors.error ?? categories.error });
  const total = contractors.count ?? 0;
  return {
    contractors: (contractors.data ?? []).map((row) => ({
      id: row.id,
      name: row.name,
      description: row.description,
      cooperationStatus: row.cooperation_status,
      recommended: row.is_recommended,
      countryCode: row.country_code,
      city: row.city,
      kind: row.kind,
      blacklisted: Boolean(row.blacklist_reason),
      href: `/contractors/${row.id}`,
      category: row.category,
      subcategory: row.subcategory,
    })),
    categories: (categories.data ?? []).map(({ id, name, color_key, subcategories }) => ({ id, name, colorKey: color_key, subcategories })),
    total,
    nextOffset: offset + limit < total ? offset + limit : null,
  };
}

export const listEquipmentInput = readPage.extend({
  query: z.string().trim().min(1).max(120).optional(),
  lifecycleState: z.enum(["active", "spare", "in_service", "retired"]).optional(),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});

export async function listEquipment(input: z.input<typeof listEquipmentInput>) {
  const { query, lifecycleState, limit, offset } = listEquipmentInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  const client = await createClient();
  let inventoryQuery = client.from("equipment")
    .select("id,equipment_type,lifecycle_state,display_name,manufacturer,model,serial_number,asset_tag,workstation_id,cpu,gpu,ram,storage,recurring_maintenance_enabled,maintenance_interval_months,maintenance_responsible_id,next_maintenance_due_date,created_at,updated_at", { count: "exact" })
    .eq("studio_id", access.membership.studio_id);
  if (query) inventoryQuery = inventoryQuery.or(`display_name.ilike.${literalSearchPattern(query)},manufacturer.ilike.${literalSearchPattern(query)},model.ilike.${literalSearchPattern(query)},asset_tag.ilike.${literalSearchPattern(query)}`);
  if (lifecycleState) inventoryQuery = inventoryQuery.eq("lifecycle_state", lifecycleState);
  const { data, error, count } = await inventoryQuery.order("display_name", { nullsFirst: false }).order("id").range(offset, offset + limit - 1);
  if (error) throw new Error("Unable to load equipment inventory.", { cause: error });
  const items = data ?? [];
  const inService = items.filter((item) => item.lifecycle_state === "in_service").map(({ id }) => id);
  const activeServices = new Map<string, { id: string; eventType: string; startedOn: string }>();
  if (inService.length) {
    const { data: services, error: serviceError } = await client.from("equipment_service_events")
      .select("id,equipment_id,event_type,started_on")
      .eq("studio_id", access.membership.studio_id).in("equipment_id", inService).is("completed_on", null);
    if (serviceError) throw new Error("Unable to load open equipment services.", { cause: serviceError });
    for (const service of services) {
      activeServices.set(service.equipment_id, { id: service.id, eventType: service.event_type, startedOn: service.started_on });
    }
  }
  const total = count ?? 0;
  return { items: items.map((item) => ({ ...item, activeService: activeServices.get(item.id) ?? null })), total, nextOffset: offset + limit < total ? offset + limit : null };
}

export const listWorkstationsInput = readPage.extend({
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});

export async function listWorkstations(input: z.input<typeof listWorkstationsInput>) {
  const { limit, offset } = listWorkstationsInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  const client = await createClient();
  const { data, error, count } = await client.from("workstations")
    .select("id,number,workstation_type,name,assigned_employee_id,created_at,updated_at", { count: "exact" })
    .eq("studio_id", access.membership.studio_id).order("number").range(offset, offset + limit - 1);
  if (error) throw new Error("Unable to load workstations.", { cause: error });
  const total = count ?? 0;
  return { items: data ?? [], total, nextOffset: offset + limit < total ? offset + limit : null };
}

export const equipmentHistoryInput = z.object({
  equipmentId: z.uuid(),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});

export async function equipmentHistory(input: z.input<typeof equipmentHistoryInput>) {
  const { equipmentId, limit, offset } = equipmentHistoryInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  const client = await createClient();
  const { data: equipment, error: equipmentError } = await client.from("equipment").select("id")
    .eq("studio_id", access.membership.studio_id).eq("id", equipmentId).maybeSingle();
  if (equipmentError) throw new Error("Unable to load equipment history.", { cause: equipmentError });
  if (!equipment) return null;
  const { data, error, count } = await client.from("equipment_service_events")
    .select("id,event_type,started_on,completed_on,service_provider,cost_amount,cost_currency,started_notes,completion_notes", { count: "exact" })
    .eq("studio_id", access.membership.studio_id).eq("equipment_id", equipmentId).not("completed_on", "is", null)
    .order("completed_on", { ascending: false }).order("started_on", { ascending: false }).order("id", { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw new Error("Unable to load equipment history.", { cause: error });
  const total = count ?? 0;
  return { items: data ?? [], total, nextOffset: offset + limit < total ? offset + limit : null };
}

export const listOfficeAssignmentsInput = readPage.extend({
  status: z.enum(["assigned", "in_progress", "done", "cancelled"]).optional(),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});

export async function listOfficeAssignments(input: z.input<typeof listOfficeAssignmentsInput>, actor?: { userId: string; studioId: string; isAdmin: boolean }) {
  const { status, limit, offset } = listOfficeAssignmentsInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const membership = access.membership;
  if (actor && (actor.userId !== membership.authenticatedUserId || actor.studioId !== membership.studio_id)) return null;
  const client = await createClient();
  let query = client.from("office_assignments")
    .select("id,title,description,priority,deadline,status,created_at,updated_at,creator:studio_members!office_assignments_studio_id_creator_id_fkey(profile:profiles!studio_members_user_id_fkey(full_name)),responsible:studio_members!office_assignments_studio_id_responsible_id_fkey(profile:profiles!studio_members_user_id_fkey(full_name))", { count: "exact" })
    .eq("studio_id", membership.studio_id);
  if (!membership.system_role || membership.system_role !== "admin") query = query.eq("responsible_id", membership.authenticatedUserId);
  if (status) query = query.eq("status", status);
  const { data, error, count } = await query.order("created_at", { ascending: false }).order("id").range(offset, offset + limit - 1);
  if (error) throw new Error("Unable to load office assignments.", { cause: error });
  const items = (data ?? []).map((row) => ({
    id: row.id, title: row.title, description: row.description, priority: row.priority, deadline: row.deadline,
    status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
    creatorName: row.creator.profile.full_name, responsibleName: row.responsible.profile.full_name,
  }));
  const total = count ?? 0;
  return { items, total, nextOffset: offset + limit < total ? offset + limit : null };
}

export const listTemplatesInput = readPage.extend({
  kind: z.enum(["project", "checklist", "direction"]).default("project"),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});

export async function listTemplates(input: z.input<typeof listTemplatesInput>) {
  const { kind, limit, offset } = listTemplatesInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  if (kind === "checklist") {
    const { items, total } = await getStudioChecklistTemplatePage({ offset, limit });
    return { items, total, nextOffset: offset + limit < total ? offset + limit : null };
  }
  if (kind === "direction") {
    const items = await getStudioDirectionPresets();
    const page = items.slice(offset, offset + limit);
    const total = items.length;
    return { items: page, total, nextOffset: offset + limit < total ? offset + limit : null };
  }
  const { items: templates, total } = await getStudioProjectTemplatePage({ offset, limit });
  const items = templates.map((template) => ({
    id: template.id,
    name: template.name,
    projectType: template.projectType,
    isActive: template.isActive,
    isDefault: template.isDefault,
    folderId: template.folderId ?? null,
    stageNames: template.stageNames ?? {},
    stageProgressMethods: template.stageProgressMethods ?? {},
    tasks: template.tasks.map(({ id, stage, title, priority, position, checklistTemplateId, expectedWorkdays, dependencyMode, dependsOnIds }) => ({
      id, stage, title, priority, position, checklistTemplateId, expectedWorkdays, dependencyMode, dependsOnIds,
    })),
  }));
  return { items, total, nextOffset: offset + limit < total ? offset + limit : null };
}

export async function feedbackTemplate() {
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  const client = await createClient();
  const { data, error } = await client.from("feedback_templates")
    .select("draft,revision,published:feedback_template_versions!inner(config,version)")
    .eq("studio_id", access.membership.studio_id).maybeSingle();
  if (error) throw new Error("Unable to load the survey template.", { cause: error });
  return {
    template: data ? feedbackTemplateSchema.parse(data.published.config) : defaultFeedbackTemplate,
    draft: data ? feedbackTemplateSchema.parse(data.draft) : defaultFeedbackTemplate,
    revision: data?.revision ?? 0,
    version: data?.published.version ?? 1,
  };
}

export async function feedbackSummary() {
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  const client = await createClient();
  const { data, error } = await client.rpc("get_studio_feedback_summary", { p_studio_id: access.membership.studio_id }, { get: true })
    .is("period", null);
  if (error) throw new Error("Unable to load the studio survey summary.", { cause: error });
  const total = (data ?? []).find((row) => row.period === null);
  return studioWideSurveySummary(total);
}

export const listSubmissionsInput = readPage.extend({
  status: z.enum(["new", "accepted", "in_progress", "done", "rejected", "discussion", "planned", "implemented", "reviewing", "action_taken", "closed"]).optional(),
  type: z.enum(["request", "suggestion", "complaint"]).optional(),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});

/** Do not return author IDs or private administrative notes, including for anonymous records. */
export async function listSubmissions(input: z.input<typeof listSubmissionsInput>) {
  const { status, type, limit, offset } = listSubmissionsInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const client = await createClient();
  let query = client.from("submissions")
    .select("id,type,request_category,title,status,is_anonymous,priority,deadline,created_at,updated_at,author:profiles!submissions_author_id_fkey(full_name),responsible:studio_members!submissions_studio_id_responsible_id_fkey(profile:profiles!studio_members_user_id_fkey(full_name))", { count: "exact" })
    .eq("studio_id", access.membership.studio_id);
  if (status) query = query.eq("status", status);
  if (type) query = query.eq("type", type);
  const { data, error, count } = await query.order("created_at", { ascending: false }).order("id").range(offset, offset + limit - 1);
  if (error) throw new Error("Unable to load submissions.", { cause: error });
  const items = (data ?? []).map(submissionPublicFields);
  const total = count ?? 0;
  return { items, total, nextOffset: offset + limit < total ? offset + limit : null };
}

export const submissionDetailInput = z.object({
  submissionId: z.uuid(),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});

export async function submissionDetail(input: z.input<typeof submissionDetailInput>) {
  const { submissionId, limit, offset } = submissionDetailInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const client = await createClient();
  const { data, error } = await client.from("submissions").select("id,description,is_anonymous")
    .eq("studio_id", access.membership.studio_id).eq("id", submissionId).maybeSingle();
  if (error) throw new Error("Unable to load submission details.", { cause: error });
  if (!data) return null;
  // Anonymous records are omitted here so callers cannot use a guessed row UUID
  // to correlate details, activity, or other products that share the identifier.
  if (data.is_anonymous) return null;
  const { data: comments, error: commentsError, count } = await client.from("submission_comments")
    .select("id,body,created_at,author:profiles!submission_comments_author_id_fkey!inner(full_name)", { count: "exact" })
    .eq("studio_id", access.membership.studio_id).eq("submission_id", submissionId)
    .order("created_at").order("id").range(offset, offset + limit - 1);
  if (commentsError) throw new Error("Unable to load submission discussion.", { cause: commentsError });
  const total = count ?? 0;
  return {
    id: data.id,
    description: data.description,
    anonymous: false,
    comments: {
      items: (comments ?? []).map((row) => ({ id: row.id, body: row.body, createdAt: row.created_at, authorName: row.author.full_name })),
      total,
      nextOffset: offset + limit < total ? offset + limit : null,
    },
  };
}
