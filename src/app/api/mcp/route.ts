import { McpServer } from "@modelcontextprotocol/server";
import { registerStudioFlowActions } from "@/lib/studioflow-ai/action-tools";
import { registerStudioFlowApps, studioFlowAppMeta } from "@/lib/studioflow-ai/apps";
import { getAiIntegrationConfig, isMcpCoverageV3Enabled } from "@/lib/studioflow-ai/config";
import { registerStudioFlowDomainTools } from "@/lib/studioflow-ai/register-domain-tools";
import { registerProposalPdfResources } from "@/lib/studioflow-ai/finance/proposal-resources";
import { registerStudioFlowIntelligence } from "@/lib/studioflow-ai/intelligence";
import { trustedRateSource } from "@/lib/studioflow-ai/oauth/rate-source";
import { auditMcpTool, authorizeMcpAccess } from "@/lib/studioflow-ai/oauth/store";
import { withAiReadActor } from "@/lib/studioflow-ai/read-actor";
import { registerStudioFlowReads } from "@/lib/studioflow-ai/read-tools";
import { createMcpResourceHandler } from "@/lib/studioflow-ai/transport";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function serve(request: Request) {
  const config = getAiIntegrationConfig();
  if (!config) return new Response(null, { status: 404 });
  const source = trustedRateSource(request.headers, config.loopback);
  const handle = createMcpResourceHandler(config, (token) => authorizeMcpAccess(config, token, source), async (actor, respond) => {
    const result = await withAiReadActor(actor, async (membership) => {
      const server = new McpServer({ name: "studioflow", title: "StudioFlow", version: "1.0.0" });
      const isAdmin = membership.system_role === "admin";
      registerStudioFlowApps(server, { studioflowOrigin: config.origin });
      if (isMcpCoverageV3Enabled()) {
        registerProposalPdfResources(server, { studioId: actor.studioId, isAdmin, scopes: actor.scopes });
      }
      registerStudioFlowIntelligence(server, { isAdmin });
      registerStudioFlowReads(server, {
        isAdmin,
        origin: config.origin,
        audit: (name, success) => auditMcpTool(actor.grantId, name, success),
        appMeta: studioFlowAppMeta,
      });
      registerStudioFlowActions(server, config, actor, membership);
      registerStudioFlowDomainTools(server, config, actor, membership);
      return respond(server);
    });
    return result.authorized ? result.value : null;
  });
  return handle(request);
}

export { serve as POST, serve as GET, serve as DELETE };
