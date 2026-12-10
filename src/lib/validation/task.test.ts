import { describe, expect, it } from "vitest";
import { TASK_PRIORITY_VALUES } from "../../types/tasks";
import { toTaskStatusActionState } from "../task-status-mutation";
import { checklistItemCreateSchema, checklistItemUpdateSchema, getTaskCreationInput, taskChecklistTemplateSchema, taskBulkAssignmentPayloadSchema, taskBulkDeadlinePayloadSchema, taskBulkPriorityPayloadSchema, taskBulkStageAssignmentPayloadSchema, taskBulkStatusMovePayloadSchema, taskCreationSchema, taskEditSchema, taskStatusPayloadSchema, taskStatusUpdateSchema } from "./task";

const validTask = {
  title: "  Prepare lighting plan  ",
  description: "",
  assignee_id: "123e4567-e89b-12d3-a456-426614174000",
  priority: "normal",
  stage: "stage_1",
  collaborator_ids: [],
  deadlines: [],
  completed_area_m2: "",
};

describe("task creation validation", () => {
  it("trims a task title", () => {
    const result = taskCreationSchema.parse(validTask);
    expect(result.title).toBe("Prepare lighting plan");
  });

  it("defaults to counting m² and preserves a submitted opt-out", () => {
    const form = new FormData();
    form.set("title", "Client coordination");
    form.set("priority", "normal");
    form.set("stage", "stage_1");

    expect(taskCreationSchema.parse(getTaskCreationInput(form)).include_in_productivity).toBe(true);

    form.set("include_in_productivity", "false");
    expect(taskCreationSchema.parse(getTaskCreationInput(form)).include_in_productivity).toBe(false);
  });

  it("accepts an empty assignee as an unassigned task", () => {
    expect(taskCreationSchema.parse({ ...validTask, assignee_id: "" }).assignee_id).toBeNull();
    expect(taskCreationSchema.parse({ ...validTask, assignee_id: undefined }).assignee_id).toBeNull();
  });

  it("rejects a missing task title", () => {
    const result = taskCreationSchema.safeParse({ ...validTask, title: "   " });
    expect(result.success).toBe(false);
  });

  it("accepts every priority supported by the task schema", () => {
    for (const priority of TASK_PRIORITY_VALUES) {
      expect(taskCreationSchema.safeParse({ ...validTask, priority }).success).toBe(true);
    }
    expect(taskCreationSchema.safeParse({ ...validTask, priority: "medium" }).success).toBe(false);
  });

  it("accepts only one of the four persisted project stages", () => {
    expect(taskCreationSchema.safeParse({ ...validTask, stage: "stage_4" }).success).toBe(true);
    expect(taskCreationSchema.safeParse({ ...validTask, stage: "stage_5" }).success).toBe(false);
  });

  it("accepts optional positive task area and rejects zero or negative values", () => {
    expect(taskCreationSchema.parse({ ...validTask, completed_area_m2: "42.5" }).completed_area_m2).toBe(42.5);
    expect(taskCreationSchema.safeParse({ ...validTask, completed_area_m2: "0" }).success).toBe(false);
    expect(taskCreationSchema.safeParse({ ...validTask, completed_area_m2: "-1" }).success).toBe(false);
  });

  it("accepts an optional creation weight with the same positive bounds as task editing", () => {
    expect(taskCreationSchema.parse({ ...validTask, progress_weight: "2.5" }).progress_weight).toBe(2.5);
    expect(taskCreationSchema.parse({ ...validTask, progress_weight: "" }).progress_weight).toBeUndefined();
    expect(taskCreationSchema.safeParse({ ...validTask, progress_weight: "0" }).success).toBe(false);
  });

  it("defaults to no checklist and validates an edited checklist template payload", () => {
    expect(taskCreationSchema.parse(validTask).checklist_items).toEqual([]);
    expect(taskCreationSchema.parse({ ...validTask, checklist_items: JSON.stringify([{ title: "Plans", weight: 2 }]) }).checklist_items).toEqual([{ title: "Plans", weight: 2 }]);
    expect(taskCreationSchema.safeParse({ ...validTask, checklist_items: JSON.stringify([{ title: "Plans", weight: 1.5 }]) }).success).toBe(false);
  });

  it("uses a status-free milestone-deadline creation payload", () => {
    const result = taskCreationSchema.parse({
      ...validTask,
      collaborator_ids: [validTask.assignee_id],
      deadlines: [{ target_status: "internal_review", due_date: "2026-08-01" }, { target_status: "completed", due_date: "2026-08-15" }],
    });

    expect(result).not.toHaveProperty("status");
    expect(result).not.toHaveProperty("due_date");
    expect(result.deadlines).toHaveLength(2);
    expect(taskCreationSchema.safeParse({ ...validTask, status: "review" }).success).toBe(false);
    expect(taskCreationSchema.safeParse({ ...validTask, deadlines: [{ target_status: "in_progress", due_date: "2026-08-01" }] }).success).toBe(false);
  });
});

