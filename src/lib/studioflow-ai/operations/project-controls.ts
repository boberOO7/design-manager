import "server-only";

import { z } from "zod";
import { getActiveStudioAdmin } from "@/data/queries/active-studio-admin";
import { createClient } from "@/lib/supabase/server";
import { getProjectStageConfiguration } from "@/data/queries/project-stage-columns";
import { projectStageInputSchema, validateProjectStageConfiguration } from "@/lib/project-stage-configuration";
import { defineDomainAction, previewTextFields } from "../domain-tools";

const projectAssignmentInput = z.strictObject({ projectId: z.uuid(), userId: z.uuid() });
const stageConfigurationInput = z.strictObject({
  projectId: z.uuid(),
  stages: z.array(projectStageInputSchema).min(1).max(40)
    .refine((stages) => validateProjectStageConfiguration(stages) !== null, "Choose a unique order for each stage and keep at least one stage enabled."),
  includeInProductivity: z.boolean(),
  showProgress: z.boolean(),
  expectedVersion: z.number().int().nonnegative(),
});
const assignmentSnapshotSchema = z.strictObject({ projectUpdatedAt: z.string() });
const stageSnapshotSchema = z.strictObject({ version: z.number().int().nonnegative(), stages: z.array(projectStageInputSchema) });

async function readProject(projectId: string, studioId: string) {
  const client = await createClient();
  const { data, error } = await client.from("projects")
    .select("id,name,studio_id,updated_at,archived_at,status")
    .eq("id", projectId).eq("studio_id", studioId).maybeSingle();
  if (error || !data || data.archived_at || data.status === "archived") throw new Error("This project is unavailable or archived.");
  return { client, project: data };
}

async function requireActiveAdmin(actor: { userId: string; studioId: string }) {
  const membership = await getActiveStudioAdmin();
  if (!membership || membership.authenticatedUserId !== actor.userId || membership.studio_id !== actor.studioId) {
    throw new Error("Only an active studio administrator can change project team or stages.");
  }
}

function sameStageSet(current: { stage: string }[], next: { stage: string }[]) {
  return current.length === next.length && current.every(({ stage }) => next.some((candidate) => candidate.stage === stage));
}

