import "server-only";

import { z } from "zod";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/supabase/server";
import { createEditProjectSchema, createProjectSchema, getProjectValidationMessages } from "@/lib/validation/project";
import { projectCreationDirectionsSchema } from "@/lib/project-creation-directions";
import { PROJECT_TEMPLATE_STAGES, templateStageNamesSchema } from "@/lib/project-templates";
import { getStageLabel } from "@/lib/task-stages";
import { taskEditSchema } from "@/lib/validation/task";
import { calendarEventScheduleSchema, timeOffRequestSchema } from "@/lib/validation/calendar";
import { canCreateTimeOffRequestType } from "@/lib/calendar-creation";
import { deriveTimeOffUpdate } from "@/lib/time-off-request";
import { TIME_OFF_STATUSES } from "@/types/calendar";
import { PATCH as rescheduleCalendarEvent } from "@/app/api/calendar/events/[eventId]/route";
import { defineDomainAction, type DomainActor, type DomainExecutionContext, type DomainExecutionOutcome } from "../domain-tools";
import { MCP_CRM_SCOPE } from "../scopes";

const projectFormSchema = createProjectSchema(getProjectValidationMessages((key) => key));
const projectEditFormSchema = createEditProjectSchema(getProjectValidationMessages((key) => key));

const createProjectInput = z.strictObject({
  project: projectFormSchema,
  templateId: z.uuid().nullable().default(null),
  stageAssignees: z.array(z.strictObject({
    stage: z.enum(PROJECT_TEMPLATE_STAGES),
    assigneeId: z.uuid().nullable(),
  })).length(PROJECT_TEMPLATE_STAGES.length),
  directions: projectCreationDirectionsSchema.default([]),
});
const convertLeadInput = createProjectInput.extend({ leadId: z.uuid() });
const projectTemplateSnapshot = z.object({ templateUpdatedAt: z.string().nullable() });
const editProjectInput = z.strictObject({ projectId: z.uuid(), project: projectEditFormSchema });

const createTimeOffInput = z.strictObject({
  requestType: z.enum(["vacation", "day_off", "sick_leave"]),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  allDay: z.boolean(),
  startTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().default(null),
  endTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().default(null),
  privateNote: z.string().trim().max(2000).nullable().default(null),
}).superRefine((input, context) => {
  const canonical = timeOffRequestSchema.safeParse({ ...input, privateNote: input.privateNote ?? "" });
  if (!canonical.success) {
    for (const issue of canonical.error.issues) context.addIssue({ ...issue, path: issue.path });
  }
});
const timeOffReviewInput = z.strictObject({
  requestId: z.uuid(),
  reviewNote: z.string().trim().max(2000).nullable().default(null),
});
const cancelTimeOffInput = z.strictObject({ requestId: z.uuid() });

const createTaskCorrectionInput = z.strictObject({
  taskId: z.uuid(),
  description: z.string().trim().min(1).max(5000),
  assigneeId: z.uuid().nullable().optional(),
  dueDate: z.iso.date().nullable(),
  reviewerIds: z.array(z.uuid()).max(10).default([]),
});
const editTaskInput = z.strictObject({ taskId: z.uuid(), ...taskEditSchema.shape });

const rescheduleEventInput = z.strictObject({
  eventId: z.uuid(),
  ...calendarEventScheduleSchema.shape,
});

const cancelEventInput = z.strictObject({ eventId: z.uuid() });

