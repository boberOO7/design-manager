import { describe, expect, it } from "vitest";
import { addCalendarDays, DEFAULT_CALENDAR_FILTERS, getCalendarRange } from "./calendar";
import { getCalendarPendingCount, getCalendarWorkspaceRange, resolveCalendarFilters, resolveCalendarSelection, writeCalendarFilterParams } from "./calendar-navigation";
import type { CalendarItem } from "@/types/calendar";

const request = (startDate: string, endDate = startDate, status: "pending" | "approved" = "pending"): CalendarItem => ({
  source: "time_off_request_admin", id: startDate, key: startDate, title: "Request", allDay: true,
  startDate, endDate, projectId: null, personIds: ["user"], subjectUserId: "user", subjectName: "User",
  requestType: "vacation", status, startTime: null, endTime: null, privateNote: null,
  reviewNote: null, reviewedBy: null, reviewedAt: null, isOwn: false,
});

describe("Calendar navigation coverage", () => {
  it("round-trips every filter for a reload and a new visit without filter parameters", () => {
    const filters = {
      events: false, projectDeadlines: false, taskDeadlines: true, loggedWork: false, plannedWork: false,
      ownTasks: false, otherTasks: false, timeOff: false, birthdays: false, teamAnniversaries: false,
      salaryPayments: false, studioDaysOff: false, projectId: "project-id", personId: "person-id", mine: true,
    };
    const saved = writeCalendarFilterParams(new URLSearchParams(), filters, true).toString();
    const url = writeCalendarFilterParams(new URLSearchParams("view=week&event=event-id&events=1&events=1"), filters, true);
    expect(resolveCalendarFilters(new URLSearchParams(), saved, true)).toEqual(filters);
    expect(resolveCalendarFilters(new URLSearchParams(url.toString()), "", true)).toEqual(filters);
    expect(url.get("view")).toBe("week");
    expect(url.get("event")).toBe("event-id");
    expect(url.getAll("events")).toEqual(["0"]);
  });

  it("lets explicit links override saved filters, and resets to defaults", () => {
    const saved = "events=0&tasks=1&otherTasks=0&project=project-id";
    expect(resolveCalendarFilters(new URLSearchParams("date=2026-11-30&mine=1"), saved, true))
      .toEqual({ ...DEFAULT_CALENDAR_FILTERS, mine: true });
    expect(resolveCalendarFilters(new URLSearchParams("payments=1"), saved, false).salaryPayments).toBe(false);
    const reset = writeCalendarFilterParams(new URLSearchParams(saved), DEFAULT_CALENDAR_FILTERS, true);
    expect(reset.toString()).toBe("");
    expect(resolveCalendarFilters(new URLSearchParams(), reset.toString(), true)).toEqual(DEFAULT_CALENDAR_FILTERS);
  });

  it("covers every view for every anchor, including leap days and year boundaries", () => {
    for (let anchor = "2024-01-01"; anchor <= "2024-12-31"; anchor = addCalendarDays(anchor, 1)) {
      const loaded = getCalendarWorkspaceRange(anchor);
      for (const view of ["month", "week", "agenda"] as const) {
        const visible = getCalendarRange(view, anchor);
        expect(loaded.start <= visible.start, `${anchor}:${view}:start`).toBe(true);
        expect(loaded.end >= visible.end, `${anchor}:${view}:end`).toBe(true);
      }
    }
  });

  it("includes the late-month agenda beyond the month grid without loading an arbitrary extra month", () => {
    expect(getCalendarWorkspaceRange("2026-11-30")).toEqual({ start: "2026-10-26", end: "2026-12-29" });
    expect(getCalendarWorkspaceRange("2026-11-01")).toEqual(getCalendarRange("month", "2026-11-01"));
  });

  it("uses the same validated URL selection on initial load and local history changes", () => {
    expect(resolveCalendarSelection("month", "2026-11-30")).toEqual({ view: "month", date: "2026-11-30" });
    expect(resolveCalendarSelection("agenda", "2026-11-30")).toEqual({ view: "agenda", date: "2026-11-30" });
    expect(resolveCalendarSelection(["month", "week"], ["2026-11-30"], "2026-11-11")).toEqual({ view: "week", date: "2026-11-11" });
    expect(resolveCalendarSelection("unknown", "bad", "2026-11-11")).toEqual({ view: "week", date: "2026-11-11" });
  });

  it("keeps the pending badge scoped to the visible range despite the broader snapshot", () => {
    const items = [request("2026-11-08", "2026-11-09"), request("2026-11-15"), request("2026-11-16"), request("2026-11-11", "2026-11-11", "approved")];
    expect(getCalendarPendingCount(items, getCalendarRange("week", "2026-11-11"))).toBe(2);
    expect(getCalendarPendingCount(items, getCalendarRange("month", "2026-11-11"))).toBe(3);
  });
});
