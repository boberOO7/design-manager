-- Bind operational calendar writes to the immutable approved request and its
-- prepared snapshot, then call the canonical RPCs so calendar notifications
-- and trip/traveler synchronization remain in their existing transaction.

create function public.create_mcp_operational_calendar_event()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  event_snapshot jsonb;
  event_id uuid;
  event_row public.calendar_events;
  project_row public.projects;
  participant_ids uuid[];
  expected_type text;
  actor uuid := (select auth.uid());
  actor_role text;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=actor
    and a.operation='create_operational_calendar_event' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not private.ai_integration_lock_write_context(action.grant_id,actor,action.studio_id,action.operation) then
    raise insufficient_privilege using message='Approved operational calendar event required';
  end if;
  select sm.system_role::text into actor_role from public.studio_members sm
  where sm.studio_id=action.studio_id and sm.user_id=actor and sm.is_active;
  if actor_role is null or actor_role not in ('admin','employee') then raise insufficient_privilege using message='Calendar role is unavailable'; end if;

  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';
  event_snapshot:=prepared->'event';
  expected_type:=request->>'eventType';
  if expected_type not in ('site_visit','business_trip','work_makeup')
    or event_snapshot->>'event_type' is distinct from expected_type
    or (request->>'startsAt')::timestamptz is distinct from (event_snapshot->>'starts_at')::timestamptz
    or (request->>'endsAt')::timestamptz is distinct from (event_snapshot->>'ends_at')::timestamptz
    or (request->>'allDay')::boolean is distinct from (event_snapshot->>'all_day')::boolean
    or nullif(request->>'projectId','')::uuid is distinct from nullif(event_snapshot->>'project_id','')::uuid
    or nullif(btrim(request->>'description'),'') is distinct from nullif(event_snapshot->>'description','')
    or (expected_type<>'business_trip' and nullif(btrim(request->>'location'),'') is distinct from nullif(event_snapshot->>'location',''))
    or (expected_type='business_trip' and event_snapshot->>'location' is not null)
    or nullif(request->>'compensatesTimeOffRequestId','')::uuid is distinct from nullif(event_snapshot->>'compensates_time_off_request_id','')::uuid
    or event_snapshot->>'studio_id' is distinct from action.studio_id::text
    or (expected_type<>'business_trip' and btrim(request->>'title') is distinct from event_snapshot->>'title')
    or nullif(btrim(event_snapshot->>'title'),'') is null
  then raise insufficient_privilege using message='Operational calendar event differs from its approved request'; end if;

  if (expected_type in ('site_visit','business_trip') and actor_role='admin' and coalesce(jsonb_typeof(request->'participantIds'),'array')='array') then
    select coalesce(array_agg(value::uuid order by value::uuid), '{}'::uuid[]) into participant_ids
    from jsonb_array_elements_text(coalesce(request->'participantIds','[]'::jsonb)) as ids(value);
  elsif expected_type in ('site_visit','business_trip') and actor_role='employee' then
    participant_ids:=array[actor];
  else
    participant_ids:='{}'::uuid[];
  end if;
  if actor_role='admin' and expected_type='work_makeup' then
    raise insufficient_privilege using message='Work makeup is available to employees only';
  end if;
  if actor_role='admin' and expected_type='site_visit' and cardinality(participant_ids)=0 then
    raise exception 'Choose at least one project participant';
  end if;
  if actor_role='admin' and expected_type='business_trip' and cardinality(participant_ids)=0 then
    raise exception 'Choose at least one project participant';
  end if;
  if expected_type in ('site_visit','business_trip') and (
    select coalesce(array_agg(value::uuid order by value::uuid), '{}'::uuid[])
    from jsonb_array_elements_text(coalesce(event_snapshot->'participant_ids','[]'::jsonb)) as expected(value)
  ) is distinct from participant_ids then
    raise insufficient_privilege using message='Operational calendar participants differ from the approved request';
  end if;

  if nullif(event_snapshot->>'project_id','') is not null then
    select p.* into project_row from public.projects p
    where p.id=(event_snapshot->>'project_id')::uuid and p.studio_id=action.studio_id and p.status<>'archived'
    for share;
    if not found or project_row.updated_at is distinct from nullif(prepared->>'projectUpdatedAt','')::timestamptz then
      raise exception 'Operational calendar project changed after approval';
    end if;
  elsif expected_type in ('site_visit','business_trip') then
    raise exception 'Project events require a project';
  end if;
  if expected_type='work_makeup' and nullif(event_snapshot->>'compensates_time_off_request_id','') is not null then
    perform 1 from public.time_off_requests t
    where t.id=(event_snapshot->>'compensates_time_off_request_id')::uuid and t.studio_id=action.studio_id
      and t.user_id=actor and t.request_type='day_off' and t.status='approved' and t.cancelled_at is null
    for share;
    if not found then raise exception 'Work makeup must link to your approved active day-off request'; end if;
  end if;

  event_id:=public.create_calendar_event_with_invites(
    action.studio_id,
    event_snapshot->>'title',
    (event_snapshot->>'event_type')::public.calendar_event_type,
    (event_snapshot->>'starts_at')::timestamptz,
    (event_snapshot->>'ends_at')::timestamptz,
    (event_snapshot->>'all_day')::boolean,
    nullif(event_snapshot->>'project_id','')::uuid,
    nullif(event_snapshot->>'description',''),
    nullif(event_snapshot->>'location',''),
    null,
    '{}'::uuid[],
    null,
    nullif(event_snapshot->>'compensates_time_off_request_id','')::uuid,
    null,
    participant_ids,
    null,
    null
  );
  select e.* into event_row from public.calendar_events e where e.id=event_id;
  if event_row.id is null or event_row.studio_id is distinct from action.studio_id
    or event_row.title is distinct from event_snapshot->>'title'
    or event_row.event_type::text is distinct from expected_type
    or event_row.starts_at is distinct from (event_snapshot->>'starts_at')::timestamptz
    or event_row.ends_at is distinct from (event_snapshot->>'ends_at')::timestamptz
    or event_row.all_day is distinct from (event_snapshot->>'all_day')::boolean
    or event_row.project_id is distinct from nullif(event_snapshot->>'project_id','')::uuid
    or event_row.description is distinct from nullif(event_snapshot->>'description','')
    or event_row.location is distinct from nullif(event_snapshot->>'location','')
    or event_row.compensates_time_off_request_id is distinct from nullif(event_snapshot->>'compensates_time_off_request_id','')::uuid
    or exists (select 1 from public.calendar_event_invites i where i.event_id=event_id)
    or (expected_type in ('site_visit','business_trip') and exists (
      select 1 from public.calendar_event_participants p where p.event_id=event_id and not (p.user_id=any(participant_ids))
    ))
  then raise insufficient_privilege using message='Created calendar event differs from its approved snapshot'; end if;
  if expected_type in ('site_visit','business_trip') and (
    select count(*) from public.calendar_event_participants p where p.event_id=event_id
  ) <> cardinality(participant_ids) then raise exception 'Calendar event participants differ from approved set'; end if;
  return event_id;
