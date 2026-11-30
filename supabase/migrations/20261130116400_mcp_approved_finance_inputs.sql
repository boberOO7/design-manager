-- Bind the approved ledger inputs at the same boundary that records them.
create function public.record_mcp_finance_movement(p_studio_id uuid,p_request_id uuid,p_input jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  intent public.ai_integration_action_intents;
  approved jsonb;
  prepared jsonb;
  allowlist jsonb;
  account public.finance_accounts;
  category public.finance_categories;
  setup public.finance_settings;
begin
  select a.* into intent from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.id=p_request_id and a.studio_id=p_studio_id
    and a.user_id=(select auth.uid()) and a.operation='record_finance_movement'
    and a.status='claimed' and a.guarded_write_at is not null;
  if not found or not coalesce(private.is_finance_admin(p_studio_id),false) then
    raise insufficient_privilege using message='An approved finance movement is required';
  end if;
  approved:=intent.payload->'request';
  prepared:=intent.payload->'preview'->'snapshot';
  allowlist:=jsonb_build_object(
    'kind',approved->'kind','nature',prepared->'categoryNature','date',approved->'date',
    'accountId',approved->'accountId','amount',approved->'amount','category',prepared->'categoryName',
    'categoryId',approved->'categoryId','description',approved->'description','fee','0','fx',prepared->'fx'
  );
  if approved ? 'projectReceiptSplits' then
    allowlist:=allowlist||jsonb_build_object('projectReceiptSplits',approved->'projectReceiptSplits');
  end if;
  if p_input is distinct from allowlist then
    raise insufficient_privilege using message='Finance movement differs from the approved action';
  end if;
  select s.* into setup from public.finance_settings s where s.studio_id=p_studio_id for update;
  select a.* into account from public.finance_accounts a
    where a.studio_id=p_studio_id and a.id=(approved->>'accountId')::uuid for share;
  select c.* into category from public.finance_categories c
    where c.studio_id=p_studio_id and c.id=(approved->>'categoryId')::uuid for share;
  if setup.base_currency is distinct from prepared->>'baseCurrency' or account.archived_at is not null
    or account.name is distinct from prepared->>'accountName' or account.currency is distinct from prepared->>'accountCurrency'
    or category.archived_at is not null or category.direction is distinct from approved->>'kind'
    or category.name is distinct from prepared->>'categoryName' or category.nature is distinct from prepared->>'categoryNature'
    or coalesce(category.default_key,'') in ('salary','employee_bonus','employer_costs')
  then raise exception 'finance_preview_stale'; end if;
  perform 1 from public.projects p
    where p.studio_id=p_studio_id and p.id in
      (select (x->>'projectId')::uuid from jsonb_array_elements(prepared->'projectAttributions') x)
    order by p.id for share;
  if exists (
    select 1 from jsonb_array_elements(prepared->'projectAttributions') x
    left join public.projects p on p.studio_id=p_studio_id and p.id=(x->>'projectId')::uuid
    where p.name is distinct from x->>'name'
  ) then raise exception 'finance_preview_stale'; end if;
  return public.record_finance_movement(p_studio_id,p_request_id,p_input);
end;
$$;
revoke all on function public.record_mcp_finance_movement(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.record_mcp_finance_movement(uuid,uuid,jsonb) to authenticated;

create function public.save_mcp_finance_expected_item(p_studio_id uuid,p_request_id uuid,p_input jsonb)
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
    select b.* into item from public.finance_mcp_expected_balances b
      where b.studio_id=p_studio_id and b.id=(approved->>'id')::uuid;
    if not found or item.version is distinct from (prepared->>'version')::integer
      or item.remaining_amount is distinct from (prepared->>'currentRemaining')::numeric
    then raise exception 'finance_preview_stale'; end if;
  end if;
  return public.save_finance_expected_item(p_studio_id,p_request_id,p_input);
end;
$$;
revoke all on function public.save_mcp_finance_expected_item(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.save_mcp_finance_expected_item(uuid,uuid,jsonb) to authenticated;

update private.ai_integration_domain_tools set mutation_endpoint='POST /rpc/record_mcp_finance_movement'
  where operation='record_finance_movement';
update private.ai_integration_domain_tools set mutation_endpoint='POST /rpc/save_mcp_finance_expected_item'
  where operation='save_finance_expected_item';

notify pgrst,'reload schema';
