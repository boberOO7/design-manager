-- Project proposals contain commercial terms and inherit Finance boundaries.
-- The reader uses the existing pure draft calculation without exposing any
-- write-capable route to the native OAuth session.
create function public.get_mcp_project_proposal_source(
  p_studio_id uuid, p_project_id uuid, p_order_id uuid default null
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare source jsonb;
begin
  if not coalesce(private.is_finance_admin(p_studio_id),false) then
    raise insufficient_privilege using message = 'Project proposal access unavailable';
  end if;
  source := private.finance_proposal_source(p_studio_id,p_project_id,p_order_id);
  return jsonb_build_object('source',source,'fingerprint',
    encode(extensions.digest(convert_to(source::text,'utf8'),'sha256'),'hex'));
end;
$$;
revoke all on function public.get_mcp_project_proposal_source(uuid,uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.get_mcp_project_proposal_source(uuid,uuid,uuid) to authenticated;

create function public.save_mcp_project_proposal(
  p_source jsonb, p_presentation jsonb, p_pdf text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  intent public.ai_integration_action_intents;
  approved jsonb;
  prepared jsonb;
  project_id uuid;
  order_id uuid;
begin
  select a.* into intent from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
    and a.operation='create_project_proposal' and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_finance_admin(intent.studio_id),false) then
    raise insufficient_privilege using message = 'An approved project proposal action is required';
  end if;
  approved:=intent.payload->'request';
  prepared:=intent.payload->'preview'->'snapshot';
  project_id:=(approved->>'projectId')::uuid;
  order_id:=(prepared->>'orderId')::uuid;
  if p_source->>'projectId' is distinct from project_id::text
    or p_source#>>'{order,id}' is distinct from order_id::text
    or (approved->>'orderId' is not null and approved->>'orderId' is distinct from order_id::text)
    or p_presentation is distinct from approved->'presentation'
    or encode(extensions.digest(convert_to(p_source::text,'utf8'),'sha256'),'hex') is distinct from prepared->>'fingerprint'
  then raise insufficient_privilege using message = 'Project proposal differs from the approved action'; end if;

  -- The canonical operation locks the order and project, recomputes pricing,
  -- compares the full source and enforces one immutable saved revision.
  return public.save_finance_project_proposal(intent.studio_id,project_id,intent.id,p_source,p_presentation,p_pdf,intent.user_id,order_id);
end;
$$;
revoke all on function public.save_mcp_project_proposal(jsonb,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function public.save_mcp_project_proposal(jsonb,jsonb,text) to authenticated;

insert into private.ai_integration_read_endpoints(path,required_scope,admin_only) values
  ('/finance_project_proposals','studioflow:finance:read',true),
  ('/rpc/get_mcp_project_proposal_source','studioflow:finance:read',true);
insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint) values
  ('project_proposals','studioflow:finance:read',true,null),
  ('calculate_project_proposal','studioflow:finance:read',true,null),
  ('create_project_proposal','studioflow:finance:write',true,'POST /rpc/save_mcp_project_proposal');

notify pgrst,'reload schema';