async function prepareTimeOffReview(input: z.infer<typeof timeOffReviewInput>, actor: { studioId: string }, decision: "approve" | "reject") {
  const client = await createClient();
  const { data, error } = await client.from("time_off_requests")
    .select("id,user_id,request_type,start_date,end_date,all_day,start_time,end_time,status,updated_at")
    .eq("id", input.requestId).eq("studio_id", actor.studioId).maybeSingle();
  if (error || !data || data.status !== "pending") throw new Error("This time-off request is unavailable or no longer pending.");
  const [personResult, approvalsResult] = await Promise.all([
    client.from("profiles").select("full_name").eq("id", data.user_id).maybeSingle(),
    client.from("time_off_request_approvals").select("request_id", { count: "exact", head: true }).eq("request_id", data.id),
  ]);
  if (personResult.error || !personResult.data || approvalsResult.error || approvalsResult.count === null) {
    throw new Error("Time-off review details are unavailable.");
  }
  const requiredApprovals = data.request_type === "vacation" ? 2 : 1;
  return {
    summary: `${decision === "approve" ? "Approve" : "Reject"} time-off request`,
    fields: [
      { label: "Type", value: data.request_type.replaceAll("_", " ") },
      { label: "Requested by", value: personResult.data.full_name },
      { label: "Dates", value: `${data.start_date} – ${data.end_date}` },
      { label: "Time", value: data.all_day ? "All day" : `${data.start_time ?? ""}–${data.end_time ?? ""}` },
      { label: "Approvals", value: `${approvalsResult.count} of ${requiredApprovals}` },
      { label: "Decision", value: decision },
    ],
    snapshot: { status: data.status, updatedAt: data.updated_at, action: decision },
  };
}

const createProjectFromTemplate = defineDomainAction({
    name: "create_project_from_template",
    title: "Create a project from a template",
    adminOnly: true,
    requestSchema: createProjectInput,
    endpoint: "POST /rest/v1/rpc/ai_integration_create_project_from_template",
    async prepare(input, actor) {
      const client = await createClient();
      const [templateResult, memberResult, stageTranslations] = await Promise.all([
        input.templateId
          ? client.from("project_templates").select("id,name,project_type,is_active,updated_at,stage_names")
            .eq("id", input.templateId).eq("studio_id", actor.studioId).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        client.from("studio_members").select("user_id,system_role")
          .eq("studio_id", actor.studioId).eq("is_active", true),
        getTranslations("TaskStages"),
      ]);
      if (templateResult.error || (input.templateId && !templateResult.data)) throw new Error("The selected template is unavailable.");
      if (templateResult.data && (!templateResult.data.is_active || templateResult.data.project_type !== input.project.project_type)) {
        throw new Error("Choose an active template matching the project type.");
      }
      if (memberResult.error || !memberResult.data) throw new Error("Project assignments are unavailable.");
      const activeMemberIds = new Set(memberResult.data.map(({ user_id }) => user_id));
      const candidateAssignees = input.stageAssignees.flatMap(({ assigneeId }) => assigneeId ? [assigneeId] : []);
      const activeProfiles = candidateAssignees.length
        ? await client.from("profiles").select("id,full_name").in("id", candidateAssignees).eq("is_active", true)
        : { data: [], error: null };
      if (activeProfiles.error || !activeProfiles.data) throw new Error("Project assignments are unavailable.");
      const activeProfileIds = new Set(activeProfiles.data.map(({ id }) => id));
      if (input.stageAssignees.some(({ assigneeId }) => assigneeId && !activeMemberIds.has(assigneeId))) {
        throw new Error("Choose active members of this studio for the stage assignments.");
      }
      if (input.stageAssignees.some(({ assigneeId }) => assigneeId && !activeProfileIds.has(assigneeId))) {
        throw new Error("Choose active members of this studio for the stage assignments.");
      }
      if (new Set(input.stageAssignees.map(({ stage }) => stage)).size !== PROJECT_TEMPLATE_STAGES.length) {
        throw new Error("Choose each project stage once.");
      }
      const stageAssignees = input.stageAssignees.map(({ stage, assigneeId }) => ({ stage, assignee_id: assigneeId }));
      const roleById = new Map(memberResult.data.map(({ user_id, system_role }) => [user_id, system_role]));
      const nameById = new Map(activeProfiles.data.map(({ id, full_name }) => [id, full_name]));
      const stageNames = templateStageNamesSchema.safeParse(templateResult.data?.stage_names).data;
      const stageAssignmentSummary = stageAssignees.map(({ stage, assignee_id }) => {
        const stageLabel = getStageLabel(stage, (key) => stageTranslations(key), stageNames?.[stage]);
        const assignee = assignee_id
          ? `${nameById.get(assignee_id) ?? "Unavailable"} (${roleById.get(assignee_id) ?? "member"})`
          : "Unassigned";
        return `${stageLabel}: ${assignee}`;
      });
      const directionSummary = input.directions.map((direction) => {
        const components = direction.areaComponents?.map((component) =>
          `${component.name} ${component.actualArea} m² × ${component.coefficient}`,
        ).join(", ");
        return `${direction.name ?? direction.kind ?? "Direction"}, ${direction.areaM2} m² × ${direction.coefficient}${components ? `, components ${components}` : ""}`;
      });
      return {
        summary: `Create project “${input.project.name}”${templateResult.data ? ` from “${templateResult.data.name}”` : ""}`,
        fields: [
          { label: "Project", value: input.project.name },
          { label: "Project type", value: input.project.project_type ?? "Unspecified" },
          { label: "Custom project type", value: input.project.project_type === "other" ? input.project.project_type_custom ?? "Not set" : "Not applicable" },
          { label: "Country", value: input.project.country_code },
          { label: "Priority", value: input.project.priority },
          { label: "Area", value: `${input.project.total_area_m2} m²` },
          { label: "City", value: input.project.city || "Not set" },
          { label: "Site address", value: input.project.site_address || "Not set" },
          { label: "Client", value: input.project.client_name || "Not set" },
          { label: "Start date", value: input.project.start_date || "Not set" },
          { label: "Due date", value: input.project.due_date || "Not set" },
          { label: "Description", value: input.project.description || "Not set" },
          { label: "Template", value: templateResult.data?.name ?? "No template" },
          { label: "Stage assignments", value: stageAssignmentSummary.join("\n") },
          { label: "Directions", value: directionSummary.length ? directionSummary.join("\n") : "None" },
        ],
        snapshot: { templateUpdatedAt: templateResult.data?.updated_at ?? null },
      };
    },
    execute: (input, actor, context) => executeProjectCreation(input, actor, context),
});

