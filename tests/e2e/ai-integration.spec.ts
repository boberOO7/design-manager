import { artifactPath } from "../helpers/local-artifacts.cjs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { signInLocalTestUser } from "../helpers/auth";
import { automaticLaborSql } from "../helpers/automatic-labor-fixture";
import { getKyivDateOnly } from "../../src/lib/validation/project";
import type { Database } from "../../src/types/database.types";

const local = z.object({
  EQUIPMENT_TEST_SUPABASE_URL: z.url(),
  EQUIPMENT_TEST_SERVICE_KEY: z.string().min(1),
  EQUIPMENT_TEST_PUBLISHABLE_KEY: z.string().min(1),
  STUDIOFLOW_AI_TEST_ORIGIN: z.url(),
}).parse(process.env);
for (const value of [local.EQUIPMENT_TEST_SUPABASE_URL, local.STUDIOFLOW_AI_TEST_ORIGIN]) {
  if (!["localhost", "127.0.0.1", "[::1]"].includes(new URL(value).hostname)) {
    throw new Error("AI integration tests require loopback Supabase and app hosts");
  }
}

const appOrigin = new URL(local.STUDIOFLOW_AI_TEST_ORIGIN).origin;
const resource = new URL("/api/mcp", appOrigin).href;
const chatgptClientId = "https://chatgpt.com/oauth/client.json";
const chatgptRedirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";
const projectChangeWindow = { since: "2026-02-01T00:00:00Z", until: "2026-02-02T00:00:00Z" };
const firstChangeId = randomUUID();
const secondChangeId = randomUUID();
const service = createClient<Database>(local.EQUIPMENT_TEST_SUPABASE_URL, local.EQUIPMENT_TEST_SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const ownStudio = randomUUID();
const foreignStudio = randomUUID();
const ownProjectId = randomUUID();
const foreignProjectId = randomUUID();
const workDay = getKyivDateOnly(new Date());
const dynamicClients: string[] = [];
const sqlUuid = (value: string) => `'${z.uuid().parse(value)}'::uuid`;
const sqlText = (value: string) => `'${value.replaceAll("'", "''")}'`;
const accounts = ([
  { role: "admin", studio: ownStudio, name: "MCP Test Administrator" },
  { role: "employee", studio: ownStudio, name: "MCP Test Employee" },
  { role: "admin", studio: foreignStudio, name: "MCP Foreign Administrator" },
 ] as const).map((account) => ({
  ...account,
  id: "",
  email: `ai-integration-${randomUUID()}@example.test`,
  password: `Mcp-${randomUUID()}-test`,
}));

type CallbackResult = { code?: string; error?: string; state?: string; iss?: string };
type OAuthToken = { access_token: string; refresh_token: string; token_type: "Bearer"; expires_in: number };
let callbackServer: Server | undefined;
let callbackUrl: string;
let callbackResult: CallbackResult | undefined;
let finishCallback: ((result: CallbackResult) => void) | undefined;

function startCallbackServer() {
  return new Promise<void>((resolve, reject) => {
    callbackServer = createServer((request, response) => {
      const callback = new URL(request.url ?? "/", callbackUrl);
      callbackResult = Object.fromEntries(callback.searchParams.entries());
      finishCallback?.(callbackResult);
      response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      response.end("StudioFlow OAuth callback received");
    });
    callbackServer.once("error", reject);
    callbackServer.listen(0, "127.0.0.1", () => {
      const address = callbackServer?.address();
      if (!address || typeof address === "string") {
        reject(new Error("The local OAuth callback did not bind a TCP port"));
        return;
      }
      callbackUrl = `http://127.0.0.1:${address.port}/callback`;
      resolve();
    });
  });
}

async function captureCallback(): Promise<CallbackResult> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("OAuth browser redirect did not reach the local callback")), 15_000);
    finishCallback = (result) => {
      clearTimeout(timeout);
      resolve(result);
    };
  });
}

function pkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

async function createAccount(account: typeof accounts[number]) {
  const created = await service.auth.admin.createUser({
    email: account.email,
    password: account.password,
    email_confirm: true,
  });
  if (created.error) throw created.error;
  account.id = created.data.user.id;
  await service.from("profiles").upsert({
    id: account.id,
    email: account.email,
    full_name: account.name,
    system_role: account.role,
    is_active: true,
  }).throwOnError();
  await service.from("studio_members").insert({
    studio_id: account.studio,
    user_id: account.id,
    system_role: account.role,
    is_active: true,
  }).throwOnError();
}

