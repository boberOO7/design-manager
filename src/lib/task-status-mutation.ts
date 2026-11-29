import type { TaskStatusActionState } from "@/lib/validation/task";
import type { ProjectTask } from "@/types/tasks";

export type TaskStatusMutationResult =
  | { success: true; projectId: string; projectStatus: string; task: ProjectTask }
  | { success: false; formError: string; conflict?: true };

export type TaskStatusApprovalResult = TaskStatusMutationResult
  | { success: true; committed: true; projectId: string; projectStatus: string; refreshPending: true };

export function toTaskStatusActionState(
  result: { success: true; projectStatus: string; projectId?: string } | { success: false; formError: string },
): TaskStatusActionState {
  return result.success ? { success: true, projectStatus: result.projectStatus } : { formError: result.formError };
}

export type TaskEditMutationResult =
  | { success: true; task: ProjectTask; projectStatus: string }
  | { success: false; formError: string; fieldErrors?: Record<string, string> };

export function isTaskStatusMutationResult(value: unknown): value is TaskStatusMutationResult {
  return typeof value === "object" && value !== null && "success" in value
    && (value.success === false && "formError" in value && typeof value.formError === "string"
      || value.success === true && "task" in value && typeof value.task === "object" && value.task !== null
      && "projectStatus" in value && typeof value.projectStatus === "string");
}
