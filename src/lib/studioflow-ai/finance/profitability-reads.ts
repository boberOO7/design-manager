import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { summarizeManagementEntries } from "@/lib/finance-management";
import { defineDomainRead, type DomainActor } from "../domain-tools";
import { MCP_FINANCE_READ_SCOPE } from "../scopes";

const classifications = ["revenue", "direct_cost", "labor", "overhead"] as const;
const metricSchema = z.object({ amount: z.string(), missingFxCount: z.number().int().nonnegative() });
const categoryMapSchema = z.partialRecord(z.enum(classifications), metricSchema);
const rpcSchema = z.object({
  currency: z.string(),
  minorUnits: z.number().int().nonnegative(),
  from: z.iso.date(),
  through: z.iso.date(),
  pnl: z.object({
    categories: categoryMapSchema,
    coverageGaps: z.number().int().nonnegative(),
  }),
  projects: z.array(z.object({
    id: z.uuid(), name: z.string(), startsOn: z.iso.date().nullable(),
    categories: categoryMapSchema, coverageGaps: z.number().int().nonnegative(),
  })),
  unassignedLaborFxCount: z.number().int().nonnegative(),
  nextOffset: z.number().int().nullable(),
});

type CategoryMetrics = z.infer<typeof categoryMapSchema>;

export const profitabilityReadInputSchema = z.strictObject({
  from: z.iso.date(),
  through: z.iso.date(),
  projectId: z.uuid().optional(),
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).max(10_000).default(0),
}).refine(value => value.from <= value.through, { message: "The start date must be on or before the end date." })
  .refine(value => value.from.slice(8) === "01", { message: "The start date must be the first day of a month." })
  .refine(value => value.from.slice(0, 7) === value.through.slice(0, 7), { message: "Read one Finance month at a time." });

export function canonicalSummary(categories: CategoryMetrics, from: string, through: string, digits: number) {
  const rows = classifications.flatMap(classification => [
    { classification, recognized_on: from, display_amount: categories[classification]?.amount ?? "0" },
    ...(categories[classification]?.missingFxCount ? [{ classification, recognized_on: from, display_amount: null }] : []),
  ]);
  const summary = summarizeManagementEntries(rows, from, through, digits);
  return {
    categories: Object.fromEntries(classifications.map(classification => [classification, {
      amount: summary.totals[classification].known,
      missingFxCount: categories[classification]?.missingFxCount ?? 0,
    }])),
    knownResult: summary.knownResult,
    missingFxCount: classifications.reduce((count, classification) => count + (categories[classification]?.missingFxCount ?? 0), 0),
  };
}

export const financeProfitabilityReads = [
  defineDomainRead({
    name: "finance_recognized_profitability",
    title: "Finance P&L and project profitability",
    description: "Read recognized actual P&L and project results for one Finance month in studio reporting currency. Review and FX gaps apply to recorded actuals. Estimated or unresolved labor and final margin are unavailable in this report.",
    scope: MCP_FINANCE_READ_SCOPE,
    adminOnly: true,
    inputSchema: profitabilityReadInputSchema,
    async execute(input, actor: DomainActor) {
      if (!actor.isAdmin) return null;
      const client = await createClient();
      const response = await client.rpc("get_finance_mcp_profitability", {
        p_studio_id: actor.studioId,
        p_from: input.from,
        p_through: input.through,
        p_project_id: input.projectId,
        p_offset: input.offset,
        p_limit: input.limit,
      }, { get: true });
      if (response.error) throw new Error("Finance profitability is unavailable.", { cause: response.error });
      const report = rpcSchema.parse(response.data);
      const digits = report.minorUnits;
      const pnl = canonicalSummary(report.pnl.categories, report.from, report.through, digits);
      return {
        currency: report.currency,
        from: report.from,
        through: report.through,
        basis: "recognized_actuals",
        pnl: {
          ...pnl,
          coverageGaps: report.pnl.coverageGaps,
          hasReviewOrFxGaps: report.pnl.coverageGaps > 0 || pnl.missingFxCount > 0,
        },
        projects: report.projects.map(({ id, name, startsOn, categories, coverageGaps }) => {
          const project = canonicalSummary(categories, report.from, report.through, digits);
          return { id, name, startsOn, ...project, coverageGaps, hasReviewOrFxGaps: coverageGaps > 0 || project.missingFxCount > 0 };
        }),
        unassignedLaborFxCount: report.unassignedLaborFxCount,
        nextOffset: report.nextOffset,
      };
    },
  }),
];
