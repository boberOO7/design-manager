import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { defineDomainRead, type DomainActor } from "../domain-tools";
import { MCP_FINANCE_READ_SCOPE } from "../scopes";

const pageInput = z.strictObject({
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).max(10_000).default(0),
});

const dateWindow = z.object({
  from: z.iso.date().optional(),
  through: z.iso.date().optional(),
}).refine((value) => !value.from || !value.through || value.from <= value.through, {
  message: "The start date must be on or before the end date.",
});

const movementsInput = pageInput.extend({
  from: z.iso.date().optional(),
  through: z.iso.date().optional(),
  direction: z.enum(["incoming", "outgoing"]).optional(),
  accountId: z.uuid().optional(),
}).refine((value) => !value.from || !value.through || value.from <= value.through, {
  message: "The start date must be on or before the end date.",
});

const expectedInput = pageInput.extend({
  direction: z.enum(["incoming", "outgoing"]).optional(),
  status: z.enum(["open", "settled", "cancelled"]).default("open"),
});

const actualsInput = dateWindow.safeExtend({
  from: z.iso.date(),
  through: z.iso.date(),
  groupBy: z.enum(["month", "category"]).default("month"),
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).max(10_000).default(0),
});

const actualsOutput = z.object({
  groups: z.array(z.object({
    month: z.iso.date(),
    direction: z.string(),
    nature: z.string(),
    category_id: z.uuid().nullable(),
    amount: z.string(),
    entry_count: z.number().int(),
  })),
  nextOffset: z.number().int().nullable(),
});

const privilegedActor = (actor: DomainActor) => actor.isAdmin;

