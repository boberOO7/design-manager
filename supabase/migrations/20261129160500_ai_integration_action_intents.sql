-- An MCP credential can request browser approval. Only the owning user's
-- StudioFlow session can claim the persisted operation for execution.
create table public.ai_integration_action_intents (
  id uuid primary key default gen_random_uuid(),
  grant_id uuid not null,
  user_id uuid not null,
  studio_id uuid not null,
  idempotency_key uuid not null,
  operation text not null check (operation in ('create_task','update_task_status','add_task_comment','create_calendar_event')),
  request_hash text not null check (length(request_hash) = 64),
  payload jsonb not null check (jsonb_typeof(payload)='object' and octet_length(payload::text)<=12000),
  status text not null default 'pending' check (status in ('pending','claimed','declined','completed','failed','uncertain')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now()+interval '15 minutes'),
  decided_at timestamptz,
  finished_at timestamptz,
  foreign key(grant_id,user_id,studio_id) references public.ai_integration_grants(id,user_id,studio_id) on delete cascade,
  unique(grant_id,idempotency_key)
);
create index ai_integration_action_intents_actor_idx on public.ai_integration_action_intents(user_id,studio_id,created_at desc);
alter table public.ai_integration_action_intents enable row level security;
revoke all on public.ai_integration_action_intents from public, anon, authenticated;
grant all on public.ai_integration_action_intents to service_role;

create function private.ai_integration_lock_write_context(
  p_grant_id uuid,p_user_id uuid,p_studio_id uuid,p_operation text
) returns boolean language plpgsql security definer set search_path='' as $$
declare actor_role public.studio_members.system_role%type;
begin
  perform 1 from public.ai_integration_settings s
    where s.studio_id=p_studio_id and s.enabled and s.write_enabled for share;
  if not found then return false; end if;
  select sm.system_role into actor_role
    from public.studio_members sm join public.profiles p on p.id=sm.user_id and p.is_active
    where sm.studio_id=p_studio_id and sm.user_id=p_user_id and sm.is_active for share of sm,p;
  if not found or (select count(*) from public.studio_members s where s.user_id=p_user_id and s.is_active)<>1
    or (p_operation in ('create_task','create_calendar_event') and actor_role<>'admin')
    then return false; end if;
  perform 1 from public.ai_integration_grants g
    where g.id=p_grant_id and g.user_id=p_user_id and g.studio_id=p_studio_id
      and g.revoked_at is null and g.expires_at>now()
      and g.scopes @> array['studioflow:read','studioflow:write']::text[]
    for share;
  return found;
