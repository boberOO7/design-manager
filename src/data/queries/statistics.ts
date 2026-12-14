import "server-only";

import { taskTimeBlocksSchema } from "@/lib/task-work-timeline";
import { getTranslations } from "next-intl/server";
import { directionName } from "@/lib/work-directions";

import { getActiveStudioAdmin } from "@/data/queries/active-studio-admin";
import { getCanonicalProductivityAttributions } from "@/data/queries/productivity-attributions";
import { createClient } from "@/lib/supabase/server";
import { buildStatistics, statisticsRange, type StatisticsPeriod } from "@/lib/statistics";
import { getKyivDateOnly } from "@/lib/validation/project";
import { buildCrmStatistics } from "@/lib/statistics-crm";
import { buildAttendanceStatistics } from "@/lib/statistics-attendance";
import { getStatisticsWorkday } from "./statistics-workday";
import { buildCalendarStatistics, calendarStatisticsAssignments } from "@/lib/statistics-calendar";
import { buildWorkStatistics, completedReviewCredits, completedReviewSessions } from "@/lib/work-log";

/** Page each independent source, with stable ordering, past PostgREST's 1,000
 * row cap. No per-project/person queries.
 */
export async function readStatisticsPages<T>(page: (offset: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const rows: T[] = [];
  for (let offset = 0; ; offset += 1000) {
    const result = await page(offset);
    if (result.error || !result.data) throw new Error("Unable to load Statistics.", { cause: result.error });
    rows.push(...result.data);
    if (result.data.length < 1000) return rows;
  }
}

function once<T>(load: () => Promise<T>) {
  let value: Promise<T> | undefined;
  return () => {
    if (!value) {
      value = load();
      // A streamed report can reject before React reaches its Suspense boundary.
      // Observe the failure without changing the promise the boundary receives.
      void value.catch(() => {});
    }
    return value;
  };
}

export async function getStatisticsStreams(
  period: StatisticsPeriod,
  today = getKyivDateOnly(),
  now = new Date().toISOString(),
) {
  const admin = await getActiveStudioAdmin();
  if (!admin) return null;
  const client = await createClient();
  const studio = admin.studio_id;
  const workdayMinutes = once(() => getStatisticsWorkday(client, studio, today));
  const sources = {
    projects: once(() => readStatisticsPages(offset => client.from("projects").select("id,name,status,archived_at,started_at,completed_at,include_in_productivity,total_area_m2")
      .eq("studio_id", studio).order("id").range(offset, offset + 999))),
    tasks: once(() => readStatisticsPages(offset => client.from("tasks").select("id,project_id,completed_at,project:projects!inner(studio_id)").eq("project.studio_id", studio)
      .eq("status", "completed").order("id").range(offset, offset + 999))),
    activities: once(() => readStatisticsPages(offset => client.from("project_activity").select("project_id,changes,created_at").eq("studio_id", studio)
      .eq("entity_type", "project").order("created_at").order("id").range(offset, offset + 999))),
    attributions: once(() => getCanonicalProductivityAttributions(studio)),
    leads: once(() => readStatisticsPages(offset => client.from("crm_leads").select("id,created_at,first_contact_date,status,invalid_reason,project_id,source")
      .eq("studio_id", studio).order("id").range(offset, offset + 999))),
    timeOff: once(() => readStatisticsPages(offset => client.from("time_off_requests").select("id,user_id,request_type,start_date,end_date,start_time,end_time,all_day,status")
      .eq("studio_id", studio).eq("status", "approved").order("id").range(offset, offset + 999))),
    events: once(() => readStatisticsPages(offset => client.from("calendar_events").select("id,event_type,starts_at,ends_at,all_day,project_id,organizer_id,assignee_id,cancelled_at,recurrence_rule,series_id,occurrence_start,compensates_time_off_request_id")
      .eq("studio_id", studio).order("id").range(offset, offset + 999))),
    members: once(() => readStatisticsPages(offset => client.from("studio_members").select("user_id,is_active,profile:profiles!studio_members_user_id_fkey(id,full_name,is_active)")
      .eq("studio_id", studio).order("id").range(offset, offset + 999))),
    leadHistory: once(() => readStatisticsPages(offset => client.from("crm_lead_history").select("id,lead_id,event_type,actor_id,previous_status,new_status,created_at")
      .eq("studio_id", studio).order("created_at").order("id").range(offset, offset + 999))),
    invites: once(() => readStatisticsPages(offset => client.from("calendar_event_invites").select("event_id,user_id,status,event:calendar_events!inner(studio_id)")
      .eq("event.studio_id", studio).order("id").range(offset, offset + 999))),
    participants: once(() => readStatisticsPages(offset => client.from("calendar_event_participants").select("event_id,user_id,event:calendar_events!inner(studio_id)")
      .eq("event.studio_id", studio).order("event_id").order("user_id").range(offset, offset + 999))),
    workLog: once(() => readStatisticsPages(offset => client.from("work_log_entries").select("id,user_id,work_date,internal_activity_type,activity_kind,task_id,review_round_id,minutes,time_blocks,task:tasks!work_log_entries_task_id_fkey(id,title,project_id,stage)")
      .eq("studio_id", studio).order("id").range(offset, offset + 999))),
    reviewRounds: once(() => readStatisticsPages(offset => client.from("task_review_rounds")
      .select("id,reviewer_id,completed_at,result,reviewers:task_review_round_reviewers(reviewer_id,approved_at),project:projects!inner(studio_id)")
      .eq("project.studio_id", studio).order("id").range(offset, offset + 999))),
    reviewSessions: once(() => readStatisticsPages(offset => client.from("review_timer_sessions")
      .select("id,work_session_id,user_id,state,elapsed_us,members:review_timer_members(round_id,finished_at)")
      .eq("studio_id", studio).order("id").range(offset, offset + 999))),
  };
  // All-history keeps its shared boundary across every source family. Finite-period
  // pages load only the source families used by their selected report section.
  const range = once(() => period !== "all" ? Promise.resolve(statisticsRange(period, today, null)) :
    Promise.all([sources.projects(), sources.tasks(), sources.activities(), sources.attributions(), sources.leads(), sources.timeOff(), sources.events(), sources.workLog(), sources.reviewRounds(), sources.reviewSessions()]).then(
      ([projects, tasks, activities, attributions, leads, timeOff, events, workLog, reviewRounds, reviewSessions]) => {
        const overview = buildStatistics({ projects, tasks, activities, attributions }, period, today);
        const firstDate = [overview.from, ...leads.map(row => getKyivDateOnly(new Date(row.created_at))),
          ...timeOff.map(row => row.start_date), ...events.map(row => getKyivDateOnly(new Date(row.starts_at))),
          ...workLog.map(row => row.work_date), ...completedReviewCredits(reviewRounds).map(row => getKyivDateOnly(new Date(row.completedAt))),
          ...completedReviewSessions(reviewSessions).map(row => getKyivDateOnly(new Date(row.completedAt)))]
          .filter(date => date <= today).sort()[0];
        return { from: `${firstDate.slice(0, 7)}-01`, through: today };
      }));
  const people = once(() => sources.members().then(rows => rows.map(row => ({ id: row.user_id, name: row.profile?.full_name ?? "", active: row.is_active && !!row.profile?.is_active }))));
  const production = once(() => Promise.all([sources.projects(), range()]).then(([projects, range]) =>
    buildStatistics({ projects, tasks: [], activities: [], attributions: [] }, period, today, range.from)));
  const overview = once(() => Promise.all([sources.projects(), sources.tasks(), sources.activities(), sources.attributions(), range()]).then(([projects, tasks, activities, attributions, range]) =>
    buildStatistics({ projects, tasks, activities, attributions }, period, today, range.from)));
  const work = once(async () => {
    const [workLog, reviewRounds, team, periodRange, projects, reviewSessions] = await Promise.all([
      sources.workLog(), sources.reviewRounds(), people(), range(), sources.projects(), sources.reviewSessions(),
    ]);
    const stages = projects.length ? await readStatisticsPages(offset => client.from("project_task_stage_columns")
      .select("project_id,stage,display_name,direction_id,direction:project_work_directions(name,kind)")
      .in("project_id", projects.map(project => project.id)).order("project_id").order("stage").range(offset, offset + 999)) : [];
    const stageByKey = new Map(stages.map(stage => [`${stage.project_id}:${stage.stage}`, stage]));
    const names = new Map(projects.map(project => [project.id, project.name]));
    const labels = stages.length ? await Promise.all([getTranslations("TaskStages"), getTranslations("ProjectWorkspace.directions")]) : null;
    const taskContexts = [...new Map(workLog.flatMap(row => row.task?.title ? [[row.task.id, row.task] as const] : [])).values()].map(task => {
      const stage = stageByKey.get(`${task.project_id}:${task.stage}`);
      return { ...task, projectName: names.get(task.project_id) ?? null,
        stageName: stage?.display_name ?? (labels && !task.stage.startsWith("custom_") ? labels[0](task.stage) : task.stage),
        directionId: stage?.direction_id ?? null,
        directionName: stage?.direction && labels ? directionName(stage.direction, labels[1]) : null };
    });
    return buildWorkStatistics(workLog.map(row => ({ ...row, time_blocks: taskTimeBlocksSchema.parse(row.time_blocks ?? []), project_id: row.task?.project_id ?? null })), reviewRounds, team, periodRange, projects, reviewSessions, taskContexts);
  });
  const leads = once(() => Promise.all([sources.leads(), sources.activities(), range(), sources.tasks(), sources.leadHistory()]).then(([leads, activities, range, tasks, leadHistory]) =>
    buildCrmStatistics(leads, activities, range, today, tasks, leadHistory)));
  const attendance = once(async () => {
    const [timeOff, events, team, periodRange, workday] = await Promise.all([
      sources.timeOff(), sources.events(), people(), range(), workdayMinutes(),
    ]);
    return buildAttendanceStatistics(timeOff, events, team, periodRange, now, workday);
  });
  const calendar = once(() => Promise.all([sources.events(), sources.projects(), range(), people(), sources.invites(), sources.participants()]).then(([events, projects, range, team, invites, participants]) =>
    buildCalendarStatistics(events, projects, range, now, { members: team, assignments: calendarStatisticsAssignments(events, invites, participants) })));
  // Data sources and derived reports begin when a consumer reads them. Each
  // memoized promise is shared across report streams that use the same source.
  return {
    period, today,
    get range() { return range(); },
    get production() { return production(); },
    get overview() { return overview(); },
    get work() { return work(); },
    get leads() { return leads(); },
    get attendance() { return attendance(); },
    get calendar() { return calendar(); },
  };
}

export type StatisticsStreams = NonNullable<Awaited<ReturnType<typeof getStatisticsStreams>>>;

export async function getStatistics(period: StatisticsPeriod, today = getKyivDateOnly(), now = new Date().toISOString()) {
  const streams = await getStatisticsStreams(period, today, now);
  if (!streams) return null;
  const [overview, work, leads, attendance, calendar] = await Promise.all([streams.overview, streams.work, streams.leads, streams.attendance, streams.calendar]);
  return { ...overview, work, leads, attendance, calendar };
}

export type StatisticsPageReport = NonNullable<Awaited<ReturnType<typeof getStatistics>>>;
