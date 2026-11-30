import "server-only";

import { z } from "zod";
import { resolveActiveStudioMembership } from "@/data/queries/active-studio-membership";
import { createClient } from "@/lib/supabase/server";
import { instantToDateOnly } from "@/lib/calendar";
import { getCalendarEventDetailConfig } from "@/lib/calendar-event-types";
import { readPage, readText } from "./shared";

export const listCalendarEventsInput = readPage.extend({
  limit: z.number().int().min(1).max(50).default(25),
  start: z.string().date(),
  end: z.string().date(),
  projectId: z.string().uuid().optional(),
  eventType: z.enum(["general", "meeting", "site_visit", "business_trip", "presentation", "internal_review", "work_makeup"]).optional(),
  personId: z.string().uuid().optional(),
  search: z.string().trim().min(1).max(100).optional(),
}).refine(({ start, end }) => start <= end && (Date.parse(end) - Date.parse(start)) / 86_400_000 <= 90, {
  message: "Calendar range must be at most 90 days.",
  path: ["end"],
});

export const calendarEventDetailsInput = z.object({
  eventId: z.string().uuid(),
  limit: z.number().int().min(1).max(50).default(20),
  offset: z.number().int().min(0).max(5000).default(0),
});

export async function calendarEventDetails(input: z.input<typeof calendarEventDetailsInput>) {
  const { eventId, limit, offset } = calendarEventDetailsInput.parse(input);
  const access = await resolveActiveStudioMembership();
  if (access.status !== "ACTIVE_STUDIO") return null;

  const client = await createClient();
  const result = await client.from("calendar_events")
    .select("id,title,description,event_type,starts_at,ends_at,all_day,location,meeting_mode,project_id,organizer_id,assignee_id,recurrence_rule,series_id,occurrence_start,recruiting_cycle_id,project:projects!calendar_events_project_id_fkey(name),organizer:profiles!calendar_events_organizer_id_fkey(full_name),assignee:profiles!calendar_events_assignee_id_fkey(full_name)")
    .eq("id", eventId).eq("studio_id", access.membership.studio_id).is("cancelled_at", null).is("recruiting_cycle_id", null).maybeSingle();
  if (result.error) throw new Error("Unable to load calendar event details.", { cause: result.error });
  const event = result.data;
  if (!event || event.event_type === "interview") return null;
  const detail = getCalendarEventDetailConfig(event.event_type);
  const readsInvites = detail.sections.includes("invitations");
  const readsParticipants = detail.sections.includes("participants") || detail.invitationLabel === "participants";

  const [invitees, participants] = await Promise.all([
    readsInvites ? client.from("calendar_event_invites").select("user_id,status,profile:profiles!calendar_event_invites_user_id_fkey(full_name)", { count: "exact" })
      .eq("event_id", event.id).order("user_id").range(offset, offset + limit - 1) : Promise.resolve({ data: [], error: null, count: 0 }),
    readsParticipants ? client.from("calendar_event_participants").select("user_id,profile:profiles!calendar_event_participants_user_id_fkey(full_name)", { count: "exact" })
      .eq("event_id", event.id).order("user_id").range(offset, offset + limit - 1) : Promise.resolve({ data: [], error: null, count: 0 }),
  ]);
  if (invitees.error || participants.error) throw new Error("Unable to load calendar event attendees.", { cause: invitees.error ?? participants.error });

  return {
    id: event.id,
    title: readText(event.title, 160),
    description: readText(event.description, 5000),
    descriptionTruncated: (event.description?.length ?? 0) > 5000,
    type: event.event_type,
    startsAt: event.starts_at,
    endsAt: event.ends_at,
    startDate: instantToDateOnly(event.starts_at),
    endDate: instantToDateOnly(event.ends_at),
    allDay: event.all_day,
    location: readText(event.location, 300),
    meetingMode: event.meeting_mode,
    project: detail.sections.includes("project") && event.project_id ? { id: event.project_id, name: event.project?.name ?? null } : null,
    organizer: detail.sections.includes("organizer") ? { id: event.organizer_id, name: event.organizer?.full_name ?? null } : null,
    assignee: detail.sections.includes("assignee") && event.assignee_id ? { id: event.assignee_id, name: event.assignee?.full_name ?? null } : null,
    invitees: (invitees.data ?? []).map((invite) => ({ id: invite.user_id, name: invite.profile?.full_name ?? null, status: invite.status })),
    participants: (participants.data ?? []).map((person) => ({ id: person.user_id, name: person.profile?.full_name ?? null })),
    inviteesTotal: invitees.count ?? 0,
    participantsTotal: participants.count ?? 0,
    inviteesNextOffset: offset + limit < (invitees.count ?? 0) ? offset + limit : null,
    participantsNextOffset: offset + limit < (participants.count ?? 0) ? offset + limit : null,
    recurrenceRule: event.recurrence_rule,
    seriesId: event.series_id,
    occurrenceStart: event.occurrence_start,
    href: `/calendar?event=${event.id}&date=${instantToDateOnly(event.starts_at)}`,
  };
}
