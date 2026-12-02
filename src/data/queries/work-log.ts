import "server-only";
import { getStudioDayOffDates } from "@/lib/studio-days-off";

import { wasCorrectionAssignedOnDate } from "@/lib/task-corrections";
import { isUuid } from "@/lib/project-activity";
import { getWorkMakeupDates } from "@/lib/calendar-work-time";
import { calendarStatisticsAssignments, materializeStatisticsEvents, type StatisticsCalendarEvent } from "@/lib/statistics-calendar";
import { reviewTimerSyncSchema } from "@/lib/review-timer";

import { resolveActiveStudioMembership, type ActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getMyTaskStageNames } from "@/data/queries/tasks";
import { loadAllRows } from "@/data/queries/all-rows";
import { suppressMissingWorkCalendarOverrides } from "./work-calendar-overrides";
import { createClient } from "@/lib/supabase/server";
import { addCalendarDays, instantToDateOnly, normalizeCalendarTime, startOfMondayWeek } from "@/lib/calendar";
import { taskBlockFromWallTime, taskTimeBlocksSchema } from "@/lib/task-work-timeline";
import { TASK_CHOICE_PAGE_SIZE, taskChoiceSearchPattern } from "@/lib/task-choice-search";
import { workLogTimerSnapshotSchema, buildWeeklyWorkLog, buildWorkLogReminders, completedReviewCredits, completedReviewSessions, dailyWorkLogSchema, fixedLunchForDate, getDailyCalendarContext, getSuggestedReviewRoundIds, getSuggestedTaskIds, isTaskWorkPlausible, getWorkLogReminderWindow, summarizeLoggedTime, workLogChoicePageSchema, workLogDayBounds, workLogRowKey, type WorkLogBusyBlock, type WorkLogRow } from "@/lib/work-log";
import type { TimeOffRequestType } from "@/types/calendar";

type Client = Awaited<ReturnType<typeof createClient>>;
type WorkLogCalendarEvent = StatisticsCalendarEvent & {
  title: string;
  assignee_id: string | null;
  invites?: Parameters<typeof getDailyCalendarContext>[1];
  participants?: Parameters<typeof getDailyCalendarContext>[2];
};

async function loadWorkLogCalendar(client: Client, studioId: string, range: { from: string; through: string }, scope: "all" | "work" | "makeup" = "all") {
  const start = workLogDayBounds(range.from).start;
  const end = workLogDayBounds(range.through).end;
  const columns = "id,event_type,title,starts_at,ends_at,all_day,project_id,organizer_id,assignee_id,cancelled_at,recurrence_rule,series_id,occurrence_start,compensates_time_off_request_id";
  const overlap = `starts_at.lt.${end},ends_at.gt.${start}`;
  const loadRows = (filter: { conditions: string } | { seriesIds: string[]; from: string }) => loadAllRows<WorkLogCalendarEvent>((from, to) => {
    const events = client.from("calendar_events");
    const query = scope === "makeup" ? events.select(columns)
      : events.select(`${columns},invites:calendar_event_invites(event_id,user_id,status),participants:calendar_event_participants(event_id,user_id)` as const);
    query.eq("studio_id", studioId);
    if (scope === "work") query.neq("event_type", "interview").is("recruiting_cycle_id", null);
    if ("conditions" in filter) query.or(filter.conditions);
    else query.in("series_id", filter.seriesIds).gte("occurrence_start", filter.from).lt("occurrence_start", end);
    return query.order("id").range(from, to);
  });
  const standaloneType = scope === "makeup" ? ",event_type.eq.work_makeup" : "";
  const initial = await loadRows({ conditions: [
    `and(series_id.is.null,recurrence_rule.is.null,${overlap}${standaloneType})`,
    "and(series_id.is.null,recurrence_rule.not.is.null)",
    `and(series_id.not.is.null,${overlap})`,
  ].join(",") });
  if (initial.error || !initial.data) return { data: null, error: initial.error };

  // Find the original starts that overlap the requested dates, including
  // overnight occurrences. Load their overrides even if they were moved away.
  const templates = initial.data.filter(event => !event.series_id && event.recurrence_rule);
  const firstStartBySeries = new Map<string, string>();
  for (const occurrence of materializeStatisticsEvents(templates, range)) {
    if (!occurrence.series_id || !occurrence.occurrence_start) continue;
    const earliest = firstStartBySeries.get(occurrence.series_id);
    if (!earliest || occurrence.occurrence_start < earliest) firstStartBySeries.set(occurrence.series_id, occurrence.occurrence_start);
  }
  const series = [...firstStartBySeries];
  const batches = Array.from({ length: Math.ceil(series.length / 100) }, (_, index) => series.slice(index * 100, (index + 1) * 100));
  const overrides = await Promise.all(batches.map(batch => loadRows({
    seriesIds: batch.map(([seriesId]) => seriesId),
    from: batch.map(([, firstStart]) => firstStart).sort()[0],
  })));
  const failed = overrides.find(result => result.error || !result.data);
  if (failed) return { data: null, error: failed.error };
  const byId = new Map([...initial.data, ...overrides.flatMap(result => result.data ?? [])].map(event => [event.id, event]));
  return { error: null, data: [...byId.values()].map(event => ({ ...event, invites: event.invites ?? [], participants: event.participants ?? [] })) };
}

