import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ admin: vi.fn(), client: vi.fn(), rpc: vi.fn(), schedule: vi.fn() }));
vi.mock("@/data/queries/active-studio-admin", () => ({ getActiveStudioAdmin: mocks.admin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/finance-automatic-labor", () => ({ scheduleAutomaticLabor: mocks.schedule }));
import { saveStandardWorkday, saveWorkdayGuide } from "./actions";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.admin.mockResolvedValue({ studio_id: "verified" });
  mocks.client.mockResolvedValue({ rpc: mocks.rpc });
  mocks.rpc.mockResolvedValue({ error: null });
});

it("refreshes payroll attribution after the guarded capacity save succeeds", async () => {
  expect(await saveStandardWorkday(360)).toBe(true);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("set_standard_workday_minutes", { p_studio_id: "verified", p_minutes: 360 });
  expect(mocks.schedule).toHaveBeenCalledExactlyOnceWith("verified");
});

it("requires valid minutes and verified administration before creating a client", async () => {
  for (const minutes of [0, -60, 0.5, NaN, Infinity, 2147483648]) expect(await saveStandardWorkday(minutes)).toBe(false);
  mocks.admin.mockResolvedValue(null);
  expect(await saveStandardWorkday(360)).toBe(false);
  expect(mocks.client).not.toHaveBeenCalled();
  expect(mocks.schedule).not.toHaveBeenCalled();
});

it("does not schedule attribution after a failed capacity save", async () => {
  mocks.rpc.mockResolvedValue({ error: { message: "denied" } });
  expect(await saveStandardWorkday(360)).toBe(false);
  expect(mocks.schedule).not.toHaveBeenCalled();
});

it("saves a workday guide for the verified studio without scheduling labor", async () => {
  expect(await saveWorkdayGuide({ startMinute: 570, endMinute: 1110,
    fixedLunchStartMinute: 720, fixedLunchEndMinute: 780 })).toBe(true);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("set_studio_workday_guide_with_lunch", {
    p_studio_id: "verified", p_start_minute: 570, p_end_minute: 1110,
    p_fixed_lunch_start_minute: 720, p_fixed_lunch_end_minute: 780,
  });
  expect(mocks.schedule).not.toHaveBeenCalled();
});

it("disables fixed lunch through the new workday guide RPC", async () => {
  expect(await saveWorkdayGuide({ startMinute: 570, endMinute: 1110,
    fixedLunchStartMinute: null, fixedLunchEndMinute: null })).toBe(true);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("set_studio_workday_guide_with_lunch", {
    p_studio_id: "verified", p_start_minute: 570, p_end_minute: 1110,
  });
});

it("preserves existing fixed lunch when a legacy caller only saves workday markers", async () => {
  expect(await saveWorkdayGuide({ startMinute: 570, endMinute: 1110 })).toBe(true);
  expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("set_studio_workday_guide", {
    p_studio_id: "verified", p_start_minute: 570, p_end_minute: 1110,
  });
});

it("rejects invalid workday guide ranges and requires an active administrator", async () => {
  for (const guide of [{ startMinute: -1, endMinute: 1080 }, { startMinute: 540, endMinute: 539 },
    { startMinute: 540, endMinute: 540 }, { startMinute: 540, endMinute: 1441 },
    { startMinute: 540, endMinute: 1080, fixedLunchStartMinute: 720, fixedLunchEndMinute: null },
    { startMinute: 540, endMinute: 1080, fixedLunchStartMinute: 720, fixedLunchEndMinute: 781 },
    { startMinute: 540, endMinute: 1080, fixedLunchStartMinute: 480, fixedLunchEndMinute: 540 }]) {
    expect(await saveWorkdayGuide(guide)).toBe(false);
  }
  mocks.admin.mockResolvedValue(null);
  expect(await saveWorkdayGuide({ startMinute: 540, endMinute: 1080 })).toBe(false);
  expect(mocks.client).not.toHaveBeenCalled();
});
