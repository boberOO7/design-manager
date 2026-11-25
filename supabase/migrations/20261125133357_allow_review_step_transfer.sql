CREATE OR REPLACE FUNCTION public.update_task_review(p_task_id uuid, p_action text, p_reviewer_id uuid DEFAULT NULL::uuid, p_requires_review boolean DEFAULT NULL::boolean, p_round_id uuid DEFAULT NULL::uuid, p_comment text DEFAULT NULL::text, p_reviewer_ids uuid[] DEFAULT NULL::uuid[], p_expected_reviewer_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  task public.tasks%rowtype;
  project public.projects%rowtype;
  round public.task_review_rounds%rowtype;
  actor uuid := auth.uid();
  is_admin boolean;
  configuring boolean := p_action = 'configure';
  enabled text[];
  next_status text;
  current_ids uuid[];
  round_ids uuid[];
  requested_ids uuid[];
  requested_id uuid;
  next_reviewer_id uuid;
  approved_ids uuid[];
  correction public.task_corrections%rowtype;
begin
  if actor is null or (select count(*) from public.studio_members sm join public.profiles p on p.id = sm.user_id
      where sm.user_id = actor and sm.is_active and p.is_active) <> 1 then
    raise exception 'An active studio membership is required';
  end if;
  -- Main task edits carry the same expected round/reviewer as direct reassignment.
  if p_action='configure' and p_round_id is not null then p_action:='reassign'; end if;
  -- Match timer/save lock order before acquiring task/round locks.
  if p_action in ('approved','rework','reassign','transfer') then
    perform 1 from public.projects p join public.tasks t on t.project_id=p.id where t.id=p_task_id for share of p;
    perform private.review_timer_lock(locked.reviewer_id) from (
      select rr.reviewer_id from public.task_review_round_reviewers rr where rr.round_id=p_round_id
      union select unnest(p_reviewer_ids) where p_action='reassign'
      union select p_reviewer_id where p_action='transfer' and p_reviewer_id is not null
      union select p_expected_reviewer_id where p_action='transfer' and p_expected_reviewer_id is not null
    ) locked order by locked.reviewer_id;
  end if;
  select * into task from public.tasks where id = p_task_id for update;
  if not found or not coalesce(private.can_access_project(task.project_id), false) then raise exception 'Task not found or unavailable'; end if;
  select * into project from public.projects where id = task.project_id for share;
  select c.* into correction from public.task_corrections c join public.task_review_rounds r on r.correction_id=c.id where r.id=p_round_id and r.task_id=task.id;
  if project.archived_at is not null or project.status = 'archived'
    or (correction.id is null and project.status = 'completed' and private.is_project_progress_stage(task.project_id, task.stage)) then raise exception 'This project task is read-only'; end if;
  is_admin := coalesce(private.is_studio_admin(project.studio_id), false);
  select enabled_statuses into enabled from public.project_task_stage_columns
    where project_id = task.project_id and stage = task.stage for share;
  if p_action in ('configure','reassign') then
    if not is_admin then raise exception 'Only studio administrators can configure task review'; end if;
    if p_reviewer_ids is null and p_requires_review is null then raise exception 'Choose task reviewers'; end if;
    requested_ids := coalesce(p_reviewer_ids, case when p_requires_review then array[p_reviewer_id] else '{}'::uuid[] end);
    if cardinality(requested_ids) <> (select count(distinct reviewer_id) from unnest(requested_ids) as reviewer_id) then
      raise exception 'Task reviewers must be unique and non-null';
    end if;
    if correction.id is not null then current_ids:=correction.reviewer_ids;
    else select coalesce(array_agg(reviewer_id order by position), '{}'::uuid[]) into current_ids from public.task_reviewers where task_id = task.id; end if;
    if p_action='reassign' then
      select * into round from public.task_review_rounds
        where task_id=task.id and id=p_round_id and completed_at is null for update;
      if not found or (correction.id is null and task.status<>'internal_review') or (correction.id is not null and correction.status<>'internal_review') then raise exception 'This review is no longer active'; end if;
      if p_expected_reviewer_id is distinct from round.reviewer_id then raise exception 'This review step is no longer active'; end if;
      -- Main form saves can repeat the configured sequence after a one-round transfer.
      if configuring and requested_ids = current_ids then return; end if;
      select coalesce(array_agg(reviewer_id order by position) filter (where approved_at is not null),'{}'::uuid[]),
        array_agg(reviewer_id order by position) into approved_ids, round_ids
        from public.task_review_round_reviewers where round_id=round.id;
      if cardinality(requested_ids)<=cardinality(approved_ids)
        or requested_ids[1:cardinality(approved_ids)] is distinct from approved_ids then
        raise exception 'Preserve approved reviewers and at least one pending reviewer';
      end if;
    elsif exists (select 1 from public.task_review_rounds where task_id = task.id and completed_at is null) then
      if requested_ids=current_ids then return; end if;
      raise exception 'Change the active reviewer sequence from the review section';
    end if;
    if requested_ids=current_ids and (p_action <> 'reassign' or requested_ids = round_ids) then return; end if;
    foreach requested_id in array requested_ids loop
      if p_action='reassign' and requested_id=any(approved_ids) then continue; end if;
      if not exists (
        select 1 from public.studio_members sm join public.profiles p on p.id = sm.user_id
        where sm.studio_id = project.studio_id and sm.user_id = requested_id and sm.is_active and p.is_active
          and (sm.system_role = 'admin' or private.is_active_project_task_assignee(task.project_id, requested_id))
      ) then raise exception 'Choose active reviewers with access to this project'; end if;
    end loop;
    if p_action='reassign' then
      -- Reviewer change fires the existing timer checkpoint before removing pending assignments.
      next_reviewer_id := requested_ids[cardinality(approved_ids)+1];
      update public.task_review_rounds set reviewer_id=next_reviewer_id where id=round.id;
      delete from public.task_review_round_reviewers where round_id=round.id and approved_at is null;
      insert into public.task_review_round_reviewers(round_id,reviewer_id,position)
        select round.id,reviewer_id,(ordinality-1)::integer
        from unnest(requested_ids) with ordinality reviewers(reviewer_id,ordinality)
        where ordinality>cardinality(approved_ids);
      perform private.record_project_activity(project.studio_id,task.project_id,'task_updated','task',task.id,
        jsonb_build_object('review_round_id',round.id,'review_action','reassigned',
          'reviewer_ids',jsonb_build_object('from',round_ids,'to',requested_ids)));
    end if;
    if correction.id is not null then
      update public.task_corrections set reviewer_ids=requested_ids,updated_at=clock_timestamp() where id=correction.id;
    else
    delete from public.task_reviewers where task_id = task.id;
    insert into public.task_reviewers(task_id, reviewer_id, position)
    select task.id, reviewer_id, (ordinality - 1)::integer from unnest(requested_ids) with ordinality as reviewers(reviewer_id, ordinality);
    update public.tasks set requires_review = cardinality(requested_ids) > 0, reviewer_id = requested_ids[1] where id = task.id;
    end if;
  elsif p_action = 'submit' then
    if not coalesce(private.can_update_project_task_status(task.project_id, task.assignee_id, task.stage), false) then
      raise exception 'Only the assignee or studio administrator can submit this task';
    end if;
    if not task.requires_review or task.status <> 'in_progress' then raise exception 'Submit a review from In progress'; end if;
    update public.tasks set status = 'internal_review' where id = task.id;
  elsif p_action in ('approved', 'rework', 'transfer') then
    select * into round from public.task_review_rounds where task_id = task.id and id = p_round_id and completed_at is null for update;
    if not found or (correction.id is null and task.status <> 'internal_review') or (correction.id is not null and correction.status<>'internal_review') then raise exception 'This review is no longer active'; end if;
    if (p_action = 'transfer' or p_expected_reviewer_id is not null or (select count(*) from public.task_review_round_reviewers where round_id = round.id) > 1)
      and p_expected_reviewer_id is distinct from round.reviewer_id then raise exception 'This review step is no longer active'; end if;
    if p_action = 'transfer' then
      if actor <> round.reviewer_id and actor is distinct from p_reviewer_id then
        raise exception 'Only the current reviewer can transfer this review to someone else';
      end if;
      if not exists (
        select 1 from public.studio_members sm join public.profiles p on p.id = sm.user_id
        where sm.studio_id = project.studio_id and sm.user_id = p_reviewer_id and sm.is_active and p.is_active
          and (sm.system_role = 'admin' or private.is_active_project_task_assignee(task.project_id, p_reviewer_id))
      ) then raise exception 'Choose an active reviewer with access to this project'; end if;
      if exists (select 1 from public.task_review_round_reviewers where round_id = round.id and reviewer_id = p_reviewer_id) then
        raise exception 'This reviewer already has a step in this review';
      end if;

      -- Updating the round checkpoints the outgoing timer and notifies the incoming reviewer.
      update public.task_review_rounds set reviewer_id = p_reviewer_id where id = round.id;
      update public.task_review_round_reviewers set reviewer_id = p_reviewer_id
        where round_id = round.id and reviewer_id = round.reviewer_id and approved_at is null;
      if not found then raise exception 'This review step is no longer active'; end if;
      perform private.record_project_activity(project.studio_id,task.project_id,'task_updated','task',task.id,
        jsonb_build_object('review_round_id',round.id,'review_action','reassigned',
          'reviewer_id',jsonb_build_object('from',round.reviewer_id,'to',p_reviewer_id)));
      return;
    end if;
    if not is_admin and round.reviewer_id <> actor then raise exception 'Only the current reviewer or studio administrator can resolve this review'; end if;
    if p_action = 'rework' and coalesce(length(btrim(p_comment)), 0) = 0 then raise exception 'Describe what needs to be fixed'; end if;
    if p_action = 'approved' then
      update public.task_review_round_reviewers set approved_at = clock_timestamp()
      where round_id = round.id and reviewer_id = round.reviewer_id and approved_at is null;
      if not found then raise exception 'This review step is no longer active'; end if;
      select reviewer_id into next_reviewer_id from public.task_review_round_reviewers
      where round_id = round.id and approved_at is null order by position limit 1;
      if next_reviewer_id is not null then
        update public.task_review_rounds set reviewer_id = next_reviewer_id where id = round.id;
        return;
      end if;
    end if;
    next_status := case when p_action = 'rework' then 'in_progress' when 'review' = any(enabled) then 'review' when 'completed' = any(enabled) then 'completed' end;
    if next_status is null then raise exception 'Enable a workflow status after Internal review'; end if;
    update public.task_review_rounds set result = p_action, completed_at = clock_timestamp(),
      rework_comment = case when p_action = 'rework' then btrim(p_comment) else null end where id = round.id;
    if correction.id is not null then
      update public.task_corrections set status=case when next_status='completed' then 'closed' else next_status end,
        closed_at=case when next_status='completed' then clock_timestamp() else null end,updated_at=clock_timestamp() where id=correction.id;
    else
      update public.tasks set status = next_status where id = task.id;
    end if;
  else raise exception 'Choose a valid review action';
  end if;
end;$function$;
