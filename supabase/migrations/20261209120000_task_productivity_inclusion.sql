alter table public.tasks
  add column include_in_productivity boolean not null default true;
alter table public.project_template_tasks
  add column include_in_productivity boolean not null default true;

grant select (include_in_productivity), insert (include_in_productivity)
  on public.tasks to authenticated;

create function private.guard_task_productivity_setting() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  studio uuid;
begin
  select studio_id into studio from public.projects where id=old.project_id;
  if not coalesce(private.is_studio_admin(studio), false) then
    raise insufficient_privilege using message='Only administrators may change task productivity';
  end if;
  if old.status in ('completed','cancelled') or exists (
    select 1 from public.productivity_attributions a
    where a.task_id=old.id and a.project_id=old.project_id and a.source_type='task'
  ) then
    raise exception 'task_productivity_locked';
  end if;
  return new;
end $$;

revoke all on function private.guard_task_productivity_setting() from public, anon, authenticated;
create trigger guard_task_productivity_setting before update of include_in_productivity on public.tasks
for each row when (old.include_in_productivity is distinct from new.include_in_productivity)
execute function private.guard_task_productivity_setting();

create or replace function public.create_task_with_checklist(p_task jsonb, p_checklist_items jsonb default '[]'::jsonb)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  new_task_id uuid;
  task_project_id uuid := (p_task ->> 'project_id')::uuid;
  collaborator_ids uuid[];
  requested_id uuid;
begin
  if p_task ? 'include_in_productivity' and jsonb_typeof(p_task->'include_in_productivity') <> 'boolean' then
    raise exception 'Choose a valid task productivity setting';
  end if;
  if jsonb_typeof(coalesce(p_task -> 'collaborator_ids', '[]'::jsonb)) <> 'array' then raise exception 'Task co-assignees must be an array'; end if;
  select coalesce(array_agg(value::uuid), '{}'::uuid[]) into collaborator_ids
  from jsonb_array_elements_text(coalesce(p_task -> 'collaborator_ids', '[]'::jsonb));
  if cardinality(collaborator_ids) <> cardinality(array(select distinct unnest(collaborator_ids))) then raise exception 'Task co-assignees must be unique'; end if;
  foreach requested_id in array collaborator_ids loop
    if not private.is_active_task_collaborator(task_project_id, requested_id) then raise exception 'Task co-assignee must be an active project member'; end if;
  end loop;
  if p_task ? 'deadlines' and jsonb_typeof(p_task -> 'deadlines') <> 'array' then raise exception 'Task deadlines must be an array'; end if;
  if p_task ? 'deadlines' and exists (
    select 1 from jsonb_to_recordset(p_task -> 'deadlines') as deadline(target_status text, due_date date)
    where deadline.target_status not in ('internal_review', 'review', 'completed') or deadline.due_date is null
  ) then raise exception 'Task deadlines must use a workflow milestone and valid date'; end if;
  if p_task ? 'deadlines' and (select count(*) from jsonb_to_recordset(p_task -> 'deadlines') as deadline(target_status text, due_date date))
    <> (select count(distinct deadline.target_status) from jsonb_to_recordset(p_task -> 'deadlines') as deadline(target_status text, due_date date)) then
    raise exception 'Task deadlines must be unique per workflow milestone';
  end if;
  insert into public.tasks (project_id, title, description, priority, assignee_id, created_by, completed_area_m2, progress_weight, stage, status, checklist_template_id, include_in_productivity)
  values (task_project_id, p_task ->> 'title', nullif(p_task ->> 'description', ''), p_task ->> 'priority', (p_task ->> 'assignee_id')::uuid, auth.uid(), nullif(p_task ->> 'completed_area_m2', '')::numeric, coalesce(nullif(p_task ->> 'progress_weight', '')::numeric, 1), coalesce(nullif(p_task ->> 'stage', ''), 'stage_1'), 'todo', nullif(p_task ->> 'checklist_template_id', '')::uuid,
    coalesce((p_task->>'include_in_productivity')::boolean, true)) returning id into new_task_id;
  insert into public.task_collaborators (task_id, user_id)
  select new_task_id, collaborator_id
  from unnest(collaborator_ids) as collaborator_id
  where collaborator_id <> (p_task ->> 'assignee_id')::uuid
  on conflict (task_id, user_id) do nothing;
  if p_task ? 'deadlines' then
    insert into public.task_deadlines (task_id, target_status, due_date)
    select new_task_id, deadline.target_status, deadline.due_date
    from jsonb_to_recordset(p_task -> 'deadlines') as deadline(target_status text, due_date date);
  elsif nullif(p_task ->> 'due_date', '') is not null then
    insert into public.task_deadlines (task_id, target_status, due_date) values (new_task_id, 'completed', (p_task ->> 'due_date')::date);
  end if;
  insert into public.task_checklist_items (task_id, title, weight, position)
  select new_task_id, item.title, item.weight, 0 from (select value ->> 'title' as title, (value ->> 'weight')::numeric as weight, ordinality from jsonb_array_elements(p_checklist_items) with ordinality) as item
  where char_length(btrim(item.title)) between 1 and 200 and item.weight > 0 and item.weight <= 1000 and trunc(item.weight) = item.weight order by item.ordinality;
  if jsonb_array_length(p_checklist_items) <> (select count(*) from public.task_checklist_items where task_id = new_task_id) then raise exception 'Checklist items must have a title and a whole-number weight from 1 to 1000'; end if;
  return new_task_id;
