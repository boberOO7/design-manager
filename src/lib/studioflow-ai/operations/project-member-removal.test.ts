import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { projectMemberRemovalActions } from "./project-member-removal";

const id = "10000000-0000-4000-8000-000000000001";
const migration = readFileSync("supabase/migrations/20261130117300_mcp_approved_project_member_removal.sql", "utf8");

describe("StudioFlow project member removal action", () => {
  it("requires the project assignment, target, unassigned choice, and per-task decisions", () => {
    expect(projectMemberRemovalActions.map(({ name, endpoint, adminOnly }) => [name, endpoint, adminOnly])).toEqual([
      ["remove_project_member", "POST /rest/v1/rpc/remove_mcp_project_member", true],
    ]);
    expect(projectMemberRemovalActions[0]!.normalize({
      assignmentId: id, projectId: id, userId: id, allowUnassigned: false,
      reassignments: [{ taskId: id, assigneeId: id }],
    })).toEqual({
      assignmentId: id, projectId: id, userId: id, allowUnassigned: false,
      reassignments: [{ taskId: id, assigneeId: id }],
    });
    expect(() => projectMemberRemovalActions[0]!.normalize({
      assignmentId: id, projectId: id, userId: id, reassignments: [],
    })).toThrow();
    expect(() => projectMemberRemovalActions[0]!.normalize({
      assignmentId: id, projectId: id, userId: id, allowUnassigned: true, reassignments: [], actorId: id,
    })).toThrow();
  });

  it("compares the approved request, membership version, and complete locked open-work set before canonical removal", () => {
    expect(migration).toContain("and a.operation='remove_project_member'");
    expect(migration).toContain("assignment.updated_at is distinct from (prepared->>'memberUpdatedAt')::timestamptz");
    expect(migration).toContain("approved_decisions is distinct from prepared->'decisions'");
    expect(migration).toContain("order by t.id for update");
    expect(migration).toContain("get_project_member_removal_impact(uuid) stable");
    expect(migration).toContain("'/rpc/get_project_member_removal_impact','studioflow:write',true");
    expect(migration).toContain("-- Lock every task currently assigned to this member in this project");
    expect(migration).toContain("jsonb_array_length(prepared->'tasks')");
    expect(migration).toContain("project_member_open_work_changed_after_approval");
    expect(migration).toContain("perform public.remove_project_member(");
  });
});
