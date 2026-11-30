-- Delegated Finance reads use projected sources that remove compensation
-- records before pagination and expose only the fields needed by AI clients.
create view public.finance_mcp_movements with (security_invoker = true) as
select m.id, m.studio_id, m.financial_date, m.kind, m.nature, m.category,
  m.category_id, m.description, e.account_id, a.name as account_name, e.amount,
  e.currency, e.reporting_amount, e.reporting_currency, e.fx_rate, e.fx_source,
  e.fx_effective_date
from public.finance_current_movements m
join public.finance_movement_entries e on e.studio_id = m.studio_id
  and e.movement_id = m.id and e.entry_role = 'primary'
join public.finance_accounts a on a.studio_id = e.studio_id and a.id = e.account_id
left join public.finance_categories c on c.studio_id = m.studio_id and c.id = m.category_id
where m.kind in ('incoming', 'outgoing')
  and not exists (select 1 from public.finance_payroll_cash p
    where p.studio_id = m.studio_id and p.movement_id = m.id)
  and coalesce(c.default_key, '') not in ('salary', 'employee_bonus', 'employer_costs');
revoke all on public.finance_mcp_movements from public, anon, authenticated, service_role;
grant select on public.finance_mcp_movements to authenticated;

create view public.finance_mcp_expected_balances with (security_invoker = true) as
select e.id, e.studio_id, e.direction, e.amount, e.currency, e.category_id,
  e.description, e.due_date, e.expected_payment_date, e.commitment, e.certainty,
  e.is_established, e.remaining_amount, e.settled_amount, e.payment_state,
  e.due_state, e.version
from public.finance_expected_balances e
left join public.finance_categories c on c.studio_id = e.studio_id and c.id = e.category_id
where not exists (select 1 from public.finance_obligation_items o
    where o.studio_id = e.studio_id and o.expected_item_id = e.id)
  and coalesce(c.default_key, '') not in ('salary', 'employee_bonus', 'employer_costs');
revoke all on public.finance_mcp_expected_balances from public, anon, authenticated, service_role;
grant select on public.finance_mcp_expected_balances to authenticated;

-- Preserve the established signed actual calculation while making its source
-- movement available for the aggregate's payroll exclusion.
create or replace view public.finance_planning_actuals with (security_invoker = true) as
select e.studio_id,e.financial_date,e.nature,
  case when e.entry_role='fee' then null else m.category_id end as category_id,
  case when e.entry_role='fee' then 'outgoing' else coalesce(c.direction,
    case when coalesce(original.kind,m.kind)='incoming' then 'incoming' else 'outgoing' end) end as direction,
  e.reporting_amount * case when e.entry_role='fee' then -1 when coalesce(c.direction,
    case when coalesce(original.kind,m.kind)='incoming' then 'incoming' else 'outgoing' end)='incoming' then 1 else -1 end as amount,
  m.created_at as recorded_at,m.posting_order,e.movement_id
from public.finance_cash_effects e
join public.finance_movements m on m.studio_id=e.studio_id and m.id=e.movement_id
left join public.finance_categories c on c.studio_id=m.studio_id and c.id=m.category_id
left join public.finance_movements related on related.studio_id=m.studio_id and related.id=m.related_movement_id
left join public.finance_movements original on original.studio_id=m.studio_id
  and original.id=case when related.kind='refund' then related.related_movement_id else related.id end
where e.nature not in ('transfer','balance');

create function public.get_finance_mcp_actuals(
  p_studio_id uuid, p_from date, p_through date,
  p_group_by text default 'month', p_offset integer default 0, p_limit integer default 50
) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if not private.is_finance_admin(p_studio_id) then raise exception 'finance_admin_required'; end if;
  if p_from is null or p_through is null or p_from > p_through
    or p_group_by not in ('month', 'category') or p_offset < 0
    or p_offset > 10000 or p_limit < 1 or p_limit > 100 then
    raise exception 'finance_input_invalid';
  end if;
  with grouped as (
    select date_trunc('month', a.financial_date)::date as month,
      a.direction, a.nature,
      case when p_group_by = 'category' then a.category_id else null end as category_id,
      sum(a.amount)::text as amount, count(*)::integer as entry_count
    from public.finance_planning_actuals a
    left join public.finance_categories c on c.studio_id = a.studio_id and c.id = a.category_id
    where a.studio_id = p_studio_id and a.financial_date between p_from and p_through
      and coalesce(c.default_key, '') not in ('salary', 'employee_bonus', 'employer_costs')
      and not exists(select 1 from public.finance_payroll_cash payroll
        where payroll.studio_id=a.studio_id and payroll.movement_id=a.movement_id)
    group by 1, 2, 3, 4
  ), page as (
    select * from grouped order by month, category_id nulls first, direction, nature
      offset p_offset limit p_limit + 1
  )
  select jsonb_build_object(
    'groups', coalesce((select jsonb_agg(to_jsonb(item) order by item.month, item.category_id nulls first, item.direction, item.nature)
      from (select * from page limit p_limit) item), '[]'::jsonb),
    'nextOffset', case when (select count(*) from page) > p_limit then p_offset + p_limit else null end
  ) into result;
  return result;
