import "server-only";

import { getLocale } from "next-intl/server";
import { z } from "zod";
import { instantToDateOnly, instantToWallInput, zonedWallTimeToIso } from "@/lib/calendar";
import { canCreateCalendarEventType } from "@/lib/calendar-creation";
import { getBusinessTripTitle, getInclusiveAllDayEndDate } from "@/lib/calendar-event-form";
import { scheduleGoogleCalendarReconciliation } from "@/lib/google-calendar/queue";
import { createClient } from "@/lib/supabase/server";
import { calendarEventSchema } from "@/lib/validation/calendar";
import { defineDomainAction, previewTextFields, type DomainAction, type DomainActor } from "../domain-tools";

const participantIds = z.array(z.uuid()).max(100).refine((ids) => new Set(ids).size === ids.length, "Participant IDs must be unique.").default([]);
const operationalEventRequest = z.strictObject({
  eventType: z.enum(["site_visit", "business_trip", "work_makeup"]),
  title: z.string().trim().min(1).max(200),
  projectId: z.uuid().nullable().optional().default(null),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  allDay: z.boolean(),
  location: z.string().trim().max(300).optional().default(""),
  description: z.string().trim().max(5000).optional().default(""),
  participantIds,
  compensatesTimeOffRequestId: z.uuid().nullable().optional().default(null),
});

const participantReplacementRequest = z.strictObject({
  eventId: z.uuid(),
  participantIds: z.array(z.uuid()).min(1).max(100).refine((ids) => new Set(ids).size === ids.length, "Participant IDs must be unique."),
});

type OperationalEvent = z.infer<typeof calendarEventSchema>;

export function parseOperationalCalendarEvent(
  request: z.infer<typeof operationalEventRequest>,
  actor: DomainActor,
): OperationalEvent {
  const role = actor.isAdmin ? "admin" : "employee";
  if (!canCreateCalendarEventType(role, request.eventType)) throw new Error("This event type is not available for your role.");
  if (!actor.isAdmin && request.participantIds.length && (request.participantIds.length !== 1 || request.participantIds[0] !== actor.userId)) {
    throw new Error("Employees may assign only themselves to a project event.");
  }
  const effectiveParticipants = request.eventType === "work_makeup"
    ? []
    : actor.isAdmin ? request.participantIds : [actor.userId];
  if ((request.eventType === "site_visit" || request.eventType === "business_trip") && effectiveParticipants.length === 0) {
    throw new Error("Choose at least one project participant.");
  }
  const parsed = calendarEventSchema.safeParse({
    title: request.title,
    eventType: request.eventType,
    projectId: request.projectId,
    startsAt: request.startsAt,
    endsAt: request.endsAt,
    allDay: request.allDay,
    attendeeIds: [],
    participantIds: effectiveParticipants,
    location: request.eventType === "business_trip" ? "" : request.location,
    meetingUrl: "",
    meetingMode: null,
    description: request.description,
    recurrenceRule: null,
    compensatesTimeOffRequestId: request.eventType === "work_makeup" ? request.compensatesTimeOffRequestId : null,
    assigneeId: null,
  });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Enter valid calendar event details.");
  if (parsed.data.allDay && [parsed.data.startsAt, parsed.data.endsAt].some((instant) =>
    Date.parse(instant) !== Date.parse(zonedWallTimeToIso(`${instantToDateOnly(instant)}T00:00`)))) {
    throw new Error("All-day events start and end at midnight in Europe/Kyiv.");
  }
  return parsed.data;
}

async function readProject(client: Awaited<ReturnType<typeof createClient>>, studioId: string, projectId: string | null) {
  if (!projectId) return null;
  const { data, error } = await client.from("projects").select("id,name,status,updated_at")
    .eq("id", projectId).eq("studio_id", studioId).maybeSingle();
  if (error || !data || data.status === "archived") throw new Error("Choose an accessible non-archived project.");
  return data;
}

async function readParticipantNames(client: Awaited<ReturnType<typeof createClient>>, ids: string[], requireActive = true) {
  const distinctIds = [...new Set(ids)].sort();
  if (!distinctIds.length) return [];
  const { data, error } = await client.from("profiles").select("id,full_name,is_active")
    .in("id", distinctIds).order("id");
  if (error || !data || (requireActive && (data.length !== distinctIds.length || data.some((person) => !person.is_active)))) {
    throw new Error("Choose active studio members.");
  }
  const names = new Map(data.map(({ id, full_name }) => [id, full_name]));
  return distinctIds.map((id) => ({ id, fullName: names.get(id) ?? "Former or unavailable participant" }));
}

