import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { getContractorDuplicateCandidates } from "@/data/queries/contractors";
import { COUNTRY_CODES } from "@/lib/countries";
import { CONTRACTOR_KINDS, canSaveContactPhones, canSaveContractorPhone, readContractorContacts, contractorContactSchema, contractorDesignerResourcesSchema, contractorEmail, contractorLinkSchema, contractorUrl, findPotentialContractorDuplicates, normalizeContractorPhone } from "@/lib/contractor-profile";
import { createClient } from "@/lib/supabase/server";
import { getAllowedOfficeAssignmentStatuses } from "@/lib/office-assignments";
import { feedbackTemplateSchema } from "@/lib/feedback-template";
import { commentSubmissionSchema, createSubmissionSchema, manageSubmissionSchema } from "@/lib/validation/submission";
import { equipmentAssignmentSchema, equipmentInputSchema, equipmentUpdateSchema, recordEquipmentHistorySchema } from "@/lib/validation/equipment";
import { canRejectSubmission, getAllowedNextStatuses, isSubmissionStatus, isSubmissionType, submissionTransitionRequiresResponsible } from "@/lib/submissions";
import { getTemplateDependencyIssue, getTemplateTaskDirectDependencies, templateStageNamesSchema, templateStageProgressMethodsSchema, type ProjectTemplateTask } from "@/lib/project-templates";
import { isProjectTypeKey, PROJECT_TYPE_KEYS } from "@/lib/validation/project";
import { defineDomainAction, previewTextFields, type DomainAction, type DomainActor } from "../domain-tools";
import { MCP_CONFIDENTIAL_SCOPE } from "../scopes";

const contractorWriteSchema = z.strictObject({
  name: z.string().trim().min(1).max(200),
  categoryId: z.uuid(),
  subcategoryId: z.uuid().nullable(),
  websiteUrl: contractorUrl.nullable(),
  phone: z.string().trim().max(32).nullable(),
  description: z.string().trim().nullable(),
  cooperationStatus: z.enum(["verified", "prospective"]).optional(),
  countryCode: z.enum(COUNTRY_CODES).nullable().optional(),
  city: z.string().trim().min(1).max(200).nullable().optional(),
  kind: z.enum(CONTRACTOR_KINDS).nullable().optional(),
  contactSource: z.string().trim().min(1).max(200).nullable().optional(),
  priceSegment: z.string().trim().min(1).max(200).nullable().optional(),
  emails: z.array(contractorEmail).optional(),
  contacts: z.array(contractorContactSchema).optional(),
  brands: z.array(z.string().trim().min(1).max(200)).optional(),
  tags: z.array(z.string().trim().min(1).max(200)).optional(),
  links: z.array(contractorLinkSchema).optional(),
  designerResources: contractorDesignerResourcesSchema.optional(),
});

function contractorPublicFields(request: z.infer<typeof contractorWriteSchema>) {
  return {
    country_code: request.countryCode,
    city: request.city,
    kind: request.kind,
    contact_source: request.contactSource,
    price_segment: request.priceSegment,
    emails: request.emails,
    contacts: request.contacts?.map((contact) => ({
      ...contact, ...(contact.phone ? { phone: normalizeContractorPhone(contact.phone) ?? contact.phone } : {}),
    })),
    brands: request.brands,
    tags: request.tags,
    external_links: request.links,
    designer_resources: request.designerResources,
  };
}

function contractorProfilePreview(request: z.infer<typeof contractorWriteSchema>) {
  const fields = [
    ["Country", request.countryCode], ["City", request.city], ["Counterparty type", request.kind],
    ["Contact source", request.contactSource], ["Price segment", request.priceSegment], ["Email addresses", request.emails],
    ["Contact people", request.contacts], ["Brands", request.brands], ["Tags", request.tags], ["Links", request.links],
    ["Designer resources available on the studio drive", request.designerResources],
  ] as const;
  return fields.flatMap(([label, value]) => value === undefined ? []
    : previewTextFields(label, value === null || (Array.isArray(value) && !value.length) ? "(empty)" : typeof value === "string" ? value : JSON.stringify(value, null, 2)));
}

const contractorCreateRequestSchema = contractorWriteSchema.extend({ emails: z.array(contractorEmail).min(1) });
const contractorUpdateRequestSchema = contractorWriteSchema.extend({ contractorId: z.uuid() });
const contractorClassificationSchema = z.object({ name: z.string(), subcategoryName: z.string().nullable() });
const contractorCreateSnapshot = contractorClassificationSchema.extend({ duplicateFingerprint: z.string().optional() });

async function contractorDuplicates(request: z.infer<typeof contractorWriteSchema>, studioId: string, editingId?: string) {
  const { candidates, error } = await getContractorDuplicateCandidates(studioId);
  if (error) throw new Error("Unable to check for duplicate contractors");
  const matches = findPotentialContractorDuplicates({
    name: request.name, phone: request.phone, emails: request.emails, contacts: request.contacts, website_url: request.websiteUrl,
  }, candidates, editingId);
  return {
    fields: matches.length ? previewTextFields("Possible duplicates", matches.map(({ name, reasons }) => `${name} (${reasons.join(", ")})`).join("\n")) : [],
    fingerprint: createHash("sha256").update(JSON.stringify(matches)).digest("hex"),
  };
}

async function contractorClassification(categoryId: string, subcategoryId: string | null, actor: DomainActor) {
  const client = await createClient();
  const { data: category, error: categoryError } = await client.from("contractor_categories")
    .select("id,name,studio_id").eq("id", categoryId).eq("studio_id", actor.studioId).maybeSingle();
  if (categoryError || !category) throw new Error("Contractor category unavailable");
  if (subcategoryId) {
    const { data: subcategory, error } = await client.from("contractor_subcategories")
      .select("id,name,category_id").eq("id", subcategoryId).eq("category_id", categoryId).maybeSingle();
    if (error || !subcategory) throw new Error("Contractor subcategory unavailable");
    return { name: category.name, subcategoryName: subcategory.name };
  }
  return { name: category.name, subcategoryName: null };
}

