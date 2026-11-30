-- Static deployment catalog for the broker's additional reads and approved actions.
-- A catalog entry never replaces the caller's StudioFlow role or domain RLS.
create table private.ai_integration_read_endpoints (
  path text primary key check (path ~ '^/(rpc/)?[a-z][a-z0-9_]*$'),
  required_scope text not null,
  admin_only boolean not null default false
);
create table private.ai_integration_domain_tools (
  operation text primary key check (operation ~ '^[a-z][a-z0-9_]{0,63}$'),
  required_scope text not null,
  admin_only boolean not null default false,
  mutation_endpoint text check (mutation_endpoint ~ '^(POST|PATCH|PUT|DELETE) /(rpc/)?[a-z][a-z0-9_]*$')
);
revoke all on private.ai_integration_read_endpoints, private.ai_integration_domain_tools
  from public, anon, authenticated, service_role;
insert into private.ai_integration_domain_tools(operation, required_scope) values ('get_action_status','studioflow:write');

create or replace function studioflow_mcp_private.read_permitted(
  p_claims jsonb, p_epoch text, p_method text, p_path text, p_mac text
)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from private.ai_integration_delegated_sessions delegate
    cross join lateral studioflow_mcp_private.active_grant(delegate.grant_id) live
    join public.ai_integration_grants g on g.id=delegate.grant_id
    join public.studio_members m on m.studio_id=g.studio_id and m.user_id=g.user_id and m.is_active
    left join private.ai_integration_read_endpoints endpoint on endpoint.path=p_path
    where delegate.native_session_id=(p_claims->>'session_id')::uuid
      and live.user_id=(p_claims->>'studioflow_actor_id')::uuid
      and live.native_client_id=(p_claims->>'client_id')::uuid
      and p_method in ('GET','HEAD')
      and (
        p_path in (
          '/studio_members', '/profiles', '/projects', '/tasks', '/project_task_stage_columns',
          '/task_deadline_completions', '/task_schedule_dependencies', '/calendar_events', '/work_log_entries',
          '/productivity_attributions', '/notifications', '/project_activity', '/rpc/get_personal_task_ids',
          '/task_active_deadlines', '/task_checklist_items', '/task_comments', '/task_corrections',
          '/task_correction_events', '/task_deadlines', '/task_review_rounds', '/task_status_periods',
          '/project_members', '/project_work_directions', '/calendar_event_invites', '/calendar_event_participants',
          '/time_off_requests', '/studio_days_off', '/work_log_days', '/review_timer_sessions',
          '/rpc/get_calendar_coworker_availability', '/rpc/get_work_log_aggregation',
          '/rpc/get_work_calendar_override_keys'
        )
        or (endpoint.required_scope=any(g.scopes) and (not endpoint.admin_only or m.system_role='admin'))
      )
      and p_mac=encode(extensions.hmac(
        convert_to(p_epoch || chr(10) || p_method || chr(10) || p_path,'UTF8'),decode(live.proof_key,'hex'),'sha256'
      ),'hex')
  );
$$;

alter table public.ai_integration_action_intents
  drop constraint ai_integration_action_intents_operation_check,
  add constraint ai_integration_action_intents_operation_check
    check (operation ~ '^[a-z][a-z0-9_]{0,63}$'),
  add column result jsonb check (result is null or octet_length(result::text)<=8000);

create function private.ai_integration_can_use_action(
  p_operation text, p_scopes text[], p_admin boolean
)
returns boolean language sql stable set search_path = '' as $$
  select p_scopes @> array['studioflow:read','studioflow:write']::text[]
    and (
      p_operation in ('update_task_status','add_task_comment')
      or (p_admin and p_operation in ('create_task','create_calendar_event'))
      or exists (
        select 1 from private.ai_integration_domain_tools t
        where t.operation=p_operation and t.mutation_endpoint is not null
          and t.required_scope=any(p_scopes)
          and (not t.admin_only or p_admin)
      )
    );
$$;
revoke all on function private.ai_integration_can_use_action(text,text[],boolean)
  from public, anon, authenticated, service_role;

