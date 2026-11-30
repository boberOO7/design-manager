import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { projectControlActions } from "./project-controls";

const projectId = "10000000-0000-4000-8000-000000000001";
const userId = "10000000-0000-4000-8000-000000000002";

describe("StudioFlow project team and stage controls", () => {
  it("exposes assignment and versioned stage configuration through guarded RPCs", () => {
    expect(projectControlActions.map(({ name, endpoint, adminOnly }) => [name, endpoint, adminOnly])).toEqual([
      ["assign_project_member", "POST /rest/v1/rpc/ai_integration_assign_project_member", true],
      ["update_project_stage_configuration", "POST /rest/v1/rpc/ai_integration_update_project_stage_configuration", true],
    ]);
    expect(projectControlActions[0]!.normalize({ projectId, userId })).toEqual({ projectId, userId });
    expect(projectControlActions[1]!.normalize({
      projectId,
      stages: [{ stage: "stage_1", displayName: "Design", isEnabled: true, displayOrder: 1, kind: "work", progressWeight: 1 }],
      includeInProductivity: true,
      showProgress: true,
      expectedVersion: 4,
    })).toEqual({
      projectId,
      stages: [{ stage: "stage_1", displayName: "Design", isEnabled: true, displayOrder: 1, kind: "work", progressWeight: 1 }],
      includeInProductivity: true,
      showProgress: true,
      expectedVersion: 4,
    });
  });

  it("rejects extra fields, invalid stage versions, and malformed configurations", () => {
    expect(() => projectControlActions[0]!.normalize({ projectId, userId, role: "admin" })).toThrow();
    expect(() => projectControlActions[1]!.normalize({
      projectId, stages: [], includeInProductivity: true, showProgress: true, expectedVersion: 1,
    })).toThrow();
    expect(() => projectControlActions[1]!.normalize({
      projectId,
      stages: [{ stage: "stage_1", displayName: "Design", isEnabled: true, displayOrder: 1, kind: "work", progressWeight: 1 }],
      includeInProductivity: true,
      showProgress: true,
      expectedVersion: -1,
    })).toThrow();
  });
});
