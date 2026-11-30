import "server-only";

import { getAiIntegrationConfig, type AiIntegrationConfig } from "../config";
import { oauthError, oauthJson, readOAuthForm, readOAuthRegistration } from "./http";
import {
  clientCredentials, dynamicRedirectLabel, matchesOAuthRedirect, parseRequestedScopes, registrationSchema, revocationSchema, tokenSchema,
} from "./parameters";
import { trustedRateSource } from "./rate-source";
import { authenticateOAuthClient, consumeOAuthRate, issueTokens, registerOAuthClient, revokeOAuthToken } from "./store";

async function oauthEndpoint(
  request: Request,
  name: string,
  limit: number,
  handle: (config: AiIntegrationConfig) => Promise<Response>,
) {
  const config = getAiIntegrationConfig();
  if (!config) return new Response(null, { status: 404 });
  try {
    const source = trustedRateSource(request.headers, config.loopback);
    if ((source && !await consumeOAuthRate(`oauth:${name}:source:${source}`, limit))
      || !await consumeOAuthRate(`oauth:${name}:global`, limit * 30)) {
      return oauthError("temporarily_unavailable", 429, { "Retry-After": "60" });
    }
    return await handle(config);
  } catch {
    return oauthError("temporarily_unavailable", 503);
  }
}

function invalidClient(request: Request) {
  return request.headers.has("Authorization")
    ? oauthError("invalid_client", 401, { "WWW-Authenticate": 'Basic realm="StudioFlow"' })
    : oauthError("invalid_client");
}

function tokenResponse(issued: Awaited<ReturnType<typeof issueTokens>>) {
  if (!issued) return oauthError("invalid_grant");
  if ("error" in issued && issued.error) return oauthError(issued.error);
  return oauthJson(issued);
}

export function oauthToken(request: Request) {
  return oauthEndpoint(request, "token", 120, async (config) => {
    const params = await readOAuthForm(request);
    if (!params) return oauthError("invalid_request");
    if (params.grant_type !== "authorization_code" && params.grant_type !== "refresh_token") {
      return oauthError("unsupported_grant_type");
    }
    if (params.resource !== config.resource) return oauthError("invalid_target");
    const credentials = clientCredentials(params, request.headers.get("Authorization"));
    if (!credentials) return invalidClient(request);
    const client = await authenticateOAuthClient(credentials);
    if (!client) return invalidClient(request);
    if (!await consumeOAuthRate(`oauth:client:${client.id}`, 500)) {
      return oauthError("temporarily_unavailable", 429, { "Retry-After": "60" });
    }
    const parsed = tokenSchema.safeParse(params);
    if (!parsed.success) return oauthError("invalid_request");
    const token = parsed.data;
    if (token.grant_type === "authorization_code") {
      if (!matchesOAuthRedirect(client, token.redirect_uri)) return oauthError("invalid_grant");
      const issued = await issueTokens(config, client.id, {
        code: token.code,
        verifier: token.code_verifier,
        redirectUri: token.redirect_uri,
      });
      return tokenResponse(issued);
    }
    const scopes = token.scope === undefined ? null : parseRequestedScopes(token.scope);
    if (token.scope !== undefined && scopes === null) return oauthError("invalid_scope");
    const issued = await issueTokens(config, client.id, { refresh: token.refresh_token, scopes });
    return tokenResponse(issued);
  });
}

export function oauthRegister(request: Request) {
  return oauthEndpoint(request, "register", 30, async () => {
    const input = registrationSchema.safeParse(await readOAuthRegistration(request));
    if (!input.success) return oauthError("invalid_client_metadata");
    const redirects = [...new Set(input.data.redirect_uris)];
    const label = dynamicRedirectLabel(redirects);
    if (!label) return oauthError("invalid_redirect_uri");
    const clientId = await registerOAuthClient(label, redirects);
    return oauthJson({
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: label,
      redirect_uris: redirects,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    }, 201);
  });
}

export function oauthRevoke(request: Request) {
  return oauthEndpoint(request, "revoke", 90, async (config) => {
    const params = await readOAuthForm(request);
    if (!params) return oauthError("invalid_request");
    const credentials = clientCredentials(params, request.headers.get("Authorization"));
    if (!credentials) return invalidClient(request);
    const client = await authenticateOAuthClient(credentials);
    if (!client) return invalidClient(request);
    if (!params.token || params.token.length > 512) return oauthError("invalid_request");
    const input = revocationSchema.safeParse(params);
    if (input.success) await revokeOAuthToken(config, client.id, input.data.token);
    return new Response(null, { status: 200, headers: { "Cache-Control": "no-store" } });
  });
}
