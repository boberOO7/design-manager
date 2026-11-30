begin;
select no_plan();

create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('cd185000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'Europe/Kiev')::date
$$;
create function pg_temp.category(key text) returns uuid language sql stable as $$
  select id from public.finance_categories where studio_id=pg_temp.fid(1) and default_key=key
$$;
create function pg_temp.movement(request_no integer) returns uuid language sql stable as $$
  select id from public.finance_movements where studio_id=pg_temp.fid(1) and request_id=pg_temp.fid(request_no)
$$;

insert into public.studios(id,name) values(pg_temp.fid(1),'Finance MCP reversal fixture');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values(pg_temp.fid(10),'authenticated','authenticated','finance-mcp-reversal@example.test','{}','{}',now(),now());
insert into public.profiles(id,full_name,email,system_role,is_active)
values(pg_temp.fid(10),'Finance MCP Admin','finance-mcp-reversal@example.test','admin',true);
insert into public.studio_members(studio_id,user_id,system_role,is_active)
values(pg_temp.fid(1),pg_temp.fid(10),'admin',true);
insert into public.finance_settings(studio_id,base_currency,cutover_date,created_by)
values(pg_temp.fid(1),'UAH',pg_temp.today()-1,pg_temp.fid(10));
insert into public.finance_accounts(id,studio_id,name,currency,created_by)
values(pg_temp.fid(20),pg_temp.fid(1),'UAH operating','UAH',pg_temp.fid(10)),
  (pg_temp.fid(21),pg_temp.fid(1),'USD operating','USD',pg_temp.fid(10));
insert into public.ai_integration_settings(studio_id,enabled,write_enabled)
values(pg_temp.fid(1),true,true);
insert into public.ai_integration_clients(client_id,client_name,redirect_uris)
values('finance-mcp-reversal-test','Finance MCP reversal test',array['https://client.example/callback']);
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at)
values(pg_temp.fid(30),pg_temp.fid(10),pg_temp.fid(1),'finance-mcp-reversal-test','https://studio.example',
  'https://studio.example/api/mcp',array['studioflow:read','studioflow:write','studioflow:finance:read','studioflow:finance:write'],now()+interval '1 day');

select set_config('request.jwt.claim.sub',pg_temp.fid(10)::text,true);
set local role authenticated;
select public.finalize_finance_setup(pg_temp.fid(1));
reset role;
insert into public.projects(id,studio_id,name,total_area_m2,start_date,created_by,status)
values(pg_temp.fid(40),pg_temp.fid(1),'Reversal project',100,pg_temp.today(),pg_temp.fid(10),'active');
set local role authenticated;

-- An ordinary UAH receipt exercises project cash attribution and one mirrored leg.
select public.record_finance_movement(pg_temp.fid(1),pg_temp.fid(100),jsonb_build_object(
  'kind','incoming','nature','operating','date',pg_temp.today(),'accountId',pg_temp.fid(20),'amount','25',
  'category','Project payments','categoryId',pg_temp.category('project_payments'),'description','Attributed receipt',
  'fee','0','fx',null,'projectReceiptSplits',jsonb_build_array(jsonb_build_object('projectId',pg_temp.fid(40),'amount','20'))));
select public.record_finance_movement(pg_temp.fid(1),pg_temp.fid(103),jsonb_build_object(
  'kind','incoming','nature','operating','date',pg_temp.today(),'accountId',pg_temp.fid(20),'amount','10',
  'category','Project payments','categoryId',pg_temp.category('project_payments'),'description','Snapshot tamper receipt',
  'fee','0','fx',null,'projectReceiptSplits',jsonb_build_array(jsonb_build_object('projectId',pg_temp.fid(40),'amount','5'))));

-- A USD receipt partially settles an EUR obligation. Reversal must release both
-- native cash units and obligation units while retaining the original FX facts.
select public.save_finance_expected_item(pg_temp.fid(1),pg_temp.fid(101),jsonb_build_object(
  'direction','incoming','amount','150','currency','EUR','categoryId',pg_temp.category('project_payments'),
  'description','EUR client milestone','dueDate','','expectedDate','',
  'commitment','agreed','certainty','fixed','established',true));
select public.record_finance_expected_payment(pg_temp.fid(1),pg_temp.fid(102),
  (select result_id from public.finance_planning_requests where request_id=pg_temp.fid(101)),
  jsonb_build_object('kind','incoming','date',pg_temp.today(),'accountId',pg_temp.fid(21),'amount','100',
    'category','Project payments','categoryId',pg_temp.category('project_payments'),'description','USD receipt for EUR milestone',
    'fee','0','fx',jsonb_build_object('rate','42','source','manual','effectiveDate',pg_temp.today()),
    'settlementFx',jsonb_build_object('rate','0.9','source','manual','effectiveDate',pg_temp.today())),90);

