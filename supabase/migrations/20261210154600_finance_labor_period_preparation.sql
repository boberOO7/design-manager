-- Closed-period work evidence is rebuildable and separate from the accounting ledger.
create table private.finance_labor_period_work (
  studio_id uuid not null references public.studios(id) on delete cascade,
  employee_id uuid not null,
  period_start date not null,
  period_end date not null check (period_end >= period_start),
  internal_project_id uuid,
  time_zone text not null, -- Imported employment baselines can depend on the session timezone.
  input_revision jsonb not null,
  work jsonb not null,
  refreshed_at timestamptz not null default statement_timestamp(),
  primary key (studio_id,employee_id,period_start,period_end)
);

create table private.finance_labor_work_studio_revisions (
  studio_id uuid primary key references public.studios(id) on delete cascade,
  revision bigint not null default 1
);

create table private.finance_labor_work_month_revisions (
  studio_id uuid not null references public.studios(id) on delete cascade,
  employee_id uuid not null,
  month date not null,
  revision bigint not null default 1,
  primary key (studio_id,employee_id,month)
);

alter table private.finance_labor_period_work enable row level security;
alter table private.finance_labor_work_studio_revisions enable row level security;
alter table private.finance_labor_work_month_revisions enable row level security;
revoke all on private.finance_labor_period_work,private.finance_labor_work_studio_revisions,
  private.finance_labor_work_month_revisions from public,anon,authenticated,service_role;

create function private.finance_labor_work_revision(p_studio uuid,p_employee uuid,p_from date,p_through date) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_array(
    coalesce((select r.revision from private.finance_labor_work_studio_revisions r where r.studio_id=p_studio),0),
    coalesce((select jsonb_object_agg(r.month,r.revision) from private.finance_labor_work_month_revisions r
      where r.studio_id=p_studio and r.employee_id=p_employee
        and r.month between date_trunc('month',p_from::timestamp)::date and p_through),'{}'::jsonb)
  );
$$;
revoke all on function private.finance_labor_work_revision(uuid,uuid,date,date) from public,anon,authenticated,service_role;

-- Keep invalidation in the same transaction as Worklog changes from every entry point.
create function private.invalidate_finance_labor_work_month() returns trigger
language plpgsql security definer set search_path='' as $$
declare old_studio uuid; old_employee uuid; old_day date; new_studio uuid; new_employee uuid; new_day date;
begin
  if tg_op<>'INSERT' then
    old_studio:=old.studio_id; old_employee:=old.user_id; old_day:=old.work_date;
  end if;
  if tg_op<>'DELETE' then
    new_studio:=new.studio_id; new_employee:=new.user_id; new_day:=new.work_date;
  end if;
  insert into private.finance_labor_work_month_revisions as r(studio_id,employee_id,month)
  select distinct s.id,k.employee_id,date_trunc('month',k.day::timestamp)::date
    from (values (old_studio,old_employee,old_day),(new_studio,new_employee,new_day)) k(studio_id,employee_id,day)
    join public.studios s on s.id=k.studio_id
    order by 1,2,3
  on conflict (studio_id,employee_id,month) do update set revision=r.revision+1;
  return null;
end $$;
revoke all on function private.invalidate_finance_labor_work_month() from public,anon,authenticated,service_role;

create trigger finance_labor_work_entries_changed
after insert or delete or update of id,studio_id,user_id,work_date,task_id,review_round_id,minutes on public.work_log_entries
for each row execute function private.invalidate_finance_labor_work_month();
create trigger finance_labor_work_days_changed
after insert or delete or update of studio_id,user_id,work_date on public.work_log_days
for each row execute function private.invalidate_finance_labor_work_month();

