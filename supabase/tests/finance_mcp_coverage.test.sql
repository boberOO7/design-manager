begin;
select no_plan();

create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('cd200000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

insert into public.studios(id,name) values(pg_temp.fid(1),'Finance MCP coverage fixture');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
  (pg_temp.fid(10),'authenticated','authenticated','finance-mcp-admin@example.test','{}','{}',now(),now()),
  (pg_temp.fid(11),'authenticated','authenticated','finance-mcp-employee@example.test','{}','{}',now(),now());
insert into public.profiles(id,full_name,email,system_role,is_active) values
  (pg_temp.fid(10),'Finance MCP Admin','finance-mcp-admin@example.test','admin',true),
  (pg_temp.fid(11),'Finance MCP Employee','finance-mcp-employee@example.test','employee',true);
insert into public.studio_members(studio_id,user_id,system_role,is_active) values
  (pg_temp.fid(1),pg_temp.fid(10),'admin',true),
  (pg_temp.fid(1),pg_temp.fid(11),'employee',true);
insert into public.projects(id,studio_id,name,total_area_m2,start_date,created_by,status)
values (pg_temp.fid(120),pg_temp.fid(1),'MCP project cancellation',100,current_date,pg_temp.fid(10),'active');
insert into public.finance_settings(studio_id,base_currency,cutover_date,created_by)
  values(pg_temp.fid(1),'UAH',(now() at time zone 'Europe/Kyiv')::date - 1,pg_temp.fid(10));
insert into public.finance_accounts(id,studio_id,name,currency,created_by)
  values(pg_temp.fid(20),pg_temp.fid(1),'Main account','UAH',pg_temp.fid(10));
insert into public.ai_integration_settings(studio_id,enabled,write_enabled)
  values(pg_temp.fid(1),true,true);
insert into public.ai_integration_clients(client_id,client_name,redirect_uris)
  values('finance-mcp-test-client','Finance MCP test',array['https://client.example/callback']);
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at)
  values(pg_temp.fid(30),pg_temp.fid(10),pg_temp.fid(1),'finance-mcp-test-client','https://studio.example',
    'https://studio.example/api/mcp',array['studioflow:read','studioflow:write','studioflow:finance:read','studioflow:finance:write'],now()+interval '1 day');

select set_config('request.jwt.claim.sub',pg_temp.fid(10)::text,true);
set local role authenticated;
select public.finalize_finance_setup(pg_temp.fid(1));

create function pg_temp.category(key text) returns uuid language sql stable as $$
  select id from public.finance_categories where studio_id=pg_temp.fid(1) and default_key=key
$$;
create function pg_temp.expected(request_no integer, amount text, category_id uuid, description text) returns uuid
language sql as $$
  select public.save_finance_expected_item(pg_temp.fid(1),pg_temp.fid(request_no),jsonb_build_object(
    'direction',(select direction from public.finance_categories where id=category_id),
    'amount',amount,'currency','UAH','categoryId',category_id,'description',description,
    'dueDate','', 'expectedDate','', 'commitment','agreed','certainty','fixed','established',true))
$$;

select pg_temp.expected(40,'100',pg_temp.category('project_payments'),'Design payment');
select pg_temp.expected(41,'25',pg_temp.category('salary'),'Private salary item');
select pg_temp.expected(42,'30',pg_temp.category('other_expense'),'Linked employee obligation');

reset role;
insert into public.finance_obligations(id,studio_id,kind,employee_id,employee_name,period_start,period_end,created_by)
  values(pg_temp.fid(50),pg_temp.fid(1),'bonus',pg_temp.fid(11),'Private employee name',
    (now() at time zone 'Europe/Kyiv')::date,(now() at time zone 'Europe/Kyiv')::date,pg_temp.fid(10));
insert into public.finance_obligation_items(studio_id,obligation_id,expected_item_id,component)
  values(pg_temp.fid(1),pg_temp.fid(50),
    (select result_id from public.finance_planning_requests where studio_id=pg_temp.fid(1) and request_id=pg_temp.fid(42)),'bonus');

