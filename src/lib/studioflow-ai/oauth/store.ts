import "server-only";

import { createHmac, randomUUID } from "node:crypto";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { areAiActionsEnabled, type AiIntegrationConfig } from "../config";
import { MCP_READ_SCOPE, MCP_SCOPES, MCP_WRITE_SCOPE } from "../scopes";
import type { McpAuthorization } from "../transport";
import { createNativeSession, loadNativeSession, refreshNativeSession, type NativeSession } from "./native-session";
import {
  claudeRemoteClient, configuredOAuthClient, constantTimeMatch, digest, generateCredential, matchesOAuthRedirect,
  type AiScope, type AuthorizationRequest, type OAuthClient,
} from "./parameters";
import { readOAuthJson } from "./http";

const accessTtlSeconds = 600;
const refreshTtlSeconds = 60 * 60 * 24 * 30;
const oauthScope = z.enum(MCP_SCOPES);
const grantBinding = z.object({
  grant_id: z.uuid(),
  client_id: z.string(),
  issuer: z.string(),
  resource: z.string(),
  scopes: z.array(oauthScope),
  user_id: z.uuid(),
  studio_id: z.uuid(),
});

async function loadOAuthClient(id: string): Promise<OAuthClient | null> {
  const configured = configuredOAuthClient(id);
  if (configured) return configured;
  if (!z.uuid().safeParse(id).success) return null;
  const { data, error } = await createAdminClient().rpc("ai_integration_get_client", { p_client_id: id });
  if (error) throw new Error("Could not load OAuth client");
  const row = data?.[0];
  return row ? { id: row.client_id, label: row.client_name, redirects: row.redirect_uris, secretHash: undefined } : null;
}

const claudeMetadata = z.object({
  client_id: z.literal(claudeRemoteClient.id),
  client_name: z.string().trim().min(1),
  redirect_uris: z.array(z.string()),
  token_endpoint_auth_method: z.literal("none"),
});

