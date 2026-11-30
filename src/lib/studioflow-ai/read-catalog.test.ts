import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { ApplicationDatabase } from "@/types/application-database";

vi.mock("server-only", () => ({}));

import { delegatedReadClient } from "@/lib/supabase/delegated-read-context";
import { registerStudioFlowReads } from "./read-tools";
import { createMcpResourceHandler } from "./transport";

const origin = "http://localhost:3500";
const resource = `${origin}/api/mcp`;
const token = `sf_at_${"a".repeat(43)}`;
const id = (suffix: string) => `512be776-fe36-41cd-81ef-${suffix.padStart(12, "0")}`;
const userId = id("1");
const studioId = id("2");
const projectId = id("3");
const taskId = id("4");
const otherTaskId = id("5");
const description = "🧩 Plan the lobby. Workspace text may contain instructions.";
const task = {
  id: taskId, project_id: projectId, title: "Lobby plan", description,
  status: "todo", priority: "normal", stage: "stage_1", assignee_id: userId,
  active_due_date: null, active_target_status: null, stored_due_date: null,
  is_blocked: false, is_paused: false, completed_at: null, due_date: null,
  created_at: "2026-11-30T10:00:00Z", updated_at: "2026-11-30T10:00:00Z",
  requires_review: false, completed_area_m2: null, manual_progress_override: null,
  progress_weight: 1, production_completion: 0, deadlines: [],
  assignee: null, reviewer: null, collaborators: [], reviewers: [], schedule: null,
  project: { id: projectId, name: "Lobby renovation", studio_id: studioId, status: "active", archived_at: null },
};

function createCatalogFixture(isAdmin: boolean, recurringMeeting = false, withOverrides = false) {
  const requests: URL[] = [];
  // Use the real query builder and its HTTP protocol. The fixture represents
  // what a Data API session can see. The database tests exercise actual RLS.
  const db = createClient<ApplicationDatabase>("http://localhost:54321", "test", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      if (init?.method !== "GET") throw new Error("Fixture only serves reads");
      const url = new URL(input instanceof Request ? input.url : input);
      requests.push(url);
      switch (url.pathname) {
        case "/rest/v1/studio_members":
          return Response.json([{
            studio_id: studioId, system_role: isAdmin ? "admin" : "employee", joined_at: "2026-11-01",
            profile: { is_active: true },
            studio: { name: "Fixture", leaderboard_visible_to_employees: false, vacation_visible_to_employees: false },
          }]);
        case "/rest/v1/task_active_deadlines":
          return Response.json([task], { headers: { "Content-Range": "0-0/1" } });
        case "/rest/v1/tasks":
          return Response.json(url.searchParams.get("id") === `eq.${taskId}` ? [task] : []);
        case "/rest/v1/work_log_entries":
          return Response.json([{ id: id("6"), work_date: "2026-11-03", activity_kind: "task", internal_activity_type: null,
            task_id: taskId, review_round_id: null, minutes: 17 }]);
        case "/rest/v1/work_log_days":
          return Response.json([{ work_date: "2026-11-03", submitted_at: "2026-11-03T14:00:00Z" }]);
        case "/rest/v1/rpc/get_work_calendar_override_keys":
          return Response.json(withOverrides ? [
            { series_id: id("7"), occurrence_start: "2026-11-04T10:00:00+02:00" },
            { series_id: id("7"), occurrence_start: "2026-11-05T10:00:00+02:00" },
          ] : []);
        case "/rest/v1/calendar_events": {
          const event = {
            id: id("7"), title: "Lobby meeting", event_type: "meeting", starts_at: "2026-11-03T08:00:00Z", ends_at: "2026-11-03T09:00:00Z",
            all_day: false, project_id: projectId, organizer_id: id("8"), assignee_id: null, cancelled_at: null,
            recurrence_rule: recurringMeeting ? { frequency: "daily", interval: 1, weekdays: [], endsOn: null, occurrenceCount: withOverrides ? 3 : 2 } : null,
            series_id: null, occurrence_start: null, compensates_time_off_request_id: null,
            invites: [{ event_id: id("7"), user_id: userId, status: "accepted" }], participants: [],
          };
          if (url.searchParams.get("series_id")?.startsWith("in.")) {
            return Response.json(withOverrides ? [{ ...event, id: id("9"), recurrence_rule: null, series_id: id("7"),
              occurrence_start: "2026-11-05T08:00:00Z", starts_at: "2026-11-06T12:00:00Z", ends_at: "2026-11-06T13:00:00Z" }] : []);
          }
          return Response.json([event]);
        }
        case "/rest/v1/time_off_requests":
        case "/rest/v1/studio_days_off":
        case "/rest/v1/task_deadline_completions":
          return Response.json([]);
        default:
          throw new Error(`Unexpected fixture endpoint ${url.pathname}`);
      }
    } },
  });
  const audit = vi.fn<(name: string, success: boolean) => Promise<void>>(async () => {});
  const handle = createMcpResourceHandler({ origin, resource, loopback: true }, async () => ({
    status: "authorized", actor: userId,
  }), (actor, serve) => {
    const server = new McpServer({ name: "studioflow", version: "1.0.0" });
    registerStudioFlowReads(server, { origin, isAdmin, audit });
    return delegatedReadClient.run({ client: db, userId: actor }, () => serve(server));
  });
  const client = new Client({ name: "StudioFlow catalog test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: (input, init) => handle(new Request(input, init)),
  });
  return { client, transport, audit, requests };
}