async function executeProjectCreation(
  input: z.infer<typeof createProjectInput>, actor: DomainActor, context: DomainExecutionContext, leadId?: string,
): Promise<DomainExecutionOutcome> {
  const stageAssignees = input.stageAssignees.map(({ stage, assigneeId }) => ({ stage, assignee_id: assigneeId }));
  const snapshot = projectTemplateSnapshot.parse(context.snapshot);
  const project = {
    studio_id: actor.studioId,
    name: input.project.name,
    project_type: input.project.project_type,
    project_type_custom: input.project.project_type === "other" ? input.project.project_type_custom ?? null : null,
    country_code: input.project.country_code,
    city: input.project.city || null,
    city_geonames_id: input.project.city_geonames_id ?? null,
    site_address: input.project.site_address || null,
    client_name: input.project.client_name || null,
    description: input.project.description || null,
    total_area_m2: input.project.total_area_m2,
    priority: input.project.priority,
    start_date: input.project.start_date || null,
    due_date: input.project.due_date || null,
    directions: input.directions,
    ...(leadId ? { source_lead_id: leadId } : {}),
  };
  const { data, error } = await (await createClient()).rpc("ai_integration_create_project_from_template", {
    p_project: project,
    p_stage_assignees: stageAssignees,
    ...(input.templateId ? { p_template_id: input.templateId } : {}),
    ...(snapshot.templateUpdatedAt ? { p_expected_template_updated_at: snapshot.templateUpdatedAt } : {}),
  });
  const created = z.uuid().safeParse(data);
  if (error || !created.success) return { status: error ? "failed" : "uncertain" };
  return { status: "completed", result: { projectId: created.data, href: `/projects/${created.data}`, ...(leadId ? { leadId } : {}) } };
}

