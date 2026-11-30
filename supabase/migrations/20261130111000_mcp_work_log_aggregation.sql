create or replace function public.get_work_log_aggregation(
  p_studio_id uuid,
  p_start date,
  p_end date,
  p_group_by text,
  p_user_id uuid default null,
  p_project_id uuid default null,
  p_task_id uuid default null,
  p_limit integer default 25,
  p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  result jsonb;
begin
  if p_studio_id is null or p_start is null or p_end is null or p_start > p_end
    or p_end - p_start > 90 then
    raise exception 'work_log_range_invalid' using errcode = '22023';
  end if;
  if p_group_by is null or p_group_by not in ('employee', 'project', 'task') then
    raise exception 'work_log_group_invalid' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 50 or p_offset is null or p_offset < 0 or p_offset > 5000 then
    raise exception 'work_log_page_invalid' using errcode = '22023';
  end if;
  if not (select private.is_studio_member(p_studio_id)) then
    return jsonb_build_object('total', 0, 'items', '[]'::jsonb);
  end if;
  if p_user_id is not null and p_user_id <> (select auth.uid())
    and not (select private.is_studio_admin(p_studio_id)) then
    return jsonb_build_object('total', 0, 'items', '[]'::jsonb);
  end if;

  with eligible as materialized (
    select w.user_id, w.activity_kind, w.internal_activity_type, w.task_id,
      t.project_id, t.title as task_title, p.name as project_name,
      profile.full_name, w.minutes
    from public.work_log_entries as w
    left join public.tasks as t on t.id = w.task_id
    left join public.projects as p on p.id = t.project_id
    left join public.profiles as profile on profile.id = w.user_id
    where w.studio_id = p_studio_id
      and w.work_date between p_start and p_end
      and (p_user_id is null or w.user_id = p_user_id)
      and (p_project_id is null or exists (
        select 1 from public.projects as visible_project
        where visible_project.id = p_project_id and visible_project.id = t.project_id
      ))
      and (p_task_id is null or exists (
        select 1 from public.tasks as visible_task
        where visible_task.id = p_task_id and visible_task.id = w.task_id
      ))
  ), grouped as materialized (
    select user_id as group_id, coalesce(full_name, '') as label,
      user_id, null::uuid as project_id, null::uuid as task_id,
      null::text as activity_kind, null::text as internal_activity_type,
      count(*)::bigint as entry_count, sum(minutes)::bigint as minutes
    from eligible
    where p_group_by = 'employee'
    group by user_id, full_name
    union all
    select project_id as group_id, coalesce(project_name, 'Unlinked activity') as label,
      null::uuid as user_id, project_id, null::uuid as task_id,
      null::text as activity_kind, null::text as internal_activity_type,
      count(*)::bigint as entry_count, sum(minutes)::bigint as minutes
    from eligible
    where p_group_by = 'project'
    group by project_id, project_name
    union all
    select task_id as group_id,
      coalesce(task_title, internal_activity_type, activity_kind) as label,
      null::uuid as user_id, project_id, task_id, activity_kind, internal_activity_type,
      count(*)::bigint as entry_count, sum(minutes)::bigint as minutes
    from eligible
    where p_group_by = 'task'
    group by project_id, task_id, task_title, activity_kind, internal_activity_type
  ), page as (
    select grouped.*, count(*) over ()::bigint as total_groups
    from grouped
    order by minutes desc, label, group_id nulls last, activity_kind nulls last, internal_activity_type nulls last
    limit p_limit offset p_offset
  )
  select jsonb_build_object(
    'total', coalesce((select count(*) from grouped), 0),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'group_id', page.group_id,
        'label', page.label,
        'user_id', page.user_id,
        'project_id', page.project_id,
        'task_id', page.task_id,
        'activity_kind', page.activity_kind,
        'internal_activity_type', page.internal_activity_type,
        'entry_count', page.entry_count,
        'minutes', page.minutes
      ) order by page.minutes desc, page.label, page.group_id nulls last,
        page.activity_kind nulls last, page.internal_activity_type nulls last)
      from page
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function public.get_work_log_aggregation(uuid, date, date, text, uuid, uuid, uuid, integer, integer) from public, anon;
grant execute on function public.get_work_log_aggregation(uuid, date, date, text, uuid, uuid, uuid, integer, integer) to authenticated;