async function matchesContractorClassification(
  request: z.infer<typeof contractorWriteSchema>,
  actor: DomainActor,
  approved: z.infer<typeof contractorClassificationSchema>,
) {
  const current = await contractorClassification(request.categoryId, request.subcategoryId, actor);
  return current.name === approved.name && current.subcategoryName === approved.subcategoryName;
}

const contractorProfileSnapshot = z.object({
  name: z.string(),
  category_id: z.uuid(),
  subcategory_id: z.uuid().nullable(),
  website_url: z.string().nullable(),
  phone: z.string().nullable(),
  description: z.string().nullable(),
  cooperation_status: z.enum(["verified", "prospective"]),
  updated_at: z.string().optional(),
});
const contractorUpdateSnapshot = z.object({
  profile: contractorProfileSnapshot,
  classification: contractorClassificationSchema,
  duplicateFingerprint: z.string().optional(),
});

const createContractor = defineDomainAction({
  name: "create_contractor",
  title: "Request a contractor profile",
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "POST /rest/v1/contractors",
  requestSchema: contractorCreateRequestSchema,
  async prepare(request, actor) {
    const category = await contractorClassification(request.categoryId, request.subcategoryId, actor);
    if (request.cooperationStatus === "prospective" && !actor.isAdmin) throw new Error("Only administrators can create prospective contractors");
    if (!canSaveContractorPhone(request.phone) || !canSaveContactPhones(request.contacts)) throw new Error("Invalid contractor phone");
    const duplicates = await contractorDuplicates(request, actor.studioId);
    return {
      summary: `Create contractor ${request.name}`,
      fields: [
        { label: "Name", value: request.name },
        { label: "Category", value: category.name },
        { label: "Subcategory", value: category.subcategoryName ?? "Not provided" },
        { label: "Website", value: request.websiteUrl ?? "Not provided" },
        { label: "Phone", value: request.phone ?? "Not provided" },
        { label: "Cooperation status", value: request.cooperationStatus ?? "verified" },
        ...previewTextFields("Description", request.description ?? "Not provided"),
        ...contractorProfilePreview(request),
        ...duplicates.fields,
      ],
      snapshot: { ...category, duplicateFingerprint: duplicates.fingerprint },
    };
  },
  async execute(request, actor, context) {
    const approved = contractorCreateSnapshot.safeParse(context.snapshot);
    if (!approved.success || !await matchesContractorClassification(request, actor, approved.data)
      || (approved.data.duplicateFingerprint !== undefined && approved.data.duplicateFingerprint !== (await contractorDuplicates(request, actor.studioId)).fingerprint)) {
      return { status: "failed" as const };
    }
    const client = await createClient();
    const { data, error } = await client.from("contractors").insert({
      name: request.name,
      category_id: request.categoryId,
      subcategory_id: request.subcategoryId,
      website_url: request.websiteUrl,
      phone: request.phone ? normalizeContractorPhone(request.phone) ?? request.phone : null,
      ...contractorPublicFields(request),
      description: request.description,
      ...(request.cooperationStatus ? { cooperation_status: request.cooperationStatus } : {}),
      created_by: actor.userId,
    }).select("id").single();
    if (error || !data) return { status: "failed" as const };
    return { status: "completed" as const, result: { id: data.id, status: request.cooperationStatus ?? "verified" } };
  },
});

const updateContractor = defineDomainAction({
  name: "update_contractor",
  title: "Request a contractor profile change",
  adminOnly: true,
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "PATCH /rest/v1/contractors",
  requestSchema: contractorUpdateRequestSchema,
  async prepare(request, actor) {
    const category = await contractorClassification(request.categoryId, request.subcategoryId, actor);
    const client = await createClient();
    const { data: current, error } = await client.from("contractors")
      .select("name,cooperation_status,category_id,subcategory_id,website_url,phone,description,emails,contacts,updated_at,category:contractor_categories!inner(studio_id)")
      .eq("id", request.contractorId).eq("category.studio_id", actor.studioId).maybeSingle();
    if (error || !current) throw new Error("Contractor unavailable");
    if (request.emails !== undefined && request.emails.length === 0 && current.emails.length > 0) {
      throw new Error("At least one company email must be retained");
    }
    if (!canSaveContractorPhone(request.phone, current.phone) || !canSaveContactPhones(request.contacts, readContractorContacts(current.contacts))) throw new Error("Invalid contractor phone");
    const duplicates = await contractorDuplicates(request, actor.studioId, request.contractorId);
    return {
      summary: `Update contractor ${request.name}`,
      fields: [
        { label: "Current name", value: current.name },
        { label: "New name", value: request.name },
        { label: "Category", value: category.name },
        { label: "Subcategory", value: category.subcategoryName ?? "Not provided" },
        { label: "Website", value: request.websiteUrl ?? "Not provided" },
        { label: "Phone", value: request.phone ?? "Not provided" },
        { label: "Cooperation status", value: request.cooperationStatus ?? current.cooperation_status },
        ...previewTextFields("Description", request.description ?? "Not provided"),
        ...contractorProfilePreview(request),
        ...duplicates.fields,
      ],
      snapshot: { profile: contractorProfileSnapshot.parse(current), classification: category, duplicateFingerprint: duplicates.fingerprint },
    };
  },
  async execute(request, actor, context) {
    const expected = contractorUpdateSnapshot.safeParse(context.snapshot);
    if (!expected.success || !await matchesContractorClassification(request, actor, expected.data.classification)
      || (expected.data.duplicateFingerprint !== undefined && expected.data.duplicateFingerprint !== (await contractorDuplicates(request, actor.studioId, request.contractorId)).fingerprint)) {
      return { status: "failed" as const };
    }
    const client = await createClient();
    let update = client.from("contractors").update({
      name: request.name, category_id: request.categoryId, subcategory_id: request.subcategoryId,
      website_url: request.websiteUrl, phone: request.phone ? normalizeContractorPhone(request.phone) ?? expected.data.profile.phone : null, description: request.description,
      ...contractorPublicFields(request),
      ...(request.cooperationStatus ? { cooperation_status: request.cooperationStatus } : {}),
    }).eq("id", request.contractorId);
    for (const [field, value] of Object.entries(expected.data.profile)) {
      if (value !== undefined) update = value === null ? update.is(field, null) : update.eq(field, value);
    }
    const { data, error } = await update.select("id,cooperation_status").maybeSingle();
    return error || !data
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { id: data.id, status: data.cooperation_status } };
  },
});

