import "server-only";

import { getCurrentUserProfile } from "@/data/queries";
import { refreshProjectTaskSchedules } from "@/data/mutations/refresh-task-schedules";
import { createClient } from "@/lib/supabase/server";
import { loadAllRows } from "./all-rows";
import { normalizeTaskCollaborators, type TaskCollaboratorRelation } from "@/lib/task-collaborators";
import { isTaskFinished, isTaskOverdue } from "@/lib/tasks";
import { getActiveTaskDeadline } from "@/lib/task-deadlines";
import type { MyTask, ProjectTask, TaskSchedule, TaskStatusPeriod } from "@/types/tasks";
import { getTranslations } from "next-intl/server";
import { productivityRoleSchema } from "@/lib/work-directions";

const TASK_SELECT = "id, project_id, checklist_template_id, stage, stage_position, title, description, status, priority, assignee_id, requires_review, reviewer_id, reviewer:profiles!tasks_reviewer_id_fkey(id, full_name, job_title, avatar_url), reviewers:task_reviewers(task_id, reviewer_id, position, reviewer:profiles!task_reviewers_reviewer_id_fkey(id, full_name, job_title, avatar_url)), review_rounds:task_review_rounds(correction_id, id, task_id, project_id, round_number, reviewer_id, submitted_at, completed_at, result, rework_comment, reviewers:task_review_round_reviewers(round_id, reviewer_id, position, approved_at, reviewer:profiles!task_review_round_reviewers_reviewer_id_fkey(id, full_name, job_title, avatar_url)), reviewer:profiles!task_review_rounds_reviewer_id_fkey(id, full_name, job_title, avatar_url)), due_date, completed_at, completed_area_m2, include_in_productivity, manual_progress_override, production_completion, progress_weight, created_at, created_by, schedule:task_schedules(expected_workdays, baseline_start, baseline_due, current_start, current_due, is_blocked, is_paused), deadlines:task_deadlines(id, target_status, due_date, created_at, updated_at), checklist_items:task_checklist_items(id, task_id, title, is_completed, is_not_needed, weight, position, created_at, updated_at), assignee:profiles!tasks_assignee_id_fkey(id, full_name, job_title, avatar_url), collaborators:task_collaborators(user_id, profile:profiles!task_collaborators_user_id_fkey(id, full_name, job_title, avatar_url)), creator:profiles!tasks_created_by_fkey(id, full_name, job_title, avatar_url), corrections:task_corrections(*, assignee:profiles!task_corrections_assignee_id_fkey(id,full_name,job_title,avatar_url), creator:profiles!task_corrections_created_by_fkey(id,full_name,job_title,avatar_url), events:task_correction_events(*, actor:profiles!task_correction_events_actor_id_fkey(id,full_name,job_title,avatar_url)))";

type ProjectTaskRow = Omit<ProjectTask, "collaborators" | "currentStatusEnteredAt" | "schedule"> & {
  schedule: Omit<TaskSchedule, "predecessors"> | null;
  collaborators: TaskCollaboratorRelation[];
};

type MyTaskRow = Omit<MyTask, "collaborators" | "currentStatusEnteredAt" | "schedule"> & {
  schedule: Omit<TaskSchedule, "predecessors"> | null;
  collaborators: TaskCollaboratorRelation[];
};

type DeadlineCompletionRow = { task_id: string; target_status: string; due_date: string; completed_at: string; completed_on: string };
type CurrentStatusPeriodRow = { task_id: string; status: ProjectTask["status"]; entered_at: string };

async function attachDeadlineCompletions<T extends ProjectTask>(supabase: Awaited<ReturnType<typeof createClient>>, tasks: T[]): Promise<T[]> {
  if (!tasks.length) return tasks;
  const { data, error } = await supabase.from("task_deadline_completions")
    .select("task_id, target_status, due_date, completed_at, completed_on")
    .in("task_id", tasks.map((task) => task.id))
    .is("voided_at", null)
    .overrideTypes<DeadlineCompletionRow[], { merge: false }>();
  if (error) throw new Error("Unable to load task deadline completion history.", { cause: error });
  const completionByMilestone = new Map((data ?? []).map((completion) => [`${completion.task_id}:${completion.target_status}`, completion]));
  return tasks.map((task) => {
    const deadlines = task.deadlines?.map((deadline) => ({ ...deadline, completion: completionByMilestone.get(`${task.id}:${deadline.target_status}`) ?? null }));
    return { ...task, deadlines, due_date: getActiveTaskDeadline({ status: task.status, deadlines })?.due_date ?? null };
  });
}