type WorkLogTimeOffRow = { id: string; request_type: TimeOffRequestType; start_date: string; end_date: string; start_time: string | null; end_time: string | null; all_day: boolean };

function buildWorkLogBusyBlocks(events: WorkLogCalendarEvent[], timeOff: WorkLogTimeOffRow[], userId: string, date: string): WorkLogBusyBlock[] {
  const { start, end } = workLogDayBounds(date);
  const dayStart = Date.parse(start), dayEnd = Date.parse(end);
  const assignments = new Set(calendarStatisticsAssignments(events, events.flatMap(event => event.invites ?? []), events.flatMap(event => event.participants ?? []))
    .filter(assignment => assignment.personId === userId).map(assignment => assignment.eventId));
  const byId = new Map(events.map(event => [event.id, event]));
  const blocks: WorkLogBusyBlock[] = materializeStatisticsEvents(events, { from: date, through: date }).flatMap(occurrence => {
    const original = byId.get(occurrence.id);
    const from = Date.parse(occurrence.starts_at), through = Date.parse(occurrence.ends_at);
    if (!original || !assignments.has(original.id) || occurrence.event_type === "work_makeup" || !Number.isFinite(from) || !Number.isFinite(through) || through <= from) return [];
    const clippedStart = Math.max(from, dayStart), clippedEnd = Math.min(through, dayEnd);
    return clippedEnd > clippedStart ? [{ id: occurrence.occurrenceId, startsAt: new Date(clippedStart).toISOString(), endsAt: new Date(clippedEnd).toISOString(),
      allDay: occurrence.all_day, source: "calendar_event" as const, title: original.title, eventType: occurrence.event_type }] : [];
  });
  for (const request of timeOff) {
    let from: number, through: number;
    if (request.all_day) {
      from = Math.max(dayStart, Date.parse(workLogDayBounds(request.start_date).start));
      through = Math.min(dayEnd, Date.parse(workLogDayBounds(addCalendarDays(request.end_date, 1)).start));
    } else {
      if (request.start_date !== date || request.end_date !== date) continue;
      const interval = taskBlockFromWallTime(date, normalizeCalendarTime(request.start_time) ?? "", date, normalizeCalendarTime(request.end_time) ?? "");
      if (!interval) continue;
      from = Date.parse(interval.startsAt);
      through = Date.parse(interval.endsAt);
    }
    const clippedStart = Math.max(from, dayStart), clippedEnd = Math.min(through, dayEnd);
    if (clippedEnd <= clippedStart) continue;
    blocks.push({ id: request.id, startsAt: new Date(clippedStart).toISOString(), endsAt: new Date(clippedEnd).toISOString(),
      allDay: request.all_day, source: "time_off", requestType: request.request_type });
  }
  return blocks.sort((left, right) => left.startsAt.localeCompare(right.startsAt) || left.id.localeCompare(right.id));
}

async function getApprovedWorkLogTimeOff(client: Client, studioId: string, userId: string, date: string) {
  const result = await loadAllRows<WorkLogTimeOffRow>((from, to) => client.from("time_off_requests")
    .select("id,request_type,start_date,end_date,start_time,end_time,all_day")
    .eq("studio_id", studioId).eq("user_id", userId).eq("status", "approved").is("cancelled_at", null)
    .lte("start_date", date).gte("end_date", date).order("id").range(from, to));
  if (result.error || !result.data) throw new Error("Unable to load approved Work Log leave.", { cause: result.error });
  return result.data;
}

export async function getWorkLogBusyBlocksForMember(client: Client, studioId: string, userId: string, date: string) {
  const [calendar, timeOff] = await Promise.all([
    loadWorkLogCalendar(client, studioId, { from: date, through: date }), getApprovedWorkLogTimeOff(client, studioId, userId, date),
  ]);
  if (calendar.error || !calendar.data) throw new Error("Unable to load Work Log calendar availability.", { cause: calendar.error });
  return buildWorkLogBusyBlocks(calendar.data, timeOff, userId, date);
}