end;
$$;

revoke all on function public.create_mcp_operational_calendar_event() from public,anon,authenticated,service_role;
grant execute on function public.create_mcp_operational_calendar_event() to authenticated;

create function public.replace_mcp_calendar_event_participants()
returns void language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  event_row public.calendar_events;
  project_row public.projects;
  requested_ids uuid[];
  live_ids uuid[];
  actor uuid := (select auth.uid());
  actor_role text;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=actor
    and a.operation='replace_calendar_event_participants' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not private.ai_integration_lock_write_context(action.grant_id,actor,action.studio_id,action.operation) then
    raise insufficient_privilege using message='Approved calendar participant replacement required';
  end if;
  select sm.system_role::text into actor_role from public.studio_members sm
  where sm.studio_id=action.studio_id and sm.user_id=actor and sm.is_active;
  if actor_role is null or actor_role not in ('admin','employee') then
    raise insufficient_privilege using message='Calendar role is unavailable';
  end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';
  if (request->>'eventId')::uuid is distinct from (prepared->>'eventId')::uuid then
    raise insufficient_privilege using message='Calendar event differs from approved participant replacement';
  end if;
  select e.* into event_row from public.calendar_events e
  where e.id=(request->>'eventId')::uuid and e.studio_id=action.studio_id
  for update;
  if not found or event_row.cancelled_at is not null
    or event_row.event_type::text not in ('site_visit','business_trip')
    or event_row.event_type::text is distinct from prepared->>'eventType'
    or event_row.organizer_id is distinct from (prepared->>'organizerId')::uuid
    or event_row.project_id is distinct from (prepared->>'projectId')::uuid
    or event_row.updated_at is distinct from (prepared->>'updatedAt')::timestamptz
    or (not private.is_studio_admin(action.studio_id) and event_row.organizer_id is distinct from actor)
  then raise exception 'Calendar event changed or is not manageable'; end if;
  perform p.user_id from public.calendar_event_participants p
  where p.event_id=event_row.id order by p.user_id for update;
  select coalesce(array_agg(p.user_id order by p.user_id), '{}'::uuid[]) into live_ids
  from public.calendar_event_participants p where p.event_id=event_row.id;
  select coalesce(array_agg(value::uuid order by value::uuid), '{}'::uuid[]) into requested_ids
  from jsonb_array_elements_text(coalesce(request->'participantIds','[]'::jsonb)) as ids(value);
  if live_ids is distinct from (
      select coalesce(array_agg(value::uuid order by value::uuid), '{}'::uuid[])
      from jsonb_array_elements_text(coalesce(prepared->'currentParticipantIds','[]'::jsonb)) as expected(value)
    )
    or requested_ids is distinct from (
      select coalesce(array_agg(value::uuid order by value::uuid), '{}'::uuid[])
      from jsonb_array_elements_text(coalesce(prepared->'participantIds','[]'::jsonb)) as expected(value)
    )
    or cardinality(requested_ids)=0
  then raise exception 'Calendar participants changed after approval'; end if;
  if not private.is_studio_admin(action.studio_id) and requested_ids is distinct from array[actor]::uuid[] then
    raise insufficient_privilege using message='Employees may assign only themselves to a project event';
  end if;
  select p.* into project_row from public.projects p where p.id=event_row.project_id and p.studio_id=action.studio_id for share;
  if not found or project_row.updated_at is distinct from (prepared->>'projectUpdatedAt')::timestamptz then
    raise exception 'Calendar project changed after approval';
  end if;
  perform public.replace_business_trip_participants(event_row.id, requested_ids);
  if (select coalesce(array_agg(p.user_id order by p.user_id), '{}'::uuid[])
    from public.calendar_event_participants p where p.event_id=event_row.id) is distinct from requested_ids then
    raise exception 'Calendar participant replacement differs from the approved set';
  end if;
end;
$$;

revoke all on function public.replace_mcp_calendar_event_participants() from public,anon,authenticated,service_role;
grant execute on function public.replace_mcp_calendar_event_participants() to authenticated;

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint) values
  ('create_operational_calendar_event','studioflow:write',false,'POST /rpc/create_mcp_operational_calendar_event'),
  ('replace_calendar_event_participants','studioflow:write',false,'POST /rpc/replace_mcp_calendar_event_participants');

notify pgrst,'reload schema';
