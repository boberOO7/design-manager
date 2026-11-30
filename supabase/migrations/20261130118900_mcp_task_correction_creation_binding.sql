-- Bind the assignee and reviewer defaults before starting a separate correction cycle.
create function public.ai_integration_create_task_correction()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  intent public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
  task public.tasks;
  project public.projects;
  assignee_id uuid;
  active_reviewers uuid[];
  requested_reviewers uuid[];
  approved_reviewers uuid[];
begin
  select a.* into intent from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id()
    and a.user_id=(select auth.uid()) and a.operation='create_task_correction'
    and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not private.ai_integration_lock_write_context(intent.grant_id,intent.user_id,intent.studio_id,intent.operation) then
    raise insufficient_privilege using message='Approved task correction creation required';
  end if;
  request:=intent.payload->'request';
  snapshot:=intent.payload#>'{preview,snapshot}';

  select p.* into project from public.projects p join public.tasks t on t.project_id=p.id
  where t.id=(request->>'taskId')::uuid and p.studio_id=intent.studio_id for share of p;
  if not found or project.status::text is distinct from snapshot->>'projectStatus'
    or project.archived_at is not null or project.status='archived' then
    raise exception 'Correction project changed after approval';
  end if;
  select t.* into task from public.tasks t
  where t.id=(request->>'taskId')::uuid and t.project_id=project.id for update;
  if not found or task.status<>'completed' or task.status::text is distinct from snapshot->>'taskStatus'
    or task.updated_at is distinct from (snapshot->>'taskUpdatedAt')::timestamptz then
    raise exception 'Completed task changed after approval';
  end if;

  perform r.reviewer_id from public.task_reviewers r
  where r.task_id=task.id order by r.position for share;
  select coalesce(array_agg(r.reviewer_id order by r.position),'{}'::uuid[]) into active_reviewers
  from public.task_reviewers r where r.task_id=task.id;
  select coalesce(array_agg(value::uuid order by ordinality),'{}'::uuid[]) into requested_reviewers
  from jsonb_array_elements_text(request->'reviewerIds') with ordinality;
  select coalesce(array_agg(value::uuid order by ordinality),'{}'::uuid[]) into approved_reviewers
  from jsonb_array_elements_text(snapshot->'reviewerIds') with ordinality;
  assignee_id:=coalesce((request->>'assigneeId')::uuid, task.assignee_id, intent.user_id);
  if assignee_id is distinct from (snapshot->>'assigneeId')::uuid
    or (case when cardinality(requested_reviewers)>0 then requested_reviewers else active_reviewers end)
       is distinct from approved_reviewers then
    raise exception 'Correction assignment or reviewer sequence changed after approval';
  end if;

  return public.update_task_correction(
    p_task_id=>task.id, p_action=>'create', p_description=>request->>'description',
    p_assignee_id=>assignee_id, p_due_date=>(request->>'dueDate')::date, p_reviewer_ids=>approved_reviewers
  );
end;
$$;
revoke all on function public.ai_integration_create_task_correction() from public,anon,authenticated,service_role;
grant execute on function public.ai_integration_create_task_correction() to authenticated;

update private.ai_integration_domain_tools
set mutation_endpoint='POST /rpc/ai_integration_create_task_correction' where operation='create_task_correction';

notify pgrst,'reload schema';