async function loadWorkLogEligibility(client: Client, membership: ActiveStudioMembership, from: string | null, through: string,
  events?: StatisticsCalendarEvent[], dailyTimeOff?: WorkLogTimeOffRow[]) {
  let joinedAt = membership.joined_at;
  if (!joinedAt) {
    const profile = await client.from("profiles").select("created_at").eq("id", membership.authenticatedUserId).single();
    if (profile.error) throw new Error("Unable to load membership date.", { cause: profile.error });
    joinedAt = profile.data.created_at;
  }
  const joinedDate = instantToDateOnly(joinedAt);
  const start = from ?? getWorkLogReminderWindow(through, joinedDate).from;
  const [absences, daysOff, calendar] = await Promise.all([
    dailyTimeOff ? Promise.resolve({ data: dailyTimeOff.filter(row => row.all_day).map(({ start_date, end_date }) => ({ start_date, end_date })), error: null }) :
    loadAllRows((first, last) => client.from("time_off_requests").select("start_date,end_date")
      .eq("studio_id", membership.studio_id).eq("user_id", membership.authenticatedUserId)
      .eq("status", "approved").eq("all_day", true).is("cancelled_at", null)
      .lte("start_date", through).gte("end_date", start).order("id").range(first, last)),
    loadAllRows((first, last) => client.from("studio_days_off").select("date,end_date")
      .eq("studio_id", membership.studio_id).lte("date", through)
      .or(`end_date.gte.${start},and(end_date.is.null,date.gte.${start})`).order("date").range(first, last)),
    events ? Promise.resolve({ data: events, error: null }) : loadWorkLogCalendar(client, membership.studio_id, { from: start, through }, "makeup"),
  ]);
  if (absences.error || daysOff.error || calendar.error) throw new Error("Unable to load work calendar.", { cause: absences.error ?? daysOff.error ?? calendar.error });
  return { joinedDate, timeOff: absences.data ?? [], studioDaysOff: getStudioDayOffDates(daysOff.data ?? [], { start, end: through }),
    workMakeupDates: getWorkMakeupDates(calendar.data ?? [], membership.authenticatedUserId, { from: start, through }) };
}

