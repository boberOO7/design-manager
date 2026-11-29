-- The native OAuth server is reserved for the StudioFlow MCP broker. Normal
-- browser sessions, including sign-in with an external identity provider, do
-- not have the native OAuth server's client_id claim.
create role studioflow_mcp nologin noinherit;

create schema studioflow_mcp_private;
revoke all on schema studioflow_mcp_private from public;

create table private.ai_integration_pilot (
  singleton boolean primary key default true check (singleton),
  studio_id uuid not null references public.studios(id) on delete cascade,
  native_client_id uuid not null references auth.oauth_clients(id) on delete cascade,
  user_ids uuid[] not null check (cardinality(user_ids) > 0 and array_position(user_ids, null) is null)
);

create table private.ai_integration_delegated_sessions (
  native_session_id uuid primary key references auth.sessions(id) on delete cascade,
  code_hash text unique references public.ai_integration_authorization_codes(code_hash) on delete cascade,
  grant_id uuid unique references public.ai_integration_grants(id) on delete cascade,
  proof_key text not null check (proof_key ~ '^[0-9a-f]{64}$'),
  encrypted_tokens text not null check (length(encrypted_tokens) between 1 and 16384),
  access_expires_at timestamptz not null,
  check (num_nonnulls(code_hash, grant_id) = 1)
);

revoke all on private.ai_integration_pilot, private.ai_integration_delegated_sessions
from public, anon, authenticated, service_role, studioflow_mcp;

create function private.ai_integration_oauth_token_hook(event jsonb)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  claims jsonb := event->'claims';
  delegation_subject constant uuid := '00000000-0000-0000-0000-000000000001';
  issuing_client_id uuid := nullif(claims->>'client_id', '')::uuid;
  native_session_id uuid;
begin
  if issuing_client_id is null then
    if event->>'authentication_method' = 'oauth_provider_authorization_code' then
      raise exception 'Native OAuth token is missing its client binding';
    end if;
    return jsonb_build_object('claims', claims);
  end if;

  native_session_id := (claims->>'session_id')::uuid;
  if claims->>'scope' is distinct from 'email'
    or claims->>'sub' is distinct from event->>'user_id'
    or claims->>'is_anonymous' is distinct from 'false'
    or not exists (
      select 1 from auth.sessions as session
      where session.id = native_session_id
        and session.user_id = (event->>'user_id')::uuid
        and session.oauth_client_id = issuing_client_id
        and session.scopes = 'email'
    )
    or not exists (
      select 1 from private.ai_integration_pilot pilot
      where pilot.native_client_id = issuing_client_id
        and (event->>'user_id')::uuid = any(pilot.user_ids)
    )
    or exists (select 1 from auth.users where id = delegation_subject)
  then
    raise exception 'Native OAuth session is unavailable for StudioFlow delegation';
  end if;

  -- The JWT subject identifies the delegation principal, which has no Auth
  -- account. The signed actor and actual OAuth session are available only to
  -- the broker's database gate. The refresh token belongs to the confidential
  -- OAuth client. No OIDC ID token is issued for email alone.
  return jsonb_build_object('claims',
    (claims - 'app_metadata' - 'user_metadata' - 'amr') || jsonb_build_object(
      'role', 'studioflow_mcp',
      'sub', delegation_subject,
      'studioflow_actor_id', event->>'user_id',
      'email', '',
      'phone', ''
    )
  );
end;
$$;

revoke all on function private.ai_integration_oauth_token_hook(jsonb) from public, anon, authenticated, service_role;
grant usage on schema private to supabase_auth_admin;
grant select on private.ai_integration_pilot to supabase_auth_admin;
grant execute on function private.ai_integration_oauth_token_hook(jsonb) to supabase_auth_admin;

create function studioflow_mcp_private.active_grant(p_grant_id uuid)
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
    and g.scopes = array['studioflow:read']::text[]
    and (native.not_after is null or native.not_after > now())
    and (select count(*) from public.studio_members active_member
      where active_member.user_id = g.user_id and active_member.is_active) = 1;
$$;

