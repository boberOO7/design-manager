import "server-only";

import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { taskTimeBlocksSchema } from "@/lib/task-work-timeline";
import { readPage, readText } from "./shared";

// Match the guard on the deployed aggregation function.
const maxAggregateOffset = 5000;
const pageSchema = z.object({
  start: z.string().date(),
  end: z.string().date(),
  groupBy: z.enum(["employee", "project", "task"]).default("employee"),
  userId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  taskId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(maxAggregateOffset).default(0),
}).refine(({ start, end }) => start <= end && (Date.parse(end) - Date.parse(start)) / 86_400_000 <= 90, {
  message: "Work Log range must be at most 90 days.",
  path: ["end"],
});
const aggregationResultSchema = z.object({
  total: z.number().int().nonnegative(),
  items: z.array(z.object({
    group_id: z.string().uuid().nullable(),
    label: z.string(),
    user_id: z.string().uuid().nullable(),
    project_id: z.string().uuid().nullable(),
    task_id: z.string().uuid().nullable(),
    activity_kind: z.string().nullable(),
    internal_activity_type: z.string().nullable(),
    entry_count: z.number().int().nonnegative(),
    minutes: z.number().int().nonnegative(),
  })),
});

export const workLogAnalysisInput = pageSchema;

export const workLogEntriesInput = z.object({
  start: z.string().date(),
  end: z.string().date(),
  userId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  taskId: z.string().uuid().optional(),
  limit: z.number().int().min(1).max(50).default(25),
  offset: readPage.shape.offset,
}).refine(({ start, end }) => start <= end && (Date.parse(end) - Date.parse(start)) / 86_400_000 <= 90, {
  message: "Work Log range must be at most 90 days.",
  path: ["end"],
});

/** Read individual saved entries after identifying an employee or aggregate group. */
export async function listWorkLogEntries(input: z.input<typeof workLogEntriesInput>) {
  const { start, end, userId, projectId, taskId, limit, offset } = workLogEntriesInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const { membership } = access;
  const isAdmin = membership.system_role === "admin";
  if (userId && !isAdmin && userId !== membership.authenticatedUserId) return null;
  const selectedUserId = isAdmin ? userId : membership.authenticatedUserId;
  const client = await createClient();
  const taskSelection = "task:tasks!work_log_entries_task_id_fkey(id,title,project_id,project:projects!tasks_project_id_fkey(id,name))";
  const filteredTaskSelection = "task:tasks!work_log_entries_task_id_fkey!inner(id,title,project_id,project:projects!tasks_project_id_fkey(id,name))";
  let query = client.from("work_log_entries")
    .select(`id,user_id,work_date,activity_kind,internal_activity_type,minutes,time_blocks,task_id,review_round_id,${projectId || taskId ? filteredTaskSelection : taskSelection}`, { count: "exact" })
    .eq("studio_id", membership.studio_id).gte("work_date", start).lte("work_date", end);
  if (selectedUserId) query = query.eq("user_id", selectedUserId);
  if (projectId) query = query.eq("task.project_id", projectId);
  if (taskId) query = query.eq("task_id", taskId);
  const result = await query.order("work_date", { ascending: false }).order("id", { ascending: false })
    .range(offset, offset + limit - 1);
  if (result.error || !result.data || result.count === null) throw new Error("Unable to load Work Log entries.", { cause: result.error });
  return {
    start,
    end,
    userId: selectedUserId ?? null,
    filters: { projectId: projectId ?? null, taskId: taskId ?? null },
    items: result.data.map((entry) => ({
      id: entry.id,
      date: entry.work_date,
      kind: entry.activity_kind,
      internalActivityType: isAdmin ? entry.internal_activity_type : null,
      minutes: entry.minutes,
      timeBlocks: taskTimeBlocksSchema.parse(entry.time_blocks),
      taskId: entry.task_id,
      reviewRoundId: entry.review_round_id,
      project: entry.task?.project ? { id: entry.task.project.id, name: readText(entry.task.project.name, 160) } : null,
      task: entry.task ? { id: entry.task.id, title: readText(entry.task.title, 200) } : null,
    })),
    total: result.count,
    nextOffset: offset + limit < result.count ? offset + limit : null,
    dataSource: "Saved Work Log entries only. Calendar-derived time and live timer estimates are excluded.",
  };
}

/** Aggregate role-visible Work Log time for one bounded date range. */
export async function workLogAnalysis(input: z.input<typeof workLogAnalysisInput>) {
  const { start, end, groupBy, userId, projectId, taskId, limit, offset } = workLogAnalysisInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const { membership } = access;
  const isAdmin = membership.system_role === "admin";
  if (userId && !isAdmin && userId !== membership.authenticatedUserId) return null;
  const client = await createClient();
  // The SQL function treats an omitted user filter as a studio-wide query.
  // Always bind non-admins to their own verified membership identity.
  const scopedUserId = isAdmin ? userId : membership.authenticatedUserId;
  const result = await client.rpc("get_work_log_aggregation", {
    p_studio_id: membership.studio_id,
    p_start: start,
    p_end: end,
    p_group_by: groupBy,
    ...(scopedUserId ? { p_user_id: scopedUserId } : {}),
    ...(projectId ? { p_project_id: projectId } : {}),
    ...(taskId ? { p_task_id: taskId } : {}),
    p_limit: limit,
    p_offset: offset,
  }, { get: true });
  if (result.error || !result.data) {
    throw new Error("Unable to load Work Log aggregation.", { cause: result.error });
  }
  const aggregate = aggregationResultSchema.parse(result.data);
  const next = offset + limit;
  const pagingLimitReached = next < aggregate.total && next > maxAggregateOffset;
  return {
    start,
    end,
    groupBy,
    scope: isAdmin ? (userId ? "selected_employee" : "all_visible_team_members") : "your_own_entries",
    filters: { userId: userId ?? null, projectId: projectId ?? null, taskId: taskId ?? null },
    items: aggregate.items.map((item) => ({
      id: item.group_id,
      label: readText(item.label, 200),
      userId: item.user_id,
      projectId: item.project_id,
      taskId: item.task_id,
      activityKind: item.activity_kind,
      internalActivityType: isAdmin ? item.internal_activity_type : null,
      entryCount: item.entry_count,
      minutes: item.minutes,
    })),
    total: aggregate.total,
    nextOffset: next < aggregate.total && !pagingLimitReached ? next : null,
    ...(pagingLimitReached ? { dataGaps: ["Use a narrower date range or additional filters to page through more groups."] } : {}),
    dataSource: "Saved Work Log entries only. Calendar-derived time and live timer estimates are excluded.",
  };
}
