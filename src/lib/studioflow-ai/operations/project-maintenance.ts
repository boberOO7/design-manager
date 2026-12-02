import "server-only";

import { z } from "zod";
import { createProjectActualStartDateSchema, createProjectCompletionDateSchema, getProjectValidationMessages } from "@/lib/validation/project";
import { createClient } from "@/lib/supabase/server";
import { defineDomainAction } from "../domain-tools";
import { MCP_CRM_SCOPE } from "../scopes";

const id = z.uuid();
const projectDatesRequest = z.strictObject({
  projectId: id,
  actualStartDate: z.iso.date().nullable().optional(),
  completionDate: z.iso.date().optional(),
}).refine((value) => value.actualStartDate !== undefined || value.completionDate !== undefined);
const validationMessages = getProjectValidationMessages((key) => key);

const updateProjectActualDates = defineDomainAction({
  name: "update_project_actual_dates",
  title: "Correct project actual dates",
  adminOnly: true,
  requestSchema: projectDatesRequest,
  endpoint: "POST /rest/v1/rpc/update_mcp_project_actual_dates",
  async prepare(request, actor) {
    const client = await createClient();
    const { data: project, error } = await client.from("projects")
      .select("id,name,started_at,completed_at,status,archived_at,updated_at")
      .eq("id", request.projectId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !project) throw new Error("Project unavailable");
    if (request.actualStartDate !== undefined) {
      const parsed = createProjectActualStartDateSchema(validationMessages)
        .safeParse({ started_at: request.actualStartDate ?? "" });
      if (!parsed.success) throw new Error("The actual start date is invalid for this project.");
    }
    if (request.completionDate !== undefined) {
      if (project.status !== "completed" || project.archived_at) throw new Error("Only an active completed project can have its completion date corrected.");
      const parsed = createProjectCompletionDateSchema(validationMessages)
        .safeParse({ completed_at: request.completionDate });
      if (!parsed.success) throw new Error("The completion date is invalid for this project.");
    }
    const nextStart = request.actualStartDate === undefined ? project.started_at : request.actualStartDate;
    const nextCompletion = request.completionDate ?? project.completed_at;
    if (nextStart && nextCompletion && nextStart > nextCompletion) throw new Error("The completion date cannot precede the actual start date.");
    return {
      summary: `Correct actual dates for “${project.name}”`,
      fields: [
        ...(request.actualStartDate !== undefined
          ? [{ label: "Actual start", value: `${project.started_at ?? "Not set"} → ${request.actualStartDate ?? "Not set"}` }]
          : []),
        ...(request.completionDate !== undefined
          ? [{ label: "Completion date", value: `${project.completed_at ?? "Not set"} → ${request.completionDate}` }]
          : []),
      ],
      snapshot: {
        updatedAt: project.updated_at,
        actualStartDate: project.started_at,
        completionDate: project.completed_at,
        status: project.status,
        archivedAt: project.archived_at,
      },
    };
  },
  async execute(request) {
    const { data, error } = await (await createClient()).rpc("update_mcp_project_actual_dates");
    const result = z.object({ id: z.uuid(), actualStartDate: z.iso.date().nullable(), completionDate: z.iso.date().nullable() }).safeParse(data);
    return error || !result.success ? { status: "failed" } : { status: "completed", result: result.data };
  },
});

const deleteTaskRequest = z.strictObject({ taskId: id });
const deleteTask = defineDomainAction({
  name: "delete_project_task",
  title: "Delete an eligible project task",
  adminOnly: true,
  requestSchema: deleteTaskRequest,
  endpoint: "POST /rest/v1/rpc/delete_mcp_project_task",
  async prepare(request, actor) {
    const client = await createClient();
    const { data: task, error } = await client.from("tasks")
      .select("id,title,status,updated_at,project_id,project:projects!tasks_project_id_fkey!inner(studio_id,name,status,archived_at)")
      .eq("id", request.taskId).eq("project.studio_id", actor.studioId).maybeSingle();
    if (error || !task) throw new Error("Task unavailable");
    if (task.project.archived_at || task.project.status === "archived") throw new Error("Tasks in archived projects cannot be deleted.");
    const { count, error: workError } = await client.from("work_log_entries")
      .select("id", { count: "exact", head: true }).eq("task_id", task.id);
    if (workError || count === null) throw new Error("Recorded task work could not be checked.");
    if (count > 0) throw new Error("This task has recorded work and cannot be deleted. Cancel it to preserve work history.");
    return {
      summary: `Delete task “${task.title}”`,
      fields: [
        { label: "Task", value: task.title },
        { label: "Project", value: task.project.name },
        { label: "Status", value: task.status },
        { label: "Effect", value: "Delete the task and its task-owned checklist and scheduling details. Tasks with recorded Work Log time cannot be deleted." },
      ],
      snapshot: { projectId: task.project_id, projectName: task.project.name, title: task.title, status: task.status, updatedAt: task.updated_at },
    };
  },
  async execute(request) {
    const { data, error } = await (await createClient()).rpc("delete_mcp_project_task");
    return error || data !== true ? { status: "failed" } : { status: "completed", result: { taskId: request.taskId, deleted: true } };
  },
});

