-- Approved MCP checklist changes preserve the existing checklist workflow,
-- but bind each write to the row version and values shown in its preview.
insert into private.ai_integration_domain_tools(operation, required_scope, admin_only, mutation_endpoint) values
  ('update_task_checklist_item','studioflow:write',false,'PATCH /task_checklist_items'),
  ('assign_task_checklist_template','studioflow:write',false,'POST /rpc/ai_integration_set_task_checklist_template');

create function private.guard_ai_task_checklist_item_update()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  changes jsonb;
  snapshot jsonb;
  task_row public.tasks;
  task_studio_id uuid;
  expected_completed boolean;
  expected_not_needed boolean;
begin
  if action_id is null then return new; end if;

  select a.* into intent from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.operation='update_task_checklist_item'
    and a.status='claimed' and a.guarded_write_at is not null
  for update;
  if not found then raise insufficient_privilege using message='Approved checklist item update required'; end if;

  request := intent.payload->'request';
  changes := request->'changes';
  snapshot := intent.payload#>'{preview,snapshot}';
  select t.* into task_row from public.tasks t where t.id=old.task_id;
  select p.studio_id into task_studio_id from public.projects p where p.id=task_row.project_id;
  if intent.studio_id is distinct from task_studio_id
    or request->>'taskId' is distinct from old.task_id::text
    or request->>'itemId' is distinct from old.id::text
    or old.updated_at is distinct from nullif(snapshot->>'updatedAt','')::timestamptz
    or task_row.id is null
    or task_row.status::text is distinct from snapshot->>'taskStatus'
    or task_row.updated_at is distinct from nullif(snapshot->>'taskUpdatedAt','')::timestamptz
    or task_row.status not in ('todo','in_progress')
    or not coalesce(private.can_edit_task_checklist(task_row.id),false)
  then raise exception 'Task checklist changed after approval'; end if;

  expected_completed := case
    when changes ? 'is_not_needed' then false
    when changes ? 'is_completed' then (changes->>'is_completed')::boolean
    else old.is_completed end;
  expected_not_needed := case
    when changes ? 'is_not_needed' then (changes->>'is_not_needed')::boolean
    when changes ? 'is_completed' then false
    else old.is_not_needed end;
  if new.title is distinct from (case when changes ? 'title' then changes->>'title' else old.title end)
    or new.weight is distinct from (case when changes ? 'weight' then (changes->>'weight')::numeric else old.weight end)
    or new.is_completed is distinct from expected_completed
    or new.is_not_needed is distinct from expected_not_needed
    or new.task_id is distinct from old.task_id
    or new.id is distinct from old.id
  then raise insufficient_privilege using message='Checklist item update differs from the approved change'; end if;
  return new;
end;
$$;
revoke execute on function private.guard_ai_task_checklist_item_update() from public, anon, authenticated, service_role;
create trigger guard_ai_task_checklist_item_update_before_update
before update of title, weight, is_completed, is_not_needed on public.task_checklist_items
for each row execute function private.guard_ai_task_checklist_item_update();

create function private.guard_ai_task_checklist_template_assignment()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
  task_studio_id uuid;
begin
  if action_id is null or new.checklist_template_id is not distinct from old.checklist_template_id then return new; end if;

  select p.studio_id into task_studio_id from public.projects p where p.id=old.project_id;
  select a.* into intent from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.studio_id=task_studio_id
    and a.operation='assign_task_checklist_template' and a.status='claimed' and a.guarded_write_at is not null
  for update;
  if not found then raise insufficient_privilege using message='Approved checklist template assignment required'; end if;

  request := intent.payload->'request';
  snapshot := intent.payload#>'{preview,snapshot}';
  if request->>'taskId' is distinct from old.id::text
    or request->>'checklistTemplateId' is distinct from new.checklist_template_id::text
    or old.updated_at is distinct from nullif(snapshot->>'updatedAt','')::timestamptz
    or old.status::text is distinct from snapshot->>'status'
    or old.status not in ('todo','in_progress')
    or not coalesce(private.can_edit_task_checklist(old.id),false)
    or exists(select 1 from public.task_checklist_items i where i.task_id=old.id)
  then raise exception 'Task checklist changed after approval'; end if;
  return new;
end;
$$;
revoke execute on function private.guard_ai_task_checklist_template_assignment() from public, anon, authenticated, service_role;
create trigger guard_ai_task_checklist_template_assignment_before_update
before update of checklist_template_id on public.tasks
for each row execute function private.guard_ai_task_checklist_template_assignment();

create function public.ai_integration_set_task_checklist_template(
  p_task_id uuid, p_template_id uuid, p_expected_updated_at timestamptz, p_expected_status text
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
  task_row public.tasks;
  task_studio_id uuid;
begin
  select t.* into task_row from public.tasks t where t.id=p_task_id for update;
  if not found then raise exception 'Task unavailable'; end if;
  select p.studio_id into task_studio_id from public.projects p where p.id=task_row.project_id;
  select a.* into intent from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.studio_id=task_studio_id
    and a.operation='assign_task_checklist_template' and a.status='claimed' and a.guarded_write_at is not null
  for update;
  if not found then raise insufficient_privilege using message='Approved checklist template assignment required'; end if;

  request := intent.payload->'request';
  snapshot := intent.payload#>'{preview,snapshot}';
  if request->>'taskId' is distinct from p_task_id::text
    or request->>'checklistTemplateId' is distinct from p_template_id::text
    or nullif(snapshot->>'updatedAt','')::timestamptz is distinct from p_expected_updated_at
    or snapshot->>'status' is distinct from p_expected_status
    or task_row.updated_at is distinct from p_expected_updated_at
    or task_row.status::text is distinct from p_expected_status
    or exists(select 1 from public.task_checklist_items i where i.task_id=p_task_id)
  then raise exception 'Task changed after checklist template approval'; end if;

  perform public.set_task_checklist_template(p_task_id,p_template_id);
end;
$$;
revoke execute on function public.ai_integration_set_task_checklist_template(uuid,uuid,timestamptz,text) from public, anon;
grant execute on function public.ai_integration_set_task_checklist_template(uuid,uuid,timestamptz,text) to authenticated;

notify pgrst,'reload schema';