end;
$$;
revoke all on function public.get_finance_mcp_actuals(uuid, date, date, text, integer, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.get_finance_mcp_actuals(uuid, date, date, text, integer, integer) to authenticated;

create function public.record_ai_finance_transfer(
  p_studio_id uuid, p_request_id uuid, p_source_account_id uuid,
  p_destination_account_id uuid, p_source_balance numeric,
  p_destination_balance numeric, p_base_currency text, p_input jsonb
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  intent public.ai_integration_action_intents;
  setup public.finance_settings;
  source public.finance_accounts;
  destination public.finance_accounts;
  source_balance public.finance_account_balances;
  destination_balance public.finance_account_balances;
  existing public.finance_movements;
begin
  if not private.is_finance_admin(p_studio_id) then raise exception 'finance_admin_required'; end if;
  select * into intent from public.ai_integration_action_intents
    where id = private.ai_integration_domain_intent_id()
      and id = p_request_id and user_id = (select auth.uid()) and studio_id = p_studio_id
      and operation = 'transfer_finance_funds' and status = 'claimed'
      and guarded_write_at is not null and expires_at > now() and payload->>'kind' = 'domain';
  if not found
    or intent.payload->'request'->>'sourceAccountId' is distinct from p_source_account_id::text
    or intent.payload->'request'->>'destinationAccountId' is distinct from p_destination_account_id::text
    or intent.payload->'request'->>'date' is distinct from p_input->>'date'
    or intent.payload->'request'->>'amount' is distinct from p_input->>'amount'
    or intent.payload->'request'->>'receivedAmount' is distinct from p_input->>'receivedAmount'
    or intent.payload->'request'->>'fee' is distinct from p_input->>'fee'
    or (intent.payload->'preview'->'snapshot'->>'sourceBalance')::numeric is distinct from p_source_balance
    or (intent.payload->'preview'->'snapshot'->>'destinationBalance')::numeric is distinct from p_destination_balance
    or intent.payload->'preview'->'snapshot'->>'sourceAccountId' is distinct from p_source_account_id::text
    or intent.payload->'preview'->'snapshot'->>'destinationAccountId' is distinct from p_destination_account_id::text
    or intent.payload->'preview'->'snapshot'->>'baseCurrency' is distinct from p_base_currency
    or intent.payload->'preview'->'snapshot'->'fx' is distinct from p_input->'fx'
    or intent.payload->'preview'->'snapshot'->'destinationFx' is distinct from p_input->'destinationFx'
    or not private.ai_integration_lock_write_context(intent.grant_id,intent.user_id,intent.studio_id,intent.operation) then
    raise insufficient_privilege using message = 'Invalid approved finance transfer intent';
  end if;
  if p_input is null or jsonb_typeof(p_input) <> 'object' or p_source_account_id is null
    or p_destination_account_id is null or p_source_account_id = p_destination_account_id
    or p_source_balance is null or p_destination_balance is null or p_base_currency is null then
    raise exception 'finance_input_invalid';
  end if;

  select * into setup from public.finance_settings where studio_id = p_studio_id for update;
  if not found or setup.finalized_at is null then raise exception 'finance_finalized_setup_required'; end if;
  select * into existing from public.finance_movements where studio_id = p_studio_id and request_id = p_request_id;
  if found then
    if existing.request_payload is distinct from p_input then raise exception 'finance_request_conflict'; end if;
    return existing.id;
  end if;

  select * into source from public.finance_accounts
    where studio_id = p_studio_id and id = p_source_account_id for update;
  select * into destination from public.finance_accounts
    where studio_id = p_studio_id and id = p_destination_account_id for update;
  select * into source_balance from public.finance_account_balances
    where studio_id = p_studio_id and id = p_source_account_id;
  select * into destination_balance from public.finance_account_balances
    where studio_id = p_studio_id and id = p_destination_account_id;
  if source.id is null or destination.id is null or source.archived_at is not null or destination.archived_at is not null
    or setup.base_currency is distinct from p_base_currency
    or source.currency is distinct from intent.payload->'preview'->'snapshot'->>'sourceCurrency'
    or destination.currency is distinct from intent.payload->'preview'->'snapshot'->>'destinationCurrency'
    or source.name is distinct from intent.payload->'preview'->'snapshot'->>'sourceAccountName'
    or destination.name is distinct from intent.payload->'preview'->'snapshot'->>'destinationAccountName'
    or source_balance.recorded_balance is distinct from p_source_balance
    or destination_balance.recorded_balance is distinct from p_destination_balance then
    raise exception 'finance_preview_stale';
  end if;
  if p_input->>'kind' is distinct from 'transfer' or p_input->>'nature' is distinct from 'transfer'
    or p_input->>'accountId' is distinct from p_source_account_id::text
    or p_input->>'destinationId' is distinct from p_destination_account_id::text then
    raise insufficient_privilege using message = 'Invalid approved finance transfer payload';
  end if;
  return public.record_finance_movement(p_studio_id, p_request_id, p_input);
end;
$$;
revoke all on function public.record_ai_finance_transfer(uuid, uuid, uuid, uuid, numeric, numeric, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.record_ai_finance_transfer(uuid, uuid, uuid, uuid, numeric, numeric, text, jsonb)
  to authenticated;

create function public.record_ai_finance_expected_payment(
  p_studio_id uuid,
  p_request_id uuid,
  p_item_id uuid,
  p_expected_version integer,
  p_expected_amount numeric,
  p_expected_remaining numeric,
  p_expected_currency text,
  p_expected_direction text,
  p_expected_category_id uuid,
  p_expected_description text,
  p_expected_due_date date,
  p_expected_payment_date date,
  p_account_id uuid,
  p_category_id uuid,
  p_input jsonb,
  p_allocation_amount numeric
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  setup public.finance_settings;
  intent public.ai_integration_action_intents;
  expected public.finance_expected_items;
  balance public.finance_expected_balances;
  account public.finance_accounts;
  category public.finance_categories;
  expected_category public.finance_categories;
  existing public.finance_movements;
  prior public.finance_planning_requests;
  movement_id uuid;
  expected_allocation jsonb;
begin
  if not private.is_finance_admin(p_studio_id) then raise exception 'finance_admin_required'; end if;
  select * into intent from public.ai_integration_action_intents
    where id = private.ai_integration_domain_intent_id()
      and id = p_request_id and user_id = (select auth.uid()) and studio_id = p_studio_id
      and operation = 'record_finance_expected_payment' and status = 'claimed'
      and guarded_write_at is not null and expires_at > now()
      and payload->>'kind' = 'domain';
  if not found
    or intent.payload->'request'->>'expectedItemId' is distinct from p_item_id::text
    or intent.payload->'request'->>'accountId' is distinct from p_account_id::text
    or intent.payload->'request'->>'categoryId' is distinct from p_category_id::text
    or intent.payload->'request'->>'date' is distinct from p_input->>'date'
    or intent.payload->'request'->>'amount' is distinct from p_input->>'amount'
    or intent.payload->'request'->>'description' is distinct from p_input->>'description'
    or (intent.payload->'request'->>'allocationAmount')::numeric is distinct from p_allocation_amount
    or (intent.payload->'preview'->'snapshot'->>'expectedVersion')::integer is distinct from p_expected_version
    or (intent.payload->'preview'->'snapshot'->>'expectedAmount')::numeric is distinct from p_expected_amount
    or (intent.payload->'preview'->'snapshot'->>'expectedRemaining')::numeric is distinct from p_expected_remaining
    or intent.payload->'preview'->'snapshot'->>'expectedCurrency' is distinct from p_expected_currency
    or intent.payload->'preview'->'snapshot'->>'expectedDirection' is distinct from p_expected_direction
    or intent.payload->'preview'->'snapshot'->>'expectedCategoryId' is distinct from p_expected_category_id::text
    or intent.payload->'preview'->'snapshot'->>'expectedDescription' is distinct from p_expected_description
    or nullif(intent.payload->'preview'->'snapshot'->>'expectedDueDate','')::date is distinct from p_expected_due_date
    or nullif(intent.payload->'preview'->'snapshot'->>'expectedPaymentDate','')::date is distinct from p_expected_payment_date
    or intent.payload->'preview'->'snapshot'->>'accountId' is distinct from p_account_id::text
    or intent.payload->'preview'->'snapshot'->>'categoryId' is distinct from p_category_id::text
    or intent.payload->'preview'->'snapshot'->>'categoryName' is distinct from p_input->>'category'
    or intent.payload->'preview'->'snapshot'->>'categoryNature' is distinct from p_input->>'nature'
    or intent.payload->'preview'->'snapshot'->'fx' is distinct from p_input->'fx'
    or not private.ai_integration_lock_write_context(intent.grant_id,intent.user_id,intent.studio_id,intent.operation) then
    raise insufficient_privilege using message = 'Invalid approved finance settlement intent';
  end if;
  select * into setup from public.finance_settings where studio_id = p_studio_id for update;
  if not found or setup.finalized_at is null then raise exception 'finance_finalized_setup_required'; end if;
  if p_request_id is null or p_item_id is null or p_input is null or jsonb_typeof(p_input) <> 'object'
    or p_expected_version is null or p_expected_amount is null or p_expected_remaining is null
    or p_expected_currency is null or p_expected_direction not in ('incoming', 'outgoing')
    or p_expected_category_id is null or p_expected_description is null
    or p_account_id is null or p_category_id is null or p_allocation_amount is null or p_allocation_amount <= 0 then
    raise exception 'finance_input_invalid';
  end if;

  -- A successful retry returns the original receipt only when both immutable
  -- request records prove that the same settlement was already committed.
  select * into existing from public.finance_movements
    where studio_id = p_studio_id and request_id = p_request_id;
  if found then
    if existing.request_payload is distinct from p_input then raise exception 'finance_request_conflict'; end if;
    expected_allocation := jsonb_build_object('operation', 'allocate', 'item', p_item_id,
      'movement', existing.id, 'amount', p_allocation_amount);
    select * into prior from public.finance_planning_requests
      where studio_id = p_studio_id and request_id = p_request_id;
    if not found or prior.payload is distinct from expected_allocation
      or not exists(select 1 from public.finance_allocations a where a.studio_id = p_studio_id
        and a.id = prior.result_id and a.expected_item_id = p_item_id and a.movement_id = existing.id
        and a.amount = p_allocation_amount and a.amount > 0) then
      raise exception 'finance_request_conflict';
    end if;
    return existing.id;
  end if;

  select * into expected from public.finance_expected_items
    where studio_id = p_studio_id and id = p_item_id for update;
  if not found then raise exception 'finance_preview_stale'; end if;
  select * into balance from public.finance_expected_balances
    where studio_id = p_studio_id and id = p_item_id;
  if not found or expected.version is distinct from p_expected_version
    or expected.amount is distinct from p_expected_amount
    or balance.remaining_amount is distinct from p_expected_remaining
    or expected.currency is distinct from p_expected_currency
    or expected.direction is distinct from p_expected_direction
    or expected.category_id is distinct from p_expected_category_id
    or expected.description is distinct from p_expected_description
    or expected.due_date is distinct from p_expected_due_date
    or expected.expected_payment_date is distinct from p_expected_payment_date then
    raise exception 'finance_preview_stale';
  end if;
  if expected.commitment = 'cancelled' or balance.remaining_amount <= 0
    or p_allocation_amount > balance.remaining_amount then raise exception 'finance_overallocation'; end if;

  select * into account from public.finance_accounts
    where studio_id = p_studio_id and id = p_account_id for update;
  select * into category from public.finance_categories
    where studio_id = p_studio_id and id = p_category_id;
  select * into expected_category from public.finance_categories
    where studio_id = p_studio_id and id = expected.category_id;
  if not found or account.id is null or account.archived_at is not null
    or account.currency is distinct from expected.currency
    or p_input->>'accountId' is distinct from p_account_id::text
    or p_input->>'categoryId' is distinct from p_category_id::text
    or p_input->>'kind' is distinct from expected.direction
    or category.archived_at is not null or category.name is distinct from p_input->>'category'
    or category.direction is distinct from expected.direction
    or category.nature = 'owner_distribution'
    or expected_category.id is null or expected_category.nature is distinct from category.nature
    or expected_category.nature is distinct from intent.payload->'preview'->'snapshot'->>'expectedCategoryNature'
    or category.default_key in ('salary', 'employee_bonus', 'employer_costs') then
    raise exception 'finance_preview_stale';
  end if;

  movement_id := public.record_finance_expected_payment(
    p_studio_id, p_request_id, p_item_id, p_input, p_allocation_amount
  );
  return movement_id;
end;
$$;

revoke all on function public.record_ai_finance_expected_payment(
  uuid, uuid, uuid, integer, numeric, numeric, text, text, uuid, text, date, date, uuid, uuid, jsonb, numeric
) from public, anon, authenticated, service_role;
grant execute on function public.record_ai_finance_expected_payment(
  uuid, uuid, uuid, integer, numeric, numeric, text, text, uuid, text, date, date, uuid, uuid, jsonb, numeric
) to authenticated;
