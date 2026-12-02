import { Plug } from "lucide-react";
import { z } from "zod";
import { cn } from "@/lib/utils";

export type ClientProvider = "codex" | "claudeCode" | "claude" | "chatgpt";

const publishedClients: Readonly<Record<string, ClientProvider>> = {
  "https://chatgpt.com/oauth/codex/client.json": "codex",
  "https://claude.ai/oauth/mcp-oauth-client-metadata": "claude",
  "https://claude.ai/oauth/claude-code-client-metadata": "claudeCode",
  "https://chatgpt.com/oauth/client.json": "chatgpt",
};

export function integrationClientProvider(clientId: string, displayName: string): ClientProvider | undefined {
  if (Object.hasOwn(publishedClients, clientId)) return publishedClients[clientId];

  // For dynamic registrations the server assigns these labels from the exact
  // hosted callback, ignoring the client name supplied in the request.
  if (z.uuid().safeParse(clientId).success) {
    if (displayName === "Claude") return "claude";
    if (displayName === "ChatGPT") return "chatgpt";
  }
}

export function IntegrationClientIcon({ provider, className }: { provider?: ClientProvider; className?: string }) {
  const mark = provider === "claudeCode" ? "claude" : provider;
  return mark ? (
    // The vendored Lobe Icons SVGs are masks so they inherit StudioFlow's text color.
    <span aria-hidden="true" className={cn("size-5 shrink-0 bg-current", className)}
      style={{ mask: `url(/icons/ai-clients/${mark}.svg) center / contain no-repeat` }} />
  ) : <Plug aria-hidden="true" className={cn("size-5 shrink-0", className)} />;
}
