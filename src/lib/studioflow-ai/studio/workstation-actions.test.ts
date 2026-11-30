import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { workstationActions } from "./workstation-actions";

const workstationId = "10000000-0000-4000-8000-000000000001";
const employeeId = "20000000-0000-4000-8000-000000000002";
const migration = readFileSync("supabase/migrations/20261130118600_mcp_workstation_metadata_actions.sql", "utf8");

describe("StudioFlow workstation metadata actions", () => {
  it("registers create and metadata-only update as confidential admin approvals", () => {
    expect(workstationActions.map(({ name, endpoint, adminOnly, scope }) => [name, endpoint, adminOnly, scope])).toEqual([
      ["create_workstations", "POST /rest/v1/rpc/create_mcp_workstations", true, "studioflow:confidential"],
      ["update_workstation_metadata", "POST /rest/v1/rpc/update_mcp_workstation_metadata", true, "studioflow:confidential"],
    ]);
    expect(workstationActions[0]!.normalize({ workstations: [
      { number: 5, name: "Studio desk", workstationType: "office", assignedEmployeeId: employeeId },
    ] })).toEqual({ workstations: [
      { number: 5, name: "Studio desk", workstationType: "office", assignedEmployeeId: employeeId },
    ] });
    expect(workstationActions[1]!.normalize({
      workstationId, number: 6, name: "Remote station", workstationType: "remote",
    })).toEqual({ workstationId, number: 6, name: "Remote station", workstationType: "remote" });
  });

  it("keeps assignment out of update input and binds canonical transactional writes to preview state", () => {
    expect(() => workstationActions[1]!.normalize({
      workstationId, number: 6, name: "Remote station", workstationType: "remote", assignedEmployeeId: employeeId,
    })).toThrow();
    expect(() => workstationActions[0]!.normalize({ workstations: [{
      number: 5, name: "Studio desk", workstationType: "office", assignedEmployeeId: null, studioId: workstationId,
    }] })).toThrow();
    expect(migration).toContain("public.create_workstations(action.studio_id,canonical_workstations)");
    expect(migration).toContain("request is distinct from prepared->'request'");
    expect(migration).toContain("workstation.updated_at is distinct from (prepared->>'updatedAt')::timestamptz");
    expect(migration).toContain("workstation.assigned_employee_id is distinct from nullif(prepared#>>'{current,assignedEmployeeId}','')::uuid");
    expect(migration).toContain("('update_workstation_metadata','studioflow:confidential',true");
    expect(migration).toContain("('create_workstations','studioflow:confidential',true");
    const updateWrapper = migration.split("create function public.update_mcp_workstation_metadata()")[1]?.split("revoke all")[0] ?? "";
    expect(updateWrapper).not.toContain("set assigned_employee_id");
  });
});
