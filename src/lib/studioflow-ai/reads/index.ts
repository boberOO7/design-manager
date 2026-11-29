import "server-only";

import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getMyTasks } from "@/data/queries/tasks";
import { getCalendarTasks } from "@/data/queries/calendar-tasks";
import { createClient } from "@/lib/supabase/server";
import { addCalendarDays, APPLICATION_TIME_ZONE, instantToDateOnly, startOfMondayWeek, zonedWallTimeToIso } from "@/lib/calendar";
import { getKyivDateOnly } from "@/lib/validation/project";
import { getActiveTaskDeadline } from "@/lib/task-deadlines";
import { getLeaderboardMonthRange, getKyivPeriodBounds, projectProductivityLeaderboard } from "@/lib/productivity";
import { summarizeLoggedTime } from "@/lib/work-log";
import { getCanonicalProductivityAttributions } from "@/data/queries/productivity-attributions";
import { occurrenceBounds, parseRecurrenceRule, recurrenceDates } from "@/lib/calendar-recurrence";
import { getStageLabel } from "@/lib/task-stages";
import { projectWorkspaceHref } from "@/lib/project-workspace-navigation";
import { getTranslations } from "next-intl/server";

const pageSchema = z.object({
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});

export const listMyTasksInput = pageSchema;
export const listProjectsInput = pageSchema;
export const projectHealthInput = z.object({ projectId: z.string().uuid() });
export const listCalendarInput = z.object({
  start: z.string().date(),
  end: z.string().date(),
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(950).default(0),
})
  .refine((value) => value.start <= value.end && (Date.parse(value.end) - Date.parse(value.start)) / 86_400_000 <= 90, {
    message: "Calendar range must be at most 90 days.",
  });
export const productivityInput = z.object({ period: z.enum(["month", "quarter", "year", "all"]).default("month") });
export const listNotificationsInput = z.object({ limit: z.number().int().min(1).max(30).default(20) });
export const listWorkLogInput = z.object({ weekOf: z.string().date().optional() });
export const dailyBriefingInput = z.object({ date: z.string().date().optional() });
export const listProjectChangesInput = pageSchema.extend({
  projectId: z.string().uuid(),
  since: z.string().datetime({ offset: true }),
  until: z.string().datetime({ offset: true }).optional(),
}).refine(({ since, until }) => !until || Date.parse(since) < Date.parse(until), {
  message: "The project change window must end after it starts.",
  path: ["until"],
});

export async function listMyTasks(input: z.input<typeof listMyTasksInput> = {}) {
  const { limit, offset } = listMyTasksInput.parse(input);
  const tasks = await getMyTasks({ refreshSchedules: false });
  return {
    items: tasks.slice(offset, offset + limit).map((task) => ({
      id: task.id, title: task.title, status: task.status, priority: task.priority,
      stage: task.stageName ?? task.stage, dueDate: task.due_date, completedAt: task.completed_at,
      project: { id: task.project_id, name: task.project?.name ?? null },
      href: `/projects/${task.project_id}?task=${task.id}`,
    })),
    total: tasks.length,
    nextOffset: offset + limit < tasks.length ? offset + limit : null,
  };
}

export async function listProjects(input: z.input<typeof listProjectsInput> = {}) {
  const { limit, offset } = listProjectsInput.parse(input);
  const client = await createClient();
  const result = await client.from("projects")
    .select("id,name,project_code,status,priority,due_date", { count: "exact" })
    .is("archived_at", null).neq("status", "archived")
    .order("start_date", { ascending: false }).order("id").range(offset, offset + limit - 1);
  if (result.error || !result.data || result.count === null) throw new Error("Unable to load projects.", { cause: result.error });
  const all = result.data;
  return {
    items: all.map((project) => ({
      id: project.id, name: project.name, code: project.project_code,
      status: project.status, priority: project.priority, dueDate: project.due_date, href: `/projects/${project.id}`,
    })),
    total: result.count,
    nextOffset: offset + limit < result.count ? offset + limit : null,
  };
}

