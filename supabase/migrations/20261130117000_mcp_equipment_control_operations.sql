-- MCP equipment controls reuse the existing workstation constraints and
-- equipment service RPCs while binding each write to its approved preview.

create function public.assign_mcp_workstation_employee()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  workstation public.workstations;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
    and a.operation='assign_workstation_employee' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_studio_admin(action.studio_id),false) then
    raise insufficient_privilege using message='Approved workstation assignment required';
  end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';

  select w.* into workstation from public.workstations w
  where w.id=(request->>'workstationId')::uuid and w.studio_id=action.studio_id
  for update;
  if not found
    or workstation.updated_at is distinct from (prepared->>'updatedAt')::timestamptz
    or workstation.assigned_employee_id is distinct from nullif(prepared->>'currentEmployeeId','')::uuid
  then raise exception 'workstation_changed_after_approval'; end if;

  update public.workstations
  set assigned_employee_id=nullif(request->>'assignedEmployeeId','')::uuid
  where id=workstation.id and studio_id=action.studio_id;
  return workstation.id;
end;
$$;

create function public.start_mcp_equipment_service()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  equipment public.equipment;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
    and a.operation='start_equipment_service' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_studio_admin(action.studio_id),false) then
    raise insufficient_privilege using message='Approved equipment service start required';
  end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';

  select e.* into equipment from public.equipment e
  where e.id=(request->>'equipmentId')::uuid and e.studio_id=action.studio_id
  for update;
  if not found
    or equipment.updated_at is distinct from (prepared->>'updatedAt')::timestamptz
    or equipment.lifecycle_state::text is distinct from prepared->>'lifecycleState'
  then raise exception 'equipment_changed_after_approval'; end if;

  return public.start_equipment_service(
    equipment.id,(request->>'eventType')::public.equipment_service_event_type,
    (request->>'startedOn')::date,request->>'serviceProvider',request->>'notes'
  );
end;
$$;

create function public.complete_mcp_equipment_service()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  service public.equipment_service_events;
  equipment public.equipment;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
    and a.operation='complete_equipment_service' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_studio_admin(action.studio_id),false) then
    raise insufficient_privilege using message='Approved equipment service completion required';
  end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';

  select s.* into service from public.equipment_service_events s
  where s.id=(request->>'serviceEventId')::uuid and s.studio_id=action.studio_id
    and s.completed_on is null
  for update;
  if not found
    or service.updated_at is distinct from (prepared->>'serviceUpdatedAt')::timestamptz
    or service.equipment_id is distinct from (prepared->>'equipmentId')::uuid
    or service.started_on is distinct from (prepared->>'serviceStartedOn')::date
    or service.event_type::text is distinct from prepared->>'serviceEventType'
  then raise exception 'equipment_service_changed_after_approval'; end if;

  select e.* into equipment from public.equipment e
  where e.id=service.equipment_id and e.studio_id=action.studio_id
  for update;
  if not found
    or equipment.updated_at is distinct from (prepared->>'equipmentUpdatedAt')::timestamptz
    or equipment.lifecycle_state <> 'in_service'
  then raise exception 'equipment_changed_after_approval'; end if;

  return public.complete_equipment_service(
    service.id,(request->>'completedOn')::date,
    (request->>'returnState')::public.equipment_lifecycle_state,
    nullif(request->>'costAmount','')::numeric,request->>'costCurrency',request->>'notes'
  );
end;
$$;

revoke all on function public.assign_mcp_workstation_employee(),
  public.start_mcp_equipment_service(),public.complete_mcp_equipment_service()
  from public,anon,authenticated,service_role;
grant execute on function public.assign_mcp_workstation_employee(),
  public.start_mcp_equipment_service(),public.complete_mcp_equipment_service()
  to authenticated;

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint) values
  ('assign_workstation_employee','studioflow:confidential',true,'POST /rpc/assign_mcp_workstation_employee'),
  ('start_equipment_service','studioflow:confidential',true,'POST /rpc/start_mcp_equipment_service'),
  ('complete_equipment_service','studioflow:confidential',true,'POST /rpc/complete_mcp_equipment_service');

notify pgrst,'reload schema';
