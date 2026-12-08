import { expenseAutomationSchema } from "@/lib/finance-expenses";
import "server-only";
import { earningsReportSchema } from "@/lib/finance-earnings";
import { cache } from "react";
import { z } from "zod";
import { getActiveStudioAdmin } from "@/data/queries/active-studio-admin";
import { createClient } from "@/lib/supabase/server";
import { getKyivDateOnly } from "@/lib/validation/project";
import { FINANCE_OVERDUE_DB_FILTER } from "@/lib/finance-planning";
import { nextProjectPayment } from "@/lib/finance-project-view";
import { getFinanceMovementContexts } from "./finance-movement-context";
import type { Database } from "@/types/database.types";
import { sortFinanceAccounts } from "@/lib/finance";
import { emptyMovementFilters, type FinanceMovementFilters } from "@/lib/finance-movement-filters";
import type { MovementPresentationOptions } from "@/lib/finance-movement-context";
import { getFilteredMovementIds } from "./finance-movement-filters";

export type FinancePlanningPeriod = "month" | "30days" | "3months" | "6months" | "all";

function planningPeriodBounds(period:FinancePlanningPeriod,today:string) {
  if(period==="all") return null;
  const [year,month,day]=today.split("-").map(Number);
  const start=period==="30days"?new Date(Date.UTC(year,month-1,day)):new Date(Date.UTC(year,month-1,1));
  const end=period==="30days"?new Date(Date.UTC(year,month-1,day+29)):new Date(Date.UTC(year,month+(period==="month"?0:period==="3months"?2:5),0));
  return [start.toISOString().slice(0,10),end.toISOString().slice(0,10)] as const;
}

const getFinanceReportingContext = cache(async (studioId: string) => {
  const supabase = await createClient();
  const [settings, currencies] = await Promise.all([
    supabase.from("finance_settings").select("*").eq("studio_id", studioId).maybeSingle(),
    supabase.from("finance_currencies").select("*").order("code"),
  ]);
  const error = settings.error ?? currencies.error;
  if (error) throw new Error("Unable to load Finance.", { cause: error });
  return { settings: settings.data, currencies: currencies.data ?? [] };
});

export async function getFinanceReportingFoundation() {
  const admin = await getActiveStudioAdmin();
  return admin ? getFinanceReportingContext(admin.studio_id) : null;
}

export const getFinanceData = cache(async () => {
  const admin = await getActiveStudioAdmin();
  if (!admin) return null;
  const supabase = await createClient();
  const [context, accounts, balances, categories] = await Promise.all([
    getFinanceReportingContext(admin.studio_id),
    supabase.from("finance_accounts").select("id,studio_id,name,currency,account_type,opening_balance,archived_at,created_at,updated_at,created_by,opening_fx_effective_date,opening_fx_rate::text,opening_fx_source,opening_reporting_amount::text,opening_valued_at,opening_valued_by").eq("studio_id", admin.studio_id).order("created_at").order("id"),
    supabase.from("finance_account_balances").select("id,studio_id,name,currency,opening_balance,archived_at,recorded_balance::text,ledger_entry_count").eq("studio_id", admin.studio_id),
    supabase.from("finance_categories").select("*").eq("studio_id",admin.studio_id).order("created_at").order("name"),
  ]);
  const error = accounts.error ?? balances.error ?? categories.error;
  if (error) throw new Error("Unable to load Finance.", { cause: error });
  return { ...context, accounts: sortFinanceAccounts((accounts.data ?? []).map(account => ({ ...account,
    // PostgREST cast inference drops nullability; validate the nullable wire fields.
    opening_reporting_amount: z.string().nullable().parse(account.opening_reporting_amount),
    opening_fx_rate: z.string().nullable().parse(account.opening_fx_rate),
  }))), balances: balances.data ?? [], categories:categories.data??[] };
});

