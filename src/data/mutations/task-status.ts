import "server-only";

import { z } from "zod";

import { revalidatePath } from "next/cache";
import { getCurrentUserProfile } from "@/data/queries";
import { getActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getProjectTaskById, getProjectTasks, getTaskForStatusUpdate } from "@/data/queries/tasks";
import { getAssignableProjectMembers } from "@/data/queries/project-members";
import { getProjectStageColumns } from "@/data/queries/project-stage-columns";
import { canCompleteAttributedTask, doesTaskCompletionRequireProductivityAttribution } from "@/lib/productivity";
import { createClient } from "@/lib/supabase/server";
import { isTaskStage, taskStageSchema } from "@/lib/task-stages";
import { canWorkOnTaskInProject } from "@/lib/project-lifecycle";
import type { TaskStatusApprovalResult, TaskStatusMutationResult } from "@/lib/task-status-mutation";
import { projectTemplateStageApplicationSchema, taskBulkAssignmentPayloadSchema, taskBulkDeadlinePayloadSchema, taskBulkStageAssignmentPayloadSchema, taskBulkStatusMovePayloadSchema, taskStatusUpdateSchema } from "@/lib/validation/task";
import type { TaskUpdate } from "@/types/tasks";

type AuthorizedTask = NonNullable<Awaited<ReturnType<typeof getTaskForStatusUpdate>>>;

export type TaskMutationAuthorization =
  | { success: true; task: AuthorizedTask; isStudioAdmin: boolean }
  | { success: false; formError: string };

export async function authorizeTaskMutation(taskId: string): Promise<TaskMutationAuthorization> {
  const [profile, membership] = await Promise.all([
    getCurrentUserProfile(),
    getActiveStudioMembership(),
  ]);
  if (!profile || !profile.is_active || !membership || membership.authenticatedUserId !== profile.id) {
    return { formError: "An active studio membership is required.", success: false };
  }

  let task;
  try {
    task = await getTaskForStatusUpdate(taskId);
  } catch (error) {
    console.error("Unable to verify task status authorization", error);
    return { formError: "The task could not be verified.", success: false };
  }

  if (!task) return { formError: "The task was not found or is not available.", success: false };
  if ((task.directionStatus === "completed" && task.stageKind === "work") || !canWorkOnTaskInProject({ projectStatus: task.project.status, archivedAt: task.project.archived_at, stage: task.stage, stageKind: task.stageKind })) {
    return { formError: "Completed production tasks and archived project tasks are read-only.", success: false };
  }

  const isStudioAdmin = membership.system_role === "admin"
    && task.project.studio_id === membership.studio_id;
  const isAssignee = task.assignee_id === profile.id
    && task.project.studio_id === membership.studio_id;
  if (!isStudioAdmin && !isAssignee) {
    return { formError: "You can update only tasks assigned to you.", success: false };
  }

  return { isStudioAdmin, success: true, task };
}

type TaskStatusApprovalOptions = {
  expectedUpdatedAt?: string;
  expectedStatus?: TaskUpdate["status"];
  reportCommittedOnRefreshFailure?: boolean;
};

