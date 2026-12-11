begin;

-- Design and drawings each earn the full conditional area of a facade.
create or replace function private.direction_role_share(p_project_id uuid,p_stage text) returns numeric
language sql stable security definer set search_path='' as $$
  select case
    when d.kind='facade' and s.productivity_role in ('initial','final') then 1
    when s.productivity_role='initial' then st.productivity_stage_1_percent/100
    when s.productivity_role='final' then (100-st.productivity_stage_1_percent)/100
    else 0
  end
  from public.project_task_stage_columns s
  join public.project_work_directions d on d.id=s.direction_id
  join public.projects p on p.id=s.project_id
  join public.studios st on st.id=p.studio_id
  where s.project_id=p_project_id and s.stage=p_stage;
$$;

alter table public.productivity_attributions add column task_title text;
grant select(task_title) on public.productivity_attributions to authenticated;

-- Existing task titles can be retained if the task is still present.
update public.productivity_attributions a set task_title=t.title
from public.tasks t
where a.source_type='task' and a.task_id=t.id and a.project_id=t.project_id;

create or replace function private.record_task_productivity_attribution()returns trigger
language plpgsql security definer set search_path='' as $$
declare project public.projects; stage_row public.project_task_stage_columns; direction public.project_work_directions;
  contributor public.profiles; previous public.productivity_attributions; earned numeric; remaining integer; credit numeric; budget numeric;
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
      select coalesce(sum(a.credited_area_m2),0) into earned from (
        select distinct on(task_id) task_id,credited_area_m2 from public.productivity_attributions
        where direction_id=direction.id and productivity_role=stage_row.productivity_role and source_type='task'
        order by task_id,created_at desc,id desc
      ) a;
      select count(*) into remaining from public.tasks t join public.project_task_stage_columns s on s.project_id=t.project_id and s.stage=t.stage
      where s.direction_id=direction.id and s.productivity_role=stage_row.productivity_role and t.status<>'cancelled' and t.include_in_productivity
        and not exists(select 1 from public.productivity_attributions a where a.task_id=t.id and a.project_id=t.project_id and a.source_type='task');
      credit:=case when remaining>0 then trunc(greatest(budget-earned,0)/remaining,12) else 0 end;
    else credit:=0; end if;
    select * into contributor from public.profiles where id=new.assignee_id;
    insert into public.productivity_attributions(studio_id,project_id,task_id,contributor_id,source_type,task_stage,credited_area_m2,completed_at,
      contributor_name,contributor_job_title,direction_id,productivity_role,source_area_m2,source_coefficient,source_components,task_title)
    values(project.studio_id,new.project_id,new.id,new.assignee_id,'task',new.stage,credit,
      coalesce(new.completed_at::timestamp at time zone 'Europe/Kyiv',now()),contributor.full_name,contributor.job_title,
      direction.id,stage_row.productivity_role,case when stage_row.productivity_role='visualization' then new.completed_area_m2 else direction.area_m2 end,direction.complexity_coefficient,
      case when stage_row.productivity_role in ('initial','final') then direction.area_components end,new.title);
  elsif old.status='completed' and new.status is distinct from 'completed' then
    update public.productivity_attributions set voided_at=now()
      where task_id=old.id and project_id=old.project_id and source_type='task' and voided_at is null;
  end if;
  return new;
end $$;

create or replace function public.save_project_work_direction(p_project_id uuid,p_input jsonb,p_expected_version integer)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; v_kind text:=p_input->>'kind';
begin
  if p_input ? 'kind' and v_kind is not null and v_kind not in ('interior','facade','landscape','architecture','exterior','custom') then
    raise exception 'direction_invalid'; end if;
  result:=private.save_project_work_direction(p_project_id,p_input,p_expected_version);
  if p_input->>'intent'='save' then
    if p_input ? 'kind' then update public.project_work_directions set kind=v_kind where id=result; end if;
    if p_input->>'useDefaultName'='true' then update public.project_work_directions set name=null where id=result; end if;
    if nullif(p_input->>'id','') is null and nullif(p_input->>'templateId','') is not null
      and exists(select 1 from public.tasks t join public.project_task_stage_columns s on s.project_id=t.project_id and s.stage=t.stage where s.direction_id=result) then
      delete from public.project_task_stage_columns s where s.direction_id=result
        and not exists(select 1 from public.tasks t where t.project_id=s.project_id and t.stage=s.stage);
      -- A two-stage facade template may carry the generic second-stage role.
      if v_kind='facade' and (
        select array_agg(s.productivity_role order by s.display_order)
        from public.project_task_stage_columns s where s.direction_id=result and s.kind='work'
      )=array['initial','visualization']::text[] then
        update public.project_task_stage_columns set productivity_role='final'
        where direction_id=result and productivity_role='visualization';
      end if;
    elsif v_kind='facade' and nullif(p_input->>'id','') is null and nullif(p_input->>'templateId','') is null then
      -- Default facade stages place the two full-area roles first.
      update public.project_task_stage_columns
      set productivity_role=case productivity_role when 'visualization' then 'final' else 'visualization' end
      where direction_id=result and productivity_role in ('visualization','final');
    end if;
  end if;
  return result;
end $$;

notify pgrst,'reload schema';
commit;
