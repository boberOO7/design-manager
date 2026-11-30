import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), createClient: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/data/queries/active-studio-membership", () => ({ resolveActiveStudioMembership: mocks.resolve }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { calendarStatistics, productionStatistics, productivityAnalysis, workStatistics } from "./statistics";

const attribution = {
  id: "entry-1", project_id: "project-1", task_id: "task-1", contributor_id: "person-1",
  contributor_name: "Avery", contributor_job_title: "Designer", credited_area_m2: 12,
  source_type: "task" as const, task_stage: "design", completed_at: "2026-11-04T10:00:00Z",
};

function queryResult(data: unknown[]) {
  const query = {
    select: vi.fn(() => query), eq: vi.fn(() => query), neq: vi.fn(() => query), is: vi.fn(() => query),
    gte: vi.fn(() => query), lte: vi.fn(() => query), lt: vi.fn(() => query), order: vi.fn(() => query),
    range: vi.fn(() => query), in: vi.fn(() => query), overrideTypes: vi.fn(() => query),
    then: (resolve: (value: { data: unknown[]; error: null }) => unknown) => Promise.resolve(resolve({ data, error: null })),
  };
  return query;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { studio_id: "studio-1", system_role: "admin" } });
  const attributions = queryResult([attribution]);
  const projects = queryResult([{ id: "project-1", include_in_productivity: true }]);
  const members = queryResult([{ profile: { id: "person-1", full_name: "Avery", job_title: "Designer", avatar_url: null, is_active: true } }]);
  mocks.createClient.mockResolvedValue({ from: vi.fn((table: string) => table === "projects" ? projects : table === "studio_members" ? members : attributions) });
});

describe("MCP productivity analysis", () => {
  it("uses delegated admin reads and canonical attribution totals", async () => {
    const result = await productivityAnalysis({ start: "2026-11-01", end: "2026-11-30" });
    expect(result).toMatchObject({
      groupBy: "employee",
      items: [{ id: "person-1", name: "Avery", creditedAreaM2: 12, completedTasks: 1 }],
      total: 1,
    });
    expect(mocks.createClient).toHaveBeenCalledOnce();
  });

  it("does not query productivity for an employee", async () => {
    mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { studio_id: "studio-1", system_role: "employee" } });
    await expect(productivityAnalysis({ start: "2026-11-01", end: "2026-11-30" })).resolves.toBeNull();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
});

describe("MCP production statistics", () => {
  it("returns the bounded canonical Statistics production summary to admins", async () => {
    const project = {
      id: "20000000-0000-4000-8000-000000000001", name: "Studio", status: "completed",
      archived_at: null, started_at: "2026-10-01", completed_at: "2026-10-20",
      include_in_productivity: true, total_area_m2: 42,
    };
    const projects = queryResult([project]);
    const tasks = queryResult([{ id: "30000000-0000-4000-8000-000000000001", project_id: project.id, completed_at: "2026-10-12" }]);
    const attributions = queryResult([{
      ...attribution, id: "40000000-0000-4000-8000-000000000001", project_id: project.id,
      task_id: "30000000-0000-4000-8000-000000000001", completed_at: "2026-10-12T10:00:00Z",
    }]);
    mocks.createClient.mockResolvedValue({ from: vi.fn((table: string) => table === "projects" ? projects : table === "tasks" ? tasks : attributions) });
    const result = await productionStatistics({ period: "3", limit: 5 });
    expect(result).toMatchObject({
      period: "3",
      totals: { completedProjects: 1, physicalArea: 42, creditedArea: 12, completedTasks: 1 },
      months: expect.any(Array),
      population: expect.stringContaining("Projects marked for productivity"),
    });
  });

  it("does not load production data for non-admins", async () => {
    mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { studio_id: "10000000-0000-4000-8000-000000000001", system_role: "employee" } });
    await expect(productionStatistics()).resolves.toBeNull();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });
});

describe("MCP calendar and work statistics", () => {
  it("builds the compact calendar report from non-recruiting event roots", async () => {
    const empty = queryResult([]);
    const from = vi.fn(() => empty);
    mocks.createClient.mockResolvedValue({ from });
    const result = await calendarStatistics({ period: "3" });
    expect(result).toMatchObject({ period: "3", totals: { count: 0, hours: 0 }, people: { items: [], total: 0 }, projects: { items: [], total: 0 } });
    expect(result?.categories.some(({ eventType }) => eventType === "interview")).toBe(false);
    expect(empty.neq).toHaveBeenCalledWith("event_type", "interview");
    expect(empty.is).toHaveBeenCalledWith("recruiting_cycle_id", null);
    expect(from.mock.calls.map(([table]) => table)).not.toContain("crm_leads");
    expect(from.mock.calls.map(([table]) => table)).not.toContain("time_off_requests");
  });

  it("builds the compact review report without HR or finance roots", async () => {
    const empty = queryResult([]);
    const from = vi.fn(() => empty);
    mocks.createClient.mockResolvedValue({ from });
    const result = await workStatistics({ period: "3" });
    expect(result).toMatchObject({ period: "3", totals: { reviewsCompleted: 0, reviewSessionsCompleted: 0 }, employees: { items: [], total: 0 } });
    expect(from.mock.calls.map(([table]) => table)).not.toContain("time_off_requests");
    expect(from.mock.calls.map(([table]) => table)).not.toContain("finance_labor_capacity_revisions");
  });
});
