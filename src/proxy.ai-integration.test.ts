import { NextRequest, NextResponse } from "next/server";
import { afterEach, expect, it, vi } from "vitest";

const { updateSession } = vi.hoisted(() => ({ updateSession: vi.fn(() => NextResponse.next()) }));
vi.mock("server-only", () => ({}));
vi.mock("./lib/supabase/proxy", () => ({ updateSession }));

import { proxy } from "./proxy";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it.each([
  "/api/mcp",
  "/.well-known/oauth-protected-resource/api/mcp",
  "/.well-known/oauth-authorization-server",
  "/api/integrations/ai/oauth/token",
  "/oauth/authorize",
  "/settings/ai-integrations/actions/123",
])("rejects a direct deployment URL for %s", async (path) => {
  vi.stubEnv("STUDIOFLOW_AI_ORIGIN", "https://studio.example");
  const response = await proxy(new NextRequest("https://release.vercel.app" + path, {
    headers: { host: "release.vercel.app", "x-forwarded-host": "studio.example" },
  }));
  expect(response.status).toBe(404);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(updateSession).not.toHaveBeenCalled();
});

it("allows the canonical MCP endpoint and leaves settings available for revocation when MCP is off", async () => {
  vi.stubEnv("STUDIOFLOW_AI_ORIGIN", "https://studio.example");
  const headers = { host: "studio.example" };
  const mcp = new NextRequest("https://studio.example/api/mcp", { headers });
  expect((await proxy(mcp)).headers.get("x-middleware-next")).toBe("1");
  expect(updateSession).not.toHaveBeenCalled();

  vi.stubEnv("STUDIOFLOW_AI_ORIGIN", "");
  expect((await proxy(mcp)).status).toBe(404);
  const settings = new NextRequest("https://studio.example/settings/ai-integrations", { headers });
  expect((await proxy(settings)).headers.get("x-middleware-next")).toBe("1");
  expect(updateSession).toHaveBeenCalledOnce();
});