export async function projectHealth(input: z.input<typeof projectHealthInput>) {
  const { projectId } = projectHealthInput.parse(input);
  const client = await createClient();
  const [project, tasks, stages, stageLabels] = await Promise.all([
    client.from("projects").select("id,name,status,due_date,completed_at,archived_at").eq("id", projectId).maybeSingle(),
    client.from("tasks").select("id,status,due_date,deadlines:task_deadlines(id,target_status,due_date)", { count: "exact" })
      .eq("project_id", projectId).order("id").limit(1000),
    client.from("project_task_stage_columns").select("stage,display_name,is_enabled,enabled_statuses,kind,display_order")
      .eq("project_id", projectId).is("deleted_at", null).order("display_order").order("stage"),
    getTranslations("TaskStages"),
  ]);
  if (project.error || tasks.error || stages.error || !tasks.data || !stages.data) throw new Error("Unable to load project health.", { cause: project.error ?? tasks.error ?? stages.error });
  if (!project.data) return null;
  const today = getKyivDateOnly(new Date());
  const counts: Record<string, number> = {};
  for (const task of tasks.data) counts[task.status] = (counts[task.status] ?? 0) + 1;
  const overdueOpenTasks = tasks.data.filter((task) => {
    const activeDeadline = getActiveTaskDeadline({ status: task.status, deadlines: task.deadlines })?.due_date ?? task.due_date;
    return activeDeadline !== null && activeDeadline < today && !["completed", "cancelled"].includes(task.status);
  }).length;
  return {
    project: { id: project.data.id, name: project.data.name, status: project.data.status, dueDate: project.data.due_date, href: `/projects/${projectId}` },
    taskCounts: counts, overdueOpenTasks, totalTasks: tasks.count ?? tasks.data.length,
    stages: stages.data.length ? stages.data.map((stage) => ({
      code: stage.stage, name: getStageLabel(stage.stage, (key) => stageLabels(key), stage.display_name),
      enabled: stage.is_enabled, kind: stage.kind, enabledStatuses: stage.enabled_statuses,
    })) : null,
    dataGaps: (tasks.count ?? 0) > tasks.data.length ? ["Task health is based on the first 1,000 tasks."] : [],
    completedAt: project.data.completed_at, archived: project.data.archived_at !== null,
    interpretation: "Counts and recorded dates are factual. No project-risk threshold is applied.",
  };
}

