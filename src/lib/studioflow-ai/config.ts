import "server-only";

export const MCP_PATH = "/api/mcp";
export { MCP_SCOPES, MCP_READ_SCOPE, MCP_WRITE_SCOPE } from "./scopes";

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

export function areAiActionsEnabled() {
  return process.env.STUDIOFLOW_AI_ACTIONS_ENABLED === "true";
}

export function isMcpCoverageV3Enabled() {
  return process.env.STUDIOFLOW_AI_COVERAGE_V3_ENABLED === "true";
}

export function protectedResourceMetadata(config: AiIntegrationConfig) {
  return new URL(`/.well-known/oauth-protected-resource${MCP_PATH}`, config.origin).href;
}