const equipmentAssignmentRequestSchema = equipmentAssignmentSchema;
const assignEquipment = defineDomainAction({
  name: "assign_equipment",
  title: "Request an equipment assignment",
  adminOnly: true,
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "PATCH /rest/v1/equipment",
  requestSchema: equipmentAssignmentRequestSchema,
  async prepare(request, actor) {
    const client = await createClient();
    const { data: equipment, error: equipmentError } = await client.from("equipment")
      .select("id,display_name,asset_tag,workstation_id").eq("id", request.equipmentId).eq("studio_id", actor.studioId).maybeSingle();
    const workstationResult = request.workstationId
      ? await client.from("workstations").select("id,number,name").eq("id", request.workstationId).eq("studio_id", actor.studioId).maybeSingle()
      : { data: null, error: null };
    const workstation = workstationResult.data;
    const workstationError = workstationResult.error;
    if (equipmentError || workstationError || !equipment || (request.workstationId && !workstation)) throw new Error("Equipment or workstation unavailable");
    const { data: currentWorkstation, error } = equipment.workstation_id
      ? await client.from("workstations").select("number,name").eq("id", equipment.workstation_id).eq("studio_id", actor.studioId).maybeSingle()
      : { data: null, error: null };
    if (error) throw new Error("Current equipment assignment unavailable");
    return {
      summary: request.workstationId ? `Assign ${equipment.display_name} to workstation ${workstation?.number}` : `Return ${equipment.display_name} to unassigned inventory`,
      fields: [
        { label: "Equipment", value: String(equipment.display_name) },
        { label: "Asset tag", value: equipment.asset_tag ?? "Not provided" },
        { label: "Current workstation", value: currentWorkstation ? `${currentWorkstation.number}${currentWorkstation.name ? ` · ${currentWorkstation.name}` : ""}` : "Unassigned" },
        { label: "New workstation", value: workstation ? `${workstation.number}${workstation.name ? ` · ${workstation.name}` : ""}` : "Unassigned" },
      ],
      snapshot: { currentWorkstationId: equipment.workstation_id },
    };
  },
  async execute(request, actor, context) {
    const snapshot = z.object({ currentWorkstationId: z.uuid().nullable() }).safeParse(context.snapshot);
    if (!snapshot.success) return { status: "failed" as const };
    const client = await createClient();
    let query = client.from("equipment").update({ workstation_id: request.workstationId })
      .eq("id", request.equipmentId).eq("studio_id", actor.studioId);
    query = snapshot.data.currentWorkstationId === null
      ? query.is("workstation_id", null)
      : query.eq("workstation_id", snapshot.data.currentWorkstationId);
    const { data, error } = await query.select("id,display_name,workstation_id").maybeSingle();
    if (error) return { status: "failed" as const };
    if (!data) return { status: "failed" as const };
    return {
      status: "completed" as const,
      result: { id: data.id, name: data.display_name, workstationId: data.workstation_id, assignmentHistory: "not_recorded_by_current_studioflow_model" },
    };
  },
});

const recordEquipmentHistory = defineDomainAction({
  name: "record_equipment_history",
  title: "Request an equipment repair or upgrade record",
  adminOnly: true,
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "POST /rest/v1/rpc/record_equipment_history_event",
  requestSchema: recordEquipmentHistorySchema,
  async prepare(request, actor) {
    const client = await createClient();
    const { data, error } = await client.from("equipment").select("display_name,asset_tag")
      .eq("id", request.equipmentId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !data) throw new Error("Equipment unavailable");
    return {
      summary: `Record ${request.eventType} for ${data.display_name}`,
      fields: [
        { label: "Equipment", value: String(data.display_name) },
        { label: "Asset tag", value: data.asset_tag ?? "Not provided" },
        { label: "Event", value: request.eventType },
        { label: "Started", value: request.startedOn ?? request.completedOn },
        { label: "Completed", value: request.completedOn },
        { label: "Service provider", value: request.serviceProvider ?? "Not provided" },
        { label: "Cost", value: request.costAmount === null ? "Not provided" : `${request.costAmount} ${request.costCurrency ?? ""}` },
      ],
    };
  },
  async execute(request) {
    const client = await createClient();
    const { data, error } = await client.rpc("record_equipment_history_event", {
      p_equipment_id: request.equipmentId,
      p_event_type: request.eventType,
      p_completed_on: request.completedOn,
      ...(request.startedOn ? { p_started_on: request.startedOn } : {}),
      ...(request.serviceProvider ? { p_service_provider: request.serviceProvider } : {}),
      ...(request.costAmount !== null ? { p_cost_amount: request.costAmount } : {}),
      ...(request.costCurrency ? { p_cost_currency: request.costCurrency } : {}),
      ...(request.notes ? { p_notes: request.notes } : {}),
    });
    return error || !data
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { id: data, equipmentId: request.equipmentId, eventType: request.eventType } };
  },
});

const equipmentWriteSchema = equipmentInputSchema.refine((input) => Boolean(input.displayName), { message: "An equipment name is required.", path: ["displayName"] });

