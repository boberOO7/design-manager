-- PostgreSQL regular expression repeat bounds are limited to 255.
-- Validate callback length separately while preserving the exact registry match.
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
