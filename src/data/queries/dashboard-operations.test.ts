import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Database } from "@/types/database.types";
import { resolveFinanceFxDates } from "@/lib/finance-fx";
import { getDashboardOperations, getDashboardOperationalSignals, getDashboardFinanceSummary } from "./dashboard-operations";

const mocks = vi.hoisted(() => ({ client: vi.fn(), admin: vi.fn(), displayCurrency: vi.fn(), cache: new Map<unknown, Map<string, unknown>>() }));
vi.mock("server-only", () => ({}));
// Model one RSC request, including argument-keyed in-flight promises.
vi.mock("react", () => ({ cache: (fn: (...args: unknown[]) => unknown) => (...args: unknown[]) => {
  let values = mocks.cache.get(fn);
  if (!values) { values = new Map(); mocks.cache.set(fn, values); }
  const key = JSON.stringify(args);
  if (!values.has(key)) values.set(key, fn(...args));
  return values.get(key);
} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("./active-studio-admin", () => ({ getActiveStudioAdmin: mocks.admin }));
vi.mock("./crm", () => ({ getActiveCrmLeadCount: async () => 3 }));
vi.mock("./finance-display-currency", () => ({ getFinanceDisplayCurrency: mocks.displayCurrency }));
vi.mock("@/lib/finance-fx", () => ({
  resolveFinanceFx: async () => ({ rate: "0.025", source: "nbu", effectiveDate: "2026-10-03" }),
  resolveFinanceFxDates: vi.fn(async (_from: string, _to: string, dates: string[]) =>
    new Map(dates.map(date => [date, date === "2026-10-02" ? "0.030" : "0.025"]))),
}));

const today = "2026-10-03";
const now = new Date(`${today}T10:00:00Z`);
const report = {
  forecast: { version: 1, asOf: today, from: "2026-10-01", through: "2026-12-31", cutover: "2026-01-01", currency: "UAH", scenario: "confirmed", horizon: "3", fx: [], cashBase: "0", cashIncomplete: false, comparisons: [], months: [], items: [], issues: [] },
  period: "month", actualFrom: "2026-10-01", upcomingThrough: "2026-11-02", historyIncomplete: false, history: [], projection: [], lowPoint: { date: today, amount: "0" }, flows: [{ month: "2026-10-01", nature: "operating", direction: "incoming", amount: "100.00" }], netFlow: "100.00", accounts: [], receivables: [], receivableTotal: "0", receivablesIncomplete: false, outgoingTotal: "0", outgoingIncomplete: false, categories: [], requiredCurrencies: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.cache.clear();
  mocks.displayCurrency.mockResolvedValue("UAH");
  mocks.admin.mockResolvedValue({ studio_id: "studio", authenticatedUserId: "admin" });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

function setup(mode: "success" | "reset" | "sql" | "invalid" | "settings" | "draft" | "vat" | "crm") {
  const fetch = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    const table = url.pathname.split("/").at(-1);
    const headers = new Headers({ "Content-Type": "application/json", "Content-Range": "0-0/1" });
    if (table === "get_finance_overview_after_refresh" && mode === "reset") return new Response(JSON.stringify({ message: "An invalid response was received from the upstream server" }), { status: 502, headers });
    if (table === "get_finance_overview_after_refresh" && mode === "sql") return new Response(JSON.stringify({ code: "42P01", message: "relation missing" }), { status: 500, headers });
    if ((table === "finance_settings" && mode === "settings") || (table === "finance_project_vat_actuals" && mode === "vat") || (table === "crm_leads" && mode === "crm")) return new Response(JSON.stringify({ code: "42501", message: "denied" }), { status: 403, headers });
    if (init?.method === "HEAD") return new Response(null, { headers });
    const body = table === "finance_settings" ? { finalized_at: mode === "draft" ? null : today }
      : table === "prepare_finance_overview_fx_context" ? { asOf: today, currency: "UAH", requiredCurrencies: [] }
      : table === "get_finance_overview_after_refresh" ? mode === "invalid" ? {} : report
      : table === "finance_currencies" ? { minor_units: 2 }
      : table === "finance_project_vat_actuals" ? [{ financial_date: today, vat_reporting_amount: "20.00" }]
      : table === "crm_leads" ? [{ id: "lead", client_name: "Client", next_contact_at: `${today}T09:00:00Z` }]
      : table === "office_assignments" ? [{ id: "assignment", title: "Office work", deadline: "2026-10-02", priority: "urgent", status: "in_progress", responsible_id: "admin" }]
      : table === "equipment" ? [{ id: "equipment", display_name: "PC", asset_tag: "PC-1", recurring_maintenance_enabled: true, next_maintenance_due_date: "2026-10-02", lifecycle_state: "active" }]
      : table === "submissions" ? [{ id: "submission", type: "request", status: "new" }]
      : [];
    return new Response(JSON.stringify(body), { headers });
  });
  mocks.client.mockResolvedValue(createClient<Database>("http://127.0.0.1:54321", "test", { auth: { persistSession: false }, global: { fetch } }));
  return fetch;
}

it.each(["reset", "sql", "invalid", "settings", "vat"] as const)("preserves non-finance dashboard data when Finance fails: %s", async (mode) => {
  const fetch = setup(mode);
  const result = await getDashboardOperations(today, now);
  expect(result).toMatchObject({
    finance: null,
    financeUnavailable: true,
    crm: { activeCount: 3, overdueCount: 1 },
    office: { overdueAssignmentCount: 1, myAssignments: [{ id: "assignment" }] },
    equipment: { overdueCount: 1 },
    submissions: { urgentCount: 1 },
  });
  const rpcCalls = fetch.mock.calls.filter(([input]) => String(input).endsWith("/get_finance_overview_after_refresh"));
  expect(rpcCalls).toHaveLength(mode === "reset" ? 4 : mode === "settings" ? 0 : 1);
  expect(console.error).toHaveBeenCalledWith("Dashboard Finance data is unavailable.", expect.any(Error));
});

it("retains successful Finance calculations and requests the overview only once when no FX is needed", async () => {
  const fetch = setup("success");
  const result = await getDashboardOperations(today, now);
  expect(result).toMatchObject({ financeUnavailable: false, finance: {
    overdueReceivableCount: 1, overdueObligationCount: 1, upcoming: [],
    month: { currency: "UAH", expectedInflow: "0.0000", profitAndLoss: "80.0000" },
  } });
  expect(fetch.mock.calls.filter(([input]) => String(input).endsWith("/get_finance_overview_after_refresh"))).toHaveLength(1);
  expect(fetch.mock.calls.some(([input]) => /finance_(accounts|cash_effects|currencies|planning_actuals)/.test(String(input)))).toBe(false);
  expect(console.error).not.toHaveBeenCalled();
});

it("distinguishes unfinished Finance setup from unavailable Finance", async () => {
  const fetch = setup("draft");
  expect(await getDashboardOperations(today, now)).toMatchObject({ finance: null, financeUnavailable: false });
  expect(fetch.mock.calls.some(([input]) => String(input).endsWith("/get_finance_overview_after_refresh"))).toBe(false);
  expect(console.error).not.toHaveBeenCalled();
});

it("keeps unrelated operational errors outside the Finance fallback", async () => {
  setup("crm");
  await expect(getDashboardOperations(today, now)).rejects.toThrow("Unable to load Dashboard operational signals.");
  expect(console.error).not.toHaveBeenCalled();
});

it("does not request admin operations for an employee", async () => {
  mocks.admin.mockResolvedValue(null);
  expect(await getDashboardOperations(today, now)).toBeNull();
  expect(mocks.client).not.toHaveBeenCalled();
});

it("values the overview while overdue counters are still pending", async () => {
  const fetch = setup("success");
  const original = fetch.getMockImplementation();
  if (!original) throw new Error("Expected local fetch fixture");
  let release = () => {};
  const counts = new Promise<void>(resolve => { release = resolve; });
  fetch.mockImplementation(async (input, init) => {
    if (new URL(String(input)).pathname.endsWith("/finance_expected_balances")) await counts;
    return original(input, init);
  });
  const pending = getDashboardFinanceSummary();
  try {
    await vi.waitFor(() => expect(fetch.mock.calls.some(([input]) => String(input).endsWith("/get_finance_overview_after_refresh"))).toBe(true));
  } finally {
    release();
  }
  expect(await pending).toMatchObject({ financeUnavailable: false, finance: { overdueReceivableCount: 1 } });
});

it("starts Finance while unrelated CRM reads are still pending", async () => {
  const fetch = setup("success");
  const original = fetch.getMockImplementation();
  if (!original) throw new Error("Expected local fetch fixture");
  let release: () => void = () => {};
  const crmReady = new Promise<void>(resolve => { release = resolve; });
  fetch.mockImplementation(async (input, init) => {
    if (new URL(String(input)).pathname.endsWith("crm_leads")) await crmReady;
    return original(input, init);
  });
  const pending = getDashboardOperations(today, now);
  await vi.waitFor(() => expect(fetch.mock.calls.some(([input]) => String(input).endsWith("/get_finance_overview_after_refresh"))).toBe(true));
  release();
  expect(await pending).toMatchObject({ financeUnavailable: false, crm: { activeCount: 3 }, finance: { month: { profitAndLoss: "80.0000" } } });
});

it("loads monthly display rows alongside VAT and values both at their own dates in one batch", async () => {
  const fetch = setup("success");
  mocks.displayCurrency.mockResolvedValue("USD");
  const original = fetch.getMockImplementation();
  if (!original) throw new Error("Expected local fetch fixture");
  let release: () => void = () => {};
  const vatReady = new Promise<void>(resolve => { release = resolve; });
  fetch.mockImplementation(async (input, init) => {
    if (new URL(String(input)).pathname.endsWith("finance_project_vat_actuals")) {
      await vatReady;
      return Response.json([{ financial_date: "2026-10-02", vat_reporting_amount: "20.00" }]);
    }
    if (new URL(String(input)).pathname.endsWith("finance_planning_actuals")) return Response.json([
      { financial_date: today, amount: "100.00", category_id: null, direction: "incoming", nature: "operating" },
    ]);
    return original(input, init);
  });
  const pending = getDashboardOperations(today, now);
  const callsTo = (table: string) => fetch.mock.calls.filter(([input]) => new URL(String(input)).pathname.endsWith(`/${table}`));
  await vi.waitFor(() => expect(callsTo("finance_planning_actuals")).toHaveLength(1));
  expect(callsTo("finance_project_vat_actuals")).toHaveLength(1);
  expect(callsTo("finance_cash_effects")).toHaveLength(0);
  expect(callsTo("finance_accounts")).toHaveLength(0);
  expect(new URL(String(callsTo("finance_planning_actuals")[0][0])).searchParams.getAll("financial_date")).toEqual(["gte.2026-10-01", "lte.2026-10-03"]);
  expect(callsTo("finance_currencies")).toHaveLength(1);
  expect(callsTo("get_finance_overview_after_refresh")).toHaveLength(1);
  release();
  expect(await pending).toMatchObject({ financeUnavailable: false, finance: {
    month: { currency: "USD", expectedInflow: "0.0000", profitAndLoss: "1.9000" },
  } });
  expect(resolveFinanceFxDates).toHaveBeenCalledExactlyOnceWith("UAH", "USD", expect.arrayContaining([today, "2026-10-02"]));
  expect(callsTo("finance_currencies")).toHaveLength(1);
  expect(console.error).not.toHaveBeenCalled();
});

it("delivers operational signals while Finance waits, and shares each source in the request", async () => {
  const fetch = setup("success");
  const original = fetch.getMockImplementation();
  if (!original) throw new Error("Expected local fetch fixture");
  let release: () => void = () => {};
  const financeReady = new Promise<void>(resolve => { release = resolve; });
  fetch.mockImplementation(async (input, init) => {
    if (new URL(String(input)).pathname.endsWith("finance_settings")) await financeReady;
    return original(input, init);
  });
  const finance = getDashboardFinanceSummary();
  const signals = getDashboardOperationalSignals(today, now);
  expect(getDashboardFinanceSummary()).toBe(finance);
  expect(getDashboardOperationalSignals(today, now)).toBe(signals);
  expect(await signals).toMatchObject({ crm: { activeCount: 3 }, office: { overdueAssignmentCount: 1 } });
  expect(fetch.mock.calls.filter(([input]) => String(input).endsWith("/get_finance_overview_after_refresh"))).toHaveLength(0);
  release();
  expect(await finance).toMatchObject({ financeUnavailable: false, finance: { month: { profitAndLoss: "80.0000" } } });
  expect(fetch.mock.calls.filter(([input]) => String(input).endsWith("/get_finance_overview_after_refresh"))).toHaveLength(1);
});