export function updateTaskStatusMutation(input: unknown): Promise<TaskStatusMutationResult>;
export function updateTaskStatusMutation(input: unknown, options: TaskStatusApprovalOptions): Promise<TaskStatusApprovalResult>;
export async function updateTaskStatusMutation(
  input: unknown,
  options?: TaskStatusApprovalOptions,
): Promise<TaskStatusApprovalResult> {
  const parsed = taskStatusUpdateSchema.safeParse(input);
  if (!parsed.success) return { formError: "Choose a valid task status.", success: false };

  const authorization = await authorizeTaskMutation(parsed.data.task_id);
  if (!authorization.success) return authorization;

  if (parsed.data.status === "completed" && isTaskStage(authorization.task.stage)) {
    const activeContributors = await getAssignableProjectMembers(
      authorization.task.project_id,
      authorization.task.project.studio_id,
    );
    const isActiveProjectMember = activeContributors.some((member) => member.id === authorization.task.assignee_id);
    if (!canCompleteAttributedTask({
      requiresProductivityAttribution: doesTaskCompletionRequireProductivityAttribution({
        stage: authorization.task.stage,
        completedAreaM2: authorization.task.completed_area_m2,
        projectAreaM2: authorization.task.directionAreaM2,
        productivityRole: authorization.task.productivityRole,
      }),
      assigneeId: authorization.task.assignee_id,
      isActiveProjectMember,
    })) {
      return { formError: "Assign productivity-bearing work to an active project member before marking it complete.", success: false };
    }
  }

  const stageColumns = await getProjectStageColumns(authorization.task.project_id);
  if (!isTaskStage(authorization.task.stage) || !stageColumns[authorization.task.stage].includes(parsed.data.status)) return { success: false, formError: "Choose a status enabled for this task stage." };
  const update: Pick<TaskUpdate, "status"> = { status: parsed.data.status };
  const supabase = await createClient();
  let query = supabase
    .from("tasks")
    .update(update)
    .eq("id", authorization.task.id);
  if (options?.expectedUpdatedAt !== undefined) query = query.eq("updated_at", options.expectedUpdatedAt);
  if (options?.expectedStatus !== undefined) query = query.eq("status", options.expectedStatus);
  const { data, error } = await query.select("id, project_id").maybeSingle();

  if (error || !data) {
    console.error("Unable to update task status", error);
    if (!error && options?.expectedUpdatedAt !== undefined) return { formError: "The task changed after approval. Refresh it and approve the current state.", success: false, conflict: true };
    return { formError: error?.message || "The task status could not be updated. Please try again.", success: false };
  }
  revalidatePath("/leaderboard");
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath("/my-tasks");

  if (options?.reportCommittedOnRefreshFailure) {
    return { committed: true, projectId: data.project_id, projectStatus: authorization.task.project.status, refreshPending: true, success: true };
  }
  const { data: project, error: projectError } = await supabase
    .from("projects")
    .select("status")
    .eq("id", data.project_id)
    .maybeSingle();
  if (projectError || !project) return { formError: "The task status was updated, but the project could not be refreshed. Please refresh the page.", success: false };
  const task = await getProjectTaskById(data.id);
  if (!task) return { formError: "The task status was updated, but the task could not be refreshed. Please refresh the page.", success: false };
  return { projectId: data.project_id, projectStatus: project.status, task, success: true };
}

export type BulkTaskStatusMutationResult =
  | { success: true; projectId: string; projectStatus: string; tasks: Awaited<ReturnType<typeof getProjectTasks>> }
  | { success: false; formError: string };

export async function bulkMoveTaskStatusesMutation(projectId: string, input: unknown): Promise<BulkTaskStatusMutationResult> {
  const parsed = taskBulkStatusMovePayloadSchema.safeParse(input);
  if (!parsed.success) return { formError: "Choose a valid batch and destination status.", success: false };

  const supabase = await createClient();
  const { error } = await supabase.rpc("bulk_move_project_tasks", {
    p_project_id: projectId,
    p_source_statuses: parsed.data.source_statuses,
    p_stage: parsed.data.stage,
    p_target_status: parsed.data.target_status,
    p_task_ids: parsed.data.task_ids,
  });
  if (error) {
    console.error("Unable to bulk update task statuses", error);
    return { formError: error.message || "The task batch could not be moved. Please try again.", success: false };
  }

  const [{ data: project, error: projectError }, tasks] = await Promise.all([
    supabase.from("projects").select("status").eq("id", projectId).maybeSingle(),
    getProjectTasks(projectId),
  ]);
  if (projectError || !project) return { formError: "The task batch was moved, but the project could not be refreshed. Please refresh the page.", success: false };

  revalidatePath("/leaderboard");
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath("/my-tasks");
  return { projectId, projectStatus: project.status, success: true, tasks };
}

export type BulkTaskStageAssignmentMutationResult =
  | { success: true; projectId: string; tasks: Awaited<ReturnType<typeof getProjectTasks>> }
  | { success: false; formError: string };

export type ProjectTemplateStageApplicationMutationResult =
  | { success: true; projectId: string; createdCount: number; tasks: Awaited<ReturnType<typeof getProjectTasks>> }
  | { success: false; formError: string };

export async function applyProjectTemplateStageMutation(projectId: string, input: unknown): Promise<ProjectTemplateStageApplicationMutationResult> {
  const parsed = projectTemplateStageApplicationSchema.safeParse(
    typeof input === "object" && input !== null ? { ...input, project_id: projectId } : input,
  );
  if (!parsed.success) return { formError: "Choose a valid project template and source stage.", success: false };

  const supabase = await createClient();
  const { data: createdCount, error } = await supabase.rpc("apply_project_template_stage", {
    p_destination_stage: parsed.data.destination_stage,
    ...(parsed.data.anchor_date ? { p_anchor_date: parsed.data.anchor_date } : {}),
    p_project_id: parsed.data.project_id,
    p_source_stage: parsed.data.source_stage,
    p_template_id: parsed.data.template_id,
  });
  if (error || createdCount === null) {
    console.error("Unable to apply project template stage", error);
    return { formError: error?.message || "The project template stage could not be applied. Please try again.", success: false };
  }

  const tasks = await getProjectTasks(parsed.data.project_id);
  revalidatePath(`/projects/${parsed.data.project_id}`);
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath("/my-tasks");
  return { createdCount, projectId: parsed.data.project_id, success: true, tasks };
}

