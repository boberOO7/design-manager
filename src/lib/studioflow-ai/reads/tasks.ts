import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getActiveTaskDeadline } from "@/lib/task-deadlines";
import { APPLICATION_TIME_ZONE, instantToDateOnly } from "@/lib/calendar";
import { literalSearchPattern, readPage, readPageResult, readText } from "./shared";
import { getKyivDateOnly } from "@/lib/validation/project";
import { getTaskWorkTime } from "@/data/queries/task-work-time";
import { loadAllRows } from "@/data/queries/all-rows";
import { isTaskStage } from "@/lib/task-stages";
import { TASK_PRIORITY_VALUES, TASK_STATUS_VALUES } from "@/types/tasks";
import type { Json } from "@/types/database.types";

const safeTaskHistoryKeys = new Set([
  "status", "assignee_id", "priority", "due_date", "review_round_id", "review_action", "reviewer_ids",
  "checklist_item", "operation", "work_details_updated", "production_completion",
]);

function safeTaskHistoryChanges(value: Json): Record<string, Json> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const safe: Record<string, Json> = {};
  for (const [key, item] of Object.entries(value)) if (safeTaskHistoryKeys.has(key) && item !== undefined) safe[key] = item;
  return safe;
}

function safeProfile(profile: { id: string; full_name: string; job_title: string | null } | null) {
  return profile ? { ...profile, full_name: readText(profile.full_name, 120), job_title: readText(profile.job_title, 120) } : null;
}

const taskSearchPage = readPage.extend({
  query: z.string().trim().min(1).max(120).optional(),
  projectId: z.string().uuid().optional(),
  status: z.enum(TASK_STATUS_VALUES).optional(),
  stage: z.string().refine(isTaskStage, "Choose a valid project stage.").optional(),
  priority: z.enum(TASK_PRIORITY_VALUES).optional(),
  sort: z.enum(["newest", "deadline", "completion"]).default("newest"),
  assigneeId: z.string().uuid().optional(),
  mineOnly: z.boolean().default(false),
  includeArchived: z.boolean().default(false),
  dueFrom: z.string().date().optional(),
  dueThrough: z.string().date().optional(),
  completedFrom: z.string().date().optional(),
  completedThrough: z.string().date().optional(),
  overdueOnly: z.boolean().default(false),
  overdueOn: z.string().date().optional(),
}).refine(({ dueFrom, dueThrough }) => !dueFrom || !dueThrough || dueFrom <= dueThrough, {
  message: "dueThrough must be on or after dueFrom.", path: ["dueThrough"],
}).refine(({ completedFrom, completedThrough }) => !completedFrom || !completedThrough || completedFrom <= completedThrough, {
  message: "completedThrough must be on or after completedFrom.", path: ["completedThrough"],
});

export const searchTasksInput = taskSearchPage;
export const taskDetailInput = z.object({
  taskId: z.string().uuid(),
  descriptionOffset: z.number().int().min(0).max(100_000).default(0),
  descriptionLimit: z.number().int().min(1).max(8_000).default(8_000),
  peopleOffset: z.number().int().min(0).max(2_147_483_647).default(0),
  peopleLimit: z.number().int().min(1).max(20).default(10),
  includeTimeSummary: z.boolean().default(false),
});

function safeCorrectionSnapshot(value: Json | undefined): Json {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const safe: Record<string, Json> = {};
  for (const key of ["status", "assignee_id", "due_date", "reviewer_ids", "closed_at"]) {
    const field = value[key];
    if (field !== undefined) safe[key] = field;
  }
  if (typeof value.description === "string") safe.description = readText(value.description, 2000);
  return safe;
}

function safeCorrectionChanges(value: Json): Record<string, Json> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  return { from: safeCorrectionSnapshot(value.from), to: safeCorrectionSnapshot(value.to) };
}

