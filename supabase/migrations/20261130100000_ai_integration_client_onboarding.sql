-- Permit variable loopback ports only for the two published native CIMD
-- clients. The concrete URI is still stored and matched when exchanging a code.
create function private.ai_integration_client_redirect_matches(p_client_id text, p_redirect_uri text)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.ai_integration_clients c
    where c.client_id = p_client_id and (
      p_redirect_uri = any(c.redirect_uris)
      or (p_client_id in (
          'https://chatgpt.com/oauth/codex/client.json',
          'https://claude.ai/oauth/claude-code-client-metadata'
        )
        and case when p_redirect_uri ~ '^http://(127[.]0[.]0[.]1|localhost):[1-9][0-9]{0,4}/callback$'
          then substring(p_redirect_uri from ':([0-9]+)/callback$')::integer <= 65535
            and regexp_replace(p_redirect_uri, ':[0-9]+/callback$', '/callback') = any(c.redirect_uris)
          else false end)
    )
  );
$$;
revoke all on function private.ai_integration_client_redirect_matches(text, text)
  from public, anon, authenticated, service_role;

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
    or cardinality(p_scopes) = 0 or not (p_scopes <@ array['studioflow:read','studioflow:write']::text[])
    or not private.ai_integration_client_redirect_matches(p_client_id, p_redirect_uri)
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
    or not private.ai_integration_client_redirect_matches(p_client_id, p_redirect_uri)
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

alter table public.ai_integration_grants add column last_used_at timestamptz;

-- Keep per-grant activity in the same transaction as the tool audit. Historical
-- audit records are ambiguous when an account has several grants for one client.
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
  if p_success then
    update public.ai_integration_grants set last_used_at = statement_timestamp()
      where id = v_grant.id and (last_used_at is null or last_used_at < statement_timestamp());
  end if;
end;
$$;

drop function public.ai_integration_list_grants();

create function public.ai_integration_list_grants()
returns table(id uuid, client_id text, display_name text, resource text, scopes text[], created_at timestamptz,
  expires_at timestamptz, revoked_at timestamptz, last_used_at timestamptz, is_usable boolean)
language sql stable security definer set search_path = '' as $$
  select g.id, g.client_id, c.client_name, g.resource, g.scopes, g.created_at, g.expires_at, g.revoked_at, g.last_used_at,
    exists (select 1 from studioflow_mcp_private.active_grant(g.id))
      and exists (
        select 1 from public.ai_integration_tokens t
        where t.grant_id = g.id and t.revoked_at is null and t.consumed_at is null and t.expires_at > now()
          and t.token_kind = 'refresh'
      )
  from public.ai_integration_grants g
  join public.ai_integration_clients c on c.client_id = g.client_id
  join public.studio_members sm on sm.studio_id = g.studio_id and sm.user_id = (select auth.uid()) and sm.is_active
  join public.profiles p on p.id = sm.user_id and p.is_active
  where g.user_id = (select auth.uid()) and g.revoked_at is null and g.expires_at > now()
    and (select count(*) from public.studio_members active_member
      where active_member.user_id = (select auth.uid()) and active_member.is_active) = 1
  order by g.created_at desc;
$$;
revoke all on function public.ai_integration_list_grants() from public, anon, authenticated, service_role;
grant execute on function public.ai_integration_list_grants() to authenticated;
