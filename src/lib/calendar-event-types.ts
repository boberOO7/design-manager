import { CalendarDays, MapPin, Plane, Presentation, UserRoundMinus, UserRoundSearch, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { CalendarEventType } from "@/types/calendar";

type CalendarEventTypeConfig = {
  labelKey: "event" | "meeting" | "interview" | "siteVisit" | "businessTrip" | "presentation" | "internalReview" | "workMakeup";
  tone: string;
  color: string;
  Icon: LucideIcon;
};

export type CalendarEventDetailSection =
  | "project"
  | "organizer"
  | "invitations"
  | "assignee"
  | "participants"
  | "destination"
  | "meetingMode"
  | "location"
  | "meetingUrl"
  | "recurrence"
  | "linkedDayOff";

export type CalendarEventDetailConfig = {
  sections: readonly CalendarEventDetailSection[];
  invitationLabel?: "invitees" | "participants";
  organizerLabel?: "organizer" | "employee";
  assigneeLabel?: "assignee" | "executor" | "interviewer";
};

export const CALENDAR_EVENT_TYPE_CONFIG: Record<CalendarEventType, CalendarEventTypeConfig> = {
  general: { labelKey: "event", color: "var(--ui-calendar-general-border)", tone: "border-l-[var(--ui-calendar-general-border)] bg-[var(--ui-calendar-general-surface)] text-[var(--ui-calendar-general-text)]", Icon: CalendarDays },
  meeting: { labelKey: "meeting", color: "var(--ui-calendar-meeting-border)", tone: "border-l-[var(--ui-calendar-meeting-border)] bg-[var(--ui-calendar-meeting-surface)] text-[var(--ui-calendar-meeting-text)]", Icon: Users },
  interview: { labelKey: "interview", color: "var(--ui-calendar-interview-border)", tone: "border-l-[var(--ui-calendar-interview-border)] bg-[var(--ui-calendar-interview-surface)] text-[var(--ui-calendar-interview-text)]", Icon: UserRoundSearch },
  site_visit: { labelKey: "siteVisit", color: "var(--ui-calendar-site-visit-border)", tone: "border-l-[var(--ui-calendar-site-visit-border)] bg-[var(--ui-calendar-site-visit-surface)] text-[var(--ui-calendar-site-visit-text)]", Icon: MapPin },
  business_trip: { labelKey: "businessTrip", color: "var(--ui-calendar-business-trip-border)", tone: "border-l-[var(--ui-calendar-business-trip-border)] bg-[var(--ui-calendar-business-trip-surface)] text-[var(--ui-calendar-business-trip-text)]", Icon: Plane },
  presentation: { labelKey: "presentation", color: "var(--ui-calendar-presentation-border)", tone: "border-l-[var(--ui-calendar-presentation-border)] bg-[var(--ui-calendar-presentation-surface)] text-[var(--ui-calendar-presentation-text)]", Icon: Presentation },
  internal_review: { labelKey: "internalReview", color: "var(--ui-calendar-general-border)", tone: "border-l-[var(--ui-calendar-general-border)] bg-[var(--ui-calendar-general-surface)] text-[var(--ui-calendar-general-text)]", Icon: CalendarDays },
  work_makeup: { labelKey: "workMakeup", color: "var(--ui-calendar-general-border)", tone: "border-l-[var(--ui-calendar-general-border)] bg-[var(--ui-calendar-general-surface)] text-[var(--ui-calendar-general-text)]", Icon: CalendarDays },
};

export const CALENDAR_TASK_TONE = "border-[var(--ui-calendar-task-border)] bg-[var(--ui-calendar-task-surface)] text-[var(--ui-calendar-task-text)]";
export const CALENDAR_TIME_OFF_ICON = UserRoundMinus;
export const CALENDAR_APPROVED_TIME_OFF_TONE = "border-l-[var(--ui-success-accent)] bg-[var(--ui-success-surface)] text-[var(--ui-success-text)]";

/**
 * Mirrors the fields exposed by EventForm and persisted for each event type.
 * Keep this presentation mapping beside the semantic type mapping so every
 * Calendar view reaches the same detail behavior.
 */
export const CALENDAR_EVENT_DETAIL_CONFIG: Record<CalendarEventType, CalendarEventDetailConfig> = {
  general: { sections: ["project", "invitations", "location", "meetingUrl", "recurrence"], invitationLabel: "invitees" },
  meeting: { sections: ["project", "invitations", "meetingMode", "location", "meetingUrl"], invitationLabel: "participants" },
  interview: { sections: ["assignee", "meetingUrl"], assigneeLabel: "interviewer" },
  site_visit: { sections: ["project", "participants", "location"] },
  business_trip: { sections: ["project", "destination", "participants"] },
  presentation: { sections: ["project", "invitations", "meetingMode", "location", "meetingUrl"], invitationLabel: "participants" },
  internal_review: { sections: ["project", "invitations", "location", "meetingUrl", "recurrence"], invitationLabel: "invitees" },
  work_makeup: { sections: ["organizer", "linkedDayOff"], organizerLabel: "employee" },
};

export function getCalendarEventTypeConfig(eventType: CalendarEventType): CalendarEventTypeConfig {
  return CALENDAR_EVENT_TYPE_CONFIG[eventType];
}

export function getCalendarEventDetailConfig(eventType: CalendarEventType): CalendarEventDetailConfig {
  return CALENDAR_EVENT_DETAIL_CONFIG[eventType];
}