reset role;
create function pg_temp.create_reversal_intent(intent_no integer,movement_id uuid,reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare request jsonb; projection jsonb; snapshot jsonb; preview jsonb; intent_id uuid:=pg_temp.fid(intent_no);
begin
  request:=jsonb_build_object('movementId',movement_id,'reason',btrim(reason));
  projection:=public.get_finance_mcp_reversal_preview(pg_temp.fid(1),movement_id);
  snapshot:=jsonb_build_object('movementId',movement_id,'canonicalDate',projection->'movement'->>'date',
    'reason',btrim(reason),'projection',projection);
  preview:=jsonb_build_object('summary','Reverse a finance movement','fields','[]'::jsonb,'snapshot',snapshot);
  insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
    operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
  values(intent_id,pg_temp.fid(30),pg_temp.fid(10),pg_temp.fid(1),pg_temp.fid(intent_no+1000),
    'reverse_finance_movement',encode(extensions.digest(convert_to(request::text,'UTF8'),'sha256'),'hex'),
    jsonb_build_object('kind','domain','operation','reverse_finance_movement','request',request,'preview',preview),
    'claimed',now(),now(),now()+interval '1 minute');
  return intent_id;
end
$$;

select pg_temp.create_reversal_intent(200,pg_temp.movement(100),'Duplicate attributed receipt');
select pg_temp.create_reversal_intent(201,pg_temp.movement(102),'Duplicate USD settlement');
select pg_temp.create_reversal_intent(202,pg_temp.movement(103),'Tamper check');

select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(200)::text,true);
set local role authenticated;
select lives_ok($$select public.record_mcp_finance_reversal()$$,
  'approved ordinary reversal posts through the canonical movement reversal');
select is((select row(kind,related_movement_id,financial_date,description) from public.finance_movements where request_id=pg_temp.fid(200)),
  row('reversal'::text,pg_temp.movement(100),pg_temp.today(),'Duplicate attributed receipt'::text),
  'ordinary reversal stores the canonical source, date, and approved reason');
select is((select sum(amount) from public.finance_movement_entries where account_id=pg_temp.fid(20)
  and movement_id in (pg_temp.movement(100),(select id from public.finance_movements where request_id=pg_temp.fid(200)))),0::numeric,
  'ordinary reversal mirrors the original UAH cash leg');
select is((select count(*) from public.finance_project_cash_net where movement_id=pg_temp.movement(100)),0::bigint,
  'ordinary reversal removes the original project cash attribution from current reporting');
select lives_ok($$select public.record_mcp_finance_reversal()$$,
  'exact approved reversal replay returns the recorded movement');
select is((select count(*) from public.finance_movements where kind='reversal' and related_movement_id=pg_temp.movement(100)),1::bigint,
  'ordinary reversal is recorded exactly once');

select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(201)::text,true);
select lives_ok($$select public.record_mcp_finance_reversal()$$,
  'approved cross-currency payment reversal posts through the canonical path');
select is((select sum(amount) from public.finance_movement_entries where account_id=pg_temp.fid(21)),0::numeric,
  'cross-currency reversal mirrors native USD cash');
select is((select row(sum(amount),sum(payment_amount)) from public.finance_allocations where movement_id=pg_temp.movement(102)),
  row(0::numeric,0::numeric),'cross-currency reversal releases EUR obligation and USD payment allocations');
select is((select settled_amount from public.finance_expected_balances where id=(select result_id from public.finance_planning_requests where request_id=pg_temp.fid(101))),
  0::numeric,'released cross-currency allocation restores the expected EUR balance');
select is((select count(*) from public.finance_movements where kind='reversal' and related_movement_id=pg_temp.movement(102)),1::bigint,
  'cross-currency source has one canonical reversal');

-- The exact source snapshot is part of the approval. Altering an account leg
-- after approval must fail closed before the canonical writer is called.
reset role;
update public.ai_integration_action_intents
set payload=jsonb_set(payload,'{preview,snapshot,projection,legs,0,accountName}','"Tampered account"'::jsonb)
where id=pg_temp.fid(202);
set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.fid(202)::text,true);
select throws_like($$select public.record_mcp_finance_reversal()$$,
  '%finance_preview_stale%','tampered source snapshot is rejected');
select is((select count(*) from public.finance_movements where request_id=pg_temp.fid(202)),0::bigint,
  'tampered source snapshot leaves no reversal row');

select set_config('studioflow_ai.domain_intent_id','',true);
select throws_ok($$select public.record_mcp_finance_reversal()$$,'42501','Approved finance reversal required',
  'reversal endpoint denies requests without a claimed action');
select * from finish();
rollback;
