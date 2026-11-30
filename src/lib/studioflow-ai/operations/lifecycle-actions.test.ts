import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { lifecycleActions } from "./lifecycle-actions";

const id = "10000000-0000-4000-8000-000000000001";

describe("StudioFlow project lifecycle and invitation actions", () => {
  it("exposes only the canonical lifecycle and archive workflows to administrators", () => {
    const actions = lifecycleActions.filter(({ name }) => name !== "respond_calendar_invitation");
    expect(actions.map(({ name }) => name)).toEqual([
      "change_project_lifecycle", "archive_project", "restore_project",
    ]);
    for (const action of actions) {
      expect(action.adminOnly).toBe(true);
      expect(action.endpoint).toBe("PATCH /rest/v1/projects");
    }
    expect(lifecycleActions.find(({ name }) => name === "change_project_lifecycle")?.normalize({
      projectId: id, action: "complete",
    })).toEqual({ projectId: id, action: "complete" });
    expect(() => lifecycleActions[0]!.normalize({ projectId: id, action: "archive" })).toThrow();
    expect(() => lifecycleActions[1]!.normalize({ projectId: id, status: "archived" })).toThrow();
  });

  it("restricts invitation responses to the invitee's accepted or declined decision", () => {
    const action = lifecycleActions.find(({ name }) => name === "respond_calendar_invitation");
    expect(action).toBeDefined();
    if (!action) throw new Error("Calendar invitation action is not registered.");
    expect(action.adminOnly).not.toBe(true);
    expect(action.endpoint).toBe("PATCH /rest/v1/calendar_event_invites");
    expect(action.normalize({ inviteId: id, response: "accepted" })).toEqual({ inviteId: id, response: "accepted" });
    expect(action.normalize({ inviteId: id, response: "declined" })).toEqual({ inviteId: id, response: "declined" });
    expect(() => action.normalize({ inviteId: id, response: "pending" })).toThrow();
    expect(() => action.normalize({ inviteId: id, response: "accepted", userId: id })).toThrow();
  });
});