const convertLeadToProject = defineDomainAction({
  name: "convert_crm_lead_to_project",
  title: "Create a project for a CRM lead",
  description: "Create a project, link the selected lead and mark the lead won in one approved StudioFlow operation.",
  adminOnly: true,
  scope: MCP_CRM_SCOPE,
  requestSchema: convertLeadInput,
  endpoint: "POST /rest/v1/rpc/ai_integration_create_project_from_template",
  async prepare({ leadId, ...input }, actor) {
    const client = await createClient();
    const [preview, { data: lead, error }] = await Promise.all([
      createProjectFromTemplate.prepare(input, actor),
      client.from("crm_leads").select("client_name,status,project_id,updated_at")
        .eq("id", leadId).eq("studio_id", actor.studioId).maybeSingle(),
    ]);
    if (error || !lead || lead.project_id || lead.status === "lost" || lead.status === "invalid") {
      throw new Error("This lead is unavailable for project creation.");
    }
    return {
      ...preview,
      fields: [
        { label: "CRM lead", value: lead.client_name },
        { label: "CRM status", value: `${lead.status} → won` },
        { label: "CRM action", value: "Link the selected lead to the new project and record the conversion in CRM history." },
        ...preview.fields,
      ],
      snapshot: { ...projectTemplateSnapshot.parse(preview.snapshot), leadUpdatedAt: lead.updated_at, leadStatus: lead.status },
    };
  },
  execute: ({ leadId, ...input }, actor, context) => executeProjectCreation(input, actor, context, leadId),
});

