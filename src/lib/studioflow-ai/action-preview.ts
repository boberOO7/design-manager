import "server-only";

import { getLocale, getTranslations } from "next-intl/server";
import { getInclusiveAllDayEndDate } from "@/lib/calendar-event-form";
import { createClient } from "@/lib/supabase/server";
import type { StudioFlowAction } from "./action-inputs";
import type { DomainPreview, StoredDomainAction } from "./domain-tools";

export async function describeStoredAction(action: StudioFlowAction | StoredDomainAction): Promise<Pick<DomainPreview, "summary" | "fields">> {
  if ("kind" in action) {
    const { summary, fields } = action.preview;
    return { summary, fields: fields.filter(({ value }) => Boolean(value)) };
  }
  const t = await getTranslations("AiIntegrationActions");
  const details = await legacyActionDetails(action);
  return {
    summary: t(action.operation),
    fields: details.flatMap(([label, value]) => label && value ? [{ label, value }] : []),
  };
}

async function legacyActionDetails(action: StudioFlowAction) {
  const t = await getTranslations("AiIntegrationActions");
  const locale = await getLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Kyiv" });
  const dateOnly = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "Europe/Kyiv" });
  const peopleIds = action.operation === "create_calendar_event" ? action.request.attendeeIds
    : action.operation === "create_task" && action.request.assigneeId ? [action.request.assigneeId] : [];
  const members = peopleIds.length ? await (await createClient()).from("profiles").select("id,full_name").in("id", peopleIds) : null;
  const names = new Map(members?.data?.map((member) => [member.id, member.full_name]));
  const people = peopleIds.map((id) => names.get(id) ?? id).join(", ");
  const recurrence = action.operation === "create_calendar_event" && action.request.recurrenceRule
    ? [
      t("recurrenceEvery", {
        interval: action.request.recurrenceRule.interval,
        frequency: t(`recurrenceFrequency_${action.request.recurrenceRule.frequency}`),
      }),
      ...(action.request.recurrenceRule.weekdays.length ? [t("recurrenceWeekdays", {
        days: action.request.recurrenceRule.weekdays.map((weekday) => new Intl.DateTimeFormat(locale, {
          weekday: "long", timeZone: "UTC",
        }).format(new Date(Date.UTC(2026, 10, 29 + weekday)))).join(", "),
      })] : []),
      ...(action.request.recurrenceRule.endsOn ? [t("recurrenceEndsOn", {
        date: dateOnly.format(new Date(`${action.request.recurrenceRule.endsOn}T12:00:00Z`)),
      })] : []),
      ...(action.request.recurrenceRule.occurrenceCount ? [t("recurrenceOccurrences", {
        count: action.request.recurrenceRule.occurrenceCount,
      })] : []),
      ...(!action.request.allDay ? [t("recurrenceTimeZone", {
        timeZone: action.request.recurrenceRule.timeZone ?? "Europe/Kyiv",
      })] : []),
    ].join(" · ")
    : null;
  switch (action.operation) {
    case "create_task":
      return [
        [t("project"), action.projectName], [t("name"), action.request.title],
        [t("stage"), action.request.stage], [t("priority"), action.request.priority],
        [t("assignee"), people], [t("description"), action.request.description],
        [t("milestones"), action.request.deadlines.map(({ targetStatus, dueDate }) =>
          `${t(`status_${targetStatus}`)} — ${dateOnly.format(new Date(`${dueDate}T12:00:00Z`))}`).join("\n")],
        [t("checklist"), action.request.checklist.map(({ title, weight }) => `${title} (${t("weight")}: ${weight})`).join("\n")],
      ];
    case "update_task_status":
      return [[t("project"), action.projectName], [t("task"), action.taskTitle],
        [t("currentStatus"), action.currentStatus], [t("newStatus"), action.request.status]];
    case "add_task_comment":
      return [[t("project"), action.projectName], [t("task"), action.taskTitle], [t("comment"), action.request.body]];
    case "create_calendar_event":
      return [
        [t("name"), action.request.title], [t("project"), action.projectName],
        [t("eventType"), t(`event_${action.request.eventType}`)],
        ...(action.request.eventType === "general" ? [[t("allDay"), t(action.request.allDay ? "yes" : "no")]] : []),
        [t("startsAt"), action.request.allDay
          ? dateOnly.format(new Date(action.request.startsAt)) : date.format(new Date(action.request.startsAt))],
        [t("endsAt"), action.request.allDay
          ? dateOnly.format(new Date(`${getInclusiveAllDayEndDate(action.request.endsAt)}T12:00:00Z`))
          : date.format(new Date(action.request.endsAt))],
        ...(action.request.meetingMode ? [[t("meetingMode"), t(`mode_${action.request.meetingMode}`)]] : []),
        [t("location"), action.request.location], [t("attendees"), people],
        ...(recurrence ? [[t("recurrence"), recurrence]] : []),
        [t("meetingUrl"), action.request.meetingUrl], [t("description"), action.request.description],
      ];
  }
}

