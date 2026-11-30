-- Approved project direction changes reuse their canonical project RPCs and
-- lock the project stage-configuration version shown in preview.

create function public.create_mcp_project_work_direction()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  project public.projects;
  preset public.studio_direction_presets;
  preset_methods jsonb;
  current_preset_version integer;
  current_methods jsonb;
  input jsonb;
  created_id uuid;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
    and a.operation='create_project_work_direction' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_studio_admin(action.studio_id),false) then
    raise insufficient_privilege using message='Approved project direction creation required';
  end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';
  if request is distinct from prepared->'request' then
    raise insufficient_privilege using message='Project direction differs from the approved preview';
  end if;

  select p.* into project from public.projects p
  where p.id=(request->>'projectId')::uuid and p.studio_id=action.studio_id
  for update;
  if not found or project.stage_configuration_version is distinct from (prepared->>'projectVersion')::integer
    or project.status in ('completed','archived') or project.archived_at is not null
    or not coalesce(private.is_studio_admin(project.studio_id),false)
  then raise exception 'direction_version_conflict'; end if;

  if request->>'kind' is not null then
    select s.* into preset from public.studio_direction_presets s
    where s.studio_id=action.studio_id and s.kind=request->>'kind'
    for share;
  end if;
  current_preset_version:=case when preset.studio_id is null then null else preset.version end;
  current_methods:=case when preset.studio_id is null then null else jsonb_build_object(
    'stage_1',coalesce(preset.stage_progress_methods->>'stage_1','equal'),
    'stage_2',coalesce(preset.stage_progress_methods->>'stage_2','equal'),
    'stage_3',coalesce(preset.stage_progress_methods->>'stage_3','equal'),
    'stage_4','equal'
  ) end;
  if current_preset_version is distinct from nullif(prepared->>'presetVersion','')::integer
    or current_methods is distinct from nullif(prepared->'presetMethods','null'::jsonb)
  then raise exception 'direction_preset_changed_after_approval'; end if;

  input:=jsonb_build_object(
    'intent','save','name',request->'name','areaM2',request->'areaM2','coefficient',request->'coefficient',
    'areaComponents',request->'areaComponents','startDate',coalesce(request->>'startDate',''),
    'dueDate',coalesce(request->>'dueDate',''),'kind',request->'kind','stageNames',request->'stageNames'
  );
  created_id:=public.save_project_work_direction(
    project.id,input,project.stage_configuration_version
  );

  -- If no preset row existed at the initial check, catch a concurrent insert
  -- that may have changed the canonical method choices before creation.
  if request->>'kind' is not null then
    select s.* into preset from public.studio_direction_presets s
    where s.studio_id=action.studio_id and s.kind=request->>'kind';
    current_preset_version:=case when preset.studio_id is null then null else preset.version end;
    current_methods:=case when preset.studio_id is null then null else jsonb_build_object(
      'stage_1',coalesce(preset.stage_progress_methods->>'stage_1','equal'),
      'stage_2',coalesce(preset.stage_progress_methods->>'stage_2','equal'),
      'stage_3',coalesce(preset.stage_progress_methods->>'stage_3','equal'),
      'stage_4','equal'
    ) end;
    if current_preset_version is distinct from nullif(prepared->>'presetVersion','')::integer
      or current_methods is distinct from nullif(prepared->'presetMethods','null'::jsonb)
    then raise exception 'direction_preset_changed_after_approval'; end if;
  end if;

  -- Canonical creation generates opaque custom_<uuid> stage IDs. Compare the
  -- approved ordered stage configuration, never the source template keys.
  if (select count(*) from public.project_task_stage_columns s where s.project_id=project.id and s.direction_id=created_id) <> 4
    or exists(select 1 from jsonb_to_recordset(prepared->'newStages') as expected(
      "displayName" text,"displayOrder" integer,kind text,"progressWeight" numeric,
      "productivityRole" text,"progressMethod" text
    ) where not exists(select 1 from public.project_task_stage_columns s
      where s.project_id=project.id and s.direction_id=created_id
        and s.display_name=expected."displayName" and s.display_order=expected."displayOrder"
        and s.kind=expected.kind and s.progress_weight=expected."progressWeight"
        and s.productivity_role=expected."productivityRole" and s.progress_method=expected."progressMethod"))
  then raise exception 'direction_stage_effect_changed_after_approval'; end if;
  return created_id;
end;
$$;