create function pg_temp.create_settlement_intent(intent_no integer,item_id uuid,amount text,allocation text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  item public.finance_mcp_expected_balances;
  category public.finance_categories;
  day date := (now() at time zone 'Europe/Kyiv')::date;
  request jsonb;
  snapshot jsonb;
  preview jsonb;
  intent_id uuid := pg_temp.fid(intent_no);
begin
  select * into item from public.finance_mcp_expected_balances where studio_id=pg_temp.fid(1) and id=item_id;
  select * into category from public.finance_categories where studio_id=pg_temp.fid(1) and id=item.category_id;
  request:=jsonb_build_object('expectedItemId',item_id,'accountId',pg_temp.fid(20),'date',day,
    'amount',amount,'allocationAmount',allocation,'categoryId',category.id,'description','Payment receipt');
  snapshot:=jsonb_build_object('expectedItemId',item.id,'expectedVersion',item.version,
    'expectedAmount',item.amount::text,'expectedRemaining',item.remaining_amount::text,
    'expectedCurrency',item.currency,'expectedDirection',item.direction,'expectedCategoryId',item.category_id,
    'expectedCategoryNature',category.nature,'expectedDescription',item.description,
    'expectedDueDate',item.due_date,'expectedPaymentDate',item.expected_payment_date,
    'accountId',pg_temp.fid(20),'accountCurrency','UAH','baseCurrency','UAH','categoryId',category.id,
    'categoryName',category.name,'categoryNature',category.nature,
    'fx',jsonb_build_object('rate','1','source','identity','effectiveDate',day));
  preview:=jsonb_build_object('summary','Record and apply a finance payment',
    'fields',jsonb_build_array(jsonb_build_object('label','Amount','value',amount||' UAH')),
    'snapshot',snapshot);
  insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
    operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
  values(intent_id,pg_temp.fid(30),pg_temp.fid(10),pg_temp.fid(1),pg_temp.fid(intent_no+100),
    'record_finance_expected_payment',encode(extensions.digest(convert_to(request::text,'UTF8'),'sha256'),'hex'),
    jsonb_build_object('kind','domain','operation','record_finance_expected_payment','request',request,'preview',preview),
    'claimed',now(),now(),now()+interval '1 minute');
  return intent_id;
end
$$;

select pg_temp.create_settlement_intent(60,
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(40)),'60','60');
select set_config('request.jwt.claim.sub',pg_temp.fid(10)::text,true);
select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(60)::text,true);
set local role authenticated;
select lives_ok($$select public.record_mcp_finance_settlement()$$,
  'approved settlement posts cash and allocation atomically');
select is((select count(*) from public.finance_movements where request_id=pg_temp.fid(60)),1::bigint,
  'approved settlement creates one cash movement');
select is((select settled_amount from public.finance_expected_balances where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(40))),60::numeric,
  'approved settlement updates the expected balance');
select lives_ok($$select public.record_mcp_finance_settlement()$$,
  'exact settlement replay returns the original cash movement');
select is((select count(*) from public.finance_movements where request_id=pg_temp.fid(60)),1::bigint,
  'exact replay does not duplicate cash');
select is((select count(*) from public.finance_allocations where movement_id=(select id from public.finance_movements where request_id=pg_temp.fid(60)) and amount>0),1::bigint,
  'exact replay does not duplicate allocation');

select pg_temp.create_settlement_intent(61,
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(40)),'50','50');
select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(61)::text,true);
select throws_like($$select public.record_mcp_finance_settlement()$$,
  '%finance_overallocation%','remaining amount is rechecked at execution');
select is((select count(*) from public.finance_movements where request_id=pg_temp.fid(61)),0::bigint,
  'failed settlement leaves no partial cash movement');

