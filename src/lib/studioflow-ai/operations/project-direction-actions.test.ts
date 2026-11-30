import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { projectDirectionActions } from "./project-direction-actions";

const id = "10000000-0000-4000-8000-000000000001";
const migration = readFileSync("supabase/migrations/20261130117700_mcp_project_work_directions.sql", "utf8");
const catalogMigration = readFileSync("supabase/migrations/20261130116000_mcp_product_domain_catalog.sql", "utf8");

const values = {
  name: "Interior",
  areaM2: 120,
  coefficient: 1.2,
  areaComponents: null,
  startDate: null,
  dueDate: null,
  kind: "interior",
};

describe("StudioFlow project work direction actions", () => {
  it("exposes only approved create, edit, reorder, and lifecycle actions", () => {
    expect(projectDirectionActions.map(({ name, endpoint, adminOnly }) => [name, endpoint, adminOnly])).toEqual([
      ["create_project_work_direction", "POST /rest/v1/rpc/create_mcp_project_work_direction", true],
      ["update_project_work_direction", "POST /rest/v1/rpc/update_mcp_project_work_direction", true],
      ["reorder_project_work_direction", "POST /rest/v1/rpc/reorder_mcp_project_work_direction", true],
      ["set_project_work_direction_status", "POST /rest/v1/rpc/set_mcp_project_work_direction_status", true],
    ]);
    expect(projectDirectionActions[0]!.normalize({
      projectId: id, ...values, stageNames: { stage_1: "Planning", stage_2: "Design", stage_3: "Delivery", stage_4: "Additional" },
    })).toMatchObject({ projectId: id, name: "Interior", areaM2: 120, kind: "interior" });
    expect(projectDirectionActions[1]!.normalize({ projectId: id, directionId: id, ...values })).toMatchObject({
      projectId: id, directionId: id, name: "Interior",
    });
    expect(projectDirectionActions[2]!.normalize({ projectId: id, directionId: id, move: "up" })).toEqual({
      projectId: id, directionId: id, move: "up",
    });
    expect(projectDirectionActions[3]!.normalize({ projectId: id, directionId: id, status: "completed" })).toEqual({
      projectId: id, directionId: id, status: "completed",
    });
  });

  it("reuses canonical versioned writes and previews stage, allocation, and status effects", () => {
    expect(migration).toContain("public.save_project_work_direction(");
    expect(migration).toContain("public.set_project_work_direction_status(");
    expect(migration).toContain("project.stage_configuration_version is distinct from (prepared->>'projectVersion')::integer");
    expect(migration).toContain("for share");
    expect(migration).toContain("direction_stage_effect_changed_after_approval");
    expect(migration).toContain("direction_stages_changed_after_approval");
    expect(migration).toContain('"displayOrder" integer,kind text,"progressWeight" numeric');
    expect(migration).not.toContain("s.stage=expected.stage\n        and s.display_name=expected.\"displayName\"");
    expect(migration).toContain("direction_tasks_changed_after_approval");
    expect(migration).toContain("perform s.stage from public.project_task_stage_columns s");
    expect(migration).not.toContain("intent','remove'");
    expect(catalogMigration).toContain("('/studio_direction_presets','studioflow:read',true)");
    expect(projectDirectionActions.map(({ name }) => name)).not.toContain("remove_project_work_direction");
  });
});
