import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { taskWorkflowActions } from "./task-workflow-actions";

const id = "10000000-0000-4000-8000-000000000001";

describe("StudioFlow task checklist actions", () => {
  it("exposes checklist edits and template assignment through their guarded workflows", () => {
    expect(taskWorkflowActions.map(({ name, endpoint }) => [name, endpoint])).toEqual([
      ["update_task_checklist_item", "PATCH /rest/v1/task_checklist_items"],
      ["assign_task_checklist_template", "POST /rest/v1/rpc/ai_integration_set_task_checklist_template"],
    ]);
    expect(taskWorkflowActions[0]!.normalize({
      taskId: id, itemId: id, changes: { is_completed: true },
    })).toEqual({ taskId: id, itemId: id, changes: { is_completed: true } });
    expect(taskWorkflowActions[1]!.normalize({ taskId: id, checklistTemplateId: id })).toEqual({
      taskId: id, checklistTemplateId: id,
    });
  });

  it("rejects extra fields and invalid or empty checklist changes", () => {
    expect(() => taskWorkflowActions[0]!.normalize({
      taskId: id, itemId: id, changes: { is_completed: true }, actorId: id,
    })).toThrow();
    expect(() => taskWorkflowActions[0]!.normalize({ taskId: id, itemId: id, changes: {} })).toThrow();
    expect(() => taskWorkflowActions[1]!.normalize({ taskId: id, checklistTemplateId: null })).toThrow();
  });
});
