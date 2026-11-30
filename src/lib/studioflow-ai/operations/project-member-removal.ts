import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { defineDomainAction, previewTextFields, type DomainAction, type DomainActor } from "../domain-tools";

const requestSchema = z.strictObject({
  assignmentId: z.uuid(),
  projectId: z.uuid(),
  userId: z.uuid(),
  allowUnassigned: z.boolean(),
  reassignments: z.array(z.strictObject({ taskId: z.uuid(), assigneeId: z.uuid() })).max(500),
});

const impactSchema = z.strictObject({
  openTaskCount: z.number().int().nonnegative(),
  overdueTaskCount: z.number().int().nonnegative(),
  activeProjectCount: z.number().int().nonnegative(),
  projects: z.array(z.strictObject({
    projectId: z.uuid(),
    projectName: z.string(),
    tasks: z.array(z.strictObject({
      id: z.uuid(),
      title: z.string(),
      status: z.string(),
      dueDate: z.iso.date().nullable(),
      eligibleMembers: z.array(z.strictObject({ id: z.uuid(), fullName: z.string() })),
    })),
  })),
});

const previewSnapshotSchema = z.strictObject({
  assignmentId: z.uuid(),
  projectId: z.uuid(),
  userId: z.uuid(),
  memberUpdatedAt: z.iso.datetime({ offset: true }),
  projectName: z.string(),
  projectUpdatedAt: z.iso.datetime({ offset: true }),
  allowUnassigned: z.boolean(),
  decisions: z.array(z.strictObject({ task_id: z.uuid(), assignee_id: z.uuid() })),
  tasks: z.array(z.strictObject({
    id: z.uuid(),
    title: z.string(),
    status: z.string(),
    due_date: z.iso.date().nullable(),
    updated_at: z.iso.datetime({ offset: true }),
    assignee_id: z.uuid(),
  })),
});

type RemovalTask = z.infer<typeof impactSchema>["projects"][number]["tasks"][number];

async function prepareRemoval(request: z.infer<typeof requestSchema>, actor: DomainActor) {
  const client = await createClient();
  const { data: membership, error: membershipError } = await client.from("project_members")
    .select("id,project_id,user_id,updated_at")
    .eq("id", request.assignmentId).eq("project_id", request.projectId).eq("user_id", request.userId)
    .eq("is_active", true).maybeSingle();
  if (membershipError || !membership) throw new Error("Active project membership unavailable");

  const [{ data: project, error: projectError }, { data: profile, error: profileError }, { data: impactValue, error: impactError }] = await Promise.all([
    client.from("projects").select("id,name,updated_at").eq("id", request.projectId).eq("studio_id", actor.studioId).maybeSingle(),
    client.from("profiles").select("full_name").eq("id", request.userId).maybeSingle(),
    client.rpc("get_project_member_removal_impact", { p_assignment_id: request.assignmentId }, { get: true }),
  ]);
  const impact = impactSchema.safeParse(impactValue);
  if (projectError || !project || profileError || !profile || impactError || !impact.success) {
    throw new Error("Project member removal impact unavailable");
  }
  if (project.id !== membership.project_id || impact.data.projects.length !== 1
    || impact.data.projects[0]?.projectId !== request.projectId
    || impact.data.openTaskCount !== impact.data.projects[0].tasks.length) {
    throw new Error("Project member removal impact did not match the membership");
  }

  const impactTasks = impact.data.projects[0].tasks;
  const { data: currentTasks, error: tasksError } = await client.from("tasks")
    .select("id,title,status,due_date,updated_at,assignee_id")
    .eq("project_id", request.projectId).eq("assignee_id", request.userId)
    .not("status", "in", "(completed,cancelled)").order("id");
  if (tasksError || !currentTasks || currentTasks.length !== impactTasks.length) {
    throw new Error("Open work changed while preparing member removal");
  }

  const impactById = new Map(impactTasks.map((task) => [task.id, task]));
  if (currentTasks.some((task) => {
    const impactTask = impactById.get(task.id);
    return !impactTask || impactTask.title !== task.title || impactTask.status !== task.status || impactTask.dueDate !== task.due_date;
  })) throw new Error("Open work changed while preparing member removal");

  const decisionByTask = new Map<string, string>();
  for (const decision of request.reassignments) {
    if (decisionByTask.has(decision.taskId)) throw new Error("A task can only have one replacement assignment");
    const task = impactById.get(decision.taskId);
    if (!task || !task.eligibleMembers.some((member) => member.id === decision.assigneeId)) {
      throw new Error("Choose an active member of the project for each replacement assignment");
    }
    decisionByTask.set(decision.taskId, decision.assigneeId);
  }
  if (!request.allowUnassigned && decisionByTask.size !== impactTasks.length) {
    throw new Error("Every open task needs a replacement assignment");
  }

  const decisions = request.reassignments.map(({ taskId, assigneeId }) => ({ task_id: taskId, assignee_id: assigneeId }))
    .sort((left, right) => left.task_id.localeCompare(right.task_id));
  const tasks = currentTasks.map((task) => ({
    id: task.id,
    title: task.title,
    status: task.status,
    due_date: task.due_date,
    updated_at: task.updated_at,
    assignee_id: task.assignee_id,
  }));
  const taskAssignments = impactTasks.map((task) => {
    const assigneeId = decisionByTask.get(task.id);
    const assigneeName = assigneeId ? task.eligibleMembers.find((member) => member.id === assigneeId)?.fullName : null;
    return `${task.title} [${task.id}] · ${task.status}${task.dueDate ? ` · due ${task.dueDate}` : ""} · ${profile.full_name} → ${assigneeName ?? "Unassigned"}`;
  });

  return {
    summary: `Remove ${profile.full_name} from ${project.name}`,
    fields: [
      { label: "Project member", value: profile.full_name },
      { label: "Project", value: project.name },
      { label: "Open tasks affected", value: String(impactTasks.length) },
      { label: "Allow unassigned work", value: request.allowUnassigned ? "Yes" : "No" },
      ...previewTextFields("Affected tasks and approved assignments", taskAssignments.length ? taskAssignments.join("\n") : "No open tasks assigned to this member."),
    ],
    snapshot: {
      assignmentId: membership.id,
      projectId: membership.project_id,
      userId: membership.user_id,
      memberUpdatedAt: membership.updated_at,
      projectName: project.name,
      projectUpdatedAt: project.updated_at,
      allowUnassigned: request.allowUnassigned,
      decisions,
      tasks,
    },
  };
}

const removeProjectMember = defineDomainAction({
  name: "remove_project_member",
  title: "Remove a project member and resolve their open work",
  adminOnly: true,
  endpoint: "POST /rest/v1/rpc/remove_mcp_project_member",
  requestSchema,
  prepare: prepareRemoval,
  async execute(request, actor, context) {
    if (!actor.isAdmin || !previewSnapshotSchema.safeParse(context.snapshot).success) return { status: "failed" };
    const client = await createClient();
    const { error } = await client.rpc("remove_mcp_project_member");
    return error
      ? { status: "failed" }
      : { status: "completed", result: { assignmentId: request.assignmentId, projectId: request.projectId, removed: true } };
  },
});

export const projectMemberRemovalActions: DomainAction[] = [removeProjectMember];
