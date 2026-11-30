import "server-only";

import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { loadAllRows } from "@/data/queries/all-rows";
import { calculateProjectSummary, DEFAULT_PROJECT_STAGE_PROGRESS_METHODS, isStageProgressMethod, type ProjectProgressStage, type ProjectStageProgressMethods, type ProjectTaskForProgress } from "@/lib/project-progress";
import { isTaskStage, type ProjectStageDefinition } from "@/lib/task-stages";
import { getActiveTaskDeadline } from "@/lib/task-deadlines";
import { getKyivDateOnly } from "@/lib/validation/project";
import { literalSearchPattern, readPage, readPageResult, readText } from "./shared";
import { PROJECT_LIFECYCLE_STATUSES } from "@/lib/project-lifecycle";
import { TASK_PRIORITY_VALUES } from "@/types/tasks";

export const searchProjectsInput = readPage.extend({
  query: z.string().trim().min(1).max(120).optional(),
  memberId: z.string().uuid().optional(),
  status: z.enum(PROJECT_LIFECYCLE_STATUSES).optional(),
  priority: z.enum(TASK_PRIORITY_VALUES).optional(),
  sort: z.enum(["start", "deadline", "name", "completion"]).default("start"),
  includeArchived: z.boolean().default(false),
  dueFrom: z.string().date().optional(),
  dueThrough: z.string().date().optional(),
  completedFrom: z.iso.date().optional(),
  completedThrough: z.iso.date().optional(),
}).refine(({ dueFrom, dueThrough }) => !dueFrom || !dueThrough || dueFrom <= dueThrough, {
  message: "dueThrough must be on or after dueFrom.", path: ["dueThrough"],
}).refine(({ completedFrom, completedThrough }) => !completedFrom || !completedThrough || completedFrom <= completedThrough, {
  message: "completedThrough must be on or after completedFrom.", path: ["completedThrough"],
});

export const projectDetailInput = readPage.extend({
  projectId: z.string().uuid(),
  limit: z.number().int().min(1).max(20).default(10),
});

export async function searchProjects(input: z.input<typeof searchProjectsInput>) {
  const { limit, offset, query, memberId, status, priority, sort, includeArchived, dueFrom, dueThrough,
    completedFrom, completedThrough } = searchProjectsInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return { items: [], total: 0, nextOffset: null };
  const client = await createClient();
  const sortColumns = { start: "start_date", deadline: "due_date", name: "name", completion: "completed_at" } as const;
  let request = client.from("projects").select("id,name,project_code,status,priority,due_date,start_date,completed_at,archived_at,members:project_members()", { count: "exact" })
    .eq("studio_id", access.membership.studio_id)
    .order(sortColumns[sort], { ascending: sort === "deadline" || sort === "name", nullsFirst: false }).order("id");
  if (!includeArchived || access.membership.system_role !== "admin") request = request.is("archived_at", null).neq("status", "archived");
  if (status) request = request.eq("status", status);
  if (memberId) request = request.eq("members.user_id", memberId).not("members", "is", "null");
  if (priority) request = request.eq("priority", priority);
  if (query) {
    const pattern = literalSearchPattern(query).replaceAll("\\", "\\\\").replaceAll('"', '\\"');
    request = request.or(`name.ilike."${pattern}",project_code.ilike."${pattern}"`);
  }
  if (dueFrom) request = request.gte("due_date", dueFrom);
  if (dueThrough) request = request.lte("due_date", dueThrough);
  if (completedFrom) request = request.gte("completed_at", completedFrom);
  if (completedThrough) request = request.lte("completed_at", completedThrough);
  const result = await request.range(offset, offset + limit);
  if (result.error || !result.data) throw new Error("Unable to search projects.", { cause: result.error });
  return {
    ...readPageResult(result.data.map((project) => ({
      id: project.id,
      name: readText(project.name, 240),
      code: project.project_code,
      status: project.status,
      priority: project.priority,
      dueDate: project.due_date,
      startDate: project.start_date,
      completedAt: project.completed_at,
      archived: project.archived_at !== null,
      href: `/projects/${project.id}`,
    })), { limit, offset }),
    total: result.count ?? result.data.length,
  };
}

