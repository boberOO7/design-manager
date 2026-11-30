-- Outer write scope lets the MCP broker prepare intents. Its native OAuth
-- session keeps the email scope and the same read-only Data API gate.

create or replace function studioflow_mcp_private.active_grant(p_grant_id uuid)
returns table (native_session_id uuid, proof_key text, encrypted_tokens text, access_expires_at timestamptz,
  user_id uuid, native_client_id uuid)
language sql stable
set search_path = ''
as $$
  select delegate.native_session_id, delegate.proof_key, delegate.encrypted_tokens, delegate.access_expires_at,
    g.user_id, pilot.native_client_id
  from private.ai_integration_delegated_sessions delegate
  join public.ai_integration_grants g on g.id = delegate.grant_id
  join private.ai_integration_pilot pilot on pilot.studio_id = g.studio_id and g.user_id = any(pilot.user_ids)
  join auth.oauth_clients client on client.id = pilot.native_client_id and client.deleted_at is null
  join auth.sessions native on native.id = delegate.native_session_id and native.user_id = g.user_id
    and native.oauth_client_id = pilot.native_client_id and native.scopes = 'email'
  join public.ai_integration_settings settings on settings.studio_id = g.studio_id and settings.enabled
  join public.studio_members member on member.studio_id = g.studio_id and member.user_id = g.user_id and member.is_active
  join public.profiles profile on profile.id = member.user_id and profile.is_active
  where g.id = p_grant_id and g.revoked_at is null and g.expires_at > now()
    and (g.scopes = array['studioflow:read']::text[]
         or g.scopes = array['studioflow:read','studioflow:write']::text[])
    and (native.not_after is null or native.not_after > now())
    and (select count(*) from public.studio_members active_member
      where active_member.user_id = g.user_id and active_member.is_active) = 1;
$$;

drop function public.ai_integration_create_delegated_code(text,uuid,uuid,text,text,text,text,text,uuid,uuid,text,text,timestamptz);

create function public.ai_integration_create_delegated_code(
  p_code_hash text, p_user_id uuid, p_studio_id uuid, p_client_id text,
  p_redirect_uri text, p_issuer text, p_resource text, p_code_challenge text,
  p_native_session_id uuid, p_native_client_id uuid, p_proof_key text,
  p_encrypted_tokens text, p_access_expires_at timestamptz,
  p_scopes text[] default array['studioflow:read']::text[]
)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_scopes is null or p_scopes not in (array['studioflow:read']::text[], array['studioflow:read','studioflow:write']::text[])
    or not public.ai_integration_pilot_allows(p_user_id, p_studio_id, p_native_client_id)
    or p_access_expires_at <= now()
    or not exists (
      select 1 from auth.sessions native where native.id = p_native_session_id
       and native.user_id = p_user_id and native.oauth_client_id = p_native_client_id
       and native.scopes = 'email' and (native.not_after is null or native.not_after > now())
    )
  then
    raise exception 'Invalid or unavailable native OAuth session';
  end if;

  perform public.ai_integration_create_code(p_code_hash, p_user_id, p_studio_id, p_client_id,
    p_redirect_uri, p_issuer, p_resource, p_code_challenge, p_scopes);
  insert into private.ai_integration_delegated_sessions
    (native_session_id, code_hash, proof_key, encrypted_tokens, access_expires_at)
    values (p_native_session_id, p_code_hash, p_proof_key, p_encrypted_tokens, p_access_expires_at);
end;
$$;

revoke all on function public.ai_integration_create_delegated_code(text,uuid,uuid,text,text,text,text,text,uuid,uuid,text,text,timestamptz,text[]) from public, anon, authenticated;
grant execute on function public.ai_integration_create_delegated_code(text,uuid,uuid,text,text,text,text,text,uuid,uuid,text,text,timestamptz,text[]) to service_role;


alter table public.ai_integration_action_intents add column execution_ticket_hash bytea;

-- The signed-in user claims the fingerprint. Only the application server can
-- issue an execution credential for that already claimed action.
create function public.ai_integration_issue_execution_ticket(p_id uuid, p_grant_id uuid, p_user_id uuid)
returns text
language plpgsql security definer set search_path='' as $$
declare intent public.ai_integration_action_intents; ticket text;
begin
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=p_id and a.grant_id=p_grant_id and a.user_id=p_user_id;
  if not found
    or not private.ai_integration_lock_write_context(intent.grant_id,intent.user_id,intent.studio_id,intent.operation)
    or not exists (select 1 from studioflow_mcp_private.active_grant(intent.grant_id))
    then return null; end if;
  ticket := encode(extensions.gen_random_bytes(32),'hex');
  update public.ai_integration_action_intents a
    set execution_ticket_hash=extensions.digest(convert_to(ticket,'UTF8'),'sha256')
    where a.id=p_id and a.status='claimed' and a.guarded_write_at is null and a.execution_ticket_hash is null
      and a.expires_at>clock_timestamp() and a.decided_at>clock_timestamp()-interval '90 seconds';
  if not found then return null; end if;
  return ticket;
