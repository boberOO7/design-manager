-- OAuth state for StudioFlow's remote MCP resource server. Browser and user
-- roles can reach only the fixed, auth.uid()-guarded management RPCs below.
create table public.ai_integration_settings (
  studio_id uuid primary key references public.studios(id) on delete cascade,
  enabled boolean not null default false,
  write_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null,
  constraint ai_integration_write_requires_enabled check (enabled or not write_enabled)
);

create table public.ai_integration_clients (
  client_id text primary key check (length(client_id) between 8 and 255),
  redirect_uris text[] not null check (cardinality(redirect_uris) between 1 and 20),
  client_name text not null check (length(btrim(client_name)) between 1 and 120),
  created_at timestamptz not null default now()
);

create table public.ai_integration_grants (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  studio_id uuid not null references public.studios(id) on delete cascade,
  client_id text not null references public.ai_integration_clients(client_id) on delete restrict,
  issuer text not null check (length(issuer) between 1 and 2048),
  resource text not null check (length(resource) between 1 and 2048),
  scopes text[] not null check (cardinality(scopes) > 0 and scopes <@ array['studioflow:read','studioflow:write']::text[]),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  constraint ai_integration_grant_expiry_valid check (expires_at > created_at),
  unique (id, user_id, studio_id)
);
create index ai_integration_grants_user_idx on public.ai_integration_grants(user_id, studio_id, created_at desc);

create table public.ai_integration_authorization_codes (
  code_hash text primary key check (length(code_hash) between 40 and 128),
  user_id uuid not null references auth.users(id) on delete cascade,
  studio_id uuid not null references public.studios(id) on delete cascade,
  client_id text not null references public.ai_integration_clients(client_id) on delete restrict,
  issuer text not null check (length(issuer) between 1 and 2048),
  redirect_uri text not null check (length(redirect_uri) between 1 and 2048),
  resource text not null check (length(resource) between 1 and 2048),
  request_binding_hash text not null check (length(request_binding_hash)=64),
  code_challenge text not null check (code_challenge ~ '^[A-Za-z0-9_-]{43}$'),
  scopes text[] not null check (cardinality(scopes) > 0 and scopes <@ array['studioflow:read','studioflow:write']::text[]),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz,
  constraint ai_integration_code_expiry_valid check (expires_at > created_at),
  unique (request_binding_hash)
);
create index ai_integration_codes_expiry_idx on public.ai_integration_authorization_codes(expires_at);