export async function getFinanceCategories() {
  const admin = await getActiveStudioAdmin();
  if (!admin) return null;
  const client = await createClient();
  const [settings, categories, scopes] = await Promise.all([
    client.from("finance_settings").select("studio_id").eq("studio_id", admin.studio_id).maybeSingle(),
    client.rpc("get_finance_category_management", { p_studio_id: admin.studio_id }),
    client.from("finance_categories").select("id,project_expense_enabled").eq("studio_id",admin.studio_id),
  ]);
  if (settings.error || categories.error || scopes.error) throw new Error("Unable to load Finance categories.", { cause: settings.error ?? categories.error ?? scopes.error });
  const scopeById=new Map((scopes.data??[]).map((category)=>[category.id,category.project_expense_enabled]));
  return { ready: Boolean(settings.data), categories: (categories.data??[]).map((category)=>({...category,project_expense_enabled:scopeById.get(category.id)??false})) };
}

const movementSelection = "*, entries:finance_movement_entries!finance_movement_entries_studio_id_movement_id_fkey(id,studio_id,movement_id,account_id,amount::text,currency,entry_role,reporting_currency,reporting_amount::text,fx_rate::text,fx_source,fx_effective_date)";

export async function getFinanceMovements(page: number, filters: FinanceMovementFilters = emptyMovementFilters, presentation?: MovementPresentationOptions) {
  const admin = await getActiveStudioAdmin();
  if (!admin) return null;
  const client = await createClient();
  const { ids, total } = await getFilteredMovementIds(client, admin.studio_id, page, filters, presentation);
  if (!ids.length) return { movements: [], total };
  const query = client.from("finance_movements").select(movementSelection)
    .eq("studio_id", admin.studio_id).order("financial_date", { ascending: false }).order("created_at", { ascending: false }).order("id", { ascending: false });
  const { data, error } = await query.in("id", ids);
  if (error) throw new Error("Unable to load Finance movements.", { cause: error });
  // Query reverse links explicitly: PostgREST cannot embed this composite self-reference.
  const movements = data ?? [];
  const [reversals, corrections, contexts] = await Promise.all([movements.length ? client.from("finance_movements")
    .select("related_movement_id").eq("studio_id", admin.studio_id).eq("kind", "reversal")
    .in("related_movement_id", movements.map((movement) => movement.id)) : null,
    movements.length ? client.from("finance_movement_corrections").select("original_movement_id,replacement_movement_id")
      .eq("studio_id", admin.studio_id).in("replacement_movement_id", movements.map((movement) => movement.id)) : null,
    getFinanceMovementContexts(client, admin.studio_id, movements.map(movement => movement.id))]);
  if (reversals?.error || corrections?.error) throw new Error("Unable to load Finance history.", { cause: reversals?.error ?? corrections?.error });
  const reversedIds = new Set(reversals?.data?.map((movement) => movement.related_movement_id));
  const predecessors = new Map(corrections?.data?.map((link) => [link.replacement_movement_id, link.original_movement_id]));
  return { movements: movements.map((movement) => ({ ...movement, context: contexts.get(movement.id) ?? [], reversed: reversedIds.has(movement.id), supersedesId: predecessors.get(movement.id) ?? null })), total };
}
export type FinanceMovementWithEntries = NonNullable<Awaited<ReturnType<typeof getFinanceMovements>>>["movements"][number];

export async function getFinanceMovementHistory(id: string) {
  const admin = await getActiveStudioAdmin();
  if (!admin || !z.uuid().safeParse(id).success) return [];
  const client = await createClient();
  const ids = await client.rpc("get_finance_movement_history_ids", { p_studio_id: admin.studio_id, p_movement_id: id });
  if (ids.error) throw new Error("Unable to load Finance correction history.", { cause: ids.error });
  if (!ids.data?.length) return [];
  const rows = await client.from("finance_movements").select(movementSelection).eq("studio_id", admin.studio_id)
    .in("id", ids.data).order("posting_order").order("created_at").order("id");
  if (rows.error) throw new Error("Unable to load Finance correction history.", { cause: rows.error });
  return rows.data ?? [];
}

