import { getAiIntegrationConfig } from "../config";
import {
  enabledScopes, OAUTH_AUTHORIZE_PATH, OAUTH_REGISTER_PATH, OAUTH_REVOKE_PATH, OAUTH_TOKEN_PATH,
} from "./parameters";

const metadataHeaders = { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=300" };

export function resourceMetadata() {
  const config = getAiIntegrationConfig();
  if (!config) return new Response(null, { status: 404 });
  return Response.json({
    resource: config.resource,
    authorization_servers: [config.origin],
    scopes_supported: enabledScopes(),
    bearer_methods_supported: ["header"],
    resource_name: "StudioFlow",
    resource_documentation: config.origin + "/settings/ai-integrations",
  }, { headers: metadataHeaders });
}

export function authorizationMetadata() {
  const config = getAiIntegrationConfig();
  if (!config) return new Response(null, { status: 404 });
  return Response.json({
    issuer: config.origin,
    authorization_endpoint: config.origin + OAUTH_AUTHORIZE_PATH,
    token_endpoint: config.origin + OAUTH_TOKEN_PATH,
    registration_endpoint: config.origin + OAUTH_REGISTER_PATH,
    revocation_endpoint: config.origin + OAUTH_REVOKE_PATH,
    scopes_supported: enabledScopes(),
    code_challenge_methods_supported: ["S256"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    response_types_supported: ["code"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
    revocation_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
  }, { headers: metadataHeaders });
}