select pg_temp.expected(45,'100',pg_temp.category('project_payments'),'Unsettled design payment');
select pg_temp.create_settlement_intent(62,
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(45)),'10','10');
select public.save_finance_expected_item(pg_temp.fid(1),pg_temp.fid(44),jsonb_build_object(
  'id',(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(45)),
  'version',1,'direction','incoming','amount','120','currency','UAH','categoryId',pg_temp.category('project_payments'),
  'description','Unsettled design payment','dueDate','','expectedDate','','commitment','agreed','certainty','fixed','established',true));
select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(62)::text,true);
select throws_like($$select public.record_mcp_finance_settlement()$$,
  '%finance_preview_stale%','changed expected item invalidates its approved preview');
select is((select count(*) from public.finance_movements where request_id=pg_temp.fid(62)),0::bigint,
  'stale preview leaves no ledger entry');

select pg_temp.create_settlement_intent(63,
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(40)),'10','10');
select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(63)::text,true);
select throws_like($$select public.record_ai_finance_expected_payment(
  pg_temp.fid(1),pg_temp.fid(63),(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(40)),
  1,100,100,'UAH','incoming',pg_temp.category('project_payments'),'Design payment',null,null,pg_temp.fid(20),
  pg_temp.category('project_payments'),jsonb_build_object('kind','incoming','nature','operating','date',(now() at time zone 'Europe/Kyiv')::date,
    'accountId',pg_temp.fid(20),'amount','11','category','Project payments','categoryId',pg_temp.category('project_payments'),
    'description','Tampered','fee','0','fx',jsonb_build_object('rate','1','source','identity','effectiveDate',(now() at time zone 'Europe/Kyiv')::date)),10)$$,
  '%Invalid approved finance settlement intent%','payload tampering is rejected');

-- RLS-backed MCP projections remove sensitive rows before the caller pages them.
select is((select count(*) from public.finance_mcp_expected_balances where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(41))),0::bigint,
  'salary category expectations are absent from MCP results');
select is((select count(*) from public.finance_mcp_expected_balances where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(42))),0::bigint,
  'employee-linked expectations are absent from MCP results');
select public.record_finance_movement(pg_temp.fid(1),pg_temp.fid(70),jsonb_build_object(
  'kind','outgoing','date',(now() at time zone 'Europe/Kyiv')::date,'accountId',pg_temp.fid(20),'amount','5',
  'category','Rent','categoryId',pg_temp.category('rent'),'description','Payroll-backed cash','fee','0','fx',null));
select public.record_finance_movement(pg_temp.fid(1),pg_temp.fid(71),jsonb_build_object(
  'kind','outgoing','date',(now() at time zone 'Europe/Kyiv')::date,'accountId',pg_temp.fid(20),'amount','7',
  'category','Salary','categoryId',pg_temp.category('salary'),'description','Salary cash','fee','0','fx',null));
reset role;
insert into public.finance_payroll_cash(studio_id,movement_id,employee_id,obligation_id,credit_currency,
  credit_amount,credit_rate,credit_source,created_by)
values(pg_temp.fid(1),(select id from public.finance_movements where request_id=pg_temp.fid(70)),pg_temp.fid(11),pg_temp.fid(50),'UAH',1,1,'identity',pg_temp.fid(10));
set local role authenticated;
select is((select count(*) from public.finance_mcp_movements where id=(select id from public.finance_movements where request_id=pg_temp.fid(70))),0::bigint,
  'payroll-linked movements are absent from MCP results');
select is((select count(*) from public.finance_mcp_movements where id=(select id from public.finance_movements where request_id=pg_temp.fid(60))),1::bigint,
  'ordinary incoming payment remains visible');
select ok(not exists(select 1 from jsonb_array_elements(public.get_finance_mcp_actuals(
  pg_temp.fid(1),(now() at time zone 'Europe/Kyiv')::date,(now() at time zone 'Europe/Kyiv')::date,'category',0,100)->'groups') grouped
  where grouped->>'category_id'=pg_temp.category('salary')::text),
  'aggregated actuals omit salary-category values');