function equipmentValues(input: z.infer<typeof equipmentWriteSchema>) {
  return {
    equipment_type: input.equipmentType,
    lifecycle_state: input.lifecycleState,
    display_name: input.displayName,
    workstation_id: input.workstationId,
    manufacturer: input.manufacturer,
    model: input.model,
    serial_number: input.serialNumber,
    ...(input.assetTag ? { asset_tag: input.assetTag } : {}),
    ...(input.pcConfiguration !== undefined ? { pc_configuration: input.pcConfiguration } : {}),
    cpu: input.cpu,
    gpu: input.gpu,
    ram: input.ram,
    storage: input.storage,
    notes: input.notes,
    recurring_maintenance_enabled: input.recurringMaintenanceEnabled,
    maintenance_interval_months: input.recurringMaintenanceEnabled ? input.maintenanceIntervalMonths : null,
    next_maintenance_due_date: input.recurringMaintenanceEnabled ? input.nextMaintenanceDueDate : null,
    ...(input.maintenanceResponsibleId !== undefined ? { maintenance_responsible_id: input.maintenanceResponsibleId } : {}),
  };
}

const createEquipment = defineDomainAction({
  name: "create_equipment",
  title: "Request an equipment record",
  adminOnly: true,
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "POST /rest/v1/equipment",
  requestSchema: equipmentWriteSchema,
  async prepare(request, actor) {
    if (request.workstationId) {
      const { data, error } = await (await createClient()).from("workstations").select("id")
        .eq("id", request.workstationId).eq("studio_id", actor.studioId).maybeSingle();
      if (error || !data) throw new Error("Workstation unavailable");
    }
    return {
      summary: `Create equipment ${request.displayName}`,
      fields: [
        { label: "Name", value: request.displayName ?? "Unnamed" },
        { label: "Type", value: request.equipmentType },
        { label: "Lifecycle state", value: request.lifecycleState },
        { label: "Manufacturer", value: request.manufacturer ?? "Not provided" },
        { label: "Model", value: request.model ?? "Not provided" },
        { label: "Workstation", value: request.workstationId ?? "Unassigned" },
      ],
    };
  },
  async execute(request, actor) {
    const { data, error } = await (await createClient()).from("equipment")
      .insert({ studio_id: actor.studioId, ...equipmentValues(request) }).select("id,display_name").single();
    return error || !data
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { id: data.id, name: data.display_name } };
  },
});

const equipmentUpdateRequestSchema = equipmentUpdateSchema;

const updateEquipment = defineDomainAction({
  name: "update_equipment",
  title: "Request an equipment update",
  adminOnly: true,
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "PATCH /rest/v1/equipment",
  requestSchema: equipmentUpdateRequestSchema,
  async prepare(request, actor) {
    const client = await createClient();
    const { data: current, error } = await client.from("equipment").select("updated_at,display_name,lifecycle_state,workstation_id")
      .eq("id", request.equipmentId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !current) throw new Error("Equipment unavailable");
    return {
      summary: `Update equipment ${request.displayName}`,
      fields: [
        { label: "Equipment", value: current.display_name ?? "Unnamed" },
        { label: "Lifecycle state", value: `${current.lifecycle_state} → ${request.lifecycleState}` },
        { label: "Manufacturer", value: request.manufacturer ?? "Not provided" },
        { label: "Model", value: request.model ?? "Not provided" },
      ],
      snapshot: { updatedAt: current.updated_at },
    };
  },
  async execute(request, actor, context) {
    const expected = z.object({ updatedAt: z.iso.datetime({ offset: true }) }).safeParse(context.snapshot);
    if (!expected.success) return { status: "failed" as const };
    const { equipmentId, ...values } = request;
    const { data, error } = await (await createClient()).from("equipment").update(equipmentValues(values))
      .eq("id", equipmentId).eq("studio_id", actor.studioId).eq("updated_at", expected.data.updatedAt)
      .select("id,display_name,lifecycle_state").maybeSingle();
    return error || !data
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { id: data.id, name: data.display_name, lifecycleState: data.lifecycle_state } };
  },
});

const projectTemplateTaskSchema = z.strictObject({
  id: z.uuid(),
  stage: z.enum(["stage_1", "stage_2", "stage_3", "stage_4"]),
  title: z.string().trim().min(1).max(200),
  priority: z.enum(["low", "normal", "high", "urgent"]),
  position: z.number().int().min(0).max(10000),
  checklistTemplateId: z.uuid().nullable(),
  expectedWorkdays: z.number().int().positive().nullable(),
  dependencyMode: z.enum(["after_previous", "independent", "custom"]),
  dependsOnIds: z.array(z.uuid()).max(100),
});

const projectTemplateSaveSchema = z.strictObject({
  templateId: z.uuid().nullable(),
  folderId: z.uuid().nullable().optional(),
  name: z.string().trim().min(1).max(120),
  projectType: z.enum(PROJECT_TYPE_KEYS),
  isActive: z.boolean(),
  isDefault: z.boolean(),
  stageProgressMethods: templateStageProgressMethodsSchema,
  stageNames: templateStageNamesSchema,
  tasks: z.array(projectTemplateTaskSchema).max(500),
});

function templateTaskPayload(tasks: ProjectTemplateTask[]) {
  return ["stage_1", "stage_2", "stage_3", "stage_4"].flatMap((stage) => {
    const ordered = tasks.filter((task) => task.stage === stage).sort((left, right) => left.position - right.position || left.id.localeCompare(right.id));
    return ordered.map((task, index) => ({
      id: task.id,
      stage: task.stage,
      title: task.title,
      priority: task.priority,
      checklist_template_id: task.checklistTemplateId,
      expected_workdays: task.expectedWorkdays,
      dependency_mode: task.dependencyMode,
      depends_on_positions: getTemplateTaskDirectDependencies(tasks, task.id).map((dependencyId) => ordered.findIndex((candidate) => candidate.id === dependencyId)).filter((position) => position >= 0),
      position: index,
    }));
  });
}

