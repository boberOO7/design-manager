import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { MCP_APP_HTML_MIME_TYPE, registerStudioFlowApps, studioFlowAppMeta } from "./index";

describe("StudioFlow MCP Apps", () => {
  it("links the existing tool names to separate interactive resources", () => {
    expect(studioFlowAppMeta("daily_briefing")).toEqual({
      ui: { resourceUri: "ui://studioflow/daily-briefing" },
    });
    expect(studioFlowAppMeta("project_health")).toEqual({
      ui: { resourceUri: "ui://studioflow/project-health" },
    });
    expect(studioFlowAppMeta("personal_productivity")).toEqual({
      ui: { resourceUri: "ui://studioflow/productivity-overview" },
    });
    expect(studioFlowAppMeta("action_approval")).toEqual({
      ui: { resourceUri: "ui://studioflow/action-approval" },
    });
    expect(studioFlowAppMeta("list_projects")).toBeUndefined();
  });

  it("serves inline, network-isolated HTML resources over the SDK", async () => {
    const server = new McpServer({ name: "StudioFlow", version: "1.0.0" });
    registerStudioFlowApps(server, { studioflowOrigin: "https://studio.example" });
    const handler = createMcpHandler(() => server);
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
      fetch: (input, init) => handler.fetch(new Request(input, init)),
    });
    const client = new Client({ name: "StudioFlow Apps test", version: "1.0.0" });
    try {
      await client.connect(transport);
      const resources = await client.listResources();
      expect(resources.resources.map((resource) => resource.uri)).toEqual([
        "ui://studioflow/daily-briefing",
        "ui://studioflow/project-health",
        "ui://studioflow/productivity-overview",
        "ui://studioflow/action-approval",
      ]);

      for (const resource of resources.resources) {
        const result = await client.readResource({ uri: resource.uri });
        const html = result.contents[0];
        if (!("text" in html)) throw new Error("Expected an inline HTML resource");
        expect(html.mimeType).toBe(MCP_APP_HTML_MIME_TYPE);
        expect(html.text).toContain("ui/initialize");
        expect(html.text).toContain("ui/notifications/tool-result");
        expect(html.text).toContain("ui/open-link");
        if (resource.uri === "ui://studioflow/action-approval") {
          expect(html.text).toContain("execute_action");
          expect(html.text).toContain("cancel_action");
          expect(html.text).toContain("ui/update-model-context");
          expect(html.text).not.toContain("Review in StudioFlow");
          expect(html.text).not.toContain("approvalUrl");
        }
        expect(html._meta).toMatchObject({
          ui: { csp: { connectDomains: [], resourceDomains: [], frameDomains: [], baseUriDomains: [] } },
        });
        expect(html.text).not.toMatch(/<(?:script|link|img)[^>]+(?:src|href)=["']https?:/i);
        expect(html.text).toContain("textContent");
        const script = html.text.match(/<script>([\s\S]*?)<\/script>/)?.[1];
        expect(script).toBeDefined();
        expect(() => new Function(script ?? "")).not.toThrow();
      }
    } finally {
      await client.close();
    }
  });

  it("rejects non-canonical or insecure non-loopback origins", () => {
    const server = new McpServer({ name: "StudioFlow", version: "1.0.0" });
    expect(() => registerStudioFlowApps(server, { studioflowOrigin: "https://studio.example/path" })).toThrow();
    expect(() => registerStudioFlowApps(server, { studioflowOrigin: "http://studio.example" })).toThrow();
    expect(() => registerStudioFlowApps(server, { studioflowOrigin: "ftp://localhost" })).toThrow();
    expect(() => registerStudioFlowApps(server, { studioflowOrigin: "http://[::1]" })).not.toThrow();
  });
});