select ok(not exists(select 1 from jsonb_array_elements(public.get_finance_mcp_actuals(
  pg_temp.fid(1),(now() at time zone 'Europe/Kyiv')::date,(now() at time zone 'Europe/Kyiv')::date,'category',0,100)->'groups') grouped
  where (grouped->>'amount')::numeric=-5),
  'aggregated actuals omit payroll-linked cash even when its category is non-sensitive');

create function pg_temp.receipt_body(amount text) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'kind','incoming','nature','operating','date',(now() at time zone 'Europe/Kyiv')::date,
    'accountId',pg_temp.fid(20),'amount',amount,'category','Project payments','categoryId',pg_temp.category('project_payments'),
    'description','Approved receipt','fee','0',
    'fx',jsonb_build_object('rate','1','source','identity','effectiveDate',(now() at time zone 'Europe/Kyiv')::date)
  )
$$;
reset role;
insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,operation,
  request_hash,payload,status,decided_at,guarded_write_at,expires_at)
select pg_temp.fid(64),pg_temp.fid(30),pg_temp.fid(10),pg_temp.fid(1),pg_temp.fid(164),'record_finance_movement',
  encode(extensions.digest(convert_to(body::text,'UTF8'),'sha256'),'hex'),
  jsonb_build_object(
    'kind','domain','operation','record_finance_movement',
    'request',body-array['fx','fee','nature','category'],
    'preview',jsonb_build_object('snapshot',jsonb_build_object(
      'baseCurrency','UAH','accountName','Main account','accountCurrency','UAH',
      'categoryName','Project payments','categoryNature','operating','fx',body->'fx','projectAttributions','[]'::jsonb
    ))
  ),'claimed',now(),now(),now()+interval '1 minute'
from (select pg_temp.receipt_body('42') as body) prepared;
select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(64)::text,true);
set local role authenticated;
select throws_ok($$select public.record_mcp_finance_movement(pg_temp.fid(1),pg_temp.fid(64),pg_temp.receipt_body('43'))$$,
  '42501','Finance movement differs from the approved action','a receipt with a changed amount cannot post under approval');
select is((select count(*) from public.finance_movements where request_id=pg_temp.fid(64)),0::bigint,
  'the declined altered amount leaves the cash ledger unchanged');
select lives_ok($$select public.record_mcp_finance_movement(pg_temp.fid(1),pg_temp.fid(64),pg_temp.receipt_body('42'))$$,
  'the exact approved receipt is accepted by the normal ledger writer');

reset role;
create function pg_temp.create_expected_cancellation_intent(intent_no integer,item_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare item public.finance_mcp_expected_balances; category public.finance_categories;
  request jsonb; snapshot jsonb; preview jsonb;
begin
  select * into item from public.finance_mcp_expected_balances where studio_id=pg_temp.fid(1) and id=item_id;
  select * into category from public.finance_categories where studio_id=pg_temp.fid(1) and id=item.category_id;
  request:=jsonb_build_object('id',item.id,'version',item.version,'direction',item.direction,'amount',item.amount::text,
    'currency',item.currency,'categoryId',item.category_id,'description',item.description,'dueDate',coalesce(item.due_date::text,''),
    'expectedDate',coalesce(item.expected_payment_date::text,''),'commitment','cancelled','certainty',item.certainty,'established',false);
  snapshot:=jsonb_build_object('id',item.id,'version',item.version,'currentRemaining',item.remaining_amount::text,
    'categoryId',item.category_id,'categoryDirection',item.direction,'categoryNature',category.nature,
    'categoryName',category.name,'currency',item.currency);
  preview:=jsonb_build_object('summary','Cancel an expected finance payment','fields','[]'::jsonb,'snapshot',snapshot);
  insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,operation,request_hash,
    payload,status,decided_at,guarded_write_at,expires_at)
  values(pg_temp.fid(intent_no),pg_temp.fid(30),pg_temp.fid(10),pg_temp.fid(1),pg_temp.fid(intent_no+100),
    'save_finance_expected_item',encode(extensions.digest(convert_to(request::text,'UTF8'),'sha256'),'hex'),
    jsonb_build_object('kind','domain','operation','save_finance_expected_item','request',request,'preview',preview),
    'claimed',now(),now(),now()+interval '1 minute');
  return pg_temp.fid(intent_no);