end;
$$;
revoke all on function private.ai_integration_lock_write_context(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;

create function public.ai_integration_prepare_action(
  p_grant_id uuid,p_user_id uuid,p_studio_id uuid,p_issuer text,p_resource text,
  p_idempotency_key uuid,p_operation text,p_request jsonb,p_payload jsonb
) returns table(id uuid,status text,expires_at timestamptz)
language plpgsql security definer set search_path='' as $$
declare intent public.ai_integration_action_intents; fingerprint text;
begin
  if not private.ai_integration_lock_write_context(p_grant_id,p_user_id,p_studio_id,p_operation)
    or not exists(select 1 from public.ai_integration_grants g
      where g.id=p_grant_id and g.issuer=p_issuer and g.resource=p_resource)
    then raise exception 'Action scope is unavailable'; end if;
  fingerprint:=encode(extensions.digest(convert_to(p_request::text,'UTF8'),'sha256'),'hex');
  insert into public.ai_integration_action_intents(grant_id,user_id,studio_id,idempotency_key,operation,request_hash,payload)
    values(p_grant_id,p_user_id,p_studio_id,p_idempotency_key,p_operation,fingerprint,p_payload)
    on conflict(grant_id,idempotency_key) do nothing;
  select a.* into strict intent from public.ai_integration_action_intents a
    where a.grant_id=p_grant_id and a.idempotency_key=p_idempotency_key;
  if intent.operation<>p_operation or intent.request_hash<>fingerprint
    then raise exception 'Idempotency key already belongs to a different action' using errcode='23505'; end if;
  return query select intent.id,
    case when intent.status='pending' and intent.expires_at<=now() then 'expired' else intent.status end,
    intent.expires_at;
end;
$$;

create function public.ai_integration_get_action_intent(p_id uuid)
returns table(operation text,payload jsonb,status text,expires_at timestamptz,client_name text,fingerprint text)
language sql stable security definer set search_path='' as $$
  select a.operation,a.payload,
    case when a.status='pending' and a.expires_at<=now() then 'expired' else a.status end,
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

create function public.ai_integration_claim_action(
  p_id uuid,p_fingerprint text,p_approve boolean
) returns table(grant_id uuid,operation text,payload jsonb)
language plpgsql security definer set search_path='' as $$
declare intent public.ai_integration_action_intents; actor uuid := (select auth.uid());
begin
  select a.* into intent from public.ai_integration_action_intents a where a.id=p_id and a.user_id=actor;
  if not found or not private.ai_integration_lock_write_context(intent.grant_id,actor,intent.studio_id,intent.operation)
    then return; end if;

  update public.ai_integration_action_intents a
    set status=case when p_approve then 'claimed' else 'declined' end,decided_at=now()
    where a.id=p_id and a.user_id=actor and a.status='pending' and a.expires_at>now()
      and encode(extensions.digest(convert_to(a.payload::text,'UTF8'),'sha256'),'hex')=p_fingerprint
    returning a.* into intent;
  if found and p_approve then return query select intent.grant_id,intent.operation,intent.payload; end if;
end;
$$;

create function public.ai_integration_finish_action(p_id uuid,p_grant_id uuid,p_status text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_status not in ('completed','failed','uncertain') then raise exception 'Invalid action outcome'; end if;
  update public.ai_integration_action_intents a set status=p_status,finished_at=now()
    where a.id=p_id and a.grant_id=p_grant_id and a.status='claimed';
end;
$$;

revoke all on function public.ai_integration_prepare_action(uuid,uuid,uuid,text,text,uuid,text,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.ai_integration_finish_action(uuid,uuid,text) from public,anon,authenticated;
revoke all on function public.ai_integration_get_action_intent(uuid) from public,anon;
revoke all on function public.ai_integration_claim_action(uuid,text,boolean) from public,anon;
grant execute on function public.ai_integration_prepare_action(uuid,uuid,uuid,text,text,uuid,text,jsonb,jsonb) to service_role;
grant execute on function public.ai_integration_finish_action(uuid,uuid,text) to service_role;
grant execute on function public.ai_integration_get_action_intent(uuid) to authenticated;
grant execute on function public.ai_integration_claim_action(uuid,text,boolean) to authenticated;

create function public.ai_integration_set_write_enabled(p_enabled boolean)
returns void language plpgsql security definer set search_path='' as $$
declare target_studio uuid;
begin
  select s.studio_id into target_studio
    from public.ai_integration_settings s
    join public.studio_members m on m.studio_id=s.studio_id and m.user_id=(select auth.uid())
    join public.profiles p on p.id=m.user_id and p.is_active
    where s.enabled and m.is_active and m.system_role='admin'
      and (select count(*) from public.studio_members active where active.user_id=m.user_id and active.is_active)=1
    for update of s;
  if not found then raise exception 'Enabled studio and active administrator required'; end if;
  perform 1 from public.studio_members m join public.profiles p on p.id=m.user_id and p.is_active
    where m.studio_id=target_studio and m.user_id=(select auth.uid()) and m.is_active and m.system_role='admin'
    for share of m,p;
  if not found then raise exception 'Active administrator required'; end if;
  update public.ai_integration_settings set write_enabled=p_enabled,updated_at=now()
    where studio_id=target_studio and enabled;
end;
$$;
revoke all on function public.ai_integration_set_write_enabled(boolean) from public,anon;
grant execute on function public.ai_integration_set_write_enabled(boolean) to authenticated;

create function private.ai_integration_cancel_pending_actions()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.ai_integration_action_intents set status='declined',decided_at=now()
    where studio_id=new.studio_id and status='pending';
  return new;
end;
$$;
revoke all on function private.ai_integration_cancel_pending_actions() from public,anon,authenticated,service_role;
create trigger ai_integration_cancel_pending_actions
after update of write_enabled on public.ai_integration_settings
for each row when (old.write_enabled and not new.write_enabled)
execute function private.ai_integration_cancel_pending_actions();
