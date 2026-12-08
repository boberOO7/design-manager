import { beforeEach, describe, expect, it, vi } from "vitest";
import { getFinanceOverviewProjectEconomics } from "./finance-overview-economics";

const mocks = vi.hoisted(() => ({ admin: vi.fn(), rpc: vi.fn(), client: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("./active-studio-admin", () => ({ getActiveStudioAdmin: mocks.admin }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("./finance", () => ({ getFinanceReportingFoundation: async () => ({ settings: { base_currency: "UAH" }, currencies: [{ code: "UAH", minor_units: 2 }] }) }));
vi.mock("./finance-display-currency", () => ({ getFinanceDisplayCurrency: async () => "UAH" }));

const studioId = "82000000-0000-4000-8000-000000000001";
const tracked = "82000000-0000-4000-8000-000000000002";
const completed = "82000000-0000-4000-8000-000000000003";
const date = "2026-12-08";

describe("Overview project economics read boundary", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.admin.mockResolvedValue({ studio_id: studioId });
    mocks.client.mockResolvedValue({ rpc: mocks.rpc });
  });

  it("stops before reading financial data when the user is not a studio admin", async () => {
    mocks.admin.mockResolvedValue(null);
    expect(await getFinanceOverviewProjectEconomics()).toBeNull();
    expect(mocks.client).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("reads only the scoped economics projection and builds active and completed summaries", async () => {
    mocks.rpc.mockResolvedValue({ data: {
      asOf: date, recognitionStart: null, entries: [], coverage: [],
      projects: [{ id: tracked, name: "New project", startsOn: date }, { id: completed, name: "Finished project", startsOn: date }],
      projectMetadata: [
        { id: tracked, status: "active", area: "100.00", completedAt: null, trackedMinutes: 90 },
        { id: completed, status: "archived", area: "200.00", completedAt: date, trackedMinutes: 60 },
      ],
      projectReporting: { estimates: [], contracts: [{ id: studioId, project_id: completed, stream: "design", mode: "design", currency: "UAH",
        net_amount: "1000.00", gross_amount: "1000.00", effective_from: date, order_status: "confirmed" }] },
      labor: { sources: [], pools: [], allocations: [] }, tripSources: [],
      historicalLabor: { asOf: date, reportingCurrency: "UAH", periods: [] },
    }, error: null });
    const result = await getFinanceOverviewProjectEconomics();
    expect(mocks.rpc.mock.calls).toEqual([["get_finance_project_economics", { p_studio_id: studioId }]]);
    expect(result?.projects).toMatchObject([
      { id: completed, completed: true, trackedMinutes: 60, contract: "1000.00", margin: null },
      { id: tracked, completed: false, trackedMinutes: 90, contract: null, margin: null },
    ]);
    expect(result?.scopes.active.counts.priced).toBe(0);
    expect(result?.scopes.completed).toMatchObject({ averageContract: "1000.00", contractPerArea: "5.00", counts: { completed: 1, priced: 1 } });
  });
});
