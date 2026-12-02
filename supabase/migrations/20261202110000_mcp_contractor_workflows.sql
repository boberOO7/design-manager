insert into private.ai_integration_read_endpoints(path,required_scope,admin_only) values
  ('/contractor_projects','studioflow:confidential',false),
  ('/rpc/get_contractor_rating_summaries','studioflow:confidential',false);

create function private.require_mcp_workflow_intent(p_operation text)
returns public.ai_integration_action_intents
language plpgsql stable set search_path = '' as $$
declare
  intent public.ai_integration_action_intents;
begin
  select a.* into intent from public.ai_integration_action_intents a
    where a.id = private.ai_integration_domain_intent_id() and a.user_id = (select auth.uid())
      and a.operation = p_operation and a.status = 'claimed' and a.guarded_write_at is not null;
  if not found then raise insufficient_privilege using message = 'Approved StudioFlow action required'; end if;
  return intent;
end;
$$;
revoke all on function private.require_mcp_workflow_intent(text) from public, anon, authenticated, service_role;

create function public.set_mcp_contractor_project_link()
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  intent public.ai_integration_action_intents := private.require_mcp_workflow_intent('set_contractor_project_link');
  request jsonb := intent.payload->'request';
  approved jsonb := intent.payload#>'{preview,snapshot}';
  target_contractor_id uuid := (request->>'contractorId')::uuid;
  target_project_id uuid := (request->>'projectId')::uuid;
  contractor_name text;
  project_name text;
  was_linked boolean;
  link_target boolean := (request->>'linked')::boolean;
begin
  if link_target is null or not private.is_studio_member(intent.studio_id)
    or not private.can_access_project(target_project_id) then raise insufficient_privilege; end if;

  select p.name, c.name into project_name, contractor_name
    from public.projects p
    join public.contractor_categories category on category.studio_id = p.studio_id
    join public.contractors c on c.category_id = category.id
    where p.id = target_project_id and c.id = target_contractor_id and p.studio_id = intent.studio_id
      and p.archived_at is null and p.status <> 'archived'
      and (c.cooperation_status = 'verified' or private.is_studio_admin(intent.studio_id))
    for share of p, c, category;
  if not found then raise insufficient_privilege; end if;

  perform 1 from public.contractor_projects l
    where l.contractor_id = target_contractor_id and l.project_id = target_project_id for update;
  was_linked := found;
  if was_linked is distinct from (approved->>'linked')::boolean
    or contractor_name is distinct from approved->>'contractorName'
    or project_name is distinct from approved->>'projectName'
  then raise exception 'Contractor project link changed after preview'; end if;

  if link_target and not was_linked then
    insert into public.contractor_projects(contractor_id, project_id) values (target_contractor_id, target_project_id);
  elsif not link_target and was_linked then
    delete from public.contractor_projects l
      where l.contractor_id = target_contractor_id and l.project_id = target_project_id;
  end if;
  return true;
end;
$$;
revoke all on function public.set_mcp_contractor_project_link() from public, anon, authenticated, service_role;
grant execute on function public.set_mcp_contractor_project_link() to authenticated;

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint) values
  ('set_contractor_project_link','studioflow:confidential',false,'POST /rpc/set_mcp_contractor_project_link');

notify pgrst, 'reload schema';
