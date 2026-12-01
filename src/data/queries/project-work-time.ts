import "server-only";

import { getActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { loadAllRows } from "@/data/queries/all-rows";
import { createClient } from "@/lib/supabase/server";
import { getKyivDateOnly } from "@/lib/validation/project";
import { summarizeLoggedTime } from "@/lib/work-log";

export async function getProjectWorkTime(projectId: string, studioId: string) {
  const membership = await getActiveStudioMembership();
  if (membership?.studio_id !== studioId) return null;

  const client = await createClient();
  const today = getKyivDateOnly();
  // The inner task join respects task visibility. Work Log RLS scopes entries to the owner or studio admin.
  const { data, error } = await loadAllRows((from, to) => client.from("work_log_entries")
    .select("id,task_id,activity_kind,minutes,task:tasks!work_log_entries_task_id_fkey!inner(project_id)")
    .eq("studio_id", studioId).eq("task.project_id", projectId)
    .in("activity_kind", ["task", "review"]).lte("work_date", today)
    .order("id").range(from, to));
  if (error || !data) throw new Error("Unable to load project work time.", { cause: error });

  // Timer allocations are already included in the saved entries.
  const entries = [...new Map(data.map(row => [row.id, row])).values()];
  const entriesByTask = new Map<string, typeof entries>();
  for (const entry of entries) {
    if (!entry.task_id) continue;
    const taskEntries = entriesByTask.get(entry.task_id) ?? [];
    taskEntries.push(entry);
    entriesByTask.set(entry.task_id, taskEntries);
  }

  const summarize = (rows: typeof entries) => {
    const { taskMinutes, reviewMinutes } = summarizeLoggedTime(rows);
    return { taskMinutes, reviewMinutes };
  };
  return {
    byTask: Object.fromEntries([...entriesByTask].map(([id, rows]) => [id, summarize(rows)])),
    total: summarize(entries),
    ownTimeOnly: membership.system_role !== "admin",
  };
}

export type ProjectWorkTime = NonNullable<Awaited<ReturnType<typeof getProjectWorkTime>>>;
