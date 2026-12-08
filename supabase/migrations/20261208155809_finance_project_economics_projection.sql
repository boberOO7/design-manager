create function private.finance_management_report_inputs(p_studio_id uuid, p_historical_fx jsonb) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.get_finance_management_reporting_before_months(p_studio_id)
    || jsonb_build_object(
      'historicalLabor', public.get_finance_calculated_labor_reporting(p_studio_id, p_historical_fx),
      'calculations', public.get_finance_source_calculations(p_studio_id)
    );
$$;

revoke all on function private.finance_management_report_inputs(uuid, jsonb) from public, anon, authenticated, service_role;

create or replace function public.get_finance_management_reporting(p_studio_id uuid,p_historical_fx jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare report jsonb; months jsonb; first_day date;
begin
  if not private.is_finance_admin(p_studio_id) then raise exception 'finance_admin_required';end if;
  report:=private.finance_management_report_inputs(p_studio_id,p_historical_fx);
  select min(day) into first_day from (
    select date_trunc('month',(c->>'date')::date)::date as day from jsonb_array_elements(report->'calculations') c
    union all select date_trunc('month',(c->>'periodStart')::date)::date from jsonb_array_elements(report->'historicalLabor'->'periods') c
    union all select min(month) from public.finance_report_coverage where studio_id=p_studio_id
    union all select (report->>'recognitionStart')::date
    union all select date_trunc('month',now() at time zone 'Europe/Kyiv')::date
  ) boundaries;
  select coalesce(jsonb_agg((e.state-'facts')||jsonb_build_object('revision',coalesce(c.revision,0),'confirmationId',c.id,
    'changed',c.id is not null and c.source_digest<>e.state->>'digest',
    'status',case when c.source_digest=e.state->>'digest' and jsonb_array_length(e.state->'exceptions')=0 then 'confirmed'
      when jsonb_array_length(e.state->'exceptions')>0 or c.id is not null then 'needs_review' else 'provisional' end) order by periods.day),'[]') into months
    from generate_series(first_day::timestamp,(now() at time zone 'Europe/Kyiv')::date::timestamp,interval '1 month') periods(day)
    cross join lateral(select private.finance_month_evidence(p_studio_id,periods.day::date,report) as state) e
    left join lateral(select c.* from public.finance_month_confirmations c where c.studio_id=p_studio_id and c.month=periods.day::date order by c.revision desc limit 1) c on true;
  return report||jsonb_build_object('months',months);
end $$;

create function public.get_finance_project_economics(p_studio_id uuid, p_historical_fx jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare report jsonb; project_metadata jsonb;
begin
  if not private.is_finance_admin(p_studio_id) then raise exception 'finance_admin_required'; end if;

  report := private.finance_management_report_inputs(p_studio_id, p_historical_fx);

  with submitted_time as (
    select p.id as project_id, sum(w.minutes) as minutes
    from public.work_log_entries w
    join public.work_log_days d on d.studio_id = w.studio_id and d.user_id = w.user_id and d.work_date = w.work_date
    join public.tasks t on t.id = w.task_id
    join public.projects p on p.id = t.project_id and p.studio_id = w.studio_id
    where w.studio_id = p_studio_id and w.work_date <= (report->>'asOf')::date
    group by p.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id, 'status', p.status, 'area', p.total_area_m2::text,
    'completedAt', p.completed_at, 'trackedMinutes', coalesce(w.minutes, 0)
  ) order by p.id), '[]'::jsonb) into project_metadata
  from public.projects p left join submitted_time w on w.project_id = p.id
  where p.studio_id = p_studio_id;

  -- Overview shares project coverage with Reports, but has no month confirmation, cash audit or receipt editor.
  return (report - array['sources', 'expenseAutomation']) || jsonb_build_object(
    'projectMetadata', project_metadata,
    'projectReporting', (report->'projectReporting') - array['receipts', 'events', 'matched', 'cashHistory']
  );
end $$;

revoke all on function public.get_finance_project_economics(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.get_finance_project_economics(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