export const projectControlActions = [
  defineDomainAction({
    name: "assign_project_member",
    title: "Assign a studio member to a project",
    adminOnly: true,
    requestSchema: projectAssignmentInput,
    endpoint: "POST /rest/v1/rpc/ai_integration_assign_project_member",
    async prepare(input, actor) {
      await requireActiveAdmin(actor);
      const { client, project } = await readProject(input.projectId, actor.studioId);
      const [memberResult, assignmentResult] = await Promise.all([
        client.from("studio_members").select("user_id,profile:profiles!studio_members_user_id_fkey!inner(full_name,is_active)")
          .eq("studio_id", actor.studioId).eq("user_id", input.userId).eq("is_active", true).eq("profile.is_active", true).maybeSingle(),
        client.from("project_members").select("id").eq("project_id", project.id).eq("user_id", input.userId).eq("is_active", true).maybeSingle(),
      ]);
      const profile = memberResult.data?.profile && (Array.isArray(memberResult.data.profile) ? memberResult.data.profile[0] : memberResult.data.profile);
      if (memberResult.error || assignmentResult.error || !memberResult.data || !profile) throw new Error("Choose an active member of this studio.");
      if (assignmentResult.data) throw new Error("This member is already assigned to the project.");
      return {
        summary: `Assign ${profile.full_name} to “${project.name}”`,
        fields: [
          { label: "Project", value: project.name },
          { label: "Studio member", value: profile.full_name },
          { label: "Project role", value: "other" },
          { label: "Assigned area", value: "0 m²" },
          { label: "Effect", value: "Add this active studio member to the project team." },
        ],
        snapshot: { projectUpdatedAt: project.updated_at },
      };
    },
    async execute(input, _actor, context) {
      const snapshot = assignmentSnapshotSchema.parse(context.snapshot);
      const client = await createClient();
      const { data, error } = await client.rpc("ai_integration_assign_project_member", {
        p_project_id: input.projectId, p_user_id: input.userId, p_expected_project_updated_at: snapshot.projectUpdatedAt,
      });
      const assignmentId = z.uuid().safeParse(data);
      if (error || !assignmentId.success) return { status: error ? "failed" : "uncertain" };
      return { status: "completed", result: { projectId: input.projectId, userId: input.userId, assignmentId: assignmentId.data } };
    },
  }),
  defineDomainAction({
    name: "update_project_stage_configuration",
    title: "Update project stage configuration",
    adminOnly: true,
    requestSchema: stageConfigurationInput,
    endpoint: "POST /rest/v1/rpc/ai_integration_update_project_stage_configuration",
    async prepare(input, actor) {
      await requireActiveAdmin(actor);
      const { project } = await readProject(input.projectId, actor.studioId);
      const configuration = await getProjectStageConfiguration(project.id, { get: true });
      if (input.expectedVersion !== configuration.version) throw new Error("The project stages changed after this request was prepared.");
      if (!sameStageSet(configuration.stages, input.stages)) throw new Error("Stage removal is unavailable through this action.");
      const currentByStage = new Map(configuration.stages.map((stage) => [stage.stage, stage]));
      const directionNames = new Map(configuration.directions?.map(({ id, name, kind }) => [id, name ?? kind ?? "Unnamed direction"]));
      const changes = input.stages.map((stage) => {
        const current = currentByStage.get(stage.stage);
        if (!current || stage.kind !== current.kind) throw new Error("Choose the existing work type for each stage.");
        const direction = directionNames.get(stage.directionId ?? current.directionId ?? "");
        if (!direction) throw new Error("Choose an available project direction.");
        const currentDirection = directionNames.get(current.directionId ?? "") ?? "Unassigned";
        const currentRole = current.productivityRole ?? "none";
        return [
          `${current.displayName ?? stage.stage} → ${stage.displayName} (${stage.kind})`,
          `Availability ${current.isEnabled ? "enabled" : "disabled"} → ${stage.isEnabled ? "enabled" : "disabled"}`,
          `Order ${current.displayOrder} → ${stage.displayOrder}`,
          `Direction ${currentDirection} → ${direction}`,
          `Progress weight ${current.progressWeight} → ${stage.progressWeight}`,
          `Productivity role ${currentRole} → ${stage.productivityRole ?? currentRole}`,
        ].join(" · ");
      });
      return {
        summary: `Update stages for “${project.name}”`,
        fields: [
          { label: "Project", value: project.name },
          ...previewTextFields("Stage changes", changes.join("\n")),
          { label: "Include in productivity", value: `${configuration.includeInProductivity} → ${input.includeInProductivity}` },
          { label: "Show progress", value: `${configuration.showProgress} → ${input.showProgress}` },
        ],
        snapshot: { version: configuration.version, stages: configuration.stages.map(({ stage, displayName, isEnabled, displayOrder, kind, progressWeight, directionId, productivityRole }) => ({
          stage, displayName: displayName ?? stage, isEnabled, displayOrder, kind, progressWeight,
          ...(directionId ? { directionId } : {}), ...(productivityRole ? { productivityRole } : {}),
        })) },
      };
    },
    async execute(input, _actor, context) {
      const snapshot = stageSnapshotSchema.parse(context.snapshot);
      const client = await createClient();
      const { error } = await client.rpc("ai_integration_update_project_stage_configuration", {
        p_request: {
          projectId: input.projectId,
          stages: input.stages,
          includeInProductivity: input.includeInProductivity,
          showProgress: input.showProgress,
          expectedVersion: snapshot.version,
        },
      });
      return error ? { status: "failed" } : { status: "completed", result: { projectId: input.projectId, version: snapshot.version + 1 } };
    },
  }),
];

export const projectControlActionSchemas = { projectAssignmentInput, stageConfigurationInput };