describe("task status validation", () => {
  it("rejects a status outside the database check constraint", () => {
    const result = taskStatusUpdateSchema.safeParse({
      task_id: "123e4567-e89b-12d3-a456-426614174000",
      status: "blocked",
    });
    expect(result.success).toBe(false);
  });

  it("accepts only a status in the Board API payload", () => {
    expect(taskStatusPayloadSchema.safeParse({ status: "todo" }).success).toBe(true);
    expect(taskStatusPayloadSchema.safeParse({ status: "todo", task_id: validTask.assignee_id }).success).toBe(false);
    expect(taskStatusPayloadSchema.safeParse({ status: "cancelled" }).success).toBe(false);
    expect(taskStatusUpdateSchema.safeParse({ task_id: validTask.assignee_id, status: "cancelled" }).success).toBe(false);
  });

  it("accepts only supported bulk stage assignment scopes", () => {
    expect(taskBulkStageAssignmentPayloadSchema.safeParse({ stage: "stage_1", assignee_id: validTask.assignee_id, scope: "unassigned" }).success).toBe(true);
    expect(taskBulkStageAssignmentPayloadSchema.safeParse({ stage: "stage_1", assignee_id: validTask.assignee_id, scope: "all" }).success).toBe(true);
    expect(taskBulkStageAssignmentPayloadSchema.safeParse({ stage: "stage_1", assignee_id: validTask.assignee_id, scope: "selected" }).success).toBe(false);
  });

  it("validates exact task ids for selected assignment and deadline updates", () => {
    const secondTaskId = "223e4567-e89b-12d3-a456-426614174000";
    expect(taskBulkAssignmentPayloadSchema.safeParse({ stage: "stage_1", assignee_id: validTask.assignee_id, task_ids: [validTask.assignee_id, secondTaskId] }).success).toBe(true);
    expect(taskBulkAssignmentPayloadSchema.safeParse({ stage: "stage_1", assignee_id: validTask.assignee_id, task_ids: [validTask.assignee_id, validTask.assignee_id] }).success).toBe(false);
    expect(taskBulkDeadlinePayloadSchema.safeParse({ stage: "stage_1", target_status: "review", due_date: "2026-09-10", task_ids: [validTask.assignee_id] }).success).toBe(true);
    expect(taskBulkDeadlinePayloadSchema.safeParse({ stage: "stage_1", target_status: "in_progress", due_date: "2026-09-10", task_ids: [validTask.assignee_id] }).success).toBe(false);
    expect(taskBulkDeadlinePayloadSchema.safeParse({ stage: "stage_1", target_status: "review", due_date: "2026-02-30", task_ids: [validTask.assignee_id] }).success).toBe(false);
  });

  it("accepts a selected move spanning several source columns", () => {
    expect(taskBulkStatusMovePayloadSchema.safeParse({
      stage: "stage_1",
      source_statuses: ["todo", "in_progress", "internal_review", "review", "cancelled"],
      target_status: "completed",
      task_ids: [validTask.assignee_id],
    }).success).toBe(true);
  });
});

describe("checklist validation", () => {
  it("defaults to whole-number weight one and rejects invalid weight values", () => {
    expect(checklistItemCreateSchema.parse({ title: "Drawings" }).weight).toBe(1);
    expect(checklistItemCreateSchema.parse({ title: "Drawings", weight: "3" }).weight).toBe(3);
    expect(checklistItemCreateSchema.safeParse({ title: "Drawings", weight: "1.5" }).success).toBe(false);
    expect(checklistItemCreateSchema.safeParse({ title: "Drawings", weight: "0" }).success).toBe(false);
    expect(checklistItemCreateSchema.safeParse({ title: "Drawings", weight: "-1" }).success).toBe(false);
    expect(checklistItemUpdateSchema.safeParse({ weight: "1.5" }).success).toBe(false);
  });
});

