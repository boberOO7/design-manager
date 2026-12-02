insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint) values
  ('update_project_actual_dates','studioflow:write',true,'POST /rpc/update_mcp_project_actual_dates'),
  ('delete_project_task','studioflow:write',true,'POST /rpc/delete_mcp_project_task'),
  ('delete_crm_lead','studioflow:crm',true,'POST /rpc/delete_mcp_crm_lead'),
  ('delete_template_folder','studioflow:write',true,'POST /rpc/delete_mcp_template_folder');

create function public.update_mcp_project_actual_dates()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  intent public.ai_integration_action_intents := private.require_mcp_workflow_intent('update_project_actual_dates');
  request jsonb := intent.payload->'request';
  approved jsonb := intent.payload#>'{preview,snapshot}';
  project public.projects;
  next_started date;
  next_completed date;
  start_first boolean;
begin
  if not private.is_studio_admin(intent.studio_id)
    or (not (request ? 'actualStartDate') and not (request ? 'completionDate')) then raise insufficient_privilege; end if;
  select p.* into project from public.projects p
    where p.id = (request->>'projectId')::uuid and p.studio_id = intent.studio_id for update;
  if not found or project.updated_at is distinct from (approved->>'updatedAt')::timestamptz
    or project.started_at is distinct from nullif(approved->>'actualStartDate','')::date
    or project.completed_at is distinct from nullif(approved->>'completionDate','')::date
    or project.status is distinct from approved->>'status'
    or project.archived_at is distinct from nullif(approved->>'archivedAt','')::date
  then raise exception 'Project changed after actual date correction was approved'; end if;

  next_started := case when request ? 'actualStartDate'
    then nullif(request->>'actualStartDate','')::date else project.started_at end;
  next_completed := case when request ? 'completionDate'
    then (request->>'completionDate')::date else project.completed_at end;
  if next_started > (now() at time zone 'Europe/Kyiv')::date
    or next_completed > (now() at time zone 'Europe/Kyiv')::date
    or (next_started is not null and next_completed is not null and next_started > next_completed)
  then raise exception 'Project actual dates are invalid'; end if;
  if request ? 'completionDate'
    and (project.status <> 'completed' or project.archived_at is not null or next_completed is null)
  then raise exception 'Only an active completed project can have its completion date corrected'; end if;
  -- Preserve the date-order constraint during both single-column updates.
  start_first := coalesce(next_completed < project.started_at,false);
  if start_first and project.started_at is distinct from next_started then
    update public.projects set started_at = next_started
      where id = project.id and studio_id = intent.studio_id;
  end if;
  if project.completed_at is distinct from next_completed then
    update public.projects set completed_at = next_completed
      where id = project.id and studio_id = intent.studio_id;
  end if;
  if not start_first and project.started_at is distinct from next_started then
    update public.projects set started_at = next_started
      where id = project.id and studio_id = intent.studio_id;
  end if;
  return jsonb_build_object('id',project.id,'actualStartDate',next_started,'completionDate',next_completed);
end;
$$;
revoke all on function public.update_mcp_project_actual_dates() from public, anon, authenticated, service_role;
grant execute on function public.update_mcp_project_actual_dates() to authenticated;

create function public.delete_mcp_project_task()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  intent public.ai_integration_action_intents := private.require_mcp_workflow_intent('delete_project_task');
  request jsonb := intent.payload->'request';
  approved jsonb := intent.payload#>'{preview,snapshot}';
  task public.tasks;
  project public.projects;
begin
  if not private.is_studio_admin(intent.studio_id) then raise insufficient_privilege; end if;
  select p.* into project from public.projects p
    join public.tasks t on t.project_id = p.id
    where t.id = (request->>'taskId')::uuid and p.studio_id = intent.studio_id for share of p;
  select t.* into task from public.tasks t
    where t.id = (request->>'taskId')::uuid and t.project_id = project.id for update;
  if not found or task.project_id is distinct from (approved->>'projectId')::uuid
    or task.updated_at is distinct from (approved->>'updatedAt')::timestamptz
    or task.title is distinct from approved->>'title' or task.status is distinct from approved->>'status'
    or project.name is distinct from approved->>'projectName'
    or project.archived_at is not null or project.status = 'archived'
  then raise exception 'Task changed after deletion was approved'; end if;
  if exists (select 1 from public.work_log_entries w where w.task_id = task.id) then
    raise exception 'This task has recorded work and cannot be deleted. Cancel it to preserve work history';
  end if;
  delete from public.tasks where id = task.id and project_id = project.id;
  return found;
