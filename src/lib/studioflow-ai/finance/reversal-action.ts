import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { defineDomainAction, previewTextFields, type DomainActor, type DomainJson, type DomainPreview } from "../domain-tools";
import { MCP_FINANCE_WRITE_SCOPE } from "../scopes";

const requestSchema = z.strictObject({
  movementId: z.uuid(),
  reason: z.string().trim().min(1).max(2000),
});

const projectionSchema = z.strictObject({
  movement: z.strictObject({
    id: z.uuid(),
    kind: z.enum(["incoming", "outgoing", "transfer"]),
    date: z.iso.date(),
    nature: z.string(),
    category: z.string(),
    description: z.string(),
  }),
  legs: z.array(z.strictObject({
    role: z.string(),
    accountId: z.uuid(),
    accountName: z.string(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    amount: z.string(),
    reversalAmount: z.string(),
    reportingCurrency: z.string().regex(/^[A-Z]{3}$/),
    reportingAmount: z.string(),
    reversalReportingAmount: z.string(),
    fxRate: z.string(),
    fxSource: z.string(),
    fxEffectiveDate: z.iso.date(),
  })),
  allocations: z.array(z.strictObject({
    allocationId: z.uuid(),
    expectedItemId: z.uuid(),
    description: z.string(),
    projectId: z.uuid().nullable(),
    projectName: z.string().nullable(),
    obligationAmount: z.string(),
    paymentAmount: z.string(),
    releaseObligationAmount: z.string(),
    releasePaymentAmount: z.string(),
    obligationCurrency: z.string().regex(/^[A-Z]{3}$/),
    paymentCurrency: z.string().regex(/^[A-Z]{3}$/),
    settlementRate: z.string(),
    settlementSource: z.string(),
    settlementEffectiveDate: z.iso.date(),
  })),
  projectAttributions: z.array(z.strictObject({
    projectId: z.uuid(),
    projectName: z.string(),
    amount: z.string(),
    reversalAmount: z.string(),
    currency: z.string().regex(/^[A-Z]{3}$/),
  })),
});

type ReversalRequest = z.infer<typeof requestSchema>;

function assertFinanceAdmin(actor: DomainActor) {
  if (!actor.isAdmin) throw new Error("Finance access is limited to studio administrators.");
}

async function prepareReversal(request: ReversalRequest, actor: DomainActor): Promise<DomainPreview> {
  assertFinanceAdmin(actor);
  const { data, error } = await (await createClient()).rpc("get_finance_mcp_reversal_preview", {
    p_studio_id: actor.studioId,
    p_movement_id: request.movementId,
  }, { get: true });
  if (error || !data) throw new Error("The selected finance movement cannot be reversed safely.", { cause: error });
  const projection = projectionSchema.parse(data);
  if (projection.movement.id !== request.movementId) throw new Error("The selected finance movement changed.");
  const legs = projection.legs.map((leg) => [
    `${leg.role} · ${leg.accountName} [${leg.accountId}]`,
    `Cash ${leg.amount} ${leg.currency} · reversal ${leg.reversalAmount} ${leg.currency}`,
    `Reporting ${leg.reportingAmount} ${leg.reportingCurrency} · reversal ${leg.reversalReportingAmount} ${leg.reportingCurrency}`,
    `Exchange rate ${leg.fxRate} (${leg.fxSource}, ${leg.fxEffectiveDate})`,
  ].join("\n")).join("\n\n");
  const allocations = projection.allocations.map((allocation) => [
    `${allocation.description || "Expected payment"} [${allocation.expectedItemId}] · allocation ${allocation.allocationId}`,
    ...(allocation.projectId ? [`Project ${allocation.projectName ?? "Unnamed project"} [${allocation.projectId}]`] : []),
    `Applied ${allocation.obligationAmount} ${allocation.obligationCurrency} from ${allocation.paymentAmount} ${allocation.paymentCurrency}`,
    `Release ${allocation.releaseObligationAmount} ${allocation.obligationCurrency} and ${allocation.releasePaymentAmount} ${allocation.paymentCurrency}`,
    `Settlement rate ${allocation.settlementRate} (${allocation.settlementSource}, ${allocation.settlementEffectiveDate})`,
  ].join("\n")).join("\n\n");
  const projectAttributions = projection.projectAttributions.map((attribution) =>
    `${attribution.projectName} [${attribution.projectId}] · ${attribution.amount} ${attribution.currency} · reversal ${attribution.reversalAmount} ${attribution.currency}`,
  ).join("\n");
  const preview = {
    summary: "Reverse a finance movement",
    fields: [
      { label: "Original movement", value: `${projection.movement.id} · ${projection.movement.kind} · ${projection.movement.date} · ${projection.movement.description}` },
      { label: "Category", value: `${projection.movement.category} · ${projection.movement.nature}` },
      { label: "Reason", value: request.reason },
      { label: "Canonical reversal date", value: projection.movement.date },
      ...previewTextFields("Cash and reporting", legs),
      ...previewTextFields("Linked allocation releases", allocations || "None"),
      ...previewTextFields("Project cash attribution removed", projectAttributions || "None"),
      { label: "Effect", value: "The canonical reversal records opposite cash and reporting legs, releases the listed active allocations, and removes the listed project attribution from current reporting." },
    ],
    snapshot: {
      movementId: projection.movement.id,
      canonicalDate: projection.movement.date,
      reason: request.reason,
      projection,
    },
  };
  return preview;
}

async function executeReversal(request: ReversalRequest, _actor: DomainActor, _context: {
  intentId: string;
  origin: string;
  snapshot?: DomainJson;
}) {
  const { data, error } = await (await createClient()).rpc("record_mcp_finance_reversal");
  if (error || !data) return { status: error ? "failed" as const : "uncertain" as const };
  return { status: "completed" as const, result: { id: data, movementId: request.movementId } };
}

export const financeReversalAction = defineDomainAction({
  name: "reverse_finance_movement",
  title: "Reverse a finance movement",
  scope: MCP_FINANCE_WRITE_SCOPE,
  adminOnly: true,
  endpoint: "POST /rest/v1/rpc/record_mcp_finance_reversal",
  requestSchema,
  prepare: prepareReversal,
  execute: executeReversal,
});