async function attachCurrentStatusEnteredAt<T extends ProjectTask>(supabase: Awaited<ReturnType<typeof createClient>>, tasks: T[]): Promise<T[]> {
  if (!tasks.length) return tasks;
  const { data, error } = await supabase.from("task_status_periods")
    .select("task_id, status, entered_at")
    .in("task_id", tasks.map((task) => task.id))
    .is("exited_at", null)
    .overrideTypes<CurrentStatusPeriodRow[], { merge: false }>();
  if (error) throw new Error("Unable to load current task status timing.", { cause: error });
  const periodByTask = new Map((data ?? []).map((period) => [period.task_id, period]));
  return tasks.map((task) => {
    const period = periodByTask.get(task.id);
    return { ...task, currentStatusEnteredAt: period?.status === task.status ? period.entered_at : null };
  });
}

async function attachSchedulePredecessors<T extends ProjectTask>(supabase: Awaited<ReturnType<typeof createClient>>, tasks: T[]): Promise<T[]> {
  if (!tasks.length) return tasks;
  const { data: stageRows, error: stageError } = await loadAllRows((from, to) => supabase.from("project_task_stage_columns")
    .select("project_id, stage, kind, display_name, direction_id, direction:project_work_directions(name,kind,status)").in("project_id", [...new Set(tasks.map((task) => task.project_id))]).is("deleted_at", null).order("project_id").order("stage").range(from, to));
  if (stageError || !stageRows) throw new Error("Unable to load task stage metadata.", { cause: stageError });
  const stageByKey = new Map(stageRows.map((row) => [`${row.project_id}:${row.stage}`, row]));
  const directionSets = new Map<string, Set<string>>();
  for (const row of stageRows) if (row.direction_id) directionSets.set(row.project_id, (directionSets.get(row.project_id) ?? new Set()).add(row.direction_id));
  const [stageLabels, directionLabels] = await Promise.all([getTranslations("TaskStages"), getTranslations("ProjectWorkspace.directions")]);
  tasks = tasks.map((task) => {
    const stage = stageByKey.get(`${task.project_id}:${task.stage}`);
    if (!stage || (stage.kind !== "work" && stage.kind !== "additional")) throw new Error("Task project stage is unavailable.");
    const directionName = stage.direction?.name ?? directionLabels(stage.direction?.kind ? `kinds.${stage.direction.kind}` : "defaultName");
    const stageName = stage.display_name ?? (task.stage.startsWith("custom_") ? task.stage : stageLabels(task.stage));
    return { ...task, stageKind: stage.kind, directionStatus: stage.direction?.status, directionName, stageName: (directionSets.get(task.project_id)?.size ?? 0) > 1 ? `${directionName} · ${stageName}` : stage.display_name };
  });
  const scheduledIds = tasks.filter((task) => task.schedule).map((task) => task.id);
  if (!scheduledIds.length) return tasks;
  const { data: dependencies, error } = await supabase.from("task_schedule_dependencies")
    .select("task_id, predecessor_task_id").in("task_id", scheduledIds);
  if (error) throw new Error("Unable to load task schedule dependencies.", { cause: error });
  const predecessorIds = [...new Set((dependencies ?? []).map((row) => row.predecessor_task_id))];
  if (!predecessorIds.length) return tasks;
  const { data: predecessors, error: predecessorError } = await supabase.from("tasks")
    .select("id, title, status").in("id", predecessorIds);
  if (predecessorError) throw new Error("Unable to load task schedule predecessors.", { cause: predecessorError });
  const { data: handoffs, error: handoffError } = await supabase.from("task_deadline_completions")
    .select("task_id").in("task_id", predecessorIds)
    .eq("target_status", "internal_review").is("voided_at", null);
  if (handoffError) throw new Error("Unable to load task schedule handoffs.", { cause: handoffError });
  const handedOffIds = new Set((handoffs ?? []).map((row) => row.task_id));
  const predecessorById = new Map((predecessors ?? []).map((row) => [row.id, row]));
  return tasks.map((task) => !task.schedule ? task : {
    ...task,
    schedule: {
      ...task.schedule,
      predecessors: (dependencies ?? [])
        .filter((row) => row.task_id === task.id)
        .flatMap((row) => {
          const predecessor = predecessorById.get(row.predecessor_task_id);
          return predecessor ? [{ ...predecessor, scheduleCompleted: handedOffIds.has(predecessor.id) || ["completed", "cancelled"].includes(predecessor.status) }] : [];
        }),
    },
  });
}

