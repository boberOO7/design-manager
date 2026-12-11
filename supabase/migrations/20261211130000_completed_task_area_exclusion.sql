begin;

alter table public.productivity_attributions
  add column area_excluded boolean not null default false;
grant select (area_excluded) on public.productivity_attributions to authenticated;

create or replace function private.guard_task_productivity_setting() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  project public.projects;
begin
  select * into project from public.projects where id=old.project_id for update;
  if not coalesce(private.is_studio_admin(project.studio_id), false) then
    raise insufficient_privilege using message='Only administrators may change task productivity';
  end if;
  if project.status='archived' or project.archived_at is not null then
    raise exception 'Archived project tasks are read-only';
  end if;
  if old.status='cancelled' then
    raise exception 'task_productivity_locked';
  end if;
  return new;
end $$;

-- Store the exclusion with the frozen credit so it survives reconfirmation and
-- task deletion. Allocation continues to reserve the original recorded area.
create function private.sync_task_productivity_area_exclusion() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  update public.productivity_attributions a set area_excluded=not new.include_in_productivity
  from public.projects p
  where p.id=new.project_id and a.studio_id=p.studio_id
    and a.task_id=new.id and a.project_id=p.id and a.source_type='task'
    and a.area_excluded is distinct from (not new.include_in_productivity);
  return new;
end $$;
revoke all on function private.sync_task_productivity_area_exclusion() from public, anon, authenticated;
create trigger sync_task_productivity_area_exclusion after update of include_in_productivity on public.tasks
for each row when (old.include_in_productivity is distinct from new.include_in_productivity)
execute function private.sync_task_productivity_area_exclusion();

create function private.is_task_completion_accounting_edit(p_old public.tasks,p_new public.tasks) returns boolean
language sql stable set search_path='' as $$
  select p_old.status='completed' and p_new.status='completed'
    and (p_old.completed_at,p_old.include_in_productivity) is distinct from (p_new.completed_at,p_new.include_in_productivity)
    and (to_jsonb(p_old)-array['completed_at','include_in_productivity','updated_at'])
      = (to_jsonb(p_new)-array['completed_at','include_in_productivity','updated_at']);
$$;
revoke all on function private.is_task_completion_accounting_edit(public.tasks,public.tasks) from public, anon, authenticated;

