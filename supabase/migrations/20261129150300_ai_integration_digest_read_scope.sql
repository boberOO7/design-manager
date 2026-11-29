create or replace function public.ai_integration_set_digest_preference(
  p_enabled boolean,
  p_grant_id uuid default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_user_id uuid := (select auth.uid());
  v_studio_id uuid;
  v_current_grant uuid;
  v_grant public.ai_integration_grants;
begin
  if v_user_id is null then raise exception 'Authentication required'; end if;

  -- Match the integration authorization lock order: settings, membership,
  -- grant, then the per-user preference.
  perform 1 from public.ai_integration_settings settings_row
    where exists (
        select 1 from public.studio_members member
        where member.user_id = v_user_id and member.studio_id = settings_row.studio_id and member.is_active
      )
    for share;

  select sm.studio_id into v_studio_id
  from public.studio_members sm
  join public.profiles p on p.id = sm.user_id and p.is_active
  where sm.user_id = v_user_id and sm.is_active
    and (select count(*) from public.studio_members active_member
      where active_member.user_id = v_user_id and active_member.is_active) = 1
  for share of sm, p;
  if v_studio_id is null then raise exception 'Active studio membership required'; end if;

  if p_enabled and not exists (select 1 from public.ai_integration_settings where studio_id = v_studio_id and enabled) then
    raise exception 'AI integrations are disabled for this studio';
  end if;

  select grant_id into v_current_grant
  from public.ai_integration_daily_digest_preferences
  where studio_id = v_studio_id and user_id = v_user_id;

  if p_enabled then
    if p_grant_id is null then raise exception 'Choose an active read integration'; end if;
    select * into v_grant from public.ai_integration_grants g
      where g.id = p_grant_id and g.studio_id = v_studio_id and g.user_id = v_user_id
      for update;
    if not found or v_grant.revoked_at is not null or v_grant.expires_at <= now()
      or not ('studioflow:read' = any(v_grant.scopes)) then
      raise exception 'An active read integration is required';
    end if;
  elsif v_current_grant is not null then
    select * into v_grant from public.ai_integration_grants g
      where g.id = v_current_grant and g.studio_id = v_studio_id and g.user_id = v_user_id
      for update;
  end if;

  insert into public.ai_integration_daily_digest_preferences(studio_id, user_id, grant_id, enabled, updated_at)
  values(v_studio_id, v_user_id, case when p_enabled then p_grant_id else v_current_grant end, p_enabled, now())
  on conflict(studio_id, user_id) do update set
    grant_id = excluded.grant_id,
    enabled = excluded.enabled,
    updated_at = excluded.updated_at;
end;
$$;
