import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next-intl/server", async () => {
  const { createTranslator } = await import("next-intl");
  const { default: messages } = await import("../../../messages/en.json");
  return {
    getLocale: async () => "en",
    getTranslations: async () => createTranslator({ locale: "en", messages, namespace: "AiIntegrationActions" }),
  };
});

import { describeStoredAction } from "./action-preview";

const id = "c1010000-0000-4000-8000-000000000001";

describe("shared StudioFlow approval previews", () => {
  it("reads task status from the stored before-and-after values", async () => {
    const preview = await describeStoredAction({
      operation: "update_task_status", request: { taskId: id, status: "internal_review" },
      taskTitle: "MCP connector", projectId: id, projectName: "StudioFlow",
      currentStatus: "in_progress", updatedAt: "2026-12-01T08:00:00Z",
    });
    expect(preview.fields.map(({ value }) => value)).toEqual(["StudioFlow", "MCP connector", "in_progress", "internal_review"]);
    expect(JSON.stringify(preview)).not.toContain(id);
  });

  it("projects an all-day event with the inclusive finish date used by the approval page", async () => {
    const preview = await describeStoredAction({
      operation: "create_calendar_event", projectName: "StudioFlow",
      request: { title: "Studio review", startsAt: "2026-12-01T00:00:00+02:00", endsAt: "2026-12-03T00:00:00+02:00",
        eventType: "general", allDay: true, attendeeIds: [], recurrenceRule: null, meetingMode: null },
    });
    expect(preview.fields.map(({ value }) => value)).toEqual(expect.arrayContaining([
      "Studio review", "StudioFlow", "Dec 1, 2026", "Dec 2, 2026",
    ]));
    expect(preview.fields.map(({ value }) => value)).not.toContain("Dec 3, 2026");
  });
});