export async function getDailyWorkLog(date: string, initialTaskId?: string) {
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const { studio_id: studioId, authenticatedUserId: userId } = access.membership;
  const client = await createClient();
  const persisted = await client.rpc("get_work_log_timer_snapshot", { p_work_date: date });
  if (persisted.error) throw new Error("Unable to synchronize review time.", { cause: persisted.error });
  const logSnapshot = workLogTimerSnapshotSchema.parse(persisted.data);
  const { start, end } = workLogDayBounds(date);
  const today = instantToDateOnly(new Date().toISOString());
  const [saved, activities, events, submission, statusPeriods, studio, currentWork, corrections, timeOff] = await Promise.all([
    loadAllRows((from, to) => client.from("work_log_entries")
      .select("correction_id,internal_activity_type,activity_kind,task_id,review_round_id,minutes,correction:task_corrections!work_log_entries_correction_task_fkey(description),task:tasks(title,project_id,stage,assignee_id,collaborators:task_collaborators(user_id),project:projects(name)),round:task_review_rounds!work_log_entries_review_round_id_task_id_fkey(round_number)")
      .eq("studio_id", studioId).eq("user_id", userId).eq("work_date", date).order("id").range(from, to)),
    loadAllRows((from, to) => client.from("project_activity").select("action_type,entity_id,actor_id,changes,created_at").eq("actor_id", userId)
      .eq("studio_id", studioId).eq("entity_type", "task").gte("created_at", start).lt("created_at", end)
      .order("created_at", { ascending: false }).order("id").range(from, to)),
    loadWorkLogCalendar(client, studioId, { from: date, through: date }),
    client.from("work_log_days").select("submitted_at,lunch:work_log_lunch_breaks(intervals,is_fixed)").eq("studio_id", studioId).eq("user_id", userId).eq("work_date", date).maybeSingle(),
    loadAllRows((from, to) => client.from("task_status_periods").select("task_id,entered_at,exited_at")
      .eq("studio_id", studioId).eq("status", "in_progress").lt("entered_at", end)
      .or(`exited_at.is.null,exited_at.gt.${start}`).order("id").range(from, to)),
    client.from("studios").select("workday_guide_start_minute,workday_guide_end_minute,fixed_lunch_start_minute,fixed_lunch_end_minute").eq("id", studioId).single(),
    date === today ? loadAllRows((from, to) => client.from("tasks")
      .select("id,project:projects!tasks_project_id_fkey!inner(),collaborators:task_collaborators()")
      .eq("project.studio_id", studioId).eq("status", "in_progress").eq("collaborators.user_id", userId)
      .or(`assignee_id.eq.${userId},collaborators.not.is.null`).order("id").range(from, to)) : { data: [], error: null },
    loadAllRows((from, to) => client.from("task_corrections")
      .select("id,task_id,description,events:task_correction_events(id,created_at,changes),task:tasks!inner(title,project_id,stage,project:projects!tasks_project_id_fkey!inner(name))")
      .eq("task.project.studio_id", studioId).lt("created_at", end).or(`closed_at.is.null,closed_at.gte.${start}`).order("id").range(from, to)),
    getApprovedWorkLogTimeOff(client, studioId, userId, date).then(data => ({ data, error: null })),
  ]);
  if (studio.error || !studio.data) throw new Error("Unable to load the workday guide.", { cause: studio.error });
  if (submission.error) throw new Error("Unable to load work log submission.", { cause: submission.error });
  for (const result of [saved, activities, events, statusPeriods, currentWork, corrections, timeOff]) {
    if (result.error || !result.data) throw new Error("Unable to load daily work log.", { cause: result.error });
  }
  const taskSelect = "id,title,status,assignee_id,project_id,stage,completed_at,created_at,project:projects!tasks_project_id_fkey!inner(studio_id,name,status,archived_at,completed_at),collaborators:task_collaborators(user_id)" as const;
  const taskIds = [...new Set([
    ...(saved.data ?? []).flatMap(row => row.task_id ? [row.task_id] : []),
    ...(activities.data ?? []).flatMap(row => row.entity_id ? [row.entity_id] : []),
    ...(statusPeriods.data ?? []).map(row => row.task_id),
    ...(currentWork.data ?? []).map(row => row.id),
    ...(initialTaskId ? [initialTaskId] : []),
  ])];
  const taskBatches = Array.from({ length: Math.ceil(taskIds.length / 100) }, (_, index) => taskIds.slice(index * 100, (index + 1) * 100));
  const requestedRoundIds = [...new Set([
    ...Object.keys(logSnapshot.timerSnapshot),
    ...(saved.data ?? []).flatMap(row => row.review_round_id ? [row.review_round_id] : []),
    ...(activities.data ?? []).flatMap(row => {
      const changes = typeof row.changes === "object" && row.changes !== null ? row.changes : {};
      const roundId = "review_round_id" in changes && typeof changes.review_round_id === "string" ? changes.review_round_id : null;
      return roundId && isUuid(roundId) && "review_action" in changes && (changes.review_action === "approved" || changes.review_action === "rework") ? [roundId] : [];
    }),
  ])];
  const reviewBatches = Array.from({ length: Math.ceil(requestedRoundIds.length / 100) }, (_, index) => requestedRoundIds.slice(index * 100, (index + 1) * 100));
  const [taskResults, reviewResults, eligibility] = await Promise.all([
    Promise.all(taskBatches.map(ids => client.from("tasks").select(taskSelect).eq("project.studio_id", studioId).in("id", ids).order("id"))),
    Promise.all(reviewBatches.map(ids => client.from("task_review_rounds")
      .select("id,task_id,round_number,reviewer_id,submitted_at,completed_at,reviewers:task_review_round_reviewers(reviewer_id,approved_at,position),task:tasks!inner(title,status,project_id,stage,project:projects!tasks_project_id_fkey!inner(studio_id,name,status,archived_at,completed_at))")
      .eq("task.project.studio_id", studioId).in("id", ids).lt("submitted_at", end).order("id"))),
    loadWorkLogEligibility(client, access.membership, date, date, events.data ?? [], timeOff.data ?? []),
  ]);
  const failedDetail = [...taskResults, ...reviewResults].find(result => result.error || !result.data);
  if (failedDetail) throw new Error("Unable to load daily work-log details.", { cause: failedDetail.error });
  const rawTasks = taskResults.flatMap(result => result.data ?? []);
  const reviewRows = reviewResults.flatMap(result => result.data ?? []);
  const projectIds = [...new Set(rawTasks.map((task) => task.project_id))];
  const stageRows = projectIds.length ? await loadAllRows((from, to) => client.from("project_task_stage_columns").select("project_id,stage,kind").in("project_id", projectIds).is("deleted_at", null).order("project_id").order("stage").range(from, to)) : { data: [], error: null };
  if (stageRows.error) throw new Error("Unable to load work-log stage types.", { cause: stageRows.error });
  const kinds = new Map((stageRows.data ?? []).map((stage) => [`${stage.project_id}:${stage.stage}`, stage.kind]));
  const taskRows = rawTasks.map((task) => ({ ...task, stageKind: kinds.get(`${task.project_id}:${task.stage}`) }));
  const participating = new Set(taskRows.filter(task => task.assignee_id === userId || task.collaborators.some(row => row.user_id === userId)).map(task => task.id));
  const activeTasks = taskRows.filter(task => task.status !== "completed" && task.status !== "cancelled"
    && !task.project.archived_at && task.project.status !== "archived"
    && (task.project.status !== "completed" || task.stageKind === "additional"));
  const suggestedReviewIds = new Set(getSuggestedReviewRoundIds(reviewRows, userId, date, activities.data ?? []));
  for (const roundId of Object.keys(logSnapshot.timerSnapshot)) suggestedReviewIds.add(roundId);
  const relevantReviews = reviewRows.filter(round => suggestedReviewIds.has(round.id));
  const byTask = new Map(taskRows.map(task => [task.id, task]));
  const plausibleTaskIds = new Set(taskRows.filter(task => participating.has(task.id) && isTaskWorkPlausible(task, date)).map(task => task.id));
  const inProgressOnDate = new Set((statusPeriods.data ?? []).map(period => period.task_id));
  // Current open status remains a useful today-only fallback when legacy
  // transition history is missing. Past dates require a recorded status period.
  const workActivities = (activities.data ?? []).filter(activity => {
    const task = activity.entity_id ? byTask.get(activity.entity_id) : null;
    return task && isTaskWorkPlausible(task, date, activity.created_at);
  });
  const suggestedIds = getSuggestedTaskIds(workActivities, userId, participating,
    activeTasks.filter(task => plausibleTaskIds.has(task.id) && task.status === "in_progress" && task.created_at < end
      && (inProgressOnDate.has(task.id) || date === today)).map(task => task.id));
  const savedByKey = new Map((saved.data ?? []).map(row => [workLogRowKey(row), row]));
  const byRound = new Map(reviewRows.map(round => [round.id, round]));
  const correctionRows = (corrections.data ?? []).filter(c => wasCorrectionAssignedOnDate(c.events,userId,date)).flatMap(c => {
    const task = byTask.get(c.task_id) ?? c.task;
    return task ? [{ correction_id: c.id, internal_activity_type: null, activity_kind: "task", task_id: c.task_id, review_round_id: null, minutes: 0,
      isParticipating: true, projectId: task.project_id, stage: task.stage, title: `${task.title} · ${c.description}`, projectName: task.project.name, roundNumber: null }] : [];
  });
  const rows = [
    ...logSnapshot.entries.map(entry => {
      const row = savedByKey.get(workLogRowKey(entry));
      const task = entry.task_id ? byTask.get(entry.task_id) : null;
      const round = entry.review_round_id ? byRound.get(entry.review_round_id) : null;
      return { ...entry, projectId: row?.task?.project_id ?? task?.project_id ?? null, stage: row?.task?.stage ?? task?.stage ?? null,
        title: row?.correction ? `${row.task?.title ?? task?.title} · ${row.correction.description}` : row?.task?.title ?? task?.title ?? null, projectName: row?.task?.project?.name ?? task?.project.name ?? null,
        roundNumber: row?.round?.round_number ?? round?.round_number ?? null,
        isParticipating: entry.activity_kind === "review" || Boolean(entry.correction_id)
          || row?.task?.assignee_id === userId || row?.task?.collaborators?.some(person => person.user_id === userId)
          || task?.assignee_id === userId || task?.collaborators.some(person => person.user_id === userId) };
    }),
    ...correctionRows,
    ...suggestedIds.flatMap(id => {
      const task = byTask.get(id);
      return task ? [{ internal_activity_type: null, activity_kind: "task", task_id: id, review_round_id: null, minutes: 0, isParticipating: participating.has(id), projectId: task.project_id, stage: task.stage, title: task.title, projectName: task.project.name, roundNumber: null }] : [];
    }),
    ...relevantReviews.map(round => ({ internal_activity_type: null, activity_kind: "review", task_id: round.task_id, review_round_id: round.id, minutes: 0, isParticipating: true,
      projectId: round.task.project_id, stage: round.task.stage, title: round.task.title, projectName: round.task.project.name, roundNumber: round.round_number })),
  ];
  const rowByKey = new Map<string, typeof rows[number]>();
  for (const row of rows) if (!rowByKey.has(workLogRowKey(row))) rowByKey.set(workLogRowKey(row), row);
  const uniqueRows = [...rowByKey.values()];
  if (initialTaskId && !uniqueRows.some(row => row.activity_kind === "task" && row.task_id === initialTaskId)) {
    const task = taskRows.find(row => row.id === initialTaskId);
    if (task) uniqueRows.push({ internal_activity_type: null, activity_kind: "task", task_id: task.id, review_round_id: null,
      minutes: 0, isParticipating: participating.has(task.id), projectId: task.project_id, stage: task.stage,
      title: task.title, projectName: task.project.name, roundNumber: null });
  }
  const stageNames = await getMyTaskStageNames([...new Set([
    ...uniqueRows.map(row => row.projectId),
  ].filter((id): id is string => id !== null))]);
  const withStageName = <T extends { projectId: string | null; stage: string | null }>(row: T) => ({
    ...row, stageName: row.projectId && row.stage ? stageNames[`${row.projectId}:${row.stage}`] ?? null : null,
  });
  const calendarEvents = events.data ?? [];
  const calendar = getDailyCalendarContext(calendarEvents, calendarEvents.flatMap(row => row.invites),
    calendarEvents.flatMap(row => row.participants), userId, date, new Date().toISOString(), eligibility);
  const busyBlocks = buildWorkLogBusyBlocks(calendarEvents, timeOff.data ?? [], userId, date);
  const savedLunch = submission.data?.lunch;
  const lunchBreaks = taskTimeBlocksSchema.parse(savedLunch?.intervals ?? []);
  let fixedLunch = savedLunch?.is_fixed ? lunchBreaks[0] : null;
  if (!submission.data && studio.data.fixed_lunch_start_minute != null && studio.data.fixed_lunch_end_minute != null) {
    fixedLunch = fixedLunchForDate(date, studio.data.fixed_lunch_start_minute, studio.data.fixed_lunch_end_minute);
  }
  return dailyWorkLogSchema.parse({ date, draftScope: `${studioId}:${userId}`, workdayGuide: {
    startMinute: studio.data.workday_guide_start_minute, endMinute: studio.data.workday_guide_end_minute,
  }, canLogInternalWork: access.membership.system_role === "admin", timerSnapshot: logSnapshot.timerSnapshot,
    submittedAt: submission.data?.submitted_at ?? null, fixedLunch, lunchBreaks: savedLunch?.is_fixed ? [] : lunchBreaks,
    rows: uniqueRows.map(withStageName), calendar, busyBlocks });
}