export async function getFinanceExpectedItem(id:string) {
  const admin=await getActiveStudioAdmin();
  if(!admin) return null;
  const client=await createClient();
  const { data,error }=await client.from("finance_expected_balances").select("*").eq("studio_id",admin.studio_id).eq("id",id).maybeSingle();
  if(error) throw new Error("Unable to load expected item.",{ cause:error });
  if (!data) return null;
  const link = await client.from("finance_obligation_items").select("obligation:finance_obligations!finance_obligation_items_studio_id_obligation_id_fkey(terms:finance_schedule_terms!finance_obligations_studio_id_terms_id_schedule_id_fkey(account_id))")
    .eq("studio_id", admin.studio_id).eq("expected_item_id", id).maybeSingle();
  if (link.error) throw new Error("Unable to load expected receiving account.", { cause: link.error });
  return { ...data, defaultAccountId: link.data?.obligation.terms?.account_id ?? null };
}

export async function getFinanceExpectedReturnHref(id:string) {
  const admin=await getActiveStudioAdmin();
  if(!admin) return "/finance/expected";
  const client=await createClient();
  const { data,error }=await client.from("finance_project_items").select("project_id,stream").eq("studio_id",admin.studio_id).eq("expected_item_id",id).maybeSingle();
  if(error) throw new Error("Unable to load payment context.",{ cause:error });
  if (data) return `/projects/${data.project_id}?view=finance&workDirection=all&stream=${data.stream}&item=${id}`;
  const trip = await client.from("finance_trip_balances").select("trip_id").eq("studio_id",admin.studio_id).eq("expected_item_id",id).maybeSingle();
  if (trip.error) throw new Error("Unable to load trip payment context.",{cause:trip.error});
  if (trip.data) return `/finance/trips/${trip.data.trip_id}`;
  const entry = await client.from("finance_trip_entries").select("trip_id").eq("studio_id",admin.studio_id).eq("expected_item_id",id).maybeSingle();
  if (entry.error) throw new Error("Unable to load trip payment context.",{cause:entry.error});
  if (entry.data) return `/finance/trips/${entry.data.trip_id}`;
  return `/finance/expected?item=${id}`;
}