function eventPreviewFields(event: OperationalEvent, timezone: string, projectName: string, people: { id: string; fullName: string }[]) {
  const dateRange = event.allDay
    ? `${instantToDateOnly(event.startsAt, "Europe/Kyiv")} – ${getInclusiveAllDayEndDate(event.endsAt)}`
    : `${instantToWallInput(event.startsAt, timezone)} – ${instantToWallInput(event.endsAt, timezone)} (${timezone})`;
  return [
    { label: "Event type", value: event.eventType },
    { label: "Title", value: event.title },
    { label: "Project", value: projectName },
    { label: "Date and time", value: `${dateRange}${event.allDay ? " (all day)" : ""}` },
    ...previewTextFields("Participants", people.map((person) => `${person.fullName} [${person.id}]`).join("\n") || "None"),
    { label: "Location", value: event.location ?? "None" },
    { label: "Description", value: event.description ?? "None" },
    { label: "Work makeup link", value: event.compensatesTimeOffRequestId ?? "No linked day-off request" },
    { label: "Native synchronization", value: event.eventType === "business_trip" ? "Create the project trip and synchronize selected travelers where configured." : "Preserve the calendar's existing notifications and synchronization." },
  ];
}

const createOperationalEvent = defineDomainAction({
  name: "create_operational_calendar_event",
  title: "Create a site visit, business trip, or work makeup event",
  endpoint: "POST /rest/v1/rpc/create_mcp_operational_calendar_event",
  requestSchema: operationalEventRequest,
  async prepare(request, actor) {
    const event = parseOperationalCalendarEvent(request, actor);
    const client = await createClient();
    const project = await readProject(client, actor.studioId, event.projectId);
    if ((event.eventType === "site_visit" || event.eventType === "business_trip") && !project) {
      throw new Error("Choose a project for this event.");
    }
    let title = event.title;
    const locale = await getLocale();
    if (event.eventType === "business_trip" && project) title = getBusinessTripTitle(project.name, locale);
    const effectiveEvent = { ...event, title };
    const people = await readParticipantNames(client, effectiveEvent.participantIds);
    let dayOffSummary = "No linked day-off request";
    if (effectiveEvent.compensatesTimeOffRequestId) {
      const { data: dayOff, error } = await client.from("time_off_requests")
        .select("id,start_date,end_date,request_type,status,cancelled_at,user_id")
        .eq("id", effectiveEvent.compensatesTimeOffRequestId).eq("studio_id", actor.studioId)
        .eq("user_id", actor.userId).maybeSingle();
      if (error || !dayOff || dayOff.request_type !== "day_off" || dayOff.status !== "approved" || dayOff.cancelled_at) {
        throw new Error("Link only your own approved active day-off request.");
      }
      dayOffSummary = `${dayOff.start_date}–${dayOff.end_date} · approved · ${dayOff.id}`;
    }
    const snapshotEvent = {
      studio_id: actor.studioId,
      title: effectiveEvent.title,
      event_type: effectiveEvent.eventType,
      starts_at: effectiveEvent.startsAt,
      ends_at: effectiveEvent.endsAt,
      all_day: effectiveEvent.allDay,
      project_id: effectiveEvent.projectId,
      description: effectiveEvent.description,
      location: effectiveEvent.eventType === "business_trip" ? null : effectiveEvent.location,
      compensates_time_off_request_id: effectiveEvent.compensatesTimeOffRequestId,
      participant_ids: [...new Set(effectiveEvent.participantIds)].sort(),
    };
    const fields = eventPreviewFields(effectiveEvent, "Europe/Kyiv", project?.name ?? "No project", people)
      .map((field) => field.label === "Work makeup link" ? { ...field, value: dayOffSummary } : field);
    return {
      summary: `Create ${effectiveEvent.eventType.replaceAll("_", " ")}: ${effectiveEvent.title}`,
      fields,
      snapshot: { event: snapshotEvent, projectUpdatedAt: project?.updated_at ?? null },
    };
  },
  async execute(request, actor, context) {
    if (!context.snapshot) return { status: "failed" };
    const event = parseOperationalCalendarEvent(request, actor);
    const snapshot = z.strictObject({
      event: z.strictObject({
        studio_id: z.uuid(), title: z.string(), event_type: z.enum(["site_visit", "business_trip", "work_makeup"]),
        starts_at: z.iso.datetime({ offset: true }), ends_at: z.iso.datetime({ offset: true }), all_day: z.boolean(),
        project_id: z.uuid().nullable(), description: z.string().nullable(), location: z.string().nullable(),
        compensates_time_off_request_id: z.uuid().nullable(), participant_ids: z.array(z.uuid()),
      }), projectUpdatedAt: z.iso.datetime({ offset: true }).nullable(),
    }).safeParse(context.snapshot);
    if (!snapshot.success) return { status: "failed" };
    const client = await createClient();
    const project = await readProject(client, actor.studioId, event.projectId);
    const title = event.eventType === "business_trip" && project ? getBusinessTripTitle(project.name, await getLocale()) : event.title;
    if (snapshot.data.event.title !== title || snapshot.data.event.participant_ids.join("|") !== [...new Set(event.participantIds)].sort().join("|")) return { status: "failed" };
    const { data, error } = await client.rpc("create_mcp_operational_calendar_event");
    if (error || !data) return { status: "failed" };
    scheduleGoogleCalendarReconciliation();
    return { status: "completed", result: { eventId: data } };
  },
});

