import { describe, expect, it } from "vitest";
import { createCalendarEventActionInput, createTaskActionInput, storedActionSchema, calendarEventPayload } from "./action-inputs";

const uuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const idempotencyKey = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("StudioFlow AI action payloads", () => {
  it("defaults legacy task payloads and normalizes milestone and checklist entries", () => {
    const legacy = storedActionSchema.parse({
      operation: "create_task",
      request: { projectId: uuid, title: "Task", stage: "stage_1", priority: "normal" },
      projectName: "Project",
    });
    expect(legacy.operation === "create_task" && legacy.request).toMatchObject({ deadlines: [], checklist: [] });

    const parsed = createTaskActionInput.parse({
      projectId: uuid,
      title: "Task",
      stage: "stage_1",
      priority: "normal",
      deadlines: [{ targetStatus: "internal_review", dueDate: "2026-12-10" }],
      checklist: [{ title: "Review", weight: 2 }, { title: "Ship" }],
      idempotencyKey,
    });
    expect(parsed.deadlines).toEqual([{ targetStatus: "internal_review", dueDate: "2026-12-10" }]);
    expect(parsed.checklist).toEqual([{ title: "Review", weight: 2 }, { title: "Ship", weight: 1 }]);
    expect(createTaskActionInput.safeParse({ ...parsed, deadlines: [
      { targetStatus: "review", dueDate: "2026-12-10" },
      { targetStatus: "review", dueDate: "2026-12-11" },
    ] }).success).toBe(false);
  });

  it("defaults legacy calendar events to offline meetings", () => {
    const legacy = storedActionSchema.parse({
      operation: "create_calendar_event",
      request: {
        title: "Meeting",
        startsAt: "2026-12-10T09:00:00+02:00",
        endsAt: "2026-12-10T10:00:00+02:00",
        location: "Studio",
        attendeeIds: [],
      },
    });
    expect(legacy.operation === "create_calendar_event" && legacy.request).toMatchObject({
      eventType: "meeting", allDay: false, meetingMode: "offline",
    });
  });

  it("validates new general and online meeting event details through the calendar contract", () => {
    const general = createCalendarEventActionInput.parse({
      title: "Studio day",
      startsAt: "2026-12-10T00:00:00+02:00",
      endsAt: "2026-12-11T00:00:00+02:00",
      eventType: "general",
      allDay: true,
      description: "Planning",
      idempotencyKey,
    });
    expect(general.meetingMode).toBeNull();
    expect(calendarEventPayload(general)).toMatchObject({
      eventType: "general", allDay: true, meetingMode: null, description: "Planning", location: "",
    });

    const online = createCalendarEventActionInput.parse({
      title: "Call",
      startsAt: "2026-12-10T09:00:00+02:00",
      endsAt: "2026-12-10T10:00:00+02:00",
      eventType: "presentation",
      meetingMode: "online",
      meetingUrl: "https://example.com/meeting",
      idempotencyKey,
    });
    expect(online.meetingMode).toBe("online");
    expect(calendarEventPayload(online)).toMatchObject({
      eventType: "presentation", meetingMode: "online", meetingUrl: "https://example.com/meeting",
    });
    expect(createCalendarEventActionInput.safeParse({
      title: "Invalid online meeting",
      startsAt: "2026-12-10T09:00:00+02:00",
      endsAt: "2026-12-10T10:00:00+02:00",
      eventType: "meeting",
      meetingMode: "online",
      location: "Studio",
      idempotencyKey,
    }).success).toBe(false);
  });

  it("keeps recurring general events on the canonical calendar contract", () => {
    const recurring = createCalendarEventActionInput.parse({
      title: "Weekly studio review",
      startsAt: "2026-12-07T09:00:00+02:00",
      endsAt: "2026-12-07T10:00:00+02:00",
      eventType: "general",
      allDay: false,
      recurrenceRule: {
        frequency: "weekly",
        interval: 2,
        weekdays: [1],
        endsOn: "2027-01-31",
        occurrenceCount: null,
      },
      idempotencyKey,
    });

    expect(calendarEventPayload(recurring).recurrenceRule).toEqual({
      timeZone: "Europe/Kyiv",
      frequency: "weekly",
      interval: 2,
      weekdays: [1],
      endsOn: "2027-01-31",
      occurrenceCount: null,
    });
    expect(createCalendarEventActionInput.safeParse({
      title: "Recurring meeting",
      startsAt: "2026-12-07T09:00:00+02:00",
      endsAt: "2026-12-07T10:00:00+02:00",
      eventType: "meeting",
      allDay: false,
      recurrenceRule: { frequency: "weekly", interval: 1 },
      idempotencyKey,
    }).success).toBe(false);
  });
});
