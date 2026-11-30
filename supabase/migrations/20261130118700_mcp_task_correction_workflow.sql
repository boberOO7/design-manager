-- Bind correction edits and transitions to the exact state shown in the approved preview.
insert into private.ai_integration_domain_tools(operation, required_scope, admin_only, mutation_endpoint) values
  ('manage_task_correction','studioflow:write',false,'POST /rpc/ai_integration_manage_task_correction');

create function public.ai_integration_manage_task_correction(p_task_id uuid, p_correction_id uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
  project public.projects;
  task public.tasks;
  correction public.task_corrections;
  stage_settings public.project_task_stage_columns;
  reviewer_ids uuid[];
  latest_round integer;
begin
  select a.* into intent from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.operation='manage_task_correction'
    and a.status='claimed' and a.guarded_write_at is not null
  for update;
  if not found then raise insufficient_privilege using message='An approved task correction action is required'; end if;

  request := intent.payload->'request';
  snapshot := intent.payload#>'{preview,snapshot}';
  if intent.payload->>'kind' is distinct from 'domain'
    or request->>'taskId' is distinct from p_task_id::text
    or request->>'correctionId' is distinct from p_correction_id::text
    or request->>'action' is distinct from p_action
    or p_action not in ('update','submit','complete','resume')
  then raise exception 'The approved task correction request does not match'; end if;

  -- Preserve the canonical project -> task -> correction -> stage lock order.
  select p.* into project from public.projects p
  where p.id=(select t.project_id from public.tasks t where t.id=p_task_id)
    and p.studio_id=intent.studio_id for share;
  if not found then raise exception 'Task correction unavailable'; end if;
  select t.* into task from public.tasks t where t.id=p_task_id and t.project_id=project.id for update;
  if not found then raise exception 'Task correction unavailable'; end if;
  select c.* into correction from public.task_corrections c
  where c.id=p_correction_id and c.task_id=task.id for update;
  if not found then raise exception 'Task correction unavailable'; end if;

  if project.archived_at is not null or project.status='archived'
    or task.status::text is distinct from snapshot->>'taskStatus'
    or task.updated_at is distinct from nullif(snapshot->>'taskUpdatedAt','')::timestamptz
    or task.stage::text is distinct from snapshot->>'taskStage'
    or project.status::text is distinct from snapshot->>'projectStatus'
    or project.archived_at is distinct from nullif(snapshot->>'projectArchivedAt','')::timestamptz
    or task.status<>'completed'
  then raise exception 'The completed task or project changed after approval'; end if;

  if correction.status::text is distinct from snapshot->>'correctionStatus'
    or correction.updated_at is distinct from nullif(snapshot->>'correctionUpdatedAt','')::timestamptz
    or correction.description is distinct from snapshot->>'description'
    or correction.assignee_id::text is distinct from snapshot->>'assigneeId'
    or correction.due_date is distinct from nullif(snapshot->>'dueDate','')::date
    or to_jsonb(correction.reviewer_ids) is distinct from snapshot->'reviewerIds'
  then raise exception 'The task correction changed after approval'; end if;

  select s.* into stage_settings from public.project_task_stage_columns s
  where s.project_id=task.project_id and s.stage=task.stage for share;
  if not found or to_jsonb(stage_settings.enabled_statuses) is distinct from snapshot->'enabledStatuses' then
    raise exception 'The correction workflow settings changed after approval';
  end if;
  select coalesce(max(r.round_number),0) into latest_round from public.task_review_rounds r
  where r.task_id=task.id and r.correction_id=correction.id;
  if latest_round is distinct from (snapshot->>'latestReviewRound')::integer then
    raise exception 'Correction review history changed after approval';
  end if;

  if p_action='update' then
    if jsonb_typeof(request->'reviewerIds') is distinct from 'array' then raise exception 'Choose correction reviewers'; end if;
    select array_agg(reviewers.value::uuid order by reviewers.ordinality)
      into reviewer_ids from jsonb_array_elements_text(request->'reviewerIds') with ordinality as reviewers(value,ordinality);
    if btrim(coalesce(request->>'description','')) is distinct from request->>'description'
      or length(btrim(coalesce(request->>'description',''))) not between 1 and 5000
      or request->>'assigneeId' is null
      or jsonb_typeof(request->'dueDate') not in ('string','null')
      or cardinality(reviewer_ids) not between 1 and 10
      or cardinality(reviewer_ids)<>(select count(distinct id) from unnest(reviewer_ids) id)
    then raise exception 'The approved correction details are invalid'; end if;
    if not coalesce(private.is_studio_admin(project.studio_id),false)
      and (request->>'assigneeId')::uuid is distinct from correction.assignee_id
    then raise exception 'Only administrators can reassign a correction'; end if;
    if not coalesce(private.is_studio_admin(project.studio_id),false)
      and reviewer_ids is distinct from correction.reviewer_ids
    then raise exception 'Only administrators can change correction reviewers'; end if;
    perform public.update_task_correction(p_task_id,'update',p_correction_id,
      request->>'description',(request->>'assigneeId')::uuid,nullif(request->>'dueDate','')::date,reviewer_ids);
  elsif p_action='submit' then
    if correction.status<>'in_progress' then raise exception 'This correction is no longer in progress'; end if;
    perform public.update_task_correction(p_task_id,'submit',p_correction_id);
  else
    if correction.status<>'review' then raise exception 'Resolve the client review before moving this correction'; end if;
    if not ((case when p_action='complete' then 'completed' else 'in_progress' end)=any(stage_settings.enabled_statuses)) then
      raise exception 'Choose a status enabled for this task stage';
    end if;
    perform public.update_task_correction(p_task_id,p_action,p_correction_id);
  end if;
end;
$$;
revoke execute on function public.ai_integration_manage_task_correction(uuid,uuid,text) from public, anon;
grant execute on function public.ai_integration_manage_task_correction(uuid,uuid,text) to authenticated;

notify pgrst,'reload schema';
