-- A studio can pin a fixed lunch window. The employee's saved lunch row snapshots
-- that policy so later changes never rewrite submitted days.
alter table public.studios
  add column fixed_lunch_start_minute integer,
  add column fixed_lunch_end_minute integer,
  add constraint studios_fixed_lunch_window_check check (
    (fixed_lunch_start_minute is null and fixed_lunch_end_minute is null)
    or (
      fixed_lunch_start_minute is not null and fixed_lunch_end_minute is not null
      and fixed_lunch_start_minute >= workday_guide_start_minute
      and fixed_lunch_end_minute <= workday_guide_end_minute
      and fixed_lunch_start_minute < fixed_lunch_end_minute
      and fixed_lunch_end_minute - fixed_lunch_start_minute <= 60
    )
  );

grant select (fixed_lunch_start_minute, fixed_lunch_end_minute) on public.studios to authenticated;

create function public.set_studio_workday_guide_with_lunch(
  p_studio_id uuid,
  p_start_minute integer,
  p_end_minute integer,
  p_fixed_lunch_start_minute integer default null,
  p_fixed_lunch_end_minute integer default null
)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_start_minute is null or p_end_minute is null or p_start_minute < 0 or p_end_minute > 1440
    or p_start_minute >= p_end_minute then
    raise exception 'Enter an ordered workday guide within one day' using errcode = '22023';
  end if;

  if (p_fixed_lunch_start_minute is null) <> (p_fixed_lunch_end_minute is null)
    or (p_fixed_lunch_start_minute is not null and (
      p_fixed_lunch_start_minute < p_start_minute
      or p_fixed_lunch_end_minute > p_end_minute
      or p_fixed_lunch_start_minute >= p_fixed_lunch_end_minute
      or p_fixed_lunch_end_minute - p_fixed_lunch_start_minute > 60
    )) then
    raise exception 'Enter a fixed lunch window of at most 60 minutes inside the workday' using errcode = '22023';
  end if;

  update public.studios
  set workday_guide_start_minute = p_start_minute,
      workday_guide_end_minute = p_end_minute,
      fixed_lunch_start_minute = p_fixed_lunch_start_minute,
      fixed_lunch_end_minute = p_fixed_lunch_end_minute
  where id = p_studio_id and (select private.is_studio_admin(p_studio_id))
    and (select count(*) from public.studio_members m join public.profiles p on p.id = m.user_id
      where m.user_id = (select auth.uid()) and m.is_active and p.is_active) = 1;
  if not found then
    raise exception 'Only an active studio administrator can change the workday guide' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.set_studio_workday_guide_with_lunch(uuid, integer, integer, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.set_studio_workday_guide_with_lunch(uuid, integer, integer, integer, integer) to authenticated;

alter table public.work_log_lunch_breaks
  add column is_fixed boolean not null default false;

create function private.fixed_work_log_lunch_interval(p_work_date date, p_start_minute integer, p_end_minute integer)
returns jsonb language sql immutable set search_path = '' as $$
  with bounds as (
    select ((p_work_date + make_interval(mins => p_start_minute)) at time zone 'Europe/Kyiv') as starts_at,
      p_end_minute - p_start_minute as duration_minutes
  )
  select jsonb_build_array(jsonb_build_object(
    'startsAt', to_char((starts_at at time zone 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'endsAt', to_char(((starts_at + make_interval(mins => duration_minutes)) at time zone 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )) from bounds
$$;

create function private.work_log_lunch_overlaps_entries(p_studio_id uuid, p_user_id uuid, p_work_date date, p_intervals jsonb)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1
    from public.work_log_entries entry
    cross join lateral jsonb_array_elements(entry.time_blocks) work_block
    cross join lateral jsonb_array_elements(p_intervals) lunch_block
    where entry.studio_id = p_studio_id and entry.user_id = p_user_id and entry.work_date = p_work_date
      and tstzrange((work_block->>'startsAt')::timestamptz, (work_block->>'endsAt')::timestamptz, '[)')
        && tstzrange((lunch_block->>'startsAt')::timestamptz, (lunch_block->>'endsAt')::timestamptz, '[)')
  )
$$;

create function private.validate_work_log_lunch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(new.intervals) is distinct from 'array' then
    raise exception 'lunch_policy_conflict' using errcode = 'P0001';
  end if;
  if jsonb_array_length(new.intervals) = 0
    or not private.valid_work_log_time_blocks(new.work_date, 60, new.intervals)
    or private.work_log_lunch_overlaps_entries(new.studio_id, new.user_id, new.work_date, new.intervals) then
    raise exception 'lunch_policy_conflict' using errcode = 'P0001';
  end if;
  if new.is_fixed and jsonb_array_length(new.intervals) <> 1 then
    raise exception 'lunch_policy_conflict' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger work_log_lunch_policy_validate
before insert or update on public.work_log_lunch_breaks
for each row execute function private.validate_work_log_lunch();

create function private.reject_work_log_entry_during_lunch()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1
    from public.work_log_lunch_breaks lunch
    cross join lateral jsonb_array_elements(new.time_blocks) work_block
    cross join lateral jsonb_array_elements(lunch.intervals) lunch_block
    where lunch.studio_id = new.studio_id and lunch.user_id = new.user_id and lunch.work_date = new.work_date
      and tstzrange((work_block->>'startsAt')::timestamptz, (work_block->>'endsAt')::timestamptz, '[)')
        && tstzrange((lunch_block->>'startsAt')::timestamptz, (lunch_block->>'endsAt')::timestamptz, '[)')
  ) then
    raise exception 'lunch_policy_conflict' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create trigger work_log_entry_lunch_policy
before insert or update of time_blocks, work_date, user_id, studio_id on public.work_log_entries
for each row execute function private.reject_work_log_entry_during_lunch();

create function private.pin_fixed_lunch_on_new_work_log_day()
returns trigger language plpgsql security definer set search_path = '' as $$
declare fixed_start integer; fixed_end integer; fixed_intervals jsonb;
begin
  select fixed_lunch_start_minute, fixed_lunch_end_minute into fixed_start, fixed_end
  from public.studios where id = new.studio_id for share;
  if fixed_start is null then return new; end if;

  fixed_intervals := private.fixed_work_log_lunch_interval(new.work_date, fixed_start, fixed_end);
  insert into public.work_log_lunch_breaks(studio_id, user_id, work_date, intervals, is_fixed)
  values (new.studio_id, new.user_id, new.work_date, fixed_intervals, true);
  return new;
end;
$$;

create trigger work_log_day_pin_fixed_lunch
after insert on public.work_log_days
for each row execute function private.pin_fixed_lunch_on_new_work_log_day();

create or replace function public.save_daily_work_log_with_lunch(
  p_work_date date,
  p_entries jsonb,
  p_lunch_breaks jsonb,
  p_timer_snapshot jsonb default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); actor_studio uuid; previous_lunch public.work_log_lunch_breaks;
begin
  if p_lunch_breaks is not null and jsonb_typeof(p_lunch_breaks) is distinct from 'array' then
    raise exception 'lunch_policy_conflict' using errcode = 'P0001';
  end if;
  if p_lunch_breaks is not null and jsonb_array_length(p_lunch_breaks) > 0
    and not private.valid_work_log_time_blocks(p_work_date, 60, p_lunch_breaks) then
    raise exception 'lunch_policy_conflict' using errcode = 'P0001';
  end if;

  select studio_id into strict actor_studio from public.studio_members where user_id = actor and is_active for update;
  select * into previous_lunch from public.work_log_lunch_breaks
  where studio_id = actor_studio and user_id = actor and work_date = p_work_date for update;

  if previous_lunch.is_fixed and p_lunch_breaks is not null
    and p_lunch_breaks is distinct from previous_lunch.intervals then
    raise exception 'lunch_policy_conflict' using errcode = 'P0001';
  end if;

  -- Remove a movable old break before saving its replacement so an interval
  -- moved with the break does not collide transiently with the prior position.
  if previous_lunch.studio_id is not null and not previous_lunch.is_fixed and p_lunch_breaks is not null
    and p_lunch_breaks is distinct from previous_lunch.intervals then
    delete from public.work_log_lunch_breaks
    where studio_id = actor_studio and user_id = actor and work_date = p_work_date;
  end if;

  perform public.save_daily_work_log(p_work_date, p_entries, p_timer_snapshot);

  -- A new work_log_days row may have snapshotted fixed policy above. Fixed lunch
  -- rows are immutable snapshots; clients never need to submit their interval.
  if exists (select 1 from public.work_log_lunch_breaks
    where studio_id = actor_studio and user_id = actor and work_date = p_work_date and is_fixed) then
    if p_lunch_breaks is not null and p_lunch_breaks is distinct from (
      select intervals from public.work_log_lunch_breaks
      where studio_id = actor_studio and user_id = actor and work_date = p_work_date and is_fixed
    ) then
      raise exception 'lunch_policy_conflict' using errcode = 'P0001';
    end if;
    return;
  end if;

  if previous_lunch.is_fixed then return; end if;
  if p_lunch_breaks is null then return; end if;
  if jsonb_array_length(p_lunch_breaks) = 0 then
    delete from public.work_log_lunch_breaks
    where studio_id = actor_studio and user_id = actor and work_date = p_work_date;
  else
    insert into public.work_log_lunch_breaks(studio_id, user_id, work_date, intervals, is_fixed)
    values (actor_studio, actor, p_work_date, p_lunch_breaks, false)
    on conflict (studio_id, user_id, work_date) do update set intervals = excluded.intervals;
  end if;
end;
$$;

revoke all on function private.fixed_work_log_lunch_interval(date, integer, integer) from public, anon, authenticated;
revoke all on function private.work_log_lunch_overlaps_entries(uuid, uuid, date, jsonb) from public, anon, authenticated;
revoke all on function private.validate_work_log_lunch() from public, anon, authenticated;
revoke all on function private.reject_work_log_entry_during_lunch() from public, anon, authenticated;
revoke all on function private.pin_fixed_lunch_on_new_work_log_day() from public, anon, authenticated;
revoke all on function public.save_daily_work_log_with_lunch(date, jsonb, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.save_daily_work_log_with_lunch(date, jsonb, jsonb, jsonb) to authenticated;

notify pgrst, 'reload schema';
