-- Merge one approved internal activity into the canonical Work Log day saver.
create function public.save_mcp_internal_work_log_entry()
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
    'internal_activity_type',activity_type,'minutes',(request->>'minutes')::integer,'time_blocks','[]'::jsonb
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

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint)
values ('save_internal_work_log_entry','studioflow:write',true,'POST /rpc/save_mcp_internal_work_log_entry');

notify pgrst,'reload schema';