export type DailyWorkLog = NonNullable<Awaited<ReturnType<typeof getDailyWorkLog>>>;

export async function getWorkLogChoices({ date, scope, q, cursor }: { date: string; scope: "personal" | "other" | "timeline"; q: string; cursor: string | null }) {
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const { membership } = access;
  const client = await createClient();
  const pattern = taskChoiceSearchPattern(q);
  const taskSearch = `title.ilike.${JSON.stringify(pattern)},matching_project.not.is.null`;
  const { start, end } = workLogDayBounds(date);
  const groups = scope === "other" ? ["other"]
    : ["assigned", "collaborator", "review", "correction"];
  let groupIndex = 0, offset = 0;
  if (cursor) {
    const [group, offsetText, extra] = cursor.split(":");
    const parsedOffset = Number(offsetText);
    if (extra !== undefined || !groups.includes(group) || !Number.isSafeInteger(parsedOffset) || parsedOffset < 0) throw new Error("Invalid Work Log choice cursor.");
    groupIndex = groups.indexOf(group);
    offset = parsedOffset;
  }
  const page: (Omit<WorkLogRow, "stageName" | "stage"> & { stage: string })[] = [];
  let nextCursor: string | null = null;
  while (groupIndex < groups.length && page.length < TASK_CHOICE_PAGE_SIZE) {
    const group = groups[groupIndex];
    const take = TASK_CHOICE_PAGE_SIZE - page.length;
    if (group === "assigned" || group === "collaborator" || group === "other") {
      const query = client.from("tasks").select("id,title,project_id,stage,project:projects!tasks_project_id_fkey!inner(name),collaborators:task_collaborators(),matching_project:projects!tasks_project_id_fkey()")
        .eq("project.studio_id", membership.studio_id).order("id").range(offset, offset + take);
      if (q) query.ilike("matching_project.name", pattern).or(taskSearch);
      if (group === "assigned") query.eq("assignee_id", membership.authenticatedUserId);
      else if (group === "collaborator") query.eq("collaborators.user_id", membership.authenticatedUserId)
        .not("collaborators", "is", "null")
        .or(`assignee_id.is.null,assignee_id.neq.${membership.authenticatedUserId}`);
      else query.eq("collaborators.user_id", membership.authenticatedUserId).is("collaborators", null)
        .or(`assignee_id.is.null,assignee_id.neq.${membership.authenticatedUserId}`);
      const result = await query;
      if (result.error) throw new Error("Unable to search work-log tasks.", { cause: result.error });
      const rows = result.data ?? [];
      const candidateTasks = rows.slice(0, take);
      const correctionResult = candidateTasks.length ? await loadAllRows((from, to) => client.from("task_corrections")
        .select("task_id,created_at,closed_at,events:task_correction_events(id,created_at,changes)")
        .in("task_id", candidateTasks.map(task => task.id)).lt("created_at", end)
        .or(`closed_at.is.null,closed_at.gte.${start}`).order("id").range(from, to))
        : { data: [], error: null };
      if (correctionResult.error) throw new Error("Unable to check task corrections.", { cause: correctionResult.error });
      const correctedTaskIds = new Set((correctionResult.data ?? [])
        .filter(correction => wasCorrectionAssignedOnDate(correction.events, membership.authenticatedUserId, date))
        .map(correction => correction.task_id));
      const available = rows.length > take;
      page.push(...candidateTasks.filter(task => !correctedTaskIds.has(task.id)).map(task => ({ correction_id: null, internal_activity_type: null,
        activity_kind: "task" as const, task_id: task.id, review_round_id: null, minutes: 0, isParticipating: group !== "other",
        projectId: task.project_id, stage: task.stage, title: task.title, projectName: task.project.name, roundNumber: null })));
      if (available) nextCursor = `${group}:${offset + take}`;
    } else if (group === "review") {
      const query = client.from("task_review_rounds")
        .select("id,task_id,round_number,task:tasks!inner(title,project_id,stage,project:projects!tasks_project_id_fkey!inner(name),matching_project:projects!tasks_project_id_fkey()),reviewers:task_review_round_reviewers!inner(reviewer_id)")
        .eq("task.project.studio_id", membership.studio_id).eq("reviewers.reviewer_id", membership.authenticatedUserId)
        .lt("submitted_at", end).order("id").range(offset, offset + take);
      if (q) query.ilike("task.matching_project.name", pattern).or(taskSearch, { referencedTable: "task" });
      const result = await query;
      if (result.error) throw new Error("Unable to search assigned reviews.", { cause: result.error });
      const rows = result.data ?? [];
      page.push(...rows.slice(0, take).map(round => ({ correction_id: null, internal_activity_type: null,
        activity_kind: "review" as const, task_id: round.task_id, review_round_id: round.id, minutes: 0, isParticipating: true,
        projectId: round.task.project_id, stage: round.task.stage, title: round.task.title,
        projectName: round.task.project.name, roundNumber: round.round_number })));
      if (rows.length > take) nextCursor = `${group}:${offset + take}`;
    } else {
      const query = client.from("task_corrections")
        .select("id,task_id,description,events:task_correction_events(id,created_at,changes),task:tasks!inner(title,project_id,stage,project:projects!tasks_project_id_fkey!inner(name)),matching_task:tasks(id,matching_project:projects!tasks_project_id_fkey())")
        .eq("task.project.studio_id", membership.studio_id).lt("created_at", end).or(`closed_at.is.null,closed_at.gte.${start}`)
        .order("id").range(offset, offset + take);
      if (q) query.ilike("matching_task.matching_project.name", pattern).or(taskSearch, { referencedTable: "matching_task" })
        .or(`description.ilike.${JSON.stringify(pattern)},matching_task.not.is.null`);
      const result = await query;
      if (result.error) throw new Error("Unable to search assigned corrections.", { cause: result.error });
      const rows = result.data ?? [];
      const matched = rows.slice(0, take).filter(correction => wasCorrectionAssignedOnDate(correction.events, membership.authenticatedUserId, date));
      page.push(...matched.map(correction => ({ correction_id: correction.id, internal_activity_type: null,
        activity_kind: "task" as const, task_id: correction.task_id, review_round_id: null, minutes: 0, isParticipating: true,
        projectId: correction.task.project_id, stage: correction.task.stage, title: `${correction.task.title} · ${correction.description}`,
        projectName: correction.task.project.name, roundNumber: null })));
      if (rows.length > take) nextCursor = `correction:${offset + take}`;
    }
    if (nextCursor) break;
    offset = 0;
    groupIndex += 1;
    if (page.length === TASK_CHOICE_PAGE_SIZE && groupIndex < groups.length) nextCursor = `${groups[groupIndex]}:0`;
  }
  const stageNames = await getMyTaskStageNames([...new Set(page.map(row => row.projectId).filter((id): id is string => id !== null))]);
  const choices = page.map(row => ({ ...row, stageName: row.projectId && row.stage ? stageNames[`${row.projectId}:${row.stage}`] ?? null : null }));
  return workLogChoicePageSchema.parse({ choices, hasMore: nextCursor !== null, nextCursor });
}

