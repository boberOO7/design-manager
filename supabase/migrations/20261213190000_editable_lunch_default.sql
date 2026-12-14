create or replace function private.pin_fixed_lunch_on_new_work_log_day()
returns trigger language plpgsql security definer set search_path = '' as $$
declare fixed_start integer; fixed_end integer; fixed_intervals jsonb;
begin
  -- An explicit replacement is validated and written by the wrapper after
  -- the entries. Applying the default in between would block work in its old slot.
  if current_setting('studioflow.explicit_lunch', true) = 'on' then return new; end if;
  select fixed_lunch_start_minute, fixed_lunch_end_minute into fixed_start, fixed_end
  from public.studios where id = new.studio_id for share;
  if fixed_start is null then return new; end if;

  fixed_intervals := private.fixed_work_log_lunch_interval(new.work_date, fixed_start, fixed_end);
  insert into public.work_log_lunch_breaks(studio_id, user_id, work_date, intervals, is_fixed)
  values (new.studio_id, new.user_id, new.work_date, fixed_intervals, true);
  return new;
end;
$$;

create or replace function public.save_daily_work_log_with_lunch(
  p_work_date date,
  p_entries jsonb,
  p_lunch_breaks jsonb,
  p_timer_snapshot jsonb default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_studio uuid;
  previous_flag text := current_setting('studioflow.explicit_lunch', true);
begin
  if p_lunch_breaks is not null and jsonb_typeof(p_lunch_breaks) is distinct from 'array' then
    raise exception 'lunch_policy_conflict' using errcode = 'P0001';
  end if;
  if p_lunch_breaks is not null and jsonb_array_length(p_lunch_breaks) > 0
    and not private.valid_work_log_time_blocks(p_work_date, 60, p_lunch_breaks) then
    raise exception 'lunch_policy_conflict' using errcode = 'P0001';
  end if;

  select studio_id into strict actor_studio from public.studio_members where user_id = actor and is_active for update;
  if p_lunch_breaks is not null then
    perform set_config('studioflow.explicit_lunch', 'on', true);
    delete from public.work_log_lunch_breaks
    where studio_id = actor_studio and user_id = actor and work_date = p_work_date;
  end if;

  perform public.save_daily_work_log(p_work_date, p_entries, p_timer_snapshot);

  if p_lunch_breaks is not null then
    perform set_config('studioflow.explicit_lunch', coalesce(previous_flag, ''), true);
  end if;

  -- The existing lunch trigger checks the final placement against the new entries.
  if jsonb_array_length(p_lunch_breaks) > 0 then
    insert into public.work_log_lunch_breaks(studio_id, user_id, work_date, intervals, is_fixed)
    values (actor_studio, actor, p_work_date, p_lunch_breaks, false);
  end if;
end;
$$;
