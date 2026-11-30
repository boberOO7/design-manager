import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { calendarOverrideActions, validateCalendarOccurrenceStart } from "./calendar-overrides";

describe("StudioFlow recurring calendar occurrence overrides", () => {
  it("registers separate edit and cancel actions on one guarded event insert", () => {
    expect(calendarOverrideActions.map(({ name, endpoint, adminOnly }) => [name, endpoint, adminOnly])).toEqual([
      ["edit_calendar_occurrence", "POST /rest/v1/calendar_events", undefined],
      ["cancel_calendar_occurrence", "POST /rest/v1/calendar_events", undefined],
    ]);
  });

  it("resolves the occurrence start in the series timezone across a DST change", () => {
    const occurrence = validateCalendarOccurrenceStart(
      "2026-03-23T07:00:00.000Z",
      "2026-03-23T08:00:00.000Z",
      false,
      { frequency: "weekly", interval: 1, weekdays: [1], endsOn: null, occurrenceCount: null, timeZone: "Europe/Kyiv" },
      "2026-03-30T06:00:00.000Z",
    );
    expect(occurrence.date).toBe("2026-03-30");
    expect(occurrence.expectedBounds).toEqual({
      startsAt: "2026-03-30T06:00:00.000Z",
      endsAt: "2026-03-30T07:00:00.000Z",
    });
  });

  it("rejects timestamps that are not the actual start of a recurrence", () => {
    expect(() => validateCalendarOccurrenceStart(
      "2026-03-23T07:00:00.000Z",
      "2026-03-23T08:00:00.000Z",
      false,
      { frequency: "weekly", interval: 1, weekdays: [1], endsOn: null, occurrenceCount: null, timeZone: "Europe/Kyiv" },
      "2026-03-30T07:00:00.000Z",
    )).toThrow("does not match");
    expect(() => validateCalendarOccurrenceStart(
      "2026-03-23T07:00:00.000Z",
      "2026-03-23T08:00:00.000Z",
      false,
      { frequency: "weekly", interval: 1, weekdays: [1], endsOn: null, occurrenceCount: null, timeZone: "Europe/Kyiv" },
      "2026-04-01T06:00:00.000Z",
    )).toThrow("belongs to this event series");
  });
});