export async function projectDetail(input: z.input<typeof projectDetailInput>) {
  const { projectId, limit, offset } = projectDetailInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const client = await createClient();
  const projectResult = await client.from("projects")
    .select("id,name,project_code,project_type,description,status,priority,start_date,started_at,due_date,completed_at,archived_at,total_area_m2,show_progress")
    .eq("id", projectId).eq("studio_id", access.membership.studio_id).maybeSingle();
  if (projectResult.error) throw new Error("Unable to load project details.", { cause: projectResult.error });
  if (!projectResult.data) return null;
  if ((projectResult.data.archived_at !== null || projectResult.data.status === "archived") && access.membership.system_role !== "admin") return null;
  const [taskResult, stageResult, memberResult, directionsResult] = await Promise.all([
    loadAllRows((from, to) => client.from("tasks")
      .select("id,project_id,stage,status,priority,due_date,assignee_id,completed_area_m2,manual_progress_override,production_completion,progress_weight,deadlines:task_deadlines(id,target_status,due_date),schedule:task_schedules(is_blocked,is_paused),checklist_items:task_checklist_items(id,is_completed,is_not_needed,weight)")
      .eq("project_id", projectId).order("id").range(from, to)),
    loadAllRows((from, to) => client.from("project_task_stage_columns")
      .select("stage,kind,display_name,is_enabled,enabled_statuses,progress_method,progress_weight,direction_id")
      .eq("project_id", projectId).is("deleted_at", null).order("display_order").order("stage").range(from, to)),
    client.from("project_members")
      .select("user_id,profile:profiles!project_members_user_id_fkey!inner(id,full_name,job_title,is_active)")
      .eq("project_id", projectId).eq("is_active", true).eq("profile.is_active", true).order("user_id").range(offset, offset + limit),
    client.from("project_work_directions").select("id,name,status,kind,start_date,due_date")
      .eq("project_id", projectId).order("display_order").order("id").range(offset, offset + limit),
  ]);
  if (taskResult.error || !taskResult.data || stageResult.error || !stageResult.data
    || memberResult.error || !memberResult.data || directionsResult.error || !directionsResult.data) {
    throw new Error("Unable to load project details.", { cause: taskResult.error ?? stageResult.error ?? memberResult.error ?? directionsResult.error });
  }
  const projectTasks = taskResult.data;
  const completionResults = await Promise.all(Array.from({ length: Math.ceil(projectTasks.length / 100) }, (_, index) =>
    client.from("task_deadline_completions").select("task_id,target_status,due_date,completed_at,completed_on,voided_at")
      .in("task_id", projectTasks.slice(index * 100, (index + 1) * 100).map((task) => task.id)).is("voided_at", null)));
  const completionError = completionResults.find((result) => result.error)?.error;
  if (completionError) throw new Error("Unable to load project task milestone history.", { cause: completionError });
  const completionsByTask = new Map<string, Map<string, { completed_at: string; completed_on: string; due_date: string }>>();
  for (const completion of completionResults.flatMap((result) => result.data ?? [])) {
    const byStatus = completionsByTask.get(completion.task_id) ?? new Map();
    byStatus.set(completion.target_status, completion);
    completionsByTask.set(completion.task_id, byStatus);
  }
  const tasks: ProjectTaskForProgress[] = projectTasks.map((task) => ({
    id: task.id,
    stage: task.stage,
    status: task.status,
    priority: task.priority,
    assignee_id: task.assignee_id,
    due_date: getActiveTaskDeadline({ status: task.status, deadlines: (task.deadlines ?? []).map((deadline) => ({
      ...deadline,
      completion: completionsByTask.get(task.id)?.get(deadline.target_status) ?? null,
    })) })?.due_date ?? null,
    completed_area_m2: task.completed_area_m2,
    manual_progress_override: task.manual_progress_override,
    production_completion: task.production_completion,
    progress_weight: task.progress_weight,
    schedule: task.schedule,
    checklist_items: task.checklist_items ?? [],
  }));
  const stages: ProjectStageDefinition[] = stageResult.data.flatMap((stage) =>
    isTaskStage(stage.stage) && (stage.kind === "work" || stage.kind === "additional")
      ? [{ stage: stage.stage, kind: stage.kind, progressWeight: stage.progress_weight }]
      : []);
  const stageMethods: ProjectStageProgressMethods = { ...DEFAULT_PROJECT_STAGE_PROGRESS_METHODS };
  for (const stage of stageResult.data) {
    if (isTaskStage(stage.stage) && isStageProgressMethod(stage.progress_method)) stageMethods[stage.stage as ProjectProgressStage] = stage.progress_method;
  }
  const summary = calculateProjectSummary(tasks, getKyivDateOnly(new Date()), stageMethods, stages);
  const project = projectResult.data;
  const canViewProgress = access.membership.system_role === "admin" || project.show_progress;
  const stagePage = readPageResult(stageResult.data.slice(offset, offset + limit + 1).map((stage) => ({
    stage: stage.stage, name: readText(stage.display_name, 80), kind: stage.kind, enabled: stage.is_enabled,
    enabledStatuses: stage.enabled_statuses, directionId: stage.direction_id, progressWeight: stage.progress_weight,
  })), { limit, offset });
  const stageIds = new Set(stagePage.items.map((stage) => stage.stage));
  const members = readPageResult(memberResult.data.map(({ profile }) => ({
    id: profile.id, fullName: readText(profile.full_name, 120), jobTitle: readText(profile.job_title, 120),
  })), { limit, offset });
  const directions = readPageResult(directionsResult.data.map((direction) => ({
    id: direction.id, name: readText(direction.name, 80), kind: direction.kind, status: direction.status,
    startDate: direction.start_date, dueDate: direction.due_date,
  })), { limit, offset });
  return {
    id: project.id,
    name: readText(project.name, 240),
    code: project.project_code,
    type: project.project_type,
    description: readText(project.description, 6000),
    descriptionTruncated: project.description !== null && project.description.length > 6000,
    status: project.status,
    priority: project.priority,
    startDate: project.start_date,
    startedAt: project.started_at,
    dueDate: project.due_date,
    completedAt: project.completed_at,
    archived: project.archived_at !== null || project.status === "archived",
    archivedAt: project.archived_at,
    totalAreaM2: project.total_area_m2,
    stages: stagePage.items,
    members: members.items,
    directions: directions.items,
    nextOffsets: { stages: stagePage.nextOffset, members: members.nextOffset, directions: directions.nextOffset },
    ...(canViewProgress ? { progress: summary.progress,
      stageProgress: Object.fromEntries(Object.entries(summary.stageProgress).filter(([stage]) => stageIds.has(stage))), taskCounts: {
      eligible: summary.progress.eligibleTaskCount,
      open: summary.progress.openTaskCount,
      completed: summary.progress.completedTaskCount,
      todo: summary.progress.todoTaskCount,
      inProgress: summary.progress.inProgressTaskCount,
      review: summary.progress.reviewTaskCount,
      overdue: summary.progress.overdueTaskCount,
    } } : {}),
    ...(canViewProgress ? { tasksAvailable: tasks.length } : {}),
    href: `/projects/${project.id}`,
  };
}
