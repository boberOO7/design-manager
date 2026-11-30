create function public.ai_integration_update_task_details(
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
    or p_task->'completed_at' is distinct from coalesce(request->'completed_at','null'::jsonb)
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

revoke all on function public.ai_integration_update_task_details(uuid,jsonb,uuid[],jsonb,timestamptz)
  from public,anon;
grant execute on function public.ai_integration_update_task_details(uuid,jsonb,uuid[],jsonb,timestamptz)
  to authenticated;

create function public.ai_integration_create_project_from_template(
  p_project jsonb,
  p_stage_assignees jsonb,
  p_template_id uuid default null,
  p_expected_template_updated_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  project_input jsonb;
  expected_project jsonb;
  expected_assignees jsonb;
  template_updated_at timestamptz;
  template_project_type text;
begin
  if action_id is null then
    raise insufficient_privilege using message='Approved StudioFlow action required';
  end if;

  select a.* into intent
  from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.operation='create_project_from_template'
    and a.status='claimed' and a.guarded_write_at is not null
  for update;
  if not found then
    raise insufficient_privilege using message='Approved StudioFlow project creation required';
  end if;

  request := intent.payload->'request';
  project_input := request->'project';
  expected_project := jsonb_build_object(
    'studio_id',intent.studio_id,
    'name',project_input->'name',
    'project_type',project_input->'project_type',
    'project_type_custom',case when project_input->>'project_type'='other' then coalesce(project_input->'project_type_custom','null'::jsonb) else 'null'::jsonb end,
    'country_code',project_input->'country_code',
    'city',coalesce(nullif(btrim(project_input->>'city'),''),'null')::jsonb,
    'city_geonames_id',coalesce(project_input->'city_geonames_id','null'::jsonb),
    'site_address',coalesce(nullif(btrim(project_input->>'site_address'),''),'null')::jsonb,
    'client_name',coalesce(nullif(btrim(project_input->>'client_name'),''),'null')::jsonb,
    'description',coalesce(nullif(btrim(project_input->>'description'),''),'null')::jsonb,
    'total_area_m2',project_input->'total_area_m2',
    'priority',project_input->'priority',
    'start_date',coalesce(project_input->'start_date','null'::jsonb),
    'due_date',coalesce(project_input->'due_date','null'::jsonb),
    'directions',coalesce(request->'directions','[]'::jsonb)
  );
  select coalesce(jsonb_agg(jsonb_build_object(
      'stage',assignment->'stage', 'assignee_id',assignment->'assigneeId'
    ) order by ordinality),'[]'::jsonb)
  into expected_assignees
  from jsonb_array_elements(coalesce(request->'stageAssignees','[]'::jsonb)) with ordinality as rows(assignment,ordinality);

  if p_project is distinct from expected_project
    or p_stage_assignees is distinct from expected_assignees
    or p_template_id is distinct from nullif(request->>'templateId','')::uuid
    or p_expected_template_updated_at is distinct from nullif(intent.payload#>>'{preview,snapshot,templateUpdatedAt}','')::timestamptz
    or not coalesce(private.is_studio_admin(intent.studio_id),false)
  then
    raise insufficient_privilege using message='Project creation differs from the approved action';
  end if;

  if p_template_id is not null then
    select t.updated_at,t.project_type into template_updated_at,template_project_type
    from public.project_templates t
    where t.id=p_template_id and t.studio_id=intent.studio_id and t.is_active
    for share;
    if not found or template_updated_at is distinct from p_expected_template_updated_at
      or template_project_type is distinct from project_input->>'project_type'
    then
      raise exception 'Project template changed after approval';
    end if;
  elsif p_expected_template_updated_at is not null then
    raise insufficient_privilege using message='Unexpected project template version';
  end if;

  return public.create_project_from_template(p_project,p_stage_assignees,p_template_id);
end;
$$;

revoke all on function public.ai_integration_create_project_from_template(jsonb,jsonb,uuid,timestamptz)
  from public,anon;
grant execute on function public.ai_integration_create_project_from_template(jsonb,jsonb,uuid,timestamptz)
  to authenticated;
