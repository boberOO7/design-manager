-- Additional product domains are opt-in on a new OAuth authorization.
-- Existing authorizations and token families retain their exact stored scopes.

create function private.ai_integration_valid_scopes(p_scopes text[])
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
    p_scopes @> array['studioflow:read']::text[]
    and p_scopes <@ array['studioflow:read','studioflow:write','studioflow:crm',
      'studioflow:confidential','studioflow:finance:read','studioflow:finance:write']::text[]
    and cardinality(p_scopes) = (select count(distinct scope) from unnest(p_scopes) as scope)
    and (not (p_scopes @> array['studioflow:finance:write']::text[])
      or p_scopes @> array['studioflow:write','studioflow:finance:read']::text[]),
    false
  );
$$;
revoke all on function private.ai_integration_valid_scopes(text[]) from public, anon, authenticated, service_role;

alter table public.ai_integration_authorization_codes
  drop constraint ai_integration_authorization_codes_scopes_check,
  add constraint ai_integration_authorization_codes_scopes_check
    check (private.ai_integration_valid_scopes(scopes));

alter table public.ai_integration_grants
  drop constraint ai_integration_grants_scopes_check,
  add constraint ai_integration_grants_scopes_check
    check (private.ai_integration_valid_scopes(scopes));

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
    or p_resource <> p_issuer || '/api/mcp' or (length(p_redirect_uri) not between 1 and 2048 or p_redirect_uri ~ '[[:space:]]')
    or p_code_challenge !~ '^[A-Za-z0-9_-]{43}$'
    or not private.ai_integration_valid_scopes(p_scopes)
    or not private.ai_integration_client_redirect_matches(p_client_id, p_redirect_uri)
    or not exists (select 1 from public.ai_integration_settings s where s.studio_id = p_studio_id and s.enabled)
    or ('studioflow:read' <> all(p_scopes))
    or ('studioflow:write' = any(p_scopes) and not exists (
      select 1 from public.ai_integration_settings s where s.studio_id = p_studio_id and s.write_enabled))
    or not exists (select 1 from public.studio_members sm join public.profiles p on p.id = sm.user_id
      where sm.user_id = p_user_id and sm.studio_id = p_studio_id and sm.is_active and p.is_active
        and (not (p_scopes && array['studioflow:crm','studioflow:finance:read','studioflow:finance:write'])
          or sm.system_role='admin')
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
    and private.ai_integration_valid_scopes(g.scopes)
    and (native.not_after is null or native.not_after > now())
    and (select count(*) from public.studio_members active_member
      where active_member.user_id = g.user_id and active_member.is_active) = 1;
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

notify pgrst, 'reload schema';
