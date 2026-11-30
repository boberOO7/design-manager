import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { addCalendarDays, instantToDateOnly, instantToWallInput } from "@/lib/calendar";
import { occurrenceBounds, parseRecurrenceRule, recurrenceDates } from "@/lib/calendar-recurrence";
import { calendarEventSchema, calendarRecurrenceRuleSchema } from "@/lib/validation/calendar";
import { defineDomainAction, type DomainAction, type DomainActor } from "../domain-tools";

const seriesId = z.uuid();
const occurrenceStart = z.iso.datetime({ offset: true });
const occurrenceEventInput = z.strictObject({
  title: z.string().trim().min(1).max(200),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  projectId: z.uuid().nullable().optional().default(null),
  allDay: z.boolean(),
  location: z.string().trim().max(300).optional().default(""),
  meetingUrl: z.string().trim().max(1000).optional().default(""),
  description: z.string().trim().max(5000).optional().default(""),
});
const editOccurrenceRequest = z.strictObject({
  seriesId,
  occurrenceStart,
  event: occurrenceEventInput,
});
const cancelOccurrenceRequest = z.strictObject({ seriesId, occurrenceStart });
const snapshotSchema = z.strictObject({
  updatedAt: z.string(),
  occurrenceStart: z.string(),
  recurrenceRule: z.json(),
  startsAt: z.string(),
  endsAt: z.string(),
  allDay: z.boolean(),
  eventType: z.literal("general"),
  organizerId: z.uuid(),
  title: z.string(),
  projectId: z.uuid().nullable(),
  description: z.string().nullable(),
  location: z.string().nullable(),
  meetingUrl: z.string().nullable(),
  meetingMode: z.enum(["online", "offline"]).nullable(),
});

export function validateCalendarOccurrenceStart(
  startsAt: string,
  endsAt: string,
  allDay: boolean,
  ruleValue: unknown,
  requestedOccurrenceStart: string,
) {
  const ruleResult = calendarRecurrenceRuleSchema.safeParse(ruleValue);
  const rule = ruleResult.success ? parseRecurrenceRule(ruleResult.data) : null;
  if (!rule) throw new Error("This event does not have a valid recurrence rule.");
  const timeZone = allDay ? "Europe/Kyiv" : rule.timeZone ?? "Europe/Kyiv";
  const date = instantToDateOnly(requestedOccurrenceStart, timeZone);
  const firstDate = instantToDateOnly(startsAt, timeZone);
  if (!recurrenceDates(firstDate, date, date, rule).includes(date)) {
    throw new Error("Choose an occurrence that belongs to this event series.");
  }
  const expectedBounds = occurrenceBounds(startsAt, endsAt, allDay, date, timeZone);
  if (Date.parse(expectedBounds.startsAt) !== Date.parse(requestedOccurrenceStart)) {
    throw new Error("The occurrence start does not match the event's timezone and recurrence.");
  }
  return { date, timeZone, expectedBounds };
}

function parseEditedEvent(request: z.infer<typeof editOccurrenceRequest>) {
  const parsed = calendarEventSchema.safeParse({
    ...request.event,
    eventType: "general",
    attendeeIds: [],
    participantIds: [],
    recurrenceRule: null,
    scope: "this",
    occurrenceStart: request.occurrenceStart,
  });
  if (!parsed.success) throw new Error("Enter valid calendar event details.");
  const event = parsed.data;
  if (event.eventType !== "general" || event.recurrenceRule || event.attendeeIds.length || event.participantIds.length
    || event.compensatesTimeOffRequestId || event.recruitingCycleId || event.assigneeId
    || event.scope !== "this" || !event.occurrenceStart
    || Date.parse(event.occurrenceStart) !== Date.parse(request.occurrenceStart)) {
    throw new Error("Only general event details for this occurrence can be changed here.");
  }
  return event;
}

async function readSeries(actor: DomainActor, id: string, requestedStart: string) {
  const client = await createClient();
  const { data, error } = await client.from("calendar_events")
    .select("id,studio_id,title,event_type,starts_at,ends_at,all_day,project_id,description,location,meeting_url,meeting_mode,organizer_id,recurrence_rule,updated_at,cancelled_at")
    .eq("id", id).eq("studio_id", actor.studioId).is("cancelled_at", null).maybeSingle();
  if (error || !data || data.event_type !== "general" || !data.recurrence_rule || data.organizer_id !== actor.userId) {
    throw new Error("Only an active general event series that you organize can be changed.");
  }
  const recurrence = validateCalendarOccurrenceStart(data.starts_at, data.ends_at, data.all_day, data.recurrence_rule, requestedStart);
  const { data: existingOverride, error: overrideError } = await client.from("calendar_events")
    .select("id").eq("series_id", data.id).eq("occurrence_start", requestedStart).maybeSingle();
  if (overrideError || existingOverride) throw new Error("This occurrence already has an override.");
  const { data: invites, error: invitesError } = await client.from("calendar_event_invites")
    .select("id").eq("event_id", data.id).limit(1);
  if (invitesError || invites?.length) {
    throw new Error("Single-occurrence changes are unavailable for series with invitees.");
  }
  return { client, series: data, recurrence };
}

