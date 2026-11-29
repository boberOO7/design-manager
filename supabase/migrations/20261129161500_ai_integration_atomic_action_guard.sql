alter table public.ai_integration_action_intents add column guarded_write_at timestamptz;

-- Approved writes use a short-lived, server-signed actor JWT carrying the
-- intent. Browser sessions have no claim and keep ordinary StudioFlow behavior.
create function private.ai_integration_guard_action_write()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  action_id uuid := nullif(auth.jwt()->>'studioflow_ai_action','')::uuid;
  actor_id uuid := auth.uid();
  intent public.ai_integration_action_intents;
  input jsonb;
  expected_operation text;
  target_studio uuid;
begin
  if action_id is null then return new; end if;
  expected_operation := case
    when tg_table_name='tasks' and tg_op='INSERT' then 'create_task'
    when tg_table_name='tasks' and tg_op='UPDATE' then 'update_task_status'
    when tg_table_name='task_comments' then 'add_task_comment'
    when tg_table_name='calendar_events' then 'create_calendar_event'
  end;
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=action_id and a.user_id=actor_id and a.operation=expected_operation;
  if not found or not private.ai_integration_lock_write_context(intent.grant_id,actor_id,intent.studio_id,intent.operation)
    then raise exception 'AI approval is no longer authorized'; end if;
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=action_id and a.status='claimed' and a.guarded_write_at is null and a.expires_at>clock_timestamp() for update;
  if not found then raise exception 'AI approval has expired or already executed'; end if;
  input := intent.payload->'request';

  if expected_operation='create_task' then
    select p.studio_id into target_studio from public.projects p where p.id=new.project_id;
    if target_studio is distinct from intent.studio_id or new.project_id is distinct from (input->>'projectId')::uuid
      or new.title is distinct from input->>'title' or new.description is distinct from nullif(input->>'description','')
      or new.stage is distinct from input->>'stage' or new.priority is distinct from input->>'priority'
      or new.assignee_id is distinct from (input->>'assigneeId')::uuid
      or new.status<>'todo' or new.created_by is distinct from actor_id
    then raise exception 'Task creation differs from the approved action'; end if;
  elsif expected_operation='update_task_status' then
    select p.studio_id into target_studio from public.projects p where p.id=old.project_id;
    if target_studio is distinct from intent.studio_id or old.id is distinct from (input->>'taskId')::uuid
      or old.status is distinct from intent.payload->>'currentStatus'
      or old.updated_at is distinct from (intent.payload->>'updatedAt')::timestamptz
      or new.status is distinct from input->>'status'
    then raise exception 'Task status differs from the approved action'; end if;
  elsif expected_operation='add_task_comment' then
    if new.studio_id is distinct from intent.studio_id or new.author_id is distinct from actor_id
      or new.task_id is distinct from (input->>'taskId')::uuid or new.body is distinct from input->>'body'
    then raise exception 'Task comment differs from the approved action'; end if;
  elsif expected_operation='create_calendar_event' then
    if new.studio_id is distinct from intent.studio_id or new.created_by is distinct from actor_id
      or new.organizer_id is distinct from actor_id or new.event_type<>'meeting'
      or new.meeting_mode is distinct from 'offline' or new.all_day
      or new.title is distinct from input->>'title' or new.location is distinct from input->>'location'
      or new.starts_at is distinct from (input->>'startsAt')::timestamptz
      or new.ends_at is distinct from (input->>'endsAt')::timestamptz
      or new.project_id is distinct from (input->>'projectId')::uuid
      or new.recurrence_rule is not null or new.assignee_id is not null or new.meeting_url is not null
    then raise exception 'Calendar meeting differs from the approved action'; end if;
  else
    raise exception 'AI action cannot use this mutation';
  end if;

  -- This marker commits or rolls back together with the domain operation.
  -- A repeated HTTP request cannot perform the domain write a second time.
  update public.ai_integration_action_intents set guarded_write_at=clock_timestamp() where id=intent.id;
  return new;
end;
$$;
revoke all on function private.ai_integration_guard_action_write() from public,anon,authenticated,service_role;
create trigger ai_integration_guard_task_create before insert on public.tasks
for each row execute function private.ai_integration_guard_action_write();
create trigger ai_integration_guard_task_status before update of status on public.tasks
for each row execute function private.ai_integration_guard_action_write();
create trigger ai_integration_guard_task_comment before insert on public.task_comments
for each row execute function private.ai_integration_guard_action_write();
create trigger ai_integration_guard_calendar_event before insert on public.calendar_events
for each row execute function private.ai_integration_guard_action_write();

create function private.ai_integration_guard_calendar_attendees()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  action_id uuid := nullif(auth.jwt()->>'studioflow_ai_action','')::uuid;
  requested uuid[];
  persisted uuid[];
begin
  if action_id is null then return new; end if;
  select array(select distinct value::uuid
    from jsonb_array_elements_text(a.payload->'request'->'attendeeIds')
    order by value::uuid)
  into requested
  from public.ai_integration_action_intents a
  where a.id=action_id and a.operation='create_calendar_event' and a.guarded_write_at is not null;

  select array(select i.user_id from public.calendar_event_invites i
    where i.event_id=new.id order by i.user_id) into persisted;

  if requested is distinct from persisted then
    raise exception 'Calendar attendees differ from the approved action';
  end if;
  return new;
end;
$$;
revoke all on function private.ai_integration_guard_calendar_attendees() from public,anon,authenticated,service_role;
create constraint trigger ai_integration_guard_calendar_attendees after insert on public.calendar_events
deferrable initially deferred for each row execute function private.ai_integration_guard_calendar_attendees();

create or replace function public.ai_integration_get_action_intent(p_id uuid)
returns table(operation text,payload jsonb,status text,expires_at timestamptz,client_name text,fingerprint text)
language sql stable security definer set search_path='' as $$
  select a.operation,a.payload,
    case when a.guarded_write_at is not null then 'completed'
      when a.status='pending' and a.expires_at<=now() then 'expired'
      when a.status='claimed' and a.expires_at<=now() then 'uncertain'
      else a.status end,
    a.expires_at,c.client_name,
    encode(extensions.digest(convert_to(a.payload::text,'UTF8'),'sha256'),'hex')
  from public.ai_integration_action_intents a
  join public.ai_integration_grants g on g.id=a.grant_id and g.revoked_at is null and g.expires_at>now()
  join public.ai_integration_clients c on c.client_id=g.client_id
  join public.ai_integration_settings s on s.studio_id=a.studio_id and s.enabled and s.write_enabled
  join public.studio_members m on m.studio_id=a.studio_id and m.user_id=a.user_id and m.is_active
  join public.profiles p on p.id=m.user_id and p.is_active
  where a.id=p_id and a.user_id=(select auth.uid())
    and g.scopes @> array['studioflow:read','studioflow:write']::text[]
    and (select count(*) from public.studio_members active where active.user_id=a.user_id and active.is_active)=1
    and (a.operation not in ('create_task','create_calendar_event') or m.system_role='admin');
$$;

create or replace function public.ai_integration_finish_action(p_id uuid,p_grant_id uuid,p_status text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_status not in ('completed','failed','uncertain') then raise exception 'Invalid action outcome'; end if;
  update public.ai_integration_action_intents a
    set status=case when a.guarded_write_at is not null then 'completed'
      when p_status='completed' then 'uncertain' else p_status end,finished_at=now()
    where a.id=p_id and a.grant_id=p_grant_id and a.status='claimed';
end;
$$;
