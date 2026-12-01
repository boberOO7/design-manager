-- Retain the current confidential broker and replace the human pilot roster
-- with an enabled-studio and active-administrator check.
create table private.ai_integration_native_clients (
  native_client_id uuid primary key references auth.oauth_clients(id) on delete cascade
);
revoke all on private.ai_integration_native_clients
  from public, anon, authenticated, service_role, studioflow_mcp, supabase_auth_admin;

insert into private.ai_integration_native_clients(native_client_id)
select native_client_id from private.ai_integration_pilot;

create function studioflow_mcp_private.admin_has_access(
  p_user_id uuid, p_native_client_id uuid, p_studio_id uuid default null
)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from private.ai_integration_native_clients broker
    join auth.oauth_clients client on client.id = broker.native_client_id
      and client.deleted_at is null and client.client_type = 'confidential'
    join public.studio_members member on member.user_id = p_user_id
      and member.is_active and member.system_role = 'admin'
    join public.profiles profile on profile.id = member.user_id and profile.is_active
    join public.ai_integration_settings settings on settings.studio_id = member.studio_id and settings.enabled
    where broker.native_client_id = p_native_client_id
      and (p_studio_id is null or member.studio_id = p_studio_id)
      and (select count(*) from public.studio_members active_member
        where active_member.user_id = member.user_id and active_member.is_active) = 1
  );
$$;
revoke all on function studioflow_mcp_private.admin_has_access(uuid,uuid,uuid)
  from public, anon, authenticated, service_role, studioflow_mcp, supabase_auth_admin;
grant usage on schema studioflow_mcp_private to supabase_auth_admin;
grant execute on function studioflow_mcp_private.admin_has_access(uuid,uuid,uuid) to supabase_auth_admin;

create function public.ai_integration_admin_allows(p_user_id uuid, p_studio_id uuid, p_native_client_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_studio_id is not null
    and studioflow_mcp_private.admin_has_access(p_user_id, p_native_client_id, p_studio_id);
$$;
revoke all on function public.ai_integration_admin_allows(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.ai_integration_admin_allows(uuid,uuid,uuid) to service_role;

-- Keep the previous application's service RPC working during migration-first
-- rollout. It checks the new rule and never reads a pilot roster.
create or replace function public.ai_integration_pilot_allows(p_user_id uuid, p_studio_id uuid, p_native_client_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.ai_integration_admin_allows(p_user_id, p_studio_id, p_native_client_id);
$$;

create or replace function private.ai_integration_oauth_token_hook(event jsonb)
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
    or not studioflow_mcp_private.admin_has_access((event->>'user_id')::uuid, issuing_client_id)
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

create or replace function studioflow_mcp_private.active_grant(p_grant_id uuid)
returns table (native_session_id uuid, proof_key text, encrypted_tokens text, access_expires_at timestamptz,
  user_id uuid, native_client_id uuid)
language sql stable
set search_path = ''
as $$
  select delegate.native_session_id, delegate.proof_key, delegate.encrypted_tokens, delegate.access_expires_at,
    g.user_id, native.oauth_client_id
  from private.ai_integration_delegated_sessions delegate
  join public.ai_integration_grants g on g.id = delegate.grant_id
  join auth.sessions native on native.id = delegate.native_session_id and native.user_id = g.user_id
    and native.scopes = 'email'
  where g.id = p_grant_id and g.revoked_at is null and g.expires_at > now()
    and studioflow_mcp_private.admin_has_access(g.user_id, native.oauth_client_id, g.studio_id)
    and private.ai_integration_valid_scopes(g.scopes)
    and (native.not_after is null or native.not_after > now());
$$;

create or replace function public.ai_integration_create_delegated_code(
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
  if not private.ai_integration_valid_scopes(p_scopes)
    or not public.ai_integration_admin_allows(p_user_id, p_studio_id, p_native_client_id)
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
  -- The canonical code writer now holds locks on settings, profile and membership.
  if not public.ai_integration_admin_allows(p_user_id, p_studio_id, p_native_client_id)
    then raise exception 'Active studio administrator required for MCP'; end if;

  insert into private.ai_integration_delegated_sessions
    (native_session_id, code_hash, proof_key, encrypted_tokens, access_expires_at)
    values (p_native_session_id, p_code_hash, p_proof_key, p_encrypted_tokens, p_access_expires_at);
end;
$$;

drop table private.ai_integration_pilot;

notify pgrst, 'reload schema';
