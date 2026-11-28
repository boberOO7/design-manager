-- Wall-clock references for the Work Log grid, independent of labor capacity.
alter table public.studios
  add column workday_guide_start_minute integer not null default 540,
  add column workday_guide_end_minute integer not null default 1080,
  add constraint studios_workday_guide_bounds check (
    workday_guide_start_minute >= 0 and workday_guide_end_minute <= 1440
    and workday_guide_start_minute < workday_guide_end_minute
  );

grant select (workday_guide_start_minute, workday_guide_end_minute) on public.studios to authenticated;

create function public.set_studio_workday_guide(p_studio_id uuid, p_start_minute integer, p_end_minute integer)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_start_minute is null or p_end_minute is null or p_start_minute < 0 or p_end_minute > 1440
    or p_start_minute >= p_end_minute then
    raise exception 'Enter an ordered workday guide within one day' using errcode = '22023';
  end if;

  update public.studios
  set workday_guide_start_minute = p_start_minute, workday_guide_end_minute = p_end_minute
  where id = p_studio_id and (select private.is_studio_admin(p_studio_id))
    and (select count(*) from public.studio_members m join public.profiles p on p.id = m.user_id
      where m.user_id = (select auth.uid()) and m.is_active and p.is_active) = 1;
  if not found then
    raise exception 'Only an active studio administrator can change the workday guide' using errcode = '42501';
  end if;
end;
$$;

revoke all on function public.set_studio_workday_guide(uuid, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.set_studio_workday_guide(uuid, integer, integer) to authenticated;
notify pgrst, 'reload schema';
