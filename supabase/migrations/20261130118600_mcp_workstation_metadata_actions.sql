-- Preview-bound workstation creation and metadata updates. Assignment changes
-- remain exclusive to assign_mcp_workstation_employee.

create function public.create_mcp_workstations()
returns uuid[] language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  canonical_workstations jsonb;
  created_ids uuid[];
  employee record;
  current_name text;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
    and a.operation='create_workstations' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_studio_admin(action.studio_id),false) then
    raise insufficient_privilege using message='Approved workstation creation required';
  end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';
  if request is distinct from prepared->'request' then
    raise insufficient_privilege using message='Workstation batch differs from the approved preview';
  end if;

  -- Confirm that initial assignee identities and names are still the approved
  -- active studio employees. The canonical creator rechecks membership and
  -- unique assignment constraints in this same transaction.
  for employee in select * from jsonb_to_recordset(prepared->'employees') as expected("userId" uuid,"fullName" text)
  loop
    current_name:=null;
    select p.full_name into current_name
    from public.studio_members m join public.profiles p on p.id=m.user_id
    where m.studio_id=action.studio_id and m.user_id=employee."userId"
      and m.is_active and p.is_active
    for share of m,p;
    if not found or current_name is distinct from employee."fullName"
      or not exists(select 1 from jsonb_array_elements(request->'workstations') as row(value)
        where (row.value->>'assignedEmployeeId')::uuid=employee."userId")
    then raise exception 'workstation_employee_changed_after_approval'; end if;
  end loop;
  if (select count(*) from jsonb_to_recordset(prepared->'employees') as expected("userId" uuid))
      <> (select count(distinct (row.value->>'assignedEmployeeId')::uuid)
        from jsonb_array_elements(request->'workstations') as row(value)
        where nullif(row.value->>'assignedEmployeeId','') is not null)
    or exists(select 1 from jsonb_array_elements(request->'workstations') as row(value)
      where nullif(row.value->>'assignedEmployeeId','') is not null
        and not exists(select 1 from jsonb_to_recordset(prepared->'employees') as expected("userId" uuid)
          where expected."userId"=(row.value->>'assignedEmployeeId')::uuid))
  then raise exception 'workstation_employee_changed_after_approval'; end if;

  select jsonb_agg(jsonb_build_object(
    'number',row.value->'number','name',row.value->'name',
    'assigned_employee_id',row.value->'assignedEmployeeId','workstation_type',row.value->'workstationType'
  ) order by (row.value->>'number')::integer)
  into canonical_workstations from jsonb_array_elements(request->'workstations') as row(value);
  created_ids:=public.create_workstations(action.studio_id,canonical_workstations);

  if coalesce(cardinality(created_ids),0) <> jsonb_array_length(request->'workstations')
    or exists(select 1 from jsonb_array_elements(request->'workstations') as expected(value)
      where not exists(select 1 from public.workstations w
        where w.id=any(created_ids) and w.studio_id=action.studio_id
          and w.number=(expected.value->>'number')::integer
          and w.workstation_type::text=expected.value->>'workstationType'
          and w.name is not distinct from nullif(btrim(expected.value->>'name'),'')
          and w.assigned_employee_id is not distinct from nullif(expected.value->>'assignedEmployeeId','')::uuid))
  then raise exception 'workstation_create_effect_changed_after_approval'; end if;
  return created_ids;
end;
$$;

create function public.update_mcp_workstation_metadata()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  workstation public.workstations;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
    and a.operation='update_workstation_metadata' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_studio_admin(action.studio_id),false) then
    raise insufficient_privilege using message='Approved workstation metadata update required';
  end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';
  if request is distinct from prepared->'request' then
    raise insufficient_privilege using message='Workstation metadata differs from the approved preview';
  end if;

  select w.* into workstation from public.workstations w
  where w.id=(request->>'workstationId')::uuid and w.studio_id=action.studio_id for update;
  if not found
    or workstation.updated_at is distinct from (prepared->>'updatedAt')::timestamptz
    or workstation.number is distinct from (prepared#>>'{current,number}')::integer
    or workstation.workstation_type::text is distinct from prepared#>>'{current,workstationType}'
    or workstation.name is distinct from nullif(prepared#>>'{current,name}','')
    or workstation.assigned_employee_id is distinct from nullif(prepared#>>'{current,assignedEmployeeId}','')::uuid
  then raise exception 'workstation_changed_after_approval'; end if;

  update public.workstations set
    number=(request->>'number')::integer,
    workstation_type=(request->>'workstationType')::public.workstation_type,
    name=nullif(btrim(request->>'name'),'')
  where id=workstation.id and studio_id=action.studio_id;
  if not exists(select 1 from public.workstations w where w.id=workstation.id
    and w.studio_id=action.studio_id and w.number=(request->>'number')::integer
    and w.workstation_type::text=request->>'workstationType'
    and w.name is not distinct from nullif(btrim(request->>'name'),'')) then
    raise exception 'workstation_update_effect_changed_after_approval';
  end if;
  return workstation.id;
end;
$$;

revoke all on function public.create_mcp_workstations(),public.update_mcp_workstation_metadata()
  from public,anon,authenticated,service_role;
grant execute on function public.create_mcp_workstations(),public.update_mcp_workstation_metadata()
  to authenticated;

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint) values
  ('create_workstations','studioflow:confidential',true,'POST /rpc/create_mcp_workstations'),
  ('update_workstation_metadata','studioflow:confidential',true,'POST /rpc/update_mcp_workstation_metadata');

notify pgrst,'reload schema';
