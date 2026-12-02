import { createClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { instantToDateOnly, zonedWallTimeToIso } from "@/lib/calendar";
import { workLogDayBounds } from "@/lib/work-log";

const mocks = vi.hoisted(() => ({ membership: vi.fn(), client: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("./active-studio-membership", () => ({ resolveActiveStudioMembership: mocks.membership }));
vi.mock("./tasks", () => ({ getMyTaskStageNames: vi.fn().mockResolvedValue({}) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
import { getDailyWorkLog, getWorkLogChoices, getWorkLogReminders } from "./work-log";

const studio = "10000000-0000-4000-8000-000000000001";
const member = "10000000-0000-4000-8000-000000000002";
const project = "10000000-0000-4000-8000-000000000003";
const task = "10000000-0000-4000-8000-000000000004";
const round = "10000000-0000-4000-8000-000000000005";

function mockWorkLogRequests(read: (table: string, filters: URLSearchParams) => unknown) {
  const requests: Array<{ table: string; filters: URLSearchParams }> = [];
  mocks.membership.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: {
    authenticatedUserId: member, studio_id: studio, joined_at: "2026-05-01T08:00:00Z",
  } });
  mocks.client.mockResolvedValue(createClient("http://localhost:54321", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async input => {
      const url = new URL(input instanceof Request ? input.url : input);
      const table = url.pathname.split("/").at(-1) ?? "";
      requests.push({ table, filters: url.searchParams });
      return Response.json(read(table, url.searchParams));
    } },
  }));
  return requests;
}

function emptyDayRows(table: string) {
  if (table === "get_work_log_timer_snapshot") return { entries: [], timerSnapshot: {}, studioId: studio, changed: false };
  if (table === "studios") return { workday_guide_start_minute: 540, workday_guide_end_minute: 1080 };
  return [];
}

it("uses studio lunch for an unsubmitted day and the saved lunch mode for historical edits", async () => {
  const date = "2026-11-12";
  const configured = { workday_guide_start_minute: 540, workday_guide_end_minute: 1080, fixed_lunch_start_minute: 720, fixed_lunch_end_minute: 780 };
  const recorded = { startsAt: "2026-11-12T11:00:00.000Z", endsAt: "2026-11-12T11:30:00.000Z" };
  const day = (is_fixed: boolean) => ({ submitted_at: recorded.endsAt, lunch: { intervals: [recorded], is_fixed } });
  for (const [stored, fixedLunch, lunchBreaks] of [
    [null, { startsAt: "2026-11-12T10:00:00.000Z", endsAt: "2026-11-12T11:00:00.000Z" }, []],
    [day(true), recorded, []],
    [day(false), null, [recorded]],
    [{ submitted_at: recorded.endsAt, lunch: null }, null, []],
  ] as const) {
    mockWorkLogRequests(table => table === "studios" ? configured : table === "work_log_days" ? (stored ? [stored] : []) : emptyDayRows(table));
    expect(await getDailyWorkLog(date)).toMatchObject({ fixedLunch, lunchBreaks });
  }
});

it("loads a targeted task and scopes the current-day suggestions without fetching the catalogue", async () => {
  const requests = mockWorkLogRequests((table, filters) => {
    if (table !== "tasks" || !filters.has("id")) return emptyDayRows(table);
    return [{ id: task, title: "Historical task", status: "completed", assignee_id: member, project_id: project,
      stage: "stage_1", completed_at: "2026-08-01", created_at: "2026-06-01T11:00:00Z",
      project: { name: "Project", status: "archived", archived_at: "2026-09-01T11:00:00Z" }, collaborators: [] }];
  });
  const log = await getDailyWorkLog(instantToDateOnly(new Date().toISOString()), task);
  expect(log?.rows).toMatchObject([{ task_id: task, title: "Historical task", minutes: 0, isParticipating: true }]);
  expect(log).not.toHaveProperty("activeTasks");
  const taskReads = requests.filter(request => request.table === "tasks");
  expect(taskReads).toHaveLength(2);
  expect(taskReads[0].filters.get("select")).toContain("project:projects!tasks_project_id_fkey!inner()");
  expect(taskReads[0].filters.get("project.studio_id")).toBe(`eq.${studio}`);
  expect(taskReads[0].filters.get("or")).toContain("collaborators.not.is.null");
  expect(taskReads[1].filters.get("id")).toBe(`in.(${task})`);
  expect(requests.some(request => request.table === "task_review_rounds")).toBe(false);
});

it("continues through empty task groups to find assigned reviews by project", async () => {
  const requests = mockWorkLogRequests(table => table === "task_review_rounds" ? [{ id: round, task_id: task, round_number: 1,
    task: { title: "Concept", project_id: project, stage: "stage_1", project: { name: "River House" } } }] : []);

  await expect(getWorkLogChoices({ date: "2026-11-12", scope: "personal", q: "River House", cursor: null })).resolves.toMatchObject({
    choices: [{ task_id: task, review_round_id: round, projectName: "River House" }], hasMore: false, nextCursor: null,
  });
  const reviews = requests.find(request => request.table === "task_review_rounds")?.filters;
  expect(reviews?.get("reviewers.reviewer_id")).toBe(`eq.${member}`);
  expect(reviews?.get("task.matching_project.name")).toBe("ilike.%River House%");
  expect(reviews?.get("task.or")).toContain("matching_project.not.is.null");
  expect(requests.every(({ filters }) => Number(filters.get("limit")) <= 31)).toBe(true);
});

it("checks an overnight original before the range when its occurrence was moved away", async () => {
  const template = { id: "series", event_type: "meeting", organizer_id: member, all_day: false,
    starts_at: "2026-11-08T21:00:00.000Z", ends_at: "2026-11-09T01:00:00.000Z", project_id: null, assignee_id: null,
    cancelled_at: null, recurrence_rule: { frequency: "weekly", interval: 1, weekdays: [0], endsOn: null, occurrenceCount: 1 },
    series_id: null, occurrence_start: null, compensates_time_off_request_id: null, invites: [], participants: [] };
  const moved = { ...template, id: "moved", recurrence_rule: null, series_id: template.id, occurrence_start: template.starts_at,
    starts_at: "2026-11-11T21:00:00.000Z", ends_at: "2026-11-12T01:00:00.000Z" };
  const requests = mockWorkLogRequests((table, filters) => table === "calendar_events"
    ? filters.has("series_id") ? [moved] : [template] : emptyDayRows(table));
  const result = await getDailyWorkLog("2026-11-09");
  expect(result?.calendar.minutes).toBe(0);
  const override = requests.find(request => request.table === "calendar_events" && request.filters.has("series_id"));
  expect(override?.filters.getAll("occurrence_start")).toEqual([`gte.${template.starts_at}`, "lt.2026-11-09T22:00:00.000Z"]);
});

it("returns future personal calendar intervals and approved leave without counting makeup as busy", async () => {
  const date = instantToDateOnly(new Date().toISOString());
  const { start } = workLogDayBounds(date);
  const startMs = Date.parse(start);
  const meeting = { id: "meeting", event_type: "meeting", title: "Client review", organizer_id: "other", all_day: false,
    starts_at: new Date(startMs + 9 * 3_600_000).toISOString(), ends_at: new Date(startMs + 10 * 3_600_000).toISOString(),
    project_id: null, assignee_id: null, cancelled_at: null, recurrence_rule: null, series_id: null, occurrence_start: null,
    compensates_time_off_request_id: null, invites: [{ event_id: "meeting", user_id: member, status: "accepted" }], participants: [] };
  const makeup = { ...meeting, id: "makeup", event_type: "work_makeup", title: "Makeup hours", organizer_id: member,
    starts_at: new Date(startMs + 11 * 3_600_000).toISOString(), ends_at: new Date(startMs + 12 * 3_600_000).toISOString(), invites: [] };
  const leave = { id: "leave", request_type: "medical_appointment", start_date: date, end_date: date, start_time: "13:15:00", end_time: "14:00:00", all_day: false };
  mockWorkLogRequests((table, filters) => {
    if (table === "calendar_events") return filters.has("series_id") ? [] : [meeting, makeup];
    if (table === "time_off_requests") return [leave];
    return emptyDayRows(table);
  });
  const log = await getDailyWorkLog(date);
  expect(log?.busyBlocks).toEqual([
    { id: "meeting", startsAt: new Date(startMs + 9 * 3_600_000).toISOString(), endsAt: new Date(startMs + 10 * 3_600_000).toISOString(),
      allDay: false, source: "calendar_event", title: "Client review", eventType: "meeting" },
    { id: "leave", startsAt: zonedWallTimeToIso(`${date}T13:15`), endsAt: zonedWallTimeToIso(`${date}T14:00`),
      allDay: false, source: "time_off", requestType: "medical_appointment" },
  ]);
});

it("clips full-day calendar and approved leave blocks to the Kyiv work date", async () => {
  const date = instantToDateOnly(new Date().toISOString());
  const { start, end } = workLogDayBounds(date);
  const allDayMeeting = { id: "all-day", event_type: "meeting", title: "Workshop", organizer_id: "other", all_day: true,
    starts_at: start, ends_at: end, project_id: null, assignee_id: null, cancelled_at: null, recurrence_rule: null,
    series_id: null, occurrence_start: null, compensates_time_off_request_id: null,
    invites: [{ event_id: "all-day", user_id: member, status: "accepted" }], participants: [] };
  const leave = { id: "day-off", request_type: "day_off", start_date: date, end_date: date, start_time: null, end_time: null, all_day: true };
  mockWorkLogRequests((table, filters) => {
    if (table === "calendar_events") return filters.has("series_id") ? [] : [allDayMeeting];
    if (table === "time_off_requests") return [leave];
    return emptyDayRows(table);
  });
  await expect(getDailyWorkLog(date)).resolves.toMatchObject({ busyBlocks: [
    { id: "all-day", startsAt: start, endsAt: end, allDay: true, source: "calendar_event", title: "Workshop", eventType: "meeting" },
    { id: "day-off", startsAt: start, endsAt: end, allDay: true, source: "time_off", requestType: "day_off" },
  ] });
});

describe("work log reminder calendar query", () => {
  afterEach(() => vi.clearAllMocks());

  it.each([
    { label: "without a company break", daysOff: [], missingDates: ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07"] },
    { label: "with a break starting before the window", daysOff: [{ date: "2026-11-01", end_date: "2026-11-04" }], missingDates: ["2026-11-05", "2026-11-06", "2026-11-07"] },
  ])("loads the verified member's makeup schedule $label", async ({ daysOff, missingDates }) => {
    mocks.membership.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: {
      authenticatedUserId: "employee", studio_id: "studio", joined_at: "2026-11-02T08:00:00Z",
    } });
    const makeup = { id: "makeup", event_type: "work_makeup", organizer_id: "employee", all_day: false,
      starts_at: "2026-11-07T08:00:00Z", ends_at: "2026-11-07T10:00:00Z", project_id: null, assignee_id: null,
      cancelled_at: null, recurrence_rule: null, series_id: null, occurrence_start: null, compensates_time_off_request_id: null,
      invites: [], participants: [] };
    const calendars = vi.fn();
    mocks.client.mockResolvedValue({ from: vi.fn((table: string) => ({
      select: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), lte: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(), lt: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(),
      eq: vi.fn(function (this: unknown, field: string, value: unknown) { calendars(table, field, value); return this; }),
      range: vi.fn().mockResolvedValue({ data: table === "calendar_events" ? [makeup] : table === "studio_days_off" ? daysOff : [], error: null }),
    })) });
    await expect(getWorkLogReminders(new Date("2026-11-08T12:00:00Z"))).resolves.toMatchObject({
      scope: "studio:employee", latestEligibleDate: "2026-11-07",
      missingDates,
    });
    expect(calendars).toHaveBeenCalledWith("calendar_events", "studio_id", "studio");
    expect(calendars).toHaveBeenCalledWith("time_off_requests", "user_id", "employee");
    expect(calendars).toHaveBeenCalledWith("time_off_requests", "all_day", true);
  });

  it("does not load any calendar without active verified membership", async () => {
    mocks.membership.mockResolvedValue({ status: "UNAUTHENTICATED" });
    await expect(getWorkLogReminders()).resolves.toBeNull();
    expect(mocks.client).not.toHaveBeenCalled();
  });
});
