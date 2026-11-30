import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { calendarOperationalActions, parseOperationalCalendarEvent } from "./calendar-operational-actions";

const employeeId = "10000000-0000-4000-8000-000000000001";
const adminId = "10000000-0000-4000-8000-000000000002";
const projectId = "10000000-0000-4000-8000-000000000003";

const base = {
  eventType: "site_visit" as const,
  title: "Site visit · River House",
  projectId,
  startsAt: "2026-12-02T09:00:00+02:00",
  endsAt: "2026-12-02T10:00:00+02:00",
  allDay: false,
  participantIds: [adminId],
  location: "",
  description: "",
  compensatesTimeOffRequestId: null,
};

describe("StudioFlow operational calendar actions", () => {
  it("registers the supported action names on exact guarded RPCs", () => {
    expect(calendarOperationalActions.map(({ name, endpoint, adminOnly }) => [name, endpoint, adminOnly])).toEqual([
      ["create_operational_calendar_event", "POST /rest/v1/rpc/create_mcp_operational_calendar_event", undefined],
      ["replace_calendar_event_participants", "POST /rest/v1/rpc/replace_mcp_calendar_event_participants", undefined],
    ]);
  });

  it("uses the employee's own participant identity and drops non-applicable side effects", () => {
    const parsed = parseOperationalCalendarEvent({ ...base, participantIds: [] }, {
      userId: employeeId, studioId: "10000000-0000-4000-8000-000000000004", isAdmin: false,
    });
    expect(parsed.participantIds).toEqual([employeeId]);
    expect(parsed.attendeeIds).toEqual([]);
    expect(parsed.recurrenceRule).toBeNull();
  });

  it("rejects an employee request to assign another participant", () => {
    expect(() => parseOperationalCalendarEvent(base, {
      userId: employeeId, studioId: "10000000-0000-4000-8000-000000000004", isAdmin: false,
    })).toThrow("Employees may assign only themselves");
  });

  it("keeps work makeup employee-only and applies the canonical work makeup rules", () => {
    const request = {
      ...base,
      eventType: "work_makeup" as const,
      title: "Work makeup",
      projectId: null,
      participantIds: [],
      compensatesTimeOffRequestId: null,
      allDay: true,
      startsAt: "2026-12-02T00:00:00+02:00",
      endsAt: "2026-12-03T00:00:00+02:00",
    };
    expect(() => parseOperationalCalendarEvent(request, {
      userId: adminId, studioId: "10000000-0000-4000-8000-000000000004", isAdmin: true,
    })).toThrow("not available for your role");
    expect(parseOperationalCalendarEvent(request, {
      userId: employeeId, studioId: "10000000-0000-4000-8000-000000000004", isAdmin: false,
    }).participantIds).toEqual([]);
    expect(() => parseOperationalCalendarEvent({ ...request, startsAt: base.startsAt }, {
      userId: employeeId, studioId: "10000000-0000-4000-8000-000000000004", isAdmin: false,
    })).toThrow("midnight in Europe/Kyiv");
  });

  it("uses canonical validation for same-day timed site visits", () => {
    expect(() => parseOperationalCalendarEvent({ ...base, endsAt: "2026-12-03T10:00:00+02:00" }, {
      userId: adminId, studioId: "10000000-0000-4000-8000-000000000004", isAdmin: true,
    })).toThrow("same local calendar day");
  });
});
