-- Only the offered input fields may affect the canonical operation. Ordinary
-- StudioFlow requests do not carry the server-issued approval claim.
create function private.ai_integration_guard_unused_options()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if nullif(auth.jwt()->>'studioflow_ai_action','') is null then return new; end if;
  if tg_table_name='tasks' then
    if new.checklist_template_id is not null or new.completed_area_m2 is not null
      or new.progress_weight is distinct from 1
      or exists(select 1 from public.task_collaborators c where c.task_id=new.id)
      or exists(select 1 from public.task_deadlines d where d.task_id=new.id)
      or exists(select 1 from public.task_checklist_items i where i.task_id=new.id)
    then raise exception 'Task creation contains unapproved options'; end if;
  elsif tg_table_name='calendar_events' then
    if new.description is not null or new.compensates_time_off_request_id is not null or new.recruiting_cycle_id is not null
      or exists(select 1 from public.calendar_event_participants p where p.event_id=new.id)
    then raise exception 'Calendar meeting contains unapproved options'; end if;
  end if;
  return new;
end;
$$;
revoke all on function private.ai_integration_guard_unused_options() from public,anon,authenticated,service_role;
create constraint trigger ai_integration_guard_task_options after insert on public.tasks
deferrable initially deferred for each row execute function private.ai_integration_guard_unused_options();
create constraint trigger ai_integration_guard_calendar_options after insert on public.calendar_events
deferrable initially deferred for each row execute function private.ai_integration_guard_unused_options();

create index ai_integration_action_payload_expiry_idx on public.ai_integration_action_intents(expires_at)
  where payload<>'{}'::jsonb;

create function private.ai_integration_prune_expired()
returns void language plpgsql security definer set search_path='' as $$
begin
  perform public.ai_integration_cleanup_expired(500);

  -- Keep the action outcome, identity and idempotency hash. The user-authored
  -- payload is needed only while the approval can still be used.
  with expired as (
    select a.id from public.ai_integration_action_intents a
      where a.expires_at<=now() and a.payload<>'{}'::jsonb
      order by a.expires_at,a.id limit 500 for update skip locked
  )
  update public.ai_integration_action_intents a set payload='{}'::jsonb
    from expired e where a.id=e.id;
end;
$$;
revoke all on function private.ai_integration_prune_expired() from public,anon,authenticated,service_role;
select cron.schedule('studioflow-ai-prune-expired','27 * * * *','select private.ai_integration_prune_expired();');
