import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { McpServer } from "@modelcontextprotocol/server";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { registerStudioFlowActions } from "./action-tools";
import { registerStudioFlowDomainTools } from "./register-domain-tools";
import { domainActions } from "./domain-catalog";
import { MCP_EXECUTION_POLICY } from "./execution-policy";
import { domainPreviewSchema, previewTextFields } from "./domain-tools";
import type { McpActor } from "./oauth/store";
import { registerStudioFlowReads } from "./read-tools";
import { MCP_READ_SCOPE, MCP_SCOPES, MCP_WRITE_SCOPE, type AiScope } from "./scopes";
import { createMcpResourceHandler } from "./transport";

const origin = "http://localhost:3500";
const resource = `${origin}/api/mcp`;
const token = `sf_at_${"a".repeat(43)}`;
const id = "512be776-fe36-41cd-81ef-000000000001";

async function catalog(
  scopes: readonly AiScope[], role: "admin" | "employee" = "admin", writeAllowed = scopes.includes(MCP_WRITE_SCOPE),
) {
  const config = { origin, resource, loopback: true };
  const actor: McpActor = {
    grantId: id, accessTokenHash: "f".repeat(64), studioId: id, userId: id, scopes, writeAllowed,
    delegation: {
      id, grantId: id, userId: id, encryptedTokens: "", accessExpiresAt: "",
      native: { key: Buffer.alloc(32), apiKey: "test", clientId: id, clientSecret: "test",
        api: new URL(origin), auth: `${origin}/auth/v1`, callback: `${origin}/oauth/supabase-return` },
    },
  };
  const membership = { authenticatedUserId: id, studio_id: id, system_role: role, studioName: "Test studio",
    joined_at: "2026-11-01", leaderboardVisibleToEmployees: false, vacationVisibleToEmployees: false };
  const handle = createMcpResourceHandler(config, async () => ({ status: "authorized", actor }),
    (grant, serve) => {
      const server = new McpServer({ name: "studioflow", version: "1.0.0" });
      registerStudioFlowReads(server, { origin, isAdmin: role === "admin", audit: async () => {} });
      registerStudioFlowActions(server, config, grant, membership);
      registerStudioFlowDomainTools(server, config, grant, membership);
      return serve(server);
    });
  const client = new Client({ name: "Coverage catalog test", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
    fetch: (input, init) => handle(new Request(input, init)),
  }));
  try {
    return (await client.listTools()).tools;
  } finally {
    await client.close();
  }
}

afterEach(() => vi.unstubAllEnvs());

