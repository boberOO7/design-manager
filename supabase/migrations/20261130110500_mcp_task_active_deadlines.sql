-- Filter current task deadlines before pagination. Rank the same milestones as
-- private.record_task_deadline_completion and getActiveTaskDeadline in the app.
create view public.task_active_deadlines with (security_invoker = true) as
select t.id, t.project_id, t.title, t.status, t.priority, t.stage, t.assignee_id,
  t.completed_at, t.created_at, t.due_date as stored_due_date,
  project.studio_id as project_studio_id,
  (project.archived_at is not null or project.status = 'archived') as project_is_archived,
  pending.due_date as active_due_date, pending.target_status as active_target_status,
  coalesce(schedule.is_blocked, false) as is_blocked,
  coalesce(schedule.is_paused, false) as is_paused
from public.tasks t
join public.projects project on project.id = t.project_id
left join public.task_schedules schedule on schedule.task_id = t.id
left join lateral (
  select d.due_date, d.target_status
  from public.task_deadlines d
  join (values ('internal_review', 2), ('review', 3), ('completed', 4)) as milestone(status, rank)
    on milestone.status = d.target_status
  where d.task_id = t.id
    and t.status not in ('completed', 'cancelled')
    and milestone.rank > case t.status when 'todo' then 0 when 'in_progress' then 1 when 'internal_review' then 2 when 'review' then 3 else -1 end
    and not exists (
      select 1 from public.task_deadline_completions c
      where c.task_id = d.task_id and c.target_status = d.target_status and c.voided_at is null
    )
  order by milestone.rank
  limit 1
) pending on true;

revoke all on public.task_active_deadlines from public, anon, authenticated;
grant select on public.task_active_deadlines to authenticated;
