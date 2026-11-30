import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ calculate: vi.fn(), createClient: vi.fn(), renderPdf: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("./reads", () => ({ calculateLeadProposal: mocks.calculate }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/finance-proposal-pdf", () => ({ renderProposalPdf: mocks.renderPdf }));

import { createLeadProposalSource } from "@/lib/crm-proposal";
import { crmActions } from "./actions";
import { leadQuoteTerms, proposalLead, quoteContacts } from "@/lib/crm-proposal.test-fixtures";
import { createProposalSnapshot } from "@/lib/finance-proposal";

const actor = { userId: proposalLead.responsible_admin_id ?? proposalLead.studio_id, studioId: proposalLead.studio_id, isAdmin: true };
const source = createLeadProposalSource(proposalLead, leadQuoteTerms, { code: "EUR", minor_units: 2 }, quoteContacts, 1, "2026-11-30");
const presentation = {
  projectTitle: "Clinic interior",
  clientName: "Avery",
  contact: "avery@example.test",
  address: "Kyiv",
  intro: "Thank you for your request.",
  designVariant: "folded-plane" as const,
  showPercentages: false,
};
const request = { leadId: proposalLead.id, terms: leadQuoteTerms, presentation };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.calculate.mockResolvedValue({ source });
  mocks.renderPdf.mockResolvedValue(Buffer.from("%PDF-test"));
  mocks.createClient.mockResolvedValue({ rpc: vi.fn().mockResolvedValue({ data: "10000000-0000-4000-8000-000000000099", error: null }) });
});

describe("MCP commercial proposal action", () => {
  it("prepares a canonical calculation and human-readable approval preview", async () => {
    const action = crmActions.find(({ name }) => name === "create_lead_proposal");
    expect(action).toBeDefined();
    if (!action) throw new Error("Proposal action is not registered.");
    const preview = await action.prepare(request, actor);

    expect(action.name).toBe("create_lead_proposal");
    expect(action.endpoint).toBe("POST /rest/v1/rpc/save_crm_lead_proposal_approved");
    expect(mocks.calculate).toHaveBeenCalledWith({ leadId: proposalLead.id, terms: leadQuoteTerms }, actor);
    expect(preview.summary).toContain(source.projectNumber);
    expect(preview.fields).toContainEqual({ label: "Price", value: `${source.gross} EUR` });
    expect(preview.snapshot).toEqual({ source });
    expect(JSON.stringify(preview)).not.toContain("{\"schemaVersion\"");
  });

  it("renders the approved proposal and calls the guarded save RPC", async () => {
    const action = crmActions.find(({ name }) => name === "create_lead_proposal");
    expect(action).toBeDefined();
    if (!action) throw new Error("Proposal action is not registered.");
    const rpc = vi.fn().mockResolvedValue({ data: "10000000-0000-4000-8000-000000000099", error: null });
    mocks.createClient.mockResolvedValue({ rpc });
    const result = await action.execute(request, actor, {
      intentId: "10000000-0000-4000-8000-000000000098",
      origin: "http://localhost:3500",
      snapshot: { source },
    });

    const expectedSnapshot = createProposalSnapshot(source, presentation);
    expect(mocks.renderPdf).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith("save_crm_lead_proposal_approved", expect.objectContaining({
      p_lead_id: proposalLead.id,
      p_source: source,
      p_snapshot: expectedSnapshot,
      p_pdf: Buffer.from("%PDF-test").toString("base64"),
    }));
    expect(result).toMatchObject({ status: "completed", result: {
      proposalId: "10000000-0000-4000-8000-000000000099", revision: 1, status: "issued",
      pdfHref: `/api/crm/leads/${proposalLead.id}/proposals?id=10000000-0000-4000-8000-000000000099`,
    } });
  });
});
