-- The refresh RPC locks stage -> schedules -> deadlines. Serialize writers
-- on the same stage before touching either child table. Preserve the existing
-- authorization checks, function signatures, search paths and grants.
CREATE OR REPLACE FUNCTION public.bulk_set_project_task_deadline(p_project_id uuid, p_stage text, p_task_ids uuid[], p_target_status text, p_due_date date)
 RETURNS TABLE(id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare project_studio_id uuid; project_status text; project_archived_at date;
  selected_count integer;
begin
  if not private.is_configured_project_stage(p_project_id, p_stage)
    or p_target_status not in ('internal_review','review','completed')
    or p_due_date is null or coalesce(cardinality(p_task_ids),0)=0
    or cardinality(p_task_ids)>200
    or cardinality(p_task_ids)<>(select count(distinct task_id) from unnest(p_task_ids) as task_id) then
    raise exception 'Choose a valid task batch, workflow milestone, and deadline';
  end if;
  select studio_id,status,archived_at into project_studio_id,project_status,project_archived_at
  from public.projects where projects.id=p_project_id for update;
  if project_studio_id is null or not coalesce(private.is_studio_admin(project_studio_id),false) then
    raise exception 'Only active studio administrators can edit task deadlines';
  end if;
  if project_archived_at is not null or project_status='archived'
    or (project_status='completed' and private.is_project_progress_stage(p_project_id, p_stage)) then
    raise exception 'This project stage is read-only';
  end if;
  perform 1 from public.tasks task where task.id=any(p_task_ids) order by task.id for update;
  select count(*) into selected_count from public.tasks task
  where task.id=any(p_task_ids) and task.project_id=p_project_id and task.stage=p_stage;
  if selected_count<>cardinality(p_task_ids) then
    raise exception 'Every selected task must still be available in this project stage';
  end if;
  -- Reflow can shift both the internal deadline and later milestones.
  perform 1 from public.project_task_stage_columns
  where project_id=p_project_id and stage=p_stage for update;
  if p_target_status='internal_review' and exists (
    select 1 from public.task_schedules schedule join public.tasks task on task.id=schedule.task_id
    where schedule.task_id=any(p_task_ids) and (
      extract(isodow from p_due_date)>5
      or p_due_date<private.schedule_add_workdays(schedule.current_start,schedule.expected_workdays-1)
      or ((task.status in ('completed','cancelled') or exists (
        select 1 from public.task_status_periods
        where task_id=schedule.task_id and status='internal_review'
      )) and p_due_date<>schedule.current_due)
    )
  ) then raise exception 'Scheduled internal review deadline must remain feasible and preserve reached history'; end if;

  delete from public.task_deadlines deadline
  where deadline.task_id=any(p_task_ids) and deadline.target_status=p_target_status;
  return query insert into public.task_deadlines (task_id,target_status,due_date)
  select task_id,p_target_status,p_due_date from unnest(p_task_ids) as task_id
  returning task_deadlines.id;
  if p_target_status='internal_review' then
    update public.task_schedules set current_due=p_due_date
    where task_id=any(p_task_ids) and current_due is distinct from p_due_date;
    perform private.reflow_task_stage_schedule(p_project_id,p_stage);
  end if;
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
  -- Status and detail edits already take a stage lock through
  -- validate_task_stage_status. DELETE bypasses that trigger. Its FK cascades
  -- can remove schedule rows before the dependency trigger reflows successors.
  -- A multi-row delete may visit tasks in any order, so lock scheduled stages
  -- in the same order as refresh, before the first cascade in this project.
  if tg_op='DELETE' and exists (select 1 from public.task_schedules where task_id=old.id) then
    perform 1 from public.project_task_stage_columns c
    where c.project_id=v_project and exists (
      select 1 from public.task_schedules s
      where s.project_id=c.project_id and s.stage=c.stage
    ) order by c.stage for update of c;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
