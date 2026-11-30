import { describe, expect, it } from "vitest";
import { vi } from "vitest";
vi.mock("server-only", () => ({}));
import { taskCorrectionActions } from "./task-correction-actions";

const taskId = "10000000-0000-4000-8000-000000000001";
const correctionId = "10000000-0000-4000-8000-000000000002";
const personId = "10000000-0000-4000-8000-000000000003";

describe("StudioFlow task correction actions", () => {
  it("exposes one approved operation for the supported edit and lifecycle transitions", () => {
    const [action] = taskCorrectionActions;
    expect(action).toMatchObject({
      name: "manage_task_correction",
      endpoint: "POST /rest/v1/rpc/ai_integration_manage_task_correction",
    });
    for (const transition of ["submit", "complete", "resume"] as const) {
      expect(action.normalize({ taskId, correctionId, action: transition })).toEqual({
        taskId, correctionId, action: transition,
      });
    }
    expect(action.normalize({
      taskId, correctionId, action: "update", description: "Fix the entry", assigneeId: personId,
      dueDate: null, reviewerIds: [personId],
    })).toEqual({
      taskId, correctionId, action: "update", description: "Fix the entry", assigneeId: personId,
      dueDate: null, reviewerIds: [personId],
    });
  });

  it("rejects unsupported correction operations and extra request fields", () => {
    const [action] = taskCorrectionActions;
    expect(() => action.normalize({ taskId, correctionId, action: "cancel_completion" })).toThrow();
    expect(() => action.normalize({ taskId, correctionId, action: "submit", comment: "approved" })).toThrow();
    expect(() => action.normalize({
      taskId, correctionId, action: "update", description: "", assigneeId: personId,
      dueDate: null, reviewerIds: [personId],
    })).toThrow();
  });
});
