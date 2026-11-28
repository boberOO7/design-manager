-- Personal breaks are day metadata and never produce worked minutes or labor.
create table public.work_log_lunch_breaks (
  studio_id uuid not null,
  user_id uuid not null,
  work_date date not null,
  intervals jsonb not null,
  primary key (studio_id, user_id, work_date),
  foreign key (studio_id, user_id, work_date) references public.work_log_days(studio_id, user_id, work_date) on delete cascade,
  constraint work_log_lunch_intervals_check check (private.valid_work_log_time_blocks(work_date, 2147483647, intervals))
);

alter table public.work_log_lunch_breaks enable row level security;
revoke all on public.work_log_lunch_breaks from public, anon, authenticated;
grant select on public.work_log_lunch_breaks to authenticated;
grant all on public.work_log_lunch_breaks to service_role;

create policy work_log_lunch_breaks_read on public.work_log_lunch_breaks for select to authenticated
using (exists (
  select 1 from public.work_log_days day
  where day.studio_id = work_log_lunch_breaks.studio_id
    and day.user_id = work_log_lunch_breaks.user_id
    and day.work_date = work_log_lunch_breaks.work_date
));

create function public.save_daily_work_log_with_lunch(
  p_work_date date,
  p_entries jsonb,
  p_lunch_breaks jsonb,
  p_timer_snapshot jsonb default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_studio uuid;
begin
  if not private.valid_work_log_time_blocks(p_work_date, 2147483647, p_lunch_breaks) then
    raise exception 'Enter valid lunch intervals';
  end if;

  -- Retain the daily save's membership, locking, and review timer checks.
  perform public.save_daily_work_log(p_work_date, p_entries, p_timer_snapshot);
  select studio_id into strict actor_studio
    from public.studio_members where user_id = actor and is_active;

  if p_lunch_breaks = '[]'::jsonb then
    delete from public.work_log_lunch_breaks
    where studio_id = actor_studio and user_id = actor and work_date = p_work_date;
  else
    insert into public.work_log_lunch_breaks(studio_id, user_id, work_date, intervals)
    values (actor_studio, actor, p_work_date, p_lunch_breaks)
    on conflict (studio_id, user_id, work_date) do update set intervals = excluded.intervals;
  end if;
end;
$$;

revoke all on function public.save_daily_work_log_with_lunch(date, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.save_daily_work_log_with_lunch(date, jsonb, jsonb, jsonb) to authenticated;
notify pgrst, 'reload schema';
