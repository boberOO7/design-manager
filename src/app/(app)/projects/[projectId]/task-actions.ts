"use server";

import { revalidatePath } from "next/cache";
import { getActiveStudioAdmin } from "@/data/queries/active-studio-admin";
import { authorizeTaskMutation, updateTaskStatusMutation } from "@/data/mutations/task-status";
import { getProjectById } from "@/data/queries/project-by-id";
import { getAssignableProjectMembers } from "@/data/queries/project-members";
import { getProjectStageConfiguration } from "@/data/queries/project-stage-columns";
import { getTaskCreationProgressField } from "@/lib/productivity";
import { canWorkOnTaskInProject } from "@/lib/project-lifecycle";
import { toTaskStatusActionState } from "@/lib/task-status-mutation";
import { createClient } from "@/lib/supabase/server";
import {
  getTaskCreationInput,
  getTaskStatusInput,
  taskCreationSchema,
  type TaskActionState,
  type TaskCreationField,
  type TaskStatusActionState,
} from "@/lib/validation/task";

function revalidateTaskCreationRoutes(projectId: string) {
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath("/my-tasks");
}

function revalidateMyTasks() {
  revalidatePath("/my-tasks");
}

function revalidateTaskDeletionRoutes(projectId: string) {
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/projects");
  revalidatePath("/dashboard");
  revalidatePath("/my-tasks");
  revalidatePath("/leaderboard");
}

export async function createProjectTask(
  projectId: string,
  _previousState: TaskActionState,
  formData: FormData,
): Promise<TaskActionState & { taskId?: string }> {
  const adminMembership = await getActiveStudioAdmin();
  if (!adminMembership) {
    return { formError: "Only active studio administrators can create tasks." };
  }

  const parsed = taskCreationSchema.safeParse(getTaskCreationInput(formData));
  if (!parsed.success) {
    const flattened = parsed.error.flatten().fieldErrors;
    const fieldErrors: Partial<Record<TaskCreationField, string>> = {
      title: flattened.title?.[0],
      description: flattened.description?.[0],
      assignee_id: flattened.assignee_id?.[0],
      collaborator_ids: flattened.collaborator_ids?.[0],
      priority: flattened.priority?.[0],
      stage: flattened.stage?.[0],
      deadlines: flattened.deadlines?.[0],
      completed_area_m2: flattened.completed_area_m2?.[0],
      include_in_productivity: flattened.include_in_productivity?.[0],
      progress_weight: flattened.progress_weight?.[0],
      checklist_items: flattened.checklist_items?.[0],
      checklist_template_id: flattened.checklist_template_id?.[0],
    };
    return { formError: "Please correct the highlighted fields.", fieldErrors };
  }

  const project = await getProjectById(projectId);
  if (
    !project
    || project.studio_id !== adminMembership.studio_id
    || project.status === "archived"
    || project.archived_at
  ) {
    return { formError: "The project was not found or is not available for new tasks." };
  }
  const stageConfiguration = await getProjectStageConfiguration(project.id);
  if (!stageConfiguration.stages.some((stage) => stage.stage === parsed.data.stage && stage.isEnabled) || !canWorkOnTaskInProject({ projectStatus: project.status, archivedAt: project.archived_at, stage: parsed.data.stage, stages: stageConfiguration.stages })) {
    return { fieldErrors: { stage: "Only the post-completion stage accepts new tasks after project completion." } };
  }
  if (!stageConfiguration.columns[parsed.data.stage]?.includes("todo")) {
    return { fieldErrors: { stage: "Choose a stage that allows new Todo tasks." } };
  }
  const projectMembers = (parsed.data.assignee_id === null && parsed.data.collaborator_ids.length === 0)
    ? []
    : await getAssignableProjectMembers(project.id, project.studio_id);
  const requestedPeople = [parsed.data.assignee_id, ...parsed.data.collaborator_ids].filter((id): id is string => id !== null);
  if (requestedPeople.some((id) => !projectMembers.some((member) => member.id === id))) {
    return {
      fieldErrors: {
        [parsed.data.assignee_id !== null && !projectMembers.some((member) => member.id === parsed.data.assignee_id) ? "assignee_id" : "collaborator_ids"]: "Choose active members of this project.",
      },
    };
  }

  const progressField = getTaskCreationProgressField(parsed.data.stage, stageConfiguration.stages.find(stage => stage.stage === parsed.data.stage)?.productivityRole);
  const task = {
    project_id: project.id,
    checklist_template_id: parsed.data.checklist_template_id,
    title: parsed.data.title,
    description: parsed.data.description ?? null,
    priority: parsed.data.priority,
    stage: parsed.data.stage,
    assignee_id: parsed.data.assignee_id,
    collaborator_ids: parsed.data.collaborator_ids,
    deadlines: parsed.data.deadlines,
    include_in_productivity: parsed.data.include_in_productivity,
    ...(progressField === "area" ? { completed_area_m2: parsed.data.completed_area_m2 ?? null } : {}),
    ...(progressField === "weight" ? { progress_weight: parsed.data.progress_weight ?? 1 } : {}),
  };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_task_with_checklist", {
    p_task: task,
    p_checklist_items: parsed.data.checklist_items,
  });

  if (error || !data) {
    console.error("Unable to create project task", error);
    return { formError: "The task could not be created. Please try again." };
  }

  revalidateTaskCreationRoutes(project.id);
  return { success: true, taskId: data };
}

export async function updateTaskStatus(
  _previousState: TaskStatusActionState,
  formData: FormData,
): Promise<TaskStatusActionState> {
  const result = await updateTaskStatusMutation(getTaskStatusInput(formData));
  if (result.success) revalidateMyTasks();
  return toTaskStatusActionState(result);
}

export type TaskDeleteActionState = {
  formError?: string;
  success?: true;
};

export async function deleteProjectTask(taskId: string): Promise<TaskDeleteActionState> {
  const authorization = await authorizeTaskMutation(taskId);
  if (!authorization.success) return { formError: authorization.formError };
  if (!authorization.isStudioAdmin) {
    return { formError: "Only active studio administrators can delete tasks." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .delete()
    .eq("id", authorization.task.id)
    .eq("project_id", authorization.task.project_id)
    .select("id")
    .maybeSingle();

  if (error || !data) {
    if (error?.code === "23503" && error.message.includes("work_log_entries")) {
      return { formError: "This task has recorded work and cannot be deleted. Cancel it to preserve work history." };
    }
    console.error("Unable to delete project task", error);
    return { formError: "The task could not be deleted. Please try again." };
  }

  revalidateTaskDeletionRoutes(authorization.task.project_id);
  return { success: true };
}