async function authorizeInBrowser(page: Page, clientId: string, state: string, target = resource, redirectUri = callbackUrl, scope = "studioflow:read") {
  const { verifier, challenge } = pkcePair();
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    resource: target,
    scope,
  });
  callbackResult = undefined;
  const callback = captureCallback();
  await page.goto(`${appOrigin}/oauth/authorize?${params.toString()}`);
  return { verifier, callback };
}

async function exchangeAuthorizationCode(
  request: APIRequestContext,
  endpoint: string,
  clientId: string,
  result: CallbackResult,
  verifier: string,
  redirectUri: string,
) {
  const response = await request.post(endpoint, {
    form: {
      grant_type: "authorization_code",
      client_id: clientId,
      code: result.code ?? "",
      redirect_uri: redirectUri,
      code_verifier: verifier,
      resource,
    },
  });
  expect(response.ok()).toBe(true);
  return z.object({
    access_token: z.string().startsWith("sf_at_"),
    refresh_token: z.string().startsWith("sf_rt_"),
    token_type: z.literal("Bearer"),
    expires_in: z.number().positive(),
  }).parse(await response.json()) satisfies OAuthToken;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  await service.from("studios").insert([
    { id: ownStudio, name: "AI integration test studio" },
    { id: foreignStudio, name: "AI integration foreign studio" },
  ]).throwOnError();
  await createAccount(accounts[0]);
  await createAccount(accounts[1]);
  await createAccount(accounts[2]);
  automaticLaborSql(`insert into public.projects(id,studio_id,name,project_type,total_area_m2,start_date,status,created_by) values
    (${sqlUuid(ownProjectId)},${sqlUuid(ownStudio)},'MCP visible project','private',10,date '2026-01-01','active',${sqlUuid(accounts[0].id)}),
    (${sqlUuid(foreignProjectId)},${sqlUuid(foreignStudio)},'MCP foreign project secret','private',10,date '2026-01-01','active',${sqlUuid(accounts[2].id)});
    insert into public.work_log_entries(studio_id,user_id,work_date,activity_kind,internal_activity_type,minutes)
    values(${sqlUuid(ownStudio)},${sqlUuid(accounts[0].id)},${sqlText(workDay)}::date,'internal','studio_work',37);
    insert into public.project_activity(id,studio_id,project_id,action_type,entity_type,entity_id,created_at)
    values (${sqlUuid(firstChangeId)},${sqlUuid(ownStudio)},${sqlUuid(ownProjectId)},'project_updated','project',${sqlUuid(ownProjectId)},'2026-02-01T00:00:00Z'),
           (${sqlUuid(secondChangeId)},${sqlUuid(ownStudio)},${sqlUuid(ownProjectId)},'project_updated','project',${sqlUuid(ownProjectId)},'2026-02-01T12:00:00Z'),
           (gen_random_uuid(),${sqlUuid(ownStudio)},${sqlUuid(ownProjectId)},'project_updated','project',${sqlUuid(ownProjectId)},'2026-02-02T00:00:00Z'),
           (gen_random_uuid(),${sqlUuid(foreignStudio)},${sqlUuid(foreignProjectId)},'project_updated','project',${sqlUuid(foreignProjectId)},'2026-02-01T12:00:00Z');`);
  await startCallbackServer();
});