end;
$$;
revoke all on function public.delete_mcp_project_task() from public, anon, authenticated, service_role;
grant execute on function public.delete_mcp_project_task() to authenticated;

create function public.delete_mcp_crm_lead()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  intent public.ai_integration_action_intents := private.require_mcp_workflow_intent('delete_crm_lead');
  request jsonb := intent.payload->'request';
  approved jsonb := intent.payload#>'{preview,snapshot}';
  lead public.crm_leads;
begin
  if not private.is_active_crm_admin(intent.studio_id) then raise insufficient_privilege; end if;
  select l.* into lead from public.crm_leads l
    where l.id = (request->>'leadId')::uuid and l.studio_id = intent.studio_id for update;
  if not found or lead.updated_at is distinct from (approved->>'updatedAt')::timestamptz
    or lead.client_name is distinct from approved->>'clientName'
    or lead.status::text is distinct from approved->>'status'
  then raise exception 'CRM lead changed after deletion was approved'; end if;
  if exists (select 1 from public.crm_lead_proposals p where p.lead_id = lead.id and p.studio_id = intent.studio_id) then
    raise exception 'This lead has saved proposals and cannot be deleted';
  end if;
  delete from public.crm_leads where id = lead.id and studio_id = intent.studio_id;
  return found;
end;
$$;
revoke all on function public.delete_mcp_crm_lead() from public, anon, authenticated, service_role;
grant execute on function public.delete_mcp_crm_lead() to authenticated;

create function public.delete_mcp_template_folder()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  intent public.ai_integration_action_intents := private.require_mcp_workflow_intent('delete_template_folder');
  request jsonb := intent.payload->'request';
  approved jsonb := intent.payload#>'{preview,snapshot}';
  folder public.template_folders;
  current_template_ids uuid[];
  expected_template_ids uuid[];
begin
  if not private.is_studio_admin(intent.studio_id) then raise insufficient_privilege; end if;
  select f.* into folder from public.template_folders f
    where f.id = (request->>'folderId')::uuid and f.studio_id = intent.studio_id
      and f.kind = request->>'kind' for update;
  if not found or folder.name is distinct from approved->>'name'
    or folder.kind is distinct from approved->>'kind'
  then raise exception 'Template folder changed after deletion was approved'; end if;

  select coalesce(array_agg((value #>> '{}')::uuid order by (value #>> '{}')::uuid), '{}'::uuid[])
    into expected_template_ids from jsonb_array_elements(coalesce(approved->'templateIds','[]'::jsonb));
  if folder.kind = 'project' then
    perform 1 from public.project_templates t
      where t.studio_id = intent.studio_id and t.folder_id = folder.id order by t.id for update;
    select coalesce(array_agg(t.id order by t.id), '{}'::uuid[]) into current_template_ids
      from public.project_templates t where t.studio_id = intent.studio_id and t.folder_id = folder.id;
  else
    perform 1 from public.checklist_templates t
      where t.studio_id = intent.studio_id and t.folder_id = folder.id order by t.id for update;
    select coalesce(array_agg(t.id order by t.id), '{}'::uuid[]) into current_template_ids
      from public.checklist_templates t where t.studio_id = intent.studio_id and t.folder_id = folder.id;
  end if;
  if current_template_ids is distinct from expected_template_ids then
    raise exception 'Template folder contents changed after deletion was approved';
  end if;
  delete from public.template_folders where id = folder.id and studio_id = intent.studio_id;
  return found;
end;
$$;
revoke all on function public.delete_mcp_template_folder() from public, anon, authenticated, service_role;
grant execute on function public.delete_mcp_template_folder() to authenticated;

notify pgrst, 'reload schema';
