import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { calendarEventDetailsInput, listCalendarEventsInput } from "./calendar";
import { listWorkNotificationsInput, notificationSummary } from "./notifications";
import { listTimeOffInput } from "./time-off";

describe("calendar, time-off, and notification MCP read contracts", () => {
  it("bounds calendar ranges and excludes CRM interview event types", () => {
    const base = { start: "2026-11-01", end: "2026-11-20" };
    expect(listCalendarEventsInput.safeParse(base).success).toBe(true);
    expect(listCalendarEventsInput.safeParse({ ...base, end: "2027-03-01" }).success).toBe(false);
    expect(listCalendarEventsInput.safeParse({ ...base, eventType: "interview" }).success).toBe(false);
  });

  it("accepts only a stable event identifier for details", () => {
    expect(calendarEventDetailsInput.safeParse({ eventId: "4c40f10e-f363-4b53-a20a-833882f2abc1" }).success).toBe(true);
    expect(calendarEventDetailsInput.safeParse({ eventId: "calendar-event" }).success).toBe(false);
    expect(calendarEventDetailsInput.safeParse({ eventId: "4c40f10e-f363-4b53-a20a-833882f2abc1", limit: 50, offset: 5000 }).success).toBe(true);
    expect(calendarEventDetailsInput.safeParse({ eventId: "4c40f10e-f363-4b53-a20a-833882f2abc1", limit: 51 }).success).toBe(false);
  });

  it("keeps paged calendar filters and notification summaries bounded and content-safe", () => {
    expect(listCalendarEventsInput.safeParse({ start: "2026-11-01", end: "2026-11-30", limit: 50, offset: 5000, personId: "4c40f10e-f363-4b53-a20a-833882f2abc1" }).success).toBe(true);
    expect(listCalendarEventsInput.safeParse({ start: "2026-11-01", end: "2026-11-30", limit: 51 }).success).toBe(false);
    expect(notificationSummary("time_off_request_approved")).toBe("Time-off request approved");
    expect(notificationSummary("unknown_private_payload")).toBe("Work notification");
  });

  it("bounds time-off and notification periods and rejects reversed intervals", () => {
    expect(listTimeOffInput.safeParse({ start: "2026-11-01", end: "2026-11-30" }).success).toBe(true);
    expect(listTimeOffInput.safeParse({ start: "2026-11-01", end: "2027-02-01" }).success).toBe(false);
    expect(listTimeOffInput.safeParse({ start: "2026-11-30", end: "2026-11-01" }).success).toBe(false);
    expect(listWorkNotificationsInput.safeParse({ since: "2026-11-20T00:00:00Z", until: "2026-11-21T00:00:00Z" }).success).toBe(true);
    expect(listWorkNotificationsInput.safeParse({ since: "2026-11-21T00:00:00Z", until: "2026-11-20T00:00:00Z" }).success).toBe(false);
  });
});