function normalizeProjectTask({ collaborators, ...task }: ProjectTaskRow): ProjectTask {
  const deadlines = task.deadlines ?? [];
  return { ...task, schedule: task.schedule ? { ...task.schedule, predecessors: [] } : null, currentStatusEnteredAt: null, deadlines, due_date: getActiveTaskDeadline({ status: task.status, deadlines })?.due_date ?? null, collaborators: normalizeTaskCollaborators(collaborators) };
}

function normalizeMyTask({ collaborators, ...task }: MyTaskRow): MyTask {
  const deadlines = task.deadlines ?? [];
  return { ...task, schedule: task.schedule ? { ...task.schedule, predecessors: [] } : null, currentStatusEnteredAt: null, deadlines, due_date: getActiveTaskDeadline({ status: task.status, deadlines })?.due_date ?? null, collaborators: normalizeTaskCollaborators(collaborators) };
}

export async function getProjectTasks(projectId: string): Promise<ProjectTask[]> {
  await refreshProjectTaskSchedules([projectId]);
  const supabase = await createClient();
  const { data, error } = await loadAllRows((from, to) => supabase
    .from("tasks")
    .select(TASK_SELECT)
    .eq("project_id", projectId)
    .order("stage")
    .order("stage_position")
    .order("id").range(from, to)
    .order("position", { referencedTable: "task_checklist_items", ascending: true })
    .overrideTypes<ProjectTaskRow[], { merge: false }>());

  if (error || !data) {
    throw new Error(`Unable to load tasks for project ${projectId}.`, { cause: error });
  }

  return attachSchedulePredecessors(supabase, await attachDeadlineCompletions(supabase, await attachCurrentStatusEnteredAt(supabase, data.map(normalizeProjectTask))));
}

export async function getProjectTaskById(taskId: string): Promise<ProjectTask | null> {
  const supabase = await createClient();
  const { data: identity, error: identityError } = await supabase.from("tasks")
    .select("project_id").eq("id", taskId).maybeSingle();
  if (identityError) throw new Error(`Unable to load task ${taskId}.`, { cause: identityError });
  if (!identity) return null;
  await refreshProjectTaskSchedules([identity.project_id]);
  const { data, error } = await supabase
    .from("tasks")
    .select(TASK_SELECT)
    .eq("id", taskId)
    .maybeSingle()
    .overrideTypes<ProjectTaskRow, { merge: false }>();

  if (error) throw new Error(`Unable to load task ${taskId}.`, { cause: error });
  return data ? (await attachSchedulePredecessors(supabase, await attachDeadlineCompletions(supabase, await attachCurrentStatusEnteredAt(supabase, [normalizeProjectTask(data)]))))[0] ?? null : null;
}

export async function getMyTaskStageNames(projectIds: string[]): Promise<Record<string, string>> {
  if (!projectIds.length) return {};
  const supabase = await createClient();
  const { data, error } = await loadAllRows((from, to) => supabase.from("project_task_stage_columns")
    .select("project_id, stage, display_name, direction_id, direction:project_work_directions(name,kind,status)")
    .in("project_id", projectIds).order("project_id").order("stage").range(from, to));
  if (error) throw new Error("Unable to load personal task stage names.", { cause: error });
  const names: Record<string, string> = {};
  const directionSets = new Map<string, Set<string>>();
  for (const row of data ?? []) if (row.direction_id) directionSets.set(row.project_id, (directionSets.get(row.project_id) ?? new Set()).add(row.direction_id));
  const [stages, directions] = await Promise.all([getTranslations("TaskStages"), getTranslations("ProjectWorkspace.directions")]);
  for (const row of data ?? []) {
    const stageName = row.display_name ?? (row.stage.startsWith("custom_") ? row.stage : stages(row.stage));
    if ((directionSets.get(row.project_id)?.size ?? 0) > 1) names[`${row.project_id}:${row.stage}`] = `${row.direction?.name ?? directions(row.direction?.kind ? `kinds.${row.direction.kind}` : "defaultName")} · ${stageName}`;
    else if (row.display_name) names[`${row.project_id}:${row.stage}`] = row.display_name;
  }
  return names;
}

