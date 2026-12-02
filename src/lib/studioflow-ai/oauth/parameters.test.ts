import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { getAiIntegrationConfig } from "../config";
import { authorizationMetadata, resourceMetadata } from "./discovery";
import { loginDestination } from "./login-destination";
import { trustedRateSource } from "./rate-source";
import {
  authorizationRedirect, clientCredentials, configuredOAuthClient, dynamicRedirectLabel, matchesOAuthRedirect,
  parseRequestedScopes, singleOAuthParameters,
} from "./parameters";

afterEach(() => vi.unstubAllEnvs());

describe("StudioFlow OAuth discovery and request validation", () => {
  it("binds discovery to the canonical endpoint path and advertises read access by default", async () => {
    vi.stubEnv("STUDIOFLOW_AI_ORIGIN", "https://studio.example");
    vi.stubEnv("STUDIOFLOW_AI_ACTIONS_ENABLED", "");
    expect(await resourceMetadata().json()).toMatchObject({
      resource: "https://studio.example/api/mcp",
      authorization_servers: ["https://studio.example"],
      scopes_supported: ["studioflow:read", "studioflow:crm", "studioflow:confidential", "studioflow:finance:read"],
    });
    expect(await authorizationMetadata().json()).toMatchObject({
      issuer: "https://studio.example",
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
    });
    expect(parseRequestedScopes("studioflow:read studioflow:write")).toBeNull();
    expect(parseRequestedScopes("studioflow:read unknown")).toBeNull();
  });

  it("requires a read scope alongside optional action consent", async () => {
    vi.stubEnv("STUDIOFLOW_AI_ORIGIN", "https://studio.example");
    vi.stubEnv("STUDIOFLOW_AI_ACTIONS_ENABLED", "true");
    expect(await resourceMetadata().json()).toMatchObject({ scopes_supported: ["studioflow:read", "studioflow:write", "studioflow:crm", "studioflow:confidential", "studioflow:finance:read", "studioflow:finance:write"] });
    expect(parseRequestedScopes(undefined)).toEqual(["studioflow:read"]);
    expect(parseRequestedScopes("studioflow:write studioflow:read")).toEqual(["studioflow:read", "studioflow:write"]);
    expect(parseRequestedScopes("studioflow:write")).toBeNull();
  });

  it("advertises sensitive domains and binds finance write to its two prerequisites", async () => {
    vi.stubEnv("STUDIOFLOW_AI_ORIGIN", "https://studio.example");
    vi.stubEnv("STUDIOFLOW_AI_ACTIONS_ENABLED", "false");
    expect(await resourceMetadata().json()).toMatchObject({
      scopes_supported: ["studioflow:read", "studioflow:crm", "studioflow:confidential", "studioflow:finance:read"],
    });
    expect(parseRequestedScopes(undefined)).toEqual(["studioflow:read"]);
    expect(parseRequestedScopes("studioflow:read studioflow:finance:read")).toEqual(["studioflow:read", "studioflow:finance:read"]);
    vi.stubEnv("STUDIOFLOW_AI_ACTIONS_ENABLED", "true");
    expect(parseRequestedScopes("studioflow:read studioflow:write studioflow:finance:write")).toBeNull();
    expect(parseRequestedScopes("studioflow:read studioflow:finance:read studioflow:finance:write")).toBeNull();
    const approvedScopes = "studioflow:read studioflow:write studioflow:finance:read studioflow:finance:write";
    expect(parseRequestedScopes(approvedScopes)).toEqual(approvedScopes.split(" "));
  });

  it("echoes validated client state and issuer on success and denial", () => {
    vi.stubEnv("STUDIOFLOW_AI_ORIGIN", "https://studio.example");
    const config = getAiIntegrationConfig();
    if (!config) throw new Error("Fixture configuration missing");
    const callback = { redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect?iss=wrong", state: "state/value" };
    const denied = new URL(authorizationRedirect(config, callback, { error: "access_denied" }));
    expect(denied.searchParams.get("iss")).toEqual(config.origin);
    expect(denied.searchParams.get("state")).toEqual(callback.state);
    expect(denied.searchParams.get("error")).toEqual("access_denied");
    expect(new URL(authorizationRedirect(config, callback, { code: "issued" })).searchParams.get("code")).toEqual("issued");
  });

  it("accepts only approved exact dynamic redirects and a native loopback callback", () => {
    vi.stubEnv("STUDIOFLOW_AI_DCR_REDIRECT_URIS", "");
    expect(dynamicRedirectLabel(["https://claude.ai/api/mcp/auth_callback"])).toEqual("Claude");
    expect(dynamicRedirectLabel(["https://claude.ai/api/mcp/auth_callback?redirect=https://other.test"])).toBeNull();
    expect(dynamicRedirectLabel(["http://127.0.0.1:9811/callback"])).toEqual("Local MCP client");
    expect(dynamicRedirectLabel(["http://localhost.external.test:9811/callback"])).toBeNull();
    expect(dynamicRedirectLabel(["http://localhost:9811/redirect"])).toBeNull();
  });

  it.each([
    "https://chatgpt.com/oauth/codex/client.json",
    "https://claude.ai/oauth/claude-code-client-metadata",
  ])("allows only the published native callback shape for %s", (id) => {
    const client = configuredOAuthClient(id);
    if (!client) throw new Error("Published client missing");
    expect(matchesOAuthRedirect(client, "http://127.0.0.1:41801/callback")).toBe(true);
    expect(matchesOAuthRedirect(client, "http://localhost:41802/callback")).toBe(true);
    for (const redirect of [
      "http://localhost:0/callback",
      "http://localhost:65536/callback",
      "http://localhost:41802/callback/",
      "http://localhost:41802/callback?",
      "http://localhost:41802/callback#",
      "http://localhost.evil.test:41802/callback",
      "http://localhost:41802@evil.test/callback",
      "https://localhost:41802/callback",
      "http://[::1]:41802/callback",
    ]) {
      expect(matchesOAuthRedirect(client, redirect), redirect).toBe(false);
    }
    expect(matchesOAuthRedirect({ id: "registered-client", label: "Registered", redirects: ["http://localhost:41801/callback"] },
      "http://localhost:41802/callback")).toBe(false);
  });

  it("rejects duplicate protocol parameters, multiple client auth methods and off-site login returns", () => {
    expect(singleOAuthParameters(new URLSearchParams("resource=z&resource=a"))).toBeNull();
    const basic = "Basic " + Buffer.from("registered:secret%2Btest").toString("base64");
    expect(clientCredentials({}, basic)).toEqual({ client_id: "registered", client_secret: "secret+test" });
    expect(clientCredentials({ client_id: "registered" }, basic)).toBeNull();
    expect(clientCredentials({ client_id: "registered", client_assertion: "unsupported" }, null)).toBeNull();
    expect(loginDestination("?next=https%3A%2F%2Felsewhere.test")).toEqual("/dashboard");
    expect(loginDestination("?next=%2Foauth%2Fauthorize%3Fstate%3Dx")).toEqual("/oauth/authorize?state=x");
  });

  it("partitions Vercel traffic and ignores incoming forwarding headers elsewhere", () => {
    const first = new Headers({ "x-vercel-forwarded-for": "192.0.2.1", "x-forwarded-for": "192.0.2.2" });
    const second = new Headers({ "x-vercel-forwarded-for": "192.0.2.3" });
    expect(trustedRateSource(first, false, true)).toBe("192.0.2.1");
    expect(trustedRateSource(second, false, true)).toBe("192.0.2.3");
    expect(trustedRateSource(first, false, false)).toBeNull();
  });
});
