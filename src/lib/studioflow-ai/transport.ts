import { createMcpHandler, type McpServer } from "@modelcontextprotocol/server";
import { areAiActionsEnabled, MCP_READ_SCOPE, MCP_WRITE_SCOPE, protectedResourceMetadata, type AiIntegrationConfig } from "./config";

const privateHeaders = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

export type McpAuthorization<T> =
  | { status: "authorized"; actor: T }
  | { status: "invalid_token" | "insufficient_scope" | "rate_limited" | "unavailable" };

export function createMcpResourceHandler<T>(
  config: AiIntegrationConfig,
  authorize: (token: string) => Promise<McpAuthorization<T>>,
  withServer: (actor: T, serve: (server: McpServer) => Promise<Response>) => Promise<Response | null>,
) {
  return async (request: Request) => {
    const origin = request.headers.get("Origin");
    if (origin !== null && origin !== config.origin) {
      return new Response(null, { status: 403, headers: privateHeaders });
    }

    const token = /^Bearer (sf_at_[A-Za-z0-9_-]{43})$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
    if (!token) return mcpAuthorizationChallenge(config);
    try {
      const access = await authorize(token);
      switch (access.status) {
        case "invalid_token":
          return mcpAuthorizationChallenge(config, "invalid_token");
        case "insufficient_scope":
          return mcpAuthorizationChallenge(config, "insufficient_scope");
        case "rate_limited":
          return new Response(null, { status: 429, headers: { ...privateHeaders, "Retry-After": "60" } });
        case "unavailable":
          return new Response(null, { status: 503, headers: privateHeaders });
      }
      const response = await withServer(access.actor, (server) => {
        const handler = createMcpHandler(() => server, {
          responseMode: "json",
          maxRequestBodySize: 32 * 1024,
          maxSubscriptions: 0,
        });
        return handler.fetch(request);
      });
      if (!response) return mcpAuthorizationChallenge(config, "invalid_token");
      for (const [key, value] of Object.entries(privateHeaders)) response.headers.set(key, value);
      return response;
    } catch {
      return new Response(null, { status: 503, headers: privateHeaders });
    }
  };
}

export function mcpAuthorizationChallenge(
  config: AiIntegrationConfig,
  error?: "invalid_token" | "insufficient_scope",
) {
  const scopes = error !== "insufficient_scope" && areAiActionsEnabled()
    ? [MCP_READ_SCOPE, MCP_WRITE_SCOPE] : [MCP_READ_SCOPE];
  const challenge = [
    `resource_metadata="${protectedResourceMetadata(config)}"`,
    `scope="${scopes.join(" ")}"`,
    ...(error ? [`error="${error}"`] : []),
  ];
  return new Response(null, {
    status: error === "insufficient_scope" ? 403 : 401,
    headers: { ...privateHeaders, "WWW-Authenticate": `Bearer ${challenge.join(", ")}` },
  });
}