create function public.update_mcp_project_work_direction()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  project public.projects;
  direction public.project_work_directions;
  input jsonb;
  result uuid;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
    and a.operation='update_project_work_direction' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_studio_admin(action.studio_id),false) then
    raise insufficient_privilege using message='Approved project direction update required';
  end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';
  if request is distinct from prepared->'request'
    or request->>'directionId' is distinct from prepared->>'directionId'
  then
    raise insufficient_privilege using message='Project direction differs from the approved update';
  end if;
  select p.* into project from public.projects p
  where p.id=(request->>'projectId')::uuid and p.studio_id=action.studio_id
  for update;
  if not found or project.stage_configuration_version is distinct from (prepared->>'projectVersion')::integer
    or project.status in ('completed','archived') or project.archived_at is not null
    or not coalesce(private.is_studio_admin(project.studio_id),false)
  then raise exception 'direction_version_conflict'; end if;

  select d.* into direction from public.project_work_directions d
  where d.id=(request->>'directionId')::uuid and d.project_id=project.id;
  if not found
    or direction.name is distinct from prepared#>>'{current,name}'
    or direction.area_m2 is distinct from (prepared#>>'{current,areaM2}')::numeric
    or direction.complexity_coefficient is distinct from (prepared#>>'{current,coefficient}')::numeric
    or direction.area_components is distinct from nullif(prepared#>'{current,areaComponents}','null'::jsonb)
    or direction.start_date is distinct from nullif(prepared#>>'{current,startDate}','')::date
    or direction.due_date is distinct from nullif(prepared#>>'{current,dueDate}','')::date
    or direction.kind is distinct from prepared#>>'{current,kind}'
    or direction.status::text is distinct from prepared#>>'{current,status}'
    or direction.is_default is distinct from (prepared#>>'{current,isDefault}')::boolean
  then raise exception 'direction_changed_after_approval'; end if;

  input:=jsonb_build_object(
    'intent','save','id',direction.id,'name',request->'name','areaM2',request->'areaM2',
    'coefficient',request->'coefficient','areaComponents',request->'areaComponents',
    'startDate',coalesce(request->>'startDate',''),'dueDate',coalesce(request->>'dueDate',''),
    'kind',request->'kind'
  );
  result:=public.save_project_work_direction(project.id,input,project.stage_configuration_version);
  select d.* into direction from public.project_work_directions d where d.id=result;
  if direction.name is distinct from request->>'name'
    or direction.area_m2 is distinct from (request->>'areaM2')::numeric
    or direction.complexity_coefficient is distinct from (request->>'coefficient')::numeric
    or direction.area_components is distinct from nullif(request->'areaComponents','null'::jsonb)
    or direction.start_date is distinct from nullif(request->>'startDate','')::date
    or direction.due_date is distinct from nullif(request->>'dueDate','')::date
    or direction.kind is distinct from request->>'kind'
  then raise exception 'direction_update_effect_changed_after_approval'; end if;
  if nullif(prepared->'projectAreaEffect','null'::jsonb) is not null then
    if (select p.total_area_m2 from public.projects p where p.id=project.id)
      is distinct from (prepared#>>'{projectAreaEffect,after}')::numeric then
      raise exception 'direction_project_area_effect_changed_after_approval';
    end if;
  end if;
  return result;
end;
$$;

create function public.reorder_mcp_project_work_direction()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  project public.projects;
  direction public.project_work_directions;
  neighbor public.project_work_directions;
  result uuid;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
    and a.operation='reorder_project_work_direction' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_studio_admin(action.studio_id),false) then
    raise insufficient_privilege using message='Approved project direction reorder required';
  end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';
  if request is distinct from prepared->'request'
    or request->>'directionId' is distinct from prepared->>'directionId'
  then
    raise insufficient_privilege using message='Project direction reorder differs from the approved preview';
  end if;
  select p.* into project from public.projects p where p.id=(request->>'projectId')::uuid
    and p.studio_id=action.studio_id for update;
  if not found or project.stage_configuration_version is distinct from (prepared->>'projectVersion')::integer
    or project.status='archived' or project.archived_at is not null
    or not coalesce(private.is_studio_admin(project.studio_id),false)
  then raise exception 'direction_version_conflict'; end if;
  result:=public.save_project_work_direction(project.id,
    jsonb_build_object('intent',request->>'move','id',(request->>'directionId')::uuid),
    project.stage_configuration_version);
  select d.* into direction from public.project_work_directions d where d.id=result and d.project_id=project.id;
  select d.* into neighbor from public.project_work_directions d
  where d.id=(prepared->>'neighborId')::uuid and d.project_id=project.id;
  if not found or direction.display_order is distinct from (prepared->>'directionAfter')::integer
    or neighbor.display_order is distinct from (prepared->>'neighborAfter')::integer
  then raise exception 'direction_order_effect_changed_after_approval'; end if;
  return result;
end;
$$;

create function public.set_mcp_project_work_direction_status()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  project public.projects;
  direction public.project_work_directions;
  expected_tasks integer;
  expected_stages integer;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
    and a.operation='set_project_work_direction_status' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_studio_admin(action.studio_id),false) then
    raise insufficient_privilege using message='Approved project direction status change required';
  end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';
  if request is distinct from prepared->'request'
    or request->>'status' is distinct from prepared->>'nextStatus'
    or request->>'directionId' is distinct from prepared->>'directionId'
  then raise insufficient_privilege using message='Project direction status differs from the approved preview'; end if;

  select p.* into project from public.projects p where p.id=(request->>'projectId')::uuid
    and p.studio_id=action.studio_id for update;
  if not found or project.stage_configuration_version is distinct from (prepared->>'projectVersion')::integer
    or project.status in ('completed','archived') or project.archived_at is not null
    or not coalesce(private.is_studio_admin(project.studio_id),false)
  then raise exception 'direction_version_conflict'; end if;
  select d.* into direction from public.project_work_directions d
  where d.id=(request->>'directionId')::uuid and d.project_id=project.id for update;
  if not found or direction.status::text is distinct from prepared->>'currentStatus' then
    raise exception 'direction_changed_after_approval'; end if;

  -- Lock and compare the exact stage metadata used to calculate status effects.
  -- The project lock serializes canonical stage configuration changes.
  perform s.stage from public.project_task_stage_columns s
  where s.project_id=project.id and s.direction_id=direction.id order by s.stage for update;
  select count(*) into expected_stages from jsonb_array_elements(prepared->'stages');
  if expected_stages <> (select count(*) from public.project_task_stage_columns s
      where s.project_id=project.id and s.direction_id=direction.id)
    or exists(select 1 from public.project_task_stage_columns s
      where s.project_id=project.id and s.direction_id=direction.id
      and not exists(select 1 from jsonb_to_recordset(prepared->'stages') as expected(
        stage text,kind text,"displayName" text,"deletedAt" timestamptz
      ) where expected.stage=s.stage and expected.kind is not distinct from s.kind
        and expected."displayName" is not distinct from s.display_name
        and expected."deletedAt" is not distinct from s.deleted_at))
    or exists(select 1 from jsonb_to_recordset(prepared->'stages') as expected(
        stage text,kind text,"displayName" text,"deletedAt" timestamptz
      ) where not exists(select 1 from public.project_task_stage_columns s
        where s.project_id=project.id and s.direction_id=direction.id and s.stage=expected.stage
          and s.kind is not distinct from expected.kind
          and s.display_name is not distinct from expected."displayName"
          and s.deleted_at is not distinct from expected."deletedAt"))
  then raise exception 'direction_stages_changed_after_approval'; end if;

  -- Lock the complete set of direction tasks, not just the tasks that currently
  -- block this transition. The project lock serializes canonical task edits.
  perform t.id from public.tasks t
  where t.project_id=project.id and t.stage in (
    select s.stage from public.project_task_stage_columns s where s.project_id=project.id and s.direction_id=direction.id
  ) order by t.id for update;
  select count(*) into expected_tasks from jsonb_array_elements(prepared->'tasks');
  if expected_tasks <> (select count(*) from public.tasks t
      where t.project_id=project.id and t.stage in (
        select s.stage from public.project_task_stage_columns s where s.project_id=project.id and s.direction_id=direction.id
      ))
    or exists(select 1 from public.tasks t where t.project_id=project.id
      and t.stage in (select s.stage from public.project_task_stage_columns s where s.project_id=project.id and s.direction_id=direction.id)
      and not exists(select 1 from jsonb_to_recordset(prepared->'tasks') as expected(
        id uuid,title text,stage text,status text,"dueDate" date
      ) where expected.id=t.id and expected.title is not distinct from t.title
        and expected.stage is not distinct from t.stage and expected.status is not distinct from t.status::text
        and expected."dueDate" is not distinct from t.due_date))
    or exists(select 1 from jsonb_to_recordset(prepared->'tasks') as expected(
        id uuid,title text,stage text,status text,"dueDate" date
      ) where not exists(select 1 from public.tasks t where t.id=expected.id and t.project_id=project.id
        and t.title is not distinct from expected.title and t.stage is not distinct from expected.stage
        and t.status::text is not distinct from expected.status and t.due_date is not distinct from expected."dueDate"))
  then raise exception 'direction_tasks_changed_after_approval'; end if;

  perform public.set_project_work_direction_status(
    project.id,direction.id,request->>'status',project.stage_configuration_version
  );
  return direction.id;
end;
$$;

revoke all on function public.create_mcp_project_work_direction(),public.update_mcp_project_work_direction(),
  public.reorder_mcp_project_work_direction(),public.set_mcp_project_work_direction_status()
  from public,anon,authenticated,service_role;
grant execute on function public.create_mcp_project_work_direction(),public.update_mcp_project_work_direction(),
  public.reorder_mcp_project_work_direction(),public.set_mcp_project_work_direction_status() to authenticated;

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint) values
  ('create_project_work_direction','studioflow:write',true,'POST /rpc/create_mcp_project_work_direction'),
  ('update_project_work_direction','studioflow:write',true,'POST /rpc/update_mcp_project_work_direction'),
  ('reorder_project_work_direction','studioflow:write',true,'POST /rpc/reorder_mcp_project_work_direction'),
  ('set_project_work_direction_status','studioflow:write',true,'POST /rpc/set_mcp_project_work_direction_status');

notify pgrst,'reload schema';
