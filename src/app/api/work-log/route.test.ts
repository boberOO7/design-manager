import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ resolve: vi.fn(), client: vi.fn(), rpc: vi.fn(), schedule: vi.fn(), savedEntries: vi.fn(), savedLunch: vi.fn(), busyBlocks: vi.fn(), choices: vi.fn(), day: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/data/queries/active-studio-membership", () => ({ resolveActiveStudioMembership: mocks.resolve }));
vi.mock("@/data/queries/all-rows", () => ({ loadAllRows: async () => ({ data: mocks.savedEntries(), error: null }) }));
vi.mock("@/data/queries/work-log", () => ({ getDailyWorkLog: mocks.day, getWeeklyWorkLog: vi.fn(), getWorkLogChoices: mocks.choices, getWorkLogReminders: vi.fn(),
  getWorkLogBusyBlocksForMember: mocks.busyBlocks }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/finance-automatic-labor", () => ({ scheduleAutomaticLabor: mocks.schedule }));
import { GET, PUT } from "./route";
beforeEach(() => {
  mocks.savedEntries.mockReturnValue([]);
  mocks.savedLunch.mockResolvedValue({ data: null, error: null });
  mocks.busyBlocks.mockResolvedValue([]);
  mocks.client.mockResolvedValue({ rpc: mocks.rpc, from: vi.fn().mockReturnValue({
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), maybeSingle: mocks.savedLunch,
  }) });
});
afterEach(() => vi.clearAllMocks());
const payload = { date: "2026-05-20", entries: [{ activity_kind: "internal", internal_activity_type: "team_walkthrough",
  task_id: null, review_round_id: null, minutes: 45 }] };
const request = (internalType: string) => new Request("http://localhost/api/work-log", { method: "PUT", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ ...payload, entries: payload.entries.map(entry => ({ ...entry, internal_activity_type: internalType })) }) });
it.each(["team_walkthrough", "studio_work"])("rejects %s for an employee before creating the database client", async internalType => {
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { system_role: "employee" } });
  expect((await PUT(request(internalType))).status).toBe(403);
  expect(mocks.client).not.toHaveBeenCalled();
});
it.each(["team_walkthrough", "studio_work"])("passes an admin's %s through the existing atomic daily save", async internalType => {
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { system_role: "admin", studio_id: "studio", authenticatedUserId: "admin" } });
  mocks.client.mockResolvedValue({ rpc: mocks.rpc, from: vi.fn() });
  mocks.rpc.mockResolvedValue({ error: null });
  expect((await PUT(request(internalType))).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith("save_daily_work_log", { p_work_date: payload.date,
    p_entries: payload.entries.map(entry => ({ ...entry, internal_activity_type: internalType })), p_timer_snapshot: undefined });
});

const taskPayload = { date: "2026-05-20", entries: [{ activity_kind: "task", task_id: "10000000-0000-4000-8000-000000000004",
  review_round_id: null, minutes: 60, time_blocks: [{ startsAt: "2026-05-20T08:00:00.000Z", endsAt: "2026-05-20T09:00:00.000Z" }] }] };
const taskRequest = (payload: unknown = taskPayload) => new Request("http://localhost/api/work-log", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });

it("allows work in a saved default lunch slot when lunch moves in the same save", async () => {
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { system_role: "employee", studio_id: "studio", authenticatedUserId: "member" } });
  mocks.savedLunch.mockResolvedValue({ data: { is_fixed: true, intervals: taskPayload.entries[0].time_blocks }, error: null });
  mocks.rpc.mockResolvedValue({ error: null });
  const lunchBreaks = [{ startsAt: "2026-05-20T09:00:00.000Z", endsAt: "2026-05-20T10:00:00.000Z" }];
  expect((await PUT(taskRequest({ ...taskPayload, lunchBreaks }))).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith("save_daily_work_log_with_lunch", expect.objectContaining({ p_lunch_breaks: lunchBreaks }));
});