create or replace function private.ai_integration_lock_write_context(
  p_grant_id uuid, p_user_id uuid, p_studio_id uuid, p_operation text
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor_role public.studio_members.system_role%type;
begin
  perform 1 from public.ai_integration_settings s
    where s.studio_id=p_studio_id and s.enabled and s.write_enabled for share;
  if not found then return false; end if;
  select sm.system_role into actor_role
    from public.studio_members sm join public.profiles p on p.id=sm.user_id and p.is_active
    where sm.studio_id=p_studio_id and sm.user_id=p_user_id and sm.is_active for share of sm,p;
  if not found or (select count(*) from public.studio_members s where s.user_id=p_user_id and s.is_active)<>1
    then return false; end if;
  perform 1 from public.ai_integration_grants g
    where g.id=p_grant_id and g.user_id=p_user_id and g.studio_id=p_studio_id
      and g.revoked_at is null and g.expires_at>now()
      and private.ai_integration_can_use_action(p_operation,g.scopes,actor_role='admin')
    for share;
  return found;
end;
$$;

create function private.ai_integration_action_status(a public.ai_integration_action_intents)
returns text language sql stable set search_path = '' as $$
  select case
    when a.guarded_write_at is not null
      and a.operation in ('create_task','update_task_status','add_task_comment','create_calendar_event') then 'completed'
    when a.status='pending' and a.expires_at<=now() then 'expired'
    when a.status='claimed' and a.expires_at<=now() then 'uncertain'
    else a.status
  end;
$$;
revoke all on function private.ai_integration_action_status(public.ai_integration_action_intents)
  from public, anon, authenticated, service_role;

create or replace function public.ai_integration_prepare_action(
  p_grant_id uuid,p_user_id uuid,p_studio_id uuid,p_issuer text,p_resource text,
  p_idempotency_key uuid,p_operation text,p_request jsonb,p_payload jsonb
)
returns table(id uuid,status text,expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare intent public.ai_integration_action_intents; fingerprint text;
begin
  if not private.ai_integration_lock_write_context(p_grant_id,p_user_id,p_studio_id,p_operation)
    or not exists(select 1 from public.ai_integration_grants g
      where g.id=p_grant_id and g.issuer=p_issuer and g.resource=p_resource)
    then raise exception 'Action scope is unavailable'; end if;
  fingerprint:=encode(extensions.digest(convert_to(p_request::text,'UTF8'),'sha256'),'hex');
  if p_payload is not null then
    if p_payload->'request' is distinct from p_request
      or (p_payload->>'kind'='domain' and p_payload->>'operation' is distinct from p_operation)
      then raise exception 'Invalid approved action payload'; end if;
    insert into public.ai_integration_action_intents(grant_id,user_id,studio_id,idempotency_key,operation,request_hash,payload)
      values(p_grant_id,p_user_id,p_studio_id,p_idempotency_key,p_operation,fingerprint,p_payload)
      on conflict(grant_id,idempotency_key) do nothing;
  end if;
  select a.* into intent from public.ai_integration_action_intents a
    where a.grant_id=p_grant_id and a.idempotency_key=p_idempotency_key;
  if not found then return; end if;
  if intent.operation<>p_operation or intent.request_hash is distinct from fingerprint
    then raise exception 'Idempotency key already belongs to a different action' using errcode='23505'; end if;
  return query select intent.id,private.ai_integration_action_status(intent),intent.expires_at;
end;
$$;

create or replace function public.ai_integration_get_action_intent(p_id uuid)
returns table(operation text,payload jsonb,status text,expires_at timestamptz,client_name text,fingerprint text)
language sql stable security definer set search_path = '' as $$
  select a.operation,a.payload,private.ai_integration_action_status(a),a.expires_at,c.client_name,
    encode(extensions.digest(convert_to(a.payload::text,'UTF8'),'sha256'),'hex')
  from public.ai_integration_action_intents a
  join public.ai_integration_grants g on g.id=a.grant_id and g.revoked_at is null and g.expires_at>now()
  join public.ai_integration_clients c on c.client_id=g.client_id
  join public.ai_integration_settings s on s.studio_id=a.studio_id and s.enabled and s.write_enabled
  join public.studio_members m on m.studio_id=a.studio_id and m.user_id=a.user_id and m.is_active
  join public.profiles p on p.id=m.user_id and p.is_active
  where a.id=p_id and a.user_id=(select auth.uid())
    and (select count(*) from public.studio_members live where live.user_id=a.user_id and live.is_active)=1
    and private.ai_integration_can_use_action(a.operation,g.scopes,m.system_role='admin');
$$;

create function public.ai_integration_get_action_result(p_id uuid,p_grant_id uuid)
returns table(operation text,status text,result jsonb)
language sql stable security definer set search_path = '' as $$
  select a.operation,private.ai_integration_action_status(a),a.result
  from public.ai_integration_action_intents a
  join public.ai_integration_grants g on g.id=a.grant_id
  join public.studio_members m on m.studio_id=a.studio_id and m.user_id=a.user_id and m.is_active
  join public.ai_integration_settings s on s.studio_id=a.studio_id and s.enabled and s.write_enabled
  where a.id=p_id and a.grant_id=p_grant_id
    and exists (select 1 from studioflow_mcp_private.active_grant(g.id))
    and private.ai_integration_can_use_action(a.operation,g.scopes,m.system_role='admin');
$$;

-- The server records bounded tool-safe fields after receiving the canonical result.
create function public.ai_integration_finish_domain_action(p_id uuid,p_grant_id uuid,p_status text,p_result jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('completed','failed','uncertain') then raise exception 'Invalid action outcome'; end if;
  update public.ai_integration_action_intents a
    set status=case when (p_status='completed' and a.guarded_write_at is null)
      or (p_status='failed' and a.guarded_write_at is not null) then 'uncertain' else p_status end,
      result=case when p_status='completed' and a.guarded_write_at is not null
        and octet_length(p_result::text)<=8000 then p_result else null end,
      finished_at=now()
    where a.id=p_id and a.grant_id=p_grant_id and a.status='claimed' and a.payload->>'kind'='domain';
end;
$$;
revoke all on function public.ai_integration_get_action_result(uuid,uuid),
  public.ai_integration_finish_domain_action(uuid,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.ai_integration_get_action_result(uuid,uuid),
  public.ai_integration_finish_domain_action(uuid,uuid,text,jsonb) to service_role;

-- The domain RPC, where needed, can retrieve the intent verified by the
-- pre-request hook in its own transaction. No argument can set this context.
create function private.ai_integration_domain_intent_id()
returns uuid language sql stable set search_path = '' as $$
  select nullif(current_setting('studioflow_ai.domain_intent_id',true),'')::uuid;
$$;
revoke all on function private.ai_integration_domain_intent_id() from public, anon, authenticated, service_role;

create function studioflow_mcp_private.apply_domain_ticket()
returns void language plpgsql security definer set search_path = '' as $$
declare
  proof text := nullif(current_setting('request.headers',true),'')::jsonb->>'x-studioflow-approved-action';
  intent public.ai_integration_action_intents;
  endpoint text;
begin
  if proof is null then return; end if;
  if proof !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.][0-9a-f]{64}$'
    then raise insufficient_privilege using message='Invalid StudioFlow action execution credential'; end if;
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=split_part(proof,'.',1)::uuid and a.user_id=(select auth.uid());
  if not found then raise insufficient_privilege using message='Invalid StudioFlow action execution credential'; end if;

  select t.mutation_endpoint into endpoint from private.ai_integration_domain_tools t where t.operation=intent.operation;
  if endpoint is null then
    if private.ai_integration_execution_intent_id() is null
      then raise insufficient_privilege using message='Invalid StudioFlow action execution credential'; end if;
    return;
  end if;
  if intent.payload->>'kind' is distinct from 'domain'
    or current_setting('transaction_read_only') is distinct from 'off'
    or current_setting('request.method',true)||' '||current_setting('request.path',true) is distinct from endpoint
    or not private.ai_integration_lock_write_context(intent.grant_id,intent.user_id,intent.studio_id,intent.operation)
    or not exists (select 1 from studioflow_mcp_private.active_grant(intent.grant_id))
  then raise insufficient_privilege using message='Invalid StudioFlow action execution credential'; end if;

  update public.ai_integration_action_intents a set guarded_write_at=clock_timestamp()
    where a.id=intent.id and a.status='claimed' and a.guarded_write_at is null
      and a.expires_at>clock_timestamp() and a.decided_at>clock_timestamp()-interval '90 seconds'
      and a.execution_ticket_hash=extensions.digest(convert_to(split_part(proof,'.',2),'UTF8'),'sha256');
  if not found then raise insufficient_privilege using message='Invalid StudioFlow action execution credential'; end if;
  perform set_config('studioflow_ai.domain_intent_id',intent.id::text,true);
end;
$$;
revoke all on function studioflow_mcp_private.apply_domain_ticket() from public,anon,service_role,studioflow_mcp;
grant execute on function studioflow_mcp_private.apply_domain_ticket() to authenticated;

-- The legacy row-level payload guards remain in place for the old actions.
-- A new registry action sets its own validated, one-shot transaction context.
alter function private.ai_integration_execution_intent_id() rename to ai_integration_legacy_intent_id;
create function private.ai_integration_execution_intent_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select case when private.ai_integration_domain_intent_id() is null then private.ai_integration_legacy_intent_id() end;
$$;
revoke all on function private.ai_integration_execution_intent_id() from public, anon, authenticated, service_role;

create or replace function studioflow_mcp_private.pre_request()
returns void language plpgsql set search_path = '' as $$
declare
  claims jsonb := current_setting('request.jwt.claims',true)::jsonb;
  proof text;
  proof_epoch text;
  request_method text;
  request_path text;
begin
  if current_user <> 'studioflow_mcp' then
    if nullif(claims->>'client_id','') is not null then
      raise insufficient_privilege using message='StudioFlow delegation cannot access the Data API';
    end if;
    if current_user='authenticated' then perform studioflow_mcp_private.apply_domain_ticket(); end if;
    return;
  end if;

  proof := current_setting('request.headers',true)::jsonb->>'x-studioflow-delegated-read';
  request_method := coalesce(current_setting('request.method',true),'');
  request_path := coalesce(current_setting('request.path',true),'');
  if claims->>'role' is distinct from 'studioflow_mcp'
    or claims->>'sub' is distinct from '00000000-0000-0000-0000-000000000001'
    or claims->>'scope' is distinct from 'email'
    or current_setting('transaction_read_only') is distinct from 'on'
    or request_method not in ('GET','HEAD')
    or proof is null or proof !~ '^[0-9]{10,12}[.][0-9a-f]{64}$'
  then raise insufficient_privilege using message='StudioFlow delegation cannot access the Data API'; end if;

  proof_epoch := split_part(proof,'.',1);
  if abs(proof_epoch::bigint-floor(extract(epoch from statement_timestamp())))>30
    or not studioflow_mcp_private.read_permitted(claims,proof_epoch,request_method,request_path,split_part(proof,'.',2))
  then raise insufficient_privilege using message='StudioFlow delegation cannot access the Data API'; end if;

  perform set_config('request.jwt.claims',jsonb_set(claims,'{sub}',claims->'studioflow_actor_id')::text,true);
  perform set_config('role','authenticated',true);
end;
$$;

-- The broker validates each audited tool against its fixed catalog.
alter table public.ai_integration_audit
  drop constraint ai_integration_audit_action_check,
  add constraint ai_integration_audit_action_check check (action ~ '^[a-z][a-z0-9_]{0,63}$');

create or replace function public.ai_integration_audit_tool(
  p_grant_id uuid, p_operation text, p_success boolean
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_grant public.ai_integration_grants; domain_tool private.ai_integration_domain_tools;
begin
  select t.* into domain_tool from private.ai_integration_domain_tools t
    where t.operation=p_operation and t.mutation_endpoint is null;
  if domain_tool.operation is null and p_operation not in (
    'list_my_tasks','list_projects','project_health','list_calendar','personal_productivity',
    'team_productivity','list_notifications','daily_briefing','list_project_changes','list_work_log',
    'search_tasks','task_detail','task_collection','search_projects','project_detail',
    'team_directory','team_member_detail','team_activity','productivity_analysis','work_log_analysis','list_work_log_entries',
    'production_statistics','calendar_statistics','work_statistics','productivity_comparison','calendar_event_details','list_time_off','list_work_notifications'
  ) then raise exception 'Invalid integration operation'; end if;
  select g.* into v_grant from public.ai_integration_grants g
  join public.ai_integration_settings s on s.studio_id=g.studio_id and s.enabled
  join public.studio_members sm on sm.studio_id=g.studio_id and sm.user_id=g.user_id and sm.is_active
  join public.profiles p on p.id=sm.user_id and p.is_active
  where g.id=p_grant_id and g.revoked_at is null and g.expires_at>now()
    and (select count(*) from public.studio_members active_member
      where active_member.user_id=g.user_id and active_member.is_active)=1
  for update of g;
  if not found then raise exception 'Active integration grant not found'; end if;
  if p_success and domain_tool.operation is not null and not (domain_tool.required_scope=any(v_grant.scopes))
    then p_success:=false; end if;
  if p_success and (coalesce(domain_tool.admin_only,false) or p_operation in (
    'team_productivity','team_activity','production_statistics','calendar_statistics','work_statistics','productivity_analysis','productivity_comparison'
  )) and not exists (
    select 1 from public.studio_members sm where sm.user_id=v_grant.user_id
      and sm.studio_id=v_grant.studio_id and sm.is_active and sm.system_role='admin'
  ) then
    insert into public.ai_integration_audit(user_id,studio_id,client_id,action,outcome)
      values(v_grant.user_id,v_grant.studio_id,v_grant.client_id,p_operation,'denied');
    return;
  end if;
  insert into public.ai_integration_audit(user_id,studio_id,client_id,action,outcome)
    values(v_grant.user_id,v_grant.studio_id,v_grant.client_id,p_operation,
      case when p_success then 'success' else 'denied' end);
  if p_success then
    update public.ai_integration_grants set last_used_at = statement_timestamp()
      where id = v_grant.id and (last_used_at is null or last_used_at < statement_timestamp());
  end if;
end;
$$;

notify pgrst, 'reload schema';
