import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/google-calendar/queue", () => ({ scheduleGoogleCalendarReconciliation: vi.fn() }));
const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: mocks.from, rpc: mocks.rpc }) }));

import { calendarEventEditActions } from "./calendar-event-edit";

const actorId = "73000000-0000-4000-8000-000000000001";
const studioId = "73000000-0000-4000-8000-000000000002";
const eventId = "73000000-0000-4000-8000-000000000003";
const inviteeId = "73000000-0000-4000-8000-000000000004";
const actor = { userId: actorId, studioId, isAdmin: false };
const event = {
  id: eventId, studio_id: studioId, title: "Review", event_type: "general", project_id: null,
  all_day: false, starts_at: "2026-12-03T08:00:00Z", ends_at: "2026-12-03T09:00:00Z",
  description: null, location: null, meeting_url: null, meeting_mode: null,
  recurrence_rule: null, series_id: null, cancelled_at: null, organizer_id: actorId, updated_at: "2026-12-02T08:00:00Z",
};
const edit = calendarEventEditActions[0];

function resultForTable(table: string, eventData: object = event, invitees = [inviteeId]) {
  const query = {
    select: () => query,
    eq: () => query,
    order: () => table === "calendar_event_invites" ? Promise.resolve({ data: invitees.map((user_id) => ({ user_id })), error: null }) : query,
    maybeSingle: async () => ({ data: eventData, error: null }),
    in: async () => ({ data: [{ user_id: inviteeId, profile: { full_name: "Alex" } }], error: null }),
  };
  return query;
}

describe("MCP calendar event editing", () => {
  it("preserves current invitees when editing event details only", async () => {
    mocks.from.mockImplementation(resultForTable);
    const preview = await edit.prepare({ eventId, title: "Planning", description: "Agenda" }, actor);
    expect(preview.snapshot).toMatchObject({ requestedInviteeIds: [inviteeId], inviteeIds: [inviteeId] });
    expect(preview.fields).toContainEqual({ label: "New title", value: "Planning" });
  });

  it.each([{ recurrence_rule: { frequency: "weekly" } }, { event_type: "interview" }])("rejects an unsupported event (%j)", async (patch) => {
    mocks.from.mockImplementation((table: string) => resultForTable(table, { ...event, ...patch }));
    await expect(edit.prepare({ eventId, title: "Planning" }, actor)).rejects.toThrow(/single events/);
  });

  it("keeps explicit organizer invitations and omitted fields when an administrator edits another member’s event", async () => {
    mocks.from.mockImplementation((table: string) => resultForTable(
      table, { ...event, organizer_id: inviteeId, description: "Existing agenda" }, [actorId, inviteeId]));
    const preview = await edit.prepare({ eventId, attendeeIds: [inviteeId, actorId, inviteeId] }, { ...actor, isAdmin: true });
    expect(preview.snapshot).toMatchObject({
      requestedInviteeIds: [actorId, inviteeId], details: { title: "Review", description: "Existing agenda" },
    });
  });

  it("uses the guarded RPC only with a valid prepared snapshot and the same invitee set", async () => {
    mocks.from.mockImplementation(resultForTable);
    mocks.rpc.mockResolvedValue({ data: eventId, error: null });
    const preview = await edit.prepare({ eventId, title: "Planning" }, actor);
    await expect(edit.execute({ eventId, title: "Planning" }, actor, {
      intentId: eventId, origin: "http://localhost", snapshot: preview.snapshot,
    })).resolves.toMatchObject({ status: "completed" });
    expect(mocks.rpc).toHaveBeenCalledWith("edit_mcp_calendar_event");
    await expect(edit.execute({ eventId, title: "Planning", attendeeIds: [] }, actor, {
      intentId: eventId, origin: "http://localhost", snapshot: preview.snapshot,
    })).resolves.toMatchObject({ status: "failed" });
  });
});