export async function getWeeklyWorkLog(date: string, now = new Date(), { readOnly = false } = {}) {
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const { membership } = access;
  const { studio_id: studioId, authenticatedUserId: userId } = membership;
  const client = await createClient();
  if (!readOnly) {
    const sync = await client.rpc("sync_review_timer");
    if (sync.error) throw new Error("Unable to synchronize review time.", { cause: sync.error });
    reviewTimerSyncSchema.parse(sync.data);
  }
  const start = startOfMondayWeek(date), through = addCalendarDays(start, 6);
  const [entries, submissions, events] = await Promise.all([
    loadAllRows((from, to) => client.from("work_log_entries").select("internal_activity_type,activity_kind,task_id,review_round_id,minutes,work_date")
      .eq("studio_id", studioId).eq("user_id", userId).gte("work_date", start).lte("work_date", through).order("id").range(from, to)),
    client.from("work_log_days").select("work_date,submitted_at").eq("studio_id", studioId).eq("user_id", userId)
      .gte("work_date", start).lte("work_date", through),
    loadWorkLogCalendar(client, studioId, { from: start, through }, readOnly ? "work" : "all"),
  ]);
  if (entries.error || submissions.error || events.error) throw new Error("Unable to load weekly work log.", { cause: entries.error ?? submissions.error ?? events.error });
  const calendarEvents = readOnly
    ? await suppressMissingWorkCalendarOverrides(client, studioId, events.data ?? [])
    : events.data ?? [];
  const eligibility = await loadWorkLogEligibility(client, membership, start, through, calendarEvents);
  const invites = calendarEvents.flatMap(row => row.invites), participants = calendarEvents.flatMap(row => row.participants);
  const calendarMinutes = new Map(Array.from({ length: 7 }, (_, index) => {
    const day = addCalendarDays(start, index);
    return [day, getDailyCalendarContext(calendarEvents, invites, participants, userId, day, now.toISOString(), eligibility).minutes];
  }));
  return buildWeeklyWorkLog(date, instantToDateOnly(now.toISOString()), entries.data ?? [], submissions.data ?? [], calendarMinutes, eligibility);
}