export const taskCollectionInput = readPage.extend({
  limit: z.number().int().min(1).max(8).optional(),
  taskId: z.string().uuid(),
  correctionId: z.string().uuid().optional(),
  collection: z.enum(["checklist", "comments", "corrections", "correction_events", "review_rounds", "dependencies", "work_log", "history", "deadlines", "deadline_completions", "status_periods"]),
  since: z.string().datetime({ offset: true }).optional(),
  until: z.string().datetime({ offset: true }).optional(),
})
  .refine(({ since, until }) => !since || !until || Date.parse(since) < Date.parse(until), {
    message: "until must be later than since.", path: ["until"],
  })
  .refine(({ collection, correctionId }) => collection !== "correction_events" || Boolean(correctionId), {
    message: "correctionId is required for correction event history.", path: ["correctionId"],
  })
  .refine(({ collection, limit }) => !limit || !["corrections", "correction_events", "history"].includes(collection) || limit <= 1, {
    message: "This collection is limited to one record per page to keep structured history payloads bounded.", path: ["limit"],
  })
  .refine(({ collection, limit }) => !limit || collection !== "comments" || limit <= 4, {
    message: "Comments are limited to four records per page.", path: ["limit"],
  });

export async function searchTasks(input: z.input<typeof searchTasksInput>) {
  const { limit, offset, query, projectId, status, stage, priority, sort, assigneeId, mineOnly, includeArchived,
    dueFrom, dueThrough, completedFrom, completedThrough, overdueOnly, overdueOn } = searchTasksInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return { items: [], total: 0, nextOffset: null, dataGaps: [] };
  const client = await createClient();
  const showArchived = includeArchived && access.membership.system_role === "admin" && !mineOnly;
  const overdueCutoff = overdueOn ?? getKyivDateOnly(new Date());
  const sortColumns = { newest: "created_at", deadline: "active_due_date", completion: "completed_at" } as const;
  const sortColumn = sortColumns[sort];
  const ascending = sort === "deadline";
  const ids: string[] | null = mineOnly ? await (async () => {
    const personalIds: string[] = [];
    for (let from = 0; ; from += 1000) {
      const result = await client.rpc("get_personal_task_ids", undefined, { get: true }).order("task_id").range(from, from + 999);
      if (result.error || !result.data) throw new Error("Unable to load personal task scope.", { cause: result.error });
      personalIds.push(...result.data.map((row) => row.task_id));
      if (result.data.length < 1000) break;
    }
    const eligible: string[] = [];
    const uniquePersonalIds = [...new Set(personalIds)];
    for (let from = 0; from < uniquePersonalIds.length; from += 100) {
      const batch = uniquePersonalIds.slice(from, from + 100);
      const result = await client.from("tasks").select("id,project_id,stage,project:projects!inner(status,archived_at)")
        .in("id", batch).eq("project.studio_id", access.membership.studio_id)
        .is("project.archived_at", null).neq("project.status", "paused");
      if (result.error) throw new Error("Unable to apply personal task visibility scope.", { cause: result.error });
      const tasks = result.data ?? [];
      const projectIds = [...new Set(tasks.map((task) => task.project_id))];
      const stageResult = projectIds.length ? await loadAllRows((first, last) => client.from("project_task_stage_columns")
        .select("project_id,stage,direction:project_work_directions(status)")
        .in("project_id", projectIds).is("deleted_at", null).order("project_id").order("stage").range(first, last)) : { data: [], error: null };
      if (stageResult.error) throw new Error("Unable to apply personal task direction scope.", { cause: stageResult.error });
      const pausedDirections = new Set((stageResult.data ?? []).flatMap((stage) =>
        stage.direction?.status === "paused" ? [`${stage.project_id}:${stage.stage}`] : []));
      eligible.push(...tasks.filter((task) => !pausedDirections.has(`${task.project_id}:${task.stage}`)).map((task) => task.id));
    }
    return eligible;
  })() : null;
  const idBatches = ids === null ? [null] : Array.from({ length: Math.ceil(ids.length / 100) }, (_, index) => ids.slice(index * 100, (index + 1) * 100));
  const results = await Promise.all(idBatches.map(async (idBatch) => {
    if (idBatch && idBatch.length === 0) return { data: [], count: 0, error: null };
    let request = client.from("task_active_deadlines")
      .select("id,project_id,title,status,priority,stage,assignee_id,stored_due_date,active_due_date,active_target_status,completed_at,created_at,is_blocked,is_paused,project_is_archived", { count: "exact" })
      .eq("project_studio_id", access.membership.studio_id).order(sortColumn, { ascending, nullsFirst: false }).order("id");
    if (idBatch) request = request.in("id", idBatch);
    if (!showArchived) request = request.eq("project_is_archived", false);
    if (projectId) request = request.eq("project_id", projectId);
    if (status) request = request.eq("status", status);
    if (stage) request = request.eq("stage", stage);
    if (priority) request = request.eq("priority", priority);
    if (assigneeId) request = request.eq("assignee_id", assigneeId);
    if (query) request = request.ilike("title", literalSearchPattern(query));
    if (dueFrom) request = request.gte("active_due_date", dueFrom);
    if (dueThrough) request = request.lte("active_due_date", dueThrough);
    if (completedFrom) request = request.gte("completed_at", completedFrom);
    if (completedThrough) request = request.lte("completed_at", completedThrough);
    if (overdueOnly) request = request.lt("active_due_date", overdueCutoff).eq("is_blocked", false).eq("is_paused", false);
    return mineOnly ? request.range(0, offset + limit) : request.range(offset, offset + limit);
  }));
  const failed = results.find((result) => result.error || !result.data);
  if (failed) throw new Error("Unable to search tasks.", { cause: failed.error });
  const total = results.reduce((sum, result) => sum + (result.count ?? result.data?.length ?? 0), 0);
  const candidates = results.flatMap((result) => result.data ?? []);
  if (mineOnly) candidates.sort((left, right) => {
    const a = left[sortColumn], b = right[sortColumn];
    const byValue = a === null ? (b === null ? 0 : 1) : b === null ? -1 : (ascending ? a.localeCompare(b) : b.localeCompare(a));
    return byValue || (left.id ?? "").localeCompare(right.id ?? "");
  });
  const page = mineOnly ? candidates.slice(offset, offset + limit + 1) : candidates;

  const rows = page.flatMap((task) => task.id && task.project_id ? [{
    id: task.id,
    title: readText(task.title, 240),
    projectId: task.project_id,
    status: task.status,
    priority: task.priority,
    stage: task.stage,
    assigneeId: task.assignee_id,
    dueDate: task.active_due_date,
    storedDueDate: task.stored_due_date,
    activeDueStatus: task.active_target_status,
    blocked: task.is_blocked,
    paused: task.is_paused,
    completedAt: task.completed_at,
    createdAt: task.created_at,
    href: `/projects/${task.project_id}?task=${task.id}`,
  }] : []);
  return {
    ...readPageResult(rows, { limit, offset }),
    total,
    dataGaps: [],
    ...((dueFrom || dueThrough) ? { dateFilterNote: "Due-date filters use the active, uncompleted milestone for the task's current status. Tasks without an active milestone are excluded." } : {}),
    ...((completedFrom || completedThrough) ? { completedDateFilterNote: "Completion filters compare the task's recorded completion date inclusively." } : {}),
    ...(overdueOnly ? { overdueNote: `Compares the active milestone due date with ${overdueCutoff} in ${APPLICATION_TIME_ZONE} and excludes blocked or paused schedules. Historical task status is not reconstructed.` } : {}),
    ...(mineOnly ? { scope: "personal" } : {}),
  };
}

