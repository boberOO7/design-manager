insert into private.ai_integration_domain_tools(operation, required_scope, admin_only, mutation_endpoint) values
  ('assign_project_member','studioflow:write',true,'POST /rpc/ai_integration_assign_project_member'),
  ('update_project_stage_configuration','studioflow:write',true,'POST /rpc/ai_integration_update_project_stage_configuration');

create function public.ai_integration_assign_project_member(
  p_project_id uuid,
  p_user_id uuid,
  p_expected_project_updated_at timestamptz
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  project public.projects;
  inserted_id uuid;
begin
  select * into intent from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.operation='assign_project_member'
    and a.status='claimed' and a.guarded_write_at is not null for update;
  if not found then raise insufficient_privilege using message='Approved project member assignment required'; end if;
  if intent.payload->'request'->>'projectId' is distinct from p_project_id::text
    or intent.payload->'request'->>'userId' is distinct from p_user_id::text
    or nullif(intent.payload#>>'{preview,snapshot,projectUpdatedAt}','')::timestamptz is distinct from p_expected_project_updated_at
  then raise insufficient_privilege using message='Project member assignment differs from the approved action'; end if;

  select * into project from public.projects p where p.id=p_project_id and p.studio_id=intent.studio_id for update;
  if not found or project.updated_at is distinct from p_expected_project_updated_at
    or project.archived_at is not null or project.status='archived'
    or not coalesce(private.is_studio_admin(project.studio_id),false)
  then raise exception 'Project changed or is unavailable'; end if;
  if not exists(select 1 from public.studio_members sm join public.profiles pr on pr.id=sm.user_id
    where sm.studio_id=project.studio_id and sm.user_id=p_user_id and sm.is_active and pr.is_active)
  then raise exception 'Active studio member was not found'; end if;
  if exists(select 1 from public.project_members pm where pm.project_id=p_project_id and pm.user_id=p_user_id and pm.is_active)
  then raise exception 'Project member is already assigned'; end if;

  insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at)
  values(p_project_id,p_user_id,'other',0,current_date) returning id into inserted_id;
  return inserted_id;
end;
$$;
revoke all on function public.ai_integration_assign_project_member(uuid,uuid,timestamptz) from public,anon;
grant execute on function public.ai_integration_assign_project_member(uuid,uuid,timestamptz) to authenticated;

create function public.ai_integration_update_project_stage_configuration(p_request jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  project_id uuid;
  expected_version integer;
  requested_stages jsonb;
begin
  select * into intent from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.operation='update_project_stage_configuration'
    and a.status='claimed' and a.guarded_write_at is not null for update;
  if not found or p_request is null or intent.payload->'request' is distinct from p_request
    then raise insufficient_privilege using message='Approved project stage configuration required'; end if;

  project_id := nullif(p_request->>'projectId','')::uuid;
  expected_version := nullif(p_request->>'expectedVersion','')::integer;
  if project_id is null or expected_version is null
    or nullif(intent.payload#>>'{preview,snapshot,version}','')::integer is distinct from expected_version
    or jsonb_typeof(p_request->'stages')<>'array'
  then raise exception 'Invalid approved project stage configuration'; end if;
  if not exists(select 1 from public.projects p where p.id=project_id and p.studio_id=intent.studio_id
    and coalesce(private.is_studio_admin(p.studio_id),false))
  then raise insufficient_privilege using message='Active studio administrator required'; end if;

  -- This MCP operation only changes configuration. Keeping the stage set fixed
  -- ensures the canonical function receives no task-deletion instructions.
  if (select count(*) from public.project_task_stage_columns s where s.project_id=project_id and s.deleted_at is null)
      <> jsonb_array_length(p_request->'stages')
    or exists(select 1 from public.project_task_stage_columns s where s.project_id=project_id and s.deleted_at is null
      and not exists(select 1 from jsonb_array_elements(p_request->'stages') e where e->>'stage'=s.stage))
  then raise exception 'Stage removal is unavailable through this action'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'stage',e->>'stage','display_name',e->>'displayName','is_enabled',e->'isEnabled',
    'display_order',e->'displayOrder','kind',e->>'kind','progress_weight',e->'progressWeight',
    'direction_id',e->'directionId','productivity_role',e->>'productivityRole'
  ) order by ord),'[]'::jsonb) into requested_stages
  from jsonb_array_elements(p_request->'stages') with ordinality as stage(e,ord);

  perform public.update_project_stage_configuration(
    project_id, requested_stages,
    (p_request->>'includeInProductivity')::boolean,
    (p_request->>'showProgress')::boolean,
    expected_version,
    '{}'::uuid[]
  );
end;
$$;
revoke all on function public.ai_integration_update_project_stage_configuration(jsonb) from public,anon;
grant execute on function public.ai_integration_update_project_stage_configuration(jsonb) to authenticated;

notify pgrst,'reload schema';
