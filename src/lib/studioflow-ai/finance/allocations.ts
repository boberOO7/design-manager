import "server-only";

import { z } from "zod";
import { allocationInputSchema } from "@/lib/finance-planning";
import { createClient } from "@/lib/supabase/server";
import { defineDomainAction, defineDomainRead } from "../domain-tools";
import { readPage, readPageResult } from "../reads/shared";
import { MCP_FINANCE_READ_SCOPE, MCP_FINANCE_WRITE_SCOPE } from "../scopes";

export const financePaymentAvailability = defineDomainRead({
  name: "finance_payment_availability",
  title: "Find posted payments with an unallocated balance",
  description: "Page posted receipts and expenses that still have an amount available to apply to an expected item.",
  scope: MCP_FINANCE_READ_SCOPE,
  adminOnly: true,
  inputSchema: readPage.extend({
    direction: z.enum(["incoming", "outgoing"]).optional(),
    movementId: z.uuid().optional(),
    accountId: z.uuid().optional(),
  }),
  async execute({ direction, accountId, movementId, limit, offset }, actor) {
    let query = (await createClient()).from("finance_mcp_payment_availability")
      .select("id,account_name,direction,category,description,financial_date,currency,original_amount,allocated_amount,unapplied_amount")
      .eq("studio_id", actor.studioId).gt("unapplied_amount", 0);
    if (direction) query = query.eq("direction", direction);
    if (accountId) query = query.eq("account_id", accountId);
    if (movementId) query = query.eq("id", movementId);
    const { data, error } = await query.order("financial_date", { ascending: false }).order("id").range(offset, offset + limit);
    if (error) throw new Error("Payment availability is unavailable");
    return readPageResult(data.map((payment) => ({
      id: payment.id, account: payment.account_name, direction: payment.direction, category: payment.category,
      description: payment.description, date: payment.financial_date, currency: payment.currency,
      amount: String(payment.original_amount), allocated: String(payment.allocated_amount), unapplied: String(payment.unapplied_amount),
    })), { limit, offset });
  },
});

export const allocateFinancePayment = defineDomainAction({
  name: "allocate_finance_payment",
  title: "Apply a posted payment to an expected item",
  description: "Apply all or part of an existing receipt or expense to a compatible expected item in the same currency. Requires StudioFlow approval.",
  scope: MCP_FINANCE_WRITE_SCOPE,
  adminOnly: true,
  endpoint: "POST /rest/v1/rpc/allocate_mcp_finance_payment",
  requestSchema: allocationInputSchema.omit({ requestId: true }).strict(),
  async prepare({ movementId, itemId, amount }, actor) {
    const client = await createClient();
    const [payment, item] = await Promise.all([
      client.from("finance_mcp_payment_availability").select("account_name,direction,nature,description,financial_date,currency,unapplied_amount")
        .eq("id", movementId).eq("studio_id", actor.studioId).maybeSingle(),
      client.from("finance_mcp_expected_balances").select("direction,description,currency,category_id,due_date,remaining_amount,version,commitment")
        .eq("id", itemId).eq("studio_id", actor.studioId).maybeSingle(),
    ]);
    if (payment.error || item.error || !payment.data?.currency || !item.data?.category_id || item.data.version === null
      || !payment.data.account_name || payment.data.financial_date === null || payment.data.unapplied_amount === null
      || item.data.remaining_amount === null || item.data.commitment === "cancelled"
      || payment.data.currency !== item.data.currency || payment.data.direction !== item.data.direction) {
      throw new Error("The selected payment and expected item cannot be matched");
    }
    const { data: category, error } = await client.from("finance_categories").select("name,nature")
      .eq("id", item.data.category_id).eq("studio_id", actor.studioId).maybeSingle();
    const submitted = Number(amount);
    if (error || !category || category.nature !== payment.data.nature
      || submitted <= 0 || submitted > payment.data.unapplied_amount || submitted > item.data.remaining_amount) {
      throw new Error("The selected amount does not match the available payment and expected balance");
    }
    const currency = payment.data.currency;
    return {
      summary: "Apply an existing payment to an expected item",
      fields: [
        { label: "Amount", value: `${amount} ${currency}` },
        { label: "Posted payment", value: payment.data.description || movementId },
        { label: "Payment date", value: payment.data.financial_date },
        { label: "Account", value: payment.data.account_name },
        { label: "Expected item", value: item.data.description || itemId },
        { label: "Category", value: category.name },
        { label: "Due date", value: item.data.due_date ?? "Not set" },
        { label: "Remaining expected balance", value: `${(item.data.remaining_amount - submitted).toFixed(4)} ${currency}` },
        { label: "Remaining unapplied payment", value: `${(payment.data.unapplied_amount - submitted).toFixed(4)} ${currency}` },
      ],
      snapshot: {
        version: item.data.version, remaining: String(item.data.remaining_amount),
        unapplied: String(payment.data.unapplied_amount), account: payment.data.account_name, category: category.name,
      },
    };
  },
  async execute({ movementId, itemId }) {
    const { data, error } = await (await createClient()).rpc("allocate_mcp_finance_payment");
    if (error || !data) return { status: error ? "failed" : "uncertain" };
    return { status: "completed", result: { allocationId: data, movementId, itemId } };
  },
});
