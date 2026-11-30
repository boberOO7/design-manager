begin;
select no_plan();

create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('cd720000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'Europe/Kyiv')::date
$$;

insert into public.studios(id,name) values(pg_temp.fid(1),'MCP cross-currency settlement fixture');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values(pg_temp.fid(10),'authenticated','authenticated','finance-mcp-cross@example.test','{}','{}',now(),now());
insert into public.profiles(id,full_name,email,system_role,is_active)
values(pg_temp.fid(10),'Finance MCP Admin','finance-mcp-cross@example.test','admin',true);
insert into public.studio_members(studio_id,user_id,system_role,is_active)
values(pg_temp.fid(1),pg_temp.fid(10),'admin',true);
insert into public.finance_settings(studio_id,base_currency,cutover_date,created_by)
values(pg_temp.fid(1),'UAH',pg_temp.today()-1,pg_temp.fid(10));
insert into public.finance_accounts(id,studio_id,name,currency,created_by)
values(pg_temp.fid(20),pg_temp.fid(1),'USD operating','USD',pg_temp.fid(10));
insert into public.ai_integration_settings(studio_id,enabled,write_enabled)
values(pg_temp.fid(1),true,true);
insert into public.ai_integration_clients(client_id,client_name,redirect_uris)
values('finance-mcp-cross-test-client','Finance MCP cross-currency test',array['https://client.example/callback']);
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at)
values(pg_temp.fid(30),pg_temp.fid(10),pg_temp.fid(1),'finance-mcp-cross-test-client','https://studio.example',
  'https://studio.example/api/mcp',array['studioflow:read','studioflow:write','studioflow:finance:read','studioflow:finance:write'],now()+interval '1 day');

select set_config('request.jwt.claim.sub',pg_temp.fid(10)::text,true);
set local role authenticated;
select public.finalize_finance_setup(pg_temp.fid(1));

create function pg_temp.category() returns uuid language sql stable as $$
  select id from public.finance_categories where studio_id=pg_temp.fid(1) and default_key='project_payments'
$$;
create function pg_temp.expected(request_no integer,amount text) returns uuid language sql as $$
  select public.save_finance_expected_item(pg_temp.fid(1),pg_temp.fid(request_no),jsonb_build_object(
    'direction','incoming','amount',amount,'currency','EUR','categoryId',pg_temp.category(),
    'description','Cross-currency client milestone','dueDate','','expectedDate','',
    'commitment','agreed','certainty','fixed','established',true))
$$;
create function pg_temp.create_intent(intent_no integer,item_id uuid,cash text,applied text,rate text default '0.9')
returns uuid language plpgsql set search_path='' as $$
declare
  item public.finance_mcp_expected_balances;
  category public.finance_categories;
  day date := pg_temp.today();
  request jsonb;
  snapshot jsonb;
  preview jsonb;
  intent_id uuid := pg_temp.fid(intent_no);
begin
  select * into item from public.finance_mcp_expected_balances where studio_id=pg_temp.fid(1) and id=item_id;
  select * into category from public.finance_categories where studio_id=pg_temp.fid(1) and id=item.category_id;
  request:=jsonb_build_object(
    'expectedItemId',item_id,'accountId',pg_temp.fid(20),'date',day,'amount',cash,
    'settlementFxMode','manual','settlementManualRate',rate,'categoryId',category.id,
    'description','Client milestone receipt');
  snapshot:=jsonb_build_object(
    'expectedItemId',item.id,'expectedVersion',item.version,'expectedAmount',item.amount::text,
    'expectedRemaining',item.remaining_amount::text,'expectedCurrency',item.currency,
    'expectedDirection',item.direction,'expectedCategoryId',item.category_id,
    'expectedCategoryNature',category.nature,'expectedDescription',item.description,
    'expectedDueDate',item.due_date,'expectedPaymentDate',item.expected_payment_date,
    'accountId',pg_temp.fid(20),'accountCurrency','USD','appliedAmount',applied,
    'settlementFx',jsonb_build_object('rate',rate,'source','manual','effectiveDate',day),
    'baseCurrency','UAH','categoryId',category.id,'categoryName',category.name,
    'categoryNature',category.nature,
    'fx',jsonb_build_object('rate','42','source','manual','effectiveDate',day));
  preview:=jsonb_build_object('summary','Record and apply a finance payment','fields','[]'::jsonb,'snapshot',snapshot);
  insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
    operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
  values(intent_id,pg_temp.fid(30),pg_temp.fid(10),pg_temp.fid(1),pg_temp.fid(intent_no+1000),
    'record_finance_expected_payment',encode(extensions.digest(convert_to(request::text,'UTF8'),'sha256'),'hex'),
    jsonb_build_object('kind','domain','operation','record_finance_expected_payment','request',request,'preview',preview),
    'claimed',now(),now(),now()+interval '1 minute');
  return intent_id;
