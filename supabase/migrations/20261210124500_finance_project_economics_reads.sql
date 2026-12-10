-- Resolve a period's missing dates against one set of project candidates.
create function private.finance_employee_projects_on_days(p_studio uuid, p_employee uuid, p_days date[]) returns setof uuid
language sql stable security invoker set search_path = '' as $$
  with candidates as (
    select pm.project_id from public.project_members pm
      join public.projects p on p.id = pm.project_id
      where p.studio_id = p_studio and pm.user_id = p_employee
    union
    select a.project_id from public.project_activity a
      where a.studio_id = p_studio and a.entity_type = 'project_member'
        and a.changes->>'member_id' = p_employee::text
  )
  select c.project_id from candidates c
  left join public.project_members pm on pm.project_id = c.project_id and pm.user_id = p_employee
  where exists (
    select 1 from unnest(p_days) as days(day)
    left join lateral (
      select a.action_type as action, a.changes
      from public.project_activity a
      where a.studio_id = p_studio and a.project_id = c.project_id and a.entity_type = 'project_member'
        and a.changes->>'member_id' = p_employee::text
        and (a.action_type in ('project_member_added', 'project_member_removed') or a.changes ? 'is_active')
        and a.created_at < ((days.day + 1)::timestamp at time zone 'Europe/Kyiv')
      order by a.created_at desc, a.id desc limit 1
    ) history on true
    where case when history.action is not null then
      history.action <> 'project_member_removed' and coalesce((history.changes->'is_active'->>'to')::boolean, true)
    else pm.assigned_at <= days.day and (pm.removed_at is null or pm.removed_at >= days.day) end
  );
$$;
revoke all on function private.finance_employee_projects_on_days(uuid, uuid, date[]) from public, anon, authenticated, service_role;

create or replace function private.finance_employee_projects_on_day(p_studio uuid, p_employee uuid, p_day date) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select * from private.finance_employee_projects_on_days(p_studio, p_employee, array[p_day]);
$$;