export async function setProjectStageSchedulePausedMutation(projectId: string, input: unknown) {
  const parsed = z.object({ stage: taskStageSchema, paused: z.boolean(), reason: z.enum(["waiting_for_client", "internal_pause", "other"]).nullable().optional() }).strict().safeParse(input);
  if (!z.uuid().safeParse(projectId).success || !parsed.success) {
    return { success: false, formError: "Choose a valid stage schedule action." } as const;
  }
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_project_stage_schedule_paused", {
    p_project_id: projectId, p_stage: parsed.data.stage, p_paused: parsed.data.paused, p_reason: parsed.data.paused ? parsed.data.reason ?? undefined : undefined,
  });
  if (error) return { success: false, formError: error.message } as const;
  const { data: stagePause, error: pauseError } = await supabase.from("project_task_stage_columns")
    .select("schedule_paused_on, schedule_pause_reason")
    .eq("project_id", projectId).eq("stage", parsed.data.stage).single();
  if (pauseError || !stagePause) return { success: false, formError: "Unable to load the stage schedule pause." } as const;
  const tasks = await getProjectTasks(projectId);
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath("/my-tasks");
  return { success: true, tasks, pause: stagePause.schedule_paused_on ? { startedOn: stagePause.schedule_paused_on, reason: stagePause.schedule_pause_reason } : null } as const;
}

export async function bulkAssignTaskStageMutation(projectId: string, input: unknown): Promise<BulkTaskStageAssignmentMutationResult> {
  const parsed = taskBulkStageAssignmentPayloadSchema.safeParse(input);
  if (!parsed.success) return { formError: "Choose a valid stage, project member, and assignment scope.", success: false };

  const supabase = await createClient();
  const { error } = await supabase.rpc("bulk_assign_project_stage_tasks", {
    p_assignee_id: parsed.data.assignee_id,
    p_project_id: projectId,
    p_scope: parsed.data.scope,
    p_stage: parsed.data.stage,
  });
  if (error) {
    console.error("Unable to bulk assign stage tasks", error);
    return { formError: error.message || "The task stage could not be assigned. Please try again.", success: false };
  }

  const tasks = await getProjectTasks(projectId);
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/leaderboard");
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath("/my-tasks");
  return { projectId, success: true, tasks };
}

export async function bulkAssignSelectedTasksMutation(projectId: string, input: unknown): Promise<BulkTaskStageAssignmentMutationResult> {
  const parsed = taskBulkAssignmentPayloadSchema.safeParse(input);
  if (!parsed.success) return { formError: "Choose a valid task batch and project member.", success: false };

  const supabase = await createClient();
  const { error } = await supabase.rpc("bulk_assign_selected_project_tasks", {
    p_assignee_id: parsed.data.assignee_id,
    p_project_id: projectId,
    p_stage: parsed.data.stage,
    p_task_ids: parsed.data.task_ids,
  });
  if (error) {
    console.error("Unable to assign selected project tasks", error);
    return { formError: error.message || "The selected tasks could not be assigned. Please try again.", success: false };
  }

  const tasks = await getProjectTasks(projectId);
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/leaderboard");
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath("/my-tasks");
  return { projectId, success: true, tasks };
}

export async function bulkSetSelectedTaskDeadlineMutation(projectId: string, input: unknown): Promise<BulkTaskStageAssignmentMutationResult> {
  const parsed = taskBulkDeadlinePayloadSchema.safeParse(input);
  if (!parsed.success) return { formError: "Choose a valid task batch, workflow step, and deadline.", success: false };

  const supabase = await createClient();
  const { error } = await supabase.rpc("bulk_set_project_task_deadline", {
    p_due_date: parsed.data.due_date,
    p_project_id: projectId,
    p_stage: parsed.data.stage,
    p_target_status: parsed.data.target_status,
    p_task_ids: parsed.data.task_ids,
  });
  if (error) {
    console.error("Unable to set selected task deadlines", error);
    return { formError: error.message || "The selected task deadlines could not be updated. Please try again.", success: false };
  }

  const tasks = await getProjectTasks(projectId);
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath("/my-tasks");
  return { projectId, success: true, tasks };
}
