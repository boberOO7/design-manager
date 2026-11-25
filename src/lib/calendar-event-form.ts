import { addCalendarDays, instantToDateOnly, instantToWallInput, parseDateOnly, zonedWallTimeToIso } from "./calendar";
import { updateLinkedStartDate, updateLinkedStartTime } from "./calendar-form-range";
import { getWorkMakeupMinutes } from "./time-off-compensation";
import type { CalendarCoreData, CalendarEventType, CalendarItem, CalendarProject, MeetingMode } from "../types/calendar";
import type { RecurrenceRule } from "./calendar-recurrence";

export type CalendarEventFormValues = {
  title: string;
  eventType: CalendarEventType;
  projectId: string;
  allDay: boolean;
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  attendeeIds: string[];
  participantIds: string[];
  location: string;
  meetingUrl: string;
  meetingMode: MeetingMode;
  description: string;
  recurrenceRule?: RecurrenceRule | null;
  compensatesTimeOffRequestId?: string;
  assigneeId?: string;
  recruitingCycleId?: string;
};

export type CalendarEventFormRange = Pick<CalendarEventFormValues, "startDate" | "endDate" | "startTime" | "endTime">;

export function canEditCalendarEvent(item: Extract<CalendarItem, { source: "calendar_event" }>, access: Pick<CalendarCoreData, "currentUserId" | "isAdmin">): boolean {
  return access.isAdmin || (item.organizer.id === access.currentUserId && item.eventType !== "interview");
}

export function groupCalendarEventProjects(projects: readonly CalendarProject[]): { current: CalendarProject[]; completed: CalendarProject[] } {
  return {
    current: projects.filter((project) => project.status !== "completed" && project.status !== "archived"),
    completed: projects.filter((project) => project.status === "completed"),
  };
}

export function isCalendarEventInviteeSelectable(eventType: CalendarEventType, personId: string, organizerId: string): boolean {
  return eventType === "general" || eventType === "meeting" || eventType === "presentation" || personId !== organizerId;
}

export function getCalendarEventTypeAttendees(eventType: CalendarEventType, attendeeIds: string[], creatorId: string): string[] {
  return eventType === "meeting" || eventType === "presentation"
    ? [...new Set([...attendeeIds, creatorId])] : attendeeIds;
}

export function updateEventStartDate(values: CalendarEventFormValues, startDate: string, endDateLinked: boolean): CalendarEventFormValues {
  return { ...values, ...updateLinkedStartDate(values, startDate, endDateLinked) };
}

export function updateEventStartTime(values: CalendarEventFormValues, startTime: string, endTimeLinked: boolean): CalendarEventFormValues {
  return { ...values, ...updateLinkedStartTime(values, startTime, endTimeLinked) };
}

function splitWallDateTime(value: string): { date: string; time: string } {
  const [date, time] = value.split("T");
  if (!date || !time) throw new Error("Invalid local date and time");
  return { date, time };
}

export function getAllDayEventBounds(startDate: string, endDate: string): { startsAt: string; endsAt: string } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate) || endDate < startDate) {
    throw new Error("Invalid all-day date range");
  }

  return {
    startsAt: zonedWallTimeToIso(`${startDate}T00:00`),
    endsAt: zonedWallTimeToIso(`${addCalendarDays(endDate, 1)}T00:00`),
  };
}

export function getInclusiveAllDayEndDate(endsAt: string): string {
  return addCalendarDays(instantToDateOnly(endsAt), -1);
}

