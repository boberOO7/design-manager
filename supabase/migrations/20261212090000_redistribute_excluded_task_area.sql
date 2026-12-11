begin;

-- Keep the original completion credit separate from later share corrections.
alter table public.productivity_attributions
  add column redistributed_area_m2 numeric not null default 0 check (redistributed_area_m2 >= 0),
  add column effective_area_m2 numeric generated always as (
    case when area_excluded then 0 else credited_area_m2 + redistributed_area_m2 end
  ) stored;
grant select (effective_area_m2) on public.productivity_attributions to authenticated;

create function private.redistribute_excluded_direction_area(p_project uuid,p_direction uuid,p_role text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_role not in ('initial','final') then return; end if;

  -- The owning project lock serializes this calculation with task completion.
  perform 1 from public.projects where id=p_project for update;
  if not exists(select 1 from public.productivity_attributions a
    where a.project_id=p_project and a.direction_id=p_direction and a.productivity_role=p_role
      and a.source_type='task' and (a.area_excluded and a.credited_area_m2>0 or a.redistributed_area_m2>0))
    then return; end if;

  with history as (
    select distinct on (a.task_id) a.id,a.task_id,a.credited_area_m2,a.area_excluded
    from public.productivity_attributions a
    where a.project_id=p_project and a.direction_id=p_direction and a.productivity_role=p_role and a.source_type='task'
    order by a.task_id,a.created_at desc,a.id desc
  ), recorded as (
    select h.*, (not h.area_excluded and t.id is not null
      and t.status<>'cancelled' and t.include_in_productivity) as receives_share
    from history h left join public.tasks t on t.project_id=p_project and t.id=h.task_id
  ), pending as (
    select count(*) as count from public.tasks t
    join public.project_task_stage_columns s on s.project_id=t.project_id and s.stage=t.stage
    where t.project_id=p_project and s.direction_id=p_direction and s.productivity_role=p_role
      and t.status not in ('completed','cancelled') and t.include_in_productivity
      and not exists(select 1 from public.productivity_attributions a
        where a.project_id=t.project_id and a.task_id=t.id and a.source_type='task')
  ), share as (
    select trunc(coalesce(sum(r.credited_area_m2) filter (where r.area_excluded),0)
      / greatest(count(*) filter (where r.receives_share)+(select count from pending),1),12) as area
    from recorded r
  )
  update public.productivity_attributions a
  set redistributed_area_m2=case when r.receives_share then share.area else 0 end
  from recorded r cross join share where a.id=r.id
    and a.redistributed_area_m2 is distinct from case when r.receives_share then share.area else 0 end;
end $$;
revoke all on function private.redistribute_excluded_direction_area(uuid,uuid,text) from public,anon,authenticated;

create or replace function private.sync_task_productivity_area_exclusion() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.productivity_attributions a set area_excluded=not new.include_in_productivity
  from public.projects p
  where p.id=new.project_id and a.studio_id=p.studio_id
    and a.task_id=new.id and a.project_id=p.id and a.source_type='task'
    and a.area_excluded is distinct from (not new.include_in_productivity);

  perform private.redistribute_excluded_direction_area(s.project_id,s.direction_id,s.productivity_role)
  from (select distinct c.project_id,c.direction_id,c.productivity_role
    from public.project_task_stage_columns c where c.project_id=new.project_id and c.stage in (old.stage,new.stage)
      and c.productivity_role in ('initial','final')) s;
  return new;
end $$;

create or replace function private.record_task_productivity_attribution()returns trigger
language plpgsql security definer set search_path='' as $$
declare project public.projects; stage_row public.project_task_stage_columns; direction public.project_work_directions;
  contributor public.profiles; previous public.productivity_attributions; earned numeric; remaining integer;
  credit numeric; budget numeric; released numeric; release_remaining integer; redistributed numeric:=0;
begin
  if new.status='completed' and old.status is distinct from 'completed' then
    select * into project from public.projects where id=new.project_id for update;
    if new.assignee_id is null then return new; end if;
    if not private.is_active_project_task_assignee(new.project_id,new.assignee_id) then
      raise exception 'Attributed task completion requires an active project-member assignee'; end if;
    select * into previous from public.productivity_attributions
      where task_id=new.id and project_id=new.project_id and studio_id=project.studio_id and source_type='task'
      order by created_at desc,id desc limit 1;
    if previous.id is not null then
      update public.productivity_attributions set voided_at=null where id=previous.id;
      return new;
    end if;
    select * into stage_row from public.project_task_stage_columns where project_id=new.project_id and stage=new.stage;
    select * into direction from public.project_work_directions where id=stage_row.direction_id;
    if not new.include_in_productivity then
      credit:=0;
    elsif stage_row.productivity_role='visualization' then
      credit:=coalesce(new.completed_area_m2,0)*direction.complexity_coefficient;
    elsif stage_row.productivity_role in ('initial','final') then
      budget:=direction.equivalent_area_m2*private.direction_role_share(new.project_id,new.stage);
      select coalesce(sum(a.credited_area_m2),0),
        coalesce(sum(a.credited_area_m2) filter (where a.area_excluded),0)
          - coalesce(sum(a.redistributed_area_m2) filter (where not a.area_excluded),0)
      into earned,released from (
        select distinct on(task_id) task_id,credited_area_m2,area_excluded,redistributed_area_m2 from public.productivity_attributions
        where direction_id=direction.id and productivity_role=stage_row.productivity_role and source_type='task'
        order by task_id,created_at desc,id desc
      ) a;
      select count(*),count(*) filter (where t.status<>'completed' or t.id=new.id)
      into remaining,release_remaining from public.tasks t join public.project_task_stage_columns s on s.project_id=t.project_id and s.stage=t.stage
      where s.direction_id=direction.id and s.productivity_role=stage_row.productivity_role and t.status<>'cancelled' and t.include_in_productivity
        and not exists(select 1 from public.productivity_attributions a where a.task_id=t.id and a.project_id=t.project_id and a.source_type='task');
      credit:=case when remaining>0 then trunc(greatest(budget-earned,0)/remaining,12) else 0 end;
      if release_remaining>0 then redistributed:=trunc(greatest(released,0)/release_remaining,12); end if;
    else credit:=0; end if;
    select * into contributor from public.profiles where id=new.assignee_id;
    insert into public.productivity_attributions(studio_id,project_id,task_id,contributor_id,source_type,task_stage,credited_area_m2,completed_at,
      contributor_name,contributor_job_title,direction_id,productivity_role,source_area_m2,source_coefficient,source_components,task_title,area_excluded,redistributed_area_m2)
    values(project.studio_id,new.project_id,new.id,new.assignee_id,'task',new.stage,credit,
      coalesce(new.completed_at::timestamp at time zone 'Europe/Kyiv',now()),contributor.full_name,contributor.job_title,
      direction.id,stage_row.productivity_role,case when stage_row.productivity_role='visualization' then new.completed_area_m2 else direction.area_m2 end,direction.complexity_coefficient,
      case when stage_row.productivity_role in ('initial','final') then direction.area_components end,new.title,not new.include_in_productivity,redistributed);
  elsif old.status='completed' and new.status is distinct from 'completed' then
    update public.productivity_attributions set voided_at=now()
      where task_id=old.id and project_id=old.project_id and source_type='task' and voided_at is null;
  end if;
  return new;
end $$;

create or replace function public.get_direction_productivity_workload(p_project_ids uuid[])
returns table(task_id uuid,area_m2 numeric)
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or exists(select 1 from unnest(p_project_ids) requested(id) where not exists(
    select 1 from public.projects p where p.id=requested.id and private.is_studio_admin(p.studio_id)))
    then raise exception 'direction_not_admin' using errcode='42501'; end if;
  return query
  with history as (
    select distinct on(a.task_id) a.task_id,a.direction_id,a.productivity_role,a.credited_area_m2,a.area_excluded,a.redistributed_area_m2,a.effective_area_m2
    from public.productivity_attributions a where a.project_id=any(p_project_ids) and a.source_type='task'
    order by a.task_id,a.created_at desc,a.id desc
  ), earned as (
    select h.direction_id,h.productivity_role,sum(h.credited_area_m2) area,
      coalesce(sum(h.credited_area_m2) filter (where h.area_excluded),0)
        - coalesce(sum(h.redistributed_area_m2) filter (where not h.area_excluded),0) released
    from history h group by h.direction_id,h.productivity_role
  ), remaining as (
    select s.direction_id,s.productivity_role,count(*) count,
      count(*) filter (where t.status<>'completed') release_count from public.tasks t
    join public.project_task_stage_columns s on s.project_id=t.project_id and s.stage=t.stage
    where t.project_id=any(p_project_ids) and t.status<>'cancelled' and t.include_in_productivity and not exists(select 1 from history h where h.task_id=t.id)
    group by s.direction_id,s.productivity_role
  )
  select t.id,case when not p.include_in_productivity then 0
    when h.task_id is not null then h.effective_area_m2
    when not t.include_in_productivity then 0
    when s.productivity_role='visualization' then coalesce(t.completed_area_m2,0)*d.complexity_coefficient
    when s.productivity_role in ('initial','final') then
      trunc(greatest(d.equivalent_area_m2*private.direction_role_share(t.project_id,t.stage)-coalesce(e.area,0),0)/greatest(coalesce(r.count,1),1),12)
      + trunc(greatest(coalesce(e.released,0),0)/greatest(coalesce(r.release_count,1),1),12)
    else 0 end
  from public.tasks t join public.projects p on p.id=t.project_id
  join public.project_task_stage_columns s on s.project_id=t.project_id and s.stage=t.stage
  join public.project_work_directions d on d.id=s.direction_id
  left join history h on h.task_id=t.id
  left join earned e on e.direction_id=d.id and e.productivity_role=s.productivity_role
  left join remaining r on r.direction_id=d.id and r.productivity_role=s.productivity_role
  where t.project_id=any(p_project_ids) and t.status not in ('completed','cancelled');
end $$;

create or replace function private.finance_payroll_period_basis(p_studio uuid,p_obligation uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare o public.finance_obligations; t public.finance_schedule_terms; sources jsonb:='[]'; area numeric:=0;
  calculated numeric; digits integer; snapshot jsonb;
begin
  select * into o from public.finance_obligations where studio_id=p_studio and id=p_obligation and kind='payroll';
  if not found then raise exception 'finance_obligation_invalid';end if;
  select * into t from public.finance_schedule_terms where studio_id=p_studio and id=o.terms_id;
  select minor_units into digits from public.finance_currencies where code=t.currency;
  if t.pay_method='per_m2' then
    select coalesce(sum(a.effective_area_m2),0),coalesce(jsonb_agg(jsonb_build_object(
      'id',a.id,'projectId',a.project_id,'taskId',a.task_id,'projectName',p.name,'taskTitle',task.title,
      'stage',a.task_stage,'sourceType',a.source_type,'completedAt',a.completed_at,'area',a.effective_area_m2::text)
      order by a.completed_at,a.id),'[]') into area,sources
    from public.productivity_attributions a
    left join public.projects p on p.studio_id=a.studio_id and p.id=a.project_id
    left join public.tasks task on task.project_id=a.project_id and task.id=a.task_id
    where a.studio_id=p_studio and a.contributor_id=o.employee_id and a.voided_at is null
      and a.completed_at>=o.period_start::timestamp at time zone 'Europe/Kyiv'
      and a.completed_at<(o.period_end+1)::timestamp at time zone 'Europe/Kyiv'
      and a.effective_area_m2>0 and coalesce(p.include_in_productivity,true);
    calculated:=round(area*t.rate_per_m2,digits);
  else calculated:=t.amount;end if;
  snapshot:=jsonb_build_object('termsId',t.id,'payMethod',t.pay_method,'rate',t.rate_per_m2::text,
    'currency',t.currency,'basis',t.basis,'periodStart',o.period_start,'periodEnd',o.period_end,
    'area',area::text,'calculatedAmount',calculated::text,'sources',sources);
  return snapshot||jsonb_build_object('digest',md5(snapshot::text));
end $$;

create or replace function private.refresh_finance_piecework_attribution() returns trigger
language plpgsql security definer set search_path='' as $$
declare context record;
begin
  if tg_op='UPDATE' and row(new.studio_id,new.contributor_id,new.credited_area_m2,new.completed_at,new.voided_at,new.area_excluded,new.redistributed_area_m2)
    is not distinct from row(old.studio_id,old.contributor_id,old.credited_area_m2,old.completed_at,old.voided_at,old.area_excluded,old.redistributed_area_m2) then return null;end if;
  for context in select distinct v.studio,v.employee,date_trunc('month',v.completed at time zone 'Europe/Kyiv')::date as month
    from (values(new.studio_id,new.contributor_id,new.completed_at),(old.studio_id,old.contributor_id,old.completed_at)) v(studio,employee,completed)
    where v.studio is not null order by studio,employee,month loop
    perform private.refresh_finance_piecework_period(context.studio,context.employee,context.month);
  end loop;
  return null;
end $$;

-- Apply the correction to area exclusions saved before this migration.
do $$
declare cohort record;
begin
  for cohort in
    select distinct a.project_id,a.direction_id,a.productivity_role
    from public.productivity_attributions a
    where a.source_type='task' and a.area_excluded and a.credited_area_m2>0
      and a.direction_id is not null and a.productivity_role in ('initial','final')
    order by a.project_id,a.direction_id,a.productivity_role
  loop
    perform private.redistribute_excluded_direction_area(cohort.project_id,cohort.direction_id,cohort.productivity_role);
  end loop;
end $$;

notify pgrst,'reload schema';
commit;
