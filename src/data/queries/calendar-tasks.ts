import "server-only";

import type { createClient } from "@/lib/supabase/server";
import { getActiveTaskDeadline } from "@/lib/task-deadlines";

/** Keep the full milestone set until the canonical selector has chosen the active one. */
export async function getCalendarTasks(
  supabase: Awaited<ReturnType<typeof createClient>>,
  studioId: string,
  { start, end }: { start: string; end: string },
  { refreshSchedules = true, candidateLimit, taskLimit }: { refreshSchedules?: boolean; candidateLimit?: number; taskLimit?: number } = {},
) {
  const taskIds: string[] = [];
  const pageSize = 500;
  let truncated = false;
  if (refreshSchedules) {
    // Refresh before filtering by persisted deadline dates, including projects
    // outside the requested range whose dependent tasks may move into it.
    const projectIds: string[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const { data } = await supabase.from("projects").select("id")
        .eq("studio_id", studioId).order("id")
        .range(offset, offset + pageSize - 1).throwOnError();
      projectIds.push(...data.map((project) => project.id));
      if (data.length < pageSize) break;
    }
    if (projectIds.length) {
      await supabase.rpc("refresh_project_task_schedules", { p_project_ids: projectIds }).throwOnError();
    }
  }
  // The MCP read can opt into a bounded candidate scan. Browser callers keep
  // the complete paginated scan and its existing behavior.
  if (candidateLimit !== undefined) {
    const { data, count } = await supabase.from("tasks")
      .select("id, status, deadlines:task_deadlines(id, target_status, due_date), in_range:task_deadlines!inner(), project:projects!tasks_project_id_fkey!inner(studio_id)", { count: "exact" })
      .eq("project.studio_id", studioId)
      .not("status", "in", "(completed,cancelled)")
      .not("assignee_id", "is", null)
      .gte("in_range.due_date", start)
      .lte("in_range.due_date", end)
      .order("id")
      .range(0, Math.max(0, candidateLimit - 1))
      .throwOnError();
    truncated = (count ?? 0) > data.length;
    for (const task of data) {
      const deadline = getActiveTaskDeadline(task);
      if (deadline && deadline.due_date >= start && deadline.due_date <= end) taskIds.push(task.id);
    }
    if (taskLimit !== undefined && taskIds.length > taskLimit) {
      taskIds.length = taskLimit;
      truncated = true;
    }
  } else for (let offset = 0; ; offset += pageSize) {
    // Below the Data API row cap; paginate candidates and keep detail URLs bounded.
    const { data } = await supabase.from("tasks")
      .select("id, status, deadlines:task_deadlines(id, target_status, due_date), in_range:task_deadlines!inner(), project:projects!tasks_project_id_fkey!inner(studio_id)")
      .eq("project.studio_id", studioId)
      .not("status", "in", "(completed,cancelled)")
      .not("assignee_id", "is", null)
      .gte("in_range.due_date", start)
      .lte("in_range.due_date", end)
      .order("id")
      .range(offset, offset + pageSize - 1)
      .throwOnError();
    for (const task of data) {
      const deadline = getActiveTaskDeadline(task);
      if (deadline && deadline.due_date >= start && deadline.due_date <= end) taskIds.push(task.id);
    }
    if (data.length < pageSize) break;
  }

  const batches = Array.from({ length: Math.ceil(taskIds.length / 100) }, (_, index) => taskIds.slice(index * 100, (index + 1) * 100));
  const results = await Promise.all(batches.map((ids) => supabase.from("tasks")
    .select("id, project_id, title, description, status, priority, assignee_id, deadlines:task_deadlines(id, target_status, due_date), project:projects!tasks_project_id_fkey!inner(id, name, studio_id, status), assignee:profiles!tasks_assignee_id_fkey!inner(id, full_name)")
    .eq("project.studio_id", studioId)
    .neq("status", "cancelled")
    .in("id", ids)
    .order("created_at")
    .throwOnError()));
  const result = { data: results.flatMap((entry) => entry.data), error: null };
  return candidateLimit === undefined ? result : { ...result, truncated };
}