create function studioflow_mcp_private.read_permitted(
  p_claims jsonb, p_epoch text, p_method text, p_path text, p_mac text
)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.ai_integration_delegated_sessions delegate
    cross join lateral studioflow_mcp_private.active_grant(delegate.grant_id) live
    where delegate.native_session_id = (p_claims->>'session_id')::uuid
      and live.user_id = (p_claims->>'studioflow_actor_id')::uuid
      and live.native_client_id = (p_claims->>'client_id')::uuid
      and p_mac = encode(extensions.hmac(
        convert_to(p_epoch || chr(10) || p_method || chr(10) || p_path, 'UTF8'), decode(live.proof_key, 'hex'), 'sha256'
      ), 'hex')
  );
$$;

create function studioflow_mcp_private.pre_request()
returns void
language plpgsql
set search_path = ''
as $$
declare
  claims jsonb;
  proof text;
  proof_epoch text;
  request_method text;
  request_path text;
begin
  claims := current_setting('request.jwt.claims', true)::jsonb;
  if current_user <> 'studioflow_mcp' then
    -- A native OAuth JWT issued without the hook must not acquire ordinary
    -- Data API permissions under the authenticated role.
    if nullif(claims->>'client_id', '') is not null then
      raise insufficient_privilege using message = 'StudioFlow delegation cannot access the Data API';
    end if;
    return;
  end if;

  proof := current_setting('request.headers', true)::jsonb->>'x-studioflow-delegated-read';
  request_method := coalesce(current_setting('request.method', true), '');
  request_path := coalesce(current_setting('request.path', true), '');
  if claims->>'role' is distinct from 'studioflow_mcp'
    or claims->>'sub' is distinct from '00000000-0000-0000-0000-000000000001'
    or claims->>'scope' is distinct from 'email'
    or current_setting('transaction_read_only') is distinct from 'on'
    or request_method not in ('GET', 'HEAD')
    or request_path not in (
      '/studio_members', '/profiles', '/projects', '/tasks', '/project_task_stage_columns',
      '/task_deadline_completions', '/task_schedule_dependencies', '/calendar_events', '/work_log_entries',
      '/productivity_attributions', '/notifications', '/project_activity', '/rpc/get_personal_task_ids'
    )
    or proof is null or proof !~ '^[0-9]{10,12}[.][0-9a-f]{64}$'
  then
    raise insufficient_privilege using message = 'StudioFlow delegation cannot access the Data API';
  end if;

  proof_epoch := split_part(proof, '.', 1);
  if abs(proof_epoch::bigint - floor(extract(epoch from statement_timestamp()))) > 30
    or not studioflow_mcp_private.read_permitted(claims, proof_epoch, request_method, request_path, split_part(proof, '.', 2))
  then
    raise insufficient_privilege using message = 'StudioFlow delegation cannot access the Data API';
  end if;

  -- The authenticated RLS policies see the bound actor only during this
  -- broker-authorized, read-only PostgREST transaction.
  perform set_config('request.jwt.claims', jsonb_set(claims, '{sub}', claims->'studioflow_actor_id')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

revoke all on all functions in schema studioflow_mcp_private from public;
grant usage on schema studioflow_mcp_private to anon, authenticated, service_role, studioflow_mcp;
grant execute on function studioflow_mcp_private.pre_request() to anon, authenticated, service_role, studioflow_mcp;
grant execute on function studioflow_mcp_private.read_permitted(jsonb, text, text, text, text) to studioflow_mcp;

create function public.ai_integration_pilot_allows(p_user_id uuid, p_studio_id uuid, p_native_client_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from private.ai_integration_pilot pilot
    join auth.oauth_clients client on client.id = pilot.native_client_id
      and client.deleted_at is null and client.client_type = 'confidential'
    where pilot.studio_id = p_studio_id and pilot.native_client_id = p_native_client_id
      and p_user_id = any(pilot.user_ids)
  );
$$;

create function public.ai_integration_create_delegated_code(
  p_code_hash text, p_user_id uuid, p_studio_id uuid, p_client_id text,
  p_redirect_uri text, p_issuer text, p_resource text, p_code_challenge text,
  p_native_session_id uuid, p_native_client_id uuid, p_proof_key text,
  p_encrypted_tokens text, p_access_expires_at timestamptz
)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.ai_integration_pilot_allows(p_user_id, p_studio_id, p_native_client_id)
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
    p_redirect_uri, p_issuer, p_resource, p_code_challenge, array['studioflow:read']::text[]);
  insert into private.ai_integration_delegated_sessions
    (native_session_id, code_hash, proof_key, encrypted_tokens, access_expires_at)
    values (p_native_session_id, p_code_hash, p_proof_key, p_encrypted_tokens, p_access_expires_at);