test.afterAll(async () => {
  if (callbackServer?.listening) await new Promise<void>((resolve) => callbackServer?.close(() => resolve()));
  automaticLaborSql(`
    begin;
    set local session_replication_role = replica;
    delete from public.calendar_event_invites i using public.calendar_events e
      where i.event_id=e.id and e.studio_id in (${sqlUuid(ownStudio)},${sqlUuid(foreignStudio)});
    delete from private.finance_labor_membership_events where studio_id in (${sqlUuid(ownStudio)},${sqlUuid(foreignStudio)});
    set local session_replication_role = origin;
    delete from public.calendar_events where studio_id in (${sqlUuid(ownStudio)},${sqlUuid(foreignStudio)});
    delete from public.work_log_entries where studio_id in (${sqlUuid(ownStudio)},${sqlUuid(foreignStudio)});
    delete from public.projects where id in (${sqlUuid(ownProjectId)},${sqlUuid(foreignProjectId)});
    delete from public.studios where id in (${sqlUuid(ownStudio)},${sqlUuid(foreignStudio)});
    delete from public.ai_integration_clients where client_id = any(array[${dynamicClients.map((client) => `'${client.replaceAll("'", "''")}'`).join(",")}]::text[]);
    commit;
  `);
  for (const account of accounts) {
    if (account.id) {
      const { error } = await service.auth.admin.deleteUser(account.id);
      if (error) throw error;
    }
  }
});

test("admin connects, MCP SDK reads in-tenant data, and revocation closes access", async ({ page, request, browser }) => {
  await signInLocalTestUser(page, accounts[0]);
  await page.goto("/settings/ai-integrations");
  await expect(page.getByRole("heading", { name: "AI integrations", exact: true })).toBeVisible();
  await expect(page.getByText("Disabled", { exact: true })).toBeVisible();

  const protectedMetadataResponse = await request.get(`${appOrigin}/.well-known/oauth-protected-resource/api/mcp`);
  expect(protectedMetadataResponse.ok()).toBe(true);
  const protectedMetadata = z.object({
    resource: z.literal(resource),
    authorization_servers: z.array(z.string().url()),
  }).parse(await protectedMetadataResponse.json());
  expect(protectedMetadata.authorization_servers).toContain(appOrigin);

  const authorizationMetadataResponse = await request.get(`${appOrigin}/.well-known/oauth-authorization-server`);
  expect(authorizationMetadataResponse.ok()).toBe(true);
  const authorizationMetadata = z.object({
    authorization_endpoint: z.string().url(),
    token_endpoint: z.string().url(),
    registration_endpoint: z.string().url(),
  }).parse(await authorizationMetadataResponse.json());

  const withoutBearer = await request.get(resource);
  expect(withoutBearer.status()).toBe(401);
  expect(withoutBearer.headers()["www-authenticate"]).toContain("resource_metadata=");

  await page.getByRole("button", { name: "Enable" }).click();
  await expect(page.getByText("AI integration settings saved.", { exact: true })).toBeVisible();
  await expect(page.getByText("Enabled", { exact: true })).toBeVisible();

  const registration = await request.post(authorizationMetadata.registration_endpoint, {
    data: {
      client_name: "StudioFlow local protocol test",
      redirect_uris: [callbackUrl],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  });
  expect(registration.status()).toBe(201);
  const client = z.object({ client_id: z.string().min(1) }).parse(await registration.json());
  dynamicClients.push(client.client_id);

  const mismatch = await authorizeInBrowser(page, client.client_id, "foreign-resource-state", "https://example.invalid/api/mcp");
  const mismatchResult = await mismatch.callback;
  expect(mismatchResult.error).toBe("invalid_target");
  expect(mismatchResult.state).toBe("foreign-resource-state");

  const state = randomUUID();
  const approval = await authorizeInBrowser(page, client.client_id, state);
  await expect(page.getByRole("heading", { name: "Connect to StudioFlow", exact: true })).toBeVisible();
  await captureMobile(page, "ai-consent-mobile");
  await page.getByRole("button", { name: "Allow access" }).click();
  const authorization = await approval.callback;
  const code = z.string().startsWith("sf_ac_").parse(authorization.code);
  expect(authorization.state).toBe(state);
  expect(authorization.iss).toBe(appOrigin);

  const tokenResponse = await request.post(authorizationMetadata.token_endpoint, {
    form: {
      grant_type: "authorization_code",
      client_id: client.client_id,
      code,
      redirect_uri: callbackUrl,
      code_verifier: approval.verifier,
      resource,
    },
  });
  expect(tokenResponse.ok()).toBe(true);
  const tokens = z.object({
    access_token: z.string().startsWith("sf_at_"),
    refresh_token: z.string().startsWith("sf_rt_"),
    token_type: z.literal("Bearer"),
    expires_in: z.number().positive(),
  }).parse(await tokenResponse.json());

  const supabaseBypass = await fetch(
    `${local.EQUIPMENT_TEST_SUPABASE_URL}/rest/v1/studio_members?select=user_id&limit=1`,
    {
      headers: {
        apikey: local.EQUIPMENT_TEST_PUBLISHABLE_KEY,
        Authorization: `Bearer ${tokens.access_token}`,
      },
    },
  );
  expect([400, 401, 403]).toContain(supabaseBypass.status);
  const directWriteBypass = await fetch(
    `${local.EQUIPMENT_TEST_SUPABASE_URL}/rest/v1/profiles?id=eq.${accounts[0].id}`,
    {
      method: "PATCH",
      headers: {
        apikey: local.EQUIPMENT_TEST_PUBLISHABLE_KEY,
        Authorization: `Bearer ${tokens.access_token}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify({ full_name: "MCP token bypass" }),
    },
  );
  expect([400, 401, 403]).toContain(directWriteBypass.status);

  const mcp = new Client({ name: "studioflow-ai-integration-e2e", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
  });
  try {
    await mcp.connect(transport);
    const tools = await mcp.listTools();
    expect(tools.tools.map((tool) => tool.name)).toContain("list_my_tasks");
    expect(tools.tools.map((tool) => tool.name)).toContain("team_productivity");
    expect(tools.tools.map((tool) => tool.name)).not.toContain("create_task");
    await expect(mcp.callTool({
      name: "create_task",
      arguments: { projectId: ownProjectId, title: "MCP read-only bypass" },
    })).rejects.toThrow(/tool create_task not found/i);

    const projectResult = await mcp.callTool({ name: "list_projects", arguments: { limit: 20 } });
    const serialized = JSON.stringify(projectResult.structuredContent ?? projectResult.content);
    expect(serialized).toContain("MCP visible project");
    expect(serialized).not.toContain("MCP foreign project secret");

    const changeArguments = { projectId: ownProjectId, ...projectChangeWindow, limit: 1 };
    const firstPage = await mcp.callTool({ name: "list_project_changes", arguments: changeArguments });
    expect(firstPage.structuredContent).toHaveProperty("data", expect.objectContaining({
      items: [expect.objectContaining({ id: secondChangeId, href: `/projects/${ownProjectId}?view=activity&workDirection=all` })],
      nextOffset: 1,
      hasMore: true,
    }));
    const secondPage = await mcp.callTool({ name: "list_project_changes", arguments: { ...changeArguments, offset: 1 } });
    expect(secondPage.structuredContent).toHaveProperty("data", expect.objectContaining({
      items: [expect.objectContaining({ id: firstChangeId })],
      nextOffset: null,
      hasMore: false,
      complete: false,
      dataGaps: [expect.stringContaining("Transactions can commit after their activity window was read")],
    }));
    const foreignChanges = await mcp.callTool({ name: "list_project_changes", arguments: { ...changeArguments, projectId: foreignProjectId } });
    expect(foreignChanges.structuredContent).toHaveProperty("data.items", []);
    expect(foreignChanges.structuredContent).toHaveProperty("data.complete", false);

    const foreignContext = await browser.newContext({ baseURL: appOrigin });
    const foreignPage = await foreignContext.newPage();
    const foreignMcp = new Client({ name: "studioflow-concurrent-tenant-e2e", version: "1.0.0" });
    try {
      await signInLocalTestUser(foreignPage, accounts[2]);
      await foreignPage.goto("/settings/ai-integrations");
      await foreignPage.getByRole("button", { name: "Enable", exact: true }).click();
      await expect(foreignPage.getByText("Enabled", { exact: true })).toBeVisible();
      const foreignApproval = await authorizeInBrowser(foreignPage, client.client_id, randomUUID());
      await foreignPage.getByRole("button", { name: "Allow access", exact: true }).click();
      const foreignTokens = await exchangeAuthorizationCode(foreignPage.request, authorizationMetadata.token_endpoint,
        client.client_id, await foreignApproval.callback, foreignApproval.verifier, callbackUrl);
      await foreignMcp.connect(new StreamableHTTPClientTransport(new URL(resource), {
        requestInit: { headers: { Authorization: `Bearer ${foreignTokens.access_token}` } },
      }));
      const [firstTenant, secondTenant] = await Promise.all([
        mcp.callTool({ name: "list_projects", arguments: {} }),
        foreignMcp.callTool({ name: "list_projects", arguments: {} }),
      ]);
      const items = (id: string) => expect.arrayContaining([expect.objectContaining({ id })]);
      expect(firstTenant.structuredContent).toHaveProperty("data.items", items(ownProjectId));
      expect(firstTenant.structuredContent).not.toHaveProperty("data.items", items(foreignProjectId));
      expect(secondTenant.structuredContent).toHaveProperty("data.items", items(foreignProjectId));
      expect(secondTenant.structuredContent).not.toHaveProperty("data.items", items(ownProjectId));
    } finally {
      await foreignMcp.close();
      await foreignContext.close();
    }

    const workLogResponse = await page.request.get(`/api/work-log?mode=week&date=${workDay}`);
    expect(workLogResponse.ok()).toBe(true);
    const { totals } = z.object({ totals: z.object({ internalMinutes: z.number() }) }).parse(await workLogResponse.json());
    expect(totals.internalMinutes).toBe(37);
    const weekly = await mcp.callTool({ name: "list_work_log", arguments: { weekOf: workDay } });
    expect(weekly.isError).toBeFalsy();
    expect(weekly.structuredContent).toHaveProperty("data.totals.internalMinutes", totals.internalMinutes);
    const productivity = await mcp.callTool({ name: "personal_productivity", arguments: {} });
    expect(productivity.isError).toBeFalsy();
    expect(productivity.structuredContent).toHaveProperty("data.workLog.internalMinutes", totals.internalMinutes);

    const reusedCode = await request.post(authorizationMetadata.token_endpoint, {
      form: {
        grant_type: "authorization_code",
        client_id: client.client_id,
        code,
        redirect_uri: callbackUrl,
        code_verifier: approval.verifier,
        resource,
      },
    });
    expect(reusedCode.status()).toBe(400);
  } finally {
    await mcp.close();
  }

  await page.goto("/settings/ai-integrations");
  await captureMobile(page, "ai-settings-mobile");
  const grant = page.getByRole("region", { name: "Connected clients" }).getByText("Local MCP client", { exact: true });
  await expect(grant).toBeVisible();
  const row = grant.locator("xpath=ancestor::div[contains(@class,'flex')][1]");
  await row.getByRole("button", { name: "Revoke" }).click();
  await expect(page.getByText("No AI clients are connected.")).toBeVisible();

  const revokedMcp = await request.post(resource, {
    data: {
      jsonrpc: "2.0",
      id: "revoked-check",
      method: "tools/list",
      params: {},
    },
    headers: { Authorization: `Bearer ${tokens.access_token}`, "Content-Type": "application/json" },
  });
  expect(revokedMcp.status()).toBe(401);
});

