-- Allow a narrowly guarded cancellation of ordinary expected items and expose
-- the existing project cancellation workflow through prepared MCP approval.
create or replace function public.save_mcp_finance_expected_item(p_studio_id uuid,p_request_id uuid,p_input jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  intent public.ai_integration_action_intents;
  approved jsonb;
  prepared jsonb;
  item public.finance_mcp_expected_balances;
  category public.finance_categories;
begin
  select a.* into intent from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.id=p_request_id and a.studio_id=p_studio_id
    and a.user_id=(select auth.uid()) and a.operation='save_finance_expected_item'
    and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_finance_admin(p_studio_id),false) then
    raise insufficient_privilege using message='An approved expected finance item is required';
  end if;
  approved:=intent.payload->'request';
  prepared:=intent.payload->'preview'->'snapshot';
  if p_input is distinct from approved||jsonb_build_object('id',coalesce(approved->>'id','')) then
    raise insufficient_privilege using message='Expected finance item differs from the approved action';
  end if;
  perform 1 from public.finance_settings s where s.studio_id=p_studio_id and s.finalized_at is not null for update;
  if not found then raise exception 'finance_finalized_setup_required'; end if;
  select c.* into category from public.finance_categories c
    where c.studio_id=p_studio_id and c.id=(approved->>'categoryId')::uuid for share;
  if category.archived_at is not null or category.direction is distinct from approved->>'direction'
    or category.name is distinct from prepared->>'categoryName' or category.nature is distinct from prepared->>'categoryNature'
    or coalesce(category.default_key,'') in ('salary','employee_bonus','employer_costs')
  then raise exception 'finance_preview_stale'; end if;
  if approved->>'id' is not null then
    perform 1 from public.finance_expected_items e
      where e.studio_id=p_studio_id and e.id=(approved->>'id')::uuid for update;
    if not found then raise exception 'finance_preview_stale'; end if;
    select b.* into item from public.finance_mcp_expected_balances b
      where b.studio_id=p_studio_id and b.id=(approved->>'id')::uuid;
    if not found or item.version is distinct from (prepared->>'version')::integer
      or item.remaining_amount is distinct from (prepared->>'currentRemaining')::numeric
    then raise exception 'finance_preview_stale'; end if;
    if approved->>'commitment'='cancelled' and item.project_id is not null then
      raise exception 'finance_expected_cancellation_requires_project_workflow';
    end if;
  elsif approved->>'commitment'='cancelled' then
    raise exception 'finance_expected_cancellation_requires_existing_item';
  end if;
  return public.save_finance_expected_item(p_studio_id,p_request_id,p_input);
end;
$$;
revoke all on function public.save_mcp_finance_expected_item(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_mcp_finance_expected_item(uuid,uuid,jsonb) to authenticated;

create function public.cancel_mcp_finance_project_expectation()
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  intent public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
  item public.finance_mcp_expected_balances;
  locked_item public.finance_expected_items;
  locked_project_id uuid;
  result uuid;
begin
  select a.* into intent from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id()
    and a.user_id=(select auth.uid()) and a.operation='cancel_finance_project_expectation'
    and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_finance_admin(intent.studio_id),false) then
    raise insufficient_privilege using message='An approved project payment cancellation is required';
  end if;
  request:=intent.payload->'request';
  snapshot:=intent.payload->'preview'->'snapshot';
  perform 1 from public.finance_settings s where s.studio_id=intent.studio_id and s.finalized_at is not null for update;
  if not found then raise exception 'finance_finalized_setup_required'; end if;
  select e.* into locked_item from public.finance_expected_items e
    where e.studio_id=intent.studio_id and e.id=(request->>'itemId')::uuid for update;
  if not found then raise exception 'finance_preview_stale'; end if;
  select b.* into item from public.finance_mcp_expected_balances b
    where b.studio_id=intent.studio_id and b.id=(request->>'itemId')::uuid;
  if not found or item.project_id is distinct from (snapshot->>'projectId')::uuid
    or item.version is distinct from (request->>'version')::integer
    or item.version is distinct from (snapshot->>'version')::integer
    or item.amount is distinct from (snapshot->>'amount')::numeric
    or item.settled_amount is distinct from (snapshot->>'settledAmount')::numeric
    or item.remaining_amount is distinct from (snapshot->>'remainingAmount')::numeric
    or item.commitment is distinct from snapshot->>'commitment'
  then raise exception 'finance_preview_stale'; end if;
  select p.project_id into locked_project_id from public.finance_project_items p
    where p.studio_id=intent.studio_id and p.expected_item_id=item.id for update;
  if not found or locked_project_id is distinct from item.project_id
    or locked_project_id is distinct from (snapshot->>'projectId')::uuid then
    raise exception 'finance_preview_stale';
  end if;
  perform 1 from public.finance_allocations a
    where a.studio_id=intent.studio_id and a.expected_item_id=item.id order by a.id for update;
  if item.settled_amount>0 and not coalesce((request->>'retainSettlement')::boolean,false) then
    raise exception 'finance_project_retention_required';
  end if;
  if item.settled_amount=0 and coalesce((request->>'retainSettlement')::boolean,false) then
    raise exception 'finance_project_retention_invalid';
  end if;
  result:=public.cancel_finance_project_expectation(intent.studio_id,intent.id,jsonb_build_object(
    'itemId',item.id,'version',item.version,'settledAmount',item.settled_amount::text,
    'retainSettlement',coalesce((request->>'retainSettlement')::boolean,false),'reason',request->>'reason'
  ));
  return result;
end;
$$;
revoke all on function public.cancel_mcp_finance_project_expectation() from public,anon,authenticated,service_role;
grant execute on function public.cancel_mcp_finance_project_expectation() to authenticated;

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint)
values ('cancel_finance_project_expectation','studioflow:finance:write',true,'POST /rpc/cancel_mcp_finance_project_expectation');

notify pgrst,'reload schema';

