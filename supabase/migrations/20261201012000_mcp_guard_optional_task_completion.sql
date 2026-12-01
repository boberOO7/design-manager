-- An open task has no completion date. The native task edit must omit the
-- field for the canonical writer while still binding any supplied date.
create or replace function public.ai_integration_update_task_details(
  p_task_id uuid,
  p_task jsonb,
  p_collaborator_ids uuid[],
  p_deadlines jsonb,
  p_expected_updated_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  task public.tasks%rowtype;
  target_studio uuid;
  requested_collaborators uuid[];
begin
  if action_id is null then
    raise insufficient_privilege using message='Approved StudioFlow action required';
  end if;

  select a.* into intent
  from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.operation='edit_task'
    and a.status='claimed' and a.guarded_write_at is not null
  for update;
  if not found then
    raise insufficient_privilege using message='Approved StudioFlow task edit required';
  end if;

  request := intent.payload->'request';
  if request->>'taskId' is distinct from p_task_id::text
    or p_task->>'title' is distinct from request->>'title'
    or p_task->'description' is distinct from coalesce(request->'description','null'::jsonb)
    or p_task->'assignee_id' is distinct from request->'assignee_id'
    or p_task->>'priority' is distinct from request->>'priority'
    or p_task->'completed_area_m2' is distinct from coalesce(request->'completed_area_m2','null'::jsonb)
    or p_task->'progress_weight' is distinct from request->'progress_weight'
    or p_task->>'stage' is distinct from request->>'stage'
    or coalesce(p_task->'completed_at','null'::jsonb) is distinct from coalesce(request->'completed_at','null'::jsonb)
    or p_task->'reviewer_ids' is distinct from request->'reviewer_ids'
    or p_task->'review_round_id' is distinct from request->'review_round_id'
    or p_task->'review_reviewer_id' is distinct from request->'review_reviewer_id'
    or coalesce(p_deadlines,'[]'::jsonb) is distinct from coalesce(request->'deadlines','[]'::jsonb)
  then
    raise insufficient_privilege using message='Task details differ from the approved action';
  end if;

  select coalesce(array_agg(value::uuid order by ordinality), '{}'::uuid[])
  into requested_collaborators
  from jsonb_array_elements_text(coalesce(request->'collaborator_ids','[]'::jsonb))
    with ordinality as collaborators(value,ordinality);
  if p_collaborator_ids is distinct from requested_collaborators then
    raise insufficient_privilege using message='Task collaborators differ from the approved action';
  end if;

  perform 1
  from public.projects p join public.tasks t on t.project_id=p.id
  where t.id=p_task_id and p.studio_id=intent.studio_id
  for share of p;
  select t.* into task
  from public.tasks t join public.projects p on p.id=t.project_id
  where t.id=p_task_id and p.studio_id=intent.studio_id
  for update of t;
  if not found or task.updated_at is distinct from p_expected_updated_at then
    raise exception 'Task changed after its edit was approved';
  end if;

  select p.studio_id into target_studio from public.projects p where p.id=task.project_id;
  if target_studio is distinct from intent.studio_id
    or not coalesce(private.is_studio_admin(intent.studio_id),false)
  then
    raise insufficient_privilege using message='Only an active studio administrator can edit task details';
  end if;

  perform public.update_task_details_with_collaborators(
    p_task_id,p_task,p_collaborator_ids,p_deadlines
  );
end;
$$;

