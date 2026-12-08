import "server-only";

import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { financeOverviewSchema, type FinanceOverview } from "@/lib/finance-overview";
import { overviewCashMonths, overviewComparisonRange } from "@/lib/finance-overview-dashboard";
import { getActiveStudioAdmin } from "./active-studio-admin";
import { loadAllRows } from "./all-rows";

const actualSchema = z.array(financeOverviewSchema.shape.flows.element.omit({ month: true }).extend({
  financial_date: z.iso.date(),
  category_id: z.string().nullable(),
}));

export function financeDisplayActualsFrom(source: FinanceOverview) {
  return source.actualFrom < source.forecast.from ? source.actualFrom : source.forecast.from;
}

export function financeCashAnalysisActualsFrom(source: FinanceOverview) {
  const previous = overviewComparisonRange(source.period, source.actualFrom, source.forecast.asOf);
  return [overviewCashMonths(source.forecast.asOf)[0], previous.from].sort()[0];
}

export async function getFinanceOverviewActuals(from: string, through: string) {
  const admin = await getActiveStudioAdmin();
  if (!admin) return null;
  const client = await createClient();
  const { data, error } = await loadAllRows((first, last) => client.from("finance_planning_actuals")
    .select("financial_date,amount::text,category_id,direction,nature")
    .eq("studio_id", admin.studio_id).gte("financial_date", from).lte("financial_date", through)
    // Actuals include the primary effect or a transfer fee. Legacy movements can share posting order 0.
    .order("financial_date").order("posting_order").order("movement_id").range(first, last));
  if (error || !data) throw new Error("Unable to load Finance Overview actuals.", { cause: error });
  return actualSchema.parse(data);
}

export type FinanceOverviewActualsReader = (from: string) => ReturnType<typeof getFinanceOverviewActuals>;

export function shareFinanceOverviewActuals(source: FinanceOverview): FinanceOverviewActualsReader {
  const from = [financeDisplayActualsFrom(source), financeCashAnalysisActualsFrom(source)].sort()[0];
  const through = source.forecast.asOf;
  let shared: ReturnType<typeof getFinanceOverviewActuals> | undefined;

  return async requestedFrom => {
    if (requestedFrom < from) return getFinanceOverviewActuals(requestedFrom, through);
    shared ??= getFinanceOverviewActuals(from, through);
    if (requestedFrom === from) return shared;
    try {
      const rows = await shared;
      return rows?.filter(row => row.financial_date >= requestedFrom) ?? null;
    } catch {
      // A failed wider read should still let the narrower section load its own window.
      return getFinanceOverviewActuals(requestedFrom, through);
    }
  };
}