export async function taskDetail(input: z.input<typeof taskDetailInput>) {
  const { taskId, descriptionOffset, descriptionLimit, peopleOffset, peopleLimit, includeTimeSummary } = taskDetailInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const client = await createClient();
  const { data: task, error } = await client.from("tasks")
    .select("id,project_id,title,description,status,priority,stage,assignee_id,reviewer_id,requires_review,due_date,completed_at,completed_area_m2,manual_progress_override,production_completion,progress_weight,created_at,updated_at,deadlines:task_deadlines(id,target_status,due_date,created_at,updated_at),assignee:profiles!tasks_assignee_id_fkey(id,full_name,job_title),reviewer:profiles!tasks_reviewer_id_fkey(id,full_name,job_title),collaborators:task_collaborators(user_id,profile:profiles!task_collaborators_user_id_fkey(id,full_name,job_title)),project:projects!tasks_project_id_fkey!inner(id,name,status,archived_at),reviewers:task_reviewers(reviewer_id,position,profile:profiles!task_reviewers_reviewer_id_fkey(id,full_name,job_title)),schedule:task_schedules(expected_workdays,baseline_start,baseline_due,current_start,current_due,is_blocked,is_paused)")
    .order("user_id", { referencedTable: "collaborators" }).range(peopleOffset, peopleOffset + peopleLimit, { referencedTable: "collaborators" })
    .order("position", { referencedTable: "reviewers" }).order("reviewer_id", { referencedTable: "reviewers" })
    .range(peopleOffset, peopleOffset + peopleLimit, { referencedTable: "reviewers" })
    .eq("id", taskId).maybeSingle();
  if (error) throw new Error("Unable to load task details.", { cause: error });
  if (!task) return null;
  if ((task.project.archived_at !== null || task.project.status === "archived") && access.membership.system_role !== "admin") return null;

  const completionResult = await client.from("task_deadline_completions")
    .select("target_status,due_date,completed_at,completed_on").eq("task_id", taskId).is("voided_at", null);
  if (completionResult.error) throw new Error("Unable to load task deadline completion history.", { cause: completionResult.error });
  const completionByMilestone = new Map((completionResult.data ?? []).map((completion) => [completion.target_status, completion]));
  const deadlines = (task.deadlines ?? []).map((deadline) => ({
    ...deadline,
    completion: completionByMilestone.get(deadline.target_status) ?? null,
  }));
  const fullDescription = Array.from(task.description ?? "");
  const descriptionEnd = Math.min(descriptionOffset + descriptionLimit, fullDescription.length);
  const description = fullDescription.slice(descriptionOffset, descriptionEnd).join("");
  const peoplePage = { limit: peopleLimit, offset: peopleOffset };
  const collaborators = readPageResult(task.collaborators ?? [], peoplePage);
  const reviewers = readPageResult(task.reviewers ?? [], peoplePage);
  const time = includeTimeSummary ? await getTaskWorkTime(taskId) : null;
  return {
    id: task.id,
    title: readText(task.title, 240),
    description,
    descriptionLength: fullDescription.length,
    nextDescriptionOffset: descriptionEnd < fullDescription.length ? descriptionEnd : null,
    status: task.status,
    priority: task.priority,
    stage: task.stage,
    projectId: task.project_id,
    project: task.project,
    assignee: safeProfile(task.assignee),
    reviewer: safeProfile(task.reviewer),
    requiresReview: task.requires_review,
    collaborators: collaborators.items.map(({ profile }) => safeProfile(profile)).filter((profile) => profile !== null),
    reviewers: reviewers.items.map(({ profile }) => safeProfile(profile)).filter((profile) => profile !== null),
    peopleNextOffsets: { collaborators: collaborators.nextOffset, reviewers: reviewers.nextOffset },
    schedule: task.schedule,
    dueDate: getActiveTaskDeadline({ status: task.status, deadlines })?.due_date ?? null,
    deadlines,
    completedAt: task.completed_at,
    completedAreaM2: task.completed_area_m2,
    manualProgressOverride: task.manual_progress_override,
    productionCompletion: task.production_completion,
    progressWeight: task.progress_weight,
    ...(time ? { timeSummary: {
      taskMinutes: time.taskMinutes,
      reviewMinutes: time.reviewMinutes,
      totalMinutes: time.totalMinutes,
      correctionMinutes: time.correctionMinutes,
      ownTimeOnly: time.ownTimeOnly,
    } } : {}),
    createdAt: task.created_at,
    updatedAt: task.updated_at,
    href: `/projects/${task.project_id}?task=${task.id}`,
    collections: ["checklist", "comments", "corrections", "correction_events", "review_rounds", "dependencies", "work_log", "history", "deadlines", "deadline_completions", "status_periods"],
  };
}