export async function getFinancePlanning(page:number,creditPage:number,filter:string,projectId?:string,stream="design",period:FinancePlanningPeriod="all",today=getKyivDateOnly(),itemId?:string,attention?:"overdue",status?:"overdue"|"cancelled",orderIds?:readonly string[]) {
  const admin=await getActiveStudioAdmin();
  if(!admin) return null;
  const client=await createClient();
  // The whole-project agreement schedule also surfaces independent other income.
  const streams = projectId && stream === "design" && !orderIds ? ["design", "other"] : [stream];
  const cancelledOnly = status === "cancelled" || filter === "cancelled";
  const hideCancelled = Boolean(projectId && stream !== "expenses" && !cancelledOnly);
  let query=projectId
    ? client.from("finance_project_expected_balances").select("*",{ count:"exact" }).eq("studio_id",admin.studio_id).eq("project_id",projectId).in("stream",streams)
    : client.from("finance_expected_balances").select("*",{ count:"exact" }).eq("studio_id",admin.studio_id);
  if(projectId && orderIds) query=query.in("order_id", [...orderIds]);
  if(filter==="receivables" || filter==="obligations") query=query.eq("direction",filter==="receivables" ? "incoming" : "outgoing").gt("outstanding_amount",0);
  if(filter==="incoming" || filter==="outgoing") query=query.eq("direction",filter);
  if(cancelledOnly) query=query.eq("commitment","cancelled");
  if(hideCancelled) query=query.neq("commitment","cancelled");
  if(attention==="overdue") query=query.or(FINANCE_OVERDUE_DB_FILTER);
  const bounds=planningPeriodBounds(period,today);
  if(bounds) query=query.or(`and(expected_payment_date.gte.${bounds[0]},expected_payment_date.lte.${bounds[1]}),and(expected_payment_date.is.null,due_date.gte.${bounds[0]},due_date.lte.${bounds[1]}),and(expected_payment_date.is.null,due_date.is.null),and(commitment.neq.cancelled,remaining_amount.gt.0,due_state.eq.overdue),and(commitment.neq.cancelled,remaining_amount.gt.0,payment_state.eq.partial)`);
  if(projectId && stream === "design") query=query.order("order_is_default",{ascending:false,nullsFirst:false}).order("order_created_at").order("order_id").order("schedule_position",{nullsFirst:false});
  const [items,payments,credits,selected]=await Promise.all([
    query.order("due_date",{ nullsFirst:false }).order("id").range((page-1)*50,page*50-1),
    client.from("finance_payment_availability").select("*").eq("studio_id",admin.studio_id).gt("unapplied_amount",0)
      .order("financial_date",{ ascending:false }).order("id").limit(1000),
    client.from("finance_actionable_unapplied").select("*",{ count:"exact" }).eq("studio_id",admin.studio_id)
      .order("financial_date",{ ascending:false }).order("id").range((creditPage-1)*50,creditPage*50-1),
    itemId ? (projectId
      ? client.from("finance_project_expected_balances").select("*").eq("studio_id",admin.studio_id).eq("project_id",projectId).in("stream",streams).eq("id",itemId).maybeSingle()
      : client.from("finance_expected_balances").select("*").eq("studio_id",admin.studio_id).eq("id",itemId).maybeSingle()) : Promise.resolve(null),
  ]);
  if(items.error || payments.error || credits.error || selected?.error) throw new Error("Unable to load Finance planning.",{ cause:items.error??payments.error??credits.error??selected?.error });
  const selectedItem = selected?.data && (!hideCancelled || selected.data.commitment !== "cancelled")
    && (!orderIds || ("order_id" in selected.data && typeof selected.data.order_id === "string" && orderIds.includes(selected.data.order_id))) ? selected.data : null;
  const visibleItems=selectedItem&&!items.data?.some((item)=>item.id===selectedItem.id)?[selectedItem,...(items.data??[])]:items.data??[];
  const ids=visibleItems.flatMap((item) => item.id ? [item.id] : []);
  const history=ids.length ? await client.from("finance_allocations").select("*, movement:finance_movements!finance_allocations_studio_id_movement_id_fkey(financial_date,category)")
    .eq("studio_id",admin.studio_id).in("expected_item_id",ids).order("created_at",{ ascending:false }).limit(500) : null;
  if(history?.error) throw new Error("Unable to load settlement history.",{ cause:history.error });
  const adjustments = projectId && ids.length ? await client.from("finance_settlement_adjustments").select("*")
    .eq("studio_id", admin.studio_id).in("expected_item_id", ids).order("created_at", { ascending: false }) : null;
  if (adjustments?.error) throw new Error("Unable to load remainder closure history.", { cause: adjustments.error });
  const movementIds=[...new Set((history?.data??[]).map((entry)=>entry.movement_id))];
  const cashEntries=projectId&&movementIds.length ? await client.from("finance_movement_entries")
    .select("movement_id,amount::text,currency,account_id").eq("studio_id",admin.studio_id)
    .eq("entry_role","primary").in("movement_id",movementIds) : null;
  if(cashEntries?.error) throw new Error("Unable to load settlement cash.",{cause:cashEntries.error});
  const cashByMovement=new Map((cashEntries?.data??[]).map((entry)=>[entry.movement_id,entry]));

  const links=ids.length ? await client.from("finance_project_items").select("*,project:projects!finance_project_items_project_id_studio_id_fkey(name)").eq("studio_id",admin.studio_id).in("expected_item_id",ids) : null;
  if(links?.error) throw new Error("Unable to load project payment context.",{ cause:links.error });
  const obligations=ids.length ? await client.from("finance_obligation_items").select("obligation_id,expected_item_id,component,obligation:finance_obligations!finance_obligation_items_studio_id_obligation_id_fkey(kind,employee_name,period_start,period_end,terms:finance_schedule_terms!finance_obligations_studio_id_terms_id_schedule_id_fkey(account_id))").eq("studio_id",admin.studio_id).in("expected_item_id",ids) : null;
  if(obligations?.error) throw new Error("Unable to load obligation context.",{ cause:obligations.error });
  const obligationIds=[...new Set(obligations?.data?.map((link)=>link.obligation_id)??[])];
  const payrollCosts=obligationIds.length ? await client.from("finance_payroll_unknown_costs").select("*").eq("studio_id",admin.studio_id).in("obligation_id",obligationIds) : null;
  if(payrollCosts?.error) throw new Error("Unable to load payroll cost completion.",{ cause:payrollCosts.error });
  const tripBalances = ids.length ? await client.from("finance_trip_balances").select("trip_id,expected_item_id").eq("studio_id",admin.studio_id).in("expected_item_id",ids) : null;
  const tripEntries = ids.length ? await client.from("finance_trip_entries").select("trip_id,expected_item_id,movement_id").eq("studio_id",admin.studio_id).in("expected_item_id",ids) : null;
  if (tripBalances?.error || tripEntries?.error) throw new Error("Unable to load trip context.",{cause:tripBalances?.error ?? tripEntries?.error});
  return { adjustments: adjustments?.data ?? [], tripLinks:[...(tripBalances?.data??[]).map(v=>({...v,cash:false})),...(tripEntries?.data??[]).map(v=>({...v,cash:Boolean(v.movement_id)}))],payrollCosts:payrollCosts?.data??[],obligations:obligations?.data??[],items:visibleItems,payments:payments.data??[],credits:credits.data??[],history:(history?.data??[]).map((entry)=>({...entry,cash:cashByMovement.get(entry.movement_id)??null})),links:links?.data??[],total:items.count??0,creditTotal:credits.count??0 };
}
export type FinancePlanningData=NonNullable<Awaited<ReturnType<typeof getFinancePlanning>>>;

