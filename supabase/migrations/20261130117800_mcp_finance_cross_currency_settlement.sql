-- Extend the guarded MCP settlement path with the same dated FX quote and
-- expected-currency amount used by canonical finance settlement.
create or replace function public.record_ai_finance_expected_payment(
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
    or (nullif(intent.payload->'request'->>'allocationAmount','')::numeric is not null and (intent.payload->'request'->>'allocationAmount')::numeric is distinct from p_allocation_amount)
    or (nullif(intent.payload->'preview'->'snapshot'->>'appliedAmount','')::numeric is not null and (intent.payload->'preview'->'snapshot'->>'appliedAmount')::numeric is distinct from p_allocation_amount)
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
    or (intent.payload->'preview'->'snapshot' ? 'settlementFx' and intent.payload->'preview'->'snapshot'->'settlementFx' is distinct from p_input->'settlementFx')
    or (not (intent.payload->'preview'->'snapshot' ? 'settlementFx') and p_input ? 'settlementFx')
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
    or intent.payload->'preview'->'snapshot'->>'accountCurrency' is distinct from account.currency
    or (account.currency is distinct from expected.currency and (
      not (intent.payload->'preview'->'snapshot' ? 'settlementFx')
      or p_input->'settlementFx' is null
      or coalesce(p_input->'settlementFx'->>'source','') not in ('manual','nbu')
      or (p_input->'settlementFx'->>'effectiveDate')::date is distinct from (p_input->>'date')::date
      or coalesce((p_input->'settlementFx'->>'rate')::numeric,0)<=0
      or (p_input->'settlementFx'->>'rate')::numeric>1000000000
      or (p_input->'settlementFx'->>'rate')::numeric<>round((p_input->'settlementFx'->>'rate')::numeric,10)
    ))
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

-- Allow only approved settlements to carry the canonical payment-currency to
-- obligation-currency quote. Older same-currency intents remain valid as-is.
create or replace function public.record_mcp_finance_settlement() returns uuid
language plpgsql security definer set search_path='' as $$
declare
  intent public.ai_integration_action_intents;
  approved jsonb;
  prepared jsonb;
  body jsonb;
begin
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
      and a.operation='record_finance_expected_payment' and a.status='claimed' and a.guarded_write_at is not null;
  if not found then raise insufficient_privilege using message='Approved settlement required'; end if;
  approved:=intent.payload->'request';
  prepared:=intent.payload->'preview'->'snapshot';
  body:=jsonb_build_object(
    'kind',prepared->'expectedDirection','nature',prepared->'categoryNature','date',approved->'date',
    'accountId',approved->'accountId','amount',approved->'amount','category',prepared->'categoryName',
    'categoryId',approved->'categoryId','description',approved->'description','fee','0','fx',prepared->'fx'
  );
  if prepared ? 'settlementFx' then body:=body||jsonb_build_object('settlementFx',prepared->'settlementFx'); end if;
  return public.record_ai_finance_expected_payment(
    intent.studio_id,intent.id,(approved->>'expectedItemId')::uuid,
    (prepared->>'expectedVersion')::integer,(prepared->>'expectedAmount')::numeric,
    (prepared->>'expectedRemaining')::numeric,prepared->>'expectedCurrency',prepared->>'expectedDirection',
    (prepared->>'expectedCategoryId')::uuid,prepared->>'expectedDescription',
    (prepared->>'expectedDueDate')::date,(prepared->>'expectedPaymentDate')::date,
    (approved->>'accountId')::uuid,(approved->>'categoryId')::uuid,body,
    coalesce((prepared->>'appliedAmount')::numeric,(approved->>'allocationAmount')::numeric)
  );
end;
$$;

revoke all on function public.record_mcp_finance_settlement() from public, anon, authenticated, service_role;
grant execute on function public.record_mcp_finance_settlement() to authenticated;

notify pgrst, 'reload schema';