test("employee cannot change tenant AI integration settings", async ({ page }) => {
  await signInLocalTestUser(page, accounts[1]);
  await page.goto("/settings/ai-integrations");
  await expect(page.getByRole("heading", { name: "AI integrations", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Enable|Disable/ })).toHaveCount(0);
  await expect(page.getByText("Add the server URL as a remote MCP server in Claude.")).toBeVisible();

  const authorizationMetadataResponse = await page.request.get(`${appOrigin}/.well-known/oauth-authorization-server`);
  const authorizationMetadata = z.object({
    token_endpoint: z.string().url(),
    registration_endpoint: z.string().url(),
    revocation_endpoint: z.string().url(),
  }).parse(await authorizationMetadataResponse.json());
  const registration = await page.request.post(authorizationMetadata.registration_endpoint, {
    data: {
      client_name: "StudioFlow employee read test",
      redirect_uris: [callbackUrl],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  });
  expect(registration.status()).toBe(201);
  const clientId = z.object({ client_id: z.string().min(1) }).parse(await registration.json()).client_id;
  dynamicClients.push(clientId);

  const state = randomUUID();
  const approval = await authorizeInBrowser(page, clientId, state);
  await expect(page.getByRole("heading", { name: "Connect to StudioFlow", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Allow access" }).click();
  const authorization = await approval.callback;
  expect(authorization.state).toBe(state);
  const tokens = await exchangeAuthorizationCode(
    page.request,
    authorizationMetadata.token_endpoint,
    clientId,
    authorization,
    approval.verifier,
    callbackUrl,
  );

  const employeeMcp = new Client({ name: "studioflow-employee-read-e2e", version: "1.0.0" });
  await employeeMcp.connect(new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
  }));
  try {
    const tools = await employeeMcp.listTools();
    expect(tools.tools.map((tool) => tool.name)).not.toContain("team_productivity");
    expect(tools.tools.map((tool) => tool.name)).not.toContain("create_task");
    const briefing = await employeeMcp.callTool({ name: "daily_briefing", arguments: {} });
    expect(briefing.isError).toBeFalsy();
    expect(briefing.structuredContent).toHaveProperty("data");
    const ownProductivity = await employeeMcp.callTool({
      name: "personal_productivity",
      arguments: { period: "month" },
    });
    expect(ownProductivity.isError).toBeFalsy();
    expect(ownProductivity.structuredContent).toHaveProperty("data.period", "month");
  } finally {
    await employeeMcp.close();
  }

  await service.from("studio_members").update({ system_role: "admin" })
    .eq("studio_id", ownStudio).eq("user_id", accounts[1].id).throwOnError();
  await service.from("profiles").update({ system_role: "admin" }).eq("id", accounts[1].id).throwOnError();
  const elevatedCheck = new Client({ name: "studioflow-role-step-up-e2e", version: "1.0.0" });
  await elevatedCheck.connect(new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
  }));
  try {
    expect((await elevatedCheck.listTools()).tools.map((tool) => tool.name)).toContain("team_productivity");
  } finally {
    await elevatedCheck.close();
  }

  await service.from("studio_members").update({ system_role: "employee" })
    .eq("studio_id", ownStudio).eq("user_id", accounts[1].id).throwOnError();
  await service.from("profiles").update({ system_role: "employee" }).eq("id", accounts[1].id).throwOnError();
  const demotionCheck = new Client({ name: "studioflow-role-demotion-e2e", version: "1.0.0" });
  await demotionCheck.connect(new StreamableHTTPClientTransport(new URL(resource), {
    requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } },
  }));
  try {
    expect((await demotionCheck.listTools()).tools.map((tool) => tool.name)).not.toContain("team_productivity");
  } finally {
    await demotionCheck.close();
  }

  const revoked = await page.request.post(authorizationMetadata.revocation_endpoint, {
    form: { client_id: clientId, token: tokens.access_token },
  });
  expect(revoked.ok()).toBe(true);
});

