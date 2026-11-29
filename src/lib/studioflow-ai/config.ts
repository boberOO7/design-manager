import "server-only";

export const MCP_PATH = "/api/mcp";
export const MCP_SCOPES = ["studioflow:read", "studioflow:write"] as const;
export const MCP_READ_SCOPE = MCP_SCOPES[0];
export const MCP_WRITE_SCOPE = MCP_SCOPES[1];

export function isLoopback(hostname: string) {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

export function getAiIntegrationConfig() {
  const configuredOrigin = process.env.STUDIOFLOW_AI_ORIGIN;
  if (!configuredOrigin) return null;

  try {
    const url = new URL(configuredOrigin);
    if (url.pathname !== "/" || url.search || url.hash || url.username || url.password) return null;
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url.hostname))) return null;
    return {
      origin: url.origin,
      resource: new URL(MCP_PATH, url).href,
      loopback: isLoopback(url.hostname),
    };
  } catch {
    return null;
  }
}

export type AiIntegrationConfig = NonNullable<ReturnType<typeof getAiIntegrationConfig>>;

export function areLocalAiActionsEnabled() {
  return getAiIntegrationConfig()?.loopback === true
    && process.env.STUDIOFLOW_AI_ACTIONS_ENABLED === "true"
    && Boolean(process.env.STUDIOFLOW_AI_LOCAL_JWT_SECRET)
    && !process.env.STUDIOFLOW_AI_SUPABASE_OAUTH_CLIENT_ID;
}

export function protectedResourceMetadata(config: AiIntegrationConfig) {
  return new URL(`/.well-known/oauth-protected-resource${MCP_PATH}`, config.origin).href;
}