it("lists the full catalog for explicit administrative scopes while keeping legacy and employee grants restricted", async () => {
  vi.stubEnv("STUDIOFLOW_AI_ACTIONS_ENABLED", "true");
  const all = await catalog(MCP_SCOPES);
  const names = all.map((tool) => tool.name);
  expect(new Set(names).size).toBe(142);
  expect(all.filter((tool) => tool.annotations?.readOnlyHint)).toHaveLength(57);
  for (const name of ["record_finance_movement", "prepare_calendar_series", "cancel_calendar_event"]) {
    expect(all.find((tool) => tool.name === name)?._meta).toMatchObject({
      ui: { resourceUri: "ui://studioflow/action-approval" },
    });
  }
  expect(all.find((tool) => tool.name === "get_action_status")?.annotations?.readOnlyHint).toBe(true);
  expect(names).not.toContain("approve_action");
  expect(names).toEqual(expect.arrayContaining(["execute_action", "cancel_action"]));
  for (const name of ["create_task", "update_task_status", "create_calendar_event", "edit_task"]) {
    expect(all.find((tool) => tool.name === name)?._meta?.ui).toBeUndefined();
  }
  expect(names).toEqual(expect.arrayContaining([
    "search_crm_leads", "finance_actuals", "record_finance_movement", "create_submission",
    "assign_project_member", "update_project_stage_configuration", "assign_workstation_employee",
    "start_equipment_service", "complete_equipment_service", "edit_calendar_occurrence", "cancel_calendar_occurrence",
    "finance_recognized_profitability", "remove_project_member", "save_internal_work_log_entry", "convert_crm_lead_to_project",
    "list_template_folders", "create_template_folder", "rename_template_folder", "move_templates_to_folder",
    "create_project_work_direction", "update_project_work_direction", "reorder_project_work_direction", "set_project_work_direction_status",
    "create_operational_calendar_event", "replace_calendar_event_participants", "create_workstations", "update_workstation_metadata",
    "manage_task_correction", "resolve_task_review", "reverse_finance_movement",
  ]));
  const standard = (await catalog([MCP_READ_SCOPE, MCP_WRITE_SCOPE])).map(({ name }) => name);
  expect(standard).toEqual(expect.arrayContaining(["create_task", "save_work_log_entry", "get_action_status"]));
  const auditOperations = [
    "remove_work_log_entry", "edit_calendar_event", "update_project_actual_dates", "delete_project_task",
    "manage_office_assignment", "delete_template_folder", "set_contractor_project_link", "delete_crm_lead",
    "cancel_finance_project_expectation",
  ];
  for (const operation of auditOperations) {
    expect(all.find((tool) => tool.name === operation)?._meta?.ui).toMatchObject({ resourceUri: "ui://studioflow/action-approval" });
  }
  expect(standard).toEqual(expect.arrayContaining(auditOperations.slice(0, 6)));
  for (const operation of auditOperations.slice(6)) expect(standard).not.toContain(operation);
  expect(standard).not.toContain("search_crm_leads");
  expect(standard).not.toContain("convert_crm_lead_to_project");
  expect(standard).not.toContain("record_finance_movement");
  expect(standard).not.toContain("create_submission");
  expect(standard).not.toContain("start_equipment_service");
  expect(standard).not.toContain("create_workstations");
  expect(standard).not.toContain("finance_recognized_profitability");
  expect(standard).not.toContain("reverse_finance_movement");
  const employee = (await catalog(MCP_SCOPES, "employee")).map(({ name }) => name);
  expect(employee).toContain("create_submission");
  expect(employee).toContain("create_operational_calendar_event");
  expect(employee).not.toContain("finance_actuals");
  expect(employee).not.toContain("search_crm_leads");
  expect(employee).not.toContain("assign_project_member");
  expect(employee).not.toContain("create_project_work_direction");
  expect(employee).not.toContain("save_internal_work_log_entry");
  expect(employee).not.toContain("list_template_folders");
  const legacyWrite = (await catalog([MCP_READ_SCOPE, MCP_WRITE_SCOPE], "admin", false)).map(({ name }) => name);
  expect(legacyWrite).toEqual(expect.arrayContaining(["list_projects", "get_action_status"]));
  expect(legacyWrite).not.toContain("create_task");
  expect(legacyWrite).not.toContain("execute_action");
  expect(legacyWrite).not.toContain("save_work_log_entry");
  const readOnly = (await catalog([MCP_READ_SCOPE])).map(({ name }) => name);
  expect(readOnly).toContain("list_office_assignments");
  expect(readOnly).not.toContain("save_work_log_entry");
  expect(readOnly).not.toContain("finance_actuals");
});

it("keeps approval text complete across field boundaries", () => {
  const value = `${"x".repeat(5999)}🧩${"y".repeat(3000)}`;
  const fields = previewTextFields("Questions", value);
  expect(fields.map((field) => field.value).join("")).toBe(value);
  expect(fields[1]?.value.startsWith("🧩")).toBe(true);
  expect(domainPreviewSchema.safeParse({ summary: "Confirm survey", fields }).success).toBe(true);
});

it("explicitly classifies each existing mutation and keeps Finance writes in prepare", () => {
  const names = ["create_task", "update_task_status", "add_task_comment", "create_calendar_event",
    ...domainActions.map(({ name }) => name)];
  expect(new Set(names).size).toBe(82);
  expect(Object.keys(MCP_EXECUTION_POLICY).sort()).toEqual([...names].sort());
  for (const { name, scope } of domainActions) {
    if (scope === "studioflow:finance:write") expect(Reflect.get(MCP_EXECUTION_POLICY, name)).toBe("prepare");
  }
});