end
$$;

create function pg_temp.expected_cancellation_request(intent_no integer)
returns jsonb language sql stable security definer set search_path='' as $$
  select payload->'request' from public.ai_integration_action_intents where id=pg_temp.fid(intent_no)
$$;

select pg_temp.create_expected_cancellation_intent(90,
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(40)));
select pg_temp.create_expected_cancellation_intent(91,
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(45)));
set local role authenticated;
select public.save_finance_expected_item(pg_temp.fid(1),pg_temp.fid(92),jsonb_build_object(
  'id',(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(45)),
  'version',(select version from public.finance_mcp_expected_balances where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(45))),
  'direction','incoming','amount','121','currency','UAH','categoryId',pg_temp.category('project_payments'),
  'description','Unsettled design payment','dueDate','','expectedDate','','commitment','agreed','certainty','fixed','established',true));
select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(90)::text,true);
select lives_ok($$select public.save_mcp_finance_expected_item(pg_temp.fid(1),pg_temp.fid(90),
  pg_temp.expected_cancellation_request(90))$$,
  'an approved ordinary cancellation can cancel an already-settled expectation');
select is((select commitment from public.finance_expected_items where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(40))),
  'cancelled','ordinary cancellation updates the expected item through the canonical saver');

select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(91)::text,true);
select throws_like($$select public.save_mcp_finance_expected_item(pg_temp.fid(1),pg_temp.fid(91),
  pg_temp.expected_cancellation_request(91))$$,
  '%finance_preview_stale%','an expected payment changed after preparation rejects cancellation');
select is((select commitment from public.finance_expected_items where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(45))),
  'agreed','a stale cancellation leaves the expected item unchanged');

select public.save_finance_project_terms(pg_temp.fid(1),pg_temp.fid(93),pg_temp.fid(120),
  jsonb_build_object('stream','design','revision',0,'mode','design','amount','500','currency','UAH','reason','MCP test agreement'));
select public.save_finance_project_item(pg_temp.fid(1),pg_temp.fid(94),pg_temp.fid(120),jsonb_build_object(
  'stream','design','item',jsonb_build_object('direction','incoming','amount','100','currency','UAH',
    'categoryId',pg_temp.category('project_payments'),'description','Retained project payment',
    'dueDate','','expectedDate','','commitment','agreed','certainty','fixed','established',true)));
select public.record_finance_movement(pg_temp.fid(1),pg_temp.fid(95),jsonb_build_object(
  'kind','incoming','nature','operating','date',(now() at time zone 'Europe/Kiev')::date,'accountId',pg_temp.fid(20),
  'amount','25','category','Project payments','categoryId',pg_temp.category('project_payments'),
  'description','Partial project receipt','fee','0','fx',jsonb_build_object('rate','1','source','identity',
    'effectiveDate',(now() at time zone 'Europe/Kiev')::date)));
select public.allocate_finance_payment(pg_temp.fid(1),pg_temp.fid(96),
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(94)),
  (select id from public.finance_movements where request_id=pg_temp.fid(95)),25);
select public.save_finance_project_item(pg_temp.fid(1),pg_temp.fid(97),pg_temp.fid(120),jsonb_build_object(
  'stream','design','item',jsonb_build_object('direction','incoming','amount','100','currency','UAH',
    'categoryId',pg_temp.category('project_payments'),'description','Stale project payment',
    'dueDate','','expectedDate','','commitment','agreed','certainty','fixed','established',true)));

