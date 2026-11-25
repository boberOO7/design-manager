import type { TaskStage } from "@/lib/task-stages";
import type { WritableTaskStatus } from "@/lib/task-workflow";
import { getTaskSelectionRange } from "./task-selection-range";

export type TaskBoardSelection = {
  stage: TaskStage | null;
  taskIds: string[];
  anchorId?: string;
};

export function toggleTaskBoardSelection(
  selection: TaskBoardSelection,
  task: { id: string; stage: TaskStage },
): TaskBoardSelection {
  if (selection.stage !== task.stage) return { stage: task.stage, taskIds: [task.id], anchorId: task.id };
  if (selection.taskIds.includes(task.id)) {
    const taskIds = selection.taskIds.filter((taskId) => taskId !== task.id);
    return taskIds.length ? { stage: task.stage, taskIds, anchorId: task.id } : { stage: null, taskIds };
  }
  return { stage: task.stage, taskIds: [...selection.taskIds, task.id], anchorId: task.id };
}

export function selectTaskBoardRange(selection: TaskBoardSelection, task: { id: string; stage: TaskStage }, orderedIds: readonly string[]): TaskBoardSelection {
  const previousAnchorId = selection.stage === task.stage ? selection.anchorId : undefined;
  const { ids, anchorId } = getTaskSelectionRange(orderedIds, previousAnchorId, task.id);
  return { stage: task.stage, taskIds: ids, anchorId };
}

export function getBulkMoveBatch(
  tasks: ReadonlyArray<{ id: string; stage: TaskStage; status: string }>,
  selection: TaskBoardSelection,
  targetStatus: WritableTaskStatus,
): { stage: TaskStage; sourceStatuses: string[]; taskIds: string[] } | null {
  if (!selection.stage || selection.taskIds.length === 0) return null;
  const selectedIds = new Set(selection.taskIds);
  const selectedTasks = tasks.filter((task) => selectedIds.has(task.id));
  if (selectedTasks.length !== selection.taskIds.length || selectedTasks.some((task) => task.stage !== selection.stage)) return null;
  const movingTasks = selectedTasks.filter((task) => task.status !== targetStatus);
  if (movingTasks.length === 0) return null;
  return {
    stage: selection.stage,
    sourceStatuses: [...new Set(movingTasks.map((task) => task.status))],
    taskIds: movingTasks.map((task) => task.id),
  };
}