export const operationsActions = [
  createProjectFromTemplate,
  convertLeadToProject,
  defineDomainAction({
    name: "edit_project",
    title: "Edit project details",
    adminOnly: true,
    requestSchema: editProjectInput,
    endpoint: "PATCH /rest/v1/projects",
    async prepare(input, actor) {
      const client = await createClient();
      const { data, error } = await client.from("projects")
        .select("id,name,status,archived_at,updated_at").eq("id", input.projectId).eq("studio_id", actor.studioId).maybeSingle();
      if (error || !data || data.status === "completed" || data.status === "archived" || data.archived_at) {
        throw new Error("Only active, incomplete projects can be edited.");
      }
      return {
        summary: `Edit project “${input.project.name}”`,
        fields: [
          { label: "Name", value: input.project.name },
          { label: "Project type", value: input.project.project_type ?? "Unspecified" },
          { label: "Custom project type", value: input.project.project_type === "other" ? input.project.project_type_custom ?? "Not set" : "Not applicable" },
          { label: "Country", value: input.project.country_code },
          { label: "City", value: input.project.city || "Not set" },
          { label: "Site address", value: input.project.site_address || "Not set" },
          { label: "Client", value: input.project.client_name || "Not set" },
          { label: "Description", value: input.project.description || "Not set" },
          { label: "Area", value: `${input.project.total_area_m2} m²` },
          { label: "Priority", value: input.project.priority },
          { label: "Start date", value: input.project.start_date || "Not set" },
          { label: "Due date", value: input.project.due_date || "Not set" },
        ],
        snapshot: { updatedAt: data.updated_at, status: data.status },
      };
    },
    async execute(input, actor, context) {
      const snapshot = z.object({ updatedAt: z.string(), status: z.string() }).parse(context.snapshot);
      const client = await createClient();
      const { data, error } = await client.from("projects").update({
        name: input.project.name,
        project_type: input.project.project_type,
        project_type_custom: input.project.project_type === "other" ? input.project.project_type_custom ?? null : null,
        country_code: input.project.country_code,
        city: input.project.city || null,
        city_geonames_id: input.project.city_geonames_id ?? null,
        site_address: input.project.site_address || null,
        client_name: input.project.client_name || null,
        description: input.project.description || null,
        total_area_m2: input.project.total_area_m2,
        priority: input.project.priority,
        start_date: input.project.start_date || null,
        due_date: input.project.due_date || null,
      }).eq("id", input.projectId).eq("studio_id", actor.studioId).eq("updated_at", snapshot.updatedAt)
        .eq("status", snapshot.status).is("archived_at", null).neq("status", "completed")
        .select("id").maybeSingle();
      if (error || !data) return { status: "failed" };
      return { status: "completed", result: { projectId: data.id, updated: true } };
    },
  }),
  defineDomainAction({
    name: "request_time_off",
    title: "Request time off",
    requestSchema: createTimeOffInput,
    endpoint: "POST /rest/v1/time_off_requests",
    async prepare(input, actor) {
      if (!canCreateTimeOffRequestType(actor.isAdmin ? "admin" : "employee", input.requestType)) {
        throw new Error("This absence type is not available for your StudioFlow role.");
      }
      return {
        summary: `Request ${input.requestType.replaceAll("_", " ")} from ${input.startDate} through ${input.endDate}`,
        fields: [
          { label: "Type", value: input.requestType.replaceAll("_", " ") },
          { label: "Dates", value: `${input.startDate} – ${input.endDate}` },
          { label: "Time", value: input.allDay ? "All day" : `${input.startTime ?? ""}–${input.endTime ?? ""}` },
          { label: "Private note", value: input.privateNote ?? "None" },
        ],
        snapshot: { requestType: input.requestType, startDate: input.startDate, endDate: input.endDate },
      };
    },
    async execute(input, actor) {
      const client = await createClient();
      const { data, error } = await client.from("time_off_requests").insert({
        studio_id: actor.studioId,
        user_id: actor.userId,
        request_type: input.requestType,
        start_date: input.startDate,
        end_date: input.endDate,
        all_day: input.allDay,
        start_time: input.allDay ? null : input.startTime ?? null,
        end_time: input.allDay ? null : input.endTime ?? null,
        private_note: input.privateNote,
      }).select("id,status").single();
      if (error || !data) return { status: error ? "failed" : "uncertain" };
      return { status: "completed", result: { requestId: data.id, status: data.status } };
    },
  }),
  defineDomainAction({
    name: "approve_time_off_request",
    title: "Approve a time-off request",
    adminOnly: true,
    requestSchema: timeOffReviewInput,
    endpoint: "POST /rest/v1/rpc/approve_time_off_request",
    async prepare(input, actor) {
      return prepareTimeOffReview(input, actor, "approve");
    },
    async execute(input, _actor) {
      const client = await createClient();
      const { data, error } = await client.rpc("approve_time_off_request", {
        p_request_id: input.requestId,
        ...(input.reviewNote ? { p_review_note: input.reviewNote } : {}),
      });
      const result = data?.[0];
      if (error || !result) return { status: error ? "failed" : "uncertain" };
      return {
        status: "completed",
        result: {
          requestId: input.requestId,
          status: result.status,
          approvalCount: result.approval_count,
          requiredApprovalCount: result.required_approval_count,
        },
      };
    },
  }),
  defineDomainAction({
    name: "reject_time_off_request",
    title: "Reject a time-off request",
    adminOnly: true,
    requestSchema: timeOffReviewInput,
    endpoint: "POST /rest/v1/rpc/reject_time_off_request",
    async prepare(input, actor) {
      return prepareTimeOffReview(input, actor, "reject");
    },
    async execute(input) {
      const client = await createClient();
      const { error } = await client.rpc("reject_time_off_request", {
        p_request_id: input.requestId,
        ...(input.reviewNote ? { p_review_note: input.reviewNote } : {}),
      });
      if (error) return { status: "failed" };
      return { status: "completed", result: { requestId: input.requestId, status: "rejected" } };
    },
  }),
  defineDomainAction({
    name: "cancel_time_off_request",
    title: "Cancel a time-off request",
    requestSchema: cancelTimeOffInput,
    endpoint: "PATCH /rest/v1/time_off_requests",
    async prepare(input, actor) {
      const client = await createClient();
      const { data, error } = await client.from("time_off_requests")
        .select("id,user_id,request_type,start_date,end_date,status,updated_at")
        .eq("id", input.requestId).eq("studio_id", actor.studioId).maybeSingle();
      if (error || !data) throw new Error("This time-off request is unavailable.");
      const role = actor.isAdmin ? "admin" : "employee";
      const update = deriveTimeOffUpdate({
        action: "cancel", actorId: actor.userId, actorRole: role, ownerId: data.user_id,
        currentStatus: data.status, now: new Date().toISOString(),
      });
      if (!update) throw new Error("This time-off request cannot be cancelled with your current access.");
      return {
        summary: "Cancel time-off request",
        fields: [
          { label: "Type", value: data.request_type.replaceAll("_", " ") },
          { label: "Dates", value: `${data.start_date} – ${data.end_date}` },
          { label: "Current status", value: data.status },
          { label: "New status", value: "cancelled" },
        ],
        snapshot: { status: data.status, updatedAt: data.updated_at, userId: data.user_id },
      };
    },
    async execute(input, actor, context) {
      const snapshot = z.object({ status: z.enum(TIME_OFF_STATUSES), updatedAt: z.string(), userId: z.uuid() }).parse(context.snapshot);
      const role = actor.isAdmin ? "admin" : "employee";
      const update = deriveTimeOffUpdate({
        action: "cancel", actorId: actor.userId, actorRole: role, ownerId: snapshot.userId,
        currentStatus: snapshot.status, now: new Date().toISOString(),
      });
      if (!update) return { status: "failed" };
      const client = await createClient();
      let query = client.from("time_off_requests").update(update)
        .eq("id", input.requestId).eq("studio_id", actor.studioId)
        .eq("status", snapshot.status).eq("updated_at", snapshot.updatedAt);
      if (!actor.isAdmin) query = query.eq("user_id", actor.userId);
      const { data, error } = await query.select("id").maybeSingle();
      if (error || !data) return { status: "failed" };
      return { status: "completed", result: { requestId: data.id, status: "cancelled" } };
    },
  }),
  defineDomainAction({
    name: "create_task_correction",
    title: "Create a task correction",
    requestSchema: createTaskCorrectionInput,
    endpoint: "POST /rest/v1/rpc/update_task_correction",
    async prepare(input, actor) {
      const client = await createClient();
      const { data: task, error } = await client.from("tasks")
        .select("id,title,status,assignee_id,project_id,project:projects!tasks_project_id_fkey!inner(studio_id,name,status,archived_at)")
        .eq("id", input.taskId).eq("project.studio_id", actor.studioId).maybeSingle();
      if (error || !task || task.status !== "completed" || task.project.archived_at || task.project.status === "archived") {
        throw new Error("Corrections can only be created for a completed, active task.");
      }
      if (!actor.isAdmin && task.assignee_id !== actor.userId) {
        throw new Error("Only the task assignee or a studio administrator can create this correction.");
      }
      if (!actor.isAdmin && input.assigneeId && input.assigneeId !== actor.userId) {
        throw new Error("You can only assign your own task correction.");
      }
      const { data: taskReviewers, error: reviewersError } = await client.from("task_reviewers")
        .select("reviewer_id,position").eq("task_id", task.id).order("position");
      if (reviewersError || !taskReviewers) throw new Error("Task review settings are unavailable.");
      const reviewerIds = input.reviewerIds.length ? input.reviewerIds : taskReviewers.map(({ reviewer_id }) => reviewer_id);
      if (!reviewerIds.length) throw new Error("Choose at least one reviewer for the correction.");
      if (!actor.isAdmin && reviewerIds.some((id, index) => id !== taskReviewers[index]?.reviewer_id)) {
        throw new Error("Only a studio administrator can change the task review sequence.");
      }
      const assigneeId = input.assigneeId ?? task.assignee_id ?? actor.userId;
      const peopleIds = [...new Set([assigneeId, ...reviewerIds])];
      const { data: people, error: peopleError } = await client.from("profiles")
        .select("id,full_name").in("id", peopleIds).eq("is_active", true);
      if (peopleError || !people) throw new Error("Task assignment details are unavailable.");
      const names = new Map(people.map(({ id, full_name }) => [id, full_name]));
      return {
        summary: `Create a correction for “${task.title}”`,
        fields: [
          { label: "Project", value: task.project.name },
          { label: "Correction", value: input.description },
          { label: "Assignee", value: names.get(assigneeId) ?? "Unavailable" },
          { label: "Due date", value: input.dueDate ?? "No due date" },
          { label: "Reviewers", value: reviewerIds.map((id) => names.get(id) ?? "Unavailable").join(", ") },
        ],
        snapshot: { taskStatus: task.status, projectStatus: task.project.status, reviewerIds: taskReviewers.map(({ reviewer_id }) => reviewer_id) },
      };
    },
    async execute(input, actor) {
      const client = await createClient();
      const { data, error } = await client.rpc("update_task_correction", {
        p_task_id: input.taskId,
        p_action: "create",
        p_description: input.description,
        ...(input.assigneeId ? { p_assignee_id: input.assigneeId } : {}),
        p_due_date: input.dueDate ?? undefined,
        ...(input.reviewerIds.length ? { p_reviewer_ids: input.reviewerIds } : {}),
      });
      if (error || !data) return { status: error ? "failed" : "uncertain" };
      return { status: "completed", result: { correctionId: data, taskId: input.taskId } };
    },
  }),
  defineDomainAction({
    name: "edit_task",
    title: "Edit task details",
    adminOnly: true,
    requestSchema: editTaskInput,
    endpoint: "POST /rest/v1/rpc/ai_integration_update_task_details",
    async prepare(input, actor) {
      const client = await createClient();
      const { data: task, error } = await client.from("tasks")
        .select("id,updated_at,status,project:projects!tasks_project_id_fkey!inner(studio_id,name,status,archived_at)")
        .eq("id", input.taskId).eq("project.studio_id", actor.studioId).maybeSingle();
      if (error || !task || task.project.archived_at || task.project.status === "archived") {
        throw new Error("This task is unavailable for editing.");
      }
      if (task.status === "completed" && !input.completed_at) {
        throw new Error("Completed tasks require a completion date.");
      }
      if (task.status !== "completed" && input.completed_at) {
        throw new Error("Only completed tasks can have a completion date.");
      }
      const peopleIds = [...new Set([
        ...(input.assignee_id ? [input.assignee_id] : []),
        ...input.collaborator_ids,
        ...(input.reviewer_ids ?? []),
      ])];
      const people = peopleIds.length
        ? await client.from("profiles").select("id,full_name").in("id", peopleIds).eq("is_active", true)
        : { data: [], error: null };
      if (people.error || !people.data || people.data.length !== peopleIds.length) {
        throw new Error("Choose active StudioFlow members for task assignments.");
      }
      const nameById = new Map(people.data.map(({ id, full_name }) => [id, full_name]));
      const dates = input.deadlines.map(({ target_status, due_date }) => `${target_status}: ${due_date}`).join(", ") || "None";
      return {
        summary: `Edit task “${input.title}” in “${task.project.name}”`,
        fields: [
          { label: "Title", value: input.title },
          { label: "Description", value: input.description ?? "Not set" },
          { label: "Priority", value: input.priority },
          { label: "Stage", value: input.stage },
          { label: "Assignee", value: input.assignee_id ? nameById.get(input.assignee_id) ?? "Unavailable" : "Unassigned" },
          { label: "Collaborators", value: input.collaborator_ids.map((id) => nameById.get(id) ?? "Unavailable").join(", ") || "None" },
          { label: "Reviewers", value: (input.reviewer_ids ?? []).map((id) => nameById.get(id) ?? "Unavailable").join(", ") || "Current sequence" },
          { label: "Deadlines", value: dates },
          { label: "Completed area", value: input.completed_area_m2?.toString() ?? "Not set" },
          { label: "Progress weight", value: input.progress_weight.toString() },
          { label: "Completion date", value: input.completed_at ?? "Not set" },
        ],
        snapshot: { taskUpdatedAt: task.updated_at, taskStatus: task.status },
      };
    },
    async execute(input, actor, context) {
      const snapshot = z.object({ taskUpdatedAt: z.string(), taskStatus: z.string() }).parse(context.snapshot);
      const client = await createClient();
      const { data: current, error: readError } = await client.from("tasks").select("updated_at,status")
        .eq("id", input.taskId).maybeSingle();
      if (readError || !current || current.updated_at !== snapshot.taskUpdatedAt || current.status !== snapshot.taskStatus) {
        return { status: "failed" };
      }
      const task = {
        title: input.title,
        description: input.description ?? null,
        assignee_id: input.assignee_id,
        priority: input.priority,
        completed_area_m2: input.completed_area_m2 ?? null,
        progress_weight: input.progress_weight,
        stage: input.stage,
        completed_at: current.status === "completed" ? input.completed_at : undefined,
        reviewer_ids: input.reviewer_ids,
        review_round_id: input.review_round_id,
        review_reviewer_id: input.review_reviewer_id,
      };
      const { error } = await client.rpc("ai_integration_update_task_details", {
        p_task_id: input.taskId,
        p_task: task,
        p_collaborator_ids: input.collaborator_ids,
        p_deadlines: input.deadlines,
        p_expected_updated_at: snapshot.taskUpdatedAt,
      });
      return error ? { status: "failed" } : { status: "completed", result: { taskId: input.taskId, updated: true } };
    },
  }),
  defineDomainAction({
    name: "reschedule_calendar_event",
    title: "Reschedule a calendar event",
    requestSchema: rescheduleEventInput,
    endpoint: "PATCH /rest/v1/calendar_events",
    async prepare(input, actor) {
      const client = await createClient();
      const { data, error } = await client.from("calendar_events")
        .select("id,title,event_type,starts_at,ends_at,updated_at,recurrence_rule,cancelled_at")
        .eq("id", input.eventId).eq("studio_id", actor.studioId).is("cancelled_at", null).maybeSingle();
      if (error || !data || data.event_type === "interview" || data.recurrence_rule
        || Date.parse(data.starts_at) !== Date.parse(input.expectedStartsAt)
        || Date.parse(data.ends_at) !== Date.parse(input.expectedEndsAt)) {
        throw new Error("This event is unavailable or has changed.");
      }
      return {
        summary: `Move “${data.title}” to ${input.startsAt}`,
        fields: [
          { label: "Event", value: data.title },
          { label: "Previous time", value: `${data.starts_at} – ${data.ends_at}` },
          { label: "New time", value: `${input.startsAt} – ${input.endsAt}` },
        ],
        snapshot: { updatedAt: data.updated_at, startsAt: data.starts_at, endsAt: data.ends_at },
        payload: { id: input.eventId, starts_at: input.startsAt, ends_at: input.endsAt, updated_at: data.updated_at },
      };
    },
    async execute(input, actor, context) {
      const snapshot = z.object({ updatedAt: z.string(), startsAt: z.string(), endsAt: z.string() }).parse(context.snapshot);
      const response = await rescheduleCalendarEvent(new Request("http://studioflow.local", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: "http://studioflow.local" },
        body: JSON.stringify({
          intent: "reschedule",
          startsAt: input.startsAt,
          endsAt: input.endsAt,
          expectedStartsAt: snapshot.startsAt,
          expectedEndsAt: snapshot.endsAt,
        }),
      }), { params: Promise.resolve({ eventId: input.eventId }) });
      if (!response.ok) return { status: response.status >= 500 ? "uncertain" : "failed" };
      return { status: "completed", result: { eventId: input.eventId, startsAt: input.startsAt, endsAt: input.endsAt } };
    },
  }),
  defineDomainAction({
    name: "cancel_calendar_event",
    title: "Cancel a calendar event",
    requestSchema: cancelEventInput,
    endpoint: "PATCH /rest/v1/calendar_events",
    async prepare(input, actor) {
      const client = await createClient();
      const { data, error } = await client.from("calendar_events")
        .select("id,title,event_type,starts_at,ends_at,updated_at,recurrence_rule")
        .eq("id", input.eventId).eq("studio_id", actor.studioId).is("cancelled_at", null).maybeSingle();
      if (error || !data || data.event_type === "interview" || data.recurrence_rule) {
        throw new Error("Only a single non-recruiting event can be cancelled by this action.");
      }
      return {
        summary: `Cancel “${data.title}”`,
        fields: [
          { label: "Event", value: data.title },
          { label: "Type", value: data.event_type },
          { label: "Scheduled", value: `${data.starts_at} – ${data.ends_at}` },
        ],
        snapshot: { updatedAt: data.updated_at, startsAt: data.starts_at, endsAt: data.ends_at },
      };
    },
    async execute(input, actor, context) {
      const snapshot = z.object({ updatedAt: z.string(), startsAt: z.string(), endsAt: z.string() }).parse(context.snapshot);
      const client = await createClient();
      const { data, error } = await client.from("calendar_events")
        .update({ cancelled_at: new Date().toISOString() })
        .eq("id", input.eventId).eq("studio_id", actor.studioId).eq("updated_at", snapshot.updatedAt)
        .eq("starts_at", snapshot.startsAt).eq("ends_at", snapshot.endsAt)
        .is("cancelled_at", null).is("recurrence_rule", null).select("id").maybeSingle();
      if (error || !data) return { status: "failed" };
      return { status: "completed", result: { eventId: data.id, cancelled: true } };
    },
  }),
];

export const operationInputSchemas = {
  createProject: createProjectInput,
  requestTimeOff: createTimeOffInput,
  rescheduleCalendarEvent: rescheduleEventInput,
};
