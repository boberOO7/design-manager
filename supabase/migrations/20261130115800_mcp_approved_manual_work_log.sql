-- Merge one approved manual task entry into the current saved Work Log day.
-- The existing day saver owns activity permissions, history and submission.
create function public.ai_integration_save_work_log_entry()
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

  -- The usual day saver takes the same membership and timer locks, in this order.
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
    where d.studio_id=intent.studio_id and d.user_id=actor and d.work_date=work_day;
  select w.* into target_entry from public.work_log_entries w
    where w.studio_id=intent.studio_id and w.user_id=actor and w.work_date=work_day
      and w.activity_kind='task' and w.task_id=target_task and w.correction_id is not distinct from target_correction;
  if submitted is distinct from (prior->>'submittedAt')::timestamptz
    or target_entry.id is distinct from (prior->>'entryId')::uuid
    or target_entry.updated_at is distinct from (prior->>'updatedAt')::timestamptz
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
    'minutes',approved->'minutes','time_blocks',target_entry.time_blocks
  ));
  perform private.save_daily_work_log(work_day,entries);
  select w.* into strict target_entry from public.work_log_entries w
    where w.studio_id=intent.studio_id and w.user_id=actor and w.work_date=work_day
      and w.activity_kind='task' and w.task_id=target_task and w.correction_id is not distinct from target_correction;
  return jsonb_build_object('id',target_entry.id,'minutes',target_entry.minutes,'workDate',target_entry.work_date);
end;
$$;
revoke all on function public.ai_integration_save_work_log_entry() from public,anon,authenticated,service_role;
grant execute on function public.ai_integration_save_work_log_entry() to authenticated;

notify pgrst,'reload schema';