end;
$$;
revoke all on function public.ai_integration_issue_execution_ticket(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.ai_integration_issue_execution_ticket(uuid,uuid,uuid) to service_role;

create function private.ai_integration_execution_intent_id()
returns uuid language plpgsql security definer set search_path='' as $$
declare
  proof text := nullif(current_setting('request.headers',true),'')::jsonb->>'x-studioflow-approved-action';
  intent_id uuid;
begin
  -- The old local signed claim remains valid for previously supported callers.
  if proof is null then return nullif(auth.jwt()->>'studioflow_ai_action','')::uuid; end if;
  if proof !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.][0-9a-f]{64}$' then
    raise insufficient_privilege using message='Invalid StudioFlow action execution credential';
  end if;
  intent_id := split_part(proof,'.',1)::uuid;
  if not exists (
    select 1 from public.ai_integration_action_intents a
    where a.id=intent_id and a.user_id=(select auth.uid()) and a.status='claimed'
      and a.expires_at>clock_timestamp() and a.decided_at>clock_timestamp()-interval '90 seconds'
      and a.execution_ticket_hash=extensions.digest(convert_to(split_part(proof,'.',2),'UTF8'),'sha256')
      and current_setting('request.method',true)||' '||current_setting('request.path',true) = case a.operation
        when 'create_task' then 'POST /rpc/create_task_with_checklist'
        when 'update_task_status' then 'PATCH /tasks'
        when 'add_task_comment' then 'POST /task_comments'
        when 'create_calendar_event' then 'POST /rpc/create_calendar_event_with_invites'
      end
      and exists (select 1 from studioflow_mcp_private.active_grant(a.grant_id))
  ) then raise insufficient_privilege using message='Invalid StudioFlow action execution credential'; end if;
  return intent_id;
end;
$$;
revoke all on function private.ai_integration_execution_intent_id() from public, anon, authenticated, service_role;

create or replace function private.ai_integration_guard_action_write()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  action_id uuid := private.ai_integration_execution_intent_id();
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
      or (old.assignee_id is distinct from actor_id and not private.is_studio_admin(intent.studio_id))
      or old.status is distinct from intent.payload->>'currentStatus'
      or old.updated_at is distinct from (intent.payload->>'updatedAt')::timestamptz
      or new.status is distinct from input->>'status'
      or (to_jsonb(new)-'status') is distinct from (to_jsonb(old)-'status')
    then raise exception 'Task status differs from the approved action'; end if;
  elsif expected_operation='add_task_comment' then
    if new.studio_id is distinct from intent.studio_id or new.author_id is distinct from actor_id
      or new.task_id is distinct from (input->>'taskId')::uuid or new.body is distinct from input->>'body'
    then raise exception 'Task comment differs from the approved action'; end if;
  elsif expected_operation='create_calendar_event' then
    if new.studio_id is distinct from intent.studio_id or new.created_by is distinct from actor_id
      or new.organizer_id is distinct from actor_id or new.event_type::text is distinct from coalesce(input->>'eventType','meeting')
      or new.event_type::text not in ('general','meeting','presentation')
      or new.meeting_mode is distinct from (case when new.event_type::text in ('meeting','presentation')
        then coalesce(input->>'meetingMode','offline') else null end)
      or new.all_day is distinct from coalesce((input->>'allDay')::boolean,false)
      or new.title is distinct from input->>'title' or new.location is distinct from nullif(input->>'location','')
      or new.description is distinct from nullif(input->>'description','')
      or new.meeting_url is distinct from nullif(input->>'meetingUrl','')
      or new.starts_at is distinct from (input->>'startsAt')::timestamptz
      or new.ends_at is distinct from (input->>'endsAt')::timestamptz
      or new.project_id is distinct from (input->>'projectId')::uuid
      or new.recurrence_rule is not null or new.assignee_id is not null
      or new.series_id is not null or new.occurrence_start is not null or new.cancelled_at is not null
    then raise exception 'Calendar event differs from the approved action'; end if;
  else
    raise exception 'AI action cannot use this mutation';
  end if;

  -- This marker commits or rolls back together with the domain operation.
  -- A repeated HTTP request cannot perform the domain write a second time.
  update public.ai_integration_action_intents set guarded_write_at=clock_timestamp() where id=intent.id;
  return new;
end;
$$;

create or replace function private.ai_integration_guard_calendar_attendees()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  action_id uuid := private.ai_integration_execution_intent_id();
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

-- The canonical RPCs persist child rows in the same transaction as the parent.
-- Check the complete requested collections before the guarded write can commit.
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
    if new.checklist_template_id is not null or new.completed_area_m2 is not null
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

notify pgrst, 'reload schema';
