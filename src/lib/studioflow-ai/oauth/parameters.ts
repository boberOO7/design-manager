import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { areAiActionsEnabled, isLoopback, type AiIntegrationConfig } from "../config";
import { hasFinanceWritePrerequisites, MCP_FINANCE_WRITE_SCOPE, MCP_READ_SCOPE, MCP_SCOPES, MCP_WRITE_SCOPE, type AiScope } from "../scopes";
export type { AiScope } from "../scopes";

export const OAUTH_AUTHORIZE_PATH = "/oauth/authorize";
export const OAUTH_TOKEN_PATH = "/api/integrations/ai/oauth/token";
export const OAUTH_REGISTER_PATH = "/api/integrations/ai/oauth/register";
export const OAUTH_REVOKE_PATH = "/api/integrations/ai/oauth/revoke";

const verifier = z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/);
const challenge = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const credentialSchemas = {
  code: z.string().regex(/^sf_ac_[A-Za-z0-9_-]{43}$/),
  access: z.string().regex(/^sf_at_[A-Za-z0-9_-]{43}$/),
  refresh: z.string().regex(/^sf_rt_[A-Za-z0-9_-]{43}$/),
};

const clientId = z.string().min(1).max(256);
const redirectUrl = z.string().min(1).max(1000).refine((value) => {
  try {
    const url = new URL(value);
    return !value.includes("#") && !url.username && !url.password &&
      (url.protocol === "https:" || (url.protocol === "http:" && isLoopback(url.hostname)));
  } catch {
    return false;
  }
});

export const authorizeSchema = z.object({
  client_id: clientId,
  redirect_uri: redirectUrl,
  response_type: z.literal("code"),
  code_challenge: challenge,
  code_challenge_method: z.literal("S256"),
  state: z.string().min(1).max(1024).optional(),
  resource: z.string().max(500),
  scope: z.string().max(160).optional(),
});

export const tokenSchema = z.discriminatedUnion("grant_type", [
  z.object({
    grant_type: z.literal("authorization_code"),
    code: credentialSchemas.code,
    code_verifier: verifier,
    redirect_uri: redirectUrl,
    resource: z.string().max(500),
  }),
  z.object({
    grant_type: z.literal("refresh_token"),
    refresh_token: credentialSchemas.refresh,
    resource: z.string().max(500),
    scope: z.string().max(160).optional(),
  }),
]);

export const registrationSchema = z.object({
  redirect_uris: z.array(redirectUrl).min(1).max(5),
  client_name: z.string().max(200).optional(),
  token_endpoint_auth_method: z.literal("none").default("none"),
  grant_types: z.array(z.enum(["authorization_code", "refresh_token"])).max(2).optional(),
  response_types: z.array(z.literal("code")).length(1).optional(),
});

export type AuthorizationRequest = z.infer<typeof authorizeSchema>;

export const credentialsSchema = z.object({
  client_id: clientId,
  client_secret: z.string().min(1).max(512).optional(),
});

export const revocationSchema = z.object({
  token: z.union([credentialSchemas.access, credentialSchemas.refresh]),
});

export const staticClientSchema = z.object({
  id: clientId,
  label: z.string().trim().min(1).max(80),
  redirects: z.array(redirectUrl).min(1).max(5),
  secretHash: z.string().regex(/^[0-9a-f]{64}$/).optional(),
});
export type OAuthClient = z.infer<typeof staticClientSchema> & { variableLoopbackPort?: boolean };

export const digest = (input: string) => createHash("sha256").update(input).digest("hex");

export function generateCredential(prefix: "sf_ac_" | "sf_at_" | "sf_rt_") {
  return prefix + randomBytes(32).toString("base64url");
}

