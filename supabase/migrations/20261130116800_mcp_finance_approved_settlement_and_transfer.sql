-- Construct compound ledger inputs entirely from the verified intent, including
-- nullable dates. Canonical guards retain their stale-preview and ledger locks.
create function public.record_mcp_finance_settlement() returns uuid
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
  return public.record_ai_finance_expected_payment(
    intent.studio_id,intent.id,(approved->>'expectedItemId')::uuid,
    (prepared->>'expectedVersion')::integer,(prepared->>'expectedAmount')::numeric,
    (prepared->>'expectedRemaining')::numeric,prepared->>'expectedCurrency',prepared->>'expectedDirection',
    (prepared->>'expectedCategoryId')::uuid,prepared->>'expectedDescription',
    (prepared->>'expectedDueDate')::date,(prepared->>'expectedPaymentDate')::date,
    (approved->>'accountId')::uuid,(approved->>'categoryId')::uuid,body,(approved->>'allocationAmount')::numeric
  );
end;
$$;

create function public.transfer_mcp_finance_funds() returns uuid
language plpgsql security definer set search_path='' as $$
declare
  intent public.ai_integration_action_intents;
  approved jsonb;
  prepared jsonb;
  body jsonb;
begin
  select a.* into intent from public.ai_integration_action_intents a
    where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
      and a.operation='transfer_finance_funds' and a.status='claimed' and a.guarded_write_at is not null;
  if not found then raise insufficient_privilege using message='Approved transfer required'; end if;
  approved:=intent.payload->'request';
  prepared:=intent.payload->'preview'->'snapshot';
  body:=jsonb_build_object(
    'kind','transfer','nature','transfer','date',approved->'date',
    'accountId',approved->'sourceAccountId','amount',approved->'amount',
    'destinationId',approved->'destinationAccountId','receivedAmount',approved->'receivedAmount',
    'fee',approved->'fee','fx',prepared->'fx','destinationFx',prepared->'destinationFx'
  );
  return public.record_ai_finance_transfer(
    intent.studio_id,intent.id,(approved->>'sourceAccountId')::uuid,(approved->>'destinationAccountId')::uuid,
    (prepared->>'sourceBalance')::numeric,(prepared->>'destinationBalance')::numeric,
    prepared->>'baseCurrency',body
  );
end;
$$;

revoke all on function public.record_mcp_finance_settlement(),public.transfer_mcp_finance_funds()
  from public,anon,authenticated,service_role;
grant execute on function public.record_mcp_finance_settlement(),public.transfer_mcp_finance_funds() to authenticated;

update private.ai_integration_domain_tools set mutation_endpoint='POST /rpc/record_mcp_finance_settlement'
  where operation='record_finance_expected_payment';
update private.ai_integration_domain_tools set mutation_endpoint='POST /rpc/transfer_mcp_finance_funds'
  where operation='transfer_finance_funds';

notify pgrst,'reload schema';