test("expired credentials and removed studio membership both reject the MCP bearer", async ({ page }) => {
  await signInLocalTestUser(page, accounts[1]);
  const metadataResponse = await page.request.get(`${appOrigin}/.well-known/oauth-authorization-server`);
  const metadata = z.object({ token_endpoint: z.string().url(), registration_endpoint: z.string().url() })
    .parse(await metadataResponse.json());
  const registration = await page.request.post(metadata.registration_endpoint, {
    data: {
      client_name: "StudioFlow expiry and membership test",
      redirect_uris: [callbackUrl],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  });
  expect(registration.status()).toBe(201);
  const clientId = z.object({ client_id: z.string().min(1) }).parse(await registration.json()).client_id;
  dynamicClients.push(clientId);

  const approval = await authorizeInBrowser(page, clientId, randomUUID());
  await expect(page.getByRole("heading", { name: "Connect to StudioFlow", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Allow access" }).click();
  const authorization = await approval.callback;
  const initialTokens = await exchangeAuthorizationCode(page.request, metadata.token_endpoint, clientId, authorization, approval.verifier, callbackUrl);
  const hash = createHash("sha256").update(initialTokens.access_token).digest("hex");
  automaticLaborSql(`update public.ai_integration_tokens set created_at=now()-interval '2 hours',expires_at=now()-interval '1 second' where token_hash='${hash}';`);
  const expired = await page.request.post(resource, {
    data: { jsonrpc: "2.0", id: "expired-token", method: "tools/list", params: {} },
    headers: { Authorization: `Bearer ${initialTokens.access_token}`, "Content-Type": "application/json" },
  });
  expect(expired.status()).toBe(401);

  const refreshResponse = await page.request.post(metadata.token_endpoint, {
    form: { grant_type: "refresh_token", client_id: clientId, refresh_token: initialTokens.refresh_token, resource },
  });
  expect(refreshResponse.ok()).toBe(true);
  const refreshed = z.object({ access_token: z.string().startsWith("sf_at_"), refresh_token: z.string().startsWith("sf_rt_") })
    .parse(await refreshResponse.json());
  automaticLaborSql(`update public.studio_members set is_active=false where studio_id=${sqlUuid(ownStudio)} and user_id=${sqlUuid(accounts[1].id)};`);
  const removedMembership = await page.request.post(resource, {
    data: { jsonrpc: "2.0", id: "removed-membership", method: "tools/list", params: {} },
    headers: { Authorization: `Bearer ${refreshed.access_token}`, "Content-Type": "application/json" },
  });
  expect(removedMembership.status()).toBe(401);
});

test("ChatGPT pinned OAuth client returns to its fixed callback and persists the grant", async ({ page }) => {
  await signInLocalTestUser(page, accounts[0]);
  await page.route(`${chatgptRedirectUri}**`, async (route) => {
    callbackResult = Object.fromEntries(new URL(route.request().url()).searchParams.entries());
    finishCallback?.(callbackResult);
    await route.fulfill({ status: 200, contentType: "text/plain", body: "Local ChatGPT callback intercepted by Playwright" });
  });
  const state = randomUUID();
  const approval = await authorizeInBrowser(page, chatgptClientId, state, resource, chatgptRedirectUri);
  await expect(page.getByRole("heading", { name: "Connect to StudioFlow", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Allow access" }).click();
  const callback = await approval.callback;
  expect(callback.code).toMatch(/^sf_ac_/);
  expect(callback.state).toBe(state);
  expect(callback.iss).toBe(appOrigin);
  const metadata = await page.request.get(`${appOrigin}/.well-known/oauth-authorization-server`);
  const { token_endpoint } = z.object({ token_endpoint: z.url() }).parse(await metadata.json());
  await exchangeAuthorizationCode(page.request, token_endpoint, chatgptClientId, callback, approval.verifier, chatgptRedirectUri);

  await page.goto("/settings/ai-integrations");
  await expect(page.getByRole("region", { name: "Connected clients" }).getByText("ChatGPT", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "Connected clients" }).getByText("ChatGPT", { exact: true })).toBeVisible();
  await page.unroute(`${chatgptRedirectUri}**`);
});

test("MCP write actions wait for approval and replay the same idempotency key", async ({ page }) => {
  test.skip(process.env.STUDIOFLOW_AI_TEST_ACTIONS_ENABLED !== "1", "Requires the local app actions flag and STUDIOFLOW_AI_TEST_ACTIONS_ENABLED=1.");
  await signInLocalTestUser(page, accounts[0]);
  await page.goto("/settings/ai-integrations");
  const enable = page.getByRole("button", { name: "Enable", exact: true });
  if (await enable.isVisible()) {
    await enable.click();
    await expect(page.getByText("Enabled", { exact: true })).toBeVisible();
  }
  const allowActions = page.getByRole("button", { name: "Allow actions", exact: true });
  await allowActions.click();
  await expect(page.getByRole("button", { name: "Turn off actions", exact: true })).toBeVisible();

  const metadataResponse = await page.request.get(`${appOrigin}/.well-known/oauth-authorization-server`);
  const metadata = z.object({ token_endpoint: z.string().url(), registration_endpoint: z.string().url() }).parse(await metadataResponse.json());
  const registration = await page.request.post(metadata.registration_endpoint, { data: {
    client_name: "StudioFlow controlled actions test", redirect_uris: [callbackUrl], token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"], response_types: ["code"],
  } });
  expect(registration.status()).toBe(201);
  const clientId = z.object({ client_id: z.string().min(1) }).parse(await registration.json()).client_id;
  dynamicClients.push(clientId);

  const consent = await authorizeInBrowser(page, clientId, randomUUID(), resource, callbackUrl, "studioflow:read studioflow:write");
  await expect(page.getByRole("heading", { name: "Connect to StudioFlow", exact: true })).toBeVisible();
  await page.getByLabel("Allow this connection to request write actions", { exact: true }).check();
  await page.getByRole("button", { name: "Allow access", exact: true }).click();
  const callback = await consent.callback;
  const tokens = await exchangeAuthorizationCode(page.request, metadata.token_endpoint, clientId, callback, consent.verifier, callbackUrl);
  const mcp = new Client({ name: "studioflow-controlled-actions-e2e", version: "1.0.0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers: { Authorization: `Bearer ${tokens.access_token}` } } }));
  try {
    const names = (await mcp.listTools()).tools.map((tool) => tool.name);
    for (const name of ["create_task", "update_task_status", "add_task_comment", "create_calendar_event"]) expect(names).toContain(name);

    const title = "MCP approved task " + randomUUID();
    const key = randomUUID();
    const createArgs = { projectId: ownProjectId, title, stage: "stage_1", idempotencyKey: key };
    const first = await mcp.callTool({ name: "create_task", arguments: createArgs });
    expect(first.isError).toBeFalsy();
    const intent = z.object({ id: z.uuid(), status: z.literal("pending"), approvalUrl: z.url() }).parse(first.structuredContent);
    expect(automaticLaborSql(`select count(*) from public.tasks where title=${sqlText(title)};`)).toBe("0");
    const replay = await mcp.callTool({ name: "create_task", arguments: createArgs });
    expect(replay.structuredContent).toEqual(first.structuredContent);
    const conflict = await mcp.callTool({ name: "create_task", arguments: { ...createArgs, title: title + " conflict" } });
    expect(conflict.isError).toBe(true);
    await approveAction(page, intent.approvalUrl, true);
    const [taskId, taskStatus] = automaticLaborSql(`select id,status from public.tasks where title=${sqlText(title)};`).split("|");
    const parsedTaskId = z.uuid().parse(taskId);
    expect(taskStatus).toBe("todo");

    const statusIntent = await requestAction(mcp, "update_task_status", { taskId: parsedTaskId, status: "in_progress", idempotencyKey: randomUUID() });
    expect(automaticLaborSql(`select status from public.tasks where id=${sqlUuid(parsedTaskId)};`)).toBe("todo");
    await approveAction(page, statusIntent.approvalUrl);
    const updated = automaticLaborSql(`select status from public.tasks where id=${sqlUuid(parsedTaskId)};`);
    expect(updated).toBe("in_progress");

    const stale = await requestAction(mcp, "update_task_status", { taskId: parsedTaskId, status: "todo", idempotencyKey: randomUUID() });
    automaticLaborSql(`begin;
      set local request.jwt.claim.sub=${sqlText(accounts[0].id)};
      set local role authenticated;
      update public.tasks set title=title || ' edited' where id=${sqlUuid(parsedTaskId)};
      commit;`);
    await page.goto(stale.approvalUrl);
    await page.getByRole("button", { name: "Approve action", exact: true }).click();
    await expect(page.getByText(/^The change could not be applied\./)).toBeVisible();
    expect(automaticLaborSql(`select status from public.tasks where id=${sqlUuid(parsedTaskId)};`)).toBe("in_progress");

    const commentBody = "MCP approved comment " + randomUUID();
    const commentIntent = await requestAction(mcp, "add_task_comment", { taskId: parsedTaskId, body: commentBody, idempotencyKey: randomUUID() });
    expect(automaticLaborSql(`select count(*) from public.task_comments where task_id=${sqlUuid(parsedTaskId)} and body=${sqlText(commentBody)};`)).toBe("0");
    await approveAction(page, commentIntent.approvalUrl);
    const commentCount = automaticLaborSql(`select count(*) from public.task_comments where task_id=${sqlUuid(parsedTaskId)} and body=${sqlText(commentBody)};`);
    expect(commentCount).toBe("1");

    const start = new Date();
    start.setDate(start.getDate() + 2);
    start.setHours(12, 0, 0, 0);
    const eventTitle = "MCP approved event " + randomUUID();
    const eventIntent = await requestAction(mcp, "create_calendar_event", {
      title: eventTitle, startsAt: start.toISOString(), endsAt: new Date(start.getTime() + 30 * 60_000).toISOString(),
      location: "StudioFlow local E2E room", attendeeIds: [accounts[0].id], idempotencyKey: randomUUID(),
    });
    expect(automaticLaborSql(`select count(*) from public.calendar_events where studio_id=${sqlUuid(ownStudio)} and title=${sqlText(eventTitle)};`)).toBe("0");
    await approveAction(page, eventIntent.approvalUrl);
    const eventCount = automaticLaborSql(`select count(*) from public.calendar_events where studio_id=${sqlUuid(ownStudio)} and title=${sqlText(eventTitle)};`);
    expect(eventCount).toBe("1");
    const inviteCount = automaticLaborSql(`select count(*) from public.calendar_event_invites i
      join public.calendar_events e on e.id=i.event_id
      where e.studio_id=${sqlUuid(ownStudio)} and e.title=${sqlText(eventTitle)}
        and i.user_id=${sqlUuid(accounts[0].id)};`);
    expect(inviteCount).toBe("1");
  } finally {
    await mcp.close();
  }
});

async function approveAction(page: Page, approvalUrl: string, capture = false) {
  await page.goto(approvalUrl);
  const approve = page.getByRole("button", { name: "Approve action", exact: true });
  await expect(approve).toBeVisible();
  if (capture) await captureMobile(page, "ai-action-approval-mobile");
  await approve.click();
  await expect(page.getByText("This action was completed.", { exact: true })).toBeVisible();
}

async function captureMobile(page: Page, filename: string) {
  const original = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  const devBadge = await page.addStyleTag({ content: "nextjs-portal { display: none }" });
  await mkdir(artifactPath("studioflow-ai", "previews"), { recursive: true });
  try {
    await page.screenshot({ path: artifactPath("studioflow-ai", "previews", `${filename}.png`), fullPage: true });
  } finally {
    await devBadge.evaluate((style) => { style.parentNode?.removeChild(style); });
    if (original) await page.setViewportSize(original);
  }
}

async function requestAction(mcp: Client, name: string, args: Record<string, unknown>) {
  const result = await mcp.callTool({ name, arguments: args });
  expect(result.isError).toBeFalsy();
  return z.object({ id: z.uuid(), status: z.literal("pending"), approvalUrl: z.url() }).parse(result.structuredContent);
}
