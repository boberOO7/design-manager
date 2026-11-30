import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { projectDetailInput, searchProjectsInput } from "./projects";

describe("StudioFlow MCP project read inputs", () => {
  it("validates date bounds and archive-aware search options", () => {
    expect(searchProjectsInput.safeParse({ query: "studio", memberId: "00000000-0000-4000-8000-000000000001", includeArchived: true, dueFrom: "2026-01-01", dueThrough: "2026-01-31" }).success).toBe(true);
    expect(searchProjectsInput.safeParse({ dueFrom: "2026-02-01", dueThrough: "2026-01-31" }).success).toBe(false);
    expect(searchProjectsInput.safeParse({ limit: 41 }).success).toBe(false);
  });

  it("requires a stable project UUID for detail reads", () => {
    expect(projectDetailInput.safeParse({ projectId: "00000000-0000-4000-8000-000000000001" }).success).toBe(true);
    expect(projectDetailInput.safeParse({ projectId: "project-1" }).success).toBe(false);
  });
});