export async function loadConsentClient(id: string, redirectUri: string) {
  const client = await loadOAuthClient(id);
  if (!client || !matchesOAuthRedirect(client, redirectUri)) return null;
  if (id !== claudeRemoteClient.id) return client;
  if (!matchesOAuthRedirect(claudeRemoteClient, redirectUri)) return null;

  // The pinned URL is the only network destination. Never follow redirects or send user credentials.
  const response = await fetch(claudeRemoteClient.id, {
    headers: { Accept: "application/json" }, credentials: "omit", redirect: "error",
    cache: "no-store", signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("Claude OAuth metadata unavailable");
  const metadata = claudeMetadata.safeParse(await readOAuthJson(response));
  return metadata.success && metadata.data.redirect_uris.includes(redirectUri) ? client : null;
}

export async function authenticateOAuthClient(credentials: { client_id: string; client_secret?: string }) {
  const client = await loadOAuthClient(credentials.client_id);
  if (!client) return null;
  if (client.secretHash === undefined) return credentials.client_secret === undefined ? client : null;
  if (!credentials.client_secret || !constantTimeMatch(client.secretHash, digest(credentials.client_secret))) return null;
  return client;
}

export async function registerOAuthClient(label: string, redirects: string[]) {
  const id = randomUUID();
  await storeOAuthClient(id, label, redirects);
  return id;
}

async function storeOAuthClient(id: string, label: string, redirects: string[]) {
  const { error } = await createAdminClient().rpc("ai_integration_register_client", {
    p_client_id: id,
    p_client_name: label,
    p_redirect_uris: redirects,
  });
  if (error) throw new Error("Could not register OAuth client");
}

function boundOAuthResource(config: AiIntegrationConfig) {
  return { p_issuer: config.origin, p_resource: config.resource };
}

export async function issueAuthorizationCode(
  config: AiIntegrationConfig,
  request: AuthorizationRequest,
  actor: { userId: string; studioId: string },
  scopes: AiScope[],
) {
  const configured = configuredOAuthClient(request.client_id);
  if (configured) await storeOAuthClient(configured.id, configured.label, configured.redirects);
  const delegated = await createNativeSession(config, actor);
  const code = generateCredential("sf_ac_");
  const { error } = await createAdminClient().rpc("ai_integration_create_execution_code", {
    ...boundOAuthResource(config),
    p_code_hash: digest(code),
    p_code_challenge: request.code_challenge,
    p_redirect_uri: request.redirect_uri,
    p_client_id: request.client_id,
    p_user_id: actor.userId,
    p_studio_id: actor.studioId,
    p_scopes: scopes,
    p_native_session_id: delegated.id,
    p_native_client_id: delegated.nativeClientId,
    p_proof_key: delegated.proofKey,
    p_encrypted_tokens: delegated.encryptedTokens,
    p_access_expires_at: delegated.accessExpiresAt,
  });
  if (error?.code === "P0001" || error?.code === "23505") return null;
  if (error) throw new Error("Could not issue authorization code");
  return code;
}

export async function issueTokens(
  config: AiIntegrationConfig,
  clientId: string,
  grant: { code: string; verifier: string; redirectUri: string } | { refresh: string; scopes: AiScope[] | null },
) {
  const accessToken = generateCredential("sf_at_");
  const refreshToken = generateCredential("sf_rt_");
  const admin = createAdminClient();
  const common = {
    ...boundOAuthResource(config),
    p_client_id: clientId,
    p_access_hash: digest(accessToken),
    p_access_ttl_seconds: accessTtlSeconds,
    p_refresh_ttl_seconds: refreshTtlSeconds,
  };
  const { data, error } = "code" in grant
    ? await admin.rpc("ai_integration_exchange_delegated_code", {
      ...common,
      p_code_hash: digest(grant.code),
      p_code_verifier: grant.verifier,
      p_redirect_uri: grant.redirectUri,
      p_refresh_hash: digest(refreshToken),
    })
    : await admin.rpc("ai_integration_rotate_refresh", {
      ...common,
      p_refresh_hash: digest(grant.refresh),
      p_new_refresh_hash: digest(refreshToken),
      ...(grant.scopes ? { p_scopes: grant.scopes } : {}),
    });
  if (error?.code === "P0001" || (!error && data === null)) return null;
  if (error) throw new Error("Could not exchange StudioFlow OAuth grant");
  if (z.object({ error: z.literal("invalid_grant") }).safeParse(data).success) return null;
  if (z.object({ error: z.literal("invalid_scope") }).safeParse(data).success) return { error: "invalid_scope" as const };
  const binding = grantBinding.parse(data);
  const usable = await loadNativeSession(config, binding.grant_id, binding.user_id)
    .then((session) => session !== null && refreshNativeSession(session, accessTtlSeconds + 30))
    .catch(() => false);
  if (!usable) {
    // No newly issued credential may outlive the brokered native session.
    // The client starts a new consent flow after a failed native rotation.
    await revokeOAuthToken(config, clientId, refreshToken);
    return null;
  }
  return {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: accessTtlSeconds,
    refresh_token: refreshToken,
    scope: binding.scopes.join(" "),
  };
}

export async function revokeOAuthToken(config: AiIntegrationConfig, clientId: string, token: string) {
  const { error } = await createAdminClient().rpc("ai_integration_revoke_token", {
    ...boundOAuthResource(config),
    p_token_hash: digest(token),
    p_client_id: clientId,
  });
  if (error && error.code !== "P0001") throw new Error("Could not revoke StudioFlow OAuth credential");
}

export async function consumeOAuthRate(bucket: string, limit: number) {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error("StudioFlow AI rate limit configuration is unavailable");
  const windowStart = new Date(Math.floor(Date.now() / 60_000) * 60_000);
  const { data, error } = await createAdminClient().rpc("ai_integration_consume_rate_limit", {
    p_bucket_hash: createHmac("sha256", key).update(`studioflow-ai-rate:${bucket}`).digest("hex"),
    p_window_start: windowStart.toISOString(),
    p_window_seconds: 60,
    p_limit: limit,
  });
  if (error) throw new Error("Could not check StudioFlow AI traffic limit");
  return data === true;
}

export async function auditMcpTool(grantId: string, tool: string, success: boolean) {
  // The integration boundary captures tool identifiers and outcomes only.
  const { error } = await createAdminClient().rpc("ai_integration_audit_tool", {
    p_grant_id: grantId,
    p_operation: tool,
    p_success: success,
  });
  if (error) throw new Error("StudioFlow AI audit event could not be recorded");
}

export type McpActor = {
  grantId: string;
  accessTokenHash: string;
  userId: string;
  studioId: string;
  writeAllowed: boolean;
  scopes: readonly AiScope[];
  delegation: NativeSession;
};

export async function authorizeMcpAccess(
  config: AiIntegrationConfig,
  token: string,
  source: string | null,
): Promise<McpAuthorization<McpActor>> {
  if (source && !await consumeOAuthRate(`mcp:source:${source}`, 600)) return { status: "rate_limited" };
  if (!await consumeOAuthRate("mcp:resource", 9600)) return { status: "rate_limited" };
  const accessTokenHash = digest(token);
  const { data, error } = await createAdminClient().rpc("ai_integration_resolve_access", {
    ...boundOAuthResource(config),
    p_access_hash: accessTokenHash,
  });
  if (error) return { status: "unavailable" };
  const row = data?.[0];
  if (!row) return { status: "invalid_token" };
  const grant = grantBinding.parse(row);
  if (grant.issuer !== config.origin || grant.resource !== config.resource) return { status: "invalid_token" };
  if (!grant.scopes.includes(MCP_READ_SCOPE)) return { status: "insufficient_scope" };
  if (!await consumeOAuthRate(`mcp:user:${grant.user_id}`, 90)) return { status: "rate_limited" };
  const delegation = await loadNativeSession(config, grant.grant_id, grant.user_id);
  if (!delegation || Date.parse(delegation.accessExpiresAt) <= Date.now()) return { status: "invalid_token" };
  return {
    status: "authorized",
    actor: {
      grantId: grant.grant_id,
      accessTokenHash,
      userId: grant.user_id,
      studioId: grant.studio_id,
      writeAllowed: areAiActionsEnabled() && row.write_allowed && grant.scopes.includes(MCP_WRITE_SCOPE),
      scopes: grant.scopes,
      delegation,
    },
  };
}
