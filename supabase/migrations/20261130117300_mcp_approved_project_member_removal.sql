-- Project member removal is bound to its approved open-work inventory and
-- explicit replacement decisions before calling the canonical RPC.
create function public.remove_mcp_project_member()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  prepared jsonb;
  assignment public.project_members;
  project public.projects;
  approved_decisions jsonb;
  open_task_count integer;
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
    and a.operation='remove_project_member' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_studio_admin(action.studio_id),false) then
    raise insufficient_privilege using message='Approved project member removal required';
  end if;
  request:=action.payload->'request';
  prepared:=action.payload#>'{preview,snapshot}';

  select pm.* into assignment from public.project_members pm
  where pm.id=(request->>'assignmentId')::uuid and pm.is_active
  for update;
  if not found
    or assignment.id is distinct from (prepared->>'assignmentId')::uuid
    or assignment.id is distinct from (request->>'assignmentId')::uuid
    or assignment.project_id is distinct from (prepared->>'projectId')::uuid
    or assignment.project_id is distinct from (request->>'projectId')::uuid
    or assignment.user_id is distinct from (prepared->>'userId')::uuid
    or assignment.user_id is distinct from (request->>'userId')::uuid
    or assignment.updated_at is distinct from (prepared->>'memberUpdatedAt')::timestamptz
  then raise exception 'project_member_changed_after_approval'; end if;

  select p.* into project from public.projects p
  where p.id=assignment.project_id and p.studio_id=action.studio_id
  for share;
  if not found
    or project.name is distinct from prepared->>'projectName'
    or project.updated_at is distinct from (prepared->>'projectUpdatedAt')::timestamptz
  then raise exception 'project_changed_after_approval'; end if;

  if (request->>'allowUnassigned')::boolean is distinct from (prepared->>'allowUnassigned')::boolean then
    raise insufficient_privilege using message='Unassigned-work choice differs from the approved removal';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('task_id',r."taskId",'assignee_id',r."assigneeId") order by r."taskId"), '[]'::jsonb)
  into approved_decisions
  from jsonb_to_recordset(request->'reassignments') as r("taskId" uuid,"assigneeId" uuid);
  if approved_decisions is distinct from prepared->'decisions' then
    raise insufficient_privilege using message='Replacement assignments differ from the approved removal';
  end if;

  -- Lock every task currently assigned to this member in this project so an
  -- already-assigned closed task cannot become new open work during removal.
  -- The membership row lock plus the task-assignee trigger also blocks new
  -- assignments to this member while the set is checked.
  perform t.id from public.tasks t
  where t.project_id=assignment.project_id and t.assignee_id=assignment.user_id
  order by t.id for update;

  -- Compare the approved open-work set after those task locks are held.
  perform t.id from public.tasks t
  where t.project_id=assignment.project_id and t.assignee_id=assignment.user_id
    and t.status not in ('completed','cancelled')
  order by t.id for update;
  select count(*) into open_task_count from public.tasks t
  where t.project_id=assignment.project_id and t.assignee_id=assignment.user_id
    and t.status not in ('completed','cancelled');
  if open_task_count <> jsonb_array_length(prepared->'tasks')
    or exists (
      select 1 from public.tasks t
      where t.project_id=assignment.project_id and t.assignee_id=assignment.user_id
        and t.status not in ('completed','cancelled')
        and not exists (
          select 1 from jsonb_to_recordset(prepared->'tasks') as expected(
            id uuid,title text,status text,due_date date,updated_at timestamptz,assignee_id uuid
          ) where expected.id=t.id and expected.title is not distinct from t.title
            and expected.status is not distinct from t.status::text
            and expected.due_date is not distinct from t.due_date
            and expected.updated_at is not distinct from t.updated_at
            and expected.assignee_id is not distinct from t.assignee_id
        )
    )
    or exists (
      select 1 from jsonb_to_recordset(prepared->'tasks') as expected(
        id uuid,title text,status text,due_date date,updated_at timestamptz,assignee_id uuid
      ) where not exists (
        select 1 from public.tasks t where t.id=expected.id and t.project_id=assignment.project_id
          and t.assignee_id=assignment.user_id and t.status not in ('completed','cancelled')
          and t.title is not distinct from expected.title
          and t.status::text is not distinct from expected.status
          and t.due_date is not distinct from expected.due_date
          and t.updated_at is not distinct from expected.updated_at
      )
    )
  then raise exception 'project_member_open_work_changed_after_approval'; end if;

  perform public.remove_project_member(
    assignment.id,
    (select coalesce(jsonb_agg(jsonb_build_object('task_id',r."taskId",'assignee_id',r."assigneeId")), '[]'::jsonb)
      from jsonb_to_recordset(request->'reassignments') as r("taskId" uuid,"assigneeId" uuid)),
    (request->>'allowUnassigned')::boolean
  );
  return assignment.id;
end;
$$;

revoke all on function public.remove_mcp_project_member() from public,anon,authenticated,service_role;
grant execute on function public.remove_mcp_project_member() to authenticated;

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint)
values ('remove_project_member','studioflow:write',true,'POST /rpc/remove_mcp_project_member');

-- This canonical impact function only reads project-member and open-task
-- state, so expose its preparation request through the delegated read gate.
alter function public.get_project_member_removal_impact(uuid) stable;
insert into private.ai_integration_read_endpoints(path,required_scope,admin_only)
values ('/rpc/get_project_member_removal_impact','studioflow:write',true);

notify pgrst,'reload schema';
