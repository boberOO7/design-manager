import "server-only";

import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { MCP_CRM_SCOPE, MCP_FINANCE_READ_SCOPE } from "../scopes";

const proposalResourceUri = "studioflow://proposals/{kind}/{proposalId}.pdf";
const template = new ResourceTemplate(proposalResourceUri, { list: undefined });
const idSchema = z.uuid();

type ProposalReadAccess = {
  studioId: string;
  isAdmin: boolean;
  scopes: readonly string[];
};

function decodeProposalPdf(value: string) {
  const bytes = /^\\x(?:[0-9a-f]{2})+$/i.test(value)
    ? Buffer.from(value.slice(2), "hex")
    : Buffer.from(value, "base64");
  if (bytes.byteLength < 5 || bytes.byteLength > 10 * 1024 * 1024 || bytes.subarray(0, 5).toString() !== "%PDF-") {
    throw new Error("The stored proposal PDF is unavailable.");
  }
  return bytes;
}

export function proposalPdfResourceUri(kind: "project" | "crm", proposalId: string) {
  return `studioflow://proposals/${kind}/${proposalId}.pdf`;
}

export function registerProposalPdfResources(server: McpServer, access: ProposalReadAccess) {
  if (!access.isAdmin || !access.scopes.some((scope) => scope === MCP_FINANCE_READ_SCOPE || scope === MCP_CRM_SCOPE)) return;

  server.registerResource("Commercial proposal PDF", template, {
    title: "Commercial proposal PDF",
    description: "Read an immutable proposal PDF using the finance or CRM access granted to this StudioFlow connection.",
    mimeType: "application/pdf",
  }, async (uri, variables) => {
    const kind = typeof variables.kind === "string" ? variables.kind : null;
    const proposalId = typeof variables.proposalId === "string" ? idSchema.safeParse(variables.proposalId).data : null;
    if (!proposalId || (kind !== "project" && kind !== "crm")) throw new Error("The proposal PDF is unavailable.");
    const requiredScope = kind === "project" ? MCP_FINANCE_READ_SCOPE : MCP_CRM_SCOPE;
    if (!access.scopes.includes(requiredScope)) throw new Error("The proposal PDF is unavailable.");

    const client = await createClient();
    const result = kind === "project"
      ? await client.from("finance_project_proposals").select("pdf")
        .eq("studio_id", access.studioId).eq("id", proposalId).maybeSingle()
      : await client.from("crm_lead_proposals").select("pdf")
        .eq("studio_id", access.studioId).eq("id", proposalId).maybeSingle();
    if (result.error || !result.data?.pdf) throw new Error("The proposal PDF is unavailable.");

    return { contents: [{ uri: uri.href, mimeType: "application/pdf", blob: decodeProposalPdf(result.data.pdf).toString("base64") }] };
  });
}