end
$$;

select pg_temp.expected(100,'150');
select pg_temp.expected(101,'50');
select pg_temp.expected(102,'150');
reset role;
select pg_temp.create_intent(200,
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(100)),'100','90');
select pg_temp.create_intent(201,
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(101)),'100','50');
select pg_temp.create_intent(202,
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(102)),'100','90');

select set_config('request.jwt.claim.sub',pg_temp.fid(10)::text,true);
select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(200)::text,true);
set local role authenticated;
select lives_ok($$select public.record_mcp_finance_settlement()$$,
  'approved USD payment settles the canonical EUR partial amount');
select is((select row(payment_amount,payment_currency,amount,obligation_currency,settlement_rate,settlement_source,settlement_effective_date)
  from public.finance_allocations where movement_id=(select id from public.finance_movements where request_id=pg_temp.fid(200)) and amount>0),
  row(100::numeric,'USD'::text,90::numeric,'EUR'::text,0.9::numeric,'manual'::text,pg_temp.today()),
  'partial allocation preserves separate native and obligation amounts and approved FX provenance');
select is((select row(fx_rate,reporting_amount) from public.finance_movement_entries
  where movement_id=(select id from public.finance_movements where request_id=pg_temp.fid(200)) and entry_role='primary'),
  row(42::numeric,4200::numeric),'reporting FX remains a separate snapshot from settlement FX');
select is((select recorded_balance from public.finance_account_balances where id=pg_temp.fid(20)),100::numeric,
  'USD cash ledger remains in native currency');
select is((select settled_amount from public.finance_expected_balances where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(100))),90::numeric,
  'expected balance settles in EUR obligation currency');
select is((select payload->>'operation' from public.finance_planning_requests where request_id=pg_temp.fid(200)),
  'allocate_cross','cross-currency replay is backed by the canonical allocation record');
select is((select (payload->>'paymentAmount')::numeric from public.finance_planning_requests where request_id=pg_temp.fid(200)),
  100::numeric,'canonical replay record retains the allocated native cash amount');
select lives_ok($$select public.record_mcp_finance_settlement()$$,
  'replay of the exact approved cross-currency settlement succeeds');
select is((select count(*) from public.finance_movements where request_id=pg_temp.fid(200)),1::bigint,
  'cross-currency replay does not duplicate cash');
select is((select count(*) from public.finance_allocations where movement_id=(select id from public.finance_movements where request_id=pg_temp.fid(200)) and amount>0),1::bigint,
  'cross-currency replay does not duplicate allocation');

select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(201)::text,true);
select lives_ok($$select public.record_mcp_finance_settlement()$$,
  'approved USD payment caps allocation at the smaller remaining EUR obligation');
select is((select row(payment_amount,payment_currency,amount,obligation_currency,settlement_rate)
  from public.finance_allocations where movement_id=(select id from public.finance_movements where request_id=pg_temp.fid(201)) and amount>0),
  row(55.56::numeric,'USD'::text,50::numeric,'EUR'::text,0.9::numeric),
  'capped settlement consumes only the required USD cents');
select is((select unapplied_amount from public.finance_payment_availability where id=(select id from public.finance_movements where request_id=pg_temp.fid(201))),44.44::numeric,
  'native USD remainder stays unapplied after capped EUR settlement');
select is((select settled_amount from public.finance_expected_balances where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(101))),50::numeric,
  'capped expected obligation is fully settled in EUR');

-- Tamper only with the approved FX snapshot. The canonical writer recomputes
-- the expected-currency amount, sees it no longer matches appliedAmount, and
-- rolls the posted movement back with the allocation.
reset role;
update public.ai_integration_action_intents
set payload=jsonb_set(payload,'{preview,snapshot,settlementFx,rate}','"0.91"'::jsonb)
where id=pg_temp.fid(202);
set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(202)::text,true);
select throws_like($$select public.record_mcp_finance_settlement()$$,
  '%finance_allocation_incompatible%','tampered FX cannot change the approved canonical allocation');
select is((select count(*) from public.finance_movements where request_id=pg_temp.fid(202)),0::bigint,
  'tampered FX failure rolls back the posted native-currency movement');
select is((select count(*) from public.finance_allocations where movement_id=(select id from public.finance_movements where request_id=pg_temp.fid(202))),0::bigint,
  'tampered FX failure leaves no allocation');

select * from finish();
rollback;