create or replace function private.finance_labor_period_basis(p_studio uuid,o public.finance_obligations,cfg public.finance_labor_automation,source jsonb,p_preview_fx jsonb,p_reporting_currency text,p_capacity jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare member public.studio_members;
  capacity public.finance_labor_capacity_revisions; day date; scheduled integer; absence integer;
  logged bigint; submitted boolean; employed boolean; projects jsonb; scope uuid[]:='{}'; missing_scope uuid[]:='{}'; shares jsonb:='{}';
  missing date[]:='{}'; outside jsonb:='[]'; days jsonb:='[]'; expected bigint:=0; complete integer:=0; required integer:=0;
  result jsonb; pool_state jsonb; manual boolean; proposal numeric; proposal_items jsonb; proposal_pools numeric[]; rate numeric; digits integer; part record; share numeric; issues text[]:='{}';
begin
  select * into member from public.studio_members where studio_id=p_studio and user_id=o.employee_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'available',p.available_reporting_amount::text,'native',p.available_native_amount::text,
    'revision',p.allocation_revision,'fx',case when p.fx_rate is null then null else jsonb_build_object('rate',p.fx_rate::text,'source',p.fx_source,'effectiveDate',p.fx_effective_date) end) order by p.id),'[]') into pool_state
    from public.finance_labor_cost_pools p where p.studio_id=p_studio and p.obligation_id=o.id;
  select exists(select 1 from public.finance_labor_allocation_revisions r join public.finance_recognition_entries e on e.studio_id=r.studio_id and e.id=r.entry_id
    where r.studio_id=p_studio and e.obligation_id=o.id and r.method='manual_management') into manual;
  if exists(select 1 from jsonb_array_elements(pool_state) p where p->'available'='null'::jsonb) then issues:=array_append(issues,'fx_required');end if;
  if source->>'basis'='net' and source->>'deductionsStatus'<>'fixed' then issues:=array_append(issues,'unknown_deductions');end if;
  if source->>'employerStatus'<>'fixed' then issues:=array_append(issues,'unknown_employer_cost');end if;
  if source is null or not coalesce((source->>'sourceReady')::boolean,false) then issues:=array_append(issues,'source_unavailable');end if;
  if member.joined_at is null or (member.joined_at at time zone 'Europe/Kyiv')::date>o.period_start or member.removed_at is not null and (member.removed_at at time zone 'Europe/Kyiv')::date<=o.period_end then
    issues:=array_append(issues,'partial_employment');end if;
  if (source->>'remainingCost')::numeric<0 then issues:=array_append(issues,'payroll_correction');end if;
  for day in select generate_series(o.period_start::timestamp,o.period_end::timestamp,interval '1 day')::date loop
    select * into capacity from public.finance_labor_capacity_revisions c where c.studio_id=p_studio
      and (c.employee_id=o.employee_id or c.employee_id is null) and c.effective_from<=day
      order by (c.employee_id is not null) desc,c.effective_from desc,c.created_at desc,c.id desc limit 1;
    -- A proposed revision is an in-memory preview; employee overrides still win.
    if p_capacity is not null and (p_capacity->>'effectiveFrom')::date<=day
      and ((p_capacity->>'employeeId')::uuid=o.employee_id or p_capacity->>'employeeId' is null)
      and (capacity.id is null or
        (capacity.employee_id is null and p_capacity->>'employeeId' is not null) or
        (capacity.employee_id is not distinct from (p_capacity->>'employeeId')::uuid
          and capacity.effective_from<=(p_capacity->>'effectiveFrom')::date)) then
      capacity.id:=md5(p_capacity::text)::uuid;
      capacity.employee_id:=(p_capacity->>'employeeId')::uuid;
      capacity.effective_from:=(p_capacity->>'effectiveFrom')::date;
      capacity.daily_minutes:=(p_capacity->>'dailyMinutes')::integer;
      select array_agg(value::integer) into capacity.weekdays from jsonb_array_elements_text(p_capacity->'weekdays');
    end if;
    -- The studio workday is the baseline; dated studio/employee revisions override it.
    if capacity.id is null then
      select coalesce(s.standard_workday_minutes,480) into capacity.daily_minutes from public.studios s where s.id=p_studio;
      capacity.weekdays:=array[1,2,3,4,5];
    end if;
    scheduled:=case when extract(isodow from day)::integer=any(capacity.weekdays)
      and not exists(select 1 from public.studio_days_off where studio_id=p_studio and date<=day and coalesce(end_date,date)>=day) then capacity.daily_minutes else 0 end;
    expected:=expected+scheduled;
    employed:=private.finance_labor_employed_on_day(p_studio,o.employee_id,day);
    if scheduled>0 and not employed then issues:=array_append(issues,'partial_employment');end if;
    -- Union of absence minutes avoids counting overlapping timed requests twice.
    select case when bool_or(r.all_day) then scheduled else least(scheduled,coalesce((select count(distinct minute)::integer
      from public.time_off_requests a cross join lateral generate_series(extract(epoch from a.start_time)::integer/60,
        extract(epoch from a.end_time)::integer/60-1) minute where a.studio_id=p_studio and a.user_id=o.employee_id
        and a.status='approved' and a.cancelled_at is null and not a.all_day and a.start_date<=day and a.end_date>=day),0)) end into absence
      from public.time_off_requests r where r.studio_id=p_studio and r.user_id=o.employee_id and r.status='approved'
        and r.cancelled_at is null and r.start_date<=day and r.end_date>=day;
    absence:=coalesce(absence,0);
    select exists(select 1 from public.work_log_days where studio_id=p_studio and user_id=o.employee_id and work_date=day) into submitted;
    -- All logged work normalizes capacity, including internal work without a
    -- task. Project shares and evidence below still contain only task/review time.
    select coalesce(sum(w.minutes),0) into logged from public.work_log_entries w
      where w.studio_id=p_studio and w.user_id=o.employee_id and w.work_date=day;
    select coalesce(jsonb_agg(jsonb_build_object('taskId',w.task_id,'projectId',t.project_id,'reviewRoundId',w.review_round_id,'minutes',w.minutes) order by w.id),'[]')
      into projects from public.work_log_entries w join public.tasks t on t.id=w.task_id
      where w.studio_id=p_studio and w.user_id=o.employee_id and w.work_date=day;
    if day>=cfg.starts_on and scheduled>absence and employed and day<(now() at time zone 'Europe/Kyiv')::date then
      required:=required+1;if submitted then complete:=complete+1;else
        missing:=array_append(missing,day);
      end if;
    end if;
    if day>=cfg.starts_on and day<=(now() at time zone 'Europe/Kyiv')::date then
    for part in select t.project_id,sum(w.minutes) as minutes from public.work_log_entries w join public.tasks t on t.id=w.task_id
      where w.studio_id=p_studio and w.user_id=o.employee_id and w.work_date=day and (cfg.internal_project_id is null or t.project_id<>cfg.internal_project_id) group by t.project_id loop
      scope:=array_append(scope,part.project_id);
      if submitted and employed and scheduled>0 and absence<scheduled then
        share:=scheduled::numeric*part.minutes/greatest(scheduled,logged+absence);
        shares:=jsonb_set(shares,array[part.project_id::text],to_jsonb(coalesce((shares->>part.project_id::text)::numeric,0)+share));
      else outside:=outside||jsonb_build_array(jsonb_build_object('date',day,'projectId',part.project_id));end if;
    end loop;
    end if;
    days:=days||jsonb_build_array(jsonb_build_object('date',day,'capacityId',capacity.id,'scheduled',scheduled,'absence',absence,
      'employed',employed,'submitted',submitted,'loggedMinutes',logged,'entries',projects));
  end loop;
  -- Actual logged work establishes employee/project scope even for an admin
  -- who can work without a project_members access grant.
  if cardinality(missing)>0 then
    missing_scope:=scope||array(select private.finance_employee_projects_on_days(p_studio,o.employee_id,missing));
  end if;
  if jsonb_array_length(outside)>0 then issues:=array_append(issues,'outside_schedule');end if;
  result:=jsonb_build_object('obligationId',o.id,'employeeId',o.employee_id,'label',o.employee_name,'periodStart',o.period_start,'periodEnd',o.period_end,
    'accruedFrom',greatest(o.period_start,cfg.starts_on),'asOf',least(o.period_end,(now() at time zone 'Europe/Kyiv')::date),
    'reportingCurrency',p_reporting_currency,
    'source',source,'expectedMinutes',expected,'completedDays',complete,'requiredDays',required,'missingDates',missing,'outsideSchedule',outside,
    'projectIds',to_jsonb(array(select distinct id from unnest(scope||missing_scope) id where cfg.internal_project_id is null or id<>cfg.internal_project_id order by id)),
    'missingProjectIds',to_jsonb(array(select distinct id from unnest(missing_scope) id where cfg.internal_project_id is null or id<>cfg.internal_project_id order by id)),
    'shares',shares,'days',days,'pools',pool_state,'manual',manual,'issues',to_jsonb(array(select distinct v from unnest(issues) v order by v)));
  result:=result||jsonb_build_object('proposalFx',p_preview_fx);
  select minor_units into digits from public.finance_currencies where code=p_reporting_currency;
  if source->>'currency'=p_reporting_currency then rate:=1;
  elsif p_preview_fx is not null and p_preview_fx<>'null'::jsonb then rate:=(p_preview_fx->>'rate')::numeric;
  elsif (select count(distinct p->'fx'->>'rate') from jsonb_array_elements(pool_state) p where p->'fx'<>'null'::jsonb)=1 then
    select (p->'fx'->>'rate')::numeric into rate from jsonb_array_elements(pool_state) p where p->'fx'<>'null'::jsonb limit 1;
  end if;
  if rate is null and coalesce((source->>'sourceReady')::boolean,false) and (source->>'knownCost')::numeric>0 then
    result:=jsonb_set(result,'{issues}',(result->'issues')||jsonb_build_array('fx_required'));end if;
  -- Approval previews use exactly the same per-pool minor-unit truncation as writes.
  -- Pending new recognition is another pool, never a rounded aggregate salary.
  select array_agg(coalesce((p->>'available')::numeric,case when p_preview_fx is not null then private.finance_labor_pool_reporting_value((p->>'id')::uuid,rate) end)) into proposal_pools from jsonb_array_elements(pool_state) p;
  if (source->>'remainingCost')::numeric<0 then
    proposal_pools:=case when rate is not null then array[round((source->>'knownCost')::numeric*rate,digits)] end;
  elsif (source->>'remainingCost')::numeric>0 then
    proposal_pools:=array_append(coalesce(proposal_pools,'{}'),case when rate is not null then round((source->>'remainingCost')::numeric*rate,digits) end);
  end if;
  if exists(select 1 from unnest(proposal_pools) amount where amount is null) then
    proposal:=null;proposal_items:='[]';
  else
    select coalesce(sum(amount),0) into proposal from unnest(proposal_pools) amount;
    select coalesce(jsonb_agg(jsonb_build_object('projectId',key,'amount',amount::text) order by key),'[]') into proposal_items
      from (select key,(select coalesce(sum(trunc(pool*value::numeric/nullif(expected,0),digits)),0) from unnest(proposal_pools) pool) amount
        from jsonb_each_text(shares)) parts where amount>0;
  end if;
  if source is null or not coalesce((source->>'sourceReady')::boolean,false) then proposal:=null;proposal_items:='[]';end if;
  result:=result||jsonb_build_object('proposedAllocations',proposal_items,'proposedRemainder',
    (proposal-coalesce((select sum((i->>'amount')::numeric) from jsonb_array_elements(proposal_items) i),0))::text);
  return result||jsonb_build_object('digest',md5(result::text));
