-- Bind supported one-occurrence event inserts to the approved request and
-- series version. The existing calendar triggers keep validation, visibility,
-- and reconciliation outbox behavior in the same transaction.

create function private.guard_ai_calendar_occurrence_override()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  action public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
  event_input jsonb;
  series public.calendar_events;
  actor uuid := (select auth.uid());
begin
  if action_id is null then return new; end if;

  select a.* into action from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=actor;
  if not found then return new; end if;
  if action.operation not in ('edit_calendar_occurrence','cancel_calendar_occurrence') then return new; end if;
  if action.studio_id is distinct from new.studio_id or action.status<>'claimed' or action.guarded_write_at is null then
    raise insufficient_privilege using message='Approved calendar occurrence action required';
  end if;
  request:=action.payload->'request';
  snapshot:=action.payload#>'{preview,snapshot}';

  select e.* into series from public.calendar_events e
  where e.id=(request->>'seriesId')::uuid and e.studio_id=action.studio_id
  for update;
  if not found or series.cancelled_at is not null or series.event_type<>'general'
    or series.recurrence_rule is null or series.organizer_id is distinct from actor
    or not private.can_manage_calendar_event(series.id)
    or series.updated_at is distinct from (snapshot->>'updatedAt')::timestamptz
    or series.recurrence_rule is distinct from snapshot->'recurrenceRule'
    or series.starts_at is distinct from (snapshot->>'startsAt')::timestamptz
    or series.ends_at is distinct from (snapshot->>'endsAt')::timestamptz
    or series.all_day is distinct from (snapshot->>'allDay')::boolean
    or series.organizer_id is distinct from (snapshot->>'organizerId')::uuid
    or series.title is distinct from snapshot->>'title'
    or series.project_id is distinct from nullif(snapshot->>'projectId','')::uuid
    or series.description is distinct from nullif(snapshot->>'description','')
    or series.location is distinct from nullif(snapshot->>'location','')
    or series.meeting_url is distinct from nullif(snapshot->>'meetingUrl','')
    or series.meeting_mode::text is distinct from nullif(snapshot->>'meetingMode','')
    or (request->>'occurrenceStart')::timestamptz is distinct from (snapshot->>'occurrenceStart')::timestamptz
    or new.studio_id is distinct from action.studio_id
    or new.created_by is distinct from actor or new.organizer_id is distinct from series.organizer_id
    or new.series_id is distinct from series.id
    or new.occurrence_start is distinct from (request->>'occurrenceStart')::timestamptz
    or new.recurrence_rule is not null
    or exists (select 1 from public.calendar_events exception
      where exception.series_id=series.id and exception.occurrence_start=new.occurrence_start)
    or exists (select 1 from public.calendar_event_invites invite where invite.event_id=series.id)
  then raise exception 'Calendar series changed or occurrence is unavailable'; end if;

  if action.operation='edit_calendar_occurrence' then
    event_input:=request->'event';
    if new.event_type::text is distinct from 'general'
      or new.title is distinct from event_input->>'title'
      or new.project_id is distinct from nullif(event_input->>'projectId','')::uuid
      or new.description is distinct from nullif(event_input->>'description','')
      or new.starts_at is distinct from (event_input->>'startsAt')::timestamptz
      or new.ends_at is distinct from (event_input->>'endsAt')::timestamptz
      or new.all_day is distinct from (event_input->>'allDay')::boolean
      or new.location is distinct from nullif(event_input->>'location','')
      or new.meeting_url is distinct from nullif(event_input->>'meetingUrl','')
      or new.meeting_mode is not null
      or new.compensates_time_off_request_id is not null or new.assignee_id is not null
      or new.cancelled_at is not null
    then raise insufficient_privilege using message='Calendar occurrence edit differs from the approved general event'; end if;
  else
    if new.title is distinct from series.title
      or new.project_id is distinct from series.project_id
      or new.description is distinct from series.description
      or new.event_type is distinct from series.event_type
      or new.starts_at is distinct from series.starts_at
      or new.ends_at is distinct from series.ends_at
      or new.all_day is distinct from series.all_day
      or new.location is distinct from series.location
      or new.meeting_url is distinct from series.meeting_url
      or new.meeting_mode is distinct from series.meeting_mode
      or new.cancelled_at is null
    then raise insufficient_privilege using message='Calendar occurrence cancellation differs from the approved action'; end if;
  end if;
  return new;
end;
$$;

revoke all on function private.guard_ai_calendar_occurrence_override() from public,anon,authenticated,service_role;
create trigger guard_ai_calendar_occurrence_override_before_insert
before insert on public.calendar_events
for each row execute function private.guard_ai_calendar_occurrence_override();

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint) values
  ('edit_calendar_occurrence','studioflow:write',false,'POST /calendar_events'),
  ('cancel_calendar_occurrence','studioflow:write',false,'POST /calendar_events');

notify pgrst,'reload schema';
