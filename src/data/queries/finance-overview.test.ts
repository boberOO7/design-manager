import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "@/types/database.types";
import { getFinanceDisplayOverview, getFinanceOverview } from "./finance-overview";
import { getFinanceOverviewCashAnalysis } from "./finance-overview-dashboard";
import { getFinanceOverviewActuals, shareFinanceOverviewActuals } from "./finance-overview-actuals";
import { financeOverviewSchema, parseFinanceReportParams } from "@/lib/finance-overview";
const mocks = vi.hoisted(() => ({ client: vi.fn(), admin: vi.fn(), fx: vi.fn(), datedFx: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("./active-studio-admin", () => ({ getActiveStudioAdmin: mocks.admin }));
vi.mock("@/lib/finance-fx", () => ({ resolveFinanceFx: mocks.fx, resolveFinanceFxDates: mocks.datedFx }));
const today = "2026-09-20";
const fxContext = { asOf: today, currency: "UAH", requiredCurrencies: ["USD"] };
const report = {
  forecast: { version: 1, asOf: today, from: "2026-09-01", through: "2027-02-28", cutover: "2026-01-01", currency: "UAH", scenario: "confirmed", horizon: "6", fx: [], cashBase: "0", cashIncomplete: false, comparisons: [], months: [], items: [], issues: [] },
  period: "3", actualFrom: "2026-07-01", upcomingThrough: "2026-10-20", historyIncomplete: false, history: [], projection: [], lowPoint: { date: today, amount: "0" }, flows: [], netFlow: "0", accounts: [], receivables: [], receivableTotal: "0", receivablesIncomplete: true, outgoingTotal: "0", outgoingIncomplete: false, categories: [], requiredCurrencies: ["USD"],
};
describe("Overview application boundary", () => {
  beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, "warn").mockImplementation(() => {}); mocks.admin.mockResolvedValue({ studio_id: "studio" }); mocks.fx.mockResolvedValue({ rate: "40", source: "nbu", effectiveDate: today }); });
  afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
  it("denies non-admins before touching the database or rates", async () => {
    mocks.admin.mockResolvedValue(null);
    expect(await getFinanceOverview(parseFinanceReportParams({}, today))).toBeNull();
    expect(mocks.client).not.toHaveBeenCalled(); expect(mocks.fx).not.toHaveBeenCalled();
  });
  it("awaits preparation and FX before the read-only report, without another maintenance RPC", async () => {
    let finishPreparation: () => void = () => {};
    let finishFx: () => void = () => {};
    const prepared = new Promise<void>(resolve => { finishPreparation = resolve; });
    const ratesReady = new Promise<void>(resolve => { finishFx = resolve; });
    const paths: string[] = [];
    mocks.fx.mockImplementationOnce(async () => {
      await ratesReady;
      return { rate: "40", source: "nbu", effectiveDate: today };
    });
    mocks.client.mockResolvedValue(createClient<Database>("http://127.0.0.1:54321", "test", { auth: { persistSession: false }, global: { fetch: async input => {
      const path = new URL(String(input)).pathname; paths.push(path);
      if (path.endsWith("prepare_finance_overview_fx_context")) { await prepared; return Response.json(fxContext); }
      return Response.json(report);
    } } }));
    const pending = getFinanceOverview(parseFinanceReportParams({}, today));
    await vi.waitFor(() => expect(paths).toEqual(["/rest/v1/rpc/prepare_finance_overview_fx_context"]));
    expect(mocks.fx).not.toHaveBeenCalled();
    finishPreparation();
    await vi.waitFor(() => expect(mocks.fx).toHaveBeenCalledOnce());
    expect(paths).toHaveLength(1);
    finishFx();
    expect(await pending).toEqual(report);
    expect(paths).toEqual(["/rest/v1/rpc/prepare_finance_overview_fx_context", "/rest/v1/rpc/get_finance_overview_after_refresh"]);
  });
  it.each(["empty", "foreign-base"])("runs the full report once without automatic FX for %s context", async mode => {
    const context = mode === "empty" ? { ...fxContext, requiredCurrencies: [] } : { ...fxContext, currency: "USD", requiredCurrencies: ["EUR"] };
    const paths: string[] = [];
    const bodies: unknown[] = [];
    mocks.client.mockResolvedValue(createClient<Database>("http://127.0.0.1:54321", "test", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
      const path = new URL(String(input)).pathname; paths.push(path);
      bodies.push(typeof init?.body === "string" ? JSON.parse(init.body) : null);
      return Response.json(path.endsWith("prepare_finance_overview_fx_context") ? context : report);
    } } }));
    expect(await getFinanceOverview(parseFinanceReportParams({}, today))).toEqual(report);
    expect(paths.filter(path => path.endsWith("/get_finance_overview_after_refresh"))).toHaveLength(1);
    expect(bodies[1]).toMatchObject({ p_fx: [] });
    expect(mocks.fx).not.toHaveBeenCalled();
  });
  it.each([undefined, 2])("fetches reporting actuals separately from cash effects with currency precision %s", async minorUnits => {
    const urls: URL[] = [];
    mocks.datedFx.mockResolvedValue(new Map([["2026-09-10", "0.025"], ["2026-09-20", "0.02"]]));
    mocks.fx.mockResolvedValue({ rate: "0.03" });
    mocks.client.mockResolvedValue(createClient<Database>("http://127.0.0.1:54321", "test", { auth: { persistSession: false }, global: { fetch: async (input) => {
      const url = new URL(String(input)); urls.push(url);
      const body = url.pathname.endsWith("finance_currencies") ? { minor_units: 2 }
        : url.pathname.endsWith("finance_accounts") ? []
        : url.pathname.endsWith("finance_planning_actuals") ? [
          { financial_date: "2026-09-10", amount: "400.00", category_id: null, direction: "incoming", nature: "operating" },
          { financial_date: "2026-09-20", amount: "200.00", category_id: null, direction: "incoming", nature: "operating" },
        ] : [{ financial_date: "2026-09-20", reporting_amount: "200.00" }];
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    } } }));
    const data = { ...report, forecast: { ...report.forecast, cutover: "2026-09-15", cashBase: "200.00" },
      history: [{ date: "2026-09-10", amount: null }, { date: today, amount: "200.00" }],
      flows: [{ month: "2026-09-01", nature: "operating", direction: "incoming", amount: "600.00" }] };
    const result = await getFinanceDisplayOverview(financeOverviewSchema.parse(data), "USD", { minorUnits });
    expect(urls.filter(url => url.pathname.endsWith("finance_currencies"))).toHaveLength(minorUnits === undefined ? 1 : 0);
    expect(urls.find(url => url.pathname.endsWith("finance_planning_actuals"))?.searchParams.getAll("financial_date")).toEqual(["gte.2026-07-01", "lte.2026-09-20"]);
    expect(urls.find(url => url.pathname.endsWith("finance_cash_effects"))?.searchParams.getAll("financial_date")).toEqual(["gte.2026-09-15", "lte.2026-09-20"]);
    expect(result?.netFlow).toBe("14.00");
    expect(result?.forecast.cashBase).toBe("6.00");
    expect(result?.history.map(point => point.amount)).toEqual([null, "4.00"]);
  });

  it.each([false, true])("shares actuals without discarding the narrower section if the wider read fails (%s)", async failMonthlyRead => {
    const bounds: string[][] = [];
    const current = { financial_date: "2026-09-10", amount: "400.00", category_id: null, direction: "incoming", nature: "operating" };
    const older = { ...current, financial_date: "2026-06-01", amount: "200.00" };
    mocks.fx.mockResolvedValue({ rate: "0.03" });
    mocks.datedFx.mockResolvedValue(new Map([[current.financial_date, "0.025"], [older.financial_date, "0.02"]]));
    mocks.client.mockResolvedValue(createClient<Database>("http://127.0.0.1:54321", "test", { auth: { persistSession: false }, global: { fetch: async input => {
      const url = new URL(String(input));
      if (!url.pathname.endsWith("finance_planning_actuals")) return Response.json([]);
      const dates = url.searchParams.getAll("financial_date");
      bounds.push(dates);
      if (dates[0] === "gte.2026-07-01") return Response.json([current]);
      return failMonthlyRead ? Response.json({ message: "Wider read failed" }, { status: 400 }) : Response.json([older, current]);
    } } }));
    const source = financeOverviewSchema.parse({ ...report, flows: [{ month: "2026-09-01", direction: "incoming", nature: "operating", amount: current.amount }] });
    const readActuals = shareFinanceOverviewActuals(source);
    const [display, monthly] = await Promise.all([
      getFinanceDisplayOverview(source, "USD", { minorUnits: 2, readActuals }),
      getFinanceOverviewCashAnalysis(source, { code: "USD", minor_units: 2 }, readActuals).catch(() => null),
    ]);
    expect(display?.netFlow).toBe("10.00");
    expect(mocks.datedFx).toHaveBeenCalledWith("UAH", "USD", [current.financial_date]);
    expect(bounds).toEqual([
      ["gte.2025-10-01", "lte.2026-09-20"],
      ...(failMonthlyRead ? [["gte.2026-07-01", "lte.2026-09-20"]] : []),
    ]);
    if (failMonthlyRead) expect(monthly).toBeNull();
    else {
      expect(monthly?.months.at(-1)?.incoming).toBe("10.00");
      expect(monthly?.months.find(month => month.month === "2026-06-01")?.incoming).toBe("4.00");
    }
  });

  it("pages dated actuals with movement ID as the legacy posting order tie-breaker", async () => {
    const pages: URLSearchParams[] = [];
    const actuals = Array.from({ length: 1001 }, (_, index) => ({
      financial_date: today, direction: "incoming", nature: "operating", category_id: null, amount: String(index + 1),
    }));
    mocks.client.mockResolvedValue(createClient<Database>("http://127.0.0.1:54321", "test", { auth: { persistSession: false }, global: { fetch: async input => {
      const { searchParams } = new URL(String(input));
      pages.push(searchParams);
      const offset = Number(searchParams.get("offset"));
      return Response.json(actuals.slice(offset, offset + Number(searchParams.get("limit"))));
    } } }));

    expect(await getFinanceOverviewActuals(today, today)).toEqual(actuals);
    expect(pages.map(page => page.get("offset"))).toEqual(["0", "1000"]);
    expect(pages.every(page => page.get("order") === "financial_date.asc,posting_order.asc,movement_id.asc")).toBe(true);
  });
  for (const mode of ["nbu", "unavailable", "manual", "database-error", "invalid-report"]) it(`resolves full report scope using shared FX policy: ${mode}`, async () => {
    if (mode === "unavailable") mocks.fx.mockRejectedValue(new Error("unavailable"));
    const calls: unknown[] = [];
    mocks.client.mockResolvedValue(createClient<Database>("http://127.0.0.1:54321", "test", { auth: { persistSession: false }, global: { fetch: async (input, init) => {
      calls.push(typeof init?.body === "string" ? JSON.parse(init.body) : null);
      return new Response(JSON.stringify(mode === "database-error" ? { message: "denied" } : mode === "invalid-report" ? {} : String(input).endsWith("prepare_finance_overview_fx_context") ? fxContext : report), { status: mode === "database-error" ? 403 : 200, headers: { "Content-Type": "application/json" } });
    } } }));
    const context = parseFinanceReportParams(mode === "manual" ? { fx_USD: "41", horizon: "12", scenario: "planned", period: "year" } : {}, today);
    if (mode === "database-error" || mode === "invalid-report") { await expect(getFinanceOverview(context)).rejects.toThrow(); return; }
    expect((await getFinanceOverview(context))?.receivablesIncomplete).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ p_studio_id: "studio" });
    expect(calls[0]).not.toHaveProperty("p_fx");
    if (mode === "unavailable") expect(calls[1]).toMatchObject({ p_fx: [] });
    if (mode === "manual") {
      expect(mocks.fx).not.toHaveBeenCalled();
      expect(calls[1]).toEqual({ p_studio_id: "studio", p_horizon: "12", p_scenario: "planned", p_period: "year", p_fx: [{ currency: "USD", rate: "41", source: "manual", effectiveDate: today }] });
    } else expect(mocks.fx).toHaveBeenCalledWith("USD", "UAH", today, "nbu", "");
  });

  it.each(["initial", "valued"])("retries a gateway reset once during the %s RPC without repeating other work", async (phase) => {
    const bodies: unknown[] = [];
    const fetch = vi.fn(async (input: unknown, init?: RequestInit) => {
      bodies.push(typeof init?.body === "string" ? JSON.parse(init.body) : null);
      const failed = bodies.length === (phase === "initial" ? 1 : 2);
      return new Response(JSON.stringify(failed ? { message: "An invalid response was received from the upstream server" } : String(input).endsWith("prepare_finance_overview_fx_context") ? fxContext : report), { status: failed ? 502 : 200 });
    });
    mocks.client.mockResolvedValue(createClient<Database>("http://127.0.0.1:54321", "test", { auth: { persistSession: false }, global: { fetch } }));
    expect(await getFinanceOverview(parseFinanceReportParams({}, today))).toEqual(report);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(bodies[phase === "initial" ? 0 : 1]).toEqual(bodies[phase === "initial" ? 1 : 2]);
    expect(mocks.fx).toHaveBeenCalledOnce();
    expect(console.warn).toHaveBeenCalledWith("Finance Overview RPC failed.", expect.objectContaining({ status: 502, attempt: 1, durationMs: expect.any(Number) }));
  });

  it("waits for the upstream to recover after two consecutive gateway failures", async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async (input: unknown) => {
      const failed = fetch.mock.calls.length <= 2;
      return new Response(JSON.stringify(failed ? { message: "An invalid response was received from the upstream server" } : String(input).endsWith("prepare_finance_overview_fx_context") ? { ...fxContext, requiredCurrencies: [] } : report), { status: failed ? 502 : 200 });
    });
    mocks.client.mockResolvedValue(createClient<Database>("http://127.0.0.1:54321", "test", { auth: { persistSession: false }, global: { fetch } }));
    const result = getFinanceOverview(parseFinanceReportParams({}, today));
    await vi.advanceTimersByTimeAsync(499);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toMatchObject({ forecast: report.forecast });
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(mocks.fx).not.toHaveBeenCalled();
  });

  it("stops after four upstream failures and retains the original error", async () => {
    vi.useFakeTimers();
    const error = { message: "An invalid response was received from the upstream server" };
    const fetch = vi.fn(async () => new Response(JSON.stringify(error), { status: 502 }));
    mocks.client.mockResolvedValue(createClient<Database>("http://127.0.0.1:54321", "test", { auth: { persistSession: false }, global: { fetch } }));
    const result = expect(getFinanceOverview(parseFinanceReportParams({}, today))).rejects.toMatchObject({ cause: error });
    await vi.advanceTimersByTimeAsync(3500);
    await result;
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(mocks.fx).not.toHaveBeenCalled();
  });

  it.each([
    { status: 400, body: { code: "22023", message: "invalid period" } },
    { status: 403, body: { code: "42501", message: "permission denied" } },
    { status: 404, body: { code: "PGRST202", message: "function missing" } },
    { status: 500, body: { code: "42P01", message: "relation missing" } },
    { status: 503, body: { code: "57014", message: "statement timeout" } },
    { status: 200, body: {} },
  ])("does not retry deterministic database/schema/report errors: $status/$body", async ({ status, body }) => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    mocks.client.mockResolvedValue(createClient<Database>("http://127.0.0.1:54321", "test", { auth: { persistSession: false }, global: { fetch } }));
    await expect(getFinanceOverview(parseFinanceReportParams({}, today))).rejects.toThrow();
    expect(fetch).toHaveBeenCalledOnce();
    expect(mocks.fx).not.toHaveBeenCalled();
  });

  it.each(["ECONNRESET", "UND_ERR_HEADERS_OVERFLOW", "ABORT_ERR"])("only retries a recognized transient fetch failure: %s", async (code) => {
    const fetch = vi.fn(async (input: unknown) => {
      if (fetch.mock.calls.length === 1) {
        const cause = Object.assign(new Error(code), { code });
        if (code === "ABORT_ERR") throw Object.assign(new Error("aborted"), { name: "AbortError", code });
        throw new TypeError("fetch failed", { cause });
      }
      return new Response(JSON.stringify(String(input).endsWith("prepare_finance_overview_fx_context") ? { ...fxContext, requiredCurrencies: [] } : report));
    });
    mocks.client.mockResolvedValue(createClient<Database>("http://127.0.0.1:54321", "test", { auth: { persistSession: false }, global: { fetch } }));
    const result = getFinanceOverview(parseFinanceReportParams({}, today));
    if (code === "ECONNRESET") {
      expect(await result).toMatchObject({ forecast: report.forecast });
      expect(fetch).toHaveBeenCalledTimes(3);
    } else {
      await expect(result).rejects.toThrow();
      expect(fetch).toHaveBeenCalledOnce();
    }
  });
});
