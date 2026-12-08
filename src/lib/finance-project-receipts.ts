import { z } from "zod";
import { financeAmountText, financeAmountUnits, type FinanceCurrency } from "./finance";
import { fullFinanceSettlementAmount, indicativeFinanceConversion } from "./finance-fx-preview";
import { financeRateSchema } from "./finance-movements";

export type ProjectReceiptAllocationOptions = {
  sources: { id: string; description: string; date: string; currency: string; available: string }[];
  targets: { id: string; description: string; orderName: string | null; currency: string; remaining: string; version: number; date: string | null }[];
};

const amount = z.string().trim().regex(/^\d{1,10}(?:[.,]\d{1,4})?$/).transform(value => value.replace(",", "."));
const draftSchema = z.object({
  movementId: z.uuid(), itemId: z.uuid(), amount, manualRate: financeRateSchema.optional(),
});
export type ProjectReceiptDraft = z.input<typeof draftSchema>;
export const projectReceiptPreviewSchema = z.object({
  targetIds: z.array(z.uuid()).min(1),
  drafts: z.array(draftSchema).min(1).optional(),
});
export const receiptAllocationRowSchema = draftSchema.omit({ manualRate: true }).extend({
  sourceRemaining: amount, itemRemaining: amount, itemVersion: z.number().int().positive(),
  paymentAmount: amount,
  fx: z.object({ source: z.enum(["identity", "nbu", "manual"]), rate: financeRateSchema, effectiveDate: z.iso.date() }),
  sourceAfter: amount, itemAfter: amount,
});
export type ProjectReceiptAllocationRow = z.output<typeof receiptAllocationRowSchema>;
type ReceiptFx = ProjectReceiptAllocationRow["fx"];

export async function prepareProjectReceiptAllocation(
  options: ProjectReceiptAllocationOptions,
  input: z.output<typeof projectReceiptPreviewSchema>,
  currencies: Pick<FinanceCurrency, "code" | "minor_units">[],
  quote: (source: ProjectReceiptAllocationOptions["sources"][number], target: string, manualRate?: string) => Promise<ReceiptFx>,
) {
  const selected = new Set(input.targetIds);
  const targets = new Map(options.targets.filter(target => selected.has(target.id)).map(target => [target.id, { ...target }]));
  if (targets.size !== selected.size || selected.size !== input.targetIds.length) throw new Error("stale");
  const sources = new Map(options.sources.map(source => [source.id, { ...source }]));
  const digits = new Map(currencies.map(currency => [currency.code, currency.minor_units]));
  const rows: ProjectReceiptAllocationRow[] = [];
  const quotes = new Map<string, ReceiptFx>();

  async function allocate(movementId: string, itemId: string, draft?: ProjectReceiptDraft) {
    const source = sources.get(movementId), target = targets.get(itemId);
    if (!source || !target) throw new Error("stale");
    const cashDigits = digits.get(source.currency), itemDigits = digits.get(target.currency);
    if (cashDigits === undefined || itemDigits === undefined) throw new Error("invalid");

    const cash = financeAmountUnits(source.available, cashDigits), remaining = financeAmountUnits(target.remaining, itemDigits);
    if (!draft && (cash <= BigInt(0) || remaining <= BigInt(0))) return;
    const key = `${source.id}:${target.currency}:${draft?.manualRate ?? ""}`;
    let fx = quotes.get(key);
    if (!fx) {
      fx = await quote(source, target.currency, draft?.manualRate);
      quotes.set(key, fx);
    }
    const sourceRemaining = financeAmountText(cash, cashDigits);
    const itemRemaining = financeAmountText(remaining, itemDigits);
    const converted = indicativeFinanceConversion(sourceRemaining, fx.rate, cashDigits, itemDigits);
    if (!converted) throw new Error("invalid");
    const budget = financeAmountUnits(converted, itemDigits);
    const allocation = draft ? financeAmountUnits(draft.amount, itemDigits) : budget < remaining ? budget : remaining;
    if (!draft && allocation <= BigInt(0)) return;
    if (allocation <= BigInt(0) || allocation > remaining || allocation > budget) throw new Error("invalid");
    const amount = financeAmountText(allocation, itemDigits);
    const needed = fullFinanceSettlementAmount(amount, fx.rate, cashDigits, itemDigits);
    if (needed === null) throw new Error("invalid");
    const neededUnits = financeAmountUnits(needed, cashDigits);
    const consumed = neededUnits < cash ? neededUnits : cash;
    const sourceAfter = financeAmountText(cash - consumed, cashDigits);
    const itemAfter = financeAmountText(remaining - allocation, itemDigits);
    rows.push({
      movementId, itemId, sourceRemaining, itemRemaining, itemVersion: target.version,
      amount, paymentAmount: financeAmountText(consumed, cashDigits), fx, sourceAfter, itemAfter,
    });
    source.available = sourceAfter;
    target.remaining = itemAfter;
  }

  if (input.drafts) {
    for (const draft of input.drafts) await allocate(draft.movementId, draft.itemId, draft);
  } else {
    // Target order follows the existing payment schedule. Receipts are consumed oldest first.
    const oldestFirst = [...sources.values()]
      .sort((left, right) => left.date.localeCompare(right.date) || left.id.localeCompare(right.id));
    for (const target of targets.values()) {
      for (const source of oldestFirst) await allocate(source.id, target.id);
    }
  }
  if (!rows.length) throw new Error("invalid");
  return rows;
}