export async function listCalendar(input: z.input<typeof listCalendarInput>) {
  const { start, end, limit, offset } = listCalendarInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return { items: [] };
  const client = await createClient();
  const scanLimit = Math.min(offset + limit, 1000);
  const [events, projects] = await Promise.all([
    client.from("calendar_events")
      .select("id,title,event_type,starts_at,ends_at,all_day,project_id,cancelled_at,recurrence_rule,series_id,occurrence_start", { count: "exact" })
      .eq("studio_id", access.membership.studio_id)
      .neq("event_type", "interview")
      .or(`and(series_id.is.null,cancelled_at.is.null,recurrence_rule.not.is.null),and(series_id.is.null,cancelled_at.is.null,recurrence_rule.is.null,starts_at.lt.${zonedWallTimeToIso(`${addCalendarDays(end, 1)}T00:00`)},ends_at.gt.${zonedWallTimeToIso(`${start}T00:00`)})`)
      .order("starts_at").order("id").limit(scanLimit),
    client.from("projects").select("id,name,due_date", { count: "exact" }).eq("studio_id", access.membership.studio_id)
      .gte("due_date", start).lte("due_date", end).neq("status", "archived").is("archived_at", null).order("due_date").order("id").limit(scanLimit),
  ]);
  const recurringIds = (events.data ?? []).filter((event) => event.recurrence_rule && !event.series_id).map((event) => event.id);
  const [overrides, taskResult] = await Promise.all([
    recurringIds.length ? client.from("calendar_events")
      .select("id,title,event_type,starts_at,ends_at,all_day,project_id,cancelled_at,recurrence_rule,series_id,occurrence_start", { count: "exact" })
      .eq("studio_id", access.membership.studio_id).in("series_id", recurringIds)
      .gte("occurrence_start", zonedWallTimeToIso(`${addCalendarDays(start, -2)}T00:00`))
      .lt("occurrence_start", zonedWallTimeToIso(`${addCalendarDays(end, 3)}T00:00`))
      .order("occurrence_start").order("id").range(0, 999)
      : Promise.resolve({ data: [], error: null, count: 0 }),
    getCalendarTasks(client, access.membership.studio_id, { start, end }, { refreshSchedules: false, candidateLimit: 1000, taskLimit: 1000 }),
  ]);
  if (events.error || projects.error) throw new Error("Unable to load calendar.", { cause: events.error ?? projects.error });
  if (overrides.error) throw new Error("Unable to load recurring calendar overrides.", { cause: overrides.error });
  const eventRows = events.data ?? [];
  const overridesByOccurrence = new Map((overrides.data ?? []).flatMap((event) =>
    event.series_id && event.occurrence_start ? [[`${event.series_id}:${Date.parse(event.occurrence_start)}`, event] as const] : []));
  const eventItems: Array<{ id: string; recordId: string; kind: string; title: string; startsAt: string; endsAt: string; allDay: boolean; projectId: string | null; href: string }> = [];
  let eventLimitReached = false;
  for (const event of eventRows) {
    if (eventItems.length >= 1000) { eventLimitReached = true; break; }
    if (event.series_id) continue;
    const rule = parseRecurrenceRule(event.recurrence_rule);
    if (!rule) {
      eventItems.push({ id: event.id, recordId: event.id, kind: event.event_type, title: event.title, startsAt: event.starts_at, endsAt: event.ends_at,
        allDay: event.all_day, projectId: event.project_id, href: "/calendar" });
      continue;
    }
    const eventStart = event.all_day ? instantToDateOnly(event.starts_at) : instantToDateOnly(event.starts_at, rule.timeZone ?? "Europe/Kyiv");
    for (const date of recurrenceDates(eventStart, addCalendarDays(start, -2), addCalendarDays(end, 2), rule)) {
      if (eventItems.length >= 1000) { eventLimitReached = true; break; }
      const bounds = occurrenceBounds(event.starts_at, event.ends_at, event.all_day, date, rule.timeZone);
      const override = overridesByOccurrence.get(`${event.id}:${Date.parse(bounds.startsAt)}`);
      if (override?.cancelled_at) continue;
      const startsAt = override?.starts_at ?? bounds.startsAt;
      const endsAt = override?.ends_at ?? bounds.endsAt;
      if (startsAt >= zonedWallTimeToIso(`${addCalendarDays(end, 1)}T00:00`) || endsAt <= zonedWallTimeToIso(`${start}T00:00`)) continue;
      eventItems.push({ id: override?.id ?? `${event.id}@${Date.parse(bounds.startsAt)}`, recordId: override?.id ?? event.id, kind: event.event_type, title: override?.title ?? event.title,
        startsAt, endsAt, allDay: override?.all_day ?? event.all_day, projectId: event.project_id, href: "/calendar" });
    }
  }
  const allItems = [
    ...eventItems,
    ...(projects.data ?? []).map((project) => ({ id: project.id, kind: "project_deadline", title: project.name, date: project.due_date, href: `/projects/${project.id}` })),
    ...taskResult.data.map((task) => ({ id: task.id, kind: "task_deadline", title: task.title, date: getActiveTaskDeadline(task)?.due_date ?? null, projectId: task.project_id,
      href: `/projects/${task.project_id}?task=${task.id}` })),
  ].filter((item) => ("startsAt" in item ? item.startsAt : item.date) !== null)
    .sort((left, right) => (("startsAt" in left ? left.startsAt : left.date) ?? "").localeCompare(("startsAt" in right ? right.startsAt : right.date) ?? "") || left.id.localeCompare(right.id));
  return {
    items: allItems.slice(offset, offset + limit),
    total: allItems.length,
    nextOffset: offset + limit <= 950 && offset + limit < allItems.length ? offset + limit : null,
    dataGaps: [
      ...((events.count ?? 0) > scanLimit || (projects.count ?? 0) > scanLimit || (overrides.count ?? 0) > (overrides.data?.length ?? 0) || eventLimitReached
        ? ["Calendar results are based on a bounded set of source records and occurrences."] : []),
      ...("truncated" in taskResult && taskResult.truncated ? ["Task deadlines are based on the first 1,000 matching task candidates."] : []),
      ...(offset + limit > 950 && [(events.count ?? 0), (projects.count ?? 0)].some((count) => count > scanLimit)
        ? ["Narrow the date range to see more results."] : []),
    ],
  };
}