export function createCalendarEventFormValues(
  item: Extract<CalendarItem, { source: "calendar_event" }> | undefined,
  baseDate: string,
  timeZone = "Europe/Kyiv",
  initialRange?: CalendarEventFormRange,
): CalendarEventFormValues {
  const start = item ? splitWallDateTime(instantToWallInput(item.startsAt, timeZone)) : { date: baseDate, time: "09:00" };
  const end = item ? splitWallDateTime(instantToWallInput(item.endsAt, timeZone)) : { date: baseDate, time: "10:00" };

  return {
    title: item?.title ?? "",
    eventType: item?.eventType ?? "general",
    projectId: item?.projectId ?? "",
    allDay: item?.allDay ?? false,
    startDate: item?.allDay ? item.startDate : start.date,
    endDate: item?.allDay ? item.endDate : end.date,
    startTime: start.time,
    endTime: end.time,
    attendeeIds: item?.invitees.map((person) => person.id) ?? [],
    participantIds: item?.eventType === "site_visit" && !item.participants.length && item.assigneeId ? [item.assigneeId] : item?.participants.map((person) => person.id) ?? [],
    location: item?.location ?? "",
    meetingUrl: item?.meetingUrl ?? "",
    meetingMode: item?.meetingMode ?? "offline",
    description: item?.description ?? "",
    recurrenceRule: item?.recurrenceRule ?? null,
    compensatesTimeOffRequestId: item?.compensatesTimeOffRequestId ?? "",
    assigneeId: item?.assigneeId ?? "",
    recruitingCycleId: item?.recruitingCycleId ?? "",
    ...(!item ? initialRange : undefined),
  };
}

export function toCalendarEventMutationPayload(values: CalendarEventFormValues, timeZone = "Europe/Kyiv") {
  const isSameDayTimedType = values.eventType === "meeting" || values.eventType === "presentation" || values.eventType === "interview";
  const bounds = values.allDay
    ? getAllDayEventBounds(values.startDate, values.endDate)
    : {
      startsAt: zonedWallTimeToIso(`${values.startDate}T${values.startTime}`, timeZone),
      endsAt: zonedWallTimeToIso(`${isSameDayTimedType ? values.startDate : values.endDate}T${values.endTime}`, timeZone),
    };

  return {
    title: values.title,
    eventType: values.eventType,
    projectId: values.projectId || null,
    allDay: values.allDay,
    ...bounds,
    attendeeIds: values.attendeeIds,
    participantIds: values.participantIds,
    location: values.location,
    meetingUrl: values.meetingUrl,
    meetingMode: values.meetingMode,
    description: values.description,
    recurrenceRule: values.recurrenceRule ? { ...values.recurrenceRule, ...(!values.allDay ? { timeZone } : {}) } : null,
    compensatesTimeOffRequestId: values.compensatesTimeOffRequestId || null,
    recruitingCycleId: values.eventType === "interview" ? values.recruitingCycleId || null : null,
    assigneeId: values.eventType === "site_visit" ? null : values.assigneeId || null,
  };
}

export function getSiteVisitTitle(projectName: string, locale: string): string {
  return locale.startsWith("uk") ? `Виїзд на об'єкт · ${projectName}` : `Site visit · ${projectName}`;
}

export function getBusinessTripTitle(projectName: string, locale: string): string {
  return locale.startsWith("uk") ? `Відрядження · ${projectName}` : `Business trip · ${projectName}`;
}

export function getWorkMakeupTitle(
  values: CalendarEventFormValues,
  locale: string,
  dayOff?: { startDate: string; remainingMinutes: number; previousContributionMinutes?: number } | null,
  timeZone = "Europe/Kyiv",
): string {
  if (!dayOff) return locale.startsWith("uk") ? "Відпрацювання" : "Work makeup";

  const payload = toCalendarEventMutationPayload(values, timeZone);
  const compensatedMinutes = getWorkMakeupMinutes({ startsAt: payload.startsAt, endsAt: payload.endsAt, allDay: payload.allDay });
  const remainingMinutes = dayOff.remainingMinutes + (dayOff.previousContributionMinutes ?? 0);
  const partial = compensatedMinutes < remainingMinutes;
  const date = new Intl.DateTimeFormat(locale, { year: "numeric", month: "long", day: "numeric" }).format(parseDateOnly(dayOff.startDate));

  if (locale.startsWith("uk")) return `${partial ? "Часткове відпрацювання" : "Відпрацювання"} за ${date}`;
  return `${partial ? "Partial work makeup" : "Work makeup"} for ${date}`;
}