const saveProjectTemplate = defineDomainAction({
  name: "save_project_template",
  title: "Request a project template change",
  adminOnly: true,
  endpoint: "POST /rest/v1/rpc/save_project_template",
  requestSchema: projectTemplateSaveSchema,
  async prepare(request, actor) {
    if (!isProjectTypeKey(request.projectType)) throw new Error("Project type unavailable");
    if (request.templateId && request.folderId) throw new Error("Moving a template uses a separate StudioFlow operation");
    const tasks: ProjectTemplateTask[] = request.tasks.map(({ id, stage, title, priority, position, checklistTemplateId, expectedWorkdays, dependencyMode, dependsOnIds }) => ({
      id, stage, title, priority, position, checklistTemplateId, expectedWorkdays, dependencyMode, dependsOnIds,
    }));
    if (getTemplateDependencyIssue(tasks)) throw new Error("Template task dependencies are invalid");
    const client = await createClient();
    const currentResult = request.templateId
      ? await client.from("project_templates").select("id,name,updated_at,is_active,is_default")
        .eq("id", request.templateId).eq("studio_id", actor.studioId).maybeSingle()
      : { data: null, error: null };
    if (currentResult.error || (request.templateId && !currentResult.data)) throw new Error("Project template unavailable");
    const { data: folder, error: folderError } = request.folderId
      ? await client.from("template_folders").select("id,name").eq("id", request.folderId).eq("studio_id", actor.studioId).eq("kind", "project").maybeSingle()
      : { data: null, error: null };
    if (folderError || (request.folderId && !folder)) throw new Error("Project template folder unavailable");
    return {
      summary: `${request.templateId ? "Update" : "Create"} project template ${request.name}`,
      fields: [
        { label: "Name", value: request.name },
        { label: "Project type", value: request.projectType },
        { label: "Active", value: request.isActive ? "Yes" : "No" },
        { label: "Default", value: request.isDefault ? "Yes" : "No" },
        { label: "Stage names", value: Object.entries(request.stageNames).map(([stage, name]) => `${stage}: ${name}`).join("\n") },
        { label: "Stage progress methods", value: Object.entries(request.stageProgressMethods).map(([stage, method]) => `${stage}: ${method}`).join("\n") },
        ...previewTextFields("Tasks", tasks.map((task) => {
          const dependencies = getTemplateTaskDirectDependencies(tasks, task.id).map((id) => tasks.find((candidate) => candidate.id === id)?.title ?? id);
          return [
            `${task.stage} · ${task.title} · ${task.priority}`,
            task.expectedWorkdays ? `${task.expectedWorkdays} workdays` : null,
            task.checklistTemplateId ? `Checklist ${task.checklistTemplateId}` : null,
            `Dependency mode ${task.dependencyMode}`,
            dependencies.length ? `After ${dependencies.join(", ")}` : null,
          ].filter(Boolean).join(" · ");
        }).join("\n")),
        { label: "Folder", value: folder?.name ?? "No folder" },
      ],
      snapshot: z.json().parse(currentResult.data
        ? { updatedAt: currentResult.data.updated_at, name: currentResult.data.name, isActive: currentResult.data.is_active, isDefault: currentResult.data.is_default }
        : { newTemplate: true }),
    };
  },
  async execute(request, actor, context) {
    if (request.templateId) {
      const expected = z.object({ updatedAt: z.iso.datetime({ offset: true }), name: z.string(), isActive: z.boolean(), isDefault: z.boolean() }).safeParse(context.snapshot);
      if (!expected.success) return { status: "failed" as const };
      const { data: current, error } = await (await createClient()).from("project_templates")
        .select("updated_at,name,is_active,is_default").eq("id", request.templateId).eq("studio_id", actor.studioId).maybeSingle();
      if (error || !current || current.updated_at !== expected.data.updatedAt || current.name !== expected.data.name
        || current.is_active !== expected.data.isActive || current.is_default !== expected.data.isDefault) return { status: "failed" as const };
    } else if (!z.object({ newTemplate: z.literal(true) }).safeParse(context.snapshot).success) return { status: "failed" as const };
    const client = await createClient();
    const { data, error } = await client.rpc("save_project_template", {
      p_studio_id: actor.studioId,
      p_name: request.name,
      p_project_type: request.projectType,
      p_is_active: request.isActive,
      p_is_default: request.isDefault,
      p_stage_progress_methods: request.stageProgressMethods,
      p_stage_names: request.stageNames,
      p_tasks: templateTaskPayload(request.tasks),
      ...(request.templateId ? { p_template_id: request.templateId } : {}),
      ...(!request.templateId && request.folderId ? { p_folder_id: request.folderId } : {}),
    });
    return error || !data
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { id: data, name: request.name, status: request.isActive ? "active" : "archived" } };
  },
});

const checklistTemplateSaveSchema = z.strictObject({
  templateId: z.uuid().nullable(),
  folderId: z.uuid().nullable().optional(),
  name: z.string().trim().min(1).max(120),
  stages: z.array(z.strictObject({ title: z.string().trim().min(1).max(160), weight: z.number().positive().max(100000) })).min(1).max(100),
});

