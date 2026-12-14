-- Overlapping dashboard, project list and personal-task refreshes lock stage
-- rows until transaction end. Visit projects in the same order in every call.
CREATE OR REPLACE FUNCTION public.refresh_project_task_schedules(p_project_ids uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare scheduled_project uuid; scheduled_stage text;
begin
  for scheduled_project in select distinct id from unnest(p_project_ids) as projects(id) order by id loop
    if not coalesce(private.can_access_project(scheduled_project),false) then
      raise exception 'Project schedule is not accessible';
    end if;
    for scheduled_stage in
      select distinct schedule.stage
      from public.task_schedules schedule
      join public.projects project on project.id=schedule.project_id
      where schedule.project_id=scheduled_project
        and project.archived_at is null and project.status <> 'archived'
        and (project.status <> 'completed' or not private.is_project_progress_stage(schedule.project_id, schedule.stage))
      order by schedule.stage
    loop
      perform private.reflow_task_stage_schedule(scheduled_project,scheduled_stage);
    end loop;
  end loop;
end;
$function$;
