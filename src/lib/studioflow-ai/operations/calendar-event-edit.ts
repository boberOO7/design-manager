import "server-only";

import { z } from "zod";
import { scheduleGoogleCalendarReconciliation } from "@/lib/google-calendar/queue";
import { createClient } from "@/lib/supabase/server";
import { calendarEventSchema } from "@/lib/validation/calendar";
import { defineDomainAction, type DomainAction, type DomainActor } from "../domain-tools";

const editEventRequest = z.strictObject({
  eventId: z.uuid(),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().trim().max(5000).nullable().optional(),
  meetingMode: z.enum(["offline", "online"]).optional(),
  location: z.string().trim().max(300).nullable().optional(),
  meetingUrl: z.string().trim().max(1000).nullable().optional(),
  attendeeIds: z.array(z.uuid()).max(12).optional(),
}).refine(({ title, description, location, meetingUrl, meetingMode, attendeeIds }) =>
  [title, description, location, meetingUrl, meetingMode, attendeeIds].some((value) => value !== undefined));

const editableEventSnapshot = z.strictObject({
  id: z.uuid(), studio_id: z.uuid(), title: z.string(),
  event_type: z.enum(["general", "meeting", "presentation"]),
  project_id: z.uuid().nullable(), all_day: z.boolean(),
  starts_at: z.iso.datetime({ offset: true }), ends_at: z.iso.datetime({ offset: true }),
  description: z.string().nullable(), location: z.string().nullable(), meeting_url: z.string().nullable(),
  meeting_mode: z.enum(["offline", "online"]).nullable(), recurrence_rule: z.json().nullable(), series_id: z.uuid().nullable(),
  cancelled_at: z.string().nullable(), organizer_id: z.uuid(), updated_at: z.iso.datetime({ offset: true }),
});

const editPreviewSnapshot = z.strictObject({
  event: editableEventSnapshot,
  details: z.strictObject({
    title: z.string(), description: z.string().nullable(), location: z.string().nullable(),
    meetingUrl: z.string().nullable(), meetingMode: z.enum(["offline", "online"]).nullable(),
  }),
  inviteeIds: z.array(z.uuid()),
  requestedInviteeIds: z.array(z.uuid()),
});

function parseEventFields(request: z.infer<typeof editEventRequest>, event: z.infer<typeof editableEventSnapshot>) {
  const nextMeetingMode = request.meetingMode ?? event.meeting_mode;
  const location = request.location === undefined
    ? nextMeetingMode === "online" ? "" : event.location ?? ""
    : request.location ?? "";
  const meetingUrl = request.meetingUrl === undefined
    ? nextMeetingMode === "offline" ? "" : event.meeting_url ?? ""
    : request.meetingUrl ?? "";
  return calendarEventSchema.parse({
    title: request.title ?? event.title, eventType: event.event_type, projectId: event.project_id,
    allDay: event.all_day, startsAt: event.starts_at, endsAt: event.ends_at,
    attendeeIds: request.attendeeIds ?? [], participantIds: [],
    location,
    meetingUrl,
    meetingMode: nextMeetingMode,
    description: request.description === undefined ? event.description ?? "" : request.description ?? "",
    recurrenceRule: event.recurrence_rule,
    compensatesTimeOffRequestId: null, assigneeId: null,
  });
}

async function readEditableEvent(eventId: string, actor: DomainActor) {
  const client = await createClient();
  const { data, error } = await client.from("calendar_events")
    .select("id,studio_id,title,event_type,project_id,all_day,starts_at,ends_at,description,location,meeting_url,meeting_mode,recurrence_rule,series_id,cancelled_at,organizer_id,updated_at")
    .eq("id", eventId).eq("studio_id", actor.studioId).maybeSingle();
  const parsed = editableEventSnapshot.safeParse(data);
  if (error || !parsed.success || parsed.data.cancelled_at || parsed.data.recurrence_rule || parsed.data.series_id
    || (!actor.isAdmin && parsed.data.organizer_id !== actor.userId)) {
    throw new Error("Only active single events that you organize can be edited.");
  }
  const { data: invites, error: inviteError } = await client.from("calendar_event_invites")
    .select("user_id").eq("event_id", eventId).order("user_id");
  if (inviteError || !invites) throw new Error("Calendar invitations are unavailable.");
  return { client, event: parsed.data, inviteeIds: invites.map(({ user_id }) => user_id) };
}