create table public.ai_integration_tokens (
  token_hash text primary key check (length(token_hash) between 40 and 128),
  grant_id uuid not null references public.ai_integration_grants(id) on delete cascade,
  family_id uuid not null,
  token_kind text not null check (token_kind in ('access','refresh')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  revoked_at timestamptz,
  replaced_by_hash text,
  constraint ai_integration_token_expiry_valid check (expires_at > created_at),
  constraint ai_integration_token_replacement_valid check (replaced_by_hash is null or token_kind = 'refresh')
);
create index ai_integration_tokens_grant_idx on public.ai_integration_tokens(grant_id, token_kind, expires_at);
create index ai_integration_tokens_family_idx on public.ai_integration_tokens(family_id) where token_kind = 'refresh';

create table public.ai_integration_rate_limits (
  bucket_hash text not null check (length(bucket_hash) = 64),
  window_start timestamptz not null,
  request_count integer not null check (request_count > 0),
  expires_at timestamptz not null,
  primary key (bucket_hash, window_start)
);
create index ai_integration_rate_limits_expiry_idx on public.ai_integration_rate_limits(expires_at);

create table public.ai_integration_audit (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  user_id uuid references auth.users(id) on delete set null,
  studio_id uuid references public.studios(id) on delete set null,
  client_id text,
  action text not null check (action in (
    'consent_approved','grant_revoked','token_exchange','refresh_replay','tenant_disabled','write_access_changed',
    'list_my_tasks','list_projects','project_health','list_calendar','personal_productivity',
    'team_productivity','list_notifications','daily_briefing','list_project_changes','list_work_log'
  )),
  outcome text not null check (outcome in ('success','denied','replay')),
  request_hash text check (request_hash is null or length(request_hash) = 64)
);
create index ai_integration_audit_studio_idx on public.ai_integration_audit(studio_id, occurred_at desc);

alter table public.ai_integration_settings enable row level security;
alter table public.ai_integration_clients enable row level security;
alter table public.ai_integration_grants enable row level security;
alter table public.ai_integration_authorization_codes enable row level security;
alter table public.ai_integration_tokens enable row level security;
alter table public.ai_integration_rate_limits enable row level security;
alter table public.ai_integration_audit enable row level security;

revoke all on public.ai_integration_settings, public.ai_integration_clients,
  public.ai_integration_grants, public.ai_integration_authorization_codes,
  public.ai_integration_tokens, public.ai_integration_rate_limits,
  public.ai_integration_audit from public, anon, authenticated;
grant all on public.ai_integration_settings, public.ai_integration_clients,
  public.ai_integration_grants, public.ai_integration_authorization_codes,
  public.ai_integration_tokens, public.ai_integration_rate_limits,
  public.ai_integration_audit to service_role;
grant usage, select on sequence public.ai_integration_audit_id_seq to service_role;

-- User grants and studio toggles are the only integration state exposed to the
-- signed-in application, with the live membership and profile rechecked here.
create or replace function public.ai_integration_get_settings()
returns table(enabled boolean, write_enabled boolean)
language sql stable security definer set search_path = '' as $$
  select coalesce((select s.enabled from public.ai_integration_settings s where s.studio_id = member.studio_id), false),
    coalesce((select s.write_enabled from public.ai_integration_settings s where s.studio_id = member.studio_id), false)
  from (select sm.studio_id from public.studio_members sm
        join public.profiles p on p.id = sm.user_id and p.is_active
        where sm.user_id = (select auth.uid()) and sm.is_active
        group by sm.studio_id
        having (select count(*) from public.studio_members active_member
          where active_member.user_id=(select auth.uid()) and active_member.is_active)=1) member
  union all
  select false, false where not exists (
    select 1 from public.studio_members sm join public.profiles p on p.id = sm.user_id and p.is_active
    where sm.user_id = (select auth.uid()) and sm.is_active
  );
$$;

create or replace function public.ai_integration_set_settings(p_enabled boolean, p_write_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare v_studio_id uuid;
begin
  if p_write_enabled and not p_enabled then raise exception 'Write access requires integrations to be enabled'; end if;
  select sm.studio_id into v_studio_id
  from public.studio_members sm join public.profiles p on p.id = sm.user_id and p.is_active
  where sm.user_id = (select auth.uid()) and sm.is_active and sm.system_role = 'admin'
  and (select count(*) from public.studio_members active_member
    where active_member.user_id=(select auth.uid()) and active_member.is_active)=1
  order by sm.joined_at nulls last limit 1;
  if v_studio_id is null then raise exception 'Active studio administrator required'; end if;
  insert into public.ai_integration_settings(studio_id, enabled, write_enabled, updated_by)
  values(v_studio_id, p_enabled, p_write_enabled, (select auth.uid()))
  on conflict (studio_id) do update set enabled = excluded.enabled,
    write_enabled = excluded.write_enabled, updated_by = excluded.updated_by, updated_at = now();
  perform 1 from public.studio_members sm join public.profiles p on p.id=sm.user_id and p.is_active
    where sm.user_id=(select auth.uid()) and sm.studio_id=v_studio_id
      and sm.is_active and sm.system_role='admin'
      and (select count(*) from public.studio_members active_member
        where active_member.user_id=(select auth.uid()) and active_member.is_active)=1
    for share of sm,p;
  if not found then raise exception 'Active studio administrator required'; end if;
  if not p_enabled then
    delete from public.ai_integration_authorization_codes
      where studio_id=v_studio_id and used_at is null;
    update public.ai_integration_grants set revoked_at = now()
      where studio_id = v_studio_id and revoked_at is null;
    update public.ai_integration_tokens t set revoked_at = now()
      from public.ai_integration_grants g
      where g.id = t.grant_id and g.studio_id = v_studio_id and t.revoked_at is null;
    insert into public.ai_integration_audit(studio_id, user_id, action, outcome)
      values(v_studio_id, (select auth.uid()), 'tenant_disabled', 'success');
  elsif not p_write_enabled then
    insert into public.ai_integration_audit(studio_id, user_id, action, outcome)
      values(v_studio_id, (select auth.uid()), 'write_access_changed', 'success');
  end if;
end;
$$;

create or replace function public.ai_integration_list_grants()
returns table(id uuid, client_id text, display_name text, resource text, scopes text[], created_at timestamptz, expires_at timestamptz, revoked_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select g.id, g.client_id, c.client_name, g.resource, g.scopes, g.created_at, g.expires_at, g.revoked_at
  from public.ai_integration_grants g
  join public.ai_integration_clients c on c.client_id = g.client_id
  join public.studio_members sm on sm.studio_id = g.studio_id and sm.user_id = (select auth.uid()) and sm.is_active
  join public.profiles p on p.id = sm.user_id and p.is_active
  where g.user_id = (select auth.uid()) and g.revoked_at is null and g.expires_at > now()
    and (select count(*) from public.studio_members active_member
      where active_member.user_id=(select auth.uid()) and active_member.is_active)=1
  order by g.created_at desc;
$$;

create or replace function public.ai_integration_revoke_grant(p_grant_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_grant public.ai_integration_grants;
begin
  select g.* into v_grant from public.ai_integration_grants g
  join public.studio_members sm on sm.studio_id = g.studio_id and sm.user_id = (select auth.uid()) and sm.is_active
  join public.profiles p on p.id = sm.user_id and p.is_active
  where g.id = p_grant_id and g.user_id = (select auth.uid())
    and (select count(*) from public.studio_members active_member
      where active_member.user_id=(select auth.uid()) and active_member.is_active)=1
  for update of g;
  if not found then raise exception 'Active integration grant not found'; end if;
  update public.ai_integration_grants set revoked_at = coalesce(revoked_at, now()) where id = v_grant.id;
  update public.ai_integration_tokens set revoked_at = coalesce(revoked_at, now())
    where grant_id = v_grant.id and revoked_at is null;
  insert into public.ai_integration_audit(user_id, studio_id, client_id, action, outcome)
    values(v_grant.user_id, v_grant.studio_id, v_grant.client_id, 'grant_revoked', 'success');
end;
$$;

-- The authorization server calls these fixed RPCs with service_role after it
-- validates browser consent and the browser session's canonical membership.
create or replace function public.ai_integration_register_client(
  p_client_id text, p_client_name text, p_redirect_uris text[]
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if (p_client_id !~ '^[A-Za-z0-9._~-]{8,255}$' and p_client_id !~ '^https://[^[:space:]]+$')
    or length(btrim(p_client_name)) not between 1 and 120
    or cardinality(p_redirect_uris) not between 1 and 20
    or exists (select 1 from unnest(p_redirect_uris) uri where length(uri) not between 1 and 2048
      or (uri !~ '^https://[^[:space:]]+$'
        and uri !~ '^http://(localhost|127[.]0[.]0[.]1|\[::1\])(:[0-9]{1,5})?(/[^[:space:]]*)?$'))
    then raise exception 'Invalid OAuth client registration'; end if;
  insert into public.ai_integration_clients(client_id, client_name, redirect_uris)
    values(p_client_id, btrim(p_client_name), p_redirect_uris)
    on conflict(client_id) do nothing;
  if not found and not exists (
    select 1 from public.ai_integration_clients c
    where c.client_id=p_client_id and c.client_name=btrim(p_client_name) and c.redirect_uris=p_redirect_uris
  ) then raise exception 'OAuth client registration does not match the pinned client'; end if;
end;
$$;

create or replace function public.ai_integration_get_client(p_client_id text)
returns table(client_id text, client_name text, redirect_uris text[])
language sql stable security definer set search_path = '' as $$
  select c.client_id,c.client_name,c.redirect_uris
  from public.ai_integration_clients c where c.client_id=p_client_id;
$$;

create or replace function public.ai_integration_create_code(
  p_code_hash text, p_user_id uuid, p_studio_id uuid, p_client_id text,
  p_redirect_uri text, p_issuer text, p_resource text,
  p_code_challenge text, p_scopes text[]
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_code_hash !~ '^[A-Za-z0-9_-]{40,128}$'
    or (p_issuer !~ '^https://[^/[:space:]]+$'
      and p_issuer !~ '^http://(localhost|127[.]0[.]0[.]1|\[::1\])(:[0-9]{1,5})?$')
    or p_resource <> p_issuer || '/api/mcp' or p_redirect_uri !~ '^[^[:space:]]{1,2048}$'
    or p_code_challenge !~ '^[A-Za-z0-9_-]{43}$'
    or cardinality(p_scopes) = 0 or not (p_scopes <@ array['studioflow:read','studioflow:write']::text[])
    or not exists (select 1 from public.ai_integration_clients c
      where c.client_id = p_client_id and p_redirect_uri = any(c.redirect_uris))
    or not exists (select 1 from public.ai_integration_settings s where s.studio_id = p_studio_id and s.enabled)
    or ('studioflow:read' <> all(p_scopes))
    or ('studioflow:write' = any(p_scopes) and not exists (
      select 1 from public.ai_integration_settings s where s.studio_id = p_studio_id and s.write_enabled))
    or not exists (select 1 from public.studio_members sm join public.profiles p on p.id = sm.user_id
      where sm.user_id = p_user_id and sm.studio_id = p_studio_id and sm.is_active and p.is_active
        and (select count(*) from public.studio_members active_member
          where active_member.user_id=p_user_id and active_member.is_active)=1)
    then raise exception 'Invalid or unavailable OAuth authorization request'; end if;
  perform 1 from public.ai_integration_settings s
    where s.studio_id=p_studio_id and s.enabled for share;
  if not found then raise exception 'StudioFlow integrations are disabled'; end if;
  perform 1 from public.studio_members sm join public.profiles p on p.id=sm.user_id and p.is_active
    where sm.user_id=p_user_id and sm.studio_id=p_studio_id and sm.is_active for share of sm,p;
  if not found or (select count(*) from public.studio_members active_member
      where active_member.user_id=p_user_id and active_member.is_active)<>1
    then raise exception 'Active studio membership required'; end if;
  delete from public.ai_integration_authorization_codes
    where request_binding_hash=encode(extensions.digest(convert_to(jsonb_build_array(p_user_id,p_studio_id,
      p_client_id,p_issuer,p_resource,p_redirect_uri,p_code_challenge)::text,'UTF8'),'sha256'),'hex')
      and expires_at<=now();
  insert into public.ai_integration_authorization_codes(
    code_hash,user_id,studio_id,client_id,redirect_uri,issuer,resource,request_binding_hash,code_challenge,scopes,expires_at
  ) values(p_code_hash,p_user_id,p_studio_id,p_client_id,p_redirect_uri,p_issuer,p_resource,
    encode(extensions.digest(convert_to(jsonb_build_array(p_user_id,p_studio_id,p_client_id,p_issuer,p_resource,p_redirect_uri,p_code_challenge)::text,'UTF8'),'sha256'),'hex'),
    p_code_challenge,p_scopes,now()+interval '5 minutes');
  insert into public.ai_integration_audit(user_id,studio_id,client_id,action,outcome)
    values(p_user_id,p_studio_id,p_client_id,'consent_approved','success');
end;
$$;

create or replace function public.ai_integration_exchange_code(
  p_code_hash text, p_code_verifier text, p_redirect_uri text, p_client_id text,
  p_issuer text, p_resource text,
  p_access_hash text, p_refresh_hash text,
  p_access_ttl_seconds integer, p_refresh_ttl_seconds integer
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_code public.ai_integration_authorization_codes; v_grant_id uuid; v_family uuid := gen_random_uuid();
begin
  if p_access_ttl_seconds not between 60 and 3600 or p_refresh_ttl_seconds not between 3600 and 7776000
    or p_access_hash !~ '^[A-Za-z0-9_-]{40,128}$' or p_refresh_hash !~ '^[A-Za-z0-9_-]{40,128}$'
    or p_code_verifier !~ '^[A-Za-z0-9._~-]{43,128}$' then raise exception 'Invalid token exchange'; end if;
  select c.* into v_code from public.ai_integration_authorization_codes c
    where c.code_hash = p_code_hash;
  if not found or v_code.used_at is not null or v_code.expires_at <= now()
    or v_code.redirect_uri <> p_redirect_uri or v_code.client_id <> p_client_id
    or v_code.issuer <> p_issuer or v_code.resource <> p_resource
    or translate(rtrim(encode(extensions.digest(convert_to(p_code_verifier, 'UTF8'), 'sha256'), 'base64'), '='), '+/', '-_') <> v_code.code_challenge
    or not exists (select 1 from public.ai_integration_clients c where c.client_id = v_code.client_id and p_redirect_uri = any(c.redirect_uris))
    or not exists (select 1 from public.ai_integration_settings s where s.studio_id = v_code.studio_id and s.enabled)
    or not exists (select 1 from public.studio_members sm join public.profiles p on p.id = sm.user_id
      where sm.user_id = v_code.user_id and sm.studio_id = v_code.studio_id and sm.is_active and p.is_active
        and (select count(*) from public.studio_members active_member
          where active_member.user_id=v_code.user_id and active_member.is_active)=1)
    then raise exception 'Invalid authorization code'; end if;
  perform 1 from public.ai_integration_settings s where s.studio_id=v_code.studio_id and s.enabled for share;
  if not found then raise exception 'Invalid authorization code'; end if;
  perform 1 from public.studio_members sm join public.profiles p on p.id=sm.user_id and p.is_active
    where sm.user_id=v_code.user_id and sm.studio_id=v_code.studio_id and sm.is_active for share of sm,p;
  if not found or (select count(*) from public.studio_members active_member
      where active_member.user_id=v_code.user_id and active_member.is_active)<>1 then
    raise exception 'Invalid authorization code';
  end if;
  select c.* into v_code from public.ai_integration_authorization_codes c
    where c.code_hash=p_code_hash for update;
  if not found or v_code.used_at is not null or v_code.expires_at<=now()
    or v_code.redirect_uri<>p_redirect_uri or v_code.client_id<>p_client_id
    or v_code.issuer<>p_issuer or v_code.resource<>p_resource then
    raise exception 'Invalid authorization code';
  end if;
  if 'studioflow:write' = any(v_code.scopes) and not exists (
    select 1 from public.ai_integration_settings s where s.studio_id = v_code.studio_id and s.write_enabled
  ) then raise exception 'Write scope is disabled'; end if;
  update public.ai_integration_authorization_codes set used_at = now() where code_hash = p_code_hash;
  insert into public.ai_integration_grants(user_id, studio_id, client_id, issuer, resource, scopes, expires_at)
    values(v_code.user_id, v_code.studio_id, v_code.client_id, v_code.issuer, v_code.resource, v_code.scopes,
      now() + make_interval(secs => p_refresh_ttl_seconds)) returning id into v_grant_id;
  insert into public.ai_integration_tokens(token_hash, grant_id, family_id, token_kind, expires_at) values
    (p_access_hash, v_grant_id, v_family, 'access', now() + make_interval(secs => p_access_ttl_seconds)),
    (p_refresh_hash, v_grant_id, v_family, 'refresh', now() + make_interval(secs => p_refresh_ttl_seconds));
  insert into public.ai_integration_audit(user_id, studio_id, client_id, action, outcome)
    values(v_code.user_id, v_code.studio_id, v_code.client_id, 'token_exchange', 'success');
  return jsonb_build_object('grant_id',v_grant_id,'user_id',v_code.user_id,'studio_id',v_code.studio_id,
    'client_id',v_code.client_id,'issuer',v_code.issuer,'resource',v_code.resource,'scopes',v_code.scopes);
end;
$$;

create or replace function public.ai_integration_rotate_refresh(
  p_refresh_hash text, p_access_hash text, p_new_refresh_hash text,
  p_client_id text, p_issuer text, p_resource text,
  p_access_ttl_seconds integer, p_refresh_ttl_seconds integer, p_scopes text[] default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_token public.ai_integration_tokens; v_grant public.ai_integration_grants;
begin
  if p_access_ttl_seconds not between 60 and 3600 or p_refresh_ttl_seconds not between 3600 and 7776000
    or p_access_hash !~ '^[A-Za-z0-9_-]{40,128}$' or p_new_refresh_hash !~ '^[A-Za-z0-9_-]{40,128}$'
    then raise exception 'Invalid refresh request'; end if;
  select t.* into v_token from public.ai_integration_tokens t
    where t.token_hash = p_refresh_hash and t.token_kind = 'refresh';
  if not found then raise exception 'Invalid refresh token'; end if;
  select g.* into v_grant from public.ai_integration_grants g
    where g.id = v_token.grant_id;
  if not found or v_grant.client_id <> p_client_id or v_grant.issuer <> p_issuer or v_grant.resource <> p_resource then
    raise exception 'Invalid refresh token';
  end if;
  select t.* into v_token from public.ai_integration_tokens t
    where t.token_hash=p_refresh_hash and t.token_kind='refresh' for update;
  if not found then raise exception 'Invalid refresh token'; end if;
  if p_scopes is not null and
    (not (p_scopes <@ v_grant.scopes) or not (v_grant.scopes <@ p_scopes)) then
    return jsonb_build_object('error','invalid_scope');
  end if;
  perform 1 from public.ai_integration_settings s
    where s.studio_id=v_grant.studio_id and s.enabled for share;
  if not found then return jsonb_build_object('error','invalid_grant'); end if;
  perform 1 from public.studio_members sm join public.profiles p on p.id=sm.user_id and p.is_active
    where sm.user_id=v_grant.user_id and sm.studio_id=v_grant.studio_id and sm.is_active
    for share of sm,p;
  if not found or (select count(*) from public.studio_members active_member
      where active_member.user_id=v_grant.user_id and active_member.is_active)<>1
    then return jsonb_build_object('error','invalid_grant'); end if;
  select g.* into v_grant from public.ai_integration_grants g where g.id=v_grant.id for update;
  select t.* into v_token from public.ai_integration_tokens t
    where t.token_hash=p_refresh_hash and t.token_kind='refresh' for update;
  if not found then return jsonb_build_object('error','invalid_grant'); end if;
  if v_token.consumed_at is not null or v_token.revoked_at is not null then
    update public.ai_integration_tokens set revoked_at = coalesce(revoked_at, now())
      where family_id = v_token.family_id and revoked_at is null;
    select * into v_grant from public.ai_integration_grants where id = v_token.grant_id for update;
    if found then
      update public.ai_integration_grants set revoked_at = coalesce(revoked_at, now()) where id = v_grant.id;
      insert into public.ai_integration_audit(user_id, studio_id, client_id, action, outcome)
        values(v_grant.user_id, v_grant.studio_id, v_grant.client_id, 'refresh_replay', 'replay');
    end if;
    return jsonb_build_object('error','invalid_grant','replay_detected',true);
  end if;
  if v_token.expires_at <= now() or v_grant.expires_at <= now() or v_grant.revoked_at is not null
    then return jsonb_build_object('error','invalid_grant'); end if;
  update public.ai_integration_tokens set consumed_at = now(), replaced_by_hash = p_new_refresh_hash
    where token_hash = p_refresh_hash;
  insert into public.ai_integration_tokens(token_hash,grant_id,family_id,token_kind,expires_at) values
    (p_access_hash,v_grant.id,v_token.family_id,'access',least(now()+make_interval(secs=>p_access_ttl_seconds),v_grant.expires_at)),
    (p_new_refresh_hash,v_grant.id,v_token.family_id,'refresh',least(now()+make_interval(secs=>p_refresh_ttl_seconds),v_grant.expires_at));
  return jsonb_build_object('grant_id',v_grant.id,'user_id',v_grant.user_id,'studio_id',v_grant.studio_id,
    'client_id',v_grant.client_id,'issuer',v_grant.issuer,'resource',v_grant.resource,'scopes',v_grant.scopes);
end;
$$;

create or replace function public.ai_integration_resolve_access(
  p_access_hash text, p_issuer text, p_resource text
)
returns table(grant_id uuid, user_id uuid, studio_id uuid, client_id text,
  issuer text, resource text, scopes text[], write_allowed boolean)
language sql stable security definer set search_path = '' as $$
  select g.id, g.user_id, g.studio_id, g.client_id, g.issuer, g.resource, g.scopes,
    coalesce(s.write_enabled, false)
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

create or replace function public.ai_integration_revoke_token(
  p_token_hash text, p_client_id text, p_issuer text, p_resource text
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_token public.ai_integration_tokens; v_grant public.ai_integration_grants;
begin
  select t.* into v_token from public.ai_integration_tokens t
  where t.token_hash=p_token_hash;
  if not found then return; end if;
  select g.* into v_grant from public.ai_integration_grants g
  where g.id=v_token.grant_id;
  if not found or v_grant.client_id<>p_client_id or v_grant.issuer<>p_issuer or v_grant.resource<>p_resource then
    raise exception 'Invalid token';
  end if;
  select g.* into v_grant from public.ai_integration_grants g where g.id=v_token.grant_id for update;
  select t.* into v_token from public.ai_integration_tokens t where t.token_hash=p_token_hash for update;
  if not found then return; end if;
  if v_token.token_kind='refresh' then
    update public.ai_integration_grants set revoked_at=coalesce(revoked_at,now()) where id=v_grant.id;
    update public.ai_integration_tokens set revoked_at=coalesce(revoked_at,now())
      where family_id=v_token.family_id and revoked_at is null;
  else
    update public.ai_integration_tokens set revoked_at=coalesce(revoked_at,now()) where token_hash=p_token_hash;
  end if;
end;
$$;

create or replace function public.ai_integration_audit_tool(
  p_grant_id uuid, p_operation text, p_success boolean
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_grant public.ai_integration_grants;
begin
  if p_operation not in (
    'list_my_tasks','list_projects','project_health','list_calendar','personal_productivity',
    'team_productivity','list_notifications','daily_briefing','list_project_changes','list_work_log'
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
  if p_success and p_operation='team_productivity' and not exists (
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
end;
$$;

create or replace function public.ai_integration_consume_rate_limit(
  p_bucket_hash text, p_window_start timestamptz, p_window_seconds integer, p_limit integer
)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  if p_bucket_hash !~ '^[0-9a-f]{64}$' or p_window_seconds not between 1 and 3600
    or p_limit not between 1 and 10000
    or p_window_start > now() + interval '1 minute'
    or p_window_start < now() - make_interval(secs => p_window_seconds + 60)
    then raise exception 'Invalid rate limit request'; end if;
  insert into public.ai_integration_rate_limits(bucket_hash,window_start,request_count,expires_at)
    values(p_bucket_hash,p_window_start,1,p_window_start+make_interval(secs=>p_window_seconds+86400))
    on conflict(bucket_hash,window_start) do update
      set request_count=public.ai_integration_rate_limits.request_count+1
      returning request_count into v_count;
  return v_count <= p_limit;
end;
$$;

create or replace function public.ai_integration_revoke_inactive_member_grants()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.is_active and not new.is_active then
    delete from public.ai_integration_authorization_codes
      where user_id=new.user_id and studio_id=new.studio_id and used_at is null;
    update public.ai_integration_grants set revoked_at=now()
      where user_id=new.user_id and studio_id=new.studio_id and revoked_at is null;
    update public.ai_integration_tokens t set revoked_at=now()
      from public.ai_integration_grants g where g.id=t.grant_id
        and g.user_id=new.user_id and g.studio_id=new.studio_id and t.revoked_at is null;
  end if;
  return new;
end;
$$;
create trigger revoke_ai_grants_after_member_deactivation
after update of is_active on public.studio_members
for each row execute function public.ai_integration_revoke_inactive_member_grants();

create or replace function public.ai_integration_revoke_inactive_profile_grants()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.is_active and not new.is_active then
    delete from public.ai_integration_authorization_codes where user_id=new.id and used_at is null;
    update public.ai_integration_grants set revoked_at=now() where user_id=new.id and revoked_at is null;
    update public.ai_integration_tokens t set revoked_at=now()
      from public.ai_integration_grants g where g.id=t.grant_id and g.user_id=new.id and t.revoked_at is null;
  end if;
  return new;
end;
$$;
create trigger revoke_ai_grants_after_profile_deactivation
after update of is_active on public.profiles
for each row execute function public.ai_integration_revoke_inactive_profile_grants();

revoke all on function public.ai_integration_exchange_code(text,text,text,text,text,text,text,text,integer,integer) from public, anon, authenticated;
revoke all on function public.ai_integration_get_settings() from public, anon;
revoke all on function public.ai_integration_set_settings(boolean,boolean) from public, anon;
revoke all on function public.ai_integration_list_grants() from public, anon;
revoke all on function public.ai_integration_revoke_grant(uuid) from public, anon;
revoke all on function public.ai_integration_rotate_refresh(text,text,text,text,text,text,integer,integer,text[]) from public, anon, authenticated;
revoke all on function public.ai_integration_resolve_access(text,text,text) from public, anon, authenticated;
revoke all on function public.ai_integration_revoke_token(text,text,text,text) from public, anon, authenticated;
revoke all on function public.ai_integration_audit_tool(uuid,text,boolean) from public, anon, authenticated;
revoke all on function public.ai_integration_consume_rate_limit(text,timestamptz,integer,integer) from public, anon, authenticated;
revoke all on function public.ai_integration_register_client(text,text,text[]) from public, anon, authenticated;
revoke all on function public.ai_integration_get_client(text) from public, anon, authenticated;
revoke all on function public.ai_integration_create_code(text,uuid,uuid,text,text,text,text,text,text[]) from public, anon, authenticated;
revoke all on function public.ai_integration_revoke_inactive_member_grants() from public, anon, authenticated, service_role;
revoke all on function public.ai_integration_revoke_inactive_profile_grants() from public, anon, authenticated, service_role;
grant execute on function public.ai_integration_exchange_code(text,text,text,text,text,text,text,text,integer,integer) to service_role;
grant execute on function public.ai_integration_get_settings() to authenticated;
grant execute on function public.ai_integration_set_settings(boolean,boolean) to authenticated;
grant execute on function public.ai_integration_list_grants() to authenticated;
grant execute on function public.ai_integration_revoke_grant(uuid) to authenticated;
grant execute on function public.ai_integration_rotate_refresh(text,text,text,text,text,text,integer,integer,text[]) to service_role;
grant execute on function public.ai_integration_resolve_access(text,text,text) to service_role;
grant execute on function public.ai_integration_revoke_token(text,text,text,text) to service_role;
grant execute on function public.ai_integration_audit_tool(uuid,text,boolean) to service_role;
grant execute on function public.ai_integration_consume_rate_limit(text,timestamptz,integer,integer) to service_role;
grant execute on function public.ai_integration_register_client(text,text,text[]) to service_role;
grant execute on function public.ai_integration_get_client(text) to service_role;
grant execute on function public.ai_integration_create_code(text,uuid,uuid,text,text,text,text,text,text[]) to service_role;

create or replace function public.ai_integration_cleanup_expired(p_limit integer default 500)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_codes integer; v_rates integer; v_grants integer;
begin
  if p_limit not between 1 and 5000 then raise exception 'Invalid cleanup limit'; end if;
  with expired as (
    select code_hash from public.ai_integration_authorization_codes where expires_at < now()
    order by expires_at limit p_limit for update skip locked
  ) delete from public.ai_integration_authorization_codes c using expired e where c.code_hash=e.code_hash;
  get diagnostics v_codes = row_count;
  with expired as (
    select bucket_hash,window_start from public.ai_integration_rate_limits where expires_at < now()
    order by expires_at limit p_limit for update skip locked
  ) delete from public.ai_integration_rate_limits r using expired e
    where r.bucket_hash=e.bucket_hash and r.window_start=e.window_start;
  get diagnostics v_rates = row_count;
  delete from public.ai_integration_grants where id in (
    select id from public.ai_integration_grants
    where expires_at < now()-interval '180 days'
    order by expires_at limit p_limit
  );
  get diagnostics v_grants = row_count;
  delete from public.ai_integration_audit where id in (
    select id from public.ai_integration_audit where occurred_at < now()-interval '180 days'
    order by occurred_at limit p_limit
  );
  return v_codes+v_rates+v_grants;
end;
$$;
revoke all on function public.ai_integration_cleanup_expired(integer) from public, anon, authenticated;
grant execute on function public.ai_integration_cleanup_expired(integer) to service_role;

