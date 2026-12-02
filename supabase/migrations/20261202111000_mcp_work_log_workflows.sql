create or replace function public.ai_integration_save_work_log_entry()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  intent public.ai_integration_action_intents;
  approved jsonb;
  prior jsonb;
  work_day date;
  target_task uuid;
  target_correction uuid;
  target_entry public.work_log_entries;
  submitted timestamptz;
  entries jsonb;
  is_admin boolean;
  time_blocks jsonb;
begin
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=private.ai_integration_domain_intent_id() and a.user_id=actor
      and a.operation='save_work_log_entry' and a.status='claimed' and a.guarded_write_at is not null;
  if not found then raise insufficient_privilege using message='Approved Work Log action required'; end if;
  approved:=intent.payload->'request';
  prior:=intent.payload->'preview'->'snapshot';
  work_day:=(approved->>'workDate')::date;
  target_task:=(approved->>'taskId')::uuid;
  target_correction:=(approved->>'correctionId')::uuid;
  time_blocks:=case when approved ? 'timeBlocks' then approved->'timeBlocks' else null end;
  if time_blocks is not null and not private.valid_work_log_time_blocks(work_day,(approved->>'minutes')::integer,time_blocks)
  then raise insufficient_privilege using message='Work Log request differs from its approved preview'; end if;

  select m.system_role='admin' into strict is_admin from public.studio_members m
    where m.studio_id=intent.studio_id and m.user_id=actor and m.is_active for update;
  perform private.review_timer_lock(actor);
  if exists (
    select 1 from public.review_timer_daily d where d.user_id=actor and d.studio_id=intent.studio_id
      and d.work_date=work_day and d.elapsed_us>0
  ) or exists (
    select 1 from public.review_timer_sessions s where s.user_id=actor and s.studio_id=intent.studio_id
      and s.state='active' and (s.running_since at time zone 'Europe/Kyiv')::date<=work_day
  ) then raise exception 'Use StudioFlow to edit a Work Log date with tracked time'; end if;

  select d.submitted_at into submitted from public.work_log_days d
    where d.studio_id=intent.studio_id and d.user_id=actor and d.work_date=work_day for update;
  select w.* into target_entry from public.work_log_entries w
    where w.studio_id=intent.studio_id and w.user_id=actor and w.work_date=work_day
      and w.activity_kind='task' and w.task_id=target_task and w.correction_id is not distinct from target_correction for update;
  if submitted is distinct from nullif(prior->>'submittedAt','')::timestamptz
    or target_entry.id is distinct from nullif(prior->>'entryId','')::uuid
    or target_entry.updated_at is distinct from nullif(prior->>'updatedAt','')::timestamptz
  then raise exception 'The saved Work Log day has changed'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'activity_kind',w.activity_kind,'task_id',w.task_id,'review_round_id',w.review_round_id,
    'correction_id',w.correction_id,'internal_activity_type',w.internal_activity_type,
    'minutes',w.minutes,'time_blocks',w.time_blocks
  ) order by w.id),'[]'::jsonb) into entries from public.work_log_entries w
  where w.studio_id=intent.studio_id and w.user_id=actor and w.work_date=work_day
    and w.id is distinct from target_entry.id and (w.activity_kind<>'internal' or is_admin);
  entries:=entries||jsonb_build_array(jsonb_build_object(
    'activity_kind','task','task_id',target_task,'correction_id',target_correction,
    'minutes',approved->'minutes','time_blocks',coalesce(time_blocks,target_entry.time_blocks,'[]'::jsonb)
  ));
  perform private.save_daily_work_log(work_day,entries);
  select w.* into strict target_entry from public.work_log_entries w
    where w.studio_id=intent.studio_id and w.user_id=actor and w.work_date=work_day
      and w.activity_kind='task' and w.task_id=target_task and w.correction_id is not distinct from target_correction;
  return jsonb_build_object('id',target_entry.id,'minutes',target_entry.minutes,'workDate',target_entry.work_date);
end;
$$;

create function public.remove_mcp_work_log_entry()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := (select auth.uid());
  intent public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  work_day date;
  entry_id uuid;
  actor_is_admin boolean;
  day public.work_log_days;
  target public.work_log_entries;
  entry_count integer;
  remaining_entries jsonb;