export async function getWorkLogReminders(now = new Date()) {
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;
  const { membership } = access;
  const client = await createClient();
  const today = instantToDateOnly(now.toISOString());
  const eligibility = await loadWorkLogEligibility(client, membership, null, today);
  const reminderWindow = getWorkLogReminderWindow(today, eligibility.joinedDate);
  const submissions = await loadAllRows((from, to) => client.from("work_log_days").select("work_date,submitted_at")
    .eq("studio_id", membership.studio_id).eq("user_id", membership.authenticatedUserId)
    .gte("work_date", reminderWindow.from).lt("work_date", today).order("work_date").range(from, to));
  if (submissions.error) throw new Error("Unable to load work log reminders.", { cause: submissions.error });
  return { scope: `${membership.studio_id}:${membership.authenticatedUserId}`,
    ...buildWorkLogReminders(today, submissions.data ?? [], eligibility) };
}

export async function getEmployeeWorkStatistics(studioId: string, userId: string) {
  const client = await createClient();
  const today = instantToDateOnly(new Date().toISOString());
  const [rounds, entries, sessions] = await Promise.all([
    loadAllRows((from, to) => client.from("task_review_rounds")
      .select("id,reviewer_id,result,completed_at,reviewers:task_review_round_reviewers(reviewer_id,approved_at),project:projects!inner(studio_id)")
      .eq("project.studio_id", studioId).order("id").range(from, to)),
    loadAllRows((from, to) => client.from("work_log_entries").select("internal_activity_type,activity_kind,task_id,review_round_id,minutes")
      .eq("studio_id", studioId).eq("user_id", userId).lte("work_date", today).order("id").range(from, to)),
    loadAllRows((from, to) => client.from("review_timer_sessions")
      .select("id,work_session_id,user_id,state,elapsed_us,members:review_timer_members(round_id,finished_at)")
      .eq("studio_id", studioId).eq("user_id", userId).order("id").range(from, to)),
  ]);
  if (rounds.error || entries.error || sessions.error) throw new Error("Unable to load employee work statistics.", { cause: rounds.error ?? entries.error ?? sessions.error });
  return { reviewsCompleted: completedReviewCredits(rounds.data ?? []).filter(row => row.userId === userId && instantToDateOnly(row.completedAt) <= today).length,
    reviewSessionsCompleted: completedReviewSessions(sessions.data ?? []).filter(row => instantToDateOnly(row.completedAt) <= today).length,
    ...summarizeLoggedTime(entries.data ?? []) };
}
