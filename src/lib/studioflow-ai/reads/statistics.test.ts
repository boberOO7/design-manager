import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), createClient: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/data/queries/active-studio-membership", () => ({ resolveActiveStudioMembership: mocks.resolve }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { calendarStatistics, calendarStatisticsInput, productionStatistics, productivityAnalysis, productivityComparison, workStatistics } from "./statistics";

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
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-30T12:00:00Z"));
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { studio_id: "studio-1", system_role: "admin" } });
  const attributions = queryResult([attribution]);
  const projects = queryResult([{ id: "project-1", include_in_productivity: true }]);
  const members = queryResult([{ profile: { id: "person-1", full_name: "Avery", job_title: "Designer", avatar_url: null, is_active: true } }]);
  mocks.createClient.mockResolvedValue({ from: vi.fn((table: string) => table === "projects" ? projects : table === "studio_members" ? members : attributions) });
});
afterEach(() => vi.useRealTimers());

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

  it("compares an employee's credited area and completions across separate Kyiv months", async () => {
    const userId = "10000000-0000-4000-8000-000000000001";
    const members = queryResult([{ profile: { id: userId, full_name: "Avery", job_title: "Designer", avatar_url: null, is_active: true } }]);
    const projects = queryResult([{ id: attribution.project_id, include_in_productivity: true }]);
    const current = queryResult([{ ...attribution, contributor_id: userId }]);
    const previous = queryResult([{
      ...attribution, id: "entry-2", contributor_id: userId, credited_area_m2: 8, completed_at: "2026-10-04T10:00:00Z",
    }]);
    const attributionQuery = vi.fn().mockReturnValueOnce(current).mockReturnValueOnce(previous);
    mocks.createClient.mockResolvedValue({
      from: vi.fn((table: string) => table === "projects" ? projects : table === "studio_members" ? members : attributionQuery()),
    });

    await expect(productivityComparison({ userId, period: "month" })).resolves.toMatchObject({
      items: [{
        userId, current: { creditedAreaM2: 12, completedTasks: 1 },
        previous: { creditedAreaM2: 8, completedTasks: 1 }, change: { creditedAreaM2: 4, completedTasks: 0 },
      }],
      total: 1,
    });
    expect(current.gte).toHaveBeenCalledWith("completed_at", "2026-10-31T22:00:00.000Z");
    expect(previous.lt).toHaveBeenCalledWith("completed_at", "2026-10-31T22:00:00.000Z");
    expect(members.eq).toHaveBeenCalledWith("profile.id", userId);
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
  it("accepts later pages of a statistics breakdown", () => {
    expect(calendarStatisticsInput.parse({ offset: 5050 }).offset).toBe(5050);
  });

  it("reports canonical event duration and accepted attendee time", async () => {
    const sources: Record<string, unknown[]> = {
      calendar_events: [{ id: "event-1", event_type: "meeting", starts_at: "2026-11-04T09:00:00Z", ends_at: "2026-11-04T10:00:00Z",
        all_day: false, project_id: "project-1", organizer_id: "organizer-1", assignee_id: null, cancelled_at: null,
        recurrence_rule: null, series_id: null, occurrence_start: null, compensates_time_off_request_id: null }],
      calendar_event_invites: [{ event_id: "event-1", user_id: "person-1", status: "accepted" }],
      studio_members: [{ user_id: "person-1", is_active: true, profile: { full_name: "Avery", is_active: true } }],
      projects: [{ id: "project-1", name: "Lobby" }],
    };
    const eventQuery = queryResult(sources.calendar_events);
    const from = vi.fn((table: string) => table === "calendar_events" ? eventQuery : queryResult(sources[table] ?? []));
    mocks.createClient.mockResolvedValue({ from });
    const result = await calendarStatistics({ period: "3" });
    expect(result).toMatchObject({ period: "3", totals: { count: 1, hours: 1 },
      people: { items: [expect.objectContaining({ id: "person-1", hours: 1 })], total: 1 },
      projects: { items: [expect.objectContaining({ id: "project-1", hours: 1 })], total: 1 } });
    expect(result?.categories.some(({ eventType }) => eventType === "interview")).toBe(false);
    expect(eventQuery.neq).toHaveBeenCalledWith("event_type", "interview");
    expect(eventQuery.is).toHaveBeenCalledWith("recruiting_cycle_id", null);
    expect(from.mock.calls.map(([table]) => table)).not.toContain("crm_leads");
    expect(from.mock.calls.map(([table]) => table)).not.toContain("time_off_requests");
  });

  it("counts completed reviews and sessions without adding timer duration to saved minutes", async () => {
    const sources: Record<string, unknown[]> = {
      work_log_entries: [{ id: "entry-1", user_id: "person-1", work_date: "2026-11-04", activity_kind: "review",
        internal_activity_type: null, task_id: "task-1", review_round_id: "round-1", minutes: 20, task: { project_id: "project-1" } }],
      task_review_rounds: [{ id: "round-1", reviewer_id: "person-1", completed_at: "2026-11-04T10:00:00Z", result: "approved",
        reviewers: [{ reviewer_id: "person-1", approved_at: "2026-11-04T10:00:00Z" }] }],
      review_timer_sessions: [{ id: "timer-1", work_session_id: "session-1", user_id: "person-1", state: "completed", elapsed_us: 1_200_000_000,
        members: [{ round_id: "round-1", finished_at: "2026-11-04T10:00:00Z" }] }],
      studio_members: [{ user_id: "person-1", is_active: true, profile: { full_name: "Avery", is_active: true } }],
      projects: [{ id: "project-1", name: "Lobby" }],
    };
    const from = vi.fn((table: string) => queryResult(sources[table] ?? []));
    mocks.createClient.mockResolvedValue({ from });
    const result = await workStatistics({ period: "3" });
    expect(result).toMatchObject({ period: "3", totals: { reviewsCompleted: 1, reviewSessionsCompleted: 1, reviewMinutes: 20, totalMinutes: 20 },
      employees: { items: [expect.objectContaining({ id: "person-1", reviewsCompleted: 1, reviewSessionsCompleted: 1 })], total: 1 } });
    expect(from.mock.calls.map(([table]) => table)).not.toContain("time_off_requests");
    expect(from.mock.calls.map(([table]) => table)).not.toContain("finance_labor_capacity_revisions");
  });
});
