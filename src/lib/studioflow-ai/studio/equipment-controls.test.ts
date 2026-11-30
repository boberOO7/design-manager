import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { equipmentControlActions } from "./equipment-controls";

const id = "10000000-0000-4000-8000-000000000001";
const migration = readFileSync("supabase/migrations/20261130117000_mcp_equipment_control_operations.sql", "utf8");

describe("StudioFlow equipment control actions", () => {
  it("registers the employee assignment and service transitions behind confidential admin approvals", () => {
    expect(equipmentControlActions.map(({ name, endpoint, adminOnly, scope }) => [name, endpoint, adminOnly, scope])).toEqual([
      ["assign_workstation_employee", "POST /rest/v1/rpc/assign_mcp_workstation_employee", true, "studioflow:confidential"],
      ["start_equipment_service", "POST /rest/v1/rpc/start_mcp_equipment_service", true, "studioflow:confidential"],
      ["complete_equipment_service", "POST /rest/v1/rpc/complete_mcp_equipment_service", true, "studioflow:confidential"],
    ]);
    expect(equipmentControlActions[0]!.normalize({ workstationId: id, assignedEmployeeId: null })).toEqual({ workstationId: id, assignedEmployeeId: null });
    expect(equipmentControlActions[1]!.normalize({ equipmentId: id, eventType: "repair", startedOn: "2026-11-30", serviceProvider: null, notes: null })).toMatchObject({
      equipmentId: id, eventType: "repair", startedOn: "2026-11-30", serviceProvider: null, notes: null,
    });
    expect(equipmentControlActions[2]!.normalize({ serviceEventId: id, completedOn: "2026-11-30", returnState: "active", costAmount: null, costCurrency: null, notes: null })).toMatchObject({
      serviceEventId: id, completedOn: "2026-11-30", returnState: "active", costAmount: null, costCurrency: null, notes: null,
    });
  });

  it("rejects extra identity fields and keeps preview-bound service writes on canonical operations", () => {
    expect(() => equipmentControlActions[0]!.normalize({ workstationId: id, assignedEmployeeId: null, studioId: id })).toThrow();
    expect(() => equipmentControlActions[1]!.normalize({ equipmentId: id, eventType: "repair", startedOn: "2026-11-30", userId: id })).toThrow();
    expect(migration).toContain("workstation.updated_at is distinct from (prepared->>'updatedAt')::timestamptz");
    expect(migration).toContain("return public.start_equipment_service(");
    expect(migration).toContain("return public.complete_equipment_service(");
    expect(migration).toContain("service.updated_at is distinct from (prepared->>'serviceUpdatedAt')::timestamptz");
    expect(migration).toContain("equipment.updated_at is distinct from (prepared->>'equipmentUpdatedAt')::timestamptz");
  });
});
