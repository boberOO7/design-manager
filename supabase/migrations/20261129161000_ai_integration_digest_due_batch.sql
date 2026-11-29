-- Only due and currently eligible preferences should consume the hourly batch.
create or replace function private.run_ai_integration_daily_digest(p_now timestamptz default null)
returns integer language plpgsql security definer set search_path='' as $$
declare
  candidate record;
  tick timestamptz := coalesce(p_now, clock_timestamp());
  local_time timestamp := tick at time zone 'Europe/Kyiv';
  local_date date := local_time::date;
  sent integer := 0;
begin
  if extract(hour from local_time)<9 then return 0; end if;

  for candidate in
    select pref.studio_id,pref.user_id,pref.grant_id
    from public.ai_integration_daily_digest_preferences pref
    join public.ai_integration_settings settings on settings.studio_id=pref.studio_id and settings.enabled
    join public.ai_integration_grants grant_row on grant_row.id=pref.grant_id and grant_row.studio_id=pref.studio_id
      and grant_row.user_id=pref.user_id and grant_row.revoked_at is null and grant_row.expires_at>tick
      and 'studioflow:read'=any(grant_row.scopes)
    join public.studio_members member on member.studio_id=pref.studio_id and member.user_id=pref.user_id and member.is_active
    join public.profiles profile on profile.id=member.user_id and profile.is_active
    where pref.enabled and (pref.last_sent_on is null or pref.last_sent_on<local_date)
    order by pref.studio_id,pref.user_id
    limit 500
  loop
    -- Recheck under locks, using the same order as tenant and grant revocation.
    perform 1 from public.ai_integration_settings settings
      where settings.studio_id=candidate.studio_id and settings.enabled for share;
    if not found then continue; end if;

    perform 1 from public.studio_members member
      join public.profiles profile on profile.id=member.user_id and profile.is_active
      where member.studio_id=candidate.studio_id and member.user_id=candidate.user_id and member.is_active
        and (select count(*) from public.studio_members active
          where active.user_id=candidate.user_id and active.is_active)=1
      for share of member,profile;
    if not found then continue; end if;

    perform 1 from public.ai_integration_grants grant_row
      where grant_row.id=candidate.grant_id and grant_row.studio_id=candidate.studio_id
        and grant_row.user_id=candidate.user_id and grant_row.revoked_at is null
        and grant_row.expires_at>coalesce(p_now,clock_timestamp()) and 'studioflow:read'=any(grant_row.scopes)
      for update;
    if not found then continue; end if;

    update public.ai_integration_daily_digest_preferences pref
      set last_sent_on=local_date,updated_at=now()
      where pref.studio_id=candidate.studio_id and pref.user_id=candidate.user_id
        and pref.enabled and pref.grant_id=candidate.grant_id
        and (pref.last_sent_on is null or pref.last_sent_on<local_date);
    if not found then continue; end if;

    perform private.create_notification(
      'studioflow_daily_digest',candidate.studio_id,candidate.user_id,null,
      'Daily StudioFlow briefing','Review your tasks and deadlines for today.',
      '/my-tasks','ai_integration_daily_digest',null,jsonb_build_object('date',local_date)
    );
    sent:=sent+1;
  end loop;
  return sent;
end;
$$;
