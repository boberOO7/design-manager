import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { defineDomainRead, type DomainActor } from "../domain-tools";
import { MCP_FINANCE_READ_SCOPE } from "../scopes";

const pageInput = z.strictObject({
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).max(10_000).default(0),
});

const admin = (actor: DomainActor) => actor.isAdmin;
const moneyText = (value: number | string | null) => value === null ? null : String(value);

const forecastMonthSchema = z.object({ month: z.iso.date(), remaining: z.string(), closing: z.string() });
const persistedForecastSchema = z.object({
  version: z.number().optional(),
  asOf: z.iso.date().optional(),
  from: z.iso.date().optional(),
  through: z.iso.date().optional(),
  cutover: z.iso.date().optional(),
  currency: z.string().optional(),
  scenario: z.enum(["confirmed", "planned"]).optional(),
  horizon: z.string().optional(),
  cashBase: z.string().optional(),
  cashIncomplete: z.boolean().optional(),
  months: z.array(forecastMonthSchema).optional(),
}).passthrough();

export function projectPersistedForecast(value: unknown) {
  const forecast = persistedForecastSchema.parse(value);
  return {
    version: forecast.version ?? null,
    asOf: forecast.asOf ?? null,
    from: forecast.from ?? null,
    through: forecast.through ?? null,
    cutover: forecast.cutover ?? null,
    currency: forecast.currency ?? null,
    scenario: forecast.scenario ?? null,
    horizon: forecast.horizon ?? null,
    cashBase: forecast.cashBase ?? null,
    cashIncomplete: forecast.cashIncomplete ?? null,
    months: forecast.months ?? [],
  };
}