export async function getMyTasks({ refreshSchedules = true }: { refreshSchedules?: boolean } = {}): Promise<MyTask[]> {
  const profile = await getCurrentUserProfile();
  if (!profile || !profile.is_active) throw new Error("An active authenticated profile is required.");

  const supabase = await createClient();
  const { data: personalTaskIds, error: personalTaskIdsError } = await supabase.rpc(
    "get_personal_task_ids",
    undefined,
    refreshSchedules ? undefined : { get: true },
  );
  if (personalTaskIdsError || !personalTaskIds) throw new Error("Unable to load tasks assigned to the current user.", { cause: personalTaskIdsError });
  if (personalTaskIds.length === 0) return [];
  // Keep UUID filters plus the nested drawer selection below the API URL limit.
  const batches = Array.from({ length: Math.ceil(personalTaskIds.length / 100) }, (_, index) => personalTaskIds.slice(index * 100, (index + 1) * 100).map(row => row.task_id));
  const projectResults = await Promise.all(batches.map(ids => supabase.from("tasks")
    .select("project_id").in("id", ids)));
  const projectError = projectResults.find(result => result.error)?.error;
  if (projectError) throw new Error("Unable to load personal task projects.", { cause: projectError });
  if (refreshSchedules) await refreshProjectTaskSchedules([...new Set(projectResults.flatMap(result => (result.data ?? []).map(row => row.project_id)))]);
  const results = await Promise.all(batches.map(ids => supabase
    .from("tasks")
    .select(`${TASK_SELECT}, project:projects!tasks_project_id_fkey!inner(id, name, status, archived_at)`)
    .in("id", ids)
    .neq("project.status", "paused")
    .is("project.archived_at", null)
    .overrideTypes<MyTaskRow[], { merge: false }>()));

  const failed = results.find(result => result.error || !result.data);
  if (failed) {
    throw new Error("Unable to load tasks assigned to the current user.", { cause: failed.error });
  }
  const tasks = (await Promise.all(results.map(result => attachDeadlineCompletions(supabase, (result.data ?? []).map(normalizeMyTask))))).flat();
  return (await attachSchedulePredecessors(supabase, tasks)).filter(task => task.directionStatus !== "paused").sort((left, right) => {
    const leftRank = isTaskFinished(left.status) ? 2 : isTaskOverdue(left) ? 0 : 1;
    const rightRank = isTaskFinished(right.status) ? 2 : isTaskOverdue(right) ? 0 : 1;
    if (leftRank !== rightRank) return leftRank - rightRank;
    if (left.due_date !== right.due_date) {
      if (!left.due_date) return 1;
      if (!right.due_date) return -1;
      return left.due_date.localeCompare(right.due_date);
    }
    return left.created_at.localeCompare(right.created_at);
  });
}

export async function getTaskForStatusUpdate(taskId: string) {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tasks")
    .select("id, project_id, stage, assignee_id, status, updated_at, completed_area_m2, task_checklist_items(id, is_completed, is_not_needed), project:projects!tasks_project_id_fkey!inner(studio_id, status, archived_at, total_area_m2)")
    .eq("id", taskId)
    .maybeSingle();

  if (error) throw new Error(`Unable to load task ${taskId} for a status update.`, { cause: error });
  if (!data) return null;
  const { data: stage, error: stageError } = await supabase.from("project_task_stage_columns").select("kind,productivity_role,direction:project_work_directions(area_m2,status)").eq("project_id", data.project_id).eq("stage", data.stage).is("deleted_at", null).single();
  if (stageError || (stage?.kind !== "work" && stage?.kind !== "additional")) throw new Error("Task stage is unavailable.", { cause: stageError });
  const stageKind: NonNullable<ProjectTask["stageKind"]> = stage.kind;
  return { ...data, stageKind, directionStatus: stage.direction?.status, productivityRole: productivityRoleSchema.parse(stage.productivity_role), directionAreaM2: stage.direction?.area_m2 ?? data.project.total_area_m2 };
}

export async function getTaskStatusHistory(taskId: string): Promise<TaskStatusPeriod[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("task_status_periods")
    .select("id, studio_id, project_id, task_id, status, entered_at, exited_at")
    .eq("task_id", taskId)
    .order("entered_at", { ascending: true })
    .order("id", { ascending: true });

  if (error) throw new Error(`Unable to load status history for task ${taskId}.`, { cause: error });
  return data ?? [];
}

export async function getTaskCurrentStatusEnteredAt(taskId: string): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("task_status_periods")
    .select("entered_at")
    .eq("task_id", taskId)
    .is("exited_at", null)
    .maybeSingle();

  if (error) throw new Error(`Unable to load the current status start for task ${taskId}.`, { cause: error });
  return data?.entered_at ?? null;
}
