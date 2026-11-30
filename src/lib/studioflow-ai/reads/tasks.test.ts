import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { searchTasksInput, taskCollectionInput, taskDetailInput } from "./tasks";

const taskId = "00000000-0000-4000-8000-000000000001";

describe("StudioFlow MCP task read inputs", () => {
  it("accepts bounded active-deadline ranges and rejects reversed ranges", () => {
    expect(searchTasksInput.safeParse({ dueFrom: "2026-01-01", dueThrough: "2026-01-31" }).success).toBe(true);
    expect(searchTasksInput.safeParse({ dueFrom: "2026-02-01", dueThrough: "2026-01-31" }).success).toBe(false);
    expect(searchTasksInput.safeParse({ completedFrom: "2026-01-01", completedThrough: "2026-01-31" }).success).toBe(true);
    expect(searchTasksInput.safeParse({ completedFrom: "2026-02-01", completedThrough: "2026-01-31" }).success).toBe(false);
    expect(searchTasksInput.safeParse({ mineOnly: true, assigneeId: "00000000-0000-4000-8000-000000000001" }).success).toBe(true);
    expect(searchTasksInput.safeParse({ query: "  ", limit: 41 }).success).toBe(false);
  });

  it("bounds task description slices and collection pages", () => {
    expect(taskDetailInput.safeParse({ taskId, descriptionLimit: 8_000 }).success).toBe(true);
    expect(taskDetailInput.safeParse({ taskId, includeTimeSummary: true }).success).toBe(true);
    expect(taskDetailInput.safeParse({ taskId, descriptionLimit: 8_001 }).success).toBe(false);
    expect(taskCollectionInput.safeParse({ taskId, collection: "comments", limit: 4 }).success).toBe(true);
    expect(taskCollectionInput.safeParse({ taskId, collection: "comments", limit: 5 }).success).toBe(false);
    expect(taskCollectionInput.safeParse({ taskId, collection: "history", limit: 2 }).success).toBe(false);
    expect(taskCollectionInput.safeParse({ taskId, collection: "comments" }).success).toBe(true);
    expect(taskCollectionInput.safeParse({ taskId, collection: "history" }).success).toBe(true);
    expect(taskCollectionInput.safeParse({ taskId, collection: "corrections" }).success).toBe(true);
  });
});
