import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { countOpenLifecycleTasks, getLifecycleTarget, hasProgressedEligibleTasks, validateLifecycleTransition, type ProjectLifecycleAction, type ProjectLifecycleStatus } from "@/lib/project-lifecycle";
import { getTodayDateOnly } from "@/lib/project-progress";
import { getProjectStageConfiguration } from "@/data/queries/project-stage-columns";
import { PATCH as respondToCalendarInvitation } from "@/app/api/calendar/invitations/[inviteId]/route";
import { defineDomainAction } from "../domain-tools";

const projectIdSchema = z.uuid();
const lifecycleInput = z.strictObject({ projectId: projectIdSchema, action: z.enum(["start", "pause", "resume", "complete", "reopen", "return_to_planned"]) });
const projectInput = z.strictObject({ projectId: projectIdSchema });
const invitationInput = z.strictObject({ inviteId: z.uuid(), response: z.enum(["accepted", "declined"]) });
const projectSnapshotSchema = z.strictObject({
  updatedAt: z.string(), status: z.string(), archivedAt: z.string().nullable(), completedAt: z.string().nullable(), stageConfigurationVersion: z.number().int(),
});

type ProjectActionInput = z.infer<typeof projectInput>;
type LifecycleInput = z.infer<typeof lifecycleInput>;

async function readProject(projectId: string, studioId: string) {
  const client = await createClient();
  const { data, error } = await client.from("projects")
    .select("id,name,status,archived_at,completed_at,updated_at,stage_configuration_version")
    .eq("id", projectId).eq("studio_id", studioId).maybeSingle();
  if (error || !data) throw new Error("This project is unavailable or has changed.");
  return { client, project: data };
}

async function prepareLifecycle(input: LifecycleInput, actor: { studioId: string }) {
  const { client, project } = await readProject(input.projectId, actor.studioId);
  const [tasksResult, stageConfig] = await Promise.all([
    client.from("tasks").select("stage,status").eq("project_id", project.id),
    getProjectStageConfiguration(project.id),
  ]);
  if (tasksResult.error || !tasksResult.data) throw new Error("Project lifecycle requirements could not be verified.");
  const to = getLifecycleTarget(input.action as ProjectLifecycleAction);
  const openTaskCount = countOpenLifecycleTasks(tasksResult.data, stageConfig.stages);
  const progressed = hasProgressedEligibleTasks(tasksResult.data, stageConfig.stages);
  const transition = validateLifecycleTransition({ from: project.status as ProjectLifecycleStatus, to, openTaskCount, hasProgressedEligibleTasks: progressed });
  if (project.archived_at || project.status === "archived" || !transition.valid) {
    throw new Error(transition.valid ? "Archived projects cannot change lifecycle." : "That lifecycle action is not available for this project.");
  }
  return {
    summary: `${input.action.replaceAll("_", " ")} project “${project.name}”`,
    fields: [
      { label: "Project", value: project.name },
      { label: "Current status", value: project.status },
      { label: "New status", value: to },
      { label: "Open production tasks", value: String(openTaskCount) },
      { label: "Effect", value: input.action === "complete" ? "Close the project after all production tasks are complete or cancelled." : input.action === "reopen" ? "Reopen the project and clear its completion date." : input.action === "return_to_planned" ? "Return the project to planned while all eligible tasks remain to do." : `${input.action.replaceAll("_", " ")} the project.` },
    ],
    snapshot: { updatedAt: project.updated_at, status: project.status, archivedAt: project.archived_at, completedAt: project.completed_at, stageConfigurationVersion: project.stage_configuration_version },
  };
}

async function updateProjectStatus(input: ProjectActionInput, actor: { studioId: string }, snapshotValue: unknown, next: { status: string; archivedAt?: string | null }) {
  const snapshot = projectSnapshotSchema.parse(snapshotValue);
  const { client } = await readProject(input.projectId, actor.studioId);
  let query = client.from("projects").update({ status: next.status, ...(next.archivedAt === undefined ? {} : { archived_at: next.archivedAt }) })
    .eq("id", input.projectId).eq("studio_id", actor.studioId).eq("updated_at", snapshot.updatedAt).eq("status", snapshot.status);
  query = snapshot.archivedAt === null ? query.is("archived_at", null) : query.eq("archived_at", snapshot.archivedAt);
  const { data, error } = await query.select("id,status,archived_at,completed_at").maybeSingle();
  if (error || !data) return null;
  return data;
}