begin
  select a.* into intent from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=actor
    and a.operation='remove_work_log_entry' and a.status='claimed' and a.guarded_write_at is not null;
  if not found then raise insufficient_privilege using message='Approved Work Log removal required'; end if;
  request:=intent.payload->'request';
  prepared:=intent.payload#>'{preview,snapshot}';
  work_day:=(request->>'workDate')::date;
  entry_id:=(request->>'entryId')::uuid;
  if work_day is distinct from (prepared->>'workDate')::date then
    raise insufficient_privilege using message='Work Log removal differs from its approved preview';
  end if;

  select m.system_role='admin' into strict actor_is_admin from public.studio_members m
    where m.studio_id=intent.studio_id and m.user_id=actor and m.is_active for update;
  perform private.review_timer_lock(actor);
  if exists(select 1 from public.review_timer_sessions s where s.user_id=actor and s.studio_id=intent.studio_id
    and s.state='active' and (s.running_since at time zone 'Europe/Kyiv')::date<=work_day)
    or exists(select 1 from public.review_timer_daily t where t.studio_id=intent.studio_id and t.user_id=actor
      and t.work_date=work_day and (t.elapsed_us>0 or t.minutes>0)) then
    raise exception 'This date contains tracked review time and cannot be edited here';
  end if;

  select d.* into day from public.work_log_days d
    where d.studio_id=intent.studio_id and d.user_id=actor and d.work_date=work_day for update;
  if day.submitted_at is distinct from nullif(prepared->>'submittedAt','')::timestamptz then
    raise exception 'The saved Work Log day changed after approval';
  end if;
  perform w.id from public.work_log_entries w where w.studio_id=intent.studio_id and w.user_id=actor
    and w.work_date=work_day and (w.activity_kind<>'internal' or actor_is_admin) order by w.id for update;
  select count(*) into entry_count from public.work_log_entries w where w.studio_id=intent.studio_id and w.user_id=actor
    and w.work_date=work_day and (w.activity_kind<>'internal' or actor_is_admin);
  if jsonb_typeof(prepared->'entries') is distinct from 'array'
    or entry_count<>jsonb_array_length(prepared->'entries')
    or exists(select 1 from public.work_log_entries w where w.studio_id=intent.studio_id and w.user_id=actor
      and w.work_date=work_day and (w.activity_kind<>'internal' or actor_is_admin)
      and not exists(select 1 from jsonb_to_recordset(prepared->'entries') as expected(
        id uuid,activity_kind text,task_id uuid,review_round_id uuid,correction_id uuid,internal_activity_type text,
        minutes integer,time_blocks jsonb,updated_at timestamptz)
        where expected.id=w.id and expected.activity_kind is not distinct from w.activity_kind::text
          and expected.task_id is not distinct from w.task_id and expected.review_round_id is not distinct from w.review_round_id
          and expected.correction_id is not distinct from w.correction_id
          and expected.internal_activity_type is not distinct from w.internal_activity_type
          and expected.minutes is not distinct from w.minutes and expected.time_blocks is not distinct from w.time_blocks
          and expected.updated_at is not distinct from w.updated_at))
    or exists(select 1 from jsonb_to_recordset(prepared->'entries') as expected(
      id uuid,activity_kind text,task_id uuid,review_round_id uuid,correction_id uuid,internal_activity_type text,
      minutes integer,time_blocks jsonb,updated_at timestamptz)
      where not exists(select 1 from public.work_log_entries w where w.id=expected.id and w.studio_id=intent.studio_id
        and w.user_id=actor and w.work_date=work_day and (w.activity_kind<>'internal' or actor_is_admin))) then
    raise exception 'The saved Work Log entries changed after approval';
  end if;

  select * into target from public.work_log_entries w where w.id=entry_id and w.studio_id=intent.studio_id
    and w.user_id=actor and w.work_date=work_day and w.activity_kind='task' for update;
  if not found or not exists(select 1 from jsonb_to_recordset(prepared->'entries') as expected(id uuid)
    where expected.id=target.id) then raise exception 'Manual Work Log entry is unavailable'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'activity_kind',w.activity_kind,'task_id',w.task_id,'review_round_id',w.review_round_id,
    'correction_id',w.correction_id,'internal_activity_type',w.internal_activity_type,
    'minutes',w.minutes,'time_blocks',w.time_blocks
  ) order by w.id),'[]'::jsonb) into remaining_entries from public.work_log_entries w
  where w.studio_id=intent.studio_id and w.user_id=actor and w.work_date=work_day
    and w.id<>entry_id and (w.activity_kind<>'internal' or actor_is_admin);
  perform private.save_daily_work_log(work_day,remaining_entries);
  return jsonb_build_object('removed',entry_id,'workDate',work_day);
end;
$$;

revoke all on function public.remove_mcp_work_log_entry() from public,anon,authenticated,service_role;
grant execute on function public.remove_mcp_work_log_entry() to authenticated;

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint)
values ('remove_work_log_entry','studioflow:write',false,'POST /rpc/remove_mcp_work_log_entry');

notify pgrst,'reload schema';