export async function personalProductivity(input: z.input<typeof productivityInput> = {}) {
  const { period } = productivityInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return { items: [], period };
  const client = await createClient();
  let query = client.from("work_log_entries").select("activity_kind,internal_activity_type,minutes,task_id,review_round_id", { count: "exact" })
    .eq("studio_id", access.membership.studio_id).eq("user_id", access.membership.authenticatedUserId);
  if (period !== "all") {
    const range = getLeaderboardMonthRange(period);
    const lastDate = new Date(Date.UTC(Number(range.through.slice(0, 4)), Number(range.through.slice(5, 7)), 0)).toISOString().slice(0, 10);
    query = query.gte("work_date", `${range.from}-01`).lte("work_date", lastDate);
  }
  const result = await query.order("work_date", { ascending: false }).order("id", { ascending: false }).limit(1000);
  if (result.error || !result.data) throw new Error("Unable to load personal productivity.", { cause: result.error });
  return {
    period,
    workLog: summarizeLoggedTime(result.data),
    recordsRead: result.data.length,
    recordsAvailable: result.count ?? result.data.length,
    dataGaps: (result.count ?? 0) > result.data.length ? ["Work log is based on the first 1,000 records."] : [],
    dataSource: "Canonical own Work Log entries. Credited area is administrator-only in StudioFlow.",
  };
}

export async function teamProductivity(input: z.input<typeof productivityInput> = {}) {
  const { period } = productivityInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO" || access.membership.system_role !== "admin") return null;
  const bounds = period === "all" ? undefined : getKyivPeriodBounds(period);
  const attributions = await getCanonicalProductivityAttributions(access.membership.studio_id, { bounds });
  return {
    period,
    items: projectProductivityLeaderboard(attributions).map(({ user_id: userId, completed_area_m2: completedAreaM2, completed_tasks: completedTasks }) => ({
      userId, completedAreaM2, completedTasks,
    })),
    dataSource: "Canonical, non-voided productivity attributions. Excludes attendance, HR and CRM data.",
  };
}

export async function listNotifications(input: z.input<typeof listNotificationsInput> = {}) {
  const { limit } = listNotificationsInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return { unreadCount: 0, items: [] };
  const client = await createClient();
  const allowedTypes = [
    "task_assigned", "task_details_changed", "task_review_requested", "task_review_approved", "task_rework_requested", "task_completed",
    "calendar_event_invitation", "calendar_event_updated", "calendar_event_cancelled", "calendar_event_assigned",
  ] as const;
  const [items, unread] = await Promise.all([
    client.from("notifications").select("id,notification_type,read_at,created_at", { count: "exact" })
      .eq("studio_id", access.membership.studio_id).eq("recipient_id", access.membership.authenticatedUserId).in("notification_type", [...allowedTypes])
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit),
    client.from("notifications").select("id", { count: "exact", head: true })
      .eq("studio_id", access.membership.studio_id).eq("recipient_id", access.membership.authenticatedUserId).in("notification_type", [...allowedTypes]).is("read_at", null),
  ]);
  if (items.error || unread.error) throw new Error("Unable to load notifications.", { cause: items.error ?? unread.error });
  return {
    unreadCount: unread.count ?? 0,
    unreadCountScope: "Unread notifications for tasks and calendar only.",
    items: (items.data ?? []).map(({ id, notification_type: type, read_at: readAt, created_at: createdAt }) => ({
      id, type, readAt, createdAt,
    })),
  };
}