-- Changes to shared policy and dated history can affect multiple periods. A studio
-- revision keeps their invalidation bounded even for a large historical date range.
create function private.invalidate_finance_labor_work_studio() returns trigger
language plpgsql security definer set search_path='' as $$
declare old_studio uuid; new_studio uuid; old_project uuid; new_project uuid;
begin
  if tg_table_name='tasks' then
    insert into private.finance_labor_work_studio_revisions as r(studio_id)
    select s.id from public.studios s where s.id in (
      select p.studio_id from public.projects p where p.id in (old.project_id,new.project_id)
      union
      select w.studio_id from public.work_log_entries w where w.task_id=new.id
    ) order by s.id
    on conflict (studio_id) do update set revision=r.revision+1;
    return null;
  elsif tg_table_name='studios' then
    new_studio:=new.id;
  elsif tg_table_name='project_members' then
    if tg_op<>'INSERT' then old_project:=old.project_id;end if;
    if tg_op<>'DELETE' then new_project:=new.project_id;end if;
    select p.studio_id into old_studio from public.projects p where p.id=old_project;
    select p.studio_id into new_studio from public.projects p where p.id=new_project;
  elsif tg_table_name='project_activity' then
    if tg_op<>'INSERT' and old.entity_type='project_member' then old_studio:=old.studio_id;end if;
    if tg_op<>'DELETE' and new.entity_type='project_member' then new_studio:=new.studio_id;end if;
  elsif tg_table_name='time_off_requests' then
    if tg_op<>'INSERT' and old.status='approved' and old.cancelled_at is null then old_studio:=old.studio_id;end if;
    if tg_op<>'DELETE' and new.status='approved' and new.cancelled_at is null then new_studio:=new.studio_id;end if;
  else
    if tg_op<>'INSERT' then old_studio:=old.studio_id;end if;
    if tg_op<>'DELETE' then new_studio:=new.studio_id;end if;
  end if;
  insert into private.finance_labor_work_studio_revisions as r(studio_id)
  select s.id from public.studios s where s.id in (old_studio,new_studio) order by s.id
  on conflict (studio_id) do update set revision=r.revision+1;
  return null;
end $$;
revoke all on function private.invalidate_finance_labor_work_studio() from public,anon,authenticated,service_role;

create trigger finance_labor_workday_changed after update of standard_workday_minutes on public.studios
for each row when (old.standard_workday_minutes is distinct from new.standard_workday_minutes)
execute function private.invalidate_finance_labor_work_studio();
create trigger finance_labor_work_capacity_changed after insert or update or delete on public.finance_labor_capacity_revisions
for each row execute function private.invalidate_finance_labor_work_studio();
create trigger finance_labor_work_closure_changed after insert or update or delete on public.studio_days_off
for each row execute function private.invalidate_finance_labor_work_studio();
create trigger finance_labor_work_leave_changed after insert or update or delete on public.time_off_requests
for each row execute function private.invalidate_finance_labor_work_studio();
create trigger finance_labor_work_employment_changed after insert or update of studio_id,user_id,joined_at,removed_at,is_active or delete on public.studio_members
for each row execute function private.invalidate_finance_labor_work_studio();
create trigger finance_labor_work_employment_history_changed after insert or update or delete on private.finance_labor_membership_events
for each row execute function private.invalidate_finance_labor_work_studio();
create trigger finance_labor_work_project_members_changed after insert or update or delete on public.project_members
for each row execute function private.invalidate_finance_labor_work_studio();
create trigger finance_labor_work_project_history_changed after insert or update or delete on public.project_activity
for each row execute function private.invalidate_finance_labor_work_studio();
create trigger finance_labor_work_project_studio_changed after update of studio_id or delete on public.projects
for each row execute function private.invalidate_finance_labor_work_studio();
create trigger finance_labor_work_task_project_changed after update of project_id on public.tasks
for each row when (old.project_id is distinct from new.project_id)
execute function private.invalidate_finance_labor_work_studio();

