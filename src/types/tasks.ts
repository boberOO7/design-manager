import type { Database } from "@/types/database.types";
import type { ProjectStageDefinition, TaskStage } from "@/lib/task-stages";
import type { TaskDeadline } from "@/lib/task-deadlines";

export type TaskRow = Database["public"]["Tables"]["tasks"]["Row"];
export type TaskInsert = Database["public"]["Tables"]["tasks"]["Insert"];
export type TaskUpdate = Database["public"]["Tables"]["tasks"]["Update"];
export type TaskChecklistItem = Database["public"]["Tables"]["task_checklist_items"]["Row"];
export type TaskStatusPeriod = Database["public"]["Tables"]["task_status_periods"]["Row"];
export type TaskReviewer = Database["public"]["Tables"]["task_reviewers"]["Row"] & { reviewer: ProfileSummary | null };
export type TaskReviewRoundReviewer = Database["public"]["Tables"]["task_review_round_reviewers"]["Row"] & { reviewer: ProfileSummary | null };
export type TaskReviewRound = Database["public"]["Tables"]["task_review_rounds"]["Row"] & { reviewer: ProfileSummary | null; reviewers?: TaskReviewRoundReviewer[] };
export type TaskCorrection = Database["public"]["Tables"]["task_corrections"]["Row"] & {
  assignee: ProfileSummary | null;
  creator: ProfileSummary | null;
  events: Array<Database["public"]["Tables"]["task_correction_events"]["Row"] & { actor: ProfileSummary | null }>;
};
export type TaskSchedule = Pick<Database["public"]["Tables"]["task_schedules"]["Row"], "expected_workdays" | "baseline_start" | "baseline_due" | "current_start" | "current_due" | "is_blocked" | "is_paused"> & { predecessors: Array<{ id: string; title: string; status: string; scheduleCompleted: boolean }> };

export const TASK_STATUS_VALUES = [
  "todo",
  "in_progress",
  "internal_review",
  "review",
  "completed",
  "cancelled",
] as const;

export const TASK_PRIORITY_VALUES = ["low", "normal", "high", "urgent"] as const;

export type TaskStatus = TaskRow["status"] & (typeof TASK_STATUS_VALUES)[number];
export type TaskPriority = TaskRow["priority"] & (typeof TASK_PRIORITY_VALUES)[number];
export type { TaskStage } from "@/lib/task-stages";

type ProfileSummary = {
  avatar_url?: string | null;
  id: string;
  full_name: string;
  job_title: string;
};

export type TaskCollaborator = ProfileSummary;

export type ProjectTask = Pick<
  TaskRow,
  | "id"
  | "project_id"
  | "title"
  | "description"
  | "status"
  | "priority"
  | "assignee_id"
  | "checklist_template_id"
  | "created_by"
  | "due_date"
  | "completed_at"
  | "created_at"
  | "manual_progress_override"
  | "production_completion"
  | "progress_weight"
> & {
  include_in_productivity?: TaskRow["include_in_productivity"];
  requires_review?: TaskRow["requires_review"];
  reviewer_id?: TaskRow["reviewer_id"];
  reviewer?: ProfileSummary | null;
  reviewers?: TaskReviewer[];
  corrections?: TaskCorrection[];
  review_rounds?: TaskReviewRound[];
  deadlines?: TaskDeadline[];
  schedule?: TaskSchedule | null;
  stage: TaskStage;
  stageKind?: ProjectStageDefinition["kind"];
  stageName?: string | null;
  directionName?: string | null;
  directionStatus?: string;
  completed_area_m2: TaskRow["completed_area_m2"];
  stage_position?: TaskRow["stage_position"];
  currentStatusEnteredAt?: string | null;
  checklist_items: TaskChecklistItem[];
  assignee: ProfileSummary | null;
  collaborators: TaskCollaborator[];
  creator: ProfileSummary | null;
};

export type MyTask = ProjectTask & {
  project: { id: string; name: string; status: string; archived_at: string | null };
};

/** Dashboard calculations/list data; full drawer fields are loaded only on open. */
export type DashboardTaskSummary = Pick<MyTask, "id" | "project_id" | "stage" | "stageKind" | "stageName" | "directionStatus" | "title" | "status" | "priority" | "assignee_id" | "due_date" | "created_at" | "completed_area_m2" | "manual_progress_override" | "production_completion" | "progress_weight" | "project"> & {
  checklist_items: Pick<TaskChecklistItem, "id" | "is_completed" | "is_not_needed" | "weight">[];
  collaborators: Pick<TaskCollaborator, "id">[];
  deadlines?: Pick<TaskDeadline, "id" | "target_status" | "due_date">[];
  schedule?: Pick<TaskSchedule, "is_blocked" | "is_paused"> | null;
};

export type DashboardWorkloadTask = DashboardTaskSummary & {
  currentStatusEnteredAt: string | null;
  workloadAreaM2: number;
};
