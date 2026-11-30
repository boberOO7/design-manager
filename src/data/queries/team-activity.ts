import "server-only";
import { getStudioDayOffDates } from "@/lib/studio-days-off";
import { getActiveStudioAdmin } from "./active-studio-admin";
import { loadAllRows } from "./all-rows";
import { getStatisticsWorkday } from "./statistics-workday";
import { suppressMissingWorkCalendarOverrides } from "./work-calendar-overrides";
import { createClient } from "@/lib/supabase/server";
import { getKyivDateOnly } from "@/lib/validation/project";
import { addCalendarDays, instantToDateOnly, zonedWallTimeToIso } from "@/lib/calendar";
import { activityMonthBounds, buildTeamActivity, teamActivityMonthSchema } from "@/lib/team-activity";

export async function getTeamActivity(month: string, today = getKyivDateOnly(), options: {
  workdayMinutes?: number;
  excludeInterviews?: boolean;
} = {}) {
  teamActivityMonthSchema.parse(month);
  const admin = await getActiveStudioAdmin();
  if (!admin) return null;
  const client = await createClient();
  const studio = admin.studio_id;
  const { from, until } = activityMonthBounds(month);
  const calendarStart = zonedWallTimeToIso(`${from}T00:00`);
  const calendarEnd = zonedWallTimeToIso(`${until}T00:00`);
  const [entries, submissions, people, timers, workdayMinutes, timeOff, daysOff, events] = await Promise.all([
    loadAllRows((first, last) => client.from("work_log_entries")
      .select("id,user_id,work_date,activity_kind,internal_activity_type,minutes,review_round_id,task:tasks!work_log_entries_task_id_fkey(id,title,project_id,project:projects!tasks_project_id_fkey(id,name))")
      .eq("studio_id", studio).gte("work_date", from).lt("work_date", until).order("id").range(first, last)),
    loadAllRows((first, last) => client.from("work_log_days").select("user_id,work_date")
      .eq("studio_id", studio).gte("work_date", from).lt("work_date", until).order("user_id").order("work_date").range(first, last)),
    loadAllRows((first, last) => client.from("studio_members").select("user_id,is_active,joined_at,profile:profiles!studio_members_user_id_fkey(full_name,is_active,avatar_url)")
      .eq("studio_id", studio).order("id").range(first, last)),
    loadAllRows((first, last) => client.from("review_timer_sessions")
      .select("id,work_session_id,user_id,state,started_at,paused_at,members:review_timer_members(round_id,finished_at,round:task_review_rounds!review_timer_members_round_id_fkey(task:tasks!task_review_rounds_task_id_fkey(id,title,project_id,project:projects!tasks_project_id_fkey(id,name))))")
      .eq("studio_id", studio).lt("started_at", zonedWallTimeToIso(`${until}T00:00`))
      .or(`paused_at.gte.${zonedWallTimeToIso(`${from}T00:00`)},paused_at.is.null`).order("started_at").order("id").range(first, last)),
    options.workdayMinutes === undefined
      ? getStatisticsWorkday(client, studio, today)
      : Promise.resolve(options.workdayMinutes),
    loadAllRows((first, last) => client.from("time_off_requests").select("id,user_id,request_type,start_date,end_date,all_day,start_time,end_time")
      .eq("studio_id", studio).eq("status", "approved").is("cancelled_at", null)
      .lt("start_date", until).gte("end_date", from).order("id").range(first, last)),
    loadAllRows((first, last) => client.from("studio_days_off").select("date,end_date")
      .eq("studio_id", studio).lt("date", until)
      .or(`end_date.gte.${from},and(end_date.is.null,date.gte.${from})`).order("date").range(first, last)),
    // Recurrence templates and moved/cancelled overrides must be loaded together.
    loadAllRows((first, last) => {
      let query = client.from("calendar_events")
        .select("id,title,event_type,starts_at,ends_at,all_day,project_id,organizer_id,assignee_id,cancelled_at,recurrence_rule,series_id,occurrence_start,compensates_time_off_request_id,project:projects!calendar_events_project_id_fkey(id,name),invites:calendar_event_invites(event_id,user_id,status),participants:calendar_event_participants(event_id,user_id)")
        .eq("studio_id", studio);
      if (options.excludeInterviews) {
        query = query.neq("event_type", "interview").is("recruiting_cycle_id", null).or([
          "and(series_id.is.null,recurrence_rule.not.is.null)",
          `and(series_id.is.null,recurrence_rule.is.null,starts_at.lt.${calendarEnd},ends_at.gt.${calendarStart})`,
          `and(series_id.is.null,recurrence_rule.is.null,starts_at.gte.${calendarStart},starts_at.lt.${calendarEnd})`,
          `and(series_id.not.is.null,occurrence_start.gte.${calendarStart},occurrence_start.lt.${calendarEnd})`,
          `and(series_id.not.is.null,starts_at.lt.${calendarEnd},ends_at.gt.${calendarStart})`,
        ].join(","));
      }
      return query.order("id").range(first, last);
    }),
  ]);
  for (const result of [entries, submissions, people, timers, timeOff, daysOff, events]) {
    if (result.error || !result.data) throw new Error("Unable to load team activity.", { cause: result.error });
  }
  const workEvents = options.excludeInterviews
    ? await suppressMissingWorkCalendarOverrides(client, studio, events.data ?? [])
    : events.data ?? [];
  return buildTeamActivity({ month, today, workdayMinutes, entries: entries.data ?? [], submissions: submissions.data ?? [], timers: timers.data ?? [],
    people: (people.data ?? []).map(row => ({ id: row.user_id, name: row.profile?.full_name ?? "", active: row.is_active && !!row.profile?.is_active,
      avatarUrl: row.profile?.avatar_url ?? null, joinedDate: row.joined_at ? instantToDateOnly(row.joined_at) : null })),
    events: workEvents, timeOff: timeOff.data ?? [], studioDaysOff: getStudioDayOffDates(daysOff.data ?? [], { start: from, end: addCalendarDays(until, -1) }) });
}