const saveChecklistTemplate = defineDomainAction({
  name: "save_checklist_template",
  title: "Request a checklist template change",
  adminOnly: true,
  endpoint: "POST /rest/v1/rpc/save_checklist_template",
  requestSchema: checklistTemplateSaveSchema,
  async prepare(request, actor) {
    if (request.templateId && request.folderId) throw new Error("Moving a template uses a separate StudioFlow operation");
    const client = await createClient();
    const currentResult = request.templateId
      ? await client.from("checklist_templates").select("id,name,updated_at")
        .eq("id", request.templateId).eq("studio_id", actor.studioId).maybeSingle()
      : { data: null, error: null };
    if (currentResult.error || (request.templateId && !currentResult.data)) throw new Error("Checklist template unavailable");
    const { data: folder, error: folderError } = request.folderId
      ? await client.from("template_folders").select("id,name").eq("id", request.folderId).eq("studio_id", actor.studioId).eq("kind", "checklist").maybeSingle()
      : { data: null, error: null };
    if (folderError || (request.folderId && !folder)) throw new Error("Checklist template folder unavailable");
    return {
      summary: `${request.templateId ? "Update" : "Create"} checklist template ${request.name}`,
      fields: [
        { label: "Name", value: request.name },
        ...previewTextFields("Checklist items", request.stages.map(({ title, weight }) => `${title} · Weight ${weight}`).join("\n")),
        { label: "Folder", value: folder?.name ?? "No folder" },
      ],
      snapshot: z.json().parse(currentResult.data
        ? { updatedAt: currentResult.data.updated_at, name: currentResult.data.name }
        : { newTemplate: true }),
    };
  },
  async execute(request, actor, context) {
    if (request.templateId) {
      const expected = z.object({ updatedAt: z.iso.datetime({ offset: true }), name: z.string() }).safeParse(context.snapshot);
      if (!expected.success) return { status: "failed" as const };
      const { data, error } = await (await createClient()).from("checklist_templates").select("updated_at,name")
        .eq("id", request.templateId).eq("studio_id", actor.studioId).maybeSingle();
      if (error || !data || data.updated_at !== expected.data.updatedAt || data.name !== expected.data.name) return { status: "failed" as const };
    } else if (!z.object({ newTemplate: z.literal(true) }).safeParse(context.snapshot).success) return { status: "failed" as const };
    const { data, error } = await (await createClient()).rpc("save_checklist_template", {
      p_studio_id: actor.studioId,
      p_name: request.name,
      p_stages: request.stages,
      ...(request.templateId ? { p_template_id: request.templateId } : {}),
      ...(!request.templateId && request.folderId ? { p_folder_id: request.folderId } : {}),
    });
    return error || !data
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { id: data, name: request.name } };
  },
});

const directionPresetSchema = z.strictObject({
  kind: z.enum(["interior", "facade", "landscape", "architecture", "exterior", "custom"]),
  coefficient: z.number().positive(),
  recommendedMin: z.number().positive().nullable(),
  recommendedMax: z.number().positive().nullable(),
  templateId: z.uuid().nullable(),
  version: z.number().int().nonnegative(),
}).superRefine((value, context) => {
  if ((value.recommendedMin === null) !== (value.recommendedMax === null)
    || (value.recommendedMin !== null && value.recommendedMax !== null && value.recommendedMin >= value.recommendedMax)) {
    context.addIssue({ code: "custom", path: ["recommendedMax"], message: "Recommended maximum must exceed minimum." });
  }
});

const saveDirectionPreset = defineDomainAction({
  name: "save_direction_preset",
  title: "Request a work direction preset change",
  adminOnly: true,
  endpoint: "POST /rest/v1/rpc/save_studio_direction_preset",
  requestSchema: directionPresetSchema,
  async prepare(request, actor) {
    const client = await createClient();
    const { data, error } = await client.from("studio_direction_presets").select("version,coefficient,recommended_min,recommended_max,template_id")
      .eq("studio_id", actor.studioId).eq("kind", request.kind).maybeSingle();
    if (error || (data?.version ?? 0) !== request.version) throw new Error("Direction preset changed. Reload before editing.");
    if (request.templateId) {
      const { data: template, error: templateError } = await client.from("project_templates").select("id,name")
        .eq("id", request.templateId).eq("studio_id", actor.studioId).eq("is_active", true).maybeSingle();
      if (templateError || !template) throw new Error("Active project template unavailable");
    }
    return {
      summary: `Update ${request.kind} direction preset`,
      fields: [
        { label: "Direction", value: request.kind },
        { label: "Coefficient", value: String(request.coefficient) },
        { label: "Recommended minimum", value: String(request.recommendedMin ?? "Not set") },
        { label: "Recommended maximum", value: String(request.recommendedMax ?? "Not set") },
        { label: "Version", value: String(request.version) },
      ],
      snapshot: { version: data?.version ?? 0 },
    };
  },
  async execute(request, actor, context) {
    const expected = z.object({ version: z.number().int().nonnegative() }).safeParse(context.snapshot);
    if (!expected.success || expected.data.version !== request.version) return { status: "failed" as const };
    const { error } = await (await createClient()).rpc("save_studio_direction_preset", {
      p_studio_id: actor.studioId,
      p_input: {
        kind: request.kind,
        coefficient: request.coefficient,
        recommendedMin: request.recommendedMin,
        recommendedMax: request.recommendedMax,
        templateId: request.templateId,
        version: request.version,
      },
    });
    return error
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { saved: true, kind: request.kind } };
  },
});

const officeAssignmentCreateSchema = z.strictObject({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(5000),
  responsibleId: z.uuid(),
  priority: z.enum(["low", "normal", "high", "urgent"]),
  deadline: z.iso.date().nullable(),
});

const createOfficeAssignment = defineDomainAction({
  name: "create_office_assignment",
  title: "Request an office assignment",
  adminOnly: true,
  endpoint: "POST /rest/v1/rpc/create_office_assignment",
  requestSchema: officeAssignmentCreateSchema,
  async prepare(request, actor) {
    const client = await createClient();
    const { data, error } = await client.from("studio_members").select("profile:profiles!studio_members_user_id_fkey(full_name)")
      .eq("studio_id", actor.studioId).eq("user_id", request.responsibleId).eq("is_active", true).maybeSingle();
    if (error || !data) throw new Error("Responsible teammate unavailable");
    return {
      summary: `Create office assignment ${request.title}`,
      fields: [
        { label: "Title", value: request.title },
        { label: "Responsible", value: data.profile.full_name },
        { label: "Priority", value: request.priority },
        { label: "Deadline", value: request.deadline ?? "None" },
      ],
    };
  },
  async execute(request) {
    const client = await createClient();
    const { data, error } = await client.rpc("create_office_assignment", {
      p_title: request.title,
      p_description: request.description,
      p_responsible_id: request.responsibleId,
      p_priority: request.priority,
      ...(request.deadline ? { p_deadline: request.deadline } : {}),
    });
    if (error || !data) return { status: "failed" as const };
    return { status: "completed" as const, result: { id: data, title: request.title } };
  },
});