describe("task editing validation", () => {
  const validEdit = {
    title: "  Update lighting plan  ",
    description: "  Confirm the final fixture schedule.  ",
    assignee_id: validTask.assignee_id,
    priority: "high",
    stage: "stage_2",
    deadlines: [{ target_status: "completed", due_date: "2026-08-01" }],
    completed_area_m2: "70",
    progress_weight: "2.5",
  };

  it("trims titles and descriptions and rejects missing titles", () => {
    const parsed = taskEditSchema.parse(validEdit);
    expect(parsed.title).toBe("Update lighting plan");
    expect(parsed.description).toBe("Confirm the final fixture schedule.");
    expect(taskEditSchema.safeParse({ ...validEdit, title: "  " }).success).toBe(false);
  });

  it("preserves reviewer order, accepts no review, and rejects duplicate or invalid reviewers", () => {
    const reviewers = [validTask.assignee_id, "123e4567-e89b-12d3-a456-426614174001"];
    expect(taskEditSchema.parse({ ...validEdit, reviewer_ids: reviewers }).reviewer_ids).toEqual(reviewers);
    expect(taskEditSchema.parse({ ...validEdit, reviewer_ids: [] }).reviewer_ids).toEqual([]);
    expect(taskEditSchema.parse(validEdit).reviewer_ids).toBeUndefined();
    expect(taskEditSchema.safeParse({ ...validEdit, reviewer_ids: [reviewers[0], reviewers[0]] }).success).toBe(false);
    expect(taskEditSchema.safeParse({ ...validEdit, reviewer_ids: ["invalid"] }).success).toBe(false);
  });

  it("allows an existing assignee to be cleared", () => {
    expect(taskEditSchema.parse({ ...validEdit, assignee_id: "" }).assignee_id).toBeNull();
    expect(taskEditSchema.parse({ ...validEdit, assignee_id: null }).assignee_id).toBeNull();
  });

  it("validates unique milestone deadlines alongside the other edit fields", () => {
    expect(taskEditSchema.safeParse({ ...validEdit, priority: "medium" }).success).toBe(false);
    expect(taskEditSchema.safeParse({ ...validEdit, deadlines: [{ target_status: "review", due_date: "2026-08-01" }] }).success).toBe(true);
    expect(taskEditSchema.safeParse({ ...validEdit, deadlines: [{ target_status: "review", due_date: "2026-08-01" }, { target_status: "review", due_date: "2026-08-02" }] }).success).toBe(false);
    expect(taskEditSchema.safeParse({ ...validEdit, progress_weight: "0" }).success).toBe(false);
    expect(taskEditSchema.safeParse({ ...validEdit, deadlines: [{ target_status: "review", due_date: "2026-02-30" }] }).success).toBe(false);
    expect(taskEditSchema.safeParse({ ...validEdit, deadlines: [{ target_status: "in_progress", due_date: "2026-08-01" }] }).success).toBe(false);
  });

  it("accepts a valid optional completion date and rejects impossible dates", () => {
    expect(taskEditSchema.parse({ ...validEdit, completed_at: "2025-02-14" }).completed_at).toBe("2025-02-14");
    expect(taskEditSchema.safeParse({ ...validEdit, completed_at: "2025-02-30" }).success).toBe(false);
    expect(taskEditSchema.parse({ ...validEdit, completed_at: "" }).completed_at).toBeUndefined();
  });

  it("accepts the status-free, legacy-date-free Task Details PATCH payload", () => {
    const result = taskEditSchema.parse(validEdit);

    expect(result).not.toHaveProperty("status");
    expect(result).not.toHaveProperty("due_date");
    expect(result.deadlines).toEqual([{ target_status: "completed", due_date: "2026-08-01" }]);
  });

  it("reports deadline-row errors under the visible deadlines field", () => {
    const result = taskEditSchema.safeParse({
      ...validEdit,
      deadlines: [{ id: "persisted-row", target_status: "completed", due_date: "2026-08-01" }],
    });

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.flatten().fieldErrors.deadlines).toBeTruthy();
  });
});

describe("task status mutation result handling", () => {
  it("returns a safe success response without server-only fields", () => {
    expect(toTaskStatusActionState({ success: true, projectId: validTask.assignee_id, projectStatus: "active" })).toEqual({ success: true, projectStatus: "active" });
  });

  it("preserves a safe mutation error for the Server Action and Route Handler", () => {
    expect(toTaskStatusActionState({ success: false, formError: "The task was not found or is not available." })).toEqual({
      formError: "The task was not found or is not available.",
    });
  });
});

describe("bulk task priority validation", () => {
  it("accepts every single-task priority for a unique multi-task selection", () => {
    const taskIds = ["123e4567-e89b-12d3-a456-426614174000", "123e4567-e89b-12d3-a456-426614174001"];
    for (const priority of TASK_PRIORITY_VALUES) {
      expect(taskBulkPriorityPayloadSchema.safeParse({ stage: "stage_1", priority, task_ids: taskIds }).success).toBe(true);
    }
    expect(taskBulkPriorityPayloadSchema.safeParse({ stage: "stage_1", priority: "medium", task_ids: taskIds }).success).toBe(false);
    expect(taskBulkPriorityPayloadSchema.safeParse({ stage: "stage_1", priority: "urgent", task_ids: [taskIds[0], taskIds[0]] }).success).toBe(false);
  });
});


describe("task checklist template assignment validation", () => {
  it("accepts one template or no template and rejects import-style payloads", () => {
    expect(taskChecklistTemplateSchema.safeParse({ checklist_template_id: validTask.assignee_id }).success).toBe(true);
    expect(taskChecklistTemplateSchema.safeParse({ checklist_template_id: null }).success).toBe(true);
    expect(taskChecklistTemplateSchema.safeParse({ checklist_template_id: "bad" }).success).toBe(false);
    expect(taskChecklistTemplateSchema.safeParse({ title: "Imported item", weight: 1 }).success).toBe(false);
    expect(taskChecklistTemplateSchema.safeParse({ checklist_template_id: null, templates: [] }).success).toBe(false);
    expect(taskCreationSchema.parse({ ...validTask, checklist_template_id: validTask.assignee_id }).checklist_template_id).toBe(validTask.assignee_id);
    expect(taskCreationSchema.parse(validTask).checklist_template_id).toBeNull();
  });
});
