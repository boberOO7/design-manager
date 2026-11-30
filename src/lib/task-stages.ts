import { z } from "zod";

export const TASK_STAGES = ["stage_1", "stage_2", "stage_3", "stage_4"] as const;

export type TaskStage = (typeof TASK_STAGES)[number] | `custom_${string}`;
export type ProjectStageDefinition = { stage: TaskStage; kind: "work" | "additional"; progressWeight: number };

export const DEFAULT_PROJECT_STAGES: ProjectStageDefinition[] = TASK_STAGES.map((stage, index) => ({ stage, kind: stage === "stage_4" ? "additional" : "work", progressWeight: index === 1 || index === 2 ? 2 : 1 }));

export function isTaskStage(value: string): value is TaskStage {
  return TASK_STAGES.some((stage) => stage === value) || /^custom_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

const taskStageError = "Choose a valid project stage.";
export const taskStageSchema = z.string({ error: taskStageError }).refine(isTaskStage, taskStageError);

export function getStageLabel(stage: string, translate: (key: string) => string, displayName?: string | null): string {
  return displayName ?? (stage.startsWith("custom_") ? stage : translate(stage));
}