const officeAssignmentTransitionSchema = z.strictObject({
  assignmentId: z.uuid(),
  status: z.enum(["assigned", "in_progress", "done", "cancelled"]),
});

const transitionOfficeAssignment = defineDomainAction({
  name: "transition_office_assignment",
  title: "Request an office assignment status change",
  endpoint: "POST /rest/v1/rpc/transition_office_assignment",
  requestSchema: officeAssignmentTransitionSchema,
  async prepare(request, actor) {
    const client = await createClient();
    const { data, error } = await client.from("office_assignments")
      .select("id,title,status,responsible_id").eq("id", request.assignmentId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !data) throw new Error("Office assignment unavailable");
    if (!actor.isAdmin && data.responsible_id !== actor.userId) throw new Error("Office assignment is not yours");
    if (!getAllowedOfficeAssignmentStatuses(data.status, actor.isAdmin).includes(request.status)) throw new Error("Office assignment transition unavailable");
    return {
      summary: `Change ${data.title} to ${request.status}`,
      fields: [
        { label: "Assignment", value: data.title },
        { label: "Current status", value: data.status },
        { label: "New status", value: request.status },
      ],
      snapshot: { currentStatus: data.status },
    };
  },
  async execute(request, actor, context) {
    const expected = z.object({ currentStatus: z.string() }).safeParse(context.snapshot);
    if (!expected.success) return { status: "failed" as const };
    const client = await createClient();
    const { data: current, error: readError } = await client.from("office_assignments").select("status")
      .eq("id", request.assignmentId).eq("studio_id", actor.studioId).maybeSingle();
    if (readError || !current || current.status !== expected.data.currentStatus) return { status: "failed" as const };
    const { error } = await client.rpc("transition_office_assignment", { p_assignment_id: request.assignmentId, p_status: request.status });
    return error ? { status: "failed" as const } : { status: "completed" as const, result: { id: request.assignmentId, status: request.status } };
  },
});

const createSubmission = defineDomainAction({
  name: "create_submission",
  title: "Request a StudioFlow submission",
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "POST /rest/v1/rpc/create_submission",
  requestSchema: createSubmissionSchema,
  async prepare(request) {
    return {
      summary: `Create ${request.type} submission ${request.title}`,
      fields: [
        { label: "Type", value: request.type },
        { label: "Title", value: request.title },
        { label: "Description", value: request.description },
        { label: "Category", value: request.requestCategory ?? "None" },
        { label: "Anonymous", value: request.anonymous ? "Yes" : "No" },
      ],
    };
  },
  async execute(request) {
    const client = await createClient();
    const { data, error } = await client.rpc("create_submission", {
      p_type: request.type,
      p_title: request.title,
      p_description: request.description,
      p_anonymous: request.anonymous,
      ...(request.requestCategory ? { p_request_category: request.requestCategory } : {}),
    });
    if (error || !data) return { status: "failed" as const };
    return {
      status: "completed" as const,
      ...(request.anonymous
        ? { result: z.json().parse({ submitted: true, anonymous: true }) }
        : { result: z.json().parse({ submitted: true, id: data }) }),
    };
  },
});

const addSubmissionComment = defineDomainAction({
  name: "add_submission_comment",
  title: "Request a submission comment",
  scope: MCP_CONFIDENTIAL_SCOPE,
  endpoint: "POST /rest/v1/submission_comments",
  requestSchema: commentSubmissionSchema,
  async prepare(request, actor) {
    const client = await createClient();
    const { data, error } = await client.from("submissions").select("id,title,is_anonymous")
      .eq("id", request.submissionId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !data || data.is_anonymous) throw new Error("Submission comments unavailable");
    return {
      summary: `Add a comment to ${data.title}`,
      fields: [
        { label: "Submission", value: data.title },
        { label: "Comment", value: request.body },
      ],
    };
  },
  async execute(request, actor) {
    const client = await createClient();
    const { data, error } = await client.from("submission_comments").insert({
      submission_id: request.submissionId,
      studio_id: actor.studioId,
      author_id: actor.userId,
      body: request.body,
    }).select("id").single();
    return error || !data
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { id: data.id, submissionId: request.submissionId } };
  },
});

const manageSubmission = defineDomainAction({
  name: "manage_submission",
  title: "Request a submission workflow change",
  scope: MCP_CONFIDENTIAL_SCOPE,
  adminOnly: true,
  endpoint: "POST /rest/v1/rpc/manage_submission",
  requestSchema: manageSubmissionSchema.omit({ internalNote: true }),
  async prepare(request, actor) {
    const client = await createClient();
    const { data, error } = await client.from("submissions").select("id,title,type,status,priority,deadline,is_anonymous")
      .eq("id", request.submissionId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !data || !isSubmissionType(data.type) || !isSubmissionStatus(data.status)) throw new Error("Submission unavailable");
    const validTransition = getAllowedNextStatuses(data.type, data.status).includes(request.status)
      || (request.status === "rejected" && canRejectSubmission(data.type, data.status));
    if (!validTransition) throw new Error("Submission transition unavailable");
    if (submissionTransitionRequiresResponsible(data.type, request.status) && request.responsibleId === null) throw new Error("A responsible teammate is required");
    let responsibleName = "None";
    if (request.responsibleId) {
      const { data: responsible, error: responsibleError } = await client.from("studio_members")
        .select("profile:profiles!studio_members_user_id_fkey(full_name)")
        .eq("studio_id", actor.studioId).eq("user_id", request.responsibleId).eq("is_active", true).maybeSingle();
      if (responsibleError || !responsible) throw new Error("Responsible teammate unavailable");
      responsibleName = responsible.profile.full_name;
    }
    return {
      summary: `Change ${data.title} to ${request.status}`,
      fields: [
        { label: "Submission", value: data.title },
        { label: "Current status", value: data.status },
        { label: "New status", value: request.status },
        { label: "Responsible", value: responsibleName },
        { label: "Priority", value: request.priority },
        { label: "Deadline", value: request.deadline ?? "None" },
      ],
      snapshot: { currentStatus: data.status, currentPriority: data.priority, currentDeadline: data.deadline },
    };
  },
  async execute(request, actor, context) {
    const expected = z.object({ currentStatus: z.string(), currentPriority: z.string(), currentDeadline: z.string().nullable() }).safeParse(context.snapshot);
    if (!expected.success) return { status: "failed" as const };
    const client = await createClient();
    const { data: current, error: readError } = await client.from("submissions")
      .select("status,priority,deadline").eq("id", request.submissionId).eq("studio_id", actor.studioId).maybeSingle();
    if (readError || !current || current.status !== expected.data.currentStatus
      || current.priority !== expected.data.currentPriority || current.deadline !== expected.data.currentDeadline) return { status: "failed" as const };
    const { data: adminDetails, error: detailsError } = await client.from("submission_admin_details")
      .select("internal_note").eq("studio_id", actor.studioId).eq("submission_id", request.submissionId).maybeSingle();
    if (detailsError) return { status: "failed" as const };
    const { error } = await client.rpc("manage_submission", {
      p_submission_id: request.submissionId,
      p_status: request.status,
      p_priority: request.priority,
      p_internal_note: adminDetails?.internal_note ?? "",
      ...(request.responsibleId ? { p_responsible_id: request.responsibleId } : {}),
      ...(request.deadline ? { p_deadline: request.deadline } : {}),
    });
    return error
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { id: request.submissionId, status: request.status } };
  },
});