const replaceEventParticipants = defineDomainAction({
  name: "replace_calendar_event_participants",
  title: "Replace participants on a site visit or business trip",
  endpoint: "POST /rest/v1/rpc/replace_mcp_calendar_event_participants",
  requestSchema: participantReplacementRequest,
  async prepare(request, actor) {
    const client = await createClient();
    const { data: event, error } = await client.from("calendar_events")
      .select("id,studio_id,title,event_type,project_id,organizer_id,starts_at,ends_at,all_day,updated_at,cancelled_at")
      .eq("id", request.eventId).eq("studio_id", actor.studioId).maybeSingle();
    if (error || !event || event.cancelled_at || (event.event_type !== "site_visit" && event.event_type !== "business_trip")) {
      throw new Error("Only an active site visit or business trip supports participant changes.");
    }
    if (!actor.isAdmin && event.organizer_id !== actor.userId) throw new Error("Only the event organizer or an administrator can change participants.");
    const requestedIds = actor.isAdmin ? [...new Set(request.participantIds)].sort() : [actor.userId];
    if (!actor.isAdmin && (request.participantIds.length !== 1 || request.participantIds[0] !== actor.userId)) {
      throw new Error("Employees may assign only themselves to a project event.");
    }
    const [{ data: current, error: currentError }, project] = await Promise.all([
      client.from("calendar_event_participants").select("user_id").eq("event_id", event.id).order("user_id"),
      readProject(client, actor.studioId, event.project_id),
    ]);
    if (currentError || !current || !project) throw new Error("Current project event participants are unavailable.");
    const [currentPeople, newPeople] = await Promise.all([
      readParticipantNames(client, current.map((row) => row.user_id), false),
      readParticipantNames(client, requestedIds),
    ]);
    const snapshot = {
      eventId: event.id,
      updatedAt: event.updated_at,
      eventType: event.event_type,
      organizerId: event.organizer_id,
      projectId: event.project_id,
      currentParticipantIds: current.map((row) => row.user_id).sort(),
      participantIds: requestedIds,
      projectUpdatedAt: project.updated_at,
    };
    return {
      summary: `Replace participants for ${event.title}`,
      fields: [
        { label: "Event", value: `${event.title} [${event.id}]` },
        { label: "Project", value: project.name },
        ...previewTextFields("Current participants", currentPeople.map((person) => `${person.fullName} [${person.id}]`).join("\n") || "None"),
        ...previewTextFields("New participants", newPeople.map((person) => `${person.fullName} [${person.id}]`).join("\n")),
        { label: "Effect", value: "Replace the event participant set. Existing calendar and trip traveler synchronization triggers will run." },
      ],
      snapshot,
    };
  },
  async execute(request, _actor, context) {
    if (!context.snapshot) return { status: "failed" };
    const { error } = await (await createClient()).rpc("replace_mcp_calendar_event_participants");
    if (error) return { status: "failed" };
    scheduleGoogleCalendarReconciliation();
    return { status: "completed", result: { eventId: request.eventId, participantsReplaced: true } };
  },
});

export const calendarOperationalActions: DomainAction[] = [createOperationalEvent, replaceEventParticipants];
