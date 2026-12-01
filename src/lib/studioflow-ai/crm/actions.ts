import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createProposalSnapshot, proposalPresentationSchema, proposalSnapshotSchema, resolveProposalDesignVariant } from "@/lib/finance-proposal";
import { proposalCommercialTermsSchema } from "@/lib/proposal-commercial-terms";
import { calculateLeadProposal } from "./reads";
import { defineDomainAction } from "../domain-tools";
import { MCP_CRM_SCOPE } from "../scopes";
import { crmLeadActions } from "./lead-actions";
import { proposalPdfResourceUri } from "../finance/proposal-resources";

const proposalPresentationInput = proposalPresentationSchema.omit({ stageNotes: true, studioContactPerson: true });
const createLeadProposalInput = z.strictObject({
  leadId: z.uuid(),
  terms: proposalCommercialTermsSchema,
  presentation: proposalPresentationInput,
});
const approvedProposalSnapshot = z.strictObject({ source: proposalSnapshotSchema });

const leadProposalAction = defineDomainAction({
    name: "create_lead_proposal",
    title: "Create a commercial proposal",
    description: "Prepare and save an immutable proposal revision with a StudioFlow generated PDF after approval. Sending it to a client is not part of this action.",
    scope: MCP_CRM_SCOPE,
    adminOnly: true,
    endpoint: "POST /rest/v1/rpc/save_crm_lead_proposal_approved",
    requestSchema: createLeadProposalInput,
    async prepare(request, actor) {
      const calculation = await calculateLeadProposal({ leadId: request.leadId, terms: request.terms }, actor);
      if (!calculation) throw new Error("The CRM lead is unavailable.");
      const source = proposalSnapshotSchema.parse(calculation.source);
      const snapshot = createProposalSnapshot(source, request.presentation);
      return {
        summary: `Create proposal ${snapshot.projectNumber} for ${snapshot.clientName}`,
        fields: [
          { label: "Client", value: snapshot.clientName || "Not specified" },
          { label: "Proposal", value: `${snapshot.projectNumber} · ${snapshot.projectTitle}` },
          { label: "Contact", value: snapshot.contact },
          { label: "Address", value: snapshot.address },
          { label: "Introduction", value: snapshot.intro },
          { label: "Price", value: `${snapshot.gross} ${snapshot.currency}` },
          { label: "VAT", value: snapshot.vatRate === null ? "Not applied" : `${snapshot.vatRate}% · ${snapshot.vatAmount} ${snapshot.currency}` },
          { label: "Discount", value: `${snapshot.pricing?.discountAmount ?? "0"} ${snapshot.currency}` },
          { label: "Payment schedule", value: snapshot.rows.map((row) =>
            `${row.name}: ${row.gross} ${snapshot.currency}${row.note ? ` · ${row.note}` : ""}`).join("\n") },
          { label: "Revision", value: snapshot.revision.toString() },
          { label: "Design", value: resolveProposalDesignVariant(snapshot) },
          { label: "Show payment percentages", value: (snapshot.showPercentages ?? true) ? "Yes" : "No" },
          { label: "PDF", value: "Generated and stored privately in StudioFlow" },
        ],
        snapshot: { source },
      };
    },
    async execute(request, actor, context) {
      const approved = approvedProposalSnapshot.parse(context.snapshot);
      const source = approved.source;
      const snapshot = createProposalSnapshot(source, request.presentation);
      const { renderProposalPdf } = await import("@/lib/finance-proposal-pdf");
      const pdf = await renderProposalPdf(snapshot);
      const { data, error } = await (await createClient()).rpc("save_crm_lead_proposal_approved", {
        p_lead_id: request.leadId,
        p_source: source,
        p_snapshot: snapshot,
        p_pdf: Buffer.from(pdf).toString("base64"),
      });
      if (error || !data) return { status: error ? "failed" as const : "uncertain" as const };
      const proposalId = z.uuid().parse(data);
      return {
        status: "completed" as const,
        result: {
          proposalId,
          revision: snapshot.revision,
          status: "issued",
          summary: `${snapshot.projectNumber} · ${snapshot.gross} ${snapshot.currency}`,
          pdfHref: `/api/crm/leads/${request.leadId}/proposals?id=${proposalId}`,
          pdfResourceUri: proposalPdfResourceUri("crm", proposalId),
        },
      };
    },
});

export const crmActions = [...crmLeadActions, leadProposalAction];
