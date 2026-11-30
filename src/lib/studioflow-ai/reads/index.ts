import "server-only";

import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getMyTasks } from "@/data/queries/tasks";
import { loadAllRows } from "@/data/queries/all-rows";
import { getWeeklyWorkLog } from "@/data/queries/work-log";
import { suppressMissingWorkCalendarOverrides } from "@/data/queries/work-calendar-overrides";
import { createClient } from "@/lib/supabase/server";
import { addCalendarDays, APPLICATION_TIME_ZONE, instantToDateOnly, startOfMondayWeek, zonedWallTimeToIso } from "@/lib/calendar";
import { getKyivDateOnly } from "@/lib/validation/project";
import { getActiveTaskDeadline } from "@/lib/task-deadlines";
import { getLeaderboardMonthRange, getKyivPeriodBounds, projectProductivityLeaderboard } from "@/lib/productivity";
import { summarizeLoggedTime } from "@/lib/work-log";
import { getCanonicalProductivityAttributions } from "@/data/queries/productivity-attributions";
import { getStageLabel } from "@/lib/task-stages";
import { projectWorkspaceHref } from "@/lib/project-workspace-navigation";
import { getTranslations } from "next-intl/server";
import { isActivityChange, isActivityChanges } from "@/lib/project-activity";
import type { Json } from "@/types/database.types";
import { listCalendarEventsInput as listCalendarInput } from "./calendar";
import { materializeStatisticsEvents } from "@/lib/statistics-calendar";
import { getCalendarEventDetailConfig } from "@/lib/calendar-event-types";
import { literalSearchPattern, readText } from "./shared";
import { listWorkNotifications } from "./notifications";
export { listCalendarInput };

const pageSchema = z.object({
  limit: z.number().int().min(1).max(50).default(25),
  offset: z.number().int().min(0).max(5000).default(0),
});

