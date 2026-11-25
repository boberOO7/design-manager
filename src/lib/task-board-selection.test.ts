import { describe, expect, it } from "vitest";
import { getBulkMoveBatch, selectTaskBoardRange, toggleTaskBoardSelection, type TaskBoardSelection } from "./task-board-selection";

describe("task board selection", () => {
  it("toggles task ids and replaces the selection when another stage is used", () => {
    const empty: TaskBoardSelection = { stage: null, taskIds: [] };
    const first = toggleTaskBoardSelection(empty, { id: "one", stage: "stage_1" });
    const second = toggleTaskBoardSelection(first, { id: "two", stage: "stage_1" });
    expect(second).toEqual({ stage: "stage_1", taskIds: ["one", "two"], anchorId: "two" });
    expect(toggleTaskBoardSelection(second, { id: "one", stage: "stage_1" }).taskIds).toEqual(["two"]);
    expect(toggleTaskBoardSelection(second, { id: "three", stage: "stage_2" })).toEqual({ stage: "stage_2", taskIds: ["three"], anchorId: "three" });
  });

  it("selects the inclusive range in display order and lets Ctrl remove a task from it", () => {
    const ids = Array.from({ length: 30 }, (_, index) => `task-${index}`);
    const task = (id: string) => ({ id, stage: "stage_1" as const });
    const first = selectTaskBoardRange({ stage: null, taskIds: [] }, task(ids[17]), ids);
    const range = selectTaskBoardRange(first, task(ids[3]), ids);
    expect(range.taskIds).toEqual(ids.slice(3, 18));
    expect(selectTaskBoardRange(range, task(ids[5]), ids).taskIds).toEqual(ids.slice(5, 18));
    expect(toggleTaskBoardSelection(range, task(ids[8])).taskIds).toEqual(ids.slice(3, 18).filter(id => id !== ids[8]));
  });

  it("starts a new range when the anchor is hidden or belongs to another stage", () => {
    const first = toggleTaskBoardSelection({ stage: null, taskIds: [] }, { id: "one", stage: "stage_1" });
    const otherStage = selectTaskBoardRange(first, { id: "three", stage: "stage_2" }, ["two", "three"]);
    expect(otherStage).toEqual({ stage: "stage_2", taskIds: ["three"], anchorId: "three" });
    const hiddenAnchor = selectTaskBoardRange(first, { id: "two", stage: "stage_1" }, ["two", "three"]);
    expect(hiddenAnchor).toEqual({ stage: "stage_1", taskIds: ["two"], anchorId: "two" });
  });

  it("builds an exact cross-column move batch and excludes tasks already at the destination", () => {
    const tasks = [
      { id: "one", stage: "stage_1" as const, status: "todo" },
      { id: "two", stage: "stage_1" as const, status: "in_progress" },
      { id: "three", stage: "stage_1" as const, status: "review" },
    ];
    expect(getBulkMoveBatch(tasks, { stage: "stage_1", taskIds: ["one", "two", "three"] }, "review")).toEqual({
      stage: "stage_1",
      sourceStatuses: ["todo", "in_progress"],
      taskIds: ["one", "two"],
    });
  });

  it("rejects stale or mixed-stage selections", () => {
    expect(getBulkMoveBatch([{ id: "one", stage: "stage_1", status: "todo" }], { stage: "stage_1", taskIds: ["missing"] }, "review")).toBeNull();
    expect(getBulkMoveBatch([{ id: "one", stage: "stage_2", status: "todo" }], { stage: "stage_1", taskIds: ["one"] }, "review")).toBeNull();
  });
});
