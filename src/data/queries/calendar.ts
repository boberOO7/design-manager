import "server-only";
import { queryActiveCalendarMembers } from "@/data/queries/calendar-members";
import { STUDIO_DAY_OFF_COLUMNS, studioDayOffItem } from "@/lib/studio-days-off";

import { taskBlockMinutes, taskBlocksMinutes, taskTimeBlocksSchema } from "@/lib/task-work-timeline";
import { getCalendarTasks } from "./calendar-tasks";
import { loadAllRows } from "./all-rows";

import { getActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { getInclusiveAllDayEndDate } from "@/lib/calendar-event-form";
import { addCalendarDays, deduplicateCalendarItems, instantToDateOnly, normalizeCalendarTimeFormat, normalizeCalendarTimeZone, normalizeCoworkerTimeOff, normalizePrivateTimeOff, zonedWallTimeToIso } from "@/lib/calendar";
import { buildCalendarSystemEvents, normalizePayrollCalendar } from "@/lib/calendar-system-events";
import { occurrenceBounds, parseRecurrenceRule, recurrenceDates } from "@/lib/calendar-recurrence";
import { CRM_INACTIVE_FOLLOW_UP_LEAD_STATUS } from "@/lib/crm";
import { createClient } from "@/lib/supabase/server";
import { getActiveTaskDeadline } from "@/lib/task-deadlines";
import { getDayOffCompensation } from "@/lib/time-off-compensation";
import { normalizeMeetingMode, type CalendarDataStreams, type CalendarCompensableDayOff, type CalendarItem, type CalendarPageData, type CalendarPerson, type CalendarProject, type TimeOffRequestType, type TimeOffStatus } from "@/types/calendar";

type CalendarQueryInput = { start: string; end: string };

export async function getCalendarWorkItems(studioId: string, { start, end }: CalendarQueryInput): Promise<CalendarItem[]> {
  const supabase = await createClient();
  const rangeStartInstant = zonedWallTimeToIso(`${addCalendarDays(start, -2)}T00:00`);
  const rangeEndExclusive = zonedWallTimeToIso(`${addCalendarDays(end, 3)}T00:00`);
  const [loggedWorkResult, plannedWorkResult] = await Promise.all([
    loadAllRows((from, to) => supabase.from("work_log_entries")
      .select("id,user_id,work_date,activity_kind,minutes,time_blocks,task_id,task:tasks!work_log_entries_task_id_fkey!inner(id,title,project_id,project:projects!tasks_project_id_fkey!inner(name))")
      .eq("studio_id", studioId).in("activity_kind", ["task", "review"])
      .gte("work_date", addCalendarDays(start, -2)).lte("work_date", addCalendarDays(end, 2)).order("work_date").order("id").range(from, to)),
    loadAllRows((from, to) => supabase.from("task_plan_slots")
      .select("id,user_id,starts_at,ends_at,task_id,task:tasks!inner(title,project_id,project:projects!tasks_project_id_fkey!inner(name))")
      .eq("studio_id", studioId).lt("starts_at", rangeEndExclusive).gt("ends_at", rangeStartInstant)
      .order("starts_at").order("id").range(from, to)),
  ]);
  if (loggedWorkResult.error || plannedWorkResult.error) throw new Error("Unable to load Calendar work items.", { cause: loggedWorkResult.error ?? plannedWorkResult.error });

  const items: CalendarItem[] = [];
  for (const entry of loggedWorkResult.data ?? []) {
    if ((entry.activity_kind !== "task" && entry.activity_kind !== "review") || !entry.task_id) continue;
    const blocks = taskTimeBlocksSchema.parse(entry.time_blocks ?? []);
    const base = {
      source: "work_log_entry" as const, id: entry.id, title: entry.task.title,
      projectId: entry.task.project_id, personIds: [entry.user_id],
      activityKind: entry.activity_kind === "task" ? "task" as const : "review" as const, taskId: entry.task_id,
      projectName: entry.task.project.name, userId: entry.user_id,
    };
    const unscheduled = entry.minutes - taskBlocksMinutes(blocks);
    if (unscheduled > 0) items.push({
      ...base, key: `work_log_entry:${entry.id}`, allDay: true, minutes: unscheduled,
      startDate: entry.work_date, endDate: entry.work_date,
    });
    for (const block of blocks) items.push({
      ...base, ...block, key: `work_log_entry:${entry.id}:${block.startsAt}`, allDay: false, minutes: taskBlockMinutes(block),
      startDate: instantToDateOnly(block.startsAt), endDate: instantToDateOnly(new Date(Date.parse(block.endsAt) - 1).toISOString()),
    });
  }
  for (const slot of plannedWorkResult.data ?? []) {
    const block = { startsAt: new Date(slot.starts_at).toISOString(), endsAt: new Date(slot.ends_at).toISOString() };
    items.push({
      ...block, source: "task_plan_slot", key: `task_plan_slot:${slot.id}`, id: slot.id, allDay: false,
      title: slot.task.title, taskId: slot.task_id, projectId: slot.task.project_id, projectName: slot.task.project.name,
      userId: slot.user_id, personIds: [slot.user_id], minutes: taskBlockMinutes(block), startDate: instantToDateOnly(slot.starts_at),
      endDate: instantToDateOnly(new Date(Date.parse(slot.ends_at) - 1).toISOString()),
    });
  }
  return items;
}

export async function getCalendarStreams({ start, end }: CalendarQueryInput): Promise<CalendarDataStreams | null> {
  const membership = await getActiveStudioMembership();
  if (!membership) return null;

  const supabase = await createClient();
  const isAdmin = membership.system_role === "admin";
  const rangeStartInstant = zonedWallTimeToIso(`${addCalendarDays(start, -2)}T00:00`);
  const rangeEndExclusive = zonedWallTimeToIso(`${addCalendarDays(end, 3)}T00:00`);

  const projectsPromise = supabase
    .from("projects")
    .select("id, name, project_code, client_name, status, city, country_code")
    .eq("studio_id", membership.studio_id)
    .neq("status", "archived")
    .is("archived_at", null)
    .order("name");

  const projectDeadlinesPromise = supabase
    .from("projects")
    .select("id, name, client_name, status, due_date, members:project_members(user_id, is_active)")
    .eq("studio_id", membership.studio_id)
    .not("due_date", "is", null)
    .gte("due_date", start)
    .lte("due_date", end)
    .neq("status", "archived")
    .order("due_date");

  const taskDeadlinesPromise = getCalendarTasks(supabase, membership.studio_id, { start, end });

  const eventsPromise = supabase
    .from("calendar_events")
    .select("id, project_id, title, description, event_type, starts_at, ends_at, all_day, location, meeting_url, meeting_mode, organizer_id, assignee_id, recruiting_cycle_id, cycle:crm_recruiting_cycles!calendar_events_recruiting_cycle_studio_fkey(candidate_id), recurrence_rule, series_id, occurrence_start, cancelled_at, compensates_time_off_request_id, project:projects!calendar_events_project_id_fkey(id, name), organizer:profiles!calendar_events_organizer_id_fkey(id, full_name, job_title, avatar_url), assignee:profiles!calendar_events_assignee_id_fkey(id, full_name, job_title, avatar_url), invitees:calendar_event_invites(id, user_id, status, profile:profiles!calendar_event_invites_user_id_fkey(id, full_name, job_title, avatar_url)), participants:calendar_event_participants(user_id, profile:profiles!calendar_event_participants_user_id_fkey(id, full_name, job_title, avatar_url))")
    .eq("studio_id", membership.studio_id)
    .or(`and(series_id.is.null,cancelled_at.is.null,recurrence_rule.not.is.null),and(series_id.is.null,cancelled_at.is.null,recurrence_rule.is.null,starts_at.lt.${rangeEndExclusive},ends_at.gt.${rangeStartInstant}),and(series_id.not.is.null,occurrence_start.gte.${rangeStartInstant},occurrence_start.lt.${rangeEndExclusive})`)
    .order("starts_at");

  const leadFollowUpsPromise = isAdmin
    ? supabase
      .from("crm_leads")
      .select("id, client_name, next_contact_at, responsible_admin_id")
      .eq("studio_id", membership.studio_id)
      .neq("status", CRM_INACTIVE_FOLLOW_UP_LEAD_STATUS)
      .not("next_contact_at", "is", null)
      .gte("next_contact_at", rangeStartInstant)
      .lt("next_contact_at", rangeEndExclusive)
      .order("next_contact_at")
    : Promise.resolve({ data: [], error: null });

  const candidateInterviewsPromise = isAdmin
    ? supabase.from("crm_recruiting_cycles")
      .select("id, interview_at, outcome, candidate:crm_candidates!inner(id, full_name, responsible_admin_id), events:calendar_events!calendar_events_recruiting_cycle_studio_fkey(id, cancelled_at)")
      .eq("studio_id", membership.studio_id)
      .or(`outcome.is.null,and(interview_at.gte.${rangeStartInstant},interview_at.lt.${rangeEndExclusive})`)
      .order("started_at", { ascending: false })
    : Promise.resolve({ data: [], error: null });

  const timeOffPromise = supabase
    .from("time_off_requests")
    .select("id, user_id, request_type, start_date, end_date, start_time, end_time, all_day, private_note, status, reviewed_by, reviewed_at, subject:profiles!time_off_requests_user_id_fkey!inner(full_name)")
    .eq("studio_id", membership.studio_id)
    .lte("start_date", end)
    .gte("end_date", start)
    .order("start_date");

  const peoplePromise = supabase
    .from("studio_members")
    .select("system_role, profile:profiles!studio_members_user_id_fkey!inner(id, full_name, job_title, avatar_url, assignments:project_members(project_id, is_active))")
    .eq("studio_id", membership.studio_id)
    .eq("is_active", true);

  const systemMembersPromise = queryActiveCalendarMembers(supabase, membership.studio_id);

  const payrollPromise = isAdmin
    ? supabase.from("finance_payroll_calendar").select("*").eq("studio_id", membership.studio_id).gte("payment_date", start).lte("payment_date", end)
    : Promise.resolve({ data: [], error: null });

  const studioDaysOffPromise = supabase
    .from("studio_days_off")
    .select(STUDIO_DAY_OFF_COLUMNS)
    .eq("studio_id", membership.studio_id)
    .order("date");

  const coworkerPromise = isAdmin
    ? Promise.resolve({ data: [], error: null })
    : supabase.rpc("get_calendar_coworker_availability", {
      target_studio_id: membership.studio_id,
      range_start: start,
      range_end: end,
    });
  const ownApprovedDayOffsPromise = supabase.from("time_off_requests").select("id, start_date, end_date, start_time, end_time, all_day").eq("studio_id", membership.studio_id).eq("user_id", membership.authenticatedUserId).eq("request_type", "day_off").eq("status", "approved");
  const calendarPreferencePromise = supabase.auth.getUser();

  const projects = Promise.resolve(projectsPromise).then((result): CalendarProject[] => {
    if (result.error) throw new Error("Unable to load Calendar projects.", { cause: result.error });
    return result.data ?? [];
  });
  const people = Promise.resolve(peoplePromise).then((result): CalendarPerson[] => {
    if (result.error) throw new Error("Unable to load Calendar people.", { cause: result.error });
    return (result.data ?? []).map((membershipRow) => ({
      id: membershipRow.profile.id,
      full_name: membershipRow.profile.full_name,
      job_title: membershipRow.profile.job_title,
      avatar_url: membershipRow.profile.avatar_url,
      projectIds: membershipRow.profile.assignments.filter((assignment) => assignment.is_active).map((assignment) => assignment.project_id),
      systemRole: membershipRow.system_role === "admin" ? ("admin" as const) : ("employee" as const),
    })).sort((a, b) => a.full_name.localeCompare(b.full_name));
  });
  const preferences = calendarPreferencePromise.then((result) => {
    if (result.error) throw new Error("Unable to load Calendar preferences.", { cause: result.error });
    return {
      timeFormat: normalizeCalendarTimeFormat(result.data.user?.user_metadata.calendar_time_format),
      timeZone: normalizeCalendarTimeZone(result.data.user?.user_metadata.calendar_time_zone),
    };
  });
  const data = (async () => {
    const [projectDeadlinesResult, taskDeadlinesResult, eventsResult, leadFollowUpsResult, timeOffResult, systemMembersResult, studioDaysOffResult, coworkerResult, ownApprovedDayOffsResult, calendarPreferenceResult, payrollResult, candidateInterviewsResult] = await Promise.all([
      projectDeadlinesPromise,
      taskDeadlinesPromise,
      eventsPromise,
      leadFollowUpsPromise,
      timeOffPromise,
      systemMembersPromise,
      studioDaysOffPromise,
      coworkerPromise,
      ownApprovedDayOffsPromise,
      calendarPreferencePromise,
      payrollPromise,
      candidateInterviewsPromise,
    ]);

    const errors = [candidateInterviewsResult.error, projectDeadlinesResult.error, taskDeadlinesResult.error, eventsResult.error, leadFollowUpsResult.error, timeOffResult.error, systemMembersResult.error, studioDaysOffResult.error, coworkerResult.error, ownApprovedDayOffsResult.error, calendarPreferenceResult.error, payrollResult.error].filter(Boolean);
    if (errors.length > 0) {
      console.error("Unable to load Calendar data", errors);
      throw new Error("Unable to load Calendar data.");
    }

    const reviewRequestIds = isAdmin ? (timeOffResult.data ?? []).map((request) => request.id) : [];
    const reviewNotesPromise = reviewRequestIds.length
      ? supabase.from("time_off_request_reviews").select("request_id, note").in("request_id", reviewRequestIds)
      : Promise.resolve({ data: [], error: null });
    const detailDayOffs = (timeOffResult.data ?? []).filter((request) => request.request_type === "day_off" && request.status === "approved");
    const linkedRequestIds = (eventsResult.data ?? []).map((event) => event.compensates_time_off_request_id).filter((id): id is string => id !== null);
    // Reuse the native promise: awaiting a Supabase query builder twice executes it twice.
    const linkedDayOffsPromise = Promise.resolve(linkedRequestIds.length ? supabase.from("time_off_requests").select("id, start_date, end_date, start_time, end_time, all_day").in("id", linkedRequestIds).eq("request_type", "day_off").eq("status", "approved") : { data: [], error: null });
    const compensationEventsPromise = linkedDayOffsPromise.then(async (linkedDayOffsResult) => {
      if (linkedDayOffsResult.error) throw new Error("Unable to load linked day-off details.");
      const compensationRequestIds = [...new Set([...detailDayOffs, ...(ownApprovedDayOffsResult.data ?? []), ...(linkedDayOffsResult.data ?? [])].map((request) => request.id))];
      return compensationRequestIds.length ? await supabase.from("calendar_events").select("id, starts_at, ends_at, all_day, cancelled_at, compensates_time_off_request_id").eq("studio_id", membership.studio_id).eq("event_type", "work_makeup").in("compensates_time_off_request_id", compensationRequestIds) : { data: [], error: null };
    });
    const [reviewNotesResult, linkedDayOffsResult, compensationEventsResult] = await Promise.all([reviewNotesPromise, linkedDayOffsPromise, compensationEventsPromise]);
    if (reviewNotesResult.error) throw new Error("Unable to load private time-off review notes.");
    if (compensationEventsResult.error) throw new Error("Unable to load day-off compensation.");
    const reviewNoteByRequestId = new Map((reviewNotesResult.data ?? []).map((review) => [review.request_id, review.note]));
    const compensationFor = (request: { id: string; start_date: string; end_date: string; start_time: string | null; end_time: string | null; all_day: boolean }) => getDayOffCompensation({ id: request.id, startDate: request.start_date, endDate: request.end_date, startTime: request.start_time, endTime: request.end_time, allDay: request.all_day }, (compensationEventsResult.data ?? []).filter((event) => event.compensates_time_off_request_id === request.id).map((event) => ({ id: event.id, startsAt: event.starts_at, endsAt: event.ends_at, allDay: event.all_day, cancelledAt: event.cancelled_at, compensatesTimeOffRequestId: event.compensates_time_off_request_id })));
    const compensableDayOffs: CalendarCompensableDayOff[] = (ownApprovedDayOffsResult.data ?? []).map((request) => ({ id: request.id, startDate: request.start_date, endDate: request.end_date, startTime: request.start_time, endTime: request.end_time, allDay: request.all_day, remainingMinutes: compensationFor(request).remainingMinutes })).filter((request) => request.remainingMinutes > 0);
    const linkedDayOffById = new Map((linkedDayOffsResult.data ?? []).map((request) => [request.id, { id: request.id, startDate: request.start_date, endDate: request.end_date, startTime: request.start_time, endTime: request.end_time, allDay: request.all_day, remainingMinutes: compensationFor(request).remainingMinutes }]));
    const items: CalendarItem[] = [];

    items.push(...buildCalendarSystemEvents((systemMembersResult.data ?? []).map((member) => ({
      membershipId: member.id, userId: member.user_id, fullName: member.profile.full_name,
      avatarUrl: member.profile.avatar_url, birthDate: member.profile.birth_date, joinedAt: member.joined_at,
    })), start, end));
    items.push(...normalizePayrollCalendar(payrollResult.data ?? []));

    for (const dayOff of studioDaysOffResult.data ?? []) {
      items.push(studioDayOffItem(dayOff));
    }

    for (const project of projectDeadlinesResult.data ?? []) {
      if (!project.due_date) continue;
      items.push({
        source: "project_deadline", key: `project_deadline:${project.id}`, id: project.id,
        title: project.name, startDate: project.due_date, endDate: project.due_date, allDay: true,
        projectId: project.id, personIds: project.members.filter((member) => member.is_active).map((member) => member.user_id),
        project: { id: project.id, name: project.name, clientName: project.client_name, status: project.status },
      });
    }

    for (const task of taskDeadlinesResult.data ?? []) {
      const deadline = getActiveTaskDeadline({ status: task.status, deadlines: task.deadlines ?? [] });
      if (!deadline || deadline.due_date < start || deadline.due_date > end || !task.assignee_id) continue;
      items.push({
        source: "task_deadline", key: `task_deadline:${task.id}`, id: task.id,
        title: task.title, startDate: deadline.due_date, endDate: deadline.due_date, allDay: true,
        projectId: task.project_id, personIds: [task.assignee_id],
        task: {
          id: task.id, projectId: task.project_id, projectName: task.project.name,
          description: task.description, status: task.status, priority: task.priority,
          assigneeId: task.assignee_id, assigneeName: task.assignee.full_name,
        },
      });
    }


    for (const lead of leadFollowUpsResult.data ?? []) {
      if (!lead.next_contact_at) continue;
      items.push({
        source: "crm_follow_up", key: `crm_follow_up:${lead.id}`, id: lead.id,
        title: lead.client_name, startDate: instantToDateOnly(lead.next_contact_at), endDate: instantToDateOnly(lead.next_contact_at), allDay: false,
        startsAt: lead.next_contact_at, endsAt: new Date(new Date(lead.next_contact_at).getTime() + 30 * 60_000).toISOString(),
        projectId: null, personIds: lead.responsible_admin_id ? [lead.responsible_admin_id] : [], responsibleAdminId: lead.responsible_admin_id,
      });
    }

    for (const cycle of candidateInterviewsResult.data ?? []) {
      if (!cycle.interview_at || Date.parse(cycle.interview_at) < Date.parse(rangeStartInstant) || Date.parse(cycle.interview_at) >= Date.parse(rangeEndExclusive)
        || cycle.events.some((event) => !event.cancelled_at)) continue;
      items.push({
        source: "crm_interview", key: `crm_interview:${cycle.id}`, id: cycle.id,
        title: cycle.candidate.full_name, candidateId: cycle.candidate.id,
        startDate: instantToDateOnly(cycle.interview_at), endDate: instantToDateOnly(cycle.interview_at), allDay: false,
        startsAt: cycle.interview_at, endsAt: cycle.interview_at,
        projectId: null, personIds: cycle.candidate.responsible_admin_id ? [cycle.candidate.responsible_admin_id] : [],
        responsibleAdminId: cycle.candidate.responsible_admin_id,
      });
    }

    const events = eventsResult.data ?? [];
    const overrides = new Map(events.filter((event) => event.series_id && event.occurrence_start).map((event) => [`${event.series_id}:${event.occurrence_start}`, event]));
    for (const event of events) {
      if (event.series_id) continue;
      const invitees = event.invitees.map((invite) => ({ ...invite.profile, projectIds: [], inviteId: invite.id, status: invite.status }));
      const participants = event.participants.map((participant) => ({ ...participant.profile, projectIds: [] }));
      const personIds = [...invitees.map((invitee) => invitee.id), ...participants.map((participant) => participant.id), event.organizer_id, ...(event.assignee_id ? [event.assignee_id] : [])];
      const baseItem: Extract<CalendarItem, { source: "calendar_event" }> = {
        source: "calendar_event", key: `calendar_event:${event.id}`, id: event.id,
        title: event.title, startDate: instantToDateOnly(event.starts_at), endDate: event.all_day ? getInclusiveAllDayEndDate(event.ends_at) : instantToDateOnly(event.ends_at),
        allDay: event.all_day, projectId: event.project_id, personIds: [...new Set(personIds)],
        recruitingCycleId: event.recruiting_cycle_id, candidateId: event.cycle?.candidate_id ?? null, eventType: event.event_type, startsAt: event.starts_at, endsAt: event.ends_at,
        description: event.description, location: event.location, meetingUrl: event.meeting_url, meetingMode: normalizeMeetingMode(event.meeting_mode),
        recurrenceRule: parseRecurrenceRule(event.recurrence_rule), seriesId: null, occurrenceStart: null,
        compensatesTimeOffRequestId: event.compensates_time_off_request_id, compensationDayOff: event.compensates_time_off_request_id ? linkedDayOffById.get(event.compensates_time_off_request_id) ?? null : null,
        assigneeId: event.assignee_id, assignee: event.assignee ? { ...event.assignee, projectIds: [] } : null,
        project: event.project, organizer: { ...event.organizer, projectIds: [] }, invitees, participants,
      };
      const rule = baseItem.recurrenceRule;
      if (!rule) { items.push(baseItem); continue; }
      for (const occurrenceDate of recurrenceDates(event.all_day ? baseItem.startDate : instantToDateOnly(event.starts_at, rule.timeZone ?? "Europe/Kyiv"), addCalendarDays(start, -2), addCalendarDays(end, 2), rule)) {
        const bounds = occurrenceBounds(event.starts_at, event.ends_at, event.all_day, occurrenceDate, rule.timeZone);
        const originalStart = bounds.startsAt; const override = overrides.get(`${event.id}:${originalStart}`);
        if (override?.cancelled_at) continue;
        if (override) {
          const overrideInvitees = override.invitees.map((invite) => ({ ...invite.profile, projectIds: [], inviteId: invite.id, status: invite.status }));
          const overrideParticipants = override.participants.map((participant) => ({ ...participant.profile, projectIds: [] }));
          items.push({ ...baseItem, key: `calendar_event:${override.id}`, id: override.id, title: override.title, recruitingCycleId: override.recruiting_cycle_id, candidateId: override.cycle?.candidate_id ?? null, startsAt: override.starts_at, endsAt: override.ends_at, startDate: instantToDateOnly(override.starts_at), endDate: override.all_day ? getInclusiveAllDayEndDate(override.ends_at) : instantToDateOnly(override.ends_at), allDay: override.all_day, description: override.description, location: override.location, meetingUrl: override.meeting_url, meetingMode: normalizeMeetingMode(override.meeting_mode), recurrenceRule: null, seriesId: event.id, occurrenceStart: originalStart, compensatesTimeOffRequestId: override.compensates_time_off_request_id, compensationDayOff: override.compensates_time_off_request_id ? linkedDayOffById.get(override.compensates_time_off_request_id) ?? null : null, assigneeId: override.assignee_id, assignee: override.assignee ? { ...override.assignee, projectIds: [] } : null, invitees: overrideInvitees, participants: overrideParticipants, personIds: [...new Set([...overrideInvitees.map((invitee) => invitee.id), ...overrideParticipants.map((participant) => participant.id), override.organizer_id, ...(override.assignee_id ? [override.assignee_id] : [])])] });
        } else items.push({ ...baseItem, key: `calendar_event:${event.id}:${originalStart}`, id: event.id, startsAt: bounds.startsAt, endsAt: bounds.endsAt, startDate: instantToDateOnly(bounds.startsAt), endDate: event.all_day ? getInclusiveAllDayEndDate(bounds.endsAt) : instantToDateOnly(bounds.endsAt), seriesId: event.id, occurrenceStart: originalStart });
      }
    }

    for (const request of timeOffResult.data ?? []) {
      const item = normalizePrivateTimeOff({
        id: request.id, userId: request.user_id, employeeName: request.subject.full_name,
        requestType: request.request_type as TimeOffRequestType, status: request.status as TimeOffStatus,
        startDate: request.start_date, endDate: request.end_date, startTime: request.start_time,
        endTime: request.end_time, allDay: request.all_day, privateNote: request.private_note,
        reviewNote: reviewNoteByRequestId.get(request.id) ?? null, reviewedBy: request.reviewed_by, reviewedAt: request.reviewed_at,
        currentUserId: membership.authenticatedUserId,
      });
      if (item) items.push({ ...item, compensation: request.request_type === "day_off" && request.status === "approved" ? compensationFor(request) : null });
    }

    for (const availability of coworkerResult.data ?? []) {
      const item = normalizeCoworkerTimeOff({
        id: availability.id, userId: availability.user_id, employeeName: availability.employee_name,
        startDate: availability.start_date, endDate: availability.end_date, startTime: availability.start_time,
        endTime: availability.end_time, allDay: availability.all_day, status: "approved",
      });
      if (item) items.push(item);
    }

    return {
      items: deduplicateCalendarItems(items),
      currentUserId: membership.authenticatedUserId, isAdmin, vacationVisibleToEmployees: membership.vacationVisibleToEmployees,
      pendingCount: isAdmin ? items.filter((item) => item.source === "time_off_request_admin" && item.status === "pending").length : 0,
      rangeStart: start, rangeEnd: end,
      today: instantToDateOnly(new Date().toISOString()),
      compensableDayOffs,
      interviewCandidates: (candidateInterviewsResult.data ?? []).filter((cycle) => !cycle.outcome).map((cycle) => ({ id: cycle.id, eventId: cycle.events.find((event) => !event.cancelled_at)?.id ?? null, candidate: { id: cycle.candidate.id, full_name: cycle.candidate.full_name } })),
      timeFormat: normalizeCalendarTimeFormat(calendarPreferenceResult.data.user?.user_metadata.calendar_time_format),
      timeZone: normalizeCalendarTimeZone(calendarPreferenceResult.data.user?.user_metadata.calendar_time_zone),
    };
  })();
  // Streams can reject before their Suspense consumers attach; preserve the error.
  for (const stream of [data, projects, people, preferences]) void stream.catch(() => {});
  return { data, projects, people, preferences };
}

export async function getCalendarData(range: CalendarQueryInput): Promise<CalendarPageData | null> {
  const streams = await getCalendarStreams(range);
  if (!streams) return null;
  const membership = await getActiveStudioMembership();
  const [data, projects, people, workItems] = await Promise.all([
    streams.data, streams.projects, streams.people,
    membership ? getCalendarWorkItems(membership.studio_id, range) : Promise.resolve([]),
  ]);
  return { ...data, items: deduplicateCalendarItems([...data.items, ...workItems]), projects, people };
}
