import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

vi.mock("server-only", () => ({}));

import { createMcpResourceHandler } from "./transport";
import { actionSupabaseFetch, readOnlySupabaseFetch } from "./read-actor";

const origin = "http://localhost:3500";
const resource = origin + "/api/mcp";
const token = "sf_at_" + "a".repeat(43);

function fixture() {
  const authorize = vi.fn(async (credential: string) => credential === token
    ? { status: "authorized" as const, actor: "first" }
    : { status: "invalid_token" as const });
  const handler = createMcpResourceHandler({ origin, resource, loopback: true }, authorize, async (actor, serve) => {
    const server = new McpServer({ name: "StudioFlow fixture", version: "1.0.0" });
    server.registerTool("fixture", { inputSchema: z.object({ value: z.string().max(8) }) }, async ({ value }) => ({
      content: [{ type: "text", text: value }],
      structuredContent: { actor, value },
    }));
    return serve(server);
  });
  return { handler, authorize };
}

describe("StudioFlow Streamable HTTP resource", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ["true", "studioflow:read studioflow:write"],
    ["false", "studioflow:read"],
  ])("guides OAuth scope selection with actions enabled=%s", async (enabled, scopes) => {
    vi.stubEnv("STUDIOFLOW_AI_ACTIONS_ENABLED", enabled);
    const challenge = await fixture().handler(new Request(resource));
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get("WWW-Authenticate")).toContain(`scope="${scopes}"`);
  });

  it("provides OAuth discovery and rejects a foreign browser origin before doing work", async () => {
    const { handler, authorize } = fixture();
    const challenge = await handler(new Request(resource));
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get("WWW-Authenticate")).toContain(
      origin + "/.well-known/oauth-protected-resource/api/mcp",
    );
    const foreign = await handler(new Request(resource, {
      headers: { Origin: "https://foreign.example", Authorization: "Bearer " + token },
    }));
    expect(foreign.status).toBe(403);
    expect(authorize).not.toHaveBeenCalled();
  });

  it("serves a tool over the official MCP client's Streamable HTTP transport", async () => {
    const { handler } = fixture();
    const transport = new StreamableHTTPClientTransport(new URL(resource), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
      fetch: (input, init) => handler(new Request(input, init)),
    });
    const client = new Client({ name: "StudioFlow smoke client", version: "1.0.0" });
    try {
      await client.connect(transport);
      expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(["fixture"]);
      const result = await client.callTool({ name: "fixture", arguments: { value: "ok" } });
      expect(result.structuredContent).toEqual({ actor: "first", value: "ok" });
      const invalid = await client.callTool({ name: "fixture", arguments: { value: "too long for this tool" } });
      expect(invalid.isError).toBe(true);
    } finally {
      await client.close();
    }
  });

  it("bounds the request body before MCP execution", async () => {
    const { handler } = fixture();
    const response = await handler(new Request(resource, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ padding: " ".repeat(34 * 1024) }),
    }));
    expect(response.status).toBe(413);
  });

  it("accepts a stateless legacy 2025 handshake and listed tools", async () => {
    const { handler } = fixture();
    function rpc(method: string, params?: object) {
      return handler(new Request(resource, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "MCP-Protocol-Version": "2025-11-25",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      }));
    }

    const initialized = await rpc("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "Legacy MCP client", version: "1.0.0" },
    });
    expect(initialized.status).toBe(200);
    expect(await initialized.text()).toContain('"protocolVersion":"2025-11-25"');
    const tools = await rpc("tools/list");
    expect(tools.status).toBe(200);
    expect(await tools.text()).toContain('"name":"fixture"');
  });
});

describe("delegated read-only Supabase transport", () => {
  it("allows canonical verification and denies every write shape and credential forwarding", async () => {
    const downstream = vi.fn(async () => new Response());
    const readonlyFetch = readOnlySupabaseFetch(origin, downstream);
    await readonlyFetch(origin + "/auth/v1/user");
    await readonlyFetch(origin + "/rest/v1/tasks?select=id");
    await readonlyFetch(origin + "/rest/v1/rpc/get_personal_task_ids");
    for (const name of [
      "get_calendar_coworker_availability", "get_work_log_aggregation", "get_work_calendar_override_keys",
      "get_finance_mcp_profitability", "get_finance_mcp_reversal_preview", "get_project_stage_configuration", "get_project_member_removal_impact",
      "get_contractor_rating_summaries",
    ]) {
      await readonlyFetch(origin + "/rest/v1/rpc/" + name);
      await expect(readonlyFetch(origin + "/rest/v1/rpc/" + name, { method: "POST" })).rejects.toThrow();
    }
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      await expect(readonlyFetch(origin + "/rest/v1/rpc/update_task_status", { method })).rejects.toThrow();
    }
    await expect(readonlyFetch(origin + "/rest/v1/rpc/update_task_status")).rejects.toThrow();
    await expect(readonlyFetch(origin + "/auth/v1/token")).rejects.toThrow();
    await expect(readonlyFetch("https://foreign.example/rest/v1/tasks")).rejects.toThrow();
    expect(downstream).toHaveBeenCalledTimes(11);
  });
});

it("sends the approval ticket only to the authorized mutation on the configured origin", async () => {
  const downstream = vi.fn<typeof fetch>(async () => new Response());
  const action = { id: "approved-intent", operation: "create_task" as const, ticket: "server-ticket" };
  const execute = actionSupabaseFetch(origin, action, downstream);
  await execute(origin + "/rest/v1/projects");
  await execute(origin + "/rest/v1/rpc/get_project_stage_configuration");
  await expect(execute(origin + "/rest/v1/rpc/get_project_stage_configuration", { method: "POST" })).rejects.toThrow();
  await execute(origin + "/rest/v1/rpc/create_task_with_checklist", { method: "POST" });
  await expect(execute(origin + "/rest/v1/task_comments", { method: "POST" })).rejects.toThrow();
  await expect(execute("https://other.example/rest/v1/rpc/create_task_with_checklist", { method: "POST" })).rejects.toThrow();
  const tickets = downstream.mock.calls.map(([, init]) => new Headers(init?.headers).get("x-studioflow-approved-action"));
  expect(tickets).toEqual([null, null, "approved-intent.server-ticket"]);
});

it("keeps a scoped domain ticket on one method and endpoint", async () => {
  const downstream = vi.fn<typeof fetch>(async () => new Response());
  const execute = actionSupabaseFetch(origin, {
    id: "approved-intent", operation: "record_finance_expected_payment", ticket: "server-ticket",
    endpoint: "POST /rest/v1/rpc/record_ai_finance_expected_payment",
  }, downstream);
  await execute(origin + "/rest/v1/rpc/get_finance_mcp_actuals?select=groups");
  const endpoint = origin + "/rest/v1/rpc/record_ai_finance_expected_payment";
  await execute(endpoint, { method: "POST" });
  await expect(execute(endpoint, { method: "PATCH" })).rejects.toThrow();
  await expect(execute(origin + "/rest/v1/rpc/record_finance_expected_payment", { method: "POST" })).rejects.toThrow();
  const tickets = downstream.mock.calls.map(([, init]) => new Headers(init?.headers).get("x-studioflow-approved-action"));
  expect(tickets).toEqual([null, "approved-intent.server-ticket"]);
});