export async function listWorkLog(input: z.input<typeof listWorkLogInput> = {}) {
  const { weekOf = getKyivDateOnly(new Date()) } = listWorkLogInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return { weekOf, days: [], dataGaps: [] };
  const start = startOfMondayWeek(weekOf);
  const end = addCalendarDays(start, 6);
  const client = await createClient();
  const result = await client.from("work_log_entries")
    .select("work_date,activity_kind,internal_activity_type,minutes,task_id,review_round_id,id", { count: "exact" })
    .eq("studio_id", access.membership.studio_id).eq("user_id", access.membership.authenticatedUserId)
    .gte("work_date", start).lte("work_date", end).order("work_date").order("id").limit(1000);
  if (result.error || !result.data) throw new Error("Unable to load the personal Work Log.", { cause: result.error });
  const days = Array.from({ length: 7 }, (_, index) => addCalendarDays(start, index)).map((date) => {
    const entries = result.data.filter((entry) => entry.work_date === date);
    return { date, ...summarizeLoggedTime(entries) };
  });
  return {
    weekOf,
    days,
    totals: days.reduce((sum, day) => ({
      taskMinutes: sum.taskMinutes + day.taskMinutes,
      reviewMinutes: sum.reviewMinutes + day.reviewMinutes,
      internalMinutes: sum.internalMinutes + day.internalMinutes,
      calendarMinutes: 0,
      totalMinutes: sum.totalMinutes + day.totalMinutes,
    }), { taskMinutes: 0, reviewMinutes: 0, internalMinutes: 0, calendarMinutes: 0, totalMinutes: 0 }),
    recordsRead: result.data.length,
    recordsAvailable: result.count ?? result.data.length,
    dataGaps: [
      "Totals include saved Work Log entries. Calendar-derived time and live timer estimates are excluded.",
      ...((result.count ?? 0) > result.data.length ? ["Work Log is based on the first 1,000 records."] : []),
    ],
    timeZone: APPLICATION_TIME_ZONE,
  };
}

export async function dailyBriefing(input: z.input<typeof dailyBriefingInput> = {}) {
  const { date = getKyivDateOnly(new Date()) } = dailyBriefingInput.parse(input);
  const [tasks, notifications] = await Promise.all([listMyTasks({ limit: 50 }), listNotifications({ limit: 10 })]);
  const openTasks = tasks.items.filter((task) => task.status !== "completed" && task.status !== "cancelled");
  return {
    date,
    dueToday: openTasks.filter((task) => task.dueDate === date),
    overdue: openTasks.filter((task) => task.dueDate !== null && task.dueDate < date),
    unreadNotifications: notifications.unreadCount,
    dataGaps: tasks.total > tasks.items.length ? ["Task list exceeds the 50-item briefing limit."] : [],
  };
}

export async function listProjectChanges(input: z.input<typeof listProjectChangesInput>) {
  const { projectId, since, until, limit, offset } = listProjectChangesInput.parse(input);
  const client = await createClient();
  let query = client.from("project_activity").select("id,action_type,entity_type,entity_id,created_at")
    .eq("project_id", projectId).gte("created_at", since);
  if (until) query = query.lt("created_at", until);
  const result = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + limit);
  if (result.error) throw new Error("Unable to load project changes.", { cause: result.error });
  const href = projectWorkspaceHref(projectId, "activity", null);
  const hasMore = (result.data?.length ?? 0) > limit;
  const nextOffset = hasMore && offset + limit <= 5000 ? offset + limit : null;
  return {
    since,
    until: until ?? null,
    items: (result.data ?? []).slice(0, limit).map((row) => ({
      id: row.id, action: row.action_type, entityType: row.entity_type, entityId: row.entity_id, occurredAt: row.created_at,
      href,
    })),
    hasMore,
    nextOffset,
    complete: false,
    dataGaps: [
      "These pages are for manual review. Transactions can commit after their activity window was read, and new records can shift offset pages. Reaching the last page does not confirm that all changes were captured.",
      ...(hasMore && nextOffset === null ? ["The pagination limit was reached. Use a smaller time window."] : []),
    ],
  };
}