-- Only the work evidence is prepared. Payroll, recognition and FX remain live in the caller.
create function private.finance_labor_period_work_live(p_studio uuid,p_employee uuid,p_from date,p_through date,
  p_starts_on date,p_internal_project uuid,p_capacity jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare capacity public.finance_labor_capacity_revisions; day date; scheduled integer; absence integer;
  logged bigint; submitted boolean; employed boolean; projects jsonb; scope uuid[]:='{}'; missing_scope uuid[]:='{}'; shares jsonb:='{}';
  missing date[]:='{}'; outside jsonb:='[]'; days jsonb:='[]'; expected bigint:=0; complete integer:=0; required integer:=0;
  partial_employment boolean:=false; part record; share numeric;
begin
  for day in select generate_series(p_from::timestamp,p_through::timestamp,interval '1 day')::date loop
    select * into capacity from public.finance_labor_capacity_revisions c where c.studio_id=p_studio
      and (c.employee_id=p_employee or c.employee_id is null) and c.effective_from<=day
      order by (c.employee_id is not null) desc,c.effective_from desc,c.created_at desc,c.id desc limit 1;
    -- A proposed revision is an in-memory preview; employee overrides still win.
    if p_capacity is not null and (p_capacity->>'effectiveFrom')::date<=day
      and ((p_capacity->>'employeeId')::uuid=p_employee or p_capacity->>'employeeId' is null)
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
    employed:=private.finance_labor_employed_on_day(p_studio,p_employee,day);
    if scheduled>0 and not employed then partial_employment:=true;end if;
    -- Union of absence minutes avoids counting overlapping timed requests twice.
    select case when bool_or(r.all_day) then scheduled else least(scheduled,coalesce((select count(distinct minute)::integer
      from public.time_off_requests a cross join lateral generate_series(extract(epoch from a.start_time)::integer/60,
        extract(epoch from a.end_time)::integer/60-1) minute where a.studio_id=p_studio and a.user_id=p_employee
        and a.status='approved' and a.cancelled_at is null and not a.all_day and a.start_date<=day and a.end_date>=day),0)) end into absence
      from public.time_off_requests r where r.studio_id=p_studio and r.user_id=p_employee and r.status='approved'
        and r.cancelled_at is null and r.start_date<=day and r.end_date>=day;
    absence:=coalesce(absence,0);
    select exists(select 1 from public.work_log_days where studio_id=p_studio and user_id=p_employee and work_date=day) into submitted;
    -- All logged work normalizes capacity, including internal work without a
    -- task. Project shares and evidence below still contain only task/review time.
    select coalesce(sum(w.minutes),0) into logged from public.work_log_entries w
      where w.studio_id=p_studio and w.user_id=p_employee and w.work_date=day;
    select coalesce(jsonb_agg(jsonb_build_object('taskId',w.task_id,'projectId',t.project_id,'reviewRoundId',w.review_round_id,'minutes',w.minutes) order by w.id),'[]')
      into projects from public.work_log_entries w join public.tasks t on t.id=w.task_id
      where w.studio_id=p_studio and w.user_id=p_employee and w.work_date=day;
    if day>=p_starts_on and scheduled>absence and employed and day<(now() at time zone 'Europe/Kyiv')::date then
      required:=required+1;if submitted then complete:=complete+1;else
        missing:=array_append(missing,day);
      end if;
    end if;
    if day>=p_starts_on and day<=(now() at time zone 'Europe/Kyiv')::date then
    for part in select t.project_id,sum(w.minutes) as minutes from public.work_log_entries w join public.tasks t on t.id=w.task_id
      where w.studio_id=p_studio and w.user_id=p_employee and w.work_date=day and (p_internal_project is null or t.project_id<>p_internal_project) group by t.project_id loop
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
    missing_scope:=scope||array(select private.finance_employee_projects_on_days(p_studio,p_employee,missing));
  end if;
  return jsonb_build_object('expectedMinutes',expected,'completedDays',complete,'requiredDays',required,
    'missingDates',missing,'outsideSchedule',outside,
    'projectIds',to_jsonb(array(select distinct id from unnest(scope||missing_scope) id where p_internal_project is null or id<>p_internal_project order by id)),
    'missingProjectIds',to_jsonb(array(select distinct id from unnest(missing_scope) id where p_internal_project is null or id<>p_internal_project order by id)),
    'shares',shares,'days',days,'partialEmployment',partial_employment);
end $$;
revoke all on function private.finance_labor_period_work_live(uuid,uuid,date,date,date,uuid,jsonb) from public,anon,authenticated,service_role;

-- The candidate set includes both stored obligations and periods inferred from
-- older Worklog or salary terms. One snapshot covers both data and its revision.
create function private.refresh_finance_labor_period_work(p_studio_id uuid default null) returns integer
language plpgsql security invoker set search_path='' as $$
declare processed integer;
begin
  if not pg_try_advisory_xact_lock(hashtextextended('studioflow-finance-labor-period-work',0)) then
    return 0;
  end if;
  with candidates as materialized (
    select distinct f.studio_id,c.employee_id,c.period_start,c.period_end,a.internal_project_id
    from public.finance_settings f
    left join public.finance_labor_automation a using (studio_id)
    cross join lateral private.finance_calculated_labor_candidates(f.studio_id,true) as candidate(value)
    cross join lateral jsonb_to_record(candidate.value) c(employee_id uuid,period_start date,period_end date)
    where f.finalized_at is not null and (p_studio_id is null or f.studio_id=p_studio_id)
      and c.employee_id is not null and c.period_end>=c.period_start
      and c.period_end<(now() at time zone 'Europe/Kyiv')::date
  ), pending as materialized (
    select c.*,private.finance_labor_work_revision(c.studio_id,c.employee_id,c.period_start,c.period_end) as input_revision
    from candidates c
  ), batch as materialized (
    select p.* from pending p
    left join private.finance_labor_period_work w using (studio_id,employee_id,period_start,period_end)
    where w.input_revision is distinct from p.input_revision or w.internal_project_id is distinct from p.internal_project_id
      or w.time_zone is distinct from current_setting('TimeZone')
    order by w.refreshed_at nulls first,p.period_end,p.studio_id,p.employee_id,p.period_start
    limit 50
  ), obsolete as materialized (
    select w.studio_id,w.employee_id,w.period_start,w.period_end
    from private.finance_labor_period_work w
    where (p_studio_id is null or w.studio_id=p_studio_id) and not exists (
      select 1 from candidates c where (c.studio_id,c.employee_id,c.period_start,c.period_end)=
        (w.studio_id,w.employee_id,w.period_start,w.period_end)
    )
    order by w.period_end,w.studio_id,w.employee_id,w.period_start
    limit 50
  ), removed as (
    delete from private.finance_labor_period_work w using obsolete o
    where (w.studio_id,w.employee_id,w.period_start,w.period_end)=(o.studio_id,o.employee_id,o.period_start,o.period_end)
    returning 1
  ), refreshed as (
    insert into private.finance_labor_period_work (studio_id,employee_id,period_start,period_end,internal_project_id,time_zone,input_revision,work)
    select b.studio_id,b.employee_id,b.period_start,b.period_end,b.internal_project_id,current_setting('TimeZone'),b.input_revision,
      private.finance_labor_period_work_live(b.studio_id,b.employee_id,b.period_start,b.period_end,b.period_start,b.internal_project_id,null)
    from batch b
    on conflict (studio_id,employee_id,period_start,period_end) do update
      set work=excluded.work,input_revision=excluded.input_revision,internal_project_id=excluded.internal_project_id,time_zone=excluded.time_zone,
        refreshed_at=excluded.refreshed_at
    returning 1
  )
  select (select count(*) from refreshed)+(select count(*) from removed) into processed;
  return processed;
end $$;
revoke all on function private.refresh_finance_labor_period_work(uuid) from public,anon,authenticated,service_role;

select cron.schedule('studioflow-finance-labor-period-work','* * * * *','select private.refresh_finance_labor_period_work();');

create or replace function private.finance_labor_period_basis(p_studio uuid,o public.finance_obligations,cfg public.finance_labor_automation,source jsonb,p_preview_fx jsonb,p_reporting_currency text,p_capacity jsonb) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare member public.studio_members;
  work jsonb; result jsonb; pool_state jsonb; manual boolean; proposal numeric; proposal_items jsonb;
  proposal_pools numeric[]; rate numeric; digits integer; issues text[]:='{}';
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
  if p_capacity is null and cfg.starts_on=o.period_start
    and o.period_end<(now() at time zone 'Europe/Kyiv')::date then
    select p.work into work from private.finance_labor_period_work p
    where p.studio_id=p_studio and p.employee_id=o.employee_id and p.period_start=o.period_start and p.period_end=o.period_end
      and p.internal_project_id is not distinct from cfg.internal_project_id
      and p.time_zone=current_setting('TimeZone')
      and p.input_revision=private.finance_labor_work_revision(p_studio,o.employee_id,o.period_start,o.period_end);
  end if;
  if work is null then
    work:=private.finance_labor_period_work_live(p_studio,o.employee_id,o.period_start,o.period_end,cfg.starts_on,cfg.internal_project_id,p_capacity);
  end if;
  if (work->>'partialEmployment')::boolean then issues:=array_append(issues,'partial_employment');end if;
  if jsonb_array_length(work->'outsideSchedule')>0 then issues:=array_append(issues,'outside_schedule');end if;
  result:=jsonb_build_object('obligationId',o.id,'employeeId',o.employee_id,'label',o.employee_name,'periodStart',o.period_start,'periodEnd',o.period_end,
    'accruedFrom',greatest(o.period_start,cfg.starts_on),'asOf',least(o.period_end,(now() at time zone 'Europe/Kyiv')::date),
    'reportingCurrency',p_reporting_currency,
    'source',source,'pools',pool_state,'manual',manual,'issues',to_jsonb(array(select distinct v from unnest(issues) v order by v)))
    || (work-'partialEmployment');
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
      from (select key,(select coalesce(sum(trunc(pool*value::numeric/nullif((work->>'expectedMinutes')::bigint,0),digits)),0) from unnest(proposal_pools) pool) amount
        from jsonb_each_text(work->'shares')) parts where amount>0;
  end if;
  if source is null or not coalesce((source->>'sourceReady')::boolean,false) then proposal:=null;proposal_items:='[]';end if;
  result:=result||jsonb_build_object('proposedAllocations',proposal_items,'proposedRemainder',
    (proposal-coalesce((select sum((i->>'amount')::numeric) from jsonb_array_elements(proposal_items) i),0))::text);
  return result||jsonb_build_object('digest',md5(result::text));
end $$;
