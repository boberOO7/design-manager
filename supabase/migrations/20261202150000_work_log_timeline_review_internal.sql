-- Intervals describe placement for any supported Work Log entry kind.
-- They still contribute to the entry's canonical minutes only once.
alter table public.work_log_entries drop constraint work_log_time_blocks_check;
alter table public.work_log_entries add constraint work_log_time_blocks_check check (
  (activity_kind in ('task', 'review', 'internal') or time_blocks = '[]'::jsonb)
  and private.valid_work_log_time_blocks(work_date, minutes, time_blocks)
);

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
      (entry.activity_kind not in ('task', 'review', 'internal') and entry.time_blocks <> '[]'::jsonb)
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
      insert into public.work_log_entries(studio_id, user_id, work_date, activity_kind, internal_activity_type, minutes, time_blocks)
      values (actor_studio, actor, p_work_date, 'internal', entry.internal_activity_type, entry.minutes, coalesce(entry.time_blocks, '[]'::jsonb))
      on conflict (user_id, work_date, internal_activity_type) where activity_kind = 'internal'
      do update set minutes = excluded.minutes, time_blocks = coalesce(entry.time_blocks, work_log_entries.time_blocks), updated_at = clock_timestamp();
    elsif entry.activity_kind = 'task' then
      insert into public.work_log_entries(studio_id, user_id, work_date, activity_kind, task_id, correction_id, minutes, time_blocks)
      values (actor_studio, actor, p_work_date, 'task', entry.task_id, entry.correction_id, entry.minutes,
        coalesce(entry.time_blocks, '[]'::jsonb))
      on conflict (user_id, work_date, task_id, correction_id) where activity_kind = 'task'
      do update set minutes = excluded.minutes,
        time_blocks = coalesce(entry.time_blocks, work_log_entries.time_blocks), updated_at = clock_timestamp();
    else
      insert into public.work_log_entries(studio_id, user_id, work_date, activity_kind, task_id, review_round_id, minutes, time_blocks)
      values (actor_studio, actor, p_work_date, 'review', entry.task_id, entry.review_round_id, entry.minutes, coalesce(entry.time_blocks, '[]'::jsonb))
      on conflict (user_id, work_date, task_id, review_round_id)
      do update set minutes = excluded.minutes, time_blocks = coalesce(entry.time_blocks, work_log_entries.time_blocks), updated_at = clock_timestamp();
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
    -- Keep new timer minutes for removed rows while clearing their old intervals.
    select 'review',r.task_id,d.round_id,r.correction_id,null::text,'[]'::jsonb,d.minutes-coalesce((p_timer_snapshot->>d.round_id::text)::integer,0)
    from public.review_timer_daily d join public.task_review_rounds r on r.id=d.round_id
    where d.user_id=actor and d.work_date=p_work_date and not exists(select 1 from supplied e where e.review_round_id=d.round_id)
      and d.minutes>coalesce((p_timer_snapshot->>d.round_id::text)::integer,0)
  ) select coalesce(jsonb_agg(to_jsonb(adjusted)),'[]'::jsonb) into merged from adjusted;
  perform private.save_daily_work_log(p_work_date,merged);
end;
$$;

