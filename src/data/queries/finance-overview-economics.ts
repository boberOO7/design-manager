import "server-only";
import { getFinanceProjectEconomicsReport } from "./finance-management";
import { buildOverviewProjectEconomics, summarizeOverviewProjectEconomics } from "@/lib/finance-overview-economics";

export async function getFinanceOverviewProjectEconomics() {
  const data = await getFinanceProjectEconomicsReport();
  if (!data) return null;
  const digits = data.currency.minor_units;
  const economics = buildOverviewProjectEconomics(data.projectProfitability, data.metadata, data.labor.automation?.internalProjectId ?? null, digits, {
    rows: data.projectRows, recorded: [], provisional: data.provisionalLabor, historical: data.historicalProjectLabor,
    pendingExpenses: data.provisional.filter(row => row.classification === "direct_cost"), recognitionStart: data.recognitionStart,
    laborConfigured: Boolean(data.labor.automation), today: data.today, coverage: data.coverage,
  });
  return { currency: data.currency, asOf: data.today, ...economics, scopes: {
    active: summarizeOverviewProjectEconomics(economics.projects.filter(project => project.status === "active"), digits),
    completed: summarizeOverviewProjectEconomics(economics.projects.filter(project => project.completed), digits),
  } };
}