it("limits the combined duration of manual lunch breaks to one hour", async () => {
  const lunch = { ...taskPayload.entries[0].time_blocks[0] };
  const extra = { startsAt: lunch.endsAt, endsAt: "2026-05-20T09:01:00.000Z" };
  expect((await PUT(taskRequest({ ...taskPayload, lunchBreaks: [lunch, extra] }))).status).toBe(400);
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("reports a lunch policy conflict from the atomic save", async () => {
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { system_role: "admin", studio_id: "studio", authenticatedUserId: "admin" } });
  mocks.rpc.mockResolvedValueOnce({ error: { message: "lunch_policy_conflict" } });
  const fixedLunch = taskPayload.entries[0].time_blocks[0];
  mocks.day.mockResolvedValueOnce({ fixedLunch, lunchBreaks: [] });
  const response = await PUT(request("studio_work"));
  expect(response.status).toBe(409);
  await expect(response.json()).resolves.toMatchObject({ reason: "lunch_policy_conflict", fixedLunch, lunchBreaks: [] });
});

it.each(["another task", "unchanged lunch"] as const)("rejects a new interval overlapping %s before saving", async conflict => {
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { system_role: "employee", studio_id: "studio", authenticatedUserId: "member" } });
  const otherTask = { ...taskPayload.entries[0], task_id: "10000000-0000-4000-8000-000000000005" };
  const entries = conflict === "another task" ? [...taskPayload.entries, otherTask] : taskPayload.entries;
  if (conflict === "unchanged lunch") mocks.savedLunch.mockResolvedValue({ data: { intervals: otherTask.time_blocks }, error: null });
  const response = await PUT(taskRequest({ ...taskPayload, entries }));
  expect(response.status).toBe(409);
  await expect(response.json()).resolves.toEqual({ success: false, reason: "interval_conflict" });
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("rejects new task intervals overlapping calendar occupancy and returns refreshed blocks", async () => {
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { system_role: "employee", studio_id: "studio", authenticatedUserId: "member" } });
  const busyBlocks = [{ id: "event", startsAt: "2026-05-20T08:30:00.000Z", endsAt: "2026-05-20T09:30:00.000Z",
    allDay: false, source: "calendar_event", title: "Site visit", eventType: "site_visit" }];
  mocks.busyBlocks.mockResolvedValue(busyBlocks);
  const response = await PUT(taskRequest());
  expect(response.status).toBe(409);
  await expect(response.json()).resolves.toEqual({ success: false, reason: "calendar_conflict", busyBlocks });
  expect(mocks.rpc).not.toHaveBeenCalled();
});

it("allows an unchanged saved interval to remain during unrelated edits", async () => {
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { system_role: "employee", studio_id: "studio", authenticatedUserId: "member" } });
  mocks.savedEntries.mockReturnValue([{ ...taskPayload.entries[0], correction_id: null, internal_activity_type: null,
    time_blocks: taskPayload.entries[0].time_blocks }]);
  mocks.busyBlocks.mockResolvedValue([{ id: "event", startsAt: "2026-05-20T08:30:00.000Z", endsAt: "2026-05-20T09:30:00.000Z",
    allDay: false, source: "calendar_event", title: "Site visit", eventType: "site_visit" }]);
  mocks.client.mockResolvedValue({ rpc: mocks.rpc, from: vi.fn() });
  mocks.rpc.mockResolvedValue({ error: null });
  expect((await PUT(taskRequest())).status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledOnce();
});

it.each([
  { ...taskPayload.entries[0], activity_kind: "review", review_round_id: "10000000-0000-4000-8000-000000000006" },
  { ...taskPayload.entries[0], activity_kind: "internal", task_id: null, internal_activity_type: "studio_work" },
])("passes $activity_kind intervals through the same day saver", async entry => {
  mocks.resolve.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { system_role: "admin", studio_id: "studio", authenticatedUserId: "admin" } });
  mocks.rpc.mockResolvedValue({ error: null });
  const response = await PUT(taskRequest({ ...taskPayload, entries: [entry] }));
  expect(response.status).toBe(200);
  expect(mocks.rpc).toHaveBeenCalledWith("save_daily_work_log", expect.objectContaining({
    p_entries: [expect.objectContaining({ activity_kind: entry.activity_kind, time_blocks: entry.time_blocks })],
  }));
});

it("loads additional review choices for the day timeline", async () => {
  mocks.choices.mockResolvedValue({ choices: [], hasMore: false, nextCursor: null });
  const response = await GET(new Request("http://localhost/api/work-log?mode=choices&scope=timeline&date=2026-05-20&cursor=review:24"));
  expect(response.status).toBe(200);
  expect(mocks.choices).toHaveBeenCalledWith({ date: "2026-05-20", scope: "timeline", q: "", cursor: "review:24" });
});
