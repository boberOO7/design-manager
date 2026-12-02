import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), createClient: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/data/queries/active-studio-membership", () => ({ resolveActiveStudioMembership: mocks.resolve }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { listWorkLogEntries, workLogAnalysis } from "./work-log";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: {
    studio_id: "10000000-0000-4000-8000-000000000001", system_role: "admin", authenticatedUserId: "10000000-0000-4000-8000-000000000002",
  } });
  mocks.rpc.mockResolvedValue({ data: { total: 1, items: [{
    group_id: "20000000-0000-4000-8000-000000000001", label: "Design", user_id: null,
    project_id: "30000000-0000-4000-8000-000000000001", task_id: "20000000-0000-4000-8000-000000000001",
    activity_kind: "task", internal_activity_type: null, entry_count: 3, minutes: 95,
  }] }, error: null });
  mocks.createClient.mockResolvedValue({ rpc: mocks.rpc });
});

describe("MCP Work Log aggregation", () => {
  it("asks the scoped database function for all visible team members by default for admins", async () => {
    const result = await workLogAnalysis({ start: "2026-11-01", end: "2026-11-30", groupBy: "task" });
    expect(result).toMatchObject({
      scope: "all_visible_team_members",
      total: 1,
      items: [{ taskId: "20000000-0000-4000-8000-000000000001", minutes: 95, entryCount: 3 }],
    });
    expect(mocks.rpc).toHaveBeenCalledWith("get_work_log_aggregation", expect.objectContaining({
      p_studio_id: "10000000-0000-4000-8000-000000000001", p_group_by: "task", p_limit: 25, p_offset: 0,
    }), { get: true });
    expect(mocks.rpc.mock.calls[0][1]).not.toHaveProperty("p_user_id");
  });

  it("refuses an employee request to inspect another employee", async () => {
    mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: {
      studio_id: "10000000-0000-4000-8000-000000000001", system_role: "employee", authenticatedUserId: "10000000-0000-4000-8000-000000000002",
    } });
    await expect(workLogAnalysis({ start: "2026-11-01", end: "2026-11-30", userId: "10000000-0000-4000-8000-000000000003" })).resolves.toBeNull();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("pins an unfiltered employee aggregation to their authenticated user", async () => {
    mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: {
      studio_id: "10000000-0000-4000-8000-000000000001", system_role: "employee", authenticatedUserId: "10000000-0000-4000-8000-000000000002",
    } });
    await workLogAnalysis({ start: "2026-11-01", end: "2026-11-30" });
    expect(mocks.rpc).toHaveBeenCalledWith("get_work_log_aggregation", expect.objectContaining({
      p_user_id: "10000000-0000-4000-8000-000000000002",
    }), { get: true });
  });

  it("does not return an offset beyond the aggregation RPC's bound", async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { total: 5200, items: [] }, error: null });
    await expect(workLogAnalysis({ start: "2026-11-01", end: "2026-11-30", offset: 5000 })).resolves.toMatchObject({
      total: 5200, nextOffset: null, dataGaps: [expect.stringContaining("narrower date range")],
    });
  });
});

describe("MCP Work Log entries", () => {
  it("lets administrators follow a project aggregate into entries from any visible member", async () => {
    const projectId = "30000000-0000-4000-8000-000000000001";
    const query = {
      select: vi.fn(() => query), eq: vi.fn(() => query), gte: vi.fn(() => query), lte: vi.fn(() => query),
      order: vi.fn(() => query), range: vi.fn().mockResolvedValue({ data: [{
        id: "40000000-0000-4000-8000-000000000001", user_id: "10000000-0000-4000-8000-000000000002",
        work_date: "2026-11-12", activity_kind: "task", internal_activity_type: null, minutes: 90,
        time_blocks: [{ startsAt: "2026-11-12T07:15:00Z", endsAt: "2026-11-12T08:45:00Z" }],
        task_id: "20000000-0000-4000-8000-000000000001", review_round_id: null, task: { id: "20000000-0000-4000-8000-000000000001", title: "Design", project_id: projectId, project: { id: projectId, name: "Project" } },
      }], count: 1, error: null }),
    };
    mocks.createClient.mockResolvedValue({ from: vi.fn(() => query) });
    await expect(listWorkLogEntries({ start: "2026-11-01", end: "2026-11-30", projectId })).resolves.toMatchObject({
      userId: null,
      items: [{ timeBlocks: [{ startsAt: "2026-11-12T07:15:00Z", endsAt: "2026-11-12T08:45:00Z" }] }],
    });
    expect(query.eq).toHaveBeenCalledWith("task.project_id", projectId);
    expect(query.eq).not.toHaveBeenCalledWith("user_id", expect.any(String));
  });
});
