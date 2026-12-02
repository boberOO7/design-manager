import { describe, expect, it, vi } from "vitest";
import { projectMaintenanceActions } from "./project-maintenance";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));

const find = (name: string) => {
  const action = projectMaintenanceActions.find((candidate) => candidate.name === name);
  if (!action) throw new Error(`Missing project maintenance action ${name}`);
  return action;
};

describe("project maintenance MCP actions", () => {
  it("registers project date corrections as an administrator write", () => {
    const action = find("update_project_actual_dates");
    expect(action.adminOnly).toBe(true);
    expect(action.normalize({
      projectId: "73000000-0000-4000-8000-000000000001",
      actualStartDate: "2026-11-02",
      completionDate: "2026-11-20",
    })).toMatchObject({ actualStartDate: "2026-11-02", completionDate: "2026-11-20" });
    expect(() => action.normalize({
      projectId: "73000000-0000-4000-8000-000000000001",
      actualStartDate: "2026-11-02",
      unrelated: true,
    })).toThrow();
    expect(() => action.normalize({ projectId: "73000000-0000-4000-8000-000000000001" })).toThrow();
  });

  it("limits task and lead removal to one identified record", () => {
    const task = find("delete_project_task");
    const lead = find("delete_crm_lead");
    expect(task.adminOnly).toBe(true);
    expect(lead.adminOnly).toBe(true);
    expect(lead.scope).toBe("studioflow:crm");
    expect(task.normalize({ taskId: "73000000-0000-4000-8000-000000000002" })).toEqual({
      taskId: "73000000-0000-4000-8000-000000000002",
    });
    expect(lead.normalize({ leadId: "73000000-0000-4000-8000-000000000003" })).toEqual({
      leadId: "73000000-0000-4000-8000-000000000003",
    });
    expect(() => lead.normalize({ leadId: "73000000-0000-4000-8000-000000000003", force: true })).toThrow();
  });

  it("binds folder removal to a folder and its catalog kind", () => {
    const action = find("delete_template_folder");
    expect(action.adminOnly).toBe(true);
    expect(action.normalize({
      folderId: "73000000-0000-4000-8000-000000000004",
      kind: "checklist",
    })).toEqual({ folderId: "73000000-0000-4000-8000-000000000004", kind: "checklist" });
    expect(() => action.normalize({
      folderId: "73000000-0000-4000-8000-000000000004",
      kind: "work",
    })).toThrow();
  });
});
