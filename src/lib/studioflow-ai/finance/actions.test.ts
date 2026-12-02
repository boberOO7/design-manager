import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), resolveFx: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@/lib/finance-fx", () => ({ defaultFinanceReportingSource: "nbu", resolveFinanceFx: mocks.resolveFx }));

import { financeActions } from "./actions";

const actor = { userId: "10000000-0000-4000-8000-000000000001", studioId: "10000000-0000-4000-8000-000000000002", isAdmin: true };
const request = {
  expectedItemId: "10000000-0000-4000-8000-000000000003",
  accountId: "10000000-0000-4000-8000-000000000004",
  date: "2026-09-02",
  amount: "100",
  categoryId: "10000000-0000-4000-8000-000000000005",
  description: "Client payment",
};

function clientFor(rows: Record<string, unknown>) {
  const calls = new Map<string, number>();
  return {
    from(table: string) {
      const call = calls.get(table) ?? 0;
      calls.set(table, call + 1);
      const row = rows[table];
      const value = Array.isArray(row) && table === "finance_categories" ? row[call] : row;
      const result = { data: value ?? null, error: null };
      const query = {
        select: () => query,
        eq: () => query,
        in: () => query,
        order: () => query,
        maybeSingle: async () => result,
        then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve),
      };
      return query;
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.createClient.mockResolvedValue(clientFor({
    finance_settings: { base_currency: "UAH", cutover_date: "2026-01-01", finalized_at: "2026-01-02T00:00:00Z" },
    finance_accounts: { id: request.accountId, name: "USD operating", currency: "USD", archived_at: null },
    finance_account_balances: { recorded_balance: "250.00", currency: "USD" },
    finance_categories: [
      { id: request.categoryId, name: "Client receipt", direction: "incoming", nature: "operating", default_key: null, archived_at: null },
      { id: "10000000-0000-4000-8000-000000000006", nature: "operating" },
    ],
    finance_mcp_expected_balances: {
      id: request.expectedItemId, amount: "100.00", remaining_amount: "60.25", settled_amount: "39.75",
      currency: "EUR", direction: "incoming", category_id: "10000000-0000-4000-8000-000000000006",
      description: "Design milestone", due_date: "2026-09-01", expected_payment_date: "2026-09-02",
      version: 3, commitment: "agreed", certainty: "fixed", is_established: true,
    },
    finance_currencies: [
      { code: "USD", minor_units: 2 },
      { code: "EUR", minor_units: 2 },
    ],
  }));
  mocks.resolveFx.mockImplementation(async (from: string, to: string, date: string, mode: string) =>
    from === "USD" && to === "EUR"
      ? { rate: "0.9", source: mode, effectiveDate: date }
      : { rate: "42", source: "nbu", effectiveDate: date });
});

