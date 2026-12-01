-- Delegated writes require new, explicit consent. Existing tokens keep their
-- read access and cannot gain execution authority through refresh.
alter table public.ai_integration_authorization_codes
  add column execution_consent boolean not null default false
    check (not execution_consent or 'studioflow:write'=any(scopes));
alter table public.ai_integration_grants
  add column execution_consent boolean not null default false
    check (not execution_consent or 'studioflow:write'=any(scopes));
alter table public.ai_integration_action_intents add column execution_access_hash text;
alter table public.ai_integration_audit add column grant_id uuid, add column intent_id uuid;

-- Retire the website's decision path. Preserve committed and terminal receipts.
revoke execute on function public.ai_integration_claim_action(uuid,text,boolean) from authenticated;
revoke execute on function public.ai_integration_issue_execution_ticket(uuid,uuid,uuid) from service_role;
update public.ai_integration_action_intents
  set status='declined',decided_at=clock_timestamp(),finished_at=clock_timestamp(),execution_ticket_hash=null
  where status in ('pending','claimed') and guarded_write_at is null;

create function public.ai_integration_create_execution_code(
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
  perform public.ai_integration_create_delegated_code(
    p_code_hash,p_user_id,p_studio_id,p_client_id,p_redirect_uri,p_issuer,p_resource,p_code_challenge,
    p_native_session_id,p_native_client_id,p_proof_key,p_encrypted_tokens,p_access_expires_at,p_scopes
  );
  if 'studioflow:write'=any(p_scopes) then
    update public.ai_integration_authorization_codes c set execution_consent=true where c.code_hash=p_code_hash;
    insert into public.ai_integration_audit(user_id,studio_id,client_id,action,outcome)
      values(p_user_id,p_studio_id,p_client_id,'delegated_execution_consented','success');
  end if;
end;
$$;

revoke all on function public.ai_integration_create_execution_code(text,uuid,uuid,text,text,text,text,text,uuid,uuid,text,text,timestamptz,text[]) from public,anon,authenticated;
grant execute on function public.ai_integration_create_execution_code(text,uuid,uuid,text,text,text,text,text,uuid,uuid,text,text,timestamptz,text[]) to service_role;

create or replace function public.ai_integration_exchange_delegated_code(
  p_code_hash text, p_code_verifier text, p_redirect_uri text, p_client_id text, p_issuer text, p_resource text,
  p_access_hash text, p_refresh_hash text, p_access_ttl_seconds integer, p_refresh_ttl_seconds integer
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  binding jsonb;
  new_grant_id uuid;
begin
  if not exists (select 1 from private.ai_integration_delegated_sessions delegate where delegate.code_hash = p_code_hash) then
    raise exception 'Invalid delegated authorization code';
  end if;

  binding := public.ai_integration_exchange_code(p_code_hash, p_code_verifier, p_redirect_uri, p_client_id,
    p_issuer, p_resource, p_access_hash, p_refresh_hash, p_access_ttl_seconds, p_refresh_ttl_seconds);
  new_grant_id := (binding->>'grant_id')::uuid;
  update private.ai_integration_delegated_sessions
    set code_hash = null, grant_id = new_grant_id where code_hash = p_code_hash;
  if not found or not exists (select 1 from studioflow_mcp_private.active_grant(new_grant_id)) then
    raise exception 'Invalid delegated authorization code';
  end if;
  update public.ai_integration_grants g set execution_consent=c.execution_consent
    from public.ai_integration_authorization_codes c
    where g.id=new_grant_id and c.code_hash=p_code_hash and c.used_at is not null;
  return binding;
end;
$$;

create or replace function public.ai_integration_resolve_access(
  p_access_hash text, p_issuer text, p_resource text
)
returns table(grant_id uuid, user_id uuid, studio_id uuid, client_id text,
  issuer text, resource text, scopes text[], write_allowed boolean)
language sql stable security definer set search_path = '' as $$
  select g.id, g.user_id, g.studio_id, g.client_id, g.issuer, g.resource, g.scopes,
    (s.write_enabled and g.execution_consent)
  from public.ai_integration_tokens t
  join public.ai_integration_grants g on g.id = t.grant_id
  join public.ai_integration_settings s on s.studio_id = g.studio_id and s.enabled
  join public.studio_members sm on sm.studio_id = g.studio_id and sm.user_id = g.user_id and sm.is_active
  join public.profiles p on p.id = sm.user_id and p.is_active
  where t.token_hash = p_access_hash and t.token_kind = 'access'
    and t.expires_at > now() and t.revoked_at is null and t.consumed_at is null
    and g.expires_at > now() and g.revoked_at is null
    and g.issuer = p_issuer and g.resource = p_resource
    and (select count(*) from public.studio_members active_member
      where active_member.user_id=g.user_id and active_member.is_active)=1
    and 'studioflow:read' = any(g.scopes);
$$;

drop function public.ai_integration_list_grants();

create function public.ai_integration_list_grants()
returns table(id uuid, client_id text, display_name text, resource text, scopes text[], created_at timestamptz,
  expires_at timestamptz, revoked_at timestamptz, last_used_at timestamptz, is_usable boolean, execution_consent boolean)
language sql stable security definer set search_path = '' as $$
  select g.id, g.client_id, c.client_name, g.resource, g.scopes, g.created_at, g.expires_at, g.revoked_at, g.last_used_at,
    exists (select 1 from studioflow_mcp_private.active_grant(g.id))
      and exists (
        select 1 from public.ai_integration_tokens t
        where t.grant_id = g.id and t.revoked_at is null and t.consumed_at is null and t.expires_at > now()
          and t.token_kind = 'refresh'
      ), g.execution_consent
  from public.ai_integration_grants g
  join public.ai_integration_clients c on c.client_id = g.client_id
  join public.studio_members sm on sm.studio_id = g.studio_id and sm.user_id = (select auth.uid()) and sm.is_active
  join public.profiles p on p.id = sm.user_id and p.is_active
  where g.user_id = (select auth.uid()) and g.revoked_at is null and g.expires_at > now()
    and (select count(*) from public.studio_members active_member
      where active_member.user_id = (select auth.uid()) and active_member.is_active) = 1
  order by g.created_at desc;
$$;

revoke all on function public.ai_integration_list_grants() from public,anon,authenticated,service_role;
grant execute on function public.ai_integration_list_grants() to authenticated;

-- The normal browser authorization and RLS rules stay in place. The broker
-- must also prove that this grant includes the new execution consent.
create function private.ai_integration_lock_execution_context(
  p_grant_id uuid, p_user_id uuid, p_studio_id uuid, p_operation text
)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not private.ai_integration_lock_write_context(p_grant_id,p_user_id,p_studio_id,p_operation)
    then return false; end if;
  return exists (select 1 from public.ai_integration_grants g where g.id=p_grant_id and g.execution_consent)
    and exists (select 1 from studioflow_mcp_private.active_grant(p_grant_id) live
      where live.access_expires_at>clock_timestamp());
end;
$$;
revoke all on function private.ai_integration_lock_execution_context(uuid,uuid,uuid,text)
  from public,anon,authenticated,service_role,studioflow_mcp;

create function private.ai_integration_lock_execution_token(p_grant_id uuid,p_access_hash text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform 1 from public.ai_integration_tokens t
    where t.token_hash=p_access_hash and t.grant_id=p_grant_id and t.token_kind='access'
      and t.revoked_at is null and t.consumed_at is null and t.expires_at>clock_timestamp()
    for share;
  return found;
end;
$$;
revoke all on function private.ai_integration_lock_execution_token(uuid,text)
  from public,anon,authenticated,service_role,studioflow_mcp;

create function public.ai_integration_prepare_execution(
  p_grant_id uuid,p_user_id uuid,p_studio_id uuid,p_issuer text,p_resource text,
  p_idempotency_key uuid,p_operation text,p_request jsonb,p_payload jsonb
)
returns table(id uuid,status text,expires_at timestamptz,fingerprint text)
language plpgsql security definer set search_path='' as $$
begin
  if not private.ai_integration_lock_execution_context(p_grant_id,p_user_id,p_studio_id,p_operation)
    then return; end if;
  -- Read the fingerprint in the caller after the existing idempotency RPC
  -- has inserted or resolved the persisted request.
  for id,status,expires_at in
    select prepared.id,prepared.status,prepared.expires_at
    from public.ai_integration_prepare_action(p_grant_id,p_user_id,p_studio_id,p_issuer,p_resource,
      p_idempotency_key,p_operation,p_request,p_payload) prepared
  loop
    select encode(extensions.digest(convert_to(a.payload::text,'UTF8'),'sha256'),'hex')
      into strict fingerprint from public.ai_integration_action_intents a where a.id=ai_integration_prepare_execution.id;
    return next;
  end loop;
end;
$$;
revoke all on function public.ai_integration_prepare_execution(uuid,uuid,uuid,text,text,uuid,text,jsonb,jsonb)
  from public,anon,authenticated;
grant execute on function public.ai_integration_prepare_execution(uuid,uuid,uuid,text,text,uuid,text,jsonb,jsonb)
  to service_role;

-- A tool call is the client's decision under the grant. The fingerprint binds
-- the exact stored payload and does not attest to a human gesture.
create function public.ai_integration_decide_execution(
  p_id uuid,p_fingerprint text,p_grant_id uuid,p_access_hash text,p_native_session_id uuid,p_execute boolean
)
returns table(operation text,status text,payload jsonb,ticket text)
language plpgsql security definer set search_path='' as $$
declare intent public.ai_integration_action_intents; proof text;
begin
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=p_id and a.grant_id=p_grant_id;
  if not found or p_execute is null or p_fingerprint is null
    or not private.ai_integration_lock_execution_context(intent.grant_id,intent.user_id,intent.studio_id,intent.operation)
    or not exists (select 1 from studioflow_mcp_private.active_grant(intent.grant_id) live
      where live.native_session_id=p_native_session_id)
    or not private.ai_integration_lock_execution_token(p_grant_id,p_access_hash)
  then return; end if;

  if p_execute then proof:=encode(extensions.gen_random_bytes(32),'hex'); end if;
  update public.ai_integration_action_intents a
    set status=case when p_execute then 'claimed' else 'declined' end,
      decided_at=clock_timestamp(),finished_at=case when not p_execute then clock_timestamp() end,
      execution_access_hash=case when p_execute then p_access_hash end,
      execution_ticket_hash=extensions.digest(convert_to(proof,'UTF8'),'sha256')
    where a.id=p_id and a.grant_id=p_grant_id and a.status='pending' and a.expires_at>clock_timestamp()
      and a.guarded_write_at is null
      and encode(extensions.digest(convert_to(a.payload::text,'UTF8'),'sha256'),'hex')=p_fingerprint
    returning a.* into intent;
  if not found then
    -- Resolve retries by ID AND fingerprint without acquiring a second ticket.
    return query select a.operation,private.ai_integration_action_status(a),null::jsonb,null::text
      from public.ai_integration_action_intents a
      where a.id=p_id and a.grant_id=p_grant_id and a.status<>'pending'
        and encode(extensions.digest(convert_to(a.payload::text,'UTF8'),'sha256'),'hex')=p_fingerprint;
    return;
  end if;

  insert into public.ai_integration_audit(user_id,studio_id,client_id,action,outcome,request_hash,grant_id,intent_id)
    select intent.user_id,intent.studio_id,g.client_id,
      case when p_execute then 'delegated_action_claimed' else 'delegated_action_cancelled' end,
      'success',intent.request_hash,intent.grant_id,intent.id
    from public.ai_integration_grants g where g.id=intent.grant_id;

  return query select intent.operation,intent.status,case when p_execute then intent.payload end,proof;
end;
$$;
revoke all on function public.ai_integration_decide_execution(uuid,text,uuid,text,uuid,boolean)
  from public,anon,authenticated;
grant execute on function public.ai_integration_decide_execution(uuid,text,uuid,text,uuid,boolean)
  to service_role;

alter table public.ai_integration_audit
  drop constraint ai_integration_audit_outcome_check,
  add constraint ai_integration_audit_outcome_check check (outcome in ('success','denied','replay','uncertain'));

create function public.ai_integration_finish_execution(p_id uuid,p_grant_id uuid,p_status text,p_result jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare intent public.ai_integration_action_intents;
begin
  if p_status is null or p_status not in ('completed','failed','uncertain')
    then raise exception 'Invalid action outcome'; end if;
  update public.ai_integration_action_intents a
    set status=case
      when a.guarded_write_at is not null and a.payload->>'kind' is distinct from 'domain' then 'completed'
      when (p_status='completed')<>(a.guarded_write_at is not null) then 'uncertain'
      else p_status end,
      result=case when p_status='completed' and a.guarded_write_at is not null
        and octet_length(p_result::text)<=8000 then p_result end,
      execution_ticket_hash=null,execution_access_hash=null,finished_at=clock_timestamp()
    where a.id=p_id and a.grant_id=p_grant_id and a.status='claimed' and a.execution_access_hash is not null
    returning a.* into intent;
  if not found then return; end if;
  insert into public.ai_integration_audit(user_id,studio_id,client_id,action,outcome,request_hash,grant_id,intent_id)
    select intent.user_id,intent.studio_id,g.client_id,intent.operation,
      case intent.status when 'completed' then 'success' when 'failed' then 'denied' else 'uncertain' end,
      intent.request_hash,intent.grant_id,intent.id
    from public.ai_integration_grants g where g.id=intent.grant_id;
end;
$$;
revoke all on function public.ai_integration_finish_execution(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.ai_integration_finish_execution(uuid,uuid,text,jsonb) to service_role;

-- This narrow pre-request gate is the only way the native session can adopt
-- actor RLS for a write. Check method and path before elevating the role.
create function studioflow_mcp_private.write_permitted(p_claims jsonb,p_method text,p_path text,p_proof text)
returns boolean language plpgsql security definer set search_path='' as $$
declare intent public.ai_integration_action_intents; endpoint text;
begin
  if p_proof is null or p_proof !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[.][0-9a-f]{64}$'
    then return false; end if;
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=split_part(p_proof,'.',1)::uuid and a.user_id=(p_claims->>'studioflow_actor_id')::uuid
      and a.status='claimed' and a.guarded_write_at is null and a.expires_at>clock_timestamp()
      and a.decided_at>clock_timestamp()-interval '90 seconds'
      and a.execution_ticket_hash=extensions.digest(convert_to(split_part(p_proof,'.',2),'UTF8'),'sha256');
  if not found then return false; end if;

  select t.mutation_endpoint into endpoint from private.ai_integration_domain_tools t where t.operation=intent.operation;
  endpoint:=coalesce(endpoint,case intent.operation
    when 'create_task' then 'POST /rpc/create_task_with_checklist'
    when 'update_task_status' then 'PATCH /tasks'
    when 'add_task_comment' then 'POST /task_comments'
    when 'create_calendar_event' then 'POST /rpc/create_calendar_event_with_invites'
  end);
  if endpoint is null or p_method||' '||p_path is distinct from endpoint
    or not private.ai_integration_lock_execution_context(intent.grant_id,intent.user_id,intent.studio_id,intent.operation)
    or not exists (select 1 from studioflow_mcp_private.active_grant(intent.grant_id) live
      where live.native_session_id=(p_claims->>'session_id')::uuid
        and live.native_client_id=(p_claims->>'client_id')::uuid and live.user_id=intent.user_id)
    or not private.ai_integration_lock_execution_token(intent.grant_id,intent.execution_access_hash)
    then return false; end if;
  return true;
end;
$$;
revoke all on function studioflow_mcp_private.write_permitted(jsonb,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function studioflow_mcp_private.write_permitted(jsonb,text,text,text) to studioflow_mcp;

create or replace function studioflow_mcp_private.pre_request()
returns void language plpgsql set search_path = '' as $$
declare
  claims jsonb := current_setting('request.jwt.claims',true)::jsonb;
  headers jsonb := current_setting('request.headers',true)::jsonb;
  proof text;
  proof_epoch text;
  request_method text:=coalesce(current_setting('request.method',true),'');
  request_path text:=coalesce(current_setting('request.path',true),'');
  writing boolean;
begin
  if current_user <> 'studioflow_mcp' then
    if nullif(claims->>'client_id','') is not null
      or headers ? 'x-studioflow-approved-action' or claims ? 'studioflow_ai_action'
    then raise insufficient_privilege using message='StudioFlow delegation cannot access the Data API'; end if;
    return;
  end if;

  if claims->>'role' is distinct from 'studioflow_mcp'
    or claims->>'sub' is distinct from '00000000-0000-0000-0000-000000000001'
    or claims->>'scope' is distinct from 'email'
    or claims->>'studioflow_actor_id' is null or claims->>'session_id' is null or claims->>'client_id' is null
  then raise insufficient_privilege using message='StudioFlow delegation cannot access the Data API'; end if;

  writing:=request_method in ('POST','PATCH','PUT','DELETE');
  if writing then
    if current_setting('transaction_read_only') is distinct from 'off'
      or not studioflow_mcp_private.write_permitted(claims,request_method,request_path,headers->>'x-studioflow-approved-action')
      then raise insufficient_privilege using message='StudioFlow delegation cannot access the Data API'; end if;
  else
    proof:=headers->>'x-studioflow-delegated-read';
    if current_setting('transaction_read_only') is distinct from 'on' or request_method not in ('GET','HEAD')
      or proof is null or proof !~ '^[0-9]{10,12}[.][0-9a-f]{64}$'
      then raise insufficient_privilege using message='StudioFlow delegation cannot access the Data API'; end if;
    proof_epoch:=split_part(proof,'.',1);
    if abs(proof_epoch::bigint-floor(extract(epoch from statement_timestamp())))>30
      or not studioflow_mcp_private.read_permitted(claims,proof_epoch,request_method,request_path,split_part(proof,'.',2))
      then raise insufficient_privilege using message='StudioFlow delegation cannot access the Data API'; end if;
  end if;

  perform set_config('request.jwt.claims',jsonb_set(claims,'{sub}',claims->'studioflow_actor_id')::text,true);
  perform set_config('role','authenticated',true);
  if writing then perform studioflow_mcp_private.apply_domain_ticket(); end if;
end;
$$;

notify pgrst, 'reload schema';
