import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolve: vi.fn(), createClient: vi.fn(), activity: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/data/queries/active-studio-membership", () => ({ resolveActiveStudioMembership: mocks.resolve }));
vi.mock("@/data/queries/team-activity", () => ({ getTeamActivity: mocks.activity }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { teamActivity, teamDirectory, teamMemberDetail } from "./team";

const studioId = "10000000-0000-4000-8000-000000000001";
const employeeId = "10000000-0000-4000-8000-000000000002";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: {
    studio_id: studioId, system_role: "employee", authenticatedUserId: employeeId,
  } });
});

describe("MCP team directory", () => {
  it("does not let employees request former members", async () => {
    await expect(teamDirectory({ includeFormer: true })).resolves.toBeNull();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  it("hides disabled profiles from non-admin member detail", async () => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: {
      user_id: employeeId, is_active: true, joined_at: null, system_role: "employee",
      profile: { full_name: "Former profile", job_title: "Designer", is_active: false },
    }, error: null });
    const eq = vi.fn(() => ({ eq: vi.fn(() => ({ maybeSingle })) }));
    const from = vi.fn(() => ({ select: vi.fn(() => ({ eq })) }));
    mocks.createClient.mockResolvedValue({ from });
    await expect(teamMemberDetail({ userId: employeeId })).resolves.toBeNull();
  });

  it("returns only compact administrator activity measures and uses a finance-free calendar summary", async () => {
    mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: {
      studio_id: studioId, system_role: "admin", authenticatedUserId: employeeId,
    } });
    mocks.activity.mockResolvedValue({ month: "2026-11", people: [{
      id: employeeId, name: "Avery", active: true, workdayMinutes: 480,
      days: [{ recorded: true, minutes: 90, runningTasks: [{ id: "task" }], absences: [{ type: "medical", notes: "private" }] }],
    }] });
    const result = await teamActivity({ month: "2026-11" });
    expect(mocks.activity).toHaveBeenCalledWith("2026-11", undefined, {
      workdayMinutes: expect.any(Number), excludeInterviews: true,
    });
    expect(result).toMatchObject({ people: [{ id: employeeId, recordedDays: 1, recordedMinutes: 90, daysWithRunningTasks: 1, daysWithApprovedAbsence: 1 }] });
    expect(JSON.stringify(result)).not.toContain("medical");
    expect(JSON.stringify(result)).not.toContain('"notes"');
    expect(JSON.stringify(result)).not.toContain("workdayMinutes");
  });
});