export async function getFinanceProject(projectId:string,directionId?:string) {
  const admin=await getActiveStudioAdmin();
  if(!admin) return null;
  const client=await createClient();
  const nextQuery = () => client.from("finance_project_expected_balances").select("id,description,currency,remaining_amount::text,due_date,expected_payment_date,order_id,order_name").eq("studio_id",admin.studio_id).eq("project_id",projectId).eq("stream","design").eq("commitment","agreed").gt("remaining_amount",0)
    .order("order_is_default",{ascending:false,nullsFirst:false}).order("order_created_at").order("order_id").order("schedule_position",{nullsFirst:false}).order("due_date",{nullsFirst:false}).order("id");
  const [terms,history,totals,contractors,visits,nextItems,area,designHistory,orders,orderTotals,earnings,earningStages,directions,directionLinks,directionVersion]=await Promise.all([
    client.from("finance_project_current_terms").select("*").eq("studio_id",admin.studio_id).eq("project_id",projectId),
    client.from("finance_project_terms").select("*").eq("studio_id",admin.studio_id).eq("project_id",projectId).order("created_at",{ ascending:false }).order("id").range(0,999),
    client.from("finance_project_totals").select("studio_id,project_id,stream,currency,contract_amount::text,scheduled_amount::text,collected_amount::text,closed_amount::text,outstanding_amount::text,planned_amount::text,unscheduled_amount::text,contract_net_amount::text,contract_vat_amount::text,contract_gross_amount::text,scheduled_net_amount::text,scheduled_vat_amount::text,collected_net_amount::text,collected_vat_amount::text").eq("studio_id",admin.studio_id).eq("project_id",projectId),
    client.from("contractors").select("id,name,category:contractor_categories!inner(studio_id)").eq("category.studio_id",admin.studio_id).order("name").limit(1000),
    client.from("calendar_events").select("id,title,starts_at").eq("studio_id",admin.studio_id).eq("project_id",projectId).eq("event_type","site_visit").is("cancelled_at",null).order("starts_at",{ ascending:false }).limit(200),
    nextQuery().range(0,999),
    client.from("projects").select("total_area_m2").eq("studio_id",admin.studio_id).eq("id",projectId).single(),
    client.from("finance_project_items").select("expected_item_id").eq("studio_id",admin.studio_id).eq("project_id",projectId).eq("stream","design").limit(1),
    client.from("finance_project_orders").select("*").eq("studio_id",admin.studio_id).eq("project_id",projectId).order("is_default",{ascending:false}).order("created_at").order("id"),
    client.from("finance_project_order_totals").select("order_id,currency,payment_count,has_payment_history,scheduled_net_amount::text,scheduled_vat_amount::text,collected_net_amount::text,collected_vat_amount::text,contract_amount::text,contract_net_amount::text,contract_vat_amount::text,contract_gross_amount::text,scheduled_amount::text,collected_amount::text,closed_amount::text,outstanding_amount::text,planned_amount::text,unscheduled_amount::text").eq("studio_id",admin.studio_id).eq("project_id",projectId),
    client.rpc("get_finance_project_earnings", { p_studio_id: admin.studio_id, p_project_id: projectId }),
    client.from("project_task_stage_columns").select("stage,display_name,is_enabled,display_order,direction_id").eq("project_id",projectId).is("deleted_at",null).order("display_order"),
    client.from("project_work_directions").select("*").eq("project_id",projectId).order("display_order").order("id"),
    client.from("finance_order_work_directions").select("order_id,direction_id").eq("studio_id",admin.studio_id).eq("project_id",projectId),
    client.from("projects").select("stage_configuration_version").eq("id",projectId).single(),
  ]);
  const error=directions.error??directionLinks.error??directionVersion.error??earnings.error??earningStages.error??orders.error??orderTotals.error??terms.error??history.error??totals.error??contractors.error??visits.error??nextItems.error??area.error??designHistory.error;
  if(error) throw new Error("Unable to load Project Finance.",{ cause:error });
  // Historical visit defaults must not depend on a recent-revisions limit.
  const termHistory=history.data??[];
  for(let offset=1000;termHistory.length===offset;offset+=1000) {
    const page=await client.from("finance_project_terms").select("*").eq("studio_id",admin.studio_id).eq("project_id",projectId).order("created_at",{ ascending:false }).order("id").range(offset,offset+999);
    if(page.error) throw new Error("Unable to load Project Finance.",{ cause:page.error });
    termHistory.push(...page.data);
  }
  const planRevisions = await client.from("finance_project_plan_revisions").select("*").eq("studio_id",admin.studio_id).eq("project_id",projectId).in("terms_id",termHistory.filter(v=>v.stream==="design").map(v=>v.id));
  if(planRevisions.error) throw new Error("Unable to load pricing revisions.",{cause:planRevisions.error});
  const planQuery = () => client.from("finance_project_plan_items").select("id,order_id,version,amount::text,currency,description,due_date,expected_payment_date,has_settlement_history,client_note,schedule_percentage,settled_amount::text,net_amount::text,vat_amount::text,vat_rate,price_basis").eq("studio_id",admin.studio_id).eq("project_id",projectId).order("id");
  const firstPlanPage = await planQuery().range(0,999);
  if(firstPlanPage.error) throw new Error("Unable to load project payment schedule.",{cause:firstPlanPage.error});
  const planItems=firstPlanPage.data;
  for(let offset=1000;planItems.length===offset;offset+=1000) {
    const next=await planQuery().range(offset,offset+999);
    if(next.error) throw new Error("Unable to load project payment schedule.",{cause:next.error});
    planItems.push(...next.data);
  }
  // Data API casts preserve decimal text but omit view nullability from inferred types.
  const projectTotals=(totals.data??[]).map(row=>({...row,contract_amount:z.string().nullable().parse(row.contract_amount),unscheduled_amount:z.string().nullable().parse(row.unscheduled_amount),contract_net_amount:z.string().nullable().parse(row.contract_net_amount),contract_vat_amount:z.string().nullable().parse(row.contract_vat_amount),contract_gross_amount:z.string().nullable().parse(row.contract_gross_amount),scheduled_net_amount:z.string().nullable().parse(row.scheduled_net_amount),scheduled_vat_amount:z.string().nullable().parse(row.scheduled_vat_amount),collected_net_amount:z.string().nullable().parse(row.collected_net_amount),collected_vat_amount:z.string().nullable().parse(row.collected_vat_amount)}));
  const nextCandidates = nextItems.data ?? [];
  for (let offset = 1000; nextCandidates.length === offset; offset += 1000) {
    const page = await nextQuery().range(offset,offset+999);
    if (page.error) throw new Error("Unable to load outstanding project payments.",{cause:page.error});
    nextCandidates.push(...page.data);
  }
  const nextPayment = nextProjectPayment(nextCandidates, (orders.data ?? []).filter(order => order.status === "confirmed" && (!directionId || directionLinks.data?.some(link => link.order_id === order.id && link.direction_id === directionId))).map(order => order.id));
  return { projectId,directions:directions.data??[],directionLinks:directionLinks.data??[],directionVersion:directionVersion.data?.stage_configuration_version??0,earnings:earningsReportSchema.parse(earnings.data),earningStages:earningStages.data??[],orders:orders.data??[],orderTotals:orderTotals.data??[],nextPayment,hasDesignHistory:Boolean(designHistory.data?.length),area:area.data?.total_area_m2??null,planItems,planRevisions:planRevisions.data,terms:terms.data??[],termHistory,totals:projectTotals,contractors:contractors.data??[],visits:visits.data??[] };
}
export async function getFinanceProjectRecordedRates(projectId: string, stream: string) {
  const admin = await getActiveStudioAdmin();
  if (!admin) return new Map<string, { rate: string; date: string; base: string }>();
  const client = await createClient();
  const ids: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await client.from("finance_project_items").select("expected_item_id")
      .eq("studio_id", admin.studio_id).eq("project_id", projectId).eq("stream", stream).range(offset, offset + 999);
    if (page.error || !page.data) throw new Error("Unable to load project payment valuation links.", { cause: page.error });
    ids.push(...page.data.map(row => row.expected_item_id));
    if (page.data.length < 1000) break;
  }
  const movements = new Set<string>();
  for (let start = 0; start < ids.length; start += 50) {
    for (let offset = 0; ; offset += 1000) {
      const page = await client.from("finance_allocations").select("movement_id")
        .eq("studio_id", admin.studio_id).in("expected_item_id", ids.slice(start, start + 50)).range(offset, offset + 999);
      if (page.error || !page.data) throw new Error("Unable to load project payment valuations.", { cause: page.error });
      page.data.forEach(row => movements.add(row.movement_id));
      if (page.data.length < 1000) break;
    }
  }
  const rates = new Map<string, { rate: string; date: string; base: string }>();
  const movementIds = [...movements];
  for (let start = 0; start < movementIds.length; start += 50) {
    const page = await client.from("finance_movement_entries")
      .select("currency,reporting_currency,fx_rate::text,fx_effective_date")
      .eq("studio_id", admin.studio_id).eq("entry_role", "primary").in("movement_id", movementIds.slice(start, start + 50));
    if (page.error || !page.data) throw new Error("Unable to load project recorded FX.", { cause: page.error });
    for (const row of page.data) {
      if (row.fx_rate === null || row.fx_effective_date === null) continue;
      const previous = rates.get(row.currency);
      if (!previous || row.fx_effective_date > previous.date) rates.set(row.currency, { rate: row.fx_rate, date: row.fx_effective_date, base: row.reporting_currency });
    }
  }
  return rates;
}