end $$;

-- Share the financial inputs with Management Reports without computing its audit-only queues on Overview.
create function private.finance_management_base_report(p_studio_id uuid, p_include_sources boolean) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare entries jsonb;coverage jsonb;projects jsonb;start_month date;
begin
  if not private.is_finance_admin(p_studio_id) then raise exception 'finance_admin_required';end if;
  select recognition_start_month into start_month from public.finance_settings where studio_id=p_studio_id;
  select coalesce(jsonb_agg(to_jsonb(e)||jsonb_build_object('amount',e.amount::text,'vat_amount',e.vat_amount::text,'gross_amount',e.gross_amount::text,
    'reporting_amount',e.reporting_amount::text,'fx_rate',e.fx_rate::text,'order_id',private.finance_recognition_order(e.studio_id,e.id)) order by e.created_at,e.id),'[]') into entries
    from public.finance_recognition_entries e where e.studio_id=p_studio_id;
  select coalesce(jsonb_agg(to_jsonb(c) order by c.month,c.id),'[]') into coverage from public.finance_current_report_coverage c where c.studio_id=p_studio_id;
  select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'startsOn',p.start_date) order by p.name,p.id),'[]') into projects from public.projects p where p.studio_id=p_studio_id;
  return jsonb_build_object('asOf',(now() at time zone 'Europe/Kyiv')::date,'capturedAt',statement_timestamp(),'recognitionStart',start_month,
    'entries',entries,'coverage',coverage,'projects',projects,
    'labor',public.get_finance_labor_reporting(p_studio_id),'tripSources',public.get_finance_trip_recognition_sources(p_studio_id),'projectReporting',public.get_finance_project_reporting(p_studio_id))
    || case when p_include_sources then jsonb_build_object('sources',public.get_finance_recognition_sources(p_studio_id)) else '{}'::jsonb end;
end $$;
revoke all on function private.finance_management_base_report(uuid, boolean) from public, anon, authenticated, service_role;

create or replace function private.get_finance_management_reporting_before_earnings(p_studio_id uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.finance_management_base_report(p_studio_id, true);
$$;

create or replace function public.get_finance_project_economics(p_studio_id uuid, p_historical_fx jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare report jsonb; project_metadata jsonb;
begin
  if not private.is_finance_admin(p_studio_id) then raise exception 'finance_admin_required'; end if;

  report := private.finance_management_base_report(p_studio_id, false) || jsonb_build_object(
    'earnings', public.get_finance_project_earnings(p_studio_id),
    'historicalLabor', public.get_finance_calculated_labor_reporting(p_studio_id, p_historical_fx),
    'calculations', public.get_finance_source_calculations(p_studio_id)
  );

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
  return report || jsonb_build_object(
    'projectMetadata', project_metadata,
    'projectReporting', (report->'projectReporting') - array['receipts', 'events', 'matched', 'cashHistory']
  );
end $$;
