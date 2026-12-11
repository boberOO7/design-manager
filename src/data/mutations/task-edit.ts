import "server-only";

import { revalidatePath } from "next/cache";
import { authorizeTaskMutation } from "@/data/mutations/task-status";
import { getActiveStudioAdmin } from "@/data/queries/active-studio-admin";
import { getAssignableProjectMembers } from "@/data/queries/project-members";
import { getProjectTaskById, getProjectTasks, getTaskForStatusUpdate } from "@/data/queries/tasks";
import { createClient } from "@/lib/supabase/server";
import { getProjectTaskStage } from "@/data/queries/project-stage-columns";
import { canWorkOnTaskInProject } from "@/lib/project-lifecycle";
import type { TaskEditMutationResult } from "@/lib/task-status-mutation";
import { completedTaskAccountingEditSchema, taskBulkPriorityPayloadSchema, taskEditSchema } from "@/lib/validation/task";
import type { TaskUpdate } from "@/types/tasks";

function revalidateAccountingViews() {
  revalidatePath("/statistics");
  revalidatePath("/team/[userId]", "page");
  revalidatePath("/finance", "layout");
}

export async function updateTaskDetailsMutation(
  taskId: string,
  input: unknown,
): Promise<TaskEditMutationResult> {
  const parsed = taskEditSchema.safeParse(input);
  if (!parsed.success) {
    const fields = parsed.error.flatten().fieldErrors;
    const fieldErrors = Object.fromEntries(
      Object.entries(fields).flatMap(([field, errors]) => errors?.[0] ? [[field, errors[0]]] : []),
    );
    return {
      success: false,
      formError: Object.keys(fieldErrors).length
        ? "Please correct the highlighted fields."
        : "The task details could not be validated. Please refresh and try again.",
      fieldErrors,
    };
  }

  const authorization = await authorizeTaskMutation(taskId);
  if (!authorization.success) return authorization;
  if (!authorization.isStudioAdmin) {
    return { success: false, formError: "Only active studio administrators can edit task details." };
  }

  const members = (parsed.data.assignee_id === null && parsed.data.collaborator_ids.length === 0)
    ? []
    : await getAssignableProjectMembers(
      authorization.task.project_id,
      authorization.task.project.studio_id,
    );
  const requestedPeople = [parsed.data.assignee_id, ...parsed.data.collaborator_ids].filter((id): id is string => id !== null);
  if (requestedPeople.some((id) => !members.some((member) => member.id === id))) {
    return {
      success: false,
      formError: "Please correct the highlighted fields.",
      fieldErrors: { assignee_id: "Choose an active member of this project." },
    };
  }

  if (authorization.task.status === "completed" && !parsed.data.completed_at) {
    return {
      success: false,
      formError: "Please correct the highlighted fields.",
      fieldErrors: { completed_at: "Enter a valid completion date." },
    };
  }
  if (authorization.task.status !== "completed" && parsed.data.completed_at !== undefined) {
    return { success: false, formError: "Only completed tasks may have a completion date." };
  }

  const update: Pick<TaskUpdate, "title" | "description" | "assignee_id" | "priority" | "completed_area_m2" | "progress_weight" | "stage" | "completed_at"> = {
    title: parsed.data.title,
    description: parsed.data.description ?? null,
    assignee_id: parsed.data.assignee_id,
    priority: parsed.data.priority,
    completed_area_m2: parsed.data.completed_area_m2 ?? null,
    progress_weight: parsed.data.progress_weight,
    stage: parsed.data.stage,
    completed_at: authorization.task.status === "completed" ? parsed.data.completed_at : undefined,
  };
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_task_details_with_collaborators", {
    p_task_id: authorization.task.id,
    p_task: { ...update, include_in_productivity: parsed.data.include_in_productivity, reviewer_ids: parsed.data.reviewer_ids, review_round_id: parsed.data.review_round_id, review_reviewer_id: parsed.data.review_reviewer_id },
    p_collaborator_ids: parsed.data.collaborator_ids,
    p_deadlines: parsed.data.deadlines,
  });

  if (error) {
    if (error.message === "task_productivity_locked") {
      return { success: false, formError: "Cancelled tasks are not eligible for area changes.", fieldErrors: { include_in_productivity: error.message } };
    }
    console.error("Unable to update task details", error);
    return { success: false, formError: "The task could not be updated. Please try again." };
  }
  revalidatePath("/leaderboard");
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath(`/projects/${authorization.task.project_id}`);
  revalidatePath("/my-tasks");
  if (parsed.data.include_in_productivity !== undefined || parsed.data.completed_at) revalidateAccountingViews();

  try {
    const task = await getProjectTaskById(authorization.task.id);
    if (!task) return { success: false, formError: "The task could not be loaded. Please refresh and try again." };
    const { data: project, error: projectError } = await supabase.from("projects").select("status").eq("id", task.project_id).maybeSingle();
    if (projectError || !project) return { success: false, formError: "The task was updated, but the project could not be refreshed. Please refresh the page." };
    return { success: true, task, projectStatus: project.status };
  } catch (error) {
    console.error("Unable to load updated task", error);
    return { success: false, formError: "The task was updated, but could not be refreshed. Please refresh the page." };
  }
}

