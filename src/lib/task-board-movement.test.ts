import { describe, expect, it } from "vitest";
import { getTaskBoardMoveColumns } from "./task-board-movement";
import { BOARD_COLUMNS } from "./tasks";
import type { ProjectTask, TaskCorrection, TaskReviewRound } from "@/types/tasks";

type MoveTask = Parameters<typeof getTaskBoardMoveColumns>[0]["task"];
const statuses = BOARD_COLUMNS.map(column => column.status);
const task = (overrides: Partial<MoveTask> = {}): MoveTask => ({ status: "in_progress", assignee_id: "worker", checklist_items: [], requires_review: false, corrections: [], review_rounds: [], ...overrides });
const round = (overrides: Partial<TaskReviewRound> = {}): TaskReviewRound => ({ id: "round", task_id: "task", project_id: "project", round_number: 1, reviewer_id: "reviewer", submitted_at: "2026-11-01T10:00:00Z", completed_at: null, result: null, rework_comment: null, reviewer: null, correction_id: null, ...overrides });
const correction = (overrides: Partial<TaskCorrection> = {}): TaskCorrection => ({ id: "correction", task_id: "task", description: "Fix", assignee_id: "correction-worker", created_by: "admin", due_date: null, status: "in_progress", reviewer_ids: ["reviewer"], created_at: "2026-11-01T10:00:00Z", updated_at: "2026-11-01T10:00:00Z", closed_at: null, assignee: null, creator: null, events: [], ...overrides });
const checklist: ProjectTask["checklist_items"] = [{ id: "item", task_id: "task", title: "Drawing", is_completed: false, is_not_needed: false, weight: 1, position: 0, created_at: "2026-11-01T10:00:00Z", updated_at: "2026-11-01T10:00:00Z" }];
function moves(value: MoveTask, access: Partial<Omit<Parameters<typeof getTaskBoardMoveColumns>[0], "task">> = {}) {
  return getTaskBoardMoveColumns({ task: value, currentUserId: "worker", isAdmin: false, isProjectReadOnly: false, correctionsReadOnly: false, enabledStatuses: statuses, ...access }).map(column => column.status);
}

describe("task board tap transitions", () => {
  it("uses the same assignee, admin, and read-only boundaries as DnD", () => {
    expect(moves(task())).toContain("completed");
    expect(moves(task(), { currentUserId: "other" })).toEqual([]);
    expect(moves(task({ assignee_id: null }))).toEqual([]);
    expect(moves(task({ assignee_id: null }), { isAdmin: true })).toContain("completed");
    expect(moves(task(), { isAdmin: true, isProjectReadOnly: true })).toEqual([]);
    expect(moves(task(), { enabledStatuses: ["todo", "in_progress"] })).toEqual(["todo"]);
  });

  it("does not offer review or completion with an unfinished checklist", () => {
    expect(moves(task({ checklist_items: checklist }))).toEqual(["todo"]);
    for (const item of [{ ...checklist[0], is_completed: true }, { ...checklist[0], is_not_needed: true }]) {
      expect(moves(task({ checklist_items: [item] }))).toContain("completed");
    }
  });

  it("requires review submission from In progress and approval before completion", () => {
    const reviewed = task({ requires_review: true, reviewer_id: "reviewer" });
    expect(moves({ ...reviewed, status: "todo" })).toEqual(["in_progress"]);
    expect(moves(reviewed)).toEqual(["todo", "internal_review"]);
    expect(moves(reviewed, { enabledStatuses: ["todo", "in_progress", "completed"] })).toEqual([]);
    expect(moves({ ...reviewed, reviewer_id: null })).toEqual(["todo"]);
    expect(moves({ ...reviewed, status: "internal_review", review_rounds: [round()] }, { isAdmin: true })).toEqual([]);
    expect(moves({ ...reviewed, status: "internal_review" }, { isAdmin: true })).toEqual([]);
    expect(moves({ ...reviewed, status: "review", review_rounds: [round({ result: "approved", completed_at: "2026-11-01T11:00:00Z" })] })).toEqual(["todo", "in_progress", "completed"]);
    expect(moves({ ...reviewed, status: "review", review_rounds: [round({ result: "rework", completed_at: "2026-11-01T11:00:00Z" })] })).not.toContain("completed");
  });

  it("never reopens completed work through a normal status update", () => {
    expect(moves(task({ status: "completed" }), { isAdmin: true })).toEqual([]);
    expect(moves(task({ status: "cancelled" }), { isAdmin: true })).not.toContain("completed");
  });

  it("moves corrections through their own review cycle without changing completion", () => {
    const completed = task({ status: "completed", corrections: [correction()] });
    const original = structuredClone(completed);
    expect(moves(completed)).toEqual([]);
    expect(moves(completed, { currentUserId: "correction-worker", isProjectReadOnly: true })).toEqual(["internal_review"]);
    expect(moves(completed, { isAdmin: true, enabledStatuses: ["completed"] })).toEqual(["internal_review"]);
    expect(moves(completed, { isAdmin: true, correctionsReadOnly: true })).toEqual([]);
    expect(moves({ ...completed, corrections: [correction({ status: "internal_review" })] }, { isAdmin: true })).toEqual([]);
    const reviewed = { ...completed, corrections: [correction({ status: "review" })] };
    expect(moves(reviewed, { isAdmin: true })).toEqual(["in_progress", "completed"]);
    expect(moves(reviewed, { isAdmin: true, enabledStatuses: ["completed"] })).toEqual(["completed"]);
    expect(completed).toEqual(original);
  });
});
