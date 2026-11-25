create function private.create_task_review_request_notification(p_round_id uuid) returns void
language sql set search_path = '' as $$
  select private.create_notification(
    'task_review_requested', project.studio_id, review.reviewer_id, auth.uid(),
    'Task ready for your review',
    'Review #' || review.round_number || ': “' || task.title || '” in ' || project.name || ' is waiting for your review.',
    '/projects/' || review.project_id || '?task=' || review.task_id, 'task', review.task_id,
    jsonb_strip_nulls(jsonb_build_object('subject', task.title, 'projectName', project.name,
      'roundId', review.id, 'roundNumber', review.round_number, 'correctionId', review.correction_id))
  )
  from public.task_review_rounds review
  join public.tasks task on task.id = review.task_id
  join public.projects project on project.id = review.project_id
  where review.id = p_round_id;
$$;
revoke all on function private.create_task_review_request_notification(uuid) from public, anon, authenticated;

create or replace function private.notify_task_review_requested() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.completed_at is not null then return new; end if;
  if tg_op = 'UPDATE' and new.reviewer_id is not distinct from old.reviewer_id then return new; end if;

  -- The task's BEFORE UPDATE guard inserts this round while the task is still
  -- In progress. The task statement trigger delivers those requests together.
  if tg_op = 'INSERT' and new.correction_id is null and exists (
    select 1 from public.tasks where id = new.task_id and status = 'in_progress'
  ) then return new; end if;

  perform private.create_task_review_request_notification(new.id);
  return new;
end;
$$;

create function private.notify_task_review_submissions() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  submission record;
begin
  for submission in
    select new_task.project_id, new_task.stage, review.reviewer_id, project.studio_id, project.name,
      count(*) as task_count, (array_agg(review.id))[1] as round_id
    from new_tasks new_task
    join old_tasks old_task on old_task.id = new_task.id
    join public.task_review_rounds review on review.task_id = new_task.id
      and review.completed_at is null and review.correction_id is null
    join public.projects project on project.id = new_task.project_id
    where old_task.status = 'in_progress' and new_task.status = 'internal_review' and new_task.requires_review
    group by new_task.project_id, new_task.stage, review.reviewer_id, project.studio_id, project.name
  loop
    if submission.task_count = 1 then
      perform private.create_task_review_request_notification(submission.round_id);
    else
      perform private.create_notification(
        'task_review_requested', submission.studio_id, submission.reviewer_id, auth.uid(),
        'Tasks ready for your review',
        submission.task_count || ' tasks in ' || submission.name || ' are waiting for your review.',
        '/my-tasks?view=review&reviewGroup=' || submission.project_id || ':' || submission.stage,
        'project', submission.project_id,
        jsonb_build_object('projectName', submission.name, 'taskCount', submission.task_count)
      );
    end if;
  end loop;
  return null;
end;
$$;
revoke all on function private.notify_task_review_submissions() from public, anon, authenticated;

create trigger notify_task_review_submissions_after_update
after update on public.tasks
referencing old table as old_tasks new table as new_tasks
for each statement execute function private.notify_task_review_submissions();