const editOccurrence = defineDomainAction({
  name: "edit_calendar_occurrence",
  title: "Edit one occurrence of a recurring event",
  endpoint: "POST /rest/v1/calendar_events",
  requestSchema: editOccurrenceRequest,
  async prepare(input, actor) {
    const event = parseEditedEvent(input);
    const { client, series, recurrence } = await readSeries(actor, input.seriesId, input.occurrenceStart);
    let projectName = "No project";
    if (event.projectId) {
      const { data: project, error } = await client.from("projects").select("name")
        .eq("id", event.projectId).eq("studio_id", actor.studioId).maybeSingle();
      if (error || !project) throw new Error("Choose an accessible project.");
      projectName = project.name;
    }
    const displayTimeZone = event.allDay ? "Europe/Kyiv" : recurrence.timeZone;
    const startDisplay = event.allDay
      ? instantToDateOnly(event.startsAt, displayTimeZone)
      : instantToWallInput(event.startsAt, displayTimeZone);
    const endDisplay = event.allDay
      ? addCalendarDays(instantToDateOnly(event.endsAt, displayTimeZone), -1)
      : instantToWallInput(event.endsAt, displayTimeZone);
    return {
      summary: `Edit “${series.title}” on ${recurrence.date}`,
      fields: [
        { label: "Series", value: series.title },
        { label: "Occurrence", value: `${input.occurrenceStart} (${recurrence.timeZone})` },
        { label: "New title", value: event.title },
        { label: "New project", value: projectName },
        { label: "All day", value: String(event.allDay) },
        { label: "New date and time", value: `${startDisplay} – ${endDisplay}${event.allDay ? " (all day)" : ` (${displayTimeZone})`}` },
        { label: "Location", value: event.location ?? "None" },
        { label: "Meeting link", value: event.meetingUrl ?? "None" },
        { label: "Description", value: event.description ?? "None" },
        { label: "Effect", value: "Change this occurrence only. Other occurrences stay unchanged." },
      ],
      snapshot: {
        updatedAt: series.updated_at,
        occurrenceStart: input.occurrenceStart,
        recurrenceRule: z.json().parse(series.recurrence_rule),
        startsAt: series.starts_at,
        endsAt: series.ends_at,
        allDay: series.all_day,
        eventType: "general" as const,
        organizerId: series.organizer_id,
        title: series.title,
        projectId: series.project_id,
        description: series.description,
        location: series.location,
        meetingUrl: series.meeting_url,
        meetingMode: series.meeting_mode,
      },
    };
  },
  async execute(input, actor, context) {
    const snapshot = snapshotSchema.parse(context.snapshot);
    const event = parseEditedEvent(input);
    const client = await createClient();
    const { data, error } = await client.from("calendar_events").insert({
      studio_id: actor.studioId,
      project_id: event.projectId,
      title: event.title,
      description: event.description,
      event_type: "general",
      starts_at: event.startsAt,
      ends_at: event.endsAt,
      all_day: event.allDay,
      location: event.location,
      meeting_url: event.meetingUrl,
      meeting_mode: null,
      compensates_time_off_request_id: null,
      assignee_id: null,
      created_by: actor.userId,
      organizer_id: snapshot.organizerId,
      series_id: input.seriesId,
      occurrence_start: input.occurrenceStart,
    }).select("id").maybeSingle();
    if (error || !data) return { status: "failed" };
    return { status: "completed", result: { eventId: data.id, seriesId: input.seriesId, occurrenceStart: input.occurrenceStart } };
  },
});

const cancelOccurrence = defineDomainAction({
  name: "cancel_calendar_occurrence",
  title: "Cancel one occurrence of a recurring event",
  endpoint: "POST /rest/v1/calendar_events",
  requestSchema: cancelOccurrenceRequest,
  async prepare(input, actor) {
    const { series, recurrence } = await readSeries(actor, input.seriesId, input.occurrenceStart);
    return {
      summary: `Cancel “${series.title}” on ${recurrence.date}`,
      fields: [
        { label: "Series", value: series.title },
        { label: "Occurrence", value: `${input.occurrenceStart} (${recurrence.timeZone})` },
        { label: "Effect", value: "Cancel this occurrence only. Other occurrences stay unchanged." },
      ],
      snapshot: {
        updatedAt: series.updated_at,
        occurrenceStart: input.occurrenceStart,
        recurrenceRule: z.json().parse(series.recurrence_rule),
        startsAt: series.starts_at,
        endsAt: series.ends_at,
        allDay: series.all_day,
        eventType: "general" as const,
        organizerId: series.organizer_id,
        title: series.title,
        projectId: series.project_id,
        description: series.description,
        location: series.location,
        meetingUrl: series.meeting_url,
        meetingMode: series.meeting_mode,
      },
    };
  },
  async execute(input, actor, context) {
    const snapshot = snapshotSchema.parse(context.snapshot);
    const client = await createClient();
    const { data, error } = await client.from("calendar_events").insert({
      studio_id: actor.studioId,
      project_id: snapshot.projectId,
      title: snapshot.title,
      description: snapshot.description,
      event_type: "general",
      starts_at: snapshot.startsAt,
      ends_at: snapshot.endsAt,
      all_day: snapshot.allDay,
      location: snapshot.location,
      meeting_url: snapshot.meetingUrl,
      meeting_mode: snapshot.meetingMode,
      created_by: actor.userId,
      organizer_id: snapshot.organizerId,
      recurrence_rule: null,
      series_id: input.seriesId,
      occurrence_start: input.occurrenceStart,
      cancelled_at: new Date().toISOString(),
    }).select("id").maybeSingle();
    if (error || !data) return { status: "failed" };
    return { status: "completed", result: { eventId: data.id, seriesId: input.seriesId, occurrenceStart: input.occurrenceStart, cancelled: true } };
  },
});

export const calendarOverrideActions: DomainAction[] = [editOccurrence, cancelOccurrence];