const editCalendarEvent = defineDomainAction({
  name: "edit_calendar_event",
  title: "Edit a calendar event",
  description: "Edit an active, non-recurring general event, meeting, or presentation. Date, time, project, and event type stay as recorded.",
  endpoint: "POST /rest/v1/rpc/edit_mcp_calendar_event",
  requestSchema: editEventRequest,
  async prepare(request, actor) {
    const { client, event, inviteeIds } = await readEditableEvent(request.eventId, actor);
    const fields = parseEventFields(request, event);
    const requestedInviteeIds = request.attendeeIds === undefined
      ? inviteeIds
      : [...new Set(request.attendeeIds)].sort();
    const addedInviteeIds = requestedInviteeIds.filter((id) => !inviteeIds.includes(id));
    const { data: people, error } = addedInviteeIds.length
      ? await client.from("studio_members")
        .select("user_id,profile:profiles!studio_members_user_id_fkey!inner(full_name)")
        .eq("studio_id", actor.studioId).eq("is_active", true).eq("profile.is_active", true)
        .in("user_id", addedInviteeIds)
      : { data: [], error: null };
    if (error || !people || people.length !== addedInviteeIds.length) {
      throw new Error("Choose active studio members as invitees.");
    }
    if (event.project_id && event.event_type !== "meeting" && event.event_type !== "presentation" && addedInviteeIds.length) {
      const { data: projectMembers, error: projectError } = await client.from("project_members")
        .select("user_id").eq("project_id", event.project_id).eq("is_active", true).in("user_id", addedInviteeIds);
      if (projectError || !projectMembers || projectMembers.length !== addedInviteeIds.length) {
        throw new Error("Invitees for this project event must belong to its active project team.");
      }
    }
    const names = new Map(people.map(({ user_id, profile }) => [user_id, profile.full_name]));
    return {
      summary: `Edit “${event.title}”`,
      fields: [
        { label: "Event", value: `${event.title} (${event.event_type})` },
        { label: "New title", value: fields.title },
        { label: "Location", value: fields.location ?? "None" },
        { label: "Meeting link", value: fields.meetingUrl ?? "None" },
        { label: "Meeting mode", value: fields.meetingMode ?? "Not applicable" },
        { label: "Description", value: fields.description ?? "None" },
        { label: "Current invitees", value: inviteeIds.join(", ") || "None" },
        { label: "Resulting invitees", value: requestedInviteeIds.map((id) => {
          const name = names.get(id);
          return name ? `${name} [${id}]` : id;
        }).join(", ") || "None" },
        { label: "Effect", value: "Keeps the current date, time, project, event type, and existing RSVP responses for invitees who remain." },
      ],
      snapshot: {
        event,
        details: {
          title: fields.title, description: fields.description, location: fields.location,
          meetingUrl: fields.meetingUrl, meetingMode: fields.meetingMode,
        },
        inviteeIds, requestedInviteeIds,
      },
    };
  },
  async execute(request, _actor, context) {
    const snapshot = editPreviewSnapshot.safeParse(context.snapshot);
    if (!snapshot.success) return { status: "failed" };
    const requestedInviteeIds = request.attendeeIds === undefined
      ? snapshot.data.requestedInviteeIds
      : [...new Set(request.attendeeIds)].sort();
    if (requestedInviteeIds.join("|") !== snapshot.data.requestedInviteeIds.join("|")) return { status: "failed" };
    const { data, error } = await (await createClient()).rpc("edit_mcp_calendar_event");
    if (error || data !== request.eventId) return { status: "failed" };
    scheduleGoogleCalendarReconciliation();
    return { status: "completed", result: { eventId: request.eventId, updated: true } };
  },
});

export const calendarEventEditActions: DomainAction[] = [editCalendarEvent];