export type FinanceProjectData=NonNullable<Awaited<ReturnType<typeof getFinanceProject>>>;

export async function getFinanceSchedules() {
  const admin = await getActiveStudioAdmin();
  if (!admin) return null;
  const client = await createClient();
  const today = getKyivDateOnly();
  const [schedules, terms, members, groups, payrollEditability, payrollHistory, expenseReporting, payrollPeriods] = await Promise.all([
    client.from("finance_schedules").select("*").eq("studio_id", admin.studio_id).order("created_at", { ascending: false }),
    client.from("finance_schedule_history").select("*, obligations:finance_obligations!finance_obligations_studio_id_terms_id_schedule_id_fkey(items:finance_obligation_items!finance_obligation_items_studio_id_obligation_id_fkey(expected:finance_expected_balances!finance_obligation_items_studio_id_expected_item_id_fkey(id,expected_payment_date,due_date,remaining_amount,commitment)))").eq("studio_id", admin.studio_id).eq("obligations.kind", "recurring").order("revision", { ascending: false }),
    client.from("studio_members").select("user_id,is_active,joined_at,profile:profiles!studio_members_user_id_fkey(full_name,is_active)").eq("studio_id", admin.studio_id).order("joined_at"),
    client.from("finance_recurring_groups").select("*").eq("studio_id", admin.studio_id).order("position").order("id"),
    client.rpc("get_finance_payroll_editability", { p_studio_id: admin.studio_id }),
    client.rpc("get_finance_payroll_historical_terms", { p_studio_id: admin.studio_id }),
    client.rpc("get_finance_expense_automation_reporting", { p_studio_id: admin.studio_id }),
    (async () => {
      const periods: Pick<Database["public"]["Tables"]["finance_obligations"]["Row"], "id" | "schedule_id" | "period_start">[] = [];
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await client.from("finance_obligations").select("id,schedule_id,period_start")
          .eq("studio_id", admin.studio_id).eq("kind", "payroll").lte("period_start", today)
          .order("period_start", { ascending: false }).order("id").range(offset, offset + 999);
        if (error) throw new Error("Unable to load payroll periods.", { cause: error });
        periods.push(...data);
        if (data.length < 1000) return periods;
      }
    })(),
  ]);
  const error = schedules.error ?? terms.error ?? members.error ?? groups.error ?? payrollEditability.error ?? payrollHistory.error ?? expenseReporting.error;
  if (error) throw new Error("Unable to load Finance schedules.", { cause: error });
  return { payrollPeriods, expenseAutomation: expenseAutomationSchema.parse(expenseReporting.data), groups: groups.data ?? [], payrollEditability: payrollEditability.data ?? [], historicalTermIds: (payrollHistory.data ?? []).map((term) => term.term_id), schedules: (schedules.data ?? []).filter((schedule) => schedule.kind !== "payroll" || !schedule.stopped_from || (terms.data ?? []).some((term) => term.schedule_id === schedule.id && term.effective_from && term.effective_from < (schedule.stopped_from ?? ""))).map((schedule) => ({ ...schedule,
    nextPayment: (terms.data ?? []).filter((term) => term.schedule_id === schedule.id).flatMap((term) => term.obligations).flatMap((obligation) => obligation.items.flatMap(({ expected }) => {
      const date = expected?.expected_payment_date ?? expected?.due_date;
      return expected?.id && date && date >= today && expected.commitment !== "cancelled" && Number(expected.remaining_amount) > 0
        ? [{ id: expected.id, date }] : [];
    })).sort((a, b) => a.date.localeCompare(b.date))[0] ?? null,
  })), terms: (terms.data ?? []).map(({ obligations, ...term }) => { void obligations; return term; }), members: members.data ?? [] };
}
export type FinanceSchedulesData = NonNullable<Awaited<ReturnType<typeof getFinanceSchedules>>>;