create or replace function public.save_mcp_internal_work_log_entry()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  actor uuid := (select auth.uid());
  actor_is_admin boolean;
  day public.work_log_days;
  current_entries jsonb;
  save_entries jsonb;
  entry_count integer;
  saved public.work_log_entries;
  work_day date;
  activity_type text;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=actor
    and a.operation='save_internal_work_log_entry' and a.status='claimed' and a.guarded_write_at is not null;
  if not found then raise insufficient_privilege using message='Approved internal Work Log action required'; end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';
  if jsonb_typeof(prepared->'entries') is distinct from 'array'
    or request->>'workDate' is distinct from prepared->>'workDate'
    or request->>'activityType' is distinct from prepared->>'activityType'
    or (request->>'minutes')::integer is distinct from (prepared->>'minutes')::integer
  then raise insufficient_privilege using message='Internal Work Log request differs from its approved preview'; end if;
  work_day:=(request->>'workDate')::date;
  activity_type:=request->>'activityType';

  -- Match the canonical saver lock order and verify the current administrator
  -- role before reading or modifying this employee's private Work Log.
  select m.system_role='admin' into strict actor_is_admin from public.studio_members m
  where m.studio_id=action.studio_id and m.user_id=actor and m.is_active for update;
  if not actor_is_admin then raise insufficient_privilege using message='Only studio administrators can log internal work'; end if;
  perform private.review_timer_lock(actor);
  if exists(select 1 from public.review_timer_sessions s where s.user_id=actor and s.state='active') then
    raise exception 'Pause the active review timer before editing internal Work Log time';
  end if;
  if exists(select 1 from public.review_timer_daily t where t.studio_id=action.studio_id and t.user_id=actor
    and t.work_date=work_day and (t.elapsed_us>0 or t.minutes>0)) then
    raise exception 'This date contains tracked review time and cannot be edited here';
  end if;

  select d.* into day from public.work_log_days d
  where d.studio_id=action.studio_id and d.user_id=actor and d.work_date=work_day
  for update;
  if day.submitted_at is distinct from nullif(prepared->>'submittedAt','')::timestamptz then
    raise exception 'The saved Work Log day changed after approval';
  end if;

  -- Lock every saved day row and compare all values that will be preserved.
  perform w.id from public.work_log_entries w
  where w.studio_id=action.studio_id and w.user_id=actor and w.work_date=work_day
  order by w.id for update;
  select count(*) into entry_count from public.work_log_entries w
  where w.studio_id=action.studio_id and w.user_id=actor and w.work_date=work_day;
  if entry_count <> jsonb_array_length(prepared->'entries')
    or exists(
      select 1 from public.work_log_entries w
      where w.studio_id=action.studio_id and w.user_id=actor and w.work_date=work_day
        and not exists(select 1 from jsonb_to_recordset(prepared->'entries') as expected(
          id uuid,activity_kind text,task_id uuid,review_round_id uuid,correction_id uuid,
          internal_activity_type text,minutes integer,time_blocks jsonb,updated_at timestamptz
        ) where expected.id=w.id and expected.activity_kind is not distinct from w.activity_kind::text
          and expected.task_id is not distinct from w.task_id
          and expected.review_round_id is not distinct from w.review_round_id
          and expected.correction_id is not distinct from w.correction_id
          and expected.internal_activity_type is not distinct from w.internal_activity_type
          and expected.minutes is not distinct from w.minutes
          and expected.time_blocks is not distinct from w.time_blocks
          and expected.updated_at is not distinct from w.updated_at)
    )
    or exists(select 1 from jsonb_to_recordset(prepared->'entries') as expected(
        id uuid,activity_kind text,task_id uuid,review_round_id uuid,correction_id uuid,
        internal_activity_type text,minutes integer,time_blocks jsonb,updated_at timestamptz
      ) where not exists(select 1 from public.work_log_entries w
        where w.id=expected.id and w.studio_id=action.studio_id and w.user_id=actor and w.work_date=work_day
          and w.activity_kind::text is not distinct from expected.activity_kind
          and w.task_id is not distinct from expected.task_id
          and w.review_round_id is not distinct from expected.review_round_id
          and w.correction_id is not distinct from expected.correction_id
          and w.internal_activity_type is not distinct from expected.internal_activity_type
          and w.minutes is not distinct from expected.minutes
          and w.time_blocks is not distinct from expected.time_blocks
          and w.updated_at is not distinct from expected.updated_at))
  then raise exception 'The saved Work Log entries changed after approval'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'activity_kind',w.activity_kind,'task_id',w.task_id,'review_round_id',w.review_round_id,
    'correction_id',w.correction_id,'internal_activity_type',w.internal_activity_type,
    'minutes',w.minutes,'time_blocks',w.time_blocks
  ) order by w.id) filter (where not (w.activity_kind='internal' and w.internal_activity_type=activity_type)), '[]'::jsonb)
  into current_entries from public.work_log_entries w
  where w.studio_id=action.studio_id and w.user_id=actor and w.work_date=work_day;
  save_entries:=current_entries||jsonb_build_array(jsonb_build_object(
    'activity_kind','internal','task_id',null,'review_round_id',null,'correction_id',null,
    'internal_activity_type',activity_type,'minutes',(request->>'minutes')::integer
  ));

  -- The canonical saver retains all permission, uniqueness, history, and
  -- submission behavior. This wrapper has already ruled out live timer effects.
  perform public.save_daily_work_log(work_day,save_entries,null);
  select w.* into strict saved from public.work_log_entries w
  where w.studio_id=action.studio_id and w.user_id=actor and w.work_date=work_day
    and w.activity_kind='internal' and w.internal_activity_type=activity_type;
  return saved.id;
end;
$$;


revoke all on function public.save_mcp_internal_work_log_entry() from public,anon,authenticated,service_role;
grant execute on function public.save_mcp_internal_work_log_entry() to authenticated;

notify pgrst, 'reload schema';