export async function updateCompletedTaskAccountingMutation(
  taskId: string,
  input: unknown,
): Promise<TaskEditMutationResult> {
  const parsed = completedTaskAccountingEditSchema.safeParse(input);
  if (!parsed.success) {
    const { completed_at, include_in_productivity } = parsed.error.flatten().fieldErrors;
    return {
      success: false,
      formError: "Please correct the highlighted fields.",
      fieldErrors: {
        ...(completed_at?.[0] ? { completed_at: completed_at[0] } : {}),
        ...(include_in_productivity?.[0] ? { include_in_productivity: include_in_productivity[0] } : {}),
      },
    };
  }

  const verification = await Promise.all([
    getActiveStudioAdmin(),
    getTaskForStatusUpdate(taskId),
  ]).catch((error: unknown) => {
    console.error("Unable to verify completed task accounting authorization", error);
    return null;
  });
  if (!verification) return { success: false, formError: "The task could not be verified." };
  const [adminMembership, task] = verification;
  if (!adminMembership || !task || task.project.studio_id !== adminMembership.studio_id) {
    return { success: false, formError: "Only active studio administrators can edit completed task accounting." };
  }
  if (task.project.status === "archived" || task.project.archived_at) {
    return { success: false, formError: "Archived project tasks are read-only." };
  }
  if (task.status !== "completed") {
    return { success: false, formError: "This correction requires a completed task." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("update_task_details_with_collaborators", {
    p_task_id: task.id,
    p_task: parsed.data,
  });
  if (error) {
    console.error("Unable to update completed task accounting", error);
    return { success: false, formError: "The completed task could not be updated. Please try again." };
  }

  revalidatePath("/leaderboard");
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath("/my-tasks");
  revalidatePath(`/projects/${task.project_id}`);
  revalidateAccountingViews();

  const updatedTask = await getProjectTaskById(task.id);
  if (!updatedTask) return { success: false, formError: "The task was updated, but could not be refreshed. Please refresh the page." };
  return { success: true, task: updatedTask, projectStatus: task.project.status };
}

export async function bulkUpdateTaskPriorityMutation(projectId: string, input: unknown) {
  const parsed = taskBulkPriorityPayloadSchema.safeParse(input);
  if (!parsed.success) return { success: false, formError: "Choose a valid task batch and priority." } as const;

  const admin = await getActiveStudioAdmin();
  if (!admin) return { success: false, formError: "Only active studio administrators can edit task details." } as const;
  const supabase = await createClient();
  const { data: project, error: projectError } = await supabase.from("projects")
    .select("studio_id, status, archived_at").eq("id", projectId).maybeSingle();
  if (projectError || !project || project.studio_id !== admin.studio_id
    || !canWorkOnTaskInProject({ projectStatus: project.status, archivedAt: project.archived_at, stage: parsed.data.stage, stageKind: (await getProjectTaskStage(projectId, parsed.data.stage))?.kind })) {
    return { success: false, formError: "This project stage is read-only or unavailable." } as const;
  }

  const { data: selected, error: selectionError } = await supabase.from("tasks")
    .select("id, stage").eq("project_id", projectId).in("id", parsed.data.task_ids);
  if (selectionError || selected?.length !== parsed.data.task_ids.length
    || selected.some((task) => task.stage !== parsed.data.stage)) {
    return { success: false, formError: "Every selected task must still be in this project stage." } as const;
  }

  const { data: updated, error } = await supabase.from("tasks")
    .update({ priority: parsed.data.priority }).eq("project_id", projectId)
    .eq("stage", parsed.data.stage).in("id", parsed.data.task_ids).select("id");
  if (error || updated?.length !== parsed.data.task_ids.length) {
    console.error("Unable to update selected task priorities", error);
    return { success: false, formError: "The selected task priorities could not be updated. Please refresh and try again." } as const;
  }

  const tasks = await getProjectTasks(projectId);
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/leaderboard");
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath("/my-tasks");
  return { success: true, tasks } as const;
}
