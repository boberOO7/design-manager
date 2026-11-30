import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { internalWorkLogActions } from "./work-log-internal-action";

const id = "10000000-0000-4000-8000-000000000001";
const migration = readFileSync("supabase/migrations/20261130117600_mcp_internal_work_log_entry.sql", "utf8");
const actionSource = readFileSync("src/lib/studioflow-ai/work-log-internal-action.ts", "utf8");

describe("StudioFlow internal Work Log action", () => {
  it("limits requests to the existing administrator-only internal activities", () => {
    expect(internalWorkLogActions.map(({ name, endpoint, adminOnly }) => [name, endpoint, adminOnly])).toEqual([
      ["save_internal_work_log_entry", "POST /rest/v1/rpc/save_mcp_internal_work_log_entry", true],
    ]);
    expect(internalWorkLogActions[0]!.normalize({ workDate: "2026-11-30", activityType: "studio_work", minutes: 45 })).toEqual({
      workDate: "2026-11-30", activityType: "studio_work", minutes: 45,
    });
    expect(() => internalWorkLogActions[0]!.normalize({ workDate: "2026-11-30", activityType: "task", minutes: 45 })).toThrow();
    expect(() => internalWorkLogActions[0]!.normalize({ workDate: "2026-11-30", activityType: "team_walkthrough", minutes: 45, userId: id })).toThrow();
  });

  it("uses a transaction-bound snapshot, rejects timer-backed dates, and delegates to the canonical day saver", () => {
    expect(migration).toContain("a.operation='save_internal_work_log_entry'");
    expect(migration).toContain("m.system_role='admin'");
    expect(migration).toContain("state='active'");
    expect(migration).toContain("t.elapsed_us>0");
    expect(migration).toContain("The saved Work Log entries changed after approval");
    expect(migration).toContain("perform public.save_daily_work_log(work_day,save_entries,null)");
    expect(actionSource).toContain("Save and submit this Work Log day");
  });
});
