import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getAllowedOfficeAssignmentStatuses } from "@/lib/office-assignments";
import { manageOfficeAssignmentSchema } from "@/lib/validation/office-assignment";
import { defineDomainAction } from "../domain-tools";
import { MCP_CONFIDENTIAL_SCOPE } from "../scopes";

const setContractorProjectLink = defineDomainAction({
  name: "set_contractor_project_link",
  title: "Link or unlink a contractor and project",
  scope: MCP_CONFIDENTIAL_SCOPE,
  requestSchema: z.strictObject({ contractorId: z.uuid(), projectId: z.uuid(), linked: z.boolean() }),
  endpoint: "POST /rest/v1/rpc/set_mcp_contractor_project_link",
  async prepare(request, actor) {
    const db = await createClient();
    const [project, contractor, link] = await Promise.all([
      db.from("projects").select("name").eq("id", request.projectId).eq("studio_id", actor.studioId)
        .is("archived_at", null).neq("status", "archived").maybeSingle(),
      db.from("contractors").select("name,category:contractor_categories!inner(studio_id)")
        .eq("id", request.contractorId).eq("category.studio_id", actor.studioId).maybeSingle(),
      db.from("contractor_projects").select("project_id").eq("project_id", request.projectId)
        .eq("contractor_id", request.contractorId).maybeSingle(),
    ]);
    if (project.error || contractor.error || link.error || !project.data || !contractor.data) {
      throw new Error("Project or contractor unavailable.");
    }
    const linked = link.data !== null;
    return {
      summary: request.linked ? "Link contractor to project" : "Unlink contractor from project",
      fields: [
        { label: "Contractor", value: contractor.data.name },
        { label: "Project", value: project.data.name },
        { label: "Current link", value: linked ? "Linked" : "Unlinked" },
        { label: "Requested link", value: request.linked ? "Linked" : "Unlinked" },
      ],
      snapshot: { linked, contractorName: contractor.data.name, projectName: project.data.name },
    };
  },
  async execute(request) {
    const { data, error } = await (await createClient()).rpc("set_mcp_contractor_project_link");
    if (error || !data) return { status: "failed" };
    return { status: "completed", result: request };
  },
});

const manageOfficeAssignment = defineDomainAction({
  name: "manage_office_assignment",
  title: "Update an office assignment",
  description: "Update the responsible teammate, priority, deadline, or status. Omitted fields keep their current values. Pass null to clear the deadline.",
  adminOnly: true,
  requestSchema: manageOfficeAssignmentSchema.partial().required({ assignmentId: true }).strict()
    .refine(({ status, responsibleId, priority, deadline }) =>
      status !== undefined || responsibleId !== undefined || priority !== undefined || deadline !== undefined),
  endpoint: "POST /rest/v1/rpc/manage_mcp_office_assignment",
  async prepare(request, actor) {
    const db = await createClient();
    const { data: current, error } = await db.from("office_assignments")
      .select("title,status,responsible_id,priority,deadline,updated_at,responsible:studio_members!office_assignments_studio_id_responsible_id_fkey(profile:profiles!studio_members_user_id_fkey(full_name))")
      .eq("id", request.assignmentId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !current) throw new Error("Office assignment unavailable.");
    const status = request.status ?? current.status;
    if (current.status !== status && !getAllowedOfficeAssignmentStatuses(current.status, true).includes(status)) {
      throw new Error("Office assignment transition unavailable.");
    }
    const responsibleId = request.responsibleId ?? current.responsible_id;
    const { data: responsible, error: responsibleError } = await db.from("studio_members")
      .select("profile:profiles!studio_members_user_id_fkey!inner(full_name,is_active)")
      .eq("user_id", responsibleId).eq("studio_id", actor.studioId).eq("is_active", true)
      .eq("profile.is_active", true).maybeSingle();
    if (responsibleError || !responsible) throw new Error("Responsible teammate unavailable.");
    const nextName = responsible.profile.full_name;
    const deadline = request.deadline === undefined ? current.deadline : request.deadline;
    return {
      summary: `Update office assignment “${current.title}”`,
      fields: [
        { label: "Responsible", value: `${current.responsible.profile.full_name ?? current.responsible_id} → ${nextName ?? responsibleId}` },
        { label: "Priority", value: `${current.priority} → ${request.priority ?? current.priority}` },
        { label: "Deadline", value: `${current.deadline ?? "None"} → ${deadline ?? "None"}` },
        { label: "Status", value: `${current.status} → ${status}` },
      ],
      snapshot: { updatedAt: current.updated_at, responsibleName: nextName },
    };
  },
  async execute(request) {
    const { data, error } = await (await createClient()).rpc("manage_mcp_office_assignment");
    if (error || !data) return { status: "failed" };
    return { status: "completed", result: { id: data, ...request } };
  },
});

export const studioOperationalActions = [setContractorProjectLink, manageOfficeAssignment];