const feedbackTemplateSaveSchema = z.strictObject({
  config: feedbackTemplateSchema,
  revision: z.number().int().nonnegative(),
  publish: z.boolean(),
});

const saveFeedbackTemplate = defineDomainAction({
  name: "save_feedback_template",
  title: "Request a client survey template change",
  scope: MCP_CONFIDENTIAL_SCOPE,
  adminOnly: true,
  endpoint: "POST /rest/v1/rpc/save_feedback_template",
  requestSchema: feedbackTemplateSaveSchema,
  async prepare(request, actor) {
    const client = await createClient();
    const { data, error } = await client.from("feedback_templates").select("revision")
      .eq("studio_id", actor.studioId).maybeSingle();
    if (error) throw new Error("Survey template unavailable");
    const currentRevision = data?.revision ?? 0;
    if (request.revision !== currentRevision) throw new Error("Survey template changed. Reload it before editing.");
    return {
      summary: `${request.publish ? "Publish" : "Save draft of"} survey template ${request.config.title}`,
      fields: [
        { label: "Template", value: request.config.title },
        { label: "Subtitle", value: request.config.subtitle },
        { label: "Introduction", value: request.config.introduction },
        { label: "Thank-you message", value: request.config.thankYou },
        { label: "Appearance", value: `${request.config.accent} · ${request.config.background ?? "Default background"}` },
        ...previewTextFields("Questions", request.config.questions.map((question) => [
          question.label || question.id, question.type, question.visible ? "Visible" : "Hidden",
          question.required ? "Required" : "Optional",
          question.options.length ? `Choices: ${question.options.join(" / ")}` : null,
        ].filter(Boolean).join(" · ")).join("\n")),
        { label: "Current revision", value: String(currentRevision) },
        { label: "New state", value: request.publish ? "Published" : "Draft" },
      ],
      snapshot: { revision: currentRevision },
    };
  },
  async execute(request, actor, context) {
    const expected = z.object({ revision: z.number().int().nonnegative() }).safeParse(context.snapshot);
    if (!expected.success || expected.data.revision !== request.revision) return { status: "failed" as const };
    const client = await createClient();
    const { data, error } = await client.rpc("save_feedback_template", {
      p_studio_id: actor.studioId,
      p_config: request.config,
      p_revision: request.revision,
      p_publish: request.publish,
    });
    return error || !data
      ? { status: "failed" as const }
      : { status: "completed" as const, result: { revision: data, published: request.publish } };
  },
});

const createProjectFeedbackSchema = z.strictObject({
  projectId: z.uuid(),
  expiresAt: z.iso.datetime({ offset: true }),
});

const createProjectFeedback = defineDomainAction({
  name: "create_project_feedback",
  title: "Request a client feedback invitation",
  scope: MCP_CONFIDENTIAL_SCOPE,
  adminOnly: true,
  endpoint: "POST /rest/v1/rpc/create_project_feedback",
  requestSchema: createProjectFeedbackSchema,
  async prepare(request, actor) {
    if (Date.parse(request.expiresAt) <= Date.now()) throw new Error("Feedback expiry must be in the future");
    const { data, error } = await (await createClient()).from("projects").select("id,name")
      .eq("id", request.projectId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !data) throw new Error("Project unavailable");
    return {
      summary: `Prepare client feedback for ${data.name}`,
      fields: [
        { label: "Project", value: data.name },
        { label: "Expires", value: request.expiresAt },
        { label: "Delivery", value: "No message will be sent" },
      ],
    };
  },
  async execute(request, _actor, context) {
    const { data, error } = await (await createClient()).rpc("create_project_feedback", {
      p_project_id: request.projectId,
      p_expires_at: request.expiresAt,
    });
    if (error || !data) return { status: "failed" as const };
    return {
      status: "completed" as const,
      result: z.json().parse({
        invitationId: data,
        status: "prepared",
        projectUrl: new URL(`/projects/${request.projectId}?view=feedback`, context.origin).href,
      }),
    };
  },
});

export const studioActions: DomainAction[] = [
  createContractor,
  updateContractor,
  createEquipment,
  updateEquipment,
  saveProjectTemplate,
  saveChecklistTemplate,
  saveDirectionPreset,
  assignEquipment,
  recordEquipmentHistory,
  createOfficeAssignment,
  transitionOfficeAssignment,
  createSubmission,
  addSubmissionComment,
  manageSubmission,
  saveFeedbackTemplate,
  createProjectFeedback,
];