export async function taskCollection(input: z.input<typeof taskCollectionInput>) {
  const { taskId, collection, limit: requestedLimit, offset, since, until } = taskCollectionInput.parse(input);
  const limit = requestedLimit ?? (collection === "comments" ? 4 : ["corrections", "correction_events", "history"].includes(collection) ? 1 : 5);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const client = await createClient();
  const taskResult = await client.from("tasks").select("id,project_id,project:projects!tasks_project_id_fkey!inner(status,archived_at)").eq("id", taskId).maybeSingle();
  if (taskResult.error) throw new Error("Unable to load task.", { cause: taskResult.error });
  if (!taskResult.data) return null;
  if ((taskResult.data.project.archived_at !== null || taskResult.data.project.status === "archived") && access.membership.system_role !== "admin") return null;

  const from = offset;
  const to = offset + limit;
  let rows: Array<Record<string, unknown>> = [];
  if (collection === "checklist") {
    const result = await client.from("task_checklist_items").select("id,title,is_completed,is_not_needed,weight,position,created_at,updated_at")
      .eq("task_id", taskId).order("position").order("id").range(from, to);
    if (result.error) throw new Error("Unable to load task checklist.", { cause: result.error });
    rows = (result.data ?? []).map((row) => ({ ...row, title: readText(row.title, 240) }));
  } else if (collection === "comments") {
    let query = client.from("task_comments").select("id,body,author_id,created_at").eq("task_id", taskId).order("created_at").order("id");
    if (since) query = query.gte("created_at", since);
    if (until) query = query.lt("created_at", until);
    const result = await query.range(from, to);
    if (result.error) throw new Error("Unable to load task comments.", { cause: result.error });
    rows = (result.data ?? []).map((row) => ({ ...row, body: readText(row.body, 2000) }));
  } else if (collection === "corrections") {
    let query = client.from("task_corrections").select("id,description,assignee_id,created_by,due_date,status,reviewer_ids,created_at,updated_at,closed_at")
      .eq("task_id", taskId).order("created_at", { ascending: false }).order("id");
    if (since) query = query.gte("created_at", since);
    if (until) query = query.lt("created_at", until);
    const result = await query.range(from, to);
    if (result.error) throw new Error("Unable to load task corrections.", { cause: result.error });
    rows = (result.data ?? []).map((row) => ({ ...row, description: readText(row.description, 5000) }));
  } else if (collection === "correction_events") {
    if (!input.correctionId) throw new Error("A correction ID is required for correction event history.");
    const correction = await client.from("task_corrections").select("id").eq("id", input.correctionId).eq("task_id", taskId).maybeSingle();
    if (correction.error) throw new Error("Unable to load task correction.", { cause: correction.error });
    if (!correction.data) return null;
    let query = client.from("task_correction_events").select("id,actor_id,created_at,changes").eq("correction_id", input.correctionId)
      .order("created_at", { ascending: false }).order("id");
    if (since) query = query.gte("created_at", since);
    if (until) query = query.lt("created_at", until);
    const result = await query.range(from, to);
    if (result.error) throw new Error("Unable to load correction events.", { cause: result.error });
    rows = (result.data ?? []).map((row) => ({ ...row, changes: safeCorrectionChanges(row.changes) }));
  } else if (collection === "review_rounds") {
    let query = client.from("task_review_rounds")
      .select("id,round_number,reviewer_id,submitted_at,completed_at,result,rework_comment,correction_id,reviewers:task_review_round_reviewers(reviewer_id,position,approved_at)")
      .eq("task_id", taskId).order("round_number", { ascending: false }).order("id");
    if (since) query = query.gte("submitted_at", since);
    if (until) query = query.lt("submitted_at", until);
    const result = await query.range(from, to);
    if (result.error) throw new Error("Unable to load task review rounds.", { cause: result.error });
    rows = (result.data ?? []).map(({ rework_comment, ...row }) => ({ ...row, reworkComment: readText(rework_comment, 2000) }));
  } else if (collection === "dependencies") {
    const [predecessors, successors] = await Promise.all([
      client.from("task_schedule_dependencies").select("predecessor_task_id,schedule:task_schedules!task_schedule_dependencies_predecessor_task_id_fkey(task:tasks!task_schedules_task_id_fkey(id,title,status,project_id))")
        .eq("task_id", taskId).order("predecessor_task_id").range(from, to),
      client.from("task_schedule_dependencies").select("task_id,schedule:task_schedules!task_schedule_dependencies_task_id_fkey(task:tasks!task_schedules_task_id_fkey(id,title,status,project_id))")
        .eq("predecessor_task_id", taskId).order("task_id").range(from, to),
    ]);
    if (predecessors.error || successors.error) throw new Error("Unable to load task dependencies.", { cause: predecessors.error ?? successors.error });
    return {
      taskId,
      collection,
      predecessors: readPageResult((predecessors.data ?? []).map(({ predecessor_task_id, schedule }) => ({
        taskId: predecessor_task_id,
        task: schedule?.task ? { ...schedule.task, title: readText(schedule.task.title, 240) } : null,
      })), { limit, offset }),
      successors: readPageResult((successors.data ?? []).map(({ task_id, schedule }) => ({
        taskId: task_id,
        task: schedule?.task ? { ...schedule.task, title: readText(schedule.task.title, 240) } : null,
      })), { limit, offset }),
    };
  } else if (collection === "work_log") {
    let query = client.from("work_log_entries").select("id,user_id,work_date,activity_kind,review_round_id,correction_id,minutes,created_at,updated_at")
      .eq("task_id", taskId).order("work_date", { ascending: false }).order("id");
    if (since) query = query.gte("work_date", instantToDateOnly(since));
    if (until) query = query.lt("work_date", instantToDateOnly(until));
    const result = await query.range(from, to);
    if (result.error) throw new Error("Unable to load task work log.", { cause: result.error });
    rows = result.data ?? [];
  } else if (collection === "history") {
    let query = client.from("project_activity").select("id,actor_id,action_type,changes,created_at")
      .eq("project_id", taskResult.data.project_id).eq("entity_type", "task").eq("entity_id", taskId)
      .order("created_at", { ascending: false }).order("id");
    if (since) query = query.gte("created_at", since);
    if (until) query = query.lt("created_at", until);
    const result = await query.range(from, to);
    if (result.error) throw new Error("Unable to load task history.", { cause: result.error });
    rows = (result.data ?? []).map((row) => ({ ...row, changes: safeTaskHistoryChanges(row.changes) }));
  } else if (collection === "deadlines") {
    const result = await client.from("task_deadlines").select("id,target_status,due_date,created_at,updated_at")
      .eq("task_id", taskId).order("target_status").range(from, to);
    if (result.error) throw new Error("Unable to load task deadlines.", { cause: result.error });
    rows = result.data ?? [];
  } else if (collection === "deadline_completions") {
    let query = client.from("task_deadline_completions").select("id,target_status,due_date,completed_at,completed_on,assignee_id,voided_at")
      .eq("task_id", taskId).order("completed_at", { ascending: false }).order("id");
    if (since) query = query.gte("completed_at", since);
    if (until) query = query.lt("completed_at", until);
    const result = await query.range(from, to);
    if (result.error) throw new Error("Unable to load task deadline completion history.", { cause: result.error });
    rows = result.data ?? [];
  } else {
    let query = client.from("task_status_periods").select("id,status,entered_at,exited_at").eq("task_id", taskId)
      .order("entered_at", { ascending: false }).order("id");
    if (since) query = query.gte("entered_at", since);
    if (until) query = query.lt("entered_at", until);
    const result = await query.range(from, to);
    if (result.error) throw new Error("Unable to load task status history.", { cause: result.error });
    rows = result.data ?? [];
  }
  return { taskId, collection, ...readPageResult(rows, { limit, offset }) };
}
