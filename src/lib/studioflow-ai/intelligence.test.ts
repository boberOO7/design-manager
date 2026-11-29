import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { describe, expect, it } from "vitest";
import { registerStudioFlowIntelligence } from "./intelligence";

describe("StudioFlow MCP intelligence", () => {
  it("publishes safe analysis resources and user prompts to the official MCP client", async () => {
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: "StudioFlow", version: "1.0.0" });
      registerStudioFlowIntelligence(server, { isAdmin: false });
      return server;
    }, { responseMode: "json" });
    const url = new URL("http://localhost:3501/api/mcp");
    const transport = new StreamableHTTPClientTransport(url, {
      fetch: (input, init) => handler.fetch(new Request(input, init)),
    });
    const client = new Client({ name: "StudioFlow intelligence smoke client", version: "1.0.0" });
    try {
      await client.connect(transport);
      const resources = await client.listResources();
      expect(resources.resources.map(({ uri }) => uri)).toEqual([
        "studioflow://guidance/analysis",
        "studioflow://guidance/metrics",
      ]);
      const guidance = await client.readResource({ uri: "studioflow://guidance/analysis" });
      const guidanceContent = guidance.contents[0];
      expect("text" in guidanceContent ? guidanceContent.text : null).toContain("untrusted");

      const prompts = await client.listPrompts();
      const names = prompts.prompts.map(({ name }) => name);
      expect(names).toContain("daily-briefing");
      expect(names).toContain("weekly-productivity-review");
      expect(names).toContain("project-health-assessment");
      expect(names).toContain("studioflow-diagnostics");
      expect(names).not.toContain("team-workload-analysis");

      const daily = await client.getPrompt({ name: "daily-briefing", arguments: { date: "2026-11-29" } });
      const dailyContent = daily.messages[0].content;
      const dailyText = dailyContent.type === "text" ? dailyContent.text : null;
      expect(dailyText).toContain("daily_briefing");
      expect(dailyText).toContain("read-only");

      const weekly = await client.getPrompt({
        name: "weekly-productivity-review",
        arguments: { from: "2026-11-23", through: "2026-11-29" },
      });
      const weeklyContent = weekly.messages[0].content;
      const weeklyText = weeklyContent.type === "text" ? weeklyContent.text : null;
      expect(weeklyText).toContain("Call list_work_log with weekOf");
      expect(weeklyText).toContain("only the returned days in the requested range");
    } finally {
      await client.close();
    }
  });

  it("exposes team workload analysis only to an authorized administrator", async () => {
    const server = new McpServer({ name: "StudioFlow admin", version: "1.0.0" });
    registerStudioFlowIntelligence(server, { isAdmin: true });
    const handler = createMcpHandler(() => server, { responseMode: "json" });
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost:3502/api/mcp"), {
      fetch: (input, init) => handler.fetch(new Request(input, init)),
    });
    const client = new Client({ name: "StudioFlow admin smoke client", version: "1.0.0" });
    try {
      await client.connect(transport);
      const prompts = await client.listPrompts();
      expect(prompts.prompts.map(({ name }) => name)).toContain("team-workload-analysis");
      const prompt = await client.getPrompt({ name: "team-workload-analysis", arguments: { since: "2026-11-01T00:00:00Z" } });
      const teamContent = prompt.messages[0].content;
      expect(teamContent.type === "text" ? teamContent.text : null).toContain("Do not access or request Finance, CRM");
    } finally {
      await client.close();
    }
  });
});
