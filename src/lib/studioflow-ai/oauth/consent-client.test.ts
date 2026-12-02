import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/data/queries/active-studio-membership", () => ({
  resolveActiveStudioMembership: async () => ({ status: "UNAUTHENTICATED" }),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn(() => { throw new Error("Redirect to login"); }),
}));

import { redirect } from "next/navigation";
import AiConsentPage from "@/app/oauth/authorize/page";
import { loginDestination } from "./login-destination";
import { authenticateOAuthClient, loadConsentClient } from "./store";

const id = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const callback = "https://claude.ai/api/mcp/auth_callback";
const document = {
  client_id: id, client_name: "Claude", redirect_uris: [callback],
  token_endpoint_auth_method: "none",
  grant_types: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:jwt-bearer"],
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Claude Desktop and claude.ai remote connector consent", () => {
  it("preserves the hosted callback, scopes, state and PKCE through browser sign-in", async () => {
    const origin = "https://studio.example";
    vi.stubEnv("STUDIOFLOW_AI_ORIGIN", origin);
    vi.stubEnv("STUDIOFLOW_AI_OAUTH_CLIENTS", "");
    vi.stubEnv("STUDIOFLOW_AI_ACTIONS_ENABLED", "true");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(document)));
    const params = {
      client_id: id, redirect_uri: callback, response_type: "code", code_challenge_method: "S256",
      code_challenge: "a".repeat(43), resource: origin + "/api/mcp", scope: "studioflow:read studioflow:write",
      state: "desktop/state+value",
    };
    await expect(AiConsentPage({ searchParams: Promise.resolve(params) })).rejects.toThrow("Redirect to login");
    const [destination] = vi.mocked(redirect).mock.lastCall ?? [];
    if (!destination) throw new Error("Missing login redirect");
    const login = new URL(destination, origin);
    expect(login.pathname).toBe("/login");
    const consent = new URL(loginDestination(login.search), origin);
    expect(consent.pathname).toBe("/oauth/authorize");
    expect(Object.fromEntries(consent.searchParams)).toEqual(params);
  });

  it("verifies the pinned document and uses the public client for token exchange", async () => {
    vi.stubEnv("STUDIOFLOW_AI_OAUTH_CLIENTS", "");
    const fetchMetadata = vi.fn().mockResolvedValue(Response.json(document));
    vi.stubGlobal("fetch", fetchMetadata);
    expect(await loadConsentClient(id, callback)).toMatchObject({ id, redirects: [callback] });
    expect(fetchMetadata).toHaveBeenCalledWith(id, expect.objectContaining({ redirect: "error", credentials: "omit" }));
    expect(await authenticateOAuthClient({ client_id: id })).toMatchObject({ id });
    expect(await authenticateOAuthClient({ client_id: id, client_secret: "unexpected" })).toBeNull();
    expect(fetchMetadata).toHaveBeenCalledTimes(1);
  });

  it("rejects unregistered IDs and callbacks before fetching metadata", async () => {
    vi.stubEnv("STUDIOFLOW_AI_OAUTH_CLIENTS", "");
    const fetchMetadata = vi.fn();
    vi.stubGlobal("fetch", fetchMetadata);
    expect(await loadConsentClient(id + "/", callback)).toBeNull();
    expect(await loadConsentClient(id, callback + "?next=other")).toBeNull();
    expect(await loadConsentClient(id, "http://localhost:41801/callback")).toBeNull();
    expect(fetchMetadata).not.toHaveBeenCalled();
  });

  it.each([
    { client_id: id + "/" },
    { redirect_uris: [callback + "/"] },
    { token_endpoint_auth_method: "client_secret_post" },
  ])("rejects incompatible published metadata %j", async (fields) => {
    vi.stubEnv("STUDIOFLOW_AI_OAUTH_CLIENTS", "");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ ...document, ...fields })));
    expect(await loadConsentClient(id, callback)).toBeNull();
  });

  it("also verifies the document and pins the callback for a configured Claude ID", async () => {
    const other = "https://studio.example/callback";
    vi.stubEnv("STUDIOFLOW_AI_OAUTH_CLIENTS", JSON.stringify([{ id, label: "Claude", redirects: [callback, other] }]));
    const fetchMetadata = vi.fn().mockResolvedValue(Response.json({ ...document, redirect_uris: [other] }));
    vi.stubGlobal("fetch", fetchMetadata);
    expect(await loadConsentClient(id, other)).toBeNull();
    expect(fetchMetadata).not.toHaveBeenCalled();
    expect(await loadConsentClient(id, callback)).toBeNull();
    expect(fetchMetadata).toHaveBeenCalledTimes(1);
  });
});