reset role;
create function pg_temp.create_project_cancellation_intent(intent_no integer,item_id uuid,retain boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare item public.finance_mcp_expected_balances; request jsonb; snapshot jsonb; preview jsonb;
begin
  select * into item from public.finance_mcp_expected_balances where studio_id=pg_temp.fid(1) and id=item_id;
  request:=jsonb_build_object('itemId',item.id,'version',item.version,'reason','Client cancelled the project',
    'retainSettlement',retain);
  snapshot:=jsonb_build_object('version',item.version,'amount',item.amount::text,
    'settledAmount',item.settled_amount::text,'remainingAmount',item.remaining_amount::text,
    'commitment',item.commitment,'projectId',item.project_id);
  preview:=jsonb_build_object('summary','Cancel a project payment expectation','fields','[]'::jsonb,'snapshot',snapshot);
  insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
    operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
  values(pg_temp.fid(intent_no),pg_temp.fid(30),pg_temp.fid(10),pg_temp.fid(1),pg_temp.fid(intent_no+100),
    'cancel_finance_project_expectation',encode(extensions.digest(convert_to(request::text,'UTF8'),'sha256'),'hex'),
    jsonb_build_object('kind','domain','operation','cancel_finance_project_expectation','request',request,'preview',preview),
    'claimed',now(),now(),now()+interval '1 minute');
  return pg_temp.fid(intent_no);
end
$$;

select pg_temp.create_project_cancellation_intent(98,
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(94)),true);
select pg_temp.create_project_cancellation_intent(99,
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(97)),false);
set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(98)::text,true);
select lives_ok($$select public.cancel_mcp_finance_project_expectation()$$,
  'approved project cancellation retains a paid amount through the canonical handler');
select is((select commitment from public.finance_expected_items where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(94))),
  'cancelled','project cancellation marks the original expected item cancelled');
select is((select amount from public.finance_expected_items where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(98))),
  25::numeric,'project cancellation preserves the paid amount as a separate expectation');

select public.save_finance_project_item(pg_temp.fid(1),pg_temp.fid(100),pg_temp.fid(120),jsonb_build_object(
  'stream','design','item',jsonb_build_object('id',(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(97)),
    'version',(select version from public.finance_mcp_expected_balances where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(97))),
    'direction','incoming','amount','100','currency','UAH','categoryId',pg_temp.category('project_payments'),
    'description','Changed after preview','dueDate','','expectedDate','','commitment','agreed','certainty','fixed','established',true)));
select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(99)::text,true);
select throws_like($$select public.cancel_mcp_finance_project_expectation()$$,
  '%finance_preview_stale%','stale project cancellation is rejected before canonical mutation');
select is((select commitment from public.finance_expected_items where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(97))),
  'agreed','stale project cancellation leaves the changed payment active');

select set_config('studioflow_ai.domain_intent_id','',true);
select throws_ok($$select public.record_mcp_finance_settlement()$$,'42501','Approved settlement required',
  'the public settlement endpoint requires an approval context');
select throws_like($$select public.record_ai_finance_expected_payment(
  pg_temp.fid(1),pg_temp.fid(80),(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(40)),
  1,120,60,'UAH','incoming',pg_temp.category('project_payments'),'Design payment',null,null,pg_temp.fid(20),
  pg_temp.category('project_payments'),jsonb_build_object('kind','incoming','nature','operating','date',(now() at time zone 'Europe/Kyiv')::date,
    'accountId',pg_temp.fid(20),'amount','10','category','Project payments','categoryId',pg_temp.category('project_payments'),
    'description','Payment receipt','fee','0','fx',jsonb_build_object('rate','1','source','identity','effectiveDate',(now() at time zone 'Europe/Kyiv')::date)),10)$$,
  '%Invalid approved finance settlement intent%','a settlement without the claimed approval intent is rejected');
select throws_ok($$select public.cancel_mcp_finance_project_expectation()$$,'42501',
  'An approved project payment cancellation is required','project cancellation endpoint rejects calls without an approved intent');

select * from finish();
rollback;