end;
$$;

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
  if p_task ? 'completed_at' and (select count(*) from jsonb_object_keys(p_task)) = 1 then
    if project_status = 'archived' or project_archived_at is not null then
      raise exception 'Archived project tasks are read-only';
    end if;
    if task_status <> 'completed' or nullif(p_task ->> 'completed_at', '') is null then
      raise exception 'Only completed tasks may have a completion date';
    end if;
    if (p_task ->> 'completed_at')::date > current_date then
      raise exception 'Task completion date cannot be in the future';
    end if;
    update public.tasks set completed_at = (p_task ->> 'completed_at')::date where id = p_task_id;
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

create or replace function private.save_project_template(
  p_studio_id uuid, p_project_type text, p_name text, p_is_active boolean,
  p_is_default boolean, p_tasks jsonb, p_template_id uuid default null, p_stage_progress_methods jsonb default null,
  p_stage_names jsonb default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  saved_template_id uuid;
  existing_task_settings jsonb;
  normalized_name text := btrim(p_name);
begin
  if not coalesce(private.is_studio_admin(p_studio_id), false) then raise exception 'Only studio administrators can manage project templates'; end if;
  if p_stage_progress_methods is not null and not private.valid_stage_progress_methods(p_stage_progress_methods) then
    raise exception 'Choose valid template progress methods'; end if;
  if p_stage_names is not null and not private.valid_template_stage_names(p_stage_names) then
    raise exception 'Choose valid template stage names'; end if;
  if p_project_type not in ('private','commercial','horeca','medical','other') then raise exception 'Choose a valid project type'; end if;
  if char_length(normalized_name) not between 1 and 120 or jsonb_typeof(p_tasks) <> 'array' then raise exception 'Provide a valid template name and task list'; end if;
  if exists (
    select 1 from jsonb_array_elements(p_tasks) as item(value)
    where value ? 'include_in_productivity' and (
      jsonb_typeof(value->'include_in_productivity') <> 'boolean'
      or private.ai_integration_domain_intent_id() is not null
    )
  ) then raise exception 'Choose a valid task productivity setting in StudioFlow'; end if;
  if p_is_default and not p_is_active then raise exception 'A default template must be active'; end if;
  if exists (
    select 1 from jsonb_to_recordset(p_tasks) as task(stage text, title text, priority text,
      checklist_template_id uuid, expected_workdays integer, depends_on_positions integer[], dependency_mode text)
    where task.stage not in ('stage_1','stage_2','stage_3','stage_4')
      or char_length(btrim(coalesce(task.title,''))) not between 1 and 200
      or task.priority not in ('low','normal','high','urgent')
      or task.expected_workdays <= 0
      or (task.dependency_mode is not null and task.dependency_mode not in ('after_previous','independent','custom'))
      or (task.checklist_template_id is not null and not exists (
        select 1 from public.checklist_templates checklist
        where checklist.id = task.checklist_template_id and checklist.studio_id = p_studio_id
      ))
  ) then raise exception 'Each template task needs a valid stage, title, duration, and checklist template'; end if;
  if exists (
    with input as (
      select ordinality::integer - 1 as position, task.stage, task.expected_workdays,
        coalesce(task.depends_on_positions, '{}'::integer[]) as dependencies,
        coalesce(task.dependency_mode, case
          when cardinality(coalesce(task.depends_on_positions, '{}'::integer[]))>0 then 'custom'
          else 'independent' end) as mode,
        lag(ordinality::integer - 1) over (partition by task.stage order by ordinality) as previous_position,
        lag(task.expected_workdays) over (partition by task.stage order by ordinality) as previous_duration
      from rows from (jsonb_to_recordset(p_tasks) as (
        stage text, expected_workdays integer, depends_on_positions integer[], dependency_mode text
      )) with ordinality as task(stage, expected_workdays, depends_on_positions, dependency_mode, ordinality)
    )
    select 1 from input child
    where child.mode not in ('after_previous','independent','custom')
      or (child.mode='independent' and cardinality(child.dependencies)>0)
      or (child.expected_workdays is null and cardinality(child.dependencies)>0)
      or (child.mode='custom' and child.expected_workdays is not null and cardinality(child.dependencies)=0)
      or (child.mode='after_previous' and child.expected_workdays is not null
        and (child.previous_position is null or child.previous_duration is null
          or child.dependencies<>array[child.previous_position]))
  ) or exists (
    with input as (
      select ordinality::integer - 1 as position, task.stage, task.expected_workdays,
        coalesce(task.depends_on_positions, '{}'::integer[]) as dependencies
      from rows from (jsonb_to_recordset(p_tasks) as (
        stage text, expected_workdays integer, depends_on_positions integer[]
      )) with ordinality as task(stage, expected_workdays, depends_on_positions, ordinality)
    )
    select 1 from input child
    cross join lateral unnest(child.dependencies) as dependency(position)
    left join input predecessor on predecessor.position = dependency.position
    where child.expected_workdays is null or predecessor.stage is distinct from child.stage
      or predecessor.expected_workdays is null or dependency.position >= child.position
  ) or exists (
    select 1 from jsonb_to_recordset(p_tasks) as task(depends_on_positions integer[])
    where cardinality(coalesce(task.depends_on_positions, '{}'::integer[]))
      <> (select count(distinct position) from unnest(coalesce(task.depends_on_positions, '{}'::integer[])) as position)
  ) then raise exception 'Dependencies must reference earlier scheduled tasks in the same stage'; end if;
  if exists (
    with recursive edges as (
      select task.ordinality::integer - 1 as child_position, dependency.position as predecessor_position
      from rows from (jsonb_to_recordset(p_tasks) as (depends_on_positions integer[]))
        with ordinality as task(depends_on_positions,ordinality)
      cross join lateral unnest(coalesce(task.depends_on_positions,'{}'::integer[])) as dependency(position)
    ), reach as (
      select child_position, predecessor_position as ancestor_position from edges
      union
      select reach.child_position, edge.predecessor_position
      from reach join edges edge on edge.child_position=reach.ancestor_position
    )
    select 1 from edges direct
    join edges other on other.child_position=direct.child_position
      and other.predecessor_position<>direct.predecessor_position
    join reach on reach.child_position=other.predecessor_position
      and reach.ancestor_position=direct.predecessor_position
  ) then raise exception 'Remove redundant direct dependencies'; end if;
  if p_is_default then
    update public.project_templates set is_default = false
    where studio_id = p_studio_id and project_type = p_project_type
      and is_default and id is distinct from p_template_id;
  end if;
  if p_template_id is null then
    insert into public.project_templates (studio_id,project_type,name,is_active,is_default,created_by)
    values (p_studio_id,p_project_type,normalized_name,p_is_active,p_is_default,auth.uid())
    returning id into saved_template_id;
  else
    update public.project_templates
    set project_type=p_project_type,name=normalized_name,is_active=p_is_active,is_default=p_is_default
    where id=p_template_id and studio_id=p_studio_id returning id into saved_template_id;
    if saved_template_id is null then raise exception 'Project template was not found'; end if;
    select jsonb_object_agg(id::text, include_in_productivity) into existing_task_settings
    from public.project_template_tasks where template_id=saved_template_id;
    delete from public.project_template_tasks where template_id=saved_template_id;
  end if;
  insert into public.project_template_tasks(
    template_id,stage,title,priority,position,checklist_template_id,expected_workdays,dependency_mode,depends_on_positions,include_in_productivity
  )
  select saved_template_id,task.stage,btrim(task.title),task.priority,task.ordinality-1,
    task.checklist_template_id,task.expected_workdays,
    coalesce(task.dependency_mode, case
      when cardinality(coalesce(task.depends_on_positions,'{}'::integer[]))>0 then 'custom'
      else 'independent' end),
    coalesce(task.depends_on_positions, '{}'::integer[]),
    coalesce(task.include_in_productivity, (existing_task_settings->>task.id)::boolean, true)
  from rows from (jsonb_to_recordset(p_tasks) as (
    stage text,title text,priority text,checklist_template_id uuid,
    expected_workdays integer,depends_on_positions integer[],dependency_mode text,
    id text,include_in_productivity boolean
  )) with ordinality as task(stage,title,priority,checklist_template_id,expected_workdays,depends_on_positions,dependency_mode,id,include_in_productivity,ordinality)
  order by task.ordinality;
  if jsonb_array_length(p_tasks) <> (select count(*) from public.project_template_tasks where template_id=saved_template_id)
    then raise exception 'Template tasks could not be saved'; end if;
  if p_stage_progress_methods is not null then
    update public.project_templates set stage_progress_methods=p_stage_progress_methods where id=saved_template_id;
  end if;
  if p_stage_names is not null then
    update public.project_templates set stage_names=(
      select coalesce(jsonb_object_agg(entry.key,btrim(entry.value)), '{}'::jsonb) from jsonb_each_text(p_stage_names) entry
    ) where id=saved_template_id;
  end if;
  return saved_template_id;
end;
$$;

create or replace function private.copy_project_template_stage_tasks(
  p_project_id uuid, p_template_id uuid, p_source_stage text,
  p_destination_stage text, p_assignee_id uuid default null
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  template_task record;
  predecessor_position integer;
  predecessor_task_id uuid;
  new_task_id uuid;
  copied_count integer := 0;
  mapped_tasks jsonb := '{}'::jsonb;
  anchor date;
  task_start date;
  task_due date;
  next_order integer;
begin
  select coalesce(stage_columns.schedule_anchor_date, project.start_date),
    coalesce(max(schedule.sort_order), -1) + 1
  into anchor, next_order
  from public.projects project
  join public.project_task_stage_columns stage_columns
    on stage_columns.project_id = project.id and stage_columns.stage = p_destination_stage
  left join public.task_schedules schedule
    on schedule.project_id = project.id and schedule.stage = p_destination_stage
  where project.id = p_project_id
  group by stage_columns.schedule_anchor_date, project.start_date;

  for template_task in
    select id, title, checklist_template_id, expected_workdays, depends_on_positions, position, include_in_productivity
    from public.project_template_tasks
    where template_id = p_template_id and stage = p_source_stage
    order by position, id
  loop
    insert into public.tasks (project_id,title,priority,assignee_id,created_by,stage,status,checklist_template_id,include_in_productivity)
    values (p_project_id,template_task.title,'normal',p_assignee_id,auth.uid(),p_destination_stage,'todo',template_task.checklist_template_id,template_task.include_in_productivity)
    returning id into new_task_id;
    mapped_tasks := mapped_tasks || jsonb_build_object(template_task.position::text, new_task_id);

    insert into public.task_checklist_items (task_id,title,weight,position)
    select new_task_id,item.title,item.weight,item.position
    from public.checklist_template_items item
    where item.template_id = template_task.checklist_template_id
    order by item.position,item.id;

    if template_task.expected_workdays is not null then
      if anchor is null then raise exception 'A schedule start date is required'; end if;
      task_start := private.schedule_workday_on_or_after(anchor);
      foreach predecessor_position in array template_task.depends_on_positions loop
        predecessor_task_id := (mapped_tasks ->> predecessor_position::text)::uuid;
        if predecessor_task_id is null then raise exception 'Invalid template dependency'; end if;
        select greatest(task_start, private.schedule_add_workdays(predecessor.baseline_due, 1))
        into task_start from public.task_schedules predecessor where predecessor.task_id = predecessor_task_id;
      end loop;
      task_due := private.schedule_add_workdays(task_start, template_task.expected_workdays - 1);
      insert into public.task_schedules(
        task_id,project_id,stage,sort_order,expected_workdays,
        baseline_start,baseline_due,current_start,current_due,is_paused
      ) values (
        new_task_id,p_project_id,p_destination_stage,next_order,template_task.expected_workdays,
        task_start,task_due,task_start,task_due,
        exists (select 1 from public.project_task_stage_columns
          where project_id=p_project_id and stage=p_destination_stage and schedule_paused_on is not null)
      );
      next_order := next_order + 1;
      foreach predecessor_position in array template_task.depends_on_positions loop
        insert into public.task_schedule_dependencies (task_id,predecessor_task_id)
        values (new_task_id,(mapped_tasks ->> predecessor_position::text)::uuid);
      end loop;
      insert into public.task_deadlines (task_id,target_status,due_date)
      values (new_task_id,'internal_review',task_due);
    end if;
    copied_count := copied_count + 1;
  end loop;
  return copied_count;
end;
$$;

CREATE OR REPLACE FUNCTION public.save_stage_task_structure(p_project_id uuid, p_stage text, p_updates jsonb, p_creates jsonb, p_delete_ids uuid[], p_order uuid[] DEFAULT NULL::uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  project_row public.projects%rowtype;
  task_row record;
  source_row record;
  item jsonb;
  checklist jsonb;
  v_template_id uuid;
  source_id uuid;
  prepared_creates jsonb := '[]';
  affected_ids uuid[];
  requested_ids uuid[];
  affected_count integer;
  saved_task_id uuid;
  displayed_order uuid[] := p_order;
begin
  select * into project_row from public.projects where id = p_project_id for update;
  if not found or not coalesce(private.is_studio_admin(project_row.studio_id), false)
    or p_stage is null or not private.is_configured_project_stage(p_project_id, p_stage)
    or not coalesce(private.can_update_project_task_status(p_project_id, null, p_stage), false) then
    raise exception 'This project stage is read-only or unavailable';
  end if;
  if jsonb_typeof(p_updates) is distinct from 'array' or jsonb_typeof(p_creates) is distinct from 'array'
    or p_delete_ids is null then raise exception 'Invalid stage task batch'; end if;
  if jsonb_array_length(p_creates) > 0 and not exists (
    select 1 from public.project_task_stage_columns where project_id = p_project_id and stage = p_stage
      and is_enabled and 'todo' = any(enabled_statuses)
  ) then raise exception 'Choose an enabled stage that allows new Todo tasks'; end if;

  select coalesce(array_agg((value ->> 'id')::uuid), '{}') || p_delete_ids into affected_ids
  from jsonb_array_elements(p_updates);
  if cardinality(affected_ids) <> cardinality(array(select distinct unnest(affected_ids)))
    or array_position(affected_ids, null) is not null then raise exception 'Choose each task only once'; end if;
  select array(select distinct id from (
    select unnest(affected_ids) as id union all
    select (value ->> 'source_task_id')::uuid from jsonb_array_elements(p_creates)
    where value ->> 'source_task_id' is not null
  ) ids) into requested_ids;
  perform id from public.tasks where id = any(requested_ids) and project_id = p_project_id and stage = p_stage
  order by id for update;
  get diagnostics affected_count = row_count;
  if affected_count <> cardinality(requested_ids) then
    raise exception 'Tasks have changed stage or are no longer available' using errcode = '40001';
  end if;

  for item in select value from jsonb_array_elements(p_updates || p_creates) loop
    if jsonb_typeof(item) is distinct from 'object'
      or char_length(btrim(coalesce(item ->> 'title', ''))) not between 1 and 200
      or not (item ? 'completed_area_m2' and item ? 'checklist_template_id')
      or (item ->> 'completed_area_m2' is not null and not ((item ->> 'completed_area_m2')::numeric > 0
        and (item ->> 'completed_area_m2')::numeric <= 1000000)) then
      raise exception 'Enter a valid task name and area';
    end if;
  end loop;

  if p_order is not null and (array_position(p_order, null) is not null
    or cardinality(p_order) <> cardinality(array(select distinct unnest(p_order))))
    then raise exception 'Choose each task only once'; end if;

  -- Capture sources before deletion; only structural fields ever reach creation.
  for item in select value from jsonb_array_elements(p_creates) loop
    if p_order is not null and item ->> 'client_key' is null then raise exception 'A new task key is required'; end if;
    source_id := (item ->> 'source_task_id')::uuid;
    v_template_id := (item ->> 'checklist_template_id')::uuid;
    select checklist_template_id, description, progress_weight, include_in_productivity into source_row from public.tasks where id = source_id;
    if v_template_id is not null and not exists (
      select 1 from public.checklist_templates
      where id = v_template_id and studio_id = project_row.studio_id and archived_at is null
    ) then raise exception 'Choose an active checklist template from this studio'; end if;

    if source_id is not null and v_template_id is not distinct from source_row.checklist_template_id then
      -- Preserve customized/manual checklist structure, with fresh pending items.
      select coalesce(jsonb_agg(jsonb_build_object('title', title, 'weight', weight) order by position, id), '[]')
      into checklist from public.task_checklist_items where task_id = source_id;
    else
      select coalesce(jsonb_agg(jsonb_build_object('title', title, 'weight', weight) order by position, id), '[]')
      into checklist from public.checklist_template_items where template_id = v_template_id;
    end if;
    prepared_creates := prepared_creates || jsonb_build_array(jsonb_build_object('client_key', item ->> 'client_key', 'task', jsonb_build_object(
      'project_id', p_project_id, 'stage', p_stage, 'title', btrim(item ->> 'title'),
      'description', source_row.description, 'priority', 'normal',
      'completed_area_m2', item -> 'completed_area_m2', 'progress_weight', coalesce(source_row.progress_weight, 1),
      'checklist_template_id', v_template_id,
      'include_in_productivity', coalesce(source_row.include_in_productivity, true)
    ), 'checklist', checklist));
  end loop;

  -- Identical table operation to normal deletion; never a SECURITY DEFINER bypass.
  delete from public.tasks where id = any(p_delete_ids) and project_id = p_project_id and stage = p_stage;
  get diagnostics affected_count = row_count;
  if affected_count <> cardinality(p_delete_ids) then raise exception 'Tasks could not be deleted'; end if;

  -- Free area before reallocating it so valid batches never exceed the cap midway.
  for item in select value from jsonb_array_elements(p_updates)
    order by coalesce((value ->> 'completed_area_m2')::numeric, 0)
      - coalesce((value -> 'previous' ->> 'completed_area_m2')::numeric, 0)
  loop
    select id, title, completed_area_m2, checklist_template_id into task_row from public.tasks where id = (item ->> 'id')::uuid;
    if jsonb_build_object('title', task_row.title, 'completed_area_m2', task_row.completed_area_m2,
      'checklist_template_id', task_row.checklist_template_id) is distinct from item -> 'previous' then
      raise exception 'Task structure changed. Reopen the editor before saving' using errcode = '40001';
    end if;
    if task_row.checklist_template_id is distinct from (item ->> 'checklist_template_id')::uuid then
      perform public.set_task_checklist_template(task_row.id, (item ->> 'checklist_template_id')::uuid);
    end if;
    update public.tasks set title = btrim(item ->> 'title'), completed_area_m2 = (item ->> 'completed_area_m2')::numeric
    where id = task_row.id and project_id = p_project_id and stage = p_stage;
    if not found then raise exception 'Task details could not be updated'; end if;
  end loop;

  for item in select value from jsonb_array_elements(prepared_creates) loop
    saved_task_id := public.create_task_with_checklist(item -> 'task', item -> 'checklist');
    if p_order is not null then
      displayed_order := array_replace(displayed_order, (item ->> 'client_key')::uuid, saved_task_id);
    end if;
  end loop;
  if p_order is not null then
    perform private.set_project_stage_task_order(p_project_id, p_stage, displayed_order);
  end if;
end;
$function$;

create or replace function private.record_task_productivity_attribution() returns trigger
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
      contributor_name,contributor_job_title,direction_id,productivity_role,source_area_m2,source_coefficient,source_components)
    values(project.studio_id,new.project_id,new.id,new.assignee_id,'task',new.stage,credit,
      coalesce(new.completed_at::timestamp at time zone 'Europe/Kyiv',now()),contributor.full_name,contributor.job_title,
      direction.id,stage_row.productivity_role,case when stage_row.productivity_role='visualization' then new.completed_area_m2 else direction.area_m2 end,direction.complexity_coefficient,
      case when stage_row.productivity_role in ('initial','final') then direction.area_components end);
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
    select distinct on(a.task_id) a.task_id,a.direction_id,a.productivity_role,a.credited_area_m2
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
    when h.task_id is not null then h.credited_area_m2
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

create or replace function private.ai_integration_guard_unused_options()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  action_id uuid := private.ai_integration_execution_intent_id();
  input jsonb;
  requested_deadlines jsonb;
  saved_deadlines jsonb;
  saved_checklist jsonb;
begin
  if action_id is null then return new; end if;
  if tg_table_name='tasks' then
    select a.payload->'request' into strict input from public.ai_integration_action_intents a
    where a.id=action_id and a.operation='create_task' and a.guarded_write_at is not null;
    select coalesce(jsonb_agg(value order by value->>'targetStatus'),'[]'::jsonb) into requested_deadlines
    from jsonb_array_elements(coalesce(input->'deadlines','[]'::jsonb));
    select coalesce(jsonb_agg(jsonb_build_object('targetStatus',d.target_status,'dueDate',d.due_date)
      order by d.target_status),'[]'::jsonb) into saved_deadlines
    from public.task_deadlines d where d.task_id=new.id;
    select coalesce(jsonb_agg(jsonb_build_object('title',i.title,'weight',i.weight)
      order by i.position),'[]'::jsonb) into saved_checklist
    from public.task_checklist_items i where i.task_id=new.id;
    if not new.include_in_productivity or new.checklist_template_id is not null or new.completed_area_m2 is not null
      or new.progress_weight is distinct from 1
      or exists(select 1 from public.task_collaborators c where c.task_id=new.id)
      or exists(select 1 from public.task_checklist_items i where i.task_id=new.id and (i.is_completed or i.is_not_needed))
      or requested_deadlines is distinct from saved_deadlines
      or coalesce(input->'checklist','[]'::jsonb) is distinct from saved_checklist
    then raise exception 'Task creation contains unapproved options'; end if;
  elsif tg_table_name='calendar_events' then
    if new.compensates_time_off_request_id is not null or new.recruiting_cycle_id is not null
      or exists(select 1 from public.calendar_event_participants p where p.event_id=new.id)
    then raise exception 'Calendar event contains unapproved options'; end if;
  end if;
  return new;
end;
$$;

create or replace function public.ai_integration_update_task_details(
  p_task_id uuid,
  p_task jsonb,
  p_collaborator_ids uuid[],
  p_deadlines jsonb,
  p_expected_updated_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  task public.tasks%rowtype;
  target_studio uuid;
  requested_collaborators uuid[];
begin
  if action_id is null then
    raise insufficient_privilege using message='Approved StudioFlow action required';
  end if;

  select a.* into intent
  from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.operation='edit_task'
    and a.status='claimed' and a.guarded_write_at is not null
  for update;
  if not found then
    raise insufficient_privilege using message='Approved StudioFlow task edit required';
  end if;

  request := intent.payload->'request';
  if p_task ? 'include_in_productivity'
    or request->>'taskId' is distinct from p_task_id::text
    or p_task->>'title' is distinct from request->>'title'
    or p_task->'description' is distinct from coalesce(request->'description','null'::jsonb)
    or p_task->'assignee_id' is distinct from request->'assignee_id'
    or p_task->>'priority' is distinct from request->>'priority'
    or p_task->'completed_area_m2' is distinct from coalesce(request->'completed_area_m2','null'::jsonb)
    or p_task->'progress_weight' is distinct from request->'progress_weight'
    or p_task->>'stage' is distinct from request->>'stage'
    or coalesce(p_task->'completed_at','null'::jsonb) is distinct from coalesce(request->'completed_at','null'::jsonb)
    or p_task->'reviewer_ids' is distinct from request->'reviewer_ids'
    or p_task->'review_round_id' is distinct from request->'review_round_id'
    or p_task->'review_reviewer_id' is distinct from request->'review_reviewer_id'
    or coalesce(p_deadlines,'[]'::jsonb) is distinct from coalesce(request->'deadlines','[]'::jsonb)
  then
    raise insufficient_privilege using message='Task details differ from the approved action';
  end if;

  select coalesce(array_agg(value::uuid order by ordinality), '{}'::uuid[])
  into requested_collaborators
  from jsonb_array_elements_text(coalesce(request->'collaborator_ids','[]'::jsonb))
    with ordinality as collaborators(value,ordinality);
  if p_collaborator_ids is distinct from requested_collaborators then
    raise insufficient_privilege using message='Task collaborators differ from the approved action';
  end if;

  perform 1
  from public.projects p join public.tasks t on t.project_id=p.id
  where t.id=p_task_id and p.studio_id=intent.studio_id
  for share of p;
  select t.* into task
  from public.tasks t join public.projects p on p.id=t.project_id
  where t.id=p_task_id and p.studio_id=intent.studio_id
  for update of t;
  if not found or task.updated_at is distinct from p_expected_updated_at then
    raise exception 'Task changed after its edit was approved';
  end if;

  select p.studio_id into target_studio from public.projects p where p.id=task.project_id;
  if target_studio is distinct from intent.studio_id
    or not coalesce(private.is_studio_admin(intent.studio_id),false)
  then
    raise insufficient_privilege using message='Only an active studio administrator can edit task details';
  end if;

  perform public.update_task_details_with_collaborators(
    p_task_id,p_task,p_collaborator_ids,p_deadlines
  );
end;
$$;

notify pgrst, 'reload schema';