describe("MCP expected payment settlement", () => {
  it("approves the canonical cross-currency applied amount and both dated FX quotes", async () => {
    const action = financeActions.find(({ name }) => name === "record_finance_expected_payment");
    expect(action).toBeDefined();
    if (!action) throw new Error("Finance settlement action is not registered.");

    const preview = await action.prepare({ ...request, settlementFxMode: "manual", settlementManualRate: "0.9" }, actor);

    expect(preview.snapshot).toMatchObject({
      accountCurrency: "USD",
      expectedCurrency: "EUR",
      appliedAmount: "60.25",
      settlementFx: { rate: "0.9", source: "manual", effectiveDate: request.date },
      fx: { rate: "42", source: "nbu", effectiveDate: request.date },
    });
    expect(preview.fields).toContainEqual({ label: "Payment", value: "100 USD" });
    expect(preview.fields).toContainEqual({ label: "Applied to expected payment", value: "60.25 EUR" });
    expect(preview.fields).toContainEqual({ label: "Settlement exchange rate", value: "0.9 (manual, 2026-09-02) · USD to EUR" });
    expect(preview.fields).toContainEqual({ label: "Exchange rate", value: "42 (nbu, 2026-09-02)" });
    expect(preview.fields).toContainEqual({ label: "Current account balance", value: "250.00 USD" });
    expect(preview.fields).toContainEqual({ label: "Account balance after payment", value: "350.0000 USD" });
    expect(mocks.resolveFx).toHaveBeenCalledWith("USD", "EUR", request.date, "manual", "0.9");
  });

  it("keeps same-currency explicit partial allocations compatible", async () => {
    mocks.createClient.mockResolvedValue(clientFor({
      finance_settings: { base_currency: "UAH", cutover_date: "2026-01-01", finalized_at: "2026-01-02T00:00:00Z" },
      finance_accounts: { id: request.accountId, name: "EUR operating", currency: "EUR", archived_at: null },
      finance_account_balances: { recorded_balance: "250.00", currency: "EUR" },
      finance_categories: [
        { id: request.categoryId, name: "Client receipt", direction: "incoming", nature: "operating", default_key: null, archived_at: null },
        { id: "10000000-0000-4000-8000-000000000006", nature: "operating" },
      ],
      finance_mcp_expected_balances: {
        id: request.expectedItemId, amount: "100.00", remaining_amount: "60.25", settled_amount: "39.75",
        currency: "EUR", direction: "incoming", category_id: "10000000-0000-4000-8000-000000000006",
        description: "Design milestone", due_date: "2026-09-01", expected_payment_date: "2026-09-02",
        version: 3, commitment: "agreed", certainty: "fixed", is_established: true,
      },
      finance_currencies: [{ code: "EUR", minor_units: 2 }],
    }));
    const action = financeActions.find(({ name }) => name === "record_finance_expected_payment");
    expect(action).toBeDefined();
    if (!action) throw new Error("Finance settlement action is not registered.");

    const establishedRequest = { ...request, allocationAmount: "50" };
    expect(action.normalize(establishedRequest)).toEqual(establishedRequest);
    const preview = await action.prepare(establishedRequest, actor);

    expect(preview.snapshot).toMatchObject({ accountCurrency: "EUR", expectedCurrency: "EUR" });
    expect(preview.snapshot).not.toHaveProperty("appliedAmount");
    expect(preview.snapshot).not.toHaveProperty("settlementFx");
    expect(preview.fields).toContainEqual({ label: "Applied to expected payment", value: "50 EUR" });
    expect(preview.fields).toContainEqual({ label: "Remaining after payment", value: "10.2500 EUR" });
    expect(preview.fields.some(({ label }) => label === "Settlement exchange rate")).toBe(false);
    expect(mocks.resolveFx).toHaveBeenCalledTimes(1);
    expect(mocks.resolveFx).toHaveBeenCalledWith("EUR", "UAH", request.date, "nbu", "");
  });

  it("rejects an explicitly supplied allocation that differs from the canonical converted amount", async () => {
    const action = financeActions.find(({ name }) => name === "record_finance_expected_payment");
    expect(action).toBeDefined();
    if (!action) throw new Error("Finance settlement action is not registered.");

    await expect(action.prepare({ ...request, allocationAmount: "50", settlementFxMode: "manual", settlementManualRate: "0.9" }, actor))
      .rejects.toThrow("does not match the canonical settlement amount");
  });
});

describe("MCP project payment cancellation", () => {
  it("previews project amount and allocation effects and requires explicit settled retention", async () => {
    const action = financeActions.find(({ name }) => name === "cancel_finance_project_expectation");
    expect(action?.scope).toBe("studioflow:finance:write");
    expect(action?.adminOnly).toBe(true);
    if (!action) throw new Error("Project cancellation action is not registered.");
    const item = {
      id: request.expectedItemId,
      version: 4,
      amount: "100.00",
      currency: "EUR",
      description: "Design milestone",
      remaining_amount: "60.25",
      settled_amount: "39.75",
      commitment: "agreed",
      project_id: "10000000-0000-4000-8000-000000000007",
    };
    mocks.createClient.mockResolvedValue(clientFor({
      finance_mcp_expected_balances: item,
      projects: { id: item.project_id, name: "House" },
    }));
    const input = {
      itemId: item.id, version: item.version, reason: "Client cancelled the project", retainSettlement: true,
    };
    const preview = await action.prepare(input, actor);
    expect(preview.fields).toContainEqual({ label: "Project", value: "House" });
    expect(preview.fields).toContainEqual({ label: "Already settled", value: "39.75 EUR" });
    expect(preview.fields).toContainEqual({ label: "Allocation handling", value: expect.stringContaining("released") });
    expect(preview.snapshot).toMatchObject({ version: 4, projectId: item.project_id, settledAmount: "39.75" });
    await expect(action.prepare({ ...input, retainSettlement: false }, actor))
      .rejects.toThrow("Explicitly confirm retaining");
  });
});