export const lifecycleActions = [
  defineDomainAction({
    name: "change_project_lifecycle",
    title: "Change project lifecycle",
    adminOnly: true,
    requestSchema: lifecycleInput,
    endpoint: "PATCH /rest/v1/projects",
    prepare: prepareLifecycle,
    async execute(input, actor, context) {
      const to = getLifecycleTarget(input.action as ProjectLifecycleAction);
      const updated = await updateProjectStatus(input, actor, context.snapshot, { status: to });
      if (!updated) return { status: "failed" };
      return { status: "completed", result: { projectId: updated.id, status: updated.status, completedAt: updated.completed_at } };
    },
  }),
  defineDomainAction({
    name: "archive_project",
    title: "Archive a project",
    adminOnly: true,
    requestSchema: projectInput,
    endpoint: "PATCH /rest/v1/projects",
    async prepare(input, actor) {
      const { project } = await readProject(input.projectId, actor.studioId);
      if (project.status === "archived" || project.archived_at) throw new Error("This project is already archived.");
      return {
        summary: `Archive project “${project.name}”`,
        fields: [
          { label: "Project", value: project.name },
          { label: "Current status", value: project.status },
          { label: "New status", value: "archived" },
          { label: "Effect", value: "Move this project to the archive. Its completion date will be preserved." },
        ],
        snapshot: { updatedAt: project.updated_at, status: project.status, archivedAt: project.archived_at, completedAt: project.completed_at, stageConfigurationVersion: project.stage_configuration_version },
      };
    },
    async execute(input, actor, context) {
      const updated = await updateProjectStatus(input, actor, context.snapshot, { status: "archived", archivedAt: getTodayDateOnly() });
      if (!updated) return { status: "failed" };
      return { status: "completed", result: { projectId: updated.id, status: updated.status, archivedAt: updated.archived_at } };
    },
  }),
  defineDomainAction({
    name: "restore_project",
    title: "Restore a project",
    adminOnly: true,
    requestSchema: projectInput,
    endpoint: "PATCH /rest/v1/projects",
    async prepare(input, actor) {
      const { project } = await readProject(input.projectId, actor.studioId);
      if (project.status !== "archived" && !project.archived_at) throw new Error("This project is not archived.");
      const status = project.completed_at ? "completed" : "paused";
      return {
        summary: `Restore project “${project.name}”`,
        fields: [
          { label: "Project", value: project.name },
          { label: "Current status", value: "archived" },
          { label: "Restored status", value: status },
          { label: "Effect", value: "Remove this project from the archive and restore its established lifecycle state." },
        ],
        snapshot: { updatedAt: project.updated_at, status: project.status, archivedAt: project.archived_at, completedAt: project.completed_at, stageConfigurationVersion: project.stage_configuration_version },
      };
    },
    async execute(input, actor, context) {
      const snapshot = projectSnapshotSchema.parse(context.snapshot);
      const status = snapshot.completedAt ? "completed" : "paused";
      const updated = await updateProjectStatus(input, actor, snapshot, { status, archivedAt: null });
      if (!updated) return { status: "failed" };
      return { status: "completed", result: { projectId: updated.id, status: updated.status, archivedAt: updated.archived_at } };
    },
  }),
  defineDomainAction({
    name: "respond_calendar_invitation",
    title: "Respond to a calendar invitation",
    requestSchema: invitationInput,
    endpoint: "PATCH /rest/v1/calendar_event_invites",
    async prepare(input, actor) {
      const client = await createClient();
      const { data, error } = await client.from("calendar_event_invites")
        .select("id,event_id,user_id,status,responded_at,event:calendar_events!inner(title,starts_at,ends_at,studio_id,cancelled_at)")
        .eq("id", input.inviteId).eq("user_id", actor.userId).eq("event.studio_id", actor.studioId).maybeSingle();
      const event = data?.event && (Array.isArray(data.event) ? data.event[0] : data.event);
      if (error || !data || !event || event.cancelled_at || data.status === input.response) {
        throw new Error("This invitation is unavailable or already has that response.");
      }
      return {
        summary: `${input.response === "accepted" ? "Accept" : "Decline"} calendar invitation`,
        fields: [
          { label: "Event", value: event.title },
          { label: "Scheduled", value: `${event.starts_at} – ${event.ends_at}` },
          { label: "Current response", value: data.status },
          { label: "New response", value: input.response },
          { label: "Effect", value: "Save your response to this invitation." },
        ],
        snapshot: { status: data.status, respondedAt: data.responded_at, eventId: data.event_id },
      };
    },
    async execute(input, _actor, _context) {
      const response = await respondToCalendarInvitation(new Request("http://studioflow.local", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: "http://studioflow.local" },
        body: JSON.stringify({ status: input.response }),
      }), { params: Promise.resolve({ inviteId: input.inviteId }) });
      if (!response.ok) return { status: response.status >= 500 ? "uncertain" : "failed" };
      return { status: "completed", result: { inviteId: input.inviteId, response: input.response } };
    },
  }),
];

export const lifecycleActionInputSchemas = { lifecycleInput, projectInput, invitationInput };