export function constantTimeMatch(first: string, second: string) {
  const left = Buffer.from(first);
  const right = Buffer.from(second);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function enabledScopes(): readonly AiScope[] {
  if (areAiActionsEnabled()) return MCP_SCOPES;
  return MCP_SCOPES.filter((scope) => scope !== MCP_WRITE_SCOPE && scope !== MCP_FINANCE_WRITE_SCOPE);
}

export function parseRequestedScopes(value: string | undefined): AiScope[] | null {
  const allowed = enabledScopes();
  const requested = (value ?? MCP_READ_SCOPE).split(" ");
  if (!requested.includes(MCP_READ_SCOPE) || !hasFinanceWritePrerequisites(requested)
    || requested.some((scope) => !allowed.some((item) => item === scope))) {
    return null;
  }
  return allowed.filter((scope) => requested.includes(scope));
}

const chatGpt: OAuthClient = {
  id: "https://chatgpt.com/oauth/client.json",
  label: "ChatGPT",
  redirects: ["https://chatgpt.com/connector_platform_oauth_redirect"],
};
const nativeRedirects = ["http://127.0.0.1/callback", "http://localhost/callback"];
const claudeRedirect = "https://claude.ai/api/mcp/auth_callback";
export const claudeRemoteClient: OAuthClient = {
  id: "https://claude.ai/oauth/mcp-oauth-client-metadata", label: "Claude", redirects: [claudeRedirect],
};
const publishedClients: OAuthClient[] = [
  claudeRemoteClient,
  { id: "https://chatgpt.com/oauth/codex/client.json", label: "Codex", redirects: nativeRedirects, variableLoopbackPort: true },
  { id: "https://claude.ai/oauth/claude-code-client-metadata", label: "Claude Code", redirects: nativeRedirects, variableLoopbackPort: true },
];

export function configuredOAuthClient(id: string): OAuthClient | null {
  // Only these published CIMD identities are trusted. Never fetch a client-supplied URL.
  if (id === chatGpt.id) return chatGpt;
  const configured = process.env.STUDIOFLOW_AI_OAUTH_CLIENTS;
  const published = publishedClients.find((client) => client.id === id) ?? null;
  if (!configured) return published;
  try {
    const clients = z.array(staticClientSchema).max(50).parse(JSON.parse(configured));
    return clients.find((client) => client.id === id) ?? published;
  } catch {
    throw new Error("Invalid StudioFlow OAuth client configuration");
  }
}

export function matchesOAuthRedirect(client: OAuthClient, redirect: string) {
  if (client.redirects.includes(redirect)) return true;
  if (!client.variableLoopbackPort) return false;
  const loopback = /^http:\/\/(127\.0\.0\.1|localhost):([1-9][0-9]{0,4})\/callback$/.exec(redirect);
  return Boolean(loopback && Number(loopback[2]) <= 65535 && client.redirects.includes(`http://${loopback[1]}/callback`));
}

export function dynamicRedirectLabel(redirects: string[]) {
  const configured = (process.env.STUDIOFLOW_AI_DCR_REDIRECT_URIS ?? "").split(" ").filter(Boolean);
  const labels = new Set(redirects.map((value) => {
    if (value === chatGpt.redirects[0]) return "ChatGPT";
    if (value === claudeRedirect) return "Claude";
    if (configured.includes(value)) return new URL(value).host;
    const url = new URL(value);
    if (url.protocol === "http:" && isLoopback(url.hostname) && url.port && !value.includes("?") &&
        (url.pathname === "/callback" || url.pathname === "/oauth/callback")) return "Local MCP client";
    return null;
  }));
  if (labels.size !== 1) return null;
  return labels.values().next().value ?? null;
}

export function authorizationRedirect(
  config: AiIntegrationConfig,
  request: Pick<AuthorizationRequest, "redirect_uri" | "state">,
  outcome: { code: string } | { error: string },
) {
  const url = new URL(request.redirect_uri);
  for (const key of ["code", "error", "error_description", "state", "iss"]) url.searchParams.delete(key);
  for (const [key, value] of Object.entries(outcome)) url.searchParams.set(key, value);
  if (request.state !== undefined) url.searchParams.set("state", request.state);
  url.searchParams.set("iss", config.origin);
  return url.href;
}

export function singleOAuthParameters(params: Iterable<[string, string]>) {
  const result: Record<string, string> = Object.create(null);
  for (const [key, value] of params) {
    if (Object.hasOwn(result, key)) return null;
    result[key] = value;
  }
  return result;
}

export function clientCredentials(params: Record<string, string>, authorization: string | null) {
  if (params.client_assertion !== undefined || params.client_assertion_type !== undefined) return null;
  if (authorization === null) return credentialsSchema.safeParse(params).data ?? null;
  if (params.client_id || params.client_secret) return null;
  const header = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(authorization)?.[1];
  if (!header || header.length > 2048) return null;
  const decoded = Buffer.from(header, "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  if (separator < 1) return null;
  try {
    const client_id = decodeURIComponent(decoded.slice(0, separator).replaceAll("+", " "));
    const client_secret = decodeURIComponent(decoded.slice(separator + 1).replaceAll("+", " "));
    return credentialsSchema.safeParse({ client_id, client_secret }).data ?? null;
  } catch {
    return null;
  }
}
