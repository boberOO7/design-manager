import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import {
  createProposalSnapshot, DEFAULT_PROPOSAL_DESIGN_VARIANT, proposalPresentationSchema, proposalSnapshotSchema,
} from "@/lib/finance-proposal";
import { defineDomainAction, defineDomainRead, type DomainActor } from "../domain-tools";
import { readPage, readPageResult } from "../reads/shared";
import { MCP_FINANCE_READ_SCOPE, MCP_FINANCE_WRITE_SCOPE } from "../scopes";
import { proposalPdfResourceUri } from "./proposal-resources";

const projectOrderInput = z.strictObject({
  projectId: z.uuid(),
  orderId: z.uuid().optional(),
});
const createProjectProposalInput = projectOrderInput.extend({
  presentation: proposalPresentationSchema.extend({
    designVariant: proposalPresentationSchema.shape.designVariant.default(DEFAULT_PROPOSAL_DESIGN_VARIANT),
  }),
});
const proposalFingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const draftOutput = z.object({ source: z.json(), fingerprint: proposalFingerprint });
const approvedSource = z.strictObject({ orderId: z.uuid(), fingerprint: proposalFingerprint });

function pdfHref(projectId: string, orderId: string, proposalId: string) {
  const query = new URLSearchParams({ orderId, id: proposalId });
  return `/api/projects/${projectId}/proposals?${query}`;
}

async function getDraft(input: z.infer<typeof projectOrderInput>, actor: DomainActor) {
  const { data, error } = await (await createClient()).rpc("get_mcp_project_proposal_source", {
    p_studio_id: actor.studioId,
    p_project_id: input.projectId,
    ...(input.orderId ? { p_order_id: input.orderId } : {}),
  }, { get: true });
  if (error) throw new Error("Project proposal source unavailable");
  const { source, fingerprint } = draftOutput.parse(data);
  const current = proposalSnapshotSchema.parse(source);
  if (current.schemaVersion !== 2) throw new Error("Current order proposal required");
  return { source, current, fingerprint };
}

export const projectProposalReads = [
  defineDomainRead({
    name: "project_proposals",
    title: "Project commercial proposals",
    description: "Page saved proposal revisions for a project or order. Read an authorized PDF with its StudioFlow proposal resource.",
    scope: MCP_FINANCE_READ_SCOPE,
    adminOnly: true,
    inputSchema: readPage.extend(projectOrderInput.shape),
    async execute({ projectId, orderId, limit, offset }, actor) {
      let query = (await createClient()).from("finance_project_proposals").select("id,order_id,revision,created_at,snapshot")
        .eq("studio_id", actor.studioId).eq("project_id", projectId);
      if (orderId) query = query.eq("order_id", orderId);
      const { data, error } = await query.order("created_at", { ascending: false }).order("id").range(offset, offset + limit);
      if (error) throw new Error("Project proposals unavailable");
      return readPageResult(data.map((row) => {
        const proposal = proposalSnapshotSchema.parse(row.snapshot);
        return {
          id: row.id, orderId: row.order_id, revision: row.revision, createdAt: row.created_at, title: proposal.projectTitle,
          currency: proposal.currency, gross: proposal.gross, status: "issued",
          pdfHref: pdfHref(projectId, row.order_id, row.id),
          pdfResourceUri: proposalPdfResourceUri("project", row.id),
        };
      }), { limit, offset });
    },
  }),
  defineDomainRead({
    name: "calculate_project_proposal",
    title: "Calculate a proposal for a project order",
    description: "Preview the canonical commercial order calculation and payment schedule without saving a proposal. An eligible StudioFlow order is required.",
    scope: MCP_FINANCE_READ_SCOPE,
    adminOnly: true,
    inputSchema: projectOrderInput,
    async execute(input, actor) {
      const { current } = await getDraft(input, actor);
      return {
        projectId: current.projectId, title: current.projectTitle, order: current.order, revision: current.revision,
        projectNumber: current.projectNumber, area: current.area, currency: current.currency, pricing: current.pricing,
        gross: current.gross, vatAmount: current.vatAmount,
        paymentSchedule: current.rows.map(({ id, name, gross, percentage }) => ({ id, name, gross, percentage })),
      };
    },
  }),
];

export const createProjectProposal = defineDomainAction({
  name: "create_project_proposal",
  title: "Save a commercial proposal for a project order",
  description: "Request a new immutable PDF revision from the approved StudioFlow order calculation.",
  scope: MCP_FINANCE_WRITE_SCOPE,
  adminOnly: true,
  endpoint: "POST /rest/v1/rpc/save_mcp_project_proposal",
  requestSchema: createProjectProposalInput,
  async prepare(input, actor) {
    const { current, fingerprint } = await getDraft(input, actor);
    if (input.presentation.stageNotes?.some(({ id }) => !current.rows.some((row) => row.id === id))) {
      throw new Error("One of the presentation notes does not match the order payment schedule");
    }
    const proposal = createProposalSnapshot(current, input.presentation);
    return {
      summary: `Save proposal ${proposal.projectNumber} for “${proposal.projectTitle}”`,
      fields: [
        { label: "Proposal", value: `${proposal.projectTitle} · Revision ${proposal.revision}` },
        { label: "Order", value: current.order.name },
        { label: "Client", value: proposal.clientName },
        { label: "Contact", value: proposal.contact },
        { label: "Address", value: proposal.address },
        { label: "Introduction", value: proposal.intro },
        { label: "Price", value: `${proposal.gross} ${proposal.currency}` },
        { label: "Discount", value: `${proposal.pricing?.discountAmount ?? "0"} ${proposal.currency}` },
        { label: "VAT", value: `${proposal.vatAmount} ${proposal.currency}` },
        { label: "Payment schedule", value: proposal.rows.map((row) =>
          `${row.name}: ${row.gross} ${proposal.currency}${row.note ? ` · ${row.note}` : ""}`).join("\n") },
        { label: "Design", value: input.presentation.designVariant },
        { label: "Show payment percentages", value: (input.presentation.showPercentages ?? true) ? "Yes" : "No" },
        { label: "Delivery", value: "Saved privately in StudioFlow. No message is sent." },
      ],
      snapshot: { orderId: current.order.id, fingerprint },
    };
  },
  async execute(input, actor, context) {
    const approved = approvedSource.parse(context.snapshot);
    const { source, current, fingerprint } = await getDraft({ projectId: input.projectId, orderId: approved.orderId }, actor);
    if (fingerprint !== approved.fingerprint) return { status: "failed" };
    const snapshot = createProposalSnapshot(current, input.presentation);
    const { renderProposalPdf } = await import("@/lib/finance-proposal-pdf");
    const pdf = await renderProposalPdf(snapshot);
    const { data, error } = await (await createClient()).rpc("save_mcp_project_proposal", {
      p_source: source, p_presentation: z.json().parse(input.presentation), p_pdf: pdf.toString("base64"),
    });
    if (error || !data) return { status: error ? "failed" : "uncertain" };
    return {
      status: "completed",
      result: {
        proposalId: data, status: "issued", revision: snapshot.revision,
        summary: `${snapshot.projectNumber} · ${snapshot.gross} ${snapshot.currency}`,
        pdfHref: pdfHref(input.projectId, approved.orderId, data),
        pdfResourceUri: proposalPdfResourceUri("project", data),
      },
    };
  },
});
