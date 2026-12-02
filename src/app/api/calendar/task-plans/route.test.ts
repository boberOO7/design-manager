import { createClient } from "@supabase/supabase-js";
import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";
import { TASK_CHOICE_PAGE_SIZE } from "@/lib/task-choice-search";

const mocks = vi.hoisted(() => ({ resolveMembership: vi.fn(), createClient: vi.fn() }));
vi.mock("@/data/queries/active-studio-membership", () => ({ resolveActiveStudioMembership: mocks.resolveMembership }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.resolveMembership.mockResolvedValue({ status: "ACTIVE_STUDIO", membership: { studio_id: "studio" } });
});

it("searches the task and project on the server with a single bounded request", async () => {
  const tasks = Array.from({ length: TASK_CHOICE_PAGE_SIZE + 1 }, (_, index) => ({
    id: String(index), project_id: "project", title: `Task ${index}`, project: { name: "Project" },
  }));
  const requests: URL[] = [];
  mocks.createClient.mockResolvedValue(createClient("http://localhost:54321", "test-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async input => {
      requests.push(new URL(input instanceof Request ? input.url : input));
      return Response.json(tasks);
    } },
  }));

  const params = new URLSearchParams({ q: 'Office, "A%"', offset: String(TASK_CHOICE_PAGE_SIZE) });
  const response = await GET(new Request(`http://localhost/api/calendar/task-plans?${params}`));
  const page = await response.json();
  expect(response.status).toBe(200);
  expect(page.hasMore).toBe(true);
  expect(page.choices).toHaveLength(TASK_CHOICE_PAGE_SIZE);
  expect(page.choices[0]).toEqual({ id: "0", projectId: "project", title: "Task 0", projectName: "Project" });
  expect(requests).toHaveLength(1);
  const query = requests[0].searchParams;
  expect(query.get("offset")).toBe(String(TASK_CHOICE_PAGE_SIZE));
  expect(query.get("limit")).toBe(String(TASK_CHOICE_PAGE_SIZE + 1));
  expect(query.get("order")).toBe("title.asc,id.asc");
  expect(query.get("project.studio_id")).toBe("eq.studio");
  expect(query.get("matching_project.name")).toBe('ilike.%Office, "A\\%"%');
  expect(query.get("or")).toBe(`(title.ilike.${JSON.stringify('%Office, "A\\%"%')},matching_project.not.is.null)`);
});

it("rejects invalid pages and requests without an active studio", async () => {
  expect((await GET(new Request("http://localhost/api/calendar/task-plans?offset=-1"))).status).toBe(400);
  mocks.resolveMembership.mockResolvedValue({ status: "UNAUTHENTICATED" });
  expect((await GET(new Request("http://localhost/api/calendar/task-plans"))).status).toBe(403);
  expect(mocks.createClient).not.toHaveBeenCalled();
});
