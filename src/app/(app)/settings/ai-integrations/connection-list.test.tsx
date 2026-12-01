import { createFormatter, createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import en from "../../../../../messages/en.json";
import { ConnectionList } from "./connection-list";

vi.mock("next-intl/server", () => ({
  getTranslations: () => createTranslator({ locale: "en", messages: en, namespace: "AiIntegrations" }),
  getFormatter: () => createFormatter({ locale: "en", timeZone: "Europe/Kyiv" }),
}));

vi.mock("./ai-integration-controls", () => ({
  AiIntegrationRevokeForm: ({ grantId }: { grantId: string }) => <button data-grant={grantId}>Revoke</button>,
}));

const grant = {
  id: "codex-read",
  client_id: "https://chatgpt.com/oauth/codex/client.json",
  display_name: "Codex",
  resource: "https://studio-flow.space/api/mcp",
  scopes: ["studioflow:read"],
  created_at: "2026-12-01T01:00:00Z",
  expires_at: "2026-12-31T01:00:00Z",
  last_used_at: "2026-12-01T02:00:00Z",
  revoked_at: "",
  is_usable: true,
  execution_consent: false,
};

describe("AI connection list", () => {
  it("groups OAuth grants from the same client and keeps revocation individual", async () => {
    const html = renderToStaticMarkup(await ConnectionList({
      grants: [grant, { ...grant, id: "codex-legacy", scopes: ["studioflow:read", "studioflow:write"] }],
      canConnect: true,
      isConnected: (item) => item.is_usable,
    }));

    expect(html.match(/>Codex</g)).toHaveLength(1);
    expect(html).toContain("2 connections");
    expect(html).toContain("Reconnect to allow actions");
    expect(html).toContain('data-grant="codex-read"');
    expect(html).toContain('data-grant="codex-legacy"');
  });

  it("keeps independent clients separate even when they share a display name", async () => {
    const html = renderToStaticMarkup(await ConnectionList({
      grants: [grant, { ...grant, id: "another-connection", client_id: "another-client" }],
      canConnect: true,
      isConnected: (item) => item.is_usable,
    }));

    expect(html.match(/>Codex</g)).toHaveLength(2);
    expect(html).not.toContain("<details");
  });
});
