import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ membership: vi.fn(), client: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/data/queries/active-studio-membership", () => ({ getActiveStudioMembership: mocks.membership }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));

import { getProjectWorkTime } from "./project-work-time";

beforeEach(() => vi.resetAllMocks());

it("counts saved task and review minutes once across pages and keeps task identities for stage totals", async () => {
  mocks.membership.mockResolvedValue({ studio_id: "studio", system_role: "admin" });
  const workRows = Array.from({ length: 1000 }, (_, index) => ({
    id: `work-${index}`, task_id: "first-task", activity_kind: "task", minutes: 1,
  }));
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    in: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    range: vi.fn()
      .mockResolvedValueOnce({ data: workRows, error: null })
      .mockResolvedValueOnce({ data: [
        workRows[999],
        { id: "first-review", task_id: "first-task", activity_kind: "review", minutes: 15 },
        { id: "second-review", task_id: "second-task", activity_kind: "review", minutes: 25 },
      ], error: null }),
  };
  const from = vi.fn().mockReturnValue(query);
  mocks.client.mockResolvedValue({ from });

  await expect(getProjectWorkTime("project", "studio")).resolves.toEqual({
    byTask: {
      "first-task": { taskMinutes: 1000, reviewMinutes: 15 },
      "second-task": { taskMinutes: 0, reviewMinutes: 25 },
    },
    total: { taskMinutes: 1000, reviewMinutes: 40 },
    ownTimeOnly: false,
  });
  expect(from.mock.calls).toEqual([["work_log_entries"], ["work_log_entries"]]);
  expect(query.select).toHaveBeenCalledWith("id,task_id,activity_kind,minutes,task:tasks!work_log_entries_task_id_fkey!inner(project_id)");
  expect(query.eq).toHaveBeenCalledWith("studio_id", "studio");
  expect(query.eq).toHaveBeenCalledWith("task.project_id", "project");
  expect(query.in).toHaveBeenCalledWith("activity_kind", ["task", "review"]);
  expect(query.range.mock.calls).toEqual([[0, 999], [1000, 1999]]);
});

it("skips the Work Log query when the active membership belongs to a different studio", async () => {
  mocks.membership.mockResolvedValue({ studio_id: "other-studio", system_role: "admin" });
  await expect(getProjectWorkTime("project", "studio")).resolves.toBeNull();
  expect(mocks.client).not.toHaveBeenCalled();
});
