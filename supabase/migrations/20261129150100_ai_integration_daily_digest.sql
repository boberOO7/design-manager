create table public.ai_integration_daily_digest_preferences (
  studio_id uuid not null,
  user_id uuid not null,
  grant_id uuid,
  enabled boolean not null default false,
  last_sent_on date,
  updated_at timestamptz not null default now(),
  primary key (studio_id, user_id),
  foreign key (grant_id, user_id, studio_id)
    references public.ai_integration_grants(id, user_id, studio_id)
    on delete set null (grant_id),
  check (not enabled or grant_id is not null)
);

alter table public.ai_integration_daily_digest_preferences enable row level security;
revoke all on public.ai_integration_daily_digest_preferences from public, anon, authenticated, service_role;

create or replace function public.ai_integration_get_digest_preference()
returns table(enabled boolean, grant_id uuid)
language sql stable security definer set search_path = '' as $$
  select coalesce(
      pref.enabled and grant_row.id is not null and grant_row.revoked_at is null
        and grant_row.expires_at > now() and 'studioflow:read' = any(grant_row.scopes),
      false
    ), pref.grant_id
  from public.studio_members sm
  join public.profiles p on p.id = sm.user_id and p.is_active
  left join public.ai_integration_daily_digest_preferences pref
    on pref.studio_id = sm.studio_id and pref.user_id = sm.user_id
  left join public.ai_integration_grants grant_row
    on grant_row.id = pref.grant_id and grant_row.studio_id = sm.studio_id and grant_row.user_id = sm.user_id
  where sm.user_id = (select auth.uid()) and sm.is_active
    and (select count(*) from public.studio_members active_member
      where active_member.user_id = (select auth.uid()) and active_member.is_active) = 1
  limit 1;
$$;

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
    where settings_row.enabled
      and exists (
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

  if not exists (select 1 from public.ai_integration_settings where studio_id = v_studio_id and enabled) then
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
      or 'studioflow:read' <> any(v_grant.scopes) then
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

revoke all on function public.ai_integration_get_digest_preference() from public, anon;
revoke all on function public.ai_integration_set_digest_preference(boolean, uuid) from public, anon;
grant execute on function public.ai_integration_get_digest_preference() to authenticated;
grant execute on function public.ai_integration_set_digest_preference(boolean, uuid) to authenticated;

create or replace function private.run_ai_integration_daily_digest(p_now timestamptz default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_candidate record;
  v_settings_studio_id uuid;
  v_today date;
  v_sent integer := 0;
begin
  for v_candidate in
    select pref.studio_id, pref.user_id, pref.grant_id
    from public.ai_integration_daily_digest_preferences pref
    where pref.enabled and pref.grant_id is not null
    order by pref.studio_id, pref.user_id
    limit 500
  loop
    -- Lock in the same order as integration disable and membership removal.
    perform 1 from public.ai_integration_settings settings_row
      where settings_row.studio_id = v_candidate.studio_id and settings_row.enabled
      for share;
    if not found then continue; end if;

    perform 1 from public.studio_members member
      join public.profiles profile on profile.id = member.user_id and profile.is_active
      where member.studio_id = v_candidate.studio_id and member.user_id = v_candidate.user_id and member.is_active
        and (select count(*) from public.studio_members active_member
          where active_member.user_id = v_candidate.user_id and active_member.is_active) = 1
      for share of member, profile;
    if not found then continue; end if;

    perform 1 from public.ai_integration_grants grant_row
      where grant_row.id = v_candidate.grant_id
        and grant_row.studio_id = v_candidate.studio_id
        and grant_row.user_id = v_candidate.user_id
        and grant_row.revoked_at is null
        and grant_row.expires_at > coalesce(p_now, clock_timestamp())
        and 'studioflow:read' = any(grant_row.scopes)
      for update;
    if not found then continue; end if;

    perform 1 from public.ai_integration_daily_digest_preferences pref
      where pref.studio_id = v_candidate.studio_id and pref.user_id = v_candidate.user_id
        and pref.enabled and pref.grant_id = v_candidate.grant_id
      for update;
    if not found then continue; end if;

    v_today := (coalesce(p_now, clock_timestamp()) at time zone 'Europe/Kyiv')::date;
    if extract(hour from coalesce(p_now, clock_timestamp()) at time zone 'Europe/Kyiv') < 9 then
      continue;
    end if;

    perform 1 from public.ai_integration_daily_digest_preferences pref
      where pref.studio_id = v_candidate.studio_id and pref.user_id = v_candidate.user_id
        and pref.enabled and pref.grant_id = v_candidate.grant_id
        and (pref.last_sent_on is null or pref.last_sent_on < v_today);
    if not found then continue; end if;

    perform private.create_notification(
      'studioflow_daily_digest',
      v_candidate.studio_id,
      v_candidate.user_id,
      null,
      'Daily StudioFlow briefing',
      'Review your tasks and deadlines for today.',
      '/my-tasks',
      'ai_integration_daily_digest',
      null,
      jsonb_build_object('date', v_today)
    );

    update public.ai_integration_daily_digest_preferences
      set last_sent_on = v_today, updated_at = now()
      where studio_id = v_candidate.studio_id and user_id = v_candidate.user_id
        and enabled and grant_id = v_candidate.grant_id
        and (last_sent_on is null or last_sent_on < v_today);
    if found then v_sent := v_sent + 1; end if;
  end loop;
  return v_sent;
end;
$$;
revoke all on function private.run_ai_integration_daily_digest(timestamptz) from public, anon, authenticated, service_role;

select cron.schedule(
  'studioflow-ai-daily-digest',
  '0 * * * *',
  'select private.run_ai_integration_daily_digest();'
);