export const financeReportReads = [
  defineDomainRead({
    name: "finance_budgets",
    title: "Finance budgets",
    description: "Read current studio budget amounts by month and category. Compensation and employer cost categories are excluded.",
    scope: MCP_FINANCE_READ_SCOPE,
    adminOnly: true,
    inputSchema: z.strictObject({ year: z.number().int().min(1900).max(9998) }),
    async execute(input, actor) {
      if (!admin(actor)) return null;
      const client = await createClient();
      const [settings, rows] = await Promise.all([
        client.from("finance_settings").select("base_currency,finalized_at").eq("studio_id", actor.studioId).maybeSingle(),
        client.from("finance_mcp_current_budget").select("id,year,category_id,category_name,direction,nature,revision,currency,months")
          .eq("studio_id", actor.studioId).eq("year", input.year).order("category_name").range(0, 999),
      ]);
      if (settings.error || rows.error) throw new Error("Finance budgets are unavailable.", { cause: settings.error ?? rows.error });
      return {
        year: input.year,
        currency: settings.data?.base_currency ?? null,
        setupFinalized: Boolean(settings.data?.finalized_at),
        budgets: (rows.data ?? []).map(row => ({
          id: row.id,
          revision: row.revision,
          category: { id: row.category_id, name: row.category_name, direction: row.direction, nature: row.nature },
          months: row.months?.map(String) ?? [],
        })),
      };
    },
  }),
  defineDomainRead({
    name: "finance_saved_forecasts",
    title: "Saved Finance forecasts",
    description: "Read persisted forecast snapshots with only cash totals and monthly projections. Forecast items, issues, and compensation details are omitted.",
    scope: MCP_FINANCE_READ_SCOPE,
    adminOnly: true,
    inputSchema: pageInput,
    async execute(input, actor) {
      if (!admin(actor)) return null;
      const client = await createClient();
      const page = await client.from("finance_mcp_saved_forecasts").select("id,name,created_at,forecast,capture_order")
        .eq("studio_id", actor.studioId).order("capture_order", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false }).range(input.offset, input.offset + input.limit - 1);
      if (page.error) throw new Error("Saved Finance forecasts are unavailable.", { cause: page.error });
      return {
        snapshots: (page.data ?? []).map(snapshot => {
          return {
            id: snapshot.id,
            name: snapshot.name,
            createdAt: snapshot.created_at,
            captureOrder: snapshot.capture_order,
            forecast: projectPersistedForecast(snapshot.forecast),
          };
        }),
        nextOffset: (page.data?.length ?? 0) === input.limit ? input.offset + input.limit : null,
      };
    },
  }),
  defineDomainRead({
    name: "finance_project_reports",
    title: "Project Finance reports",
    description: "Read canonical design agreement totals by project. Select a project to page its scheduled payment settlements.",
    scope: MCP_FINANCE_READ_SCOPE,
    adminOnly: true,
    inputSchema: pageInput.extend({
      projectId: z.uuid().optional(),
      paymentLimit: z.number().int().min(1).max(100).default(25),
      paymentOffset: z.number().int().min(0).max(10_000).default(0),
    }),
    async execute(input, actor) {
      if (!admin(actor)) return null;
      const client = await createClient();
      let projectQuery = client.from("projects").select("id,name,status").eq("studio_id", actor.studioId);
      if (input.projectId) projectQuery = projectQuery.eq("id", input.projectId);
      const projects = await projectQuery.order("name").order("id").range(input.offset, input.offset + input.limit);
      if (projects.error) throw new Error("Project Finance reports are unavailable.", { cause: projects.error });
      const projectPage = projects.data.slice(0, input.limit);
      const ids = projectPage.map(project => project.id);
      if (!ids.length) return { projects: [], nextOffset: null };
      const [totals, orders, payments] = await Promise.all([
        client.from("finance_mcp_project_totals").select("project_id,currency,contract_amount,scheduled_amount,collected_amount,closed_amount,outstanding_amount,planned_amount,unscheduled_amount,contract_net_amount,contract_vat_amount,contract_gross_amount,scheduled_net_amount,scheduled_vat_amount,collected_net_amount,collected_vat_amount")
          .eq("studio_id", actor.studioId).in("project_id", ids),
        client.from("finance_mcp_project_order_totals").select("project_id,order_id,currency,payment_count,has_payment_history,contract_amount,scheduled_amount,collected_amount,closed_amount,outstanding_amount,planned_amount,unscheduled_amount")
          .eq("studio_id", actor.studioId).in("project_id", ids),
        input.projectId ? client.from("finance_mcp_project_payments")
          .select("id,order_id,currency,amount,settled_amount,remaining_amount,outstanding_amount,due_date,expected_payment_date,payment_state")
          .eq("studio_id", actor.studioId).eq("project_id", input.projectId)
          .order("due_date", { ascending: true, nullsFirst: false }).order("id")
          .range(input.paymentOffset, input.paymentOffset + input.paymentLimit)
          : Promise.resolve(null),
      ]);
      const error = totals.error ?? orders.error ?? payments?.error;
      if (error) throw new Error("Project Finance reports are unavailable.", { cause: error });
      return {
        projects: projectPage.map(project => ({
          id: project.id,
          name: project.name,
          status: project.status,
          totals: (totals.data ?? []).filter(row => row.project_id === project.id).map(row => ({
            currency: row.currency,
            contract: moneyText(row.contract_amount), scheduled: moneyText(row.scheduled_amount),
            collected: moneyText(row.collected_amount), closed: moneyText(row.closed_amount),
            outstanding: moneyText(row.outstanding_amount), planned: moneyText(row.planned_amount),
            unscheduled: moneyText(row.unscheduled_amount), contractNet: moneyText(row.contract_net_amount),
            contractVat: moneyText(row.contract_vat_amount), contractGross: moneyText(row.contract_gross_amount),
            scheduledNet: moneyText(row.scheduled_net_amount), scheduledVat: moneyText(row.scheduled_vat_amount),
            collectedNet: moneyText(row.collected_net_amount), collectedVat: moneyText(row.collected_vat_amount),
          })),
          orders: (orders.data ?? []).filter(row => row.project_id === project.id).map(row => ({
            id: row.order_id, currency: row.currency, paymentCount: row.payment_count,
            hasPaymentHistory: row.has_payment_history, contract: moneyText(row.contract_amount),
            scheduled: moneyText(row.scheduled_amount), collected: moneyText(row.collected_amount),
            closed: moneyText(row.closed_amount), outstanding: moneyText(row.outstanding_amount),
            planned: moneyText(row.planned_amount), unscheduled: moneyText(row.unscheduled_amount),
          })),
          ...(payments?.data ? { payments: payments.data.slice(0, input.paymentLimit).map(row => ({
            id: row.id, orderId: row.order_id, currency: row.currency, amount: moneyText(row.amount),
            settled: moneyText(row.settled_amount), remaining: moneyText(row.remaining_amount),
            outstanding: moneyText(row.outstanding_amount), dueDate: row.due_date,
            expectedDate: row.expected_payment_date, state: row.payment_state,
          })),
          nextPaymentOffset: payments.data.length > input.paymentLimit ? input.paymentOffset + input.paymentLimit : null,
          } : {}),
        })),
        nextOffset: projects.data.length > input.limit ? input.offset + input.limit : null,
      };
    },
  }),
];
