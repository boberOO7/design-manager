-- Approve or return an active review only when no timer checkpoint side effect is pending.
insert into private.ai_integration_read_endpoints(path,required_scope,admin_only) values
  ('/review_timer_members','studioflow:read',false),
  ('/task_review_round_reviewers','studioflow:read',false);
insert into private.ai_integration_domain_tools(operation, required_scope, admin_only, mutation_endpoint) values
  ('resolve_task_review','studioflow:write',false,'POST /rpc/ai_integration_resolve_task_review');

create function public.ai_integration_resolve_task_review(
  p_task_id uuid, p_round_id uuid, p_action text, p_expected_reviewer_id uuid, p_comment text default null
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
  project public.projects;
  task public.tasks;
  correction public.task_corrections;
  round public.task_review_rounds;
  stage_settings public.project_task_stage_columns;
  timer_reviewer_ids uuid[];
  reviewer_ids uuid[];
  approved_reviewer_ids uuid[];
  pending_reviewer_ids uuid[];
  next_reviewer_id uuid;
  workflow_next_status text;
  next_task_status text;
  next_correction_status text;
  active_timer boolean;
begin
  select a.* into intent from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.operation='resolve_task_review'
    and a.status='claimed' and a.guarded_write_at is not null
  for update;
  if not found then raise insufficient_privilege using message='An approved task review decision is required'; end if;
  request := intent.payload->'request';
  snapshot := intent.payload#>'{preview,snapshot}';
  if intent.payload->>'kind' is distinct from 'domain'
    or request->>'taskId' is distinct from p_task_id::text
    or request->>'roundId' is distinct from p_round_id::text
    or request->>'action' is distinct from p_action
    or p_action not in ('approved','rework')
    or p_expected_reviewer_id::text is distinct from snapshot->>'roundReviewerId'
    or (p_action='approved' and (request ? 'comment' or p_comment is not null or snapshot->>'comment' is not null))
    or (p_action='rework' and (request->>'comment' is distinct from p_comment or snapshot->>'comment' is distinct from p_comment))
  then raise exception 'The approved task review request does not match'; end if;

  -- Match update_task_review: project lock, sorted reviewer timer locks, then task and stage/round locks.
  perform 1 from public.projects p join public.tasks t on t.project_id=p.id
  where t.id=p_task_id and p.studio_id=intent.studio_id for share of p;
  if not found then raise exception 'Task review unavailable'; end if;
  select array_agg(reviewer_id order by reviewer_id) into timer_reviewer_ids
    from public.task_review_round_reviewers where round_id=p_round_id;
  if coalesce(cardinality(timer_reviewer_ids),0)=0 then
    raise exception 'The approved reviewer sequence changed';
  end if;
  perform private.review_timer_lock(locked.reviewer_id)
    from unnest(timer_reviewer_ids) as locked(reviewer_id) order by locked.reviewer_id;

  select t.* into task from public.tasks t where t.id=p_task_id for update;
  if not found or not coalesce(private.can_access_project(task.project_id),false) then raise exception 'Task review unavailable'; end if;
  select p.* into project from public.projects p where p.id=task.project_id for share;
  select c.* into correction from public.task_corrections c
    join public.task_review_rounds r on r.correction_id=c.id where r.id=p_round_id and r.task_id=task.id;
  if project.archived_at is not null or project.status='archived'
    or (correction.id is null and project.status='completed' and private.is_project_progress_stage(task.project_id,task.stage))
    or task.status::text is distinct from snapshot->>'taskStatus'
    or task.updated_at is distinct from nullif(snapshot->>'taskUpdatedAt','')::timestamptz
    or task.stage::text is distinct from snapshot->>'taskStage'
    or project.status::text is distinct from snapshot->>'projectStatus'
    or project.archived_at is distinct from nullif(snapshot->>'projectArchivedAt','')::timestamptz
    or (correction.id is null and task.status<>'internal_review')
    or (correction.id is not null and (task.status<>'completed' or correction.status<>'internal_review'))
  then raise exception 'The task or project changed after approval'; end if;
  select s.* into stage_settings from public.project_task_stage_columns s
  where s.project_id=task.project_id and s.stage=task.stage for share;
  if not found or stage_settings.kind::text is distinct from snapshot->>'stageKind'
    or stage_settings.deleted_at is distinct from nullif(snapshot->>'stageDeletedAt','')::timestamptz
    or to_jsonb(stage_settings.enabled_statuses) is distinct from snapshot->'enabledStatuses'
  then raise exception 'The task review workflow settings changed after approval'; end if;

  select r.* into round from public.task_review_rounds r
  where r.id=p_round_id and r.task_id=task.id for update;
  if not found or round.completed_at is not null or round.result is not null
    or round.reviewer_id is distinct from p_expected_reviewer_id
    or round.reviewer_id::text is distinct from snapshot->>'roundReviewerId'
    or round.round_number is distinct from (snapshot->>'roundNumber')::integer
    or round.submitted_at is distinct from nullif(snapshot->>'roundSubmittedAt','')::timestamptz
    or round.correction_id is distinct from nullif(snapshot->>'correctionId','')::uuid
  then raise exception 'This review round changed after approval'; end if;

  select array_agg(rr.reviewer_id order by rr.position),
    array_agg(rr.reviewer_id order by rr.position) filter (where rr.approved_at is not null),
    array_agg(rr.reviewer_id order by rr.position) filter (where rr.approved_at is null)
    into reviewer_ids,approved_reviewer_ids,pending_reviewer_ids
    from public.task_review_round_reviewers rr where rr.round_id=round.id;
  if coalesce(to_jsonb(reviewer_ids),'[]'::jsonb) is distinct from snapshot->'reviewerIds'
    or coalesce(to_jsonb(approved_reviewer_ids),'[]'::jsonb) is distinct from snapshot->'approvedReviewerIds'
    or coalesce(to_jsonb(pending_reviewer_ids),'[]'::jsonb) is distinct from snapshot->'pendingReviewerIds'
    or pending_reviewer_ids[1] is distinct from round.reviewer_id
  then raise exception 'The approved review step or reviewer sequence changed'; end if;

  if correction.id is null then
    if snapshot->>'correctionId' is not null or snapshot->>'correctionStatus' is not null then
      raise exception 'The approved correction link changed';
    end if;
  elsif correction.task_id is distinct from task.id
    or correction.status::text is distinct from snapshot->>'correctionStatus'
    or correction.updated_at is distinct from nullif(snapshot->>'correctionUpdatedAt','')::timestamptz
    or correction.status<>'internal_review'
  then raise exception 'The correction changed after approval'; end if;

  select exists(
    select 1 from public.review_timer_sessions s
    join public.review_timer_members m on m.session_id=s.id
    where s.studio_id=project.studio_id and s.user_id=round.reviewer_id and s.state='active'
      and m.round_id=round.id and m.finished_at is null
  ) into active_timer;
  if active_timer or snapshot->>'timerClear' is distinct from 'true' then
    raise exception 'Resolve this review in StudioFlow while its timer is active';
  end if;

  if p_action='approved' then
    next_reviewer_id := pending_reviewer_ids[2];
    if next_reviewer_id is not null then
      next_task_status:=case when correction.id is null then 'internal_review' else task.status::text end;
      next_correction_status:=case when correction.id is null then null else 'internal_review' end;
    else
      workflow_next_status:=case when 'review'=any(stage_settings.enabled_statuses) then 'review'
        when 'completed'=any(stage_settings.enabled_statuses) then 'completed' end;
      if workflow_next_status is null then raise exception 'Enable a workflow status after Internal review'; end if;
      next_task_status:=case when correction.id is null then workflow_next_status else task.status::text end;
      next_correction_status:=case when correction.id is null then null
        when workflow_next_status='completed' then 'closed' else workflow_next_status end;
    end if;
  else
    if coalesce(length(btrim(p_comment)),0)=0 or length(btrim(p_comment))>5000 then
      raise exception 'Describe what needs to be fixed';
    end if;
    next_task_status:=case when correction.id is null then 'in_progress' else task.status::text end;
    next_correction_status:=case when correction.id is null then null else 'in_progress' end;
  end if;
  if next_task_status is distinct from snapshot->>'nextTaskStatus'
    or next_correction_status is distinct from snapshot->>'nextCorrectionStatus'
  then raise exception 'The approved review outcome no longer matches workflow settings'; end if;

  perform public.update_task_review(
    p_task_id=>p_task_id,
    p_action=>p_action,
    p_round_id=>p_round_id,
    p_comment=>p_comment,
    p_expected_reviewer_id=>p_expected_reviewer_id
  );
end;
$$;
revoke execute on function public.ai_integration_resolve_task_review(uuid,uuid,text,uuid,text) from public, anon;
grant execute on function public.ai_integration_resolve_task_review(uuid,uuid,text,uuid,text) to authenticated;

notify pgrst,'reload schema';