const deleteLeadRequest = z.strictObject({ leadId: id });
const deleteCrmLead = defineDomainAction({
  name: "delete_crm_lead",
  title: "Delete a CRM lead",
  scope: MCP_CRM_SCOPE,
  adminOnly: true,
  requestSchema: deleteLeadRequest,
  endpoint: "POST /rest/v1/rpc/delete_mcp_crm_lead",
  async prepare(request, actor) {
    const client = await createClient();
    const { data: lead, error } = await client.from("crm_leads")
      .select("id,client_name,status,updated_at").eq("id", request.leadId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !lead) throw new Error("CRM lead unavailable");
    const { count, error: proposalError } = await client.from("crm_lead_proposals")
      .select("id", { count: "exact", head: true }).eq("lead_id", lead.id).eq("studio_id", actor.studioId);
    if (proposalError || count === null) throw new Error("Saved proposals could not be checked.");
    if (count > 0) throw new Error("This lead has saved proposals and cannot be deleted.");
    return {
      summary: `Delete CRM lead “${lead.client_name}”`,
      fields: [
        { label: "Lead", value: lead.client_name },
        { label: "Status", value: lead.status },
        { label: "Saved proposals", value: "None" },
        { label: "Effect", value: "Delete this lead and its lead history and follow-up notification. Related intake records keep their saved content and lose the lead link." },
      ],
      snapshot: { clientName: lead.client_name, status: lead.status, updatedAt: lead.updated_at },
    };
  },
  async execute(request) {
    const { data, error } = await (await createClient()).rpc("delete_mcp_crm_lead");
    return error || data !== true ? { status: "failed" } : { status: "completed", result: { leadId: request.leadId, deleted: true } };
  },
});

const deleteTemplateFolderRequest = z.strictObject({ folderId: id, kind: z.enum(["project", "checklist"]) });
const deleteTemplateFolder = defineDomainAction({
  name: "delete_template_folder",
  title: "Delete an empty or populated template folder",
  adminOnly: true,
  requestSchema: deleteTemplateFolderRequest,
  endpoint: "POST /rest/v1/rpc/delete_mcp_template_folder",
  async prepare(request, actor) {
    const client = await createClient();
    const { data: folder, error } = await client.from("template_folders")
      .select("id,name,kind").eq("id", request.folderId).eq("studio_id", actor.studioId).eq("kind", request.kind).maybeSingle();
    if (error || !folder) throw new Error("Template folder unavailable.");
    const table = request.kind === "project" ? "project_templates" : "checklist_templates";
    const { data: templates, error: templatesError } = await client.from(table)
      .select("id,name").eq("studio_id", actor.studioId).eq("folder_id", folder.id).order("id");
    if (templatesError || !templates) throw new Error("Folder contents could not be checked.");
    return {
      summary: `Delete the ${request.kind} template folder “${folder.name}”`,
      fields: [
        { label: "Folder", value: folder.name },
        { label: "Template count", value: String(templates.length) },
        { label: "Effect", value: "Delete the folder and move its templates to Uncategorized." },
      ],
      snapshot: { name: folder.name, kind: folder.kind, templateIds: templates.map(({ id }) => id) },
    };
  },
  async execute(request) {
    const { data, error } = await (await createClient()).rpc("delete_mcp_template_folder");
    return error || data !== true ? { status: "failed" } : { status: "completed", result: { folderId: request.folderId, deleted: true } };
  },
});

export const projectMaintenanceActions = [updateProjectActualDates, deleteTask, deleteCrmLead, deleteTemplateFolder];