end;
$$;

create function public.ai_integration_exchange_delegated_code(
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
  return binding;
end;
$$;

create function public.ai_integration_read_delegated_session(p_grant_id uuid)
returns table (native_session_id uuid, encrypted_tokens text, access_expires_at timestamptz, user_id uuid, native_client_id uuid)
language sql stable security definer
set search_path = ''
as $$
  select native_session_id, encrypted_tokens, access_expires_at, user_id, native_client_id
  from studioflow_mcp_private.active_grant(p_grant_id);
$$;

create function public.ai_integration_store_delegated_refresh(
  p_grant_id uuid, p_native_session_id uuid, p_previous_expiry timestamptz,
  p_encrypted_tokens text, p_access_expires_at timestamptz
)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
begin
  update private.ai_integration_delegated_sessions delegate
    set encrypted_tokens = p_encrypted_tokens, access_expires_at = p_access_expires_at
    where delegate.grant_id = p_grant_id and delegate.native_session_id = p_native_session_id
      and delegate.access_expires_at = p_previous_expiry and p_access_expires_at > p_previous_expiry
      and exists (select 1 from studioflow_mcp_private.active_grant(p_grant_id));
  return found;
end;
$$;

create function studioflow_mcp_private.discard_revoked_delegation()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  delete from private.ai_integration_delegated_sessions where grant_id = new.id;
  return new;
end;
$$;
revoke all on function studioflow_mcp_private.discard_revoked_delegation() from public;

create trigger discard_revoked_ai_delegation after update of revoked_at on public.ai_integration_grants
for each row when (old.revoked_at is null and new.revoked_at is not null)
execute function studioflow_mcp_private.discard_revoked_delegation();

revoke all on function public.ai_integration_pilot_allows(uuid,uuid,uuid),
  public.ai_integration_create_delegated_code(text,uuid,uuid,text,text,text,text,text,uuid,uuid,text,text,timestamptz),
  public.ai_integration_exchange_delegated_code(text,text,text,text,text,text,text,text,integer,integer),
  public.ai_integration_read_delegated_session(uuid),
  public.ai_integration_store_delegated_refresh(uuid,uuid,timestamptz,text,timestamptz)
from public, anon, authenticated;

grant execute on function public.ai_integration_pilot_allows(uuid,uuid,uuid),
  public.ai_integration_create_delegated_code(text,uuid,uuid,text,text,text,text,text,uuid,uuid,text,text,timestamptz),
  public.ai_integration_exchange_delegated_code(text,text,text,text,text,text,text,text,integer,integer),
  public.ai_integration_read_delegated_session(uuid),
  public.ai_integration_store_delegated_refresh(uuid,uuid,timestamptz,text,timestamptz)
to service_role;

do $$
begin
  if exists (
    select 1 from pg_db_role_setting settings
    left join pg_roles r on r.oid = settings.setrole
    cross join lateral unnest(settings.setconfig) setting
    where (settings.setrole = 0 or r.rolname = 'authenticator')
      and (settings.setdatabase = 0 or settings.setdatabase = (select oid from pg_database where datname=current_database()))
      and setting like 'pgrst.db_pre_request=%'
      and split_part(setting, '=', 2) <> ''
  ) then
    raise exception 'StudioFlow MCP requires review of the existing PostgREST pre-request function';
  end if;
end;
$$;
grant studioflow_mcp to authenticator with inherit false, set true;
alter role authenticator set pgrst.db_pre_request = 'studioflow_mcp_private.pre_request';
notify pgrst, 'reload config';
notify pgrst, 'reload schema';
