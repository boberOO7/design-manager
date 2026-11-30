-- Bounded Finance reporting projection: aggregate before crossing the MCP
-- boundary. Labor joins use employee-level rows only inside this function.
create function public.get_finance_mcp_profitability(
  p_studio_id uuid,
  p_from date,
  p_through date,
  p_project_id uuid default null,
  p_offset integer default 0,
  p_limit integer default 50
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb; base text; digits integer;
begin
  if not private.is_finance_admin(p_studio_id) then raise exception 'finance_admin_required'; end if;
  if p_from is null or p_through is null or p_from > p_through
    or date_trunc('month',p_from)::date<>p_from
    or date_trunc('month',p_from)<>date_trunc('month',p_through)
    or p_offset is null or p_offset < 0 or p_offset > 10000
    or p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'finance_input_invalid';
  end if;
  select s.base_currency, c.minor_units into base, digits
    from public.finance_settings s join public.finance_currencies c on c.code=s.base_currency
    where s.studio_id=p_studio_id and s.finalized_at is not null;
  if base is null then raise exception 'finance_finalized_setup_required'; end if;

  with selected_projects as materialized (
    select p.id, p.name, p.start_date
    from public.projects p where p.studio_id=p_studio_id
      and (p_project_id is null or p.id=p_project_id)
    order by p.name,p.id offset p_offset limit p_limit + 1
  ), page_projects as materialized (
    select * from selected_projects order by name,id limit p_limit
  ),
  actuals as materialized (
    select e.id,e.studio_id,e.project_id,e.classification,e.recognized_on,e.reporting_amount,e.related_entry_id
    from public.finance_recognized_actuals e
    where e.studio_id=p_studio_id and e.recognized_on between p_from and p_through
  ),
  project_nonlabor as (
    select a.project_id,a.classification,a.recognized_on,a.reporting_amount as amount
    from actuals a join page_projects p on p.id=a.project_id
    where a.project_id is not null and a.classification<>'labor'
  ),
  labor_split_base as materialized (
    select e.id as source_entry_id,a.project_id,e.classification,e.recognized_on,e.reporting_amount,
      pool.available_reporting_amount, a.amount as allocation_amount,
      sum(a.amount) over(partition by e.id order by a.project_id rows between unbounded preceding and current row) as allocation_through,
      sum(a.amount) over(partition by e.id order by a.project_id rows between unbounded preceding and 1 preceding) as allocation_before
    from actuals e
    join public.finance_labor_cost_pools pool on pool.studio_id=e.studio_id
      and (pool.id=e.id or e.related_entry_id=pool.id)
    join public.finance_current_labor_allocations a on a.studio_id=pool.studio_id and a.entry_id=pool.id
    where e.classification='labor' and pool.available_reporting_amount>0
  ),
  project_labor as (
    select split.project_id,split.classification,split.recognized_on,
      case when split.reporting_amount is null then null else
        round(split.reporting_amount*split.allocation_through/split.available_reporting_amount,digits)
        - round(split.reporting_amount*coalesce(split.allocation_before,0)/split.available_reporting_amount,digits)
      end as amount
    from labor_split_base split join page_projects p on p.id=split.project_id
  ),
  project_facts as (
    select * from project_nonlabor union all select * from project_labor
  ),
  project_groups as (
    select project_id,classification,coalesce(sum(amount),0) as amount,
      count(*) filter(where amount is null)::integer as missing_fx_count
    from project_facts group by project_id,classification
  ),
  project_rows as (
    select p.id,p.name,p.start_date,
      coalesce((select jsonb_object_agg(g.classification,jsonb_build_object('amount',g.amount::text,'missingFxCount',g.missing_fx_count))
        from project_groups g where g.project_id=p.id),'{}'::jsonb) as categories
    from page_projects p
  ),
  expected_months as (
    select p_from as month,p_through as through_date
  ),
  studio_gaps as (
    select count(*)::integer as count
    from expected_months m cross join unnest(array['revenue','direct_cost','labor','overhead']) classification
    left join public.finance_current_report_coverage c on c.studio_id=p_studio_id and c.project_id is null and c.month=m.month
    where c.id is null or c.reviewed_through<m.through_date or
      case classification when 'revenue' then not c.revenue_reviewed when 'direct_cost' then not c.direct_costs_reviewed
        when 'labor' then not c.labor_reviewed else not c.overhead_reviewed end
  ),
  project_gaps as (
    select p.id as project_id,count(*)::integer as count
    from page_projects p cross join expected_months m cross join unnest(array['revenue','direct_cost','labor']) classification
    left join public.finance_current_report_coverage c on c.studio_id=p_studio_id and c.project_id=p.id and c.month=m.month
    where c.id is null or c.reviewed_through<m.through_date or
      case classification when 'revenue' then not c.revenue_reviewed when 'direct_cost' then not c.direct_costs_reviewed else not c.labor_reviewed end
    group by p.id
  ),
  unassigned_labor_fx as (
    select count(*)::integer as count from public.finance_labor_cost_pools p
    where p.studio_id=p_studio_id and p.recognized_on between p_from and p_through
      and p.available_reporting_amount is null
  )
  select jsonb_build_object(
    'currency',base,'minorUnits',digits,'from',p_from,'through',p_through,
    'pnl',jsonb_build_object(
      'categories',coalesce((select jsonb_object_agg(g.classification,jsonb_build_object('amount',g.amount::text,'missingFxCount',g.missing_fx_count)) from (
        select a.classification,coalesce(sum(a.reporting_amount),0) as amount,
          count(*) filter(where a.reporting_amount is null)::integer as missing_fx_count from actuals a group by a.classification
      ) g),'{}'::jsonb),
      'coverageGaps',(select count from studio_gaps)
    ),
    'projects',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.name,'startsOn',r.start_date,
      'categories',r.categories,'coverageGaps',coalesce(g.count,0)) order by r.name,r.id) from project_rows r
      left join project_gaps g on g.project_id=r.id),'[]'::jsonb),
    'unassignedLaborFxCount',(select count from unassigned_labor_fx),
    'nextOffset',case when (select count(*) from selected_projects)>p_limit then p_offset+p_limit else null end
  ) into result;
  return result;
end;
$$;
revoke all on function public.get_finance_mcp_profitability(uuid,date,date,uuid,integer,integer) from public,anon,authenticated,service_role;
grant execute on function public.get_finance_mcp_profitability(uuid,date,date,uuid,integer,integer) to authenticated;

insert into private.ai_integration_read_endpoints(path,required_scope,admin_only)
values ('/rpc/get_finance_mcp_profitability','studioflow:finance:read',true)
on conflict (path) do update set required_scope=excluded.required_scope,admin_only=excluded.admin_only;

notify pgrst,'reload schema';
