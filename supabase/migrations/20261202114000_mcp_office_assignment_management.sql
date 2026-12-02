create function public.manage_mcp_office_assignment()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  intent public.ai_integration_action_intents := private.require_mcp_workflow_intent('manage_office_assignment');
  request jsonb := intent.payload->'request';
  approved jsonb := intent.payload#>'{preview,snapshot}';
  assignment public.office_assignments;
  target_responsible_id uuid;
  responsible_name text;
begin
  if not private.is_studio_admin(intent.studio_id) then raise insufficient_privilege; end if;
  select a.* into assignment from public.office_assignments a
    where a.id = (request->>'assignmentId')::uuid and a.studio_id = intent.studio_id for update;
  if not found or assignment.updated_at is distinct from (approved->>'updatedAt')::timestamptz then
    raise exception 'Office assignment changed after preview';
  end if;
  target_responsible_id := coalesce((request->>'responsibleId')::uuid, assignment.responsible_id);
  select p.full_name into responsible_name from public.studio_members m
    join public.profiles p on p.id = m.user_id
    where m.studio_id = intent.studio_id and m.user_id = target_responsible_id
      and m.is_active and p.is_active for share of m, p;
  if not found or responsible_name is distinct from approved->>'responsibleName' then
    raise exception 'Responsible teammate changed after preview';
  end if;
  perform public.manage_office_assignment(assignment.id,
    coalesce((request->>'status')::public.office_assignment_status, assignment.status),
    target_responsible_id, coalesce(request->>'priority', assignment.priority),
    case when request ? 'deadline' then (request->>'deadline')::date else assignment.deadline end);
  return assignment.id;
end;
$$;
revoke all on function public.manage_mcp_office_assignment() from public, anon, authenticated, service_role;
grant execute on function public.manage_mcp_office_assignment() to authenticated;
insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint) values
  ('manage_office_assignment','studioflow:write',true,'POST /rpc/manage_mcp_office_assignment');

notify pgrst, 'reload schema';
