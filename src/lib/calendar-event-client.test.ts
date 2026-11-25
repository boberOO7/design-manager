import { afterEach, describe, expect, it, vi } from "vitest";
import { getCalendarEventErrorFields, saveCalendarEvent } from "./calendar-event-client";
import { createCalendarEventFormValues, toCalendarEventMutationPayload } from "./calendar-event-form";

afterEach(() => vi.unstubAllGlobals());

describe("Calendar event mutation feedback", () => {
  it("retains field names from permission and date validation responses", () => {
    expect(getCalendarEventErrorFields({ success: false, fieldErrors: { eventType: "Admin only", startsAt: "Invalid start", endsAt: "Invalid range" } })).toEqual(["eventType", "startsAt", "endsAt"]);
  });

  it.each([null, undefined, "Failed", false, { success: true }, { formError: "Denied" }, { fieldErrors: null }, { fieldErrors: [] }, { fieldErrors: "Invalid" }])("safely handles a response without structured field errors (%j)", (result) => {
    expect(getCalendarEventErrorFields(result)).toEqual([]);
  });

  it.each([undefined, "isolated-event"])("uses the current mutation transport for %s without altering form dates or recurrence", async (id) => {
    const payload = toCalendarEventMutationPayload({ ...createCalendarEventFormValues(undefined, "2026-11-10"), recurrenceRule: { frequency: "weekly", interval: 1, weekdays: [2], endsOn: null, occurrenceCount: 3 } }, "Europe/Kyiv");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ success: false, fieldErrors: { endsAt: "Invalid range" } }), { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);
    const { response, result } = await saveCalendarEvent(id, payload);
    expect(response.ok).toBe(false);
    expect(getCalendarEventErrorFields(result)).toEqual(["endsAt"]);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(id ? `/api/calendar/events/${id}` : "/api/calendar/events", { method: id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  });
});