create or replace function private.update_task_details_with_collaborators(
  p_task_id uuid,
  p_task jsonb,
  p_collaborator_ids uuid[] default '{}',
  p_deadlines jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task_project_id uuid;
  task_studio_id uuid;
  task_status text;
  project_status text;
  project_archived_at date;
  requested_id uuid;
  completion_date date;
  include_area boolean;
begin
  select task.project_id, project.studio_id, task.status, project.status, project.archived_at
  into task_project_id, task_studio_id, task_status, project_status, project_archived_at
  from public.tasks as task
  inner join public.projects as project on project.id = task.project_id
  where task.id = p_task_id
  for update of task;

  if task_project_id is null or (select auth.uid()) is null or not private.is_studio_admin(task_studio_id) then
    raise exception 'Only active studio administrators can edit task details';
  end if;
  if p_task ? 'include_in_productivity' and jsonb_typeof(p_task->'include_in_productivity') <> 'boolean' then
    raise exception 'Choose a valid task productivity setting';
  end if;
  if p_task ?| array['completed_at','include_in_productivity']
    and (p_task-array['completed_at','include_in_productivity'])='{}'::jsonb then
    if project_status = 'archived' or project_archived_at is not null then
      raise exception 'Archived project tasks are read-only';
    end if;
    if task_status <> 'completed' then
      if p_task ? 'completed_at' then raise exception 'Only completed tasks may have a completion date'; end if;
      raise exception 'Only completed tasks may have completion accounting corrections';
    end if;
    if p_task ? 'completed_at' then
      completion_date := nullif(p_task ->> 'completed_at', '')::date;
      if completion_date is null then
        raise exception 'Only completed tasks may have a completion date';
      end if;
      if completion_date > current_date then
        raise exception 'Task completion date cannot be in the future';
      end if;
    end if;
    include_area := (p_task ->> 'include_in_productivity')::boolean;
    update public.tasks as task set
      completed_at = coalesce(completion_date, task.completed_at),
      include_in_productivity = coalesce(include_area, task.include_in_productivity)
    where task.id = p_task_id
      and (task.completed_at,task.include_in_productivity) is distinct from
        (coalesce(completion_date,task.completed_at),coalesce(include_area,task.include_in_productivity));
    return;
  end if;
  if p_task ? 'completed_at' then
    if task_status <> 'completed' or nullif(p_task ->> 'completed_at', '') is null then
      raise exception 'Only completed tasks may have a completion date';
    end if;
    if (p_task ->> 'completed_at')::date > current_date then
      raise exception 'Task completion date cannot be in the future';
    end if;
  end if;
  if p_deadlines is not null and jsonb_typeof(p_deadlines) <> 'array' then raise exception 'Task deadlines must be an array'; end if;
  if p_deadlines is not null and exists (
    select 1
    from jsonb_to_recordset(p_deadlines) as deadline(target_status text, due_date date)
    where deadline.target_status not in ('internal_review', 'review', 'completed')
       or deadline.due_date is null
  ) then raise exception 'Task deadlines must use a workflow milestone and valid date'; end if;
  if p_deadlines is not null and (select count(*) from jsonb_to_recordset(p_deadlines) as deadline(target_status text, due_date date))
     <> (select count(distinct deadline.target_status) from jsonb_to_recordset(p_deadlines) as deadline(target_status text, due_date date)) then
    raise exception 'Task deadlines must be unique per workflow milestone';
  end if;
  if cardinality(p_collaborator_ids) <> cardinality(array(select distinct unnest(p_collaborator_ids))) then
    raise exception 'Task co-assignees must be unique';
  end if;
  foreach requested_id in array p_collaborator_ids loop
    if not private.is_active_task_collaborator(task_project_id, requested_id) then
      raise exception 'Task co-assignee must be an active project member';
    end if;
  end loop;
  if nullif(p_task ->> 'assignee_id', '') is not null and nullif(p_task ->> 'assignee_id', '')::uuid = any(p_collaborator_ids) then
    p_collaborator_ids := array_remove(p_collaborator_ids, nullif(p_task ->> 'assignee_id', '')::uuid);
  end if;

  update public.tasks as task set
    title = p_task ->> 'title',
    description = nullif(p_task ->> 'description', ''),
    assignee_id = nullif(p_task ->> 'assignee_id', '')::uuid,
    priority = p_task ->> 'priority',
    completed_area_m2 = nullif(p_task ->> 'completed_area_m2', '')::numeric,
    include_in_productivity = coalesce((p_task->>'include_in_productivity')::boolean, task.include_in_productivity),
    progress_weight = (p_task ->> 'progress_weight')::numeric,
    stage = p_task ->> 'stage',
    completed_at = case
      when p_task ? 'completed_at' then (p_task ->> 'completed_at')::date
      else task.completed_at
    end
  where id = p_task_id;

  delete from public.task_collaborators where task_id = p_task_id and not (user_id = any(p_collaborator_ids));
  insert into public.task_collaborators (task_id, user_id)
  select p_task_id, unnest(p_collaborator_ids) on conflict (task_id, user_id) do nothing;

  if p_deadlines is not null then
    delete from public.task_deadlines where task_id = p_task_id;
    insert into public.task_deadlines (task_id, target_status, due_date)
    select p_task_id, deadline.target_status, deadline.due_date
    from jsonb_to_recordset(p_deadlines) as deadline(target_status text, due_date date);
  end if;
end;
$$;

CREATE OR REPLACE FUNCTION private.enforce_task_edit_permissions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  project_status text;
  task_studio_id uuid;
  is_admin boolean;
  is_completion_accounting_edit boolean;
begin
  select project.status, project.studio_id into project_status, task_studio_id
  from public.projects as project where project.id = old.project_id;

  if project_status is null or project_status = 'archived' then raise exception 'Archived projects are read-only'; end if;
  is_admin := coalesce(private.is_studio_admin(task_studio_id), false);
  is_completion_accounting_edit := is_admin and private.is_task_completion_accounting_edit(old,new);
  if project_status = 'completed'
    and (private.is_project_progress_stage(old.project_id, old.stage) or private.is_project_progress_stage(new.project_id, new.stage))
    and not is_completion_accounting_edit then
    raise exception 'Completed production tasks are read-only until the project is reopened';
  end if;

  if new.completed_at is distinct from old.completed_at then
    if not is_admin then raise exception 'Only administrators may edit task completion dates'; end if;
    if old.status <> 'completed' or new.status <> 'completed' or new.completed_at is null then
      raise exception 'Only completed tasks may have a completion date';
    end if;
    if new.completed_at > current_date then
      raise exception 'Task completion date cannot be in the future';
    end if;
  end if;

  if new.project_id is distinct from old.project_id
    or new.created_by is distinct from old.created_by
    or new.created_at is distinct from old.created_at
    or new.start_date is distinct from old.start_date then
    raise exception 'Task field is not editable';
  end if;
  if not is_admin and (
    new.title is distinct from old.title
    or new.description is distinct from old.description
    or new.assignee_id is distinct from old.assignee_id
    or new.priority is distinct from old.priority
    or new.due_date is distinct from old.due_date
    or new.completed_area_m2 is distinct from old.completed_area_m2
    or new.progress_weight is distinct from old.progress_weight
    or new.stage is distinct from old.stage
  ) then raise exception 'Only administrators may edit task details'; end if;
  if is_admin and new.assignee_id is not null and new.assignee_id is distinct from old.assignee_id
    and not private.is_active_project_task_assignee(old.project_id, new.assignee_id) then
    raise exception 'Task assignee must be an active project member';
  end if;
  if is_admin and new.assignee_id is null and new.assignee_id is distinct from old.assignee_id and exists (
    select 1 from public.project_members pm
    join public.projects p on p.id = pm.project_id
    where pm.project_id = old.project_id and pm.user_id = old.assignee_id and pm.is_active
      and not exists (select 1 from private.studio_member_removal_unassignment_permits permit where permit.studio_id = p.studio_id and permit.user_id = old.assignee_id)
  ) then raise exception 'Active project tasks cannot be manually unassigned'; end if;
  return new;
end;
$function$;

create or replace function private.guard_direction_task_lifecycle() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_project uuid; v_stage text; v_status text; v_kind text; completion_accounting_only boolean:=false;
begin
  if tg_op='DELETE' then v_project:=old.project_id; v_stage:=old.stage;
  else v_project:=new.project_id; v_stage:=new.stage; end if;
  perform 1 from public.projects where id=v_project for update;
  if tg_op='UPDATE' then
    completion_accounting_only:=private.is_task_completion_accounting_edit(old,new);
    if (new.project_id,new.stage) is distinct from (old.project_id,old.stage) and exists(
      select 1 from public.project_task_stage_columns s join public.project_work_directions d on d.id=s.direction_id
      where s.project_id=old.project_id and s.stage=old.stage and s.kind='work' and d.status='completed') then
      raise exception 'direction_completed_read_only'; end if;
  end if;
  select d.status,s.kind into v_status,v_kind from public.project_task_stage_columns s
    join public.project_work_directions d on d.id=s.direction_id where s.project_id=v_project and s.stage=v_stage;
  if v_status='completed' and v_kind='work' and not completion_accounting_only then raise exception 'direction_completed_read_only'; end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;

create or replace function private.log_task_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  project_studio_id uuid;
  activity_changes jsonb := '{}'::jsonb;
begin
  select studio_id into project_studio_id from public.projects where id = coalesce(new.project_id, old.project_id);
  if tg_op = 'INSERT' then
    perform private.record_project_activity(project_studio_id, new.project_id, 'task_created', 'task', new.id,
      jsonb_strip_nulls(jsonb_build_object('status', new.status, 'priority', new.priority, 'assignee_id', new.assignee_id, 'due_date', new.due_date)));
    return new;
  end if;
  if new.status is distinct from old.status then activity_changes := activity_changes || jsonb_build_object('status', jsonb_build_object('from', old.status, 'to', new.status)); end if;
  if new.assignee_id is distinct from old.assignee_id then activity_changes := activity_changes || jsonb_build_object('assignee_id', jsonb_build_object('from', old.assignee_id, 'to', new.assignee_id)); end if;
  if new.priority is distinct from old.priority then activity_changes := activity_changes || jsonb_build_object('priority', jsonb_build_object('from', old.priority, 'to', new.priority)); end if;
  if new.due_date is distinct from old.due_date then activity_changes := activity_changes || jsonb_build_object('due_date', jsonb_build_object('from', old.due_date, 'to', new.due_date)); end if;
  if new.completed_at is distinct from old.completed_at then activity_changes := activity_changes || jsonb_build_object('completed_at', jsonb_build_object('from', old.completed_at, 'to', new.completed_at)); end if;
  if new.include_in_productivity is distinct from old.include_in_productivity then
    activity_changes := activity_changes || jsonb_build_object('include_in_productivity',
      jsonb_build_object('from', old.include_in_productivity, 'to', new.include_in_productivity));
  end if;
  if activity_changes <> '{}'::jsonb then
    perform private.record_project_activity(project_studio_id, new.project_id, 'task_updated', 'task', new.id, activity_changes);
  end if;
  return new;
end;
$$;

create or replace function public.get_direction_productivity_workload(p_project_ids uuid[])
returns table(task_id uuid,area_m2 numeric)
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or exists(select 1 from unnest(p_project_ids) requested(id) where not exists(
    select 1 from public.projects p where p.id=requested.id and private.is_studio_admin(p.studio_id)))
    then raise exception 'direction_not_admin' using errcode='42501'; end if;
  return query
  with history as (
    select distinct on(a.task_id) a.task_id,a.direction_id,a.productivity_role,a.credited_area_m2,a.area_excluded
    from public.productivity_attributions a where a.project_id=any(p_project_ids) and a.source_type='task'
    order by a.task_id,a.created_at desc,a.id desc
  ), earned as (
    select h.direction_id,h.productivity_role,sum(h.credited_area_m2) area from history h group by h.direction_id,h.productivity_role
  ), remaining as (
    select s.direction_id,s.productivity_role,count(*) count from public.tasks t
    join public.project_task_stage_columns s on s.project_id=t.project_id and s.stage=t.stage
    where t.project_id=any(p_project_ids) and t.status<>'cancelled' and t.include_in_productivity and not exists(select 1 from history h where h.task_id=t.id)
    group by s.direction_id,s.productivity_role
  )
  select t.id,case when not p.include_in_productivity then 0
    when h.task_id is not null then case when h.area_excluded then 0 else h.credited_area_m2 end
    when not t.include_in_productivity then 0
    when s.productivity_role='visualization' then coalesce(t.completed_area_m2,0)*d.complexity_coefficient
    when s.productivity_role in ('initial','final') then
      trunc(greatest(d.equivalent_area_m2*private.direction_role_share(t.project_id,t.stage)-coalesce(e.area,0),0)/greatest(coalesce(r.count,1),1),12)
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
    select coalesce(sum(a.credited_area_m2),0),coalesce(jsonb_agg(jsonb_build_object(
      'id',a.id,'projectId',a.project_id,'taskId',a.task_id,'projectName',p.name,'taskTitle',task.title,
      'stage',a.task_stage,'sourceType',a.source_type,'completedAt',a.completed_at,'area',a.credited_area_m2::text)
      order by a.completed_at,a.id),'[]') into area,sources
    from public.productivity_attributions a
    left join public.projects p on p.studio_id=a.studio_id and p.id=a.project_id
    left join public.tasks task on task.project_id=a.project_id and task.id=a.task_id
    where a.studio_id=p_studio and a.contributor_id=o.employee_id and a.voided_at is null
      and a.completed_at>=o.period_start::timestamp at time zone 'Europe/Kyiv'
      and a.completed_at<(o.period_end+1)::timestamp at time zone 'Europe/Kyiv'
      and a.credited_area_m2>0 and not a.area_excluded and coalesce(p.include_in_productivity,true);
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
  if tg_op='UPDATE' and row(new.studio_id,new.contributor_id,new.credited_area_m2,new.completed_at,new.voided_at,new.area_excluded)
    is not distinct from row(old.studio_id,old.contributor_id,old.credited_area_m2,old.completed_at,old.voided_at,old.area_excluded) then return null;end if;
  for context in select distinct v.studio,v.employee,date_trunc('month',v.completed at time zone 'Europe/Kyiv')::date as month
    from (values(new.studio_id,new.contributor_id,new.completed_at),(old.studio_id,old.contributor_id,old.completed_at)) v(studio,employee,completed)
    where v.studio is not null order by studio,employee,month loop
    perform private.refresh_finance_piecework_period(context.studio,context.employee,context.month);
  end loop;
  return null;
end $$;

notify pgrst,'reload schema';
commit;
