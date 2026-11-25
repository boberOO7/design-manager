import { getLatestTaskReview, getTaskReviewerIds } from "@/lib/task-reviews";
import { BOARD_COLUMNS, canDragTaskOnBoard, getTaskBoardDropStatus, type WritableTaskStatus } from "@/lib/tasks";
import type { ProjectTask } from "@/types/tasks";

/** Menu availability mirrors the workflow guards; the existing mutations remain authoritative. */
export function getTaskBoardMoveColumns(input: Parameters<typeof canDragTaskOnBoard>[0] & {
  enabledStatuses: readonly WritableTaskStatus[];
  task: Pick<ProjectTask, "requires_review" | "review_rounds" | "checklist_items" | "reviewers" | "reviewer_id">;
}) {
  if (!canDragTaskOnBoard(input)) return [];
  const { task, enabledStatuses } = input;
  const latest = getLatestTaskReview(task);
  if (task.status !== "completed" && task.requires_review
    && (!enabledStatuses.includes("in_progress") || !enabledStatuses.includes("internal_review")
      || !enabledStatuses.some(status => status === "review" || status === "completed"))) return [];
  if (task.status !== "completed" && task.requires_review && task.status === "internal_review" && !latest?.completed_at) return [];

  return BOARD_COLUMNS.filter(column => {
    const target = getTaskBoardDropStatus(task, column.id);
    if (!target) return false;
    // Correction submission has its own review cycle, including on completed work stages.
    if (task.status === "completed") return target === "internal_review" || enabledStatuses.includes(target);
    if (!enabledStatuses.includes(target)) return false;
    if (["internal_review", "review", "completed"].includes(target)
      && task.checklist_items.some(item => !item.is_completed && !item.is_not_needed)) return false;
    if (task.requires_review) {
      if (target === "internal_review") return task.status === "in_progress" && getTaskReviewerIds(task).length > 0;
      if (target === "review" || target === "completed") return task.status !== "todo" && task.status !== "in_progress" && latest?.result === "approved";
    }
    return true;
  });
}
