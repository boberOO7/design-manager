import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import { financeReversalAction } from "./reversal-action";

const actor = { userId: "10000000-0000-4000-8000-000000000001", studioId: "10000000-0000-4000-8000-000000000002", isAdmin: true };
const movementId = "10000000-0000-4000-8000-000000000003";
const request = { movementId, reason: "Duplicate receipt" };
const projection = {
  movement: { id: movementId, kind: "incoming", date: "2026-09-02", nature: "operating", category: "Project payments", description: "Milestone receipt" },
  legs: [{ role: "primary", accountId: "10000000-0000-4000-8000-000000000004", accountName: "USD account", currency: "USD", amount: "100.00", reversalAmount: "-100.00", reportingCurrency: "UAH", reportingAmount: "4200.00", reversalReportingAmount: "-4200.00", fxRate: "42", fxSource: "manual", fxEffectiveDate: "2026-09-02" }],
  allocations: [{ allocationId: "10000000-0000-4000-8000-000000000005", expectedItemId: "10000000-0000-4000-8000-000000000006", description: "Design milestone", projectId: "10000000-0000-4000-8000-000000000007", projectName: "Studio project", obligationAmount: "90.00", paymentAmount: "100.00", releaseObligationAmount: "-90.00", releasePaymentAmount: "-100.00", obligationCurrency: "EUR", paymentCurrency: "USD", settlementRate: "0.9", settlementSource: "manual", settlementEffectiveDate: "2026-09-02" }],
  projectAttributions: [{ projectId: "10000000-0000-4000-8000-000000000007", projectName: "Studio project", amount: "80.00", reversalAmount: "-80.00", currency: "USD" }],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rpc.mockResolvedValue({ data: projection, error: null });
  mocks.createClient.mockResolvedValue({ rpc: mocks.rpc });
});

describe("MCP finance reversal approval", () => {
  it("previews canonical date, immutable cash legs, allocations, and project attribution", async () => {
    const preview = await financeReversalAction.prepare(request, actor);

    expect(mocks.rpc).toHaveBeenCalledWith("get_finance_mcp_reversal_preview", {
      p_studio_id: actor.studioId,
      p_movement_id: movementId,
    }, { get: true });
    expect(preview.snapshot).toEqual({ movementId, canonicalDate: "2026-09-02", reason: request.reason, projection });
    expect(preview.fields).toContainEqual({ label: "Canonical reversal date", value: "2026-09-02" });
    expect(preview.fields.find(({ label }) => label === "Cash and reporting")?.value).toContain("Cash 100.00 USD · reversal -100.00 USD");
    expect(preview.fields.find(({ label }) => label === "Linked allocation releases")?.value).toContain("100.00");
    expect(preview.fields.find(({ label }) => label === "Project cash attribution removed")?.value).toContain("Studio project");
  });

  it("calls only the claimed no-argument reversal wrapper", async () => {
    mocks.rpc.mockResolvedValue({ data: "10000000-0000-4000-8000-000000000099", error: null });
    const result = await financeReversalAction.execute(request, actor, { intentId: "10000000-0000-4000-8000-000000000098", origin: "http://localhost:3500" });

    expect(mocks.rpc).toHaveBeenCalledWith("record_mcp_finance_reversal");
    expect(result).toEqual({ status: "completed", result: { id: "10000000-0000-4000-8000-000000000099", movementId } });
  });
});