export const listMyTasksInput = pageSchema;
export const listProjectsInput = pageSchema;
export const projectHealthInput = z.object({ projectId: z.string().uuid() });
export const productivityInput = z.object({ period: z.enum(["month", "quarter", "year", "all"]).default("month") });
export const listNotificationsInput = z.object({ limit: z.number().int().min(1).max(30).default(20) });
export const listWorkLogInput = z.object({
  weekOf: z.string().date().optional(),
  includeCalendar: z.boolean().default(false),
});
export const dailyBriefingInput = z.object({ date: z.string().date().optional() });
export const listProjectChangesInput = pageSchema.extend({
  projectId: z.string().uuid(),
  since: z.string().datetime({ offset: true }),
  until: z.string().datetime({ offset: true }).optional(),
  entityType: z.enum(["project", "task", "project_member"]).optional(),
  entityId: z.uuid().optional(),
  includeDetails: z.boolean().default(false),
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
  const { start, end, limit, offset, projectId, eventType, personId, search } = listCalendarInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return { items: [] };
  const { studio_id: studioId } = access.membership;
  const client = await createClient();
  const rangeStart = zonedWallTimeToIso(`${start}T00:00`);
  const rangeEnd = zonedWallTimeToIso(`${addCalendarDays(end, 1)}T00:00`);
  const makeEventQuery = () => {
    const query = client.from("calendar_events")
      .select("id,title,event_type,starts_at,ends_at,all_day,project_id,cancelled_at,recurrence_rule,series_id,occurrence_start,organizer_id,assignee_id,compensates_time_off_request_id,invites:calendar_event_invites(user_id,status),participants:calendar_event_participants(user_id)")
      .eq("studio_id", studioId).neq("event_type", "interview").is("recruiting_cycle_id", null);
    return personId
      ? query.eq("invites.user_id", personId).eq("participants.user_id", personId)
      : query.limit(0, { referencedTable: "invites" }).limit(0, { referencedTable: "participants" });
  };
  const [events, projectDeadlines, taskDeadlines] = await Promise.all([
    loadAllRows((from, to) => makeEventQuery().is("series_id", null).is("cancelled_at", null)
      .lt("starts_at", rangeEnd)
      .or(`recurrence_rule.not.is.null,ends_at.gt.${rangeStart},starts_at.gte.${rangeStart}`)
      .order("id").range(from, to)),
    !eventType ? loadAllRows((from, to) => {
      let query = client.from("projects").select("id,name,due_date,members:project_members()")
        .eq("studio_id", studioId).gte("due_date", start).lte("due_date", end)
        .neq("status", "archived").is("archived_at", null);
      if (projectId) query = query.eq("id", projectId);
      if (personId) query = query.eq("members.user_id", personId).eq("members.is_active", true).not("members", "is", "null");
      if (search) query = query.ilike("name", literalSearchPattern(search));
      return query.order("id").range(from, to);
    }) : { data: [], error: null },
    !eventType ? loadAllRows((from, to) => {
      let query = client.from("task_active_deadlines").select("id,project_id,title,active_due_date")
        .eq("project_studio_id", studioId).gte("active_due_date", start).lte("active_due_date", end)
        .not("assignee_id", "is", null);
      if (projectId) query = query.eq("project_id", projectId);
      if (personId) query = query.eq("assignee_id", personId);
      if (search) query = query.ilike("title", literalSearchPattern(search));
      return query.order("id").range(from, to);
    }) : { data: [], error: null },
  ]);
  if (events.error || !events.data || projectDeadlines.error || !projectDeadlines.data || taskDeadlines.error || !taskDeadlines.data) {
    throw new Error("Unable to load calendar.", { cause: events.error ?? projectDeadlines.error ?? taskDeadlines.error });
  }
  const eventRows = [...events.data];
  const recurringIds = eventRows.filter((event) => event.recurrence_rule !== null).map((event) => event.id);
  // An override may move across the window in either direction. Read all
  // overrides for the selected series so the canonical materializer can
  // suppress their original occurrences, including multi-day occurrences.
  for (let index = 0; index < recurringIds.length; index += 100) {
    const overrides = await loadAllRows((from, to) => makeEventQuery()
      .in("series_id", recurringIds.slice(index, index + 100)).order("id").range(from, to));
    if (overrides.error || !overrides.data) throw new Error("Unable to load recurring calendar overrides.", { cause: overrides.error });
    eventRows.push(...overrides.data);
  }
  const materializationRows = await suppressMissingWorkCalendarOverrides(client, studioId, eventRows);
  const sources = new Map(eventRows.map((event) => [event.id, event]));
  const foldedSearch = search?.toLocaleLowerCase();
  const eventItems = materializeStatisticsEvents(materializationRows, { from: start, through: end }).flatMap((occurrence) => {
    const event = sources.get(occurrence.id);
    if (!event || (eventType && event.event_type !== eventType) || (projectId && event.project_id !== projectId)
      || (foldedSearch && !event.title.toLocaleLowerCase().includes(foldedSearch))) return [];
    if (personId) {
      const { sections } = getCalendarEventDetailConfig(event.event_type);
      const matches = (sections.includes("organizer") && event.organizer_id === personId)
        || (sections.includes("assignee") && event.assignee_id === personId)
        || (sections.includes("invitations") && event.invites.some((invite) => invite.status === "accepted"))
        || (sections.includes("participants") && event.participants.length > 0);
      if (!matches) return [];
    }
    const id = !event.series_id && occurrence.occurrence_start
      ? `${event.id}@${Date.parse(occurrence.occurrence_start)}`
      : event.id;
    return [{
      id, recordId: event.id, kind: event.event_type, title: readText(event.title, 240), startsAt: occurrence.starts_at,
      endsAt: occurrence.ends_at, allDay: occurrence.all_day, projectId: event.project_id,
      href: `/calendar?event=${event.id}&date=${instantToDateOnly(occurrence.starts_at)}`,
    }];
  });
  const deadlineItems = [
    ...projectDeadlines.data.flatMap((project) => project.due_date ? [{
      id: project.id, kind: "project_deadline", title: readText(project.name, 240), date: project.due_date, href: `/projects/${project.id}`,
    }] : []),
    ...taskDeadlines.data.flatMap((task) => task.id && task.project_id && task.active_due_date ? [{
      id: task.id, kind: "task_deadline", title: readText(task.title, 240), date: task.active_due_date, projectId: task.project_id,
      href: `/projects/${task.project_id}?task=${task.id}`,
    }] : []),
  ];
  const allItems = [
    ...eventItems.map((item) => ({ item, sortTime: Date.parse(item.startsAt) })),
    ...deadlineItems.map((item) => ({ item, sortTime: Date.parse(zonedWallTimeToIso(`${item.date}T00:00`)) })),
  ].sort((left, right) => left.sortTime - right.sortTime || left.item.id.localeCompare(right.item.id));
  return {
    range: { start, end },
    items: allItems.slice(offset, offset + limit).map(({ item }) => item),
    total: allItems.length,
    nextOffset: offset + limit < allItems.length ? offset + limit : null,
    dataGaps: [],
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
  const inbox = await listWorkNotifications({ limit }, { includeTimeOff: false });
  return {
    unreadCount: inbox.unread ?? 0,
    unreadCountScope: "Unread notifications for tasks and calendar only.",
    items: inbox.items.map(({ id, type, readAt, createdAt }) => ({ id, type, readAt, createdAt })),
  };
}

export async function listWorkLog(input: z.input<typeof listWorkLogInput> = {}) {
  const now = new Date();
  const { weekOf = getKyivDateOnly(now), includeCalendar } = listWorkLogInput.parse(input);
  if (includeCalendar) {
    const week = await getWeeklyWorkLog(weekOf, now, { readOnly: true });
    if (!week) return null;
    return {
      ...week,
      weekOf,
      dataGaps: ["Minutes use saved Work Log entries and eligible work events. Live timer estimates are excluded."],
      timeZone: APPLICATION_TIME_ZONE,
    };
  }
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
  const { projectId, since, until, entityType, entityId, includeDetails, limit, offset } = listProjectChangesInput.parse(input);
  const client = await createClient();
  let query = client.from("project_activity").select("id,action_type,entity_type,entity_id,created_at,actor_id,changes")
    .eq("project_id", projectId).gte("created_at", since);
  if (until) query = query.lt("created_at", until);
  if (entityType) query = query.eq("entity_type", entityType);
  if (entityId) query = query.eq("entity_id", entityId);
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
      ...(includeDetails ? { actorId: row.actor_id, changes: projectChangeFields(row.changes) } : {}),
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

const activityFields = ["status", "priority", "assignee_id", "due_date", "archived_at", "started_at", "completed_at",
  "member_id", "is_active", "project_role", "assigned_area_m2"] as const;
const recordedScalar = (value: Json | undefined) => value === null || typeof value === "number" || typeof value === "boolean"
  || (typeof value === "string" && /^[a-zA-Z0-9:_+.\- ]{1,50}$/.test(value));

function projectChangeFields(changes: Json) {
  if (!isActivityChanges(changes)) return {};
  return Object.fromEntries(activityFields.flatMap((field) => {
    const value = changes[field];
    if (isActivityChange(value)) {
      return recordedScalar(value.from) && recordedScalar(value.to) ? [[field, { from: value.from, to: value.to }]] : [];
    }
    return recordedScalar(value) ? [[field, value]] : [];
  }));
}