export const financeReads = [
  defineDomainRead({
    name: "finance_balances",
    title: "Finance account balances",
    description: "Read account balances in their recorded currencies and the studio reporting currency. Finance access is limited to studio administrators.",
    scope: MCP_FINANCE_READ_SCOPE,
    adminOnly: true,
    inputSchema: z.strictObject({}),
    async execute(_input, actor) {
      if (!privilegedActor(actor)) return null;
      const client = await createClient();
      const [settings, accounts] = await Promise.all([
        client.from("finance_settings").select("base_currency,cutover_date,finalized_at").eq("studio_id", actor.studioId).maybeSingle(),
        client.from("finance_account_balances").select("id,name,currency,opening_balance,recorded_balance,ledger_entry_count,archived_at").eq("studio_id", actor.studioId).order("name").order("id"),
      ]);
      if (settings.error || accounts.error) throw new Error("Finance balances are unavailable.", { cause: settings.error ?? accounts.error });
      return {
        baseCurrency: settings.data?.base_currency ?? null,
        cutoverDate: settings.data?.cutover_date ?? null,
        setupFinalized: Boolean(settings.data?.finalized_at),
        accounts: (accounts.data ?? []).map((account) => ({
          id: account.id,
          name: account.name,
          currency: account.currency,
          openingBalance: String(account.opening_balance),
          recordedBalance: String(account.recorded_balance),
          ledgerEntryCount: account.ledger_entry_count,
          archived: account.archived_at !== null,
        })),
      };
    },
  }),
  defineDomainRead({
    name: "finance_movements",
    title: "Finance movements",
    description: "Page recorded incoming and outgoing movements by date and account. Individual payroll movements and compensation categories are excluded.",
    scope: MCP_FINANCE_READ_SCOPE,
    adminOnly: true,
    inputSchema: movementsInput,
    async execute(input, actor) {
      if (!privilegedActor(actor)) return null;
      const client = await createClient();
      let query = client.from("finance_mcp_movements")
        .select("id,financial_date,kind,nature,category,description,account_id,account_name,amount,currency,reporting_amount,reporting_currency,fx_rate,fx_source,fx_effective_date")
        .eq("studio_id", actor.studioId)
        .in("kind", input.direction ? [input.direction] : ["incoming", "outgoing"]);
      if (input.from) query = query.gte("financial_date", input.from);
      if (input.through) query = query.lte("financial_date", input.through);
      if (input.accountId) query = query.eq("account_id", input.accountId);
      const page = await query.order("financial_date", { ascending: false }).order("id", { ascending: false })
        .range(input.offset, input.offset + input.limit - 1);
      if (page.error) throw new Error("Finance movements are unavailable.", { cause: page.error });
      return {
        movements: (page.data ?? []).map((movement) => ({
          id: movement.id,
          date: movement.financial_date,
          kind: movement.kind,
          nature: movement.nature,
          category: movement.category,
          description: movement.description,
          account: { id: movement.account_id, name: movement.account_name },
          amount: String(movement.amount),
          currency: movement.currency,
          reportingAmount: String(movement.reporting_amount),
          reportingCurrency: movement.reporting_currency,
          fx: { rate: String(movement.fx_rate), source: movement.fx_source, effectiveDate: movement.fx_effective_date },
        })),
        nextOffset: (page.data?.length ?? 0) === input.limit ? input.offset + input.limit : null,
      };
    },
  }),
  defineDomainRead({
    name: "finance_expected_items",
    title: "Finance expected payments",
    description: "Page expected incoming and outgoing payments. Items linked to employee obligations and salary categories are excluded.",
    scope: MCP_FINANCE_READ_SCOPE,
    adminOnly: true,
    inputSchema: expectedInput,
    async execute(input, actor) {
      if (!privilegedActor(actor)) return null;
      const client = await createClient();
      let query = client.from("finance_mcp_expected_balances")
        .select("id,direction,amount,currency,category_id,description,due_date,expected_payment_date,commitment,certainty,is_established,remaining_amount,settled_amount,payment_state,due_state,version")
        .eq("studio_id", actor.studioId);
      if (input.direction) query = query.eq("direction", input.direction);
      if (input.status === "cancelled") query = query.eq("commitment", "cancelled");
      else if (input.status === "settled") query = query.eq("remaining_amount", 0).neq("commitment", "cancelled");
      else query = query.gt("remaining_amount", 0).neq("commitment", "cancelled");
      const page = await query.order("due_date", { ascending: true, nullsFirst: false }).order("id", { ascending: true })
        .range(input.offset, input.offset + input.limit - 1);
      if (page.error) throw new Error("Finance expected payments are unavailable.", { cause: page.error });
      return {
        items: (page.data ?? []).map((item) => ({
          id: item.id,
          direction: item.direction,
          amount: String(item.amount),
          currency: item.currency,
          description: item.description,
          dueDate: item.due_date,
          expectedDate: item.expected_payment_date,
          commitment: item.commitment,
          certainty: item.certainty,
          established: item.is_established,
          remainingAmount: String(item.remaining_amount),
          settledAmount: String(item.settled_amount),
          paymentState: item.payment_state,
          dueState: item.due_state,
          version: item.version,
        })),
        nextOffset: page.data.length === input.limit ? input.offset + input.limit : null,
      };
    },
  }),
  defineDomainRead({
    name: "finance_actuals",
    title: "Finance actuals",
    description: "Read canonical posted actual amounts for a bounded date range, grouped by month or expense and income category. Individual compensation categories are excluded.",
    scope: MCP_FINANCE_READ_SCOPE,
    adminOnly: true,
    inputSchema: actualsInput,
    async execute(input, actor) {
      if (!privilegedActor(actor)) return null;
      const client = await createClient();
      const [settings, actuals] = await Promise.all([
        client.from("finance_settings").select("base_currency").eq("studio_id", actor.studioId).maybeSingle(),
        client.rpc("get_finance_mcp_actuals", {
          p_studio_id: actor.studioId,
          p_from: input.from,
          p_through: input.through,
          p_group_by: input.groupBy,
          p_offset: input.offset,
          p_limit: input.limit,
        }, { get: true }),
      ]);
      if (settings.error || actuals.error) throw new Error("Finance actuals are unavailable.", { cause: settings.error ?? actuals.error });
      const report = actualsOutput.parse(actuals.data);
      return {
        currency: settings.data?.base_currency ?? null,
        from: input.from,
        through: input.through,
        groupBy: input.groupBy,
        groups: report.groups,
        nextOffset: report.nextOffset,
      };
    },
  }),
];
