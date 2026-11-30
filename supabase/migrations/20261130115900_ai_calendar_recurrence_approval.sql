create or replace function private.ai_integration_guard_action_write()
returns trigger language plpgsql security definer set search_path='' as $$
declare
  action_id uuid := private.ai_integration_execution_intent_id();
  actor_id uuid := auth.uid();
  intent public.ai_integration_action_intents;
  input jsonb;
  expected_operation text;
  target_studio uuid;
begin
  if action_id is null then return new; end if;
  expected_operation := case
    when tg_table_name='tasks' and tg_op='INSERT' then 'create_task'
    when tg_table_name='tasks' and tg_op='UPDATE' then 'update_task_status'
    when tg_table_name='task_comments' then 'add_task_comment'
    when tg_table_name='calendar_events' then 'create_calendar_event'
  end;
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=action_id and a.user_id=actor_id and a.operation=expected_operation;
  if not found or not private.ai_integration_lock_write_context(intent.grant_id,actor_id,intent.studio_id,intent.operation)
    then raise exception 'AI approval is no longer authorized'; end if;
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=action_id and a.status='claimed' and a.guarded_write_at is null and a.expires_at>clock_timestamp() for update;
  if not found then raise exception 'AI approval has expired or already executed'; end if;
  input := intent.payload->'request';

  if expected_operation='create_task' then
    select p.studio_id into target_studio from public.projects p where p.id=new.project_id;
    if target_studio is distinct from intent.studio_id or new.project_id is distinct from (input->>'projectId')::uuid
      or new.title is distinct from input->>'title' or new.description is distinct from nullif(input->>'description','')
      or new.stage is distinct from input->>'stage' or new.priority is distinct from input->>'priority'
      or new.assignee_id is distinct from (input->>'assigneeId')::uuid
      or new.status<>'todo' or new.created_by is distinct from actor_id
    then raise exception 'Task creation differs from the approved action'; end if;
  elsif expected_operation='update_task_status' then
    select p.studio_id into target_studio from public.projects p where p.id=old.project_id;
    if target_studio is distinct from intent.studio_id or old.id is distinct from (input->>'taskId')::uuid
      or (old.assignee_id is distinct from actor_id and not private.is_studio_admin(intent.studio_id))
      or old.status is distinct from intent.payload->>'currentStatus'
      or old.updated_at is distinct from (intent.payload->>'updatedAt')::timestamptz
      or new.status is distinct from input->>'status'
      or (to_jsonb(new)-'status') is distinct from (to_jsonb(old)-'status')
    then raise exception 'Task status differs from the approved action'; end if;
  elsif expected_operation='add_task_comment' then
    if new.studio_id is distinct from intent.studio_id or new.author_id is distinct from actor_id
      or new.task_id is distinct from (input->>'taskId')::uuid or new.body is distinct from input->>'body'
    then raise exception 'Task comment differs from the approved action'; end if;
  elsif expected_operation='create_calendar_event' then
    if new.studio_id is distinct from intent.studio_id or new.created_by is distinct from actor_id
      or new.organizer_id is distinct from actor_id or new.event_type::text is distinct from coalesce(input->>'eventType','meeting')
      or new.event_type::text not in ('general','meeting','presentation')
      or (new.recurrence_rule is not null and new.event_type::text<>'general')
      or new.meeting_mode is distinct from (case when new.event_type::text in ('meeting','presentation')
        then coalesce(input->>'meetingMode','offline') else null end)
      or new.all_day is distinct from coalesce((input->>'allDay')::boolean,false)
      or new.title is distinct from input->>'title' or new.location is distinct from nullif(input->>'location','')
      or new.description is distinct from nullif(input->>'description','')
      or new.meeting_url is distinct from nullif(input->>'meetingUrl','')
      or new.starts_at is distinct from (input->>'startsAt')::timestamptz
      or new.ends_at is distinct from (input->>'endsAt')::timestamptz
      or new.project_id is distinct from (input->>'projectId')::uuid
      or new.recurrence_rule is distinct from nullif(input->'recurrenceRule','null'::jsonb)
      or new.assignee_id is not null or new.series_id is not null or new.occurrence_start is not null or new.cancelled_at is not null
    then raise exception 'Calendar event differs from the approved action'; end if;
  else
    raise exception 'AI approval cannot use this mutation';
  end if;

  update public.ai_integration_action_intents set guarded_write_at=clock_timestamp() where id=intent.id;
  return new;
end;
$$;
