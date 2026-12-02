import { DEFAULT_CALENDAR_FILTERS, getCalendarRange, instantToDateOnly } from "@/lib/calendar";
import type { CalendarFilters, CalendarItem, CalendarView } from "@/types/calendar";

const filterParams = [
  ["events", "events"],
  ["projectDeadlines", "projects"],
  ["taskDeadlines", "tasks"],
  ["loggedWork", "loggedWork"],
  ["plannedWork", "plannedWork"],
  ["ownTasks", "ownTasks"],
  ["otherTasks", "otherTasks"],
  ["timeOff", "timeOff"],
  ["birthdays", "birthdays"],
  ["teamAnniversaries", "anniversaries"],
  ["salaryPayments", "payments"],
  ["studioDaysOff", "daysOff"],
  ["mine", "mine"],
  ["projectId", "project"],
  ["personId", "person"],
] as const satisfies ReadonlyArray<readonly [keyof CalendarFilters, string]>;

export function resolveCalendarFilters(searchParams: Pick<URLSearchParams, "has" | "getAll">, saved: string, isAdmin: boolean): CalendarFilters {
  // Explicit URL filters describe the whole selection, so shared links stay independent of saved preferences.
  const params = filterParams.some(([, name]) => searchParams.has(name)) ? searchParams : new URLSearchParams(saved);
  const filters = { ...DEFAULT_CALENDAR_FILTERS };
  for (const [key, name] of filterParams) {
    const values = params.getAll(name);
    if (values.length !== 1) continue;
    const [value] = values;
    if (key === "projectId" || key === "personId") filters[key] = value;
    else if (value === "0" || value === "1") filters[key] = value === "1";
  }
  filters.salaryPayments &&= isAdmin;
  return filters;
}

export function writeCalendarFilterParams(params: URLSearchParams, filters: CalendarFilters, isAdmin: boolean) {
  for (const [key, name] of filterParams) {
    params.delete(name);
    if (key === "salaryPayments" && !isAdmin) continue;
    const value = filters[key];
    if (value !== DEFAULT_CALENDAR_FILTERS[key]) {
      params.set(name, typeof value === "boolean" ? (value ? "1" : "0") : value);
    }
  }
  return params;
}

export function resolveCalendarSelection(requestedView: unknown, requestedDate: unknown, fallbackDate = instantToDateOnly(new Date().toISOString())) {
  const view: CalendarView = requestedView === "month" || requestedView === "week" || requestedView === "day" || requestedView === "agenda" ? requestedView : "week";
  const date = typeof requestedDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? requestedDate : fallbackDate;
  return { view, date };
}

/** One authorized snapshot covers every tab, including a late-month Agenda. */
export function getCalendarWorkspaceRange(anchor: string) {
  const month = getCalendarRange("month", anchor);
  const agenda = getCalendarRange("agenda", anchor);
  return { start: month.start, end: month.end > agenda.end ? month.end : agenda.end };
}

export function getCalendarPendingCount(items: CalendarItem[], range: ReturnType<typeof getCalendarRange>) {
  return items.filter((item) => item.source === "time_off_request_admin" && item.status === "pending" && item.startDate <= range.end && item.endDate >= range.start).length;
}
