-- Apply single-event detail and invitation edits as one approved transaction.
create function public.edit_mcp_calendar_event()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  expected jsonb;
  details jsonb;
  event_row public.calendar_events;
  actor uuid := (select auth.uid());
  requested_ids uuid[];
  current_ids uuid[];
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=actor
    and a.operation='edit_calendar_event' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not private.ai_integration_lock_write_context(action.grant_id,actor,action.studio_id,action.operation) then
    raise insufficient_privilege using message='Approved calendar event edit required';
  end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';
  expected:=prepared->'event';
  if (request->>'eventId')::uuid is distinct from (expected->>'id')::uuid then
    raise insufficient_privilege using message='Calendar event edit differs from its approved request'; end if;

  select e.* into event_row from public.calendar_events e
  where e.id=(request->>'eventId')::uuid and e.studio_id=action.studio_id
  for update;
  if not found or event_row.cancelled_at is not null or event_row.recurrence_rule is not null or event_row.series_id is not null
    or event_row.event_type::text not in ('general','meeting','presentation')
    or event_row.organizer_id is distinct from (expected->>'organizer_id')::uuid
    or not private.can_manage_calendar_event(event_row.id)
    or event_row.updated_at is distinct from (expected->>'updated_at')::timestamptz
    or event_row.title is distinct from expected->>'title'
    or event_row.event_type::text is distinct from expected->>'event_type'
    or event_row.project_id is distinct from nullif(expected->>'project_id','')::uuid
    or event_row.all_day is distinct from (expected->>'all_day')::boolean
    or event_row.starts_at is distinct from (expected->>'starts_at')::timestamptz
    or event_row.ends_at is distinct from (expected->>'ends_at')::timestamptz
    or event_row.description is distinct from nullif(expected->>'description','')
    or event_row.location is distinct from nullif(expected->>'location','')
    or event_row.meeting_url is distinct from nullif(expected->>'meeting_url','')
    or event_row.meeting_mode is distinct from nullif(expected->>'meeting_mode','')
  then raise exception 'Calendar event changed or is not manageable'; end if;

  details:=jsonb_build_object(
    'title',btrim(coalesce(request->>'title',event_row.title)),
    'description',case when request ? 'description' then nullif(btrim(coalesce(request->>'description','')),'') else event_row.description end,
    'location',case when event_row.event_type::text in ('meeting','presentation') and coalesce(request->>'meetingMode',event_row.meeting_mode)='online' then null
      when request ? 'location' then nullif(btrim(coalesce(request->>'location','')),'') else event_row.location end,
    'meetingUrl',case when event_row.event_type::text in ('meeting','presentation') and coalesce(request->>'meetingMode',event_row.meeting_mode)='offline' then null
      when request ? 'meetingUrl' then nullif(btrim(coalesce(request->>'meetingUrl','')),'') else event_row.meeting_url end,
    'meetingMode',case when event_row.event_type::text in ('meeting','presentation')
      then coalesce(request->>'meetingMode',event_row.meeting_mode) else null end
  );
  if details is distinct from prepared->'details' then
    raise insufficient_privilege using message='Calendar event details differ from their approved preview';
  end if;

  perform i.user_id from public.calendar_event_invites i
    where i.event_id=event_row.id order by i.user_id for update;
  select coalesce(array_agg(i.user_id order by i.user_id), '{}'::uuid[]) into current_ids
    from public.calendar_event_invites i where i.event_id=event_row.id;
  if request ? 'attendeeIds' then
    select coalesce(array_agg(distinct value::uuid order by value::uuid), '{}'::uuid[]) into requested_ids
      from jsonb_array_elements_text(request->'attendeeIds') as ids(value);
  else
    requested_ids:=current_ids;
  end if;
  if current_ids is distinct from (
      select coalesce(array_agg(value::uuid order by value::uuid), '{}'::uuid[])
      from jsonb_array_elements_text(coalesce(prepared->'inviteeIds','[]'::jsonb)) as expected_ids(value)
    )
    or requested_ids is distinct from (
      select coalesce(array_agg(value::uuid order by value::uuid), '{}'::uuid[])
      from jsonb_array_elements_text(coalesce(prepared->'requestedInviteeIds','[]'::jsonb)) as expected_ids(value)
    )
  then raise exception 'Calendar invitations changed after approval'; end if;

  if exists (
    select 1 from unnest(requested_ids) selected(user_id)
    where not (selected.user_id=any(current_ids)) and (
      not exists (select 1 from public.studio_members m join public.profiles p on p.id=m.user_id
      where m.studio_id=action.studio_id and m.user_id=selected.user_id and m.is_active and p.is_active)
      or (event_row.project_id is not null and event_row.event_type::text not in ('meeting','presentation')
        and not exists (select 1 from public.project_members pm where pm.project_id=event_row.project_id
          and pm.user_id=selected.user_id and pm.is_active)))
  ) then raise exception 'One or more calendar invitees are unavailable'; end if;

  update public.calendar_events e set title=details->>'title',
    description=nullif(details->>'description',''),
    location=nullif(details->>'location',''),
    meeting_url=nullif(details->>'meetingUrl',''),
    meeting_mode=details->>'meetingMode'
  where e.id=event_row.id and e.studio_id=action.studio_id;

  delete from public.calendar_event_invites i
    where i.event_id=event_row.id and not (i.user_id=any(requested_ids));
  insert into public.calendar_event_invites(event_id,user_id,status,invited_by)
    select event_row.id, selected.user_id, 'pending'::public.calendar_event_invitation_status, actor
    from unnest(requested_ids) selected(user_id)
    where not (selected.user_id=any(current_ids));

  return event_row.id;
end;
$$;
revoke all on function public.edit_mcp_calendar_event() from public,anon,authenticated,service_role;
grant execute on function public.edit_mcp_calendar_event() to authenticated;

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint)
values ('edit_calendar_event','studioflow:write',false,'POST /rpc/edit_mcp_calendar_event');

notify pgrst, 'reload schema';
