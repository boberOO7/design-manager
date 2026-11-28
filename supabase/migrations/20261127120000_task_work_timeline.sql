-- Keep a single canonical duration per daily work-log activity. Intervals locate
-- some or all of those minutes on the calendar; they never add to the duration.
create function private.valid_work_log_time_blocks(day date, total integer, blocks jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  block jsonb;
  starts timestamptz;
  ends timestamptz;
  seen tstzmultirange := '{}'::tstzmultirange;
  span tstzrange;
  timed_minutes integer := 0;
begin
  if jsonb_typeof(blocks) is distinct from 'array' then return false; end if;
  for block in select value from jsonb_array_elements(blocks) loop
    if jsonb_typeof(block) is distinct from 'object'
      or coalesce(block->>'startsAt', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:00([.]000)?Z$'
      or coalesce(block->>'endsAt', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:00([.]000)?Z$'
      then return false; end if;
    starts := (block->>'startsAt')::timestamptz;
    ends := (block->>'endsAt')::timestamptz;
    if starts >= ends or (starts at time zone 'Europe/Kyiv')::date <> day
      or ends > ((day + 1)::timestamp at time zone 'Europe/Kyiv') then return false; end if;
    span := tstzrange(starts, ends, '[)');
    if seen && span then return false; end if;
    seen := seen + tstzmultirange(span);
    timed_minutes := timed_minutes + (extract(epoch from (ends - starts)) / 60)::integer;
  end loop;
  return timed_minutes <= total;
exception when invalid_datetime_format or datetime_field_overflow then
  return false;
end;
$$;
revoke all on function private.valid_work_log_time_blocks(date,integer,jsonb) from public,anon,authenticated;
grant execute on function private.valid_work_log_time_blocks(date,integer,jsonb) to service_role;

alter table public.work_log_entries
  add column time_blocks jsonb not null default '[]'::jsonb,
  add constraint work_log_time_blocks_check check (
    (activity_kind = 'task' or time_blocks = '[]'::jsonb)
    and private.valid_work_log_time_blocks(work_date, minutes, time_blocks)
  );

-- Personal task plans are independent of submitted work, task deadlines, and
-- studio Calendar events. Only the owner can change a slot.
create table public.task_plan_slots (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  task_id uuid not null references public.tasks(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  constraint task_plan_slots_bounds check (
    isfinite(starts_at) and isfinite(ends_at) and starts_at < ends_at
    and extract(second from starts_at) = 0 and extract(second from ends_at) = 0
    and ends_at <= (((starts_at at time zone 'Europe/Kyiv')::date + 1)::timestamp at time zone 'Europe/Kyiv')
  )
);
create index task_plan_slots_studio_start_idx on public.task_plan_slots(studio_id, starts_at);
create index task_plan_slots_task_idx on public.task_plan_slots(task_id);
alter table public.task_plan_slots enable row level security;
revoke all on public.task_plan_slots from public,anon,authenticated;
grant select, delete on public.task_plan_slots to authenticated;
grant insert (id, studio_id, task_id, starts_at, ends_at), update (starts_at, ends_at)
  on public.task_plan_slots to authenticated;
grant all on public.task_plan_slots to service_role;

create policy task_plan_slots_read on public.task_plan_slots for select to authenticated
using (
  (select private.is_studio_member(studio_id))
  and exists (select 1 from public.profiles where id = (select auth.uid()) and is_active)
  and (user_id = (select auth.uid()) or (select private.is_studio_admin(studio_id)))
  and exists (
    select 1 from public.tasks t join public.projects p on p.id = t.project_id
    where t.id = task_id and p.studio_id = task_plan_slots.studio_id
      and private.can_access_project(p.id)
  )
);

create policy task_plan_slots_create on public.task_plan_slots for insert to authenticated
with check (
  user_id = (select auth.uid()) and (select private.is_studio_member(studio_id))
  and exists (select 1 from public.profiles where id = (select auth.uid()) and is_active)
  and exists (
    select 1 from public.tasks t join public.projects p on p.id = t.project_id
    where t.id = task_id and p.studio_id = task_plan_slots.studio_id
      and private.can_access_project(p.id)
  )
);

create policy task_plan_slots_move on public.task_plan_slots for update to authenticated
using (user_id = (select auth.uid()) and (select private.is_studio_member(studio_id))
  and exists (select 1 from public.profiles where id = (select auth.uid()) and is_active))
with check (
  user_id = (select auth.uid()) and (select private.is_studio_member(studio_id))
  and exists (select 1 from public.profiles where id = (select auth.uid()) and is_active)
  and exists (
    select 1 from public.tasks t join public.projects p on p.id = t.project_id
    where t.id = task_id and p.studio_id = task_plan_slots.studio_id
      and private.can_access_project(p.id)
  )
);

create policy task_plan_slots_remove on public.task_plan_slots for delete to authenticated
using (user_id = (select auth.uid()) and (select private.is_studio_member(studio_id))
  and exists (select 1 from public.profiles where id = (select auth.uid()) and is_active));

create or replace function private.save_daily_work_log(p_work_date date, p_entries jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  actor_studio uuid;
  entry record;
  actor_admin boolean;
begin
  if actor is null or (select count(*) from public.studio_members sm join public.profiles p on p.id = sm.user_id
      where sm.user_id = actor and sm.is_active and p.is_active) <> 1 then
    raise exception 'An active studio membership is required';
  end if;
  select studio_id into actor_studio from public.studio_members where user_id = actor and is_active for update;
  actor_admin := coalesce(private.is_studio_admin(actor_studio), false);
  if p_work_date is null or p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'Enter a work date and work-log entries';
  end if;
  if p_work_date > (now() at time zone 'Europe/Kyiv')::date then
    raise exception 'Work time cannot be logged for a future date';
  end if;
  if exists (select 1 from jsonb_array_elements(p_entries) item
    where jsonb_typeof(item) <> 'object' or jsonb_typeof(item->'minutes') is distinct from 'number'
      or (item->>'minutes')::numeric <= 0 or (item->>'minutes')::numeric <> trunc((item->>'minutes')::numeric)) then
    raise exception 'Enter positive whole minutes';
  end if;
  if exists(select 1 from jsonb_to_recordset(p_entries) as row(review_round_id uuid)
    where review_round_id is not null group by review_round_id having count(*)>1) then
    raise exception 'Work-log reviews must be unique'; end if;
  for entry in select * from jsonb_to_recordset(p_entries)
    as row(activity_kind text, task_id uuid, review_round_id uuid, correction_id uuid, internal_activity_type text, minutes integer, time_blocks jsonb) loop
    if entry.time_blocks is not null and (
      (entry.activity_kind is distinct from 'task' and entry.time_blocks <> '[]'::jsonb)
      or not private.valid_work_log_time_blocks(p_work_date, entry.minutes, entry.time_blocks)
    ) then raise exception 'Enter valid work intervals'; end if;
    if entry.activity_kind = 'internal' then
      if not actor_admin then raise exception 'Only studio administrators can log internal work'; end if;
      if entry.internal_activity_type is null or entry.internal_activity_type not in ('team_walkthrough', 'studio_work') or entry.task_id is not null
        or entry.review_round_id is not null or entry.correction_id is not null then raise exception 'Choose a valid internal activity'; end if;
      continue;
    end if;
    if entry.activity_kind is null or entry.activity_kind not in ('task', 'review') or entry.task_id is null
      or entry.internal_activity_type is not null
      or (entry.activity_kind = 'review') <> (entry.review_round_id is not null) then
      raise exception 'Choose task work or a specific review round';
    end if;
    if entry.correction_id is not null and not exists(select 1 from public.task_corrections c
      where c.id=entry.correction_id and c.task_id=entry.task_id
        and (entry.activity_kind='review' or private.can_log_correction_work(c.id,actor,p_work_date))
        and p_work_date>=(c.created_at at time zone 'Europe/Kyiv')::date
        and (c.closed_at is null or p_work_date<=(c.closed_at at time zone 'Europe/Kyiv')::date)) then
      raise exception 'Correction time is unavailable for this person or date'; end if;
    if entry.activity_kind='review' and entry.correction_id is not null and not exists(
      select 1 from public.task_review_rounds r where r.id=entry.review_round_id and r.correction_id=entry.correction_id
    ) then raise exception 'Review time must belong to its correction'; end if;
    if entry.activity_kind='task' and entry.correction_id is null and exists(
      select 1 from public.task_corrections c join public.tasks t on t.id=c.task_id
      where c.task_id=entry.task_id and t.completed_at<p_work_date and private.can_log_correction_work(c.id,actor,p_work_date)
    ) then raise exception 'Choose the correction cycle for this work'; end if;
    -- Existing entries remain editable if project access changes after logging.
    if not exists (select 1 from public.work_log_entries w where w.studio_id = actor_studio and w.user_id = actor
        and w.work_date = p_work_date and w.task_id = entry.task_id and w.review_round_id is not distinct from entry.review_round_id and w.correction_id is not distinct from entry.correction_id)
      and (not exists (select 1 from public.tasks t join public.projects p on p.id = t.project_id
          where t.id = entry.task_id and p.studio_id = actor_studio and private.can_access_project(p.id))
        or (entry.activity_kind = 'review' and not exists (
          select 1 from public.task_review_round_reviewers rr join public.task_review_rounds r on r.id = rr.round_id
          where rr.round_id = entry.review_round_id and r.task_id = entry.task_id and rr.reviewer_id = actor
        ))) then raise exception 'Work-log activity is unavailable'; end if;
  end loop;
  if exists (select 1 from jsonb_to_recordset(p_entries) as row(activity_kind text, task_id uuid, review_round_id uuid, correction_id uuid, internal_activity_type text)
    group by activity_kind, task_id, review_round_id, correction_id, internal_activity_type having count(*) > 1) then
    raise exception 'Work-log activities must be unique'; end if;
  delete from public.work_log_entries w where w.studio_id = actor_studio and w.user_id = actor
    and w.work_date = p_work_date and (w.activity_kind <> 'internal' or actor_admin) and not exists (
      select 1 from jsonb_to_recordset(p_entries) as row(activity_kind text, task_id uuid, review_round_id uuid, correction_id uuid, internal_activity_type text)
      where row.activity_kind = w.activity_kind and row.task_id is not distinct from w.task_id
        and row.review_round_id is not distinct from w.review_round_id and row.correction_id is not distinct from w.correction_id
        and row.internal_activity_type is not distinct from w.internal_activity_type);
  for entry in select * from jsonb_to_recordset(p_entries)
    as row(activity_kind text, task_id uuid, review_round_id uuid, correction_id uuid, internal_activity_type text, minutes integer, time_blocks jsonb) loop
    if entry.activity_kind = 'internal' then
      insert into public.work_log_entries(studio_id, user_id, work_date, activity_kind, internal_activity_type, minutes)
      values (actor_studio, actor, p_work_date, 'internal', entry.internal_activity_type, entry.minutes)
      on conflict (user_id, work_date, internal_activity_type) where activity_kind = 'internal'
      do update set minutes = excluded.minutes, updated_at = clock_timestamp();
    elsif entry.activity_kind = 'task' then
      insert into public.work_log_entries(studio_id, user_id, work_date, activity_kind, task_id, correction_id, minutes, time_blocks)
      values (actor_studio, actor, p_work_date, 'task', entry.task_id, entry.correction_id, entry.minutes,
        coalesce(entry.time_blocks, '[]'::jsonb))
      on conflict (user_id, work_date, task_id, correction_id) where activity_kind = 'task'
      do update set minutes = excluded.minutes,
        time_blocks = coalesce(entry.time_blocks, work_log_entries.time_blocks), updated_at = clock_timestamp();
    else
      insert into public.work_log_entries(studio_id, user_id, work_date, activity_kind, task_id, review_round_id, minutes)
      values (actor_studio, actor, p_work_date, 'review', entry.task_id, entry.review_round_id, entry.minutes)
      on conflict (user_id, work_date, task_id, review_round_id)
      do update set minutes = excluded.minutes, updated_at = clock_timestamp();
    end if;
  end loop;
  insert into public.work_log_days(studio_id, user_id, work_date, submitted_at)
  values (actor_studio, actor, p_work_date, clock_timestamp())
  on conflict (studio_id, user_id, work_date) do update set submitted_at = excluded.submitted_at;
end;
$$;
revoke all on function private.save_daily_work_log(date,jsonb) from public,anon,authenticated;


create or replace function public.save_daily_work_log(p_work_date date,p_entries jsonb,p_timer_snapshot jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  merged jsonb;
begin
  if actor is null then raise exception 'An active studio membership is required'; end if;
  perform 1 from public.studio_members where user_id=actor and is_active for update;
  perform private.review_timer_lock(actor);
  perform public.control_review_timer('sync');
  if p_timer_snapshot is null then
    if exists(select 1 from public.review_timer_daily where user_id=actor and work_date=p_work_date and minutes>0) then
      raise exception 'Refresh the Work Log before editing timer-tracked time';
    end if;
    perform private.save_daily_work_log(p_work_date,p_entries);
    return;
  end if;
  if jsonb_typeof(p_timer_snapshot)<>'object' or p_entries is null or jsonb_typeof(p_entries)<>'array' then
    raise exception 'Enter valid Work Log entries and timer snapshot'; end if;
  if exists(select 1 from jsonb_each(p_timer_snapshot) snap where
    jsonb_typeof(snap.value)<>'number' or (snap.value::text)::numeric<0 or (snap.value::text)::numeric<>trunc((snap.value::text)::numeric)
    or (snap.value::text)::numeric>coalesce((select d.minutes from public.review_timer_daily d where d.user_id=actor and d.work_date=p_work_date and d.round_id=snap.key::uuid),0)) then
    raise exception 'Invalid timer snapshot'; end if;
  -- Validate the submitted payload before merging; no duplicate/invalid rows disappear.
  if exists(select 1 from jsonb_array_elements(p_entries) item where jsonb_typeof(item)<>'object'
      or jsonb_typeof(item->'minutes') is distinct from 'number' or (item->>'minutes')::numeric<=0
      or (item->>'minutes')::numeric<>trunc((item->>'minutes')::numeric))
    or exists(select 1 from jsonb_to_recordset(p_entries) as row(activity_kind text,task_id uuid,review_round_id uuid, correction_id uuid,internal_activity_type text)
      group by activity_kind,task_id,review_round_id,correction_id,internal_activity_type having count(*)>1) then raise exception 'Enter unique activities and positive whole minutes'; end if;
  with supplied as (
    select * from jsonb_to_recordset(p_entries) as row(activity_kind text,task_id uuid,review_round_id uuid, correction_id uuid,internal_activity_type text,minutes integer,time_blocks jsonb)
  ), adjusted as (
    select e.activity_kind,e.task_id,e.review_round_id,e.correction_id,e.internal_activity_type,e.time_blocks,e.minutes + coalesce(d.minutes,0) - coalesce((p_timer_snapshot->>e.review_round_id::text)::integer,0) as minutes
    from supplied e left join public.review_timer_daily d on d.user_id=actor and d.work_date=p_work_date and d.round_id=e.review_round_id
    union all
    select 'review',r.task_id,d.round_id,r.correction_id,null::text,null::jsonb,d.minutes-coalesce((p_timer_snapshot->>d.round_id::text)::integer,0)
    from public.review_timer_daily d join public.task_review_rounds r on r.id=d.round_id
    where d.user_id=actor and d.work_date=p_work_date and not exists(select 1 from supplied e where e.review_round_id=d.round_id)
      and d.minutes>coalesce((p_timer_snapshot->>d.round_id::text)::integer,0)
  ) select coalesce(jsonb_agg(to_jsonb(adjusted)),'[]'::jsonb) into merged from adjusted;
  perform private.save_daily_work_log(p_work_date,merged);
end;
$$;
revoke all on function public.save_daily_work_log(date,jsonb,jsonb) from public,anon;
grant execute on function public.save_daily_work_log(date,jsonb,jsonb) to authenticated;

create or replace function public.get_work_log_timer_snapshot(p_work_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid:=auth.uid(); studio uuid; synced jsonb; entries jsonb; snapshot jsonb;
begin
  synced:=public.sync_review_timer();
  select studio_id into studio from public.studio_members where user_id=actor and is_active;
  select coalesce(jsonb_agg(jsonb_build_object('activity_kind',activity_kind,'task_id',task_id,'review_round_id',review_round_id,'correction_id',correction_id,'minutes',minutes,'internal_activity_type',internal_activity_type,'time_blocks',time_blocks)),'[]'::jsonb)
    into entries from public.work_log_entries where user_id=actor and studio_id=studio and work_date=p_work_date and (activity_kind <> 'internal' or private.is_studio_admin(studio));
  select coalesce(jsonb_object_agg(round_id::text,minutes),'{}'::jsonb) into snapshot
    from public.review_timer_daily where user_id=actor and studio_id=studio and work_date=p_work_date;
  return jsonb_build_object('entries',entries,'timerSnapshot',snapshot,'changed',synced->'changed','studioId',synced->'studioId');
end;
$$;
revoke all on function public.get_work_log_timer_snapshot(date) from public,anon;
grant execute on function public.get_work_log_timer_snapshot(date) to authenticated;

notify pgrst, 'reload schema';