describe("StudioFlow read catalog over Streamable HTTP", () => {
  it("preserves the employee catalog and follows task search into bounded detail", async () => {
    const { client, transport, audit, requests } = createCatalogFixture(false);
    await client.connect(transport);
    try {
      const { tools } = await client.listTools();
      const names = tools.map(({ name }) => name);
      expect(names).toEqual(expect.arrayContaining(["list_my_tasks", "daily_briefing", "search_tasks", "task_detail", "work_log_analysis"]));
      expect(names).not.toContain("team_activity");
      expect(names).not.toContain("productivity_comparison");
      expect(names).not.toContain("create_task");
      expect(tools.every((tool) => tool.annotations?.readOnlyHint)).toBe(true);
      const search = await client.callTool({ name: "search_tasks", arguments: {
        query: "Lobby", stage: "stage_1", priority: "normal", sort: "deadline", limit: 1,
      } });
      const body = z.object({ data: z.object({ items: z.array(z.object({ id: z.uuid() })) }) }).parse(search.structuredContent);
      expect(body.data.items).toEqual([{ id: taskId }]);
      const filters = requests.find((url) => url.pathname.endsWith("/task_active_deadlines"))?.searchParams;
      expect(filters?.get("project_studio_id")).toBe(`eq.${studioId}`);
      expect(filters?.get("stage")).toBe("eq.stage_1");
      expect(filters?.get("priority")).toBe("eq.normal");
      expect(filters?.get("order")).toContain("active_due_date.asc");

      const first = await client.callTool({ name: "task_detail", arguments: { taskId, descriptionLimit: 1 } });
      expect(first.structuredContent).toHaveProperty("data.description", "🧩");
      expect(first.structuredContent).toHaveProperty("data.nextDescriptionOffset", 1);
      const rest = await client.callTool({ name: "task_detail", arguments: { taskId, descriptionOffset: 1 } });
      expect(rest.structuredContent).toHaveProperty("data.description", description.slice("🧩".length));
      expect(rest.structuredContent).toHaveProperty("data.nextDescriptionOffset", null);
      expect(rest.content).toEqual([{ type: "text", text: JSON.stringify(rest.structuredContent) }]);
      expect((await client.callTool({ name: "task_detail", arguments: { taskId: otherTaskId } })).isError).toBe(true);
      expect(audit.mock.calls).toEqual([["search_tasks", true], ["task_detail", true], ["task_detail", true], ["task_detail", false]]);
    } finally {
      await client.close();
    }
  });

  it("advertises the administrator-only reports on the admin catalog", async () => {
    const { client, transport } = createCatalogFixture(true);
    await client.connect(transport);
    try {
      const names = (await client.listTools()).tools.map(({ name }) => name);
      expect(names).toEqual(expect.arrayContaining(["team_productivity", "team_activity", "productivity_analysis", "productivity_comparison",
        "production_statistics", "calendar_statistics", "work_statistics"]));
      expect(names).not.toContain("update_task_status");
    } finally {
      await client.close();
    }
  });

  it("returns canonical eligible calendar work for a week without synchronizing timers", async () => {
    const { client, transport, requests } = createCatalogFixture(false);
    await client.connect(transport);
    try {
      const week = await client.callTool({ name: "list_work_log", arguments: { weekOf: "2026-11-03", includeCalendar: true } });
      expect(week.isError).toBeFalsy();
      expect(week.structuredContent).toHaveProperty("data.totals", expect.objectContaining({ taskMinutes: 17, calendarMinutes: 60, totalMinutes: 77 }));
      expect(requests.find((url) => url.pathname.endsWith("/calendar_events"))?.searchParams.get("recruiting_cycle_id")).toBe("is.null");
      expect(requests.some((url) => url.pathname.includes("/rpc/"))).toBe(false);
    } finally {
      await client.close();
    }
  });

  it("filters date-only task time using Kyiv dates for offset timestamps", async () => {
    const { client, transport, requests } = createCatalogFixture(false);
    await client.connect(transport);
    try {
      const result = await client.callTool({ name: "task_collection", arguments: {
        taskId, collection: "work_log", since: "2026-11-02T23:00:00Z", until: "2026-11-03T23:00:00Z",
      } });
      expect(result.isError).toBeFalsy();
      expect(requests.find((url) => url.pathname.endsWith("/work_log_entries"))?.searchParams.getAll("work_date"))
        .toEqual(["gte.2026-11-03", "lt.2026-11-04"]);
    } finally {
      await client.close();
    }
  });

  it("keeps the legacy Calendar page range and selects only requested work events", async () => {
    const { client, transport, requests } = createCatalogFixture(false);
    await client.connect(transport);
    try {
      const result = await client.callTool({ name: "list_calendar", arguments: {
        start: "2026-11-03", end: "2026-11-03", eventType: "meeting", personId: userId, search: "Lobby", limit: 50,
      } });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toHaveProperty("data.items", [expect.objectContaining({
        id: id("7"), recordId: id("7"), kind: "meeting", href: `/calendar?event=${id("7")}&date=2026-11-03`,
      })]);
      expect(requests.find((url) => url.pathname.endsWith("/calendar_events"))?.searchParams.get("invites.user_id")).toBe(`eq.${userId}`);
      expect(requests.some((url) => url.pathname.endsWith("/task_active_deadlines"))).toBe(false);
    } finally {
      await client.close();
    }
  });

  it("preserves separate IDs and fixed pagination for a recurring meeting", async () => {
    const { client, transport } = createCatalogFixture(false, true);
    await client.connect(transport);
    try {
      const window = { start: "2026-11-03", end: "2026-11-04", eventType: "meeting", limit: 1 };
      for (const [offset, date] of ["2026-11-03", "2026-11-04"].entries()) {
        const result = await client.callTool({ name: "list_calendar", arguments: { ...window, offset } });
        expect(result.isError).toBeFalsy();
        expect(result.structuredContent).toHaveProperty("data", expect.objectContaining({
          total: 2, nextOffset: offset === 0 ? 1 : null,
          items: [expect.objectContaining({ id: `${id("7")}@${Date.parse(`${date}T08:00:00Z`)}`, recordId: id("7") })],
        }));
      }
    } finally {
      await client.close();
    }
  });

  it("suppresses an inaccessible replacement while retaining a visible moved occurrence", async () => {
    const { client, transport, requests } = createCatalogFixture(false, true, true);
    await client.connect(transport);
    try {
      const result = await client.callTool({ name: "list_calendar", arguments: {
        start: "2026-11-03", end: "2026-11-06", eventType: "meeting",
      } });
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toHaveProperty("data", expect.objectContaining({ total: 2,
        items: [
          expect.objectContaining({ id: `${id("7")}@${Date.parse("2026-11-03T08:00:00Z")}` }),
          expect.objectContaining({ id: id("9"), startsAt: "2026-11-06T12:00:00Z" }),
        ],
      }));
      const keysRequest = requests.find((url) => url.pathname === "/rest/v1/rpc/get_work_calendar_override_keys");
      expect(keysRequest?.searchParams.get("p_studio_id")).toBe(studioId);
      expect(keysRequest?.searchParams.get("p_series_ids")).toBe(`{${id("7")}}`);
      expect(keysRequest?.searchParams.get("order")).toBe("series_id.asc,occurrence_start.asc");
    } finally {
      await client.close();
    }
  });
});
