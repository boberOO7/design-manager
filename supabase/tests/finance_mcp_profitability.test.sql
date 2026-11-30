begin;
select no_plan();
create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('d7fa0000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.today() returns date language sql stable as $$select (now() at time zone 'Europe/Kyiv')::date$$;
create function pg_temp.month() returns date language sql stable as $$
  select (date_trunc('month',pg_temp.today())-interval '1 month')::date
$$;
create function pg_temp.month_end() returns date language sql stable as $$select date_trunc('month',pg_temp.today())::date-1$$;
create function pg_temp.cat(key text) returns uuid language sql stable as $$
  select id from public.finance_categories where studio_id=pg_temp.fid(1) and default_key=key
$$;
create function pg_temp.result(n integer) returns uuid language sql as $$
  select result_id from public.finance_planning_requests where studio_id=pg_temp.fid(1) and request_id=pg_temp.fid(n)
$$;
create function pg_temp.obligation() returns uuid language sql stable as $$
  select id from public.finance_obligations
  where studio_id=pg_temp.fid(1) and schedule_id=pg_temp.result(51) and period_start=pg_temp.month()
$$;
create function pg_temp.labor_version(obligation uuid) returns text language sql stable as $$
  select s->>'version' from jsonb_array_elements(public.get_finance_labor_sources(pg_temp.fid(1))) s
  where s->>'obligationId'=obligation::text
$$;

insert into public.studios(id,name) values(pg_temp.fid(1),'MCP profitability fixture');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at) values
  (pg_temp.fid(10),'authenticated','authenticated','mcp-profit-admin@example.test','{}','{}',now(),now()),
  (pg_temp.fid(11),'authenticated','authenticated','mcp-profit-employee@example.test','{}','{}',now(),now());
insert into public.profiles(id,full_name,email,system_role,is_active) values
  (pg_temp.fid(10),'Finance MCP Admin','mcp-profit-admin@example.test','admin',true),
  (pg_temp.fid(11),'Private Payroll Identity','mcp-profit-employee@example.test','employee',true);
insert into public.studio_members(studio_id,user_id,system_role,is_active) values
  (pg_temp.fid(1),pg_temp.fid(10),'admin',true),(pg_temp.fid(1),pg_temp.fid(11),'employee',true);
insert into public.finance_settings(studio_id,base_currency,cutover_date,created_by)
  values(pg_temp.fid(1),'UAH',pg_temp.month(),pg_temp.fid(10));
insert into public.finance_accounts(id,studio_id,name,currency,created_by)
  values(pg_temp.fid(20),pg_temp.fid(1),'UAH account','UAH',pg_temp.fid(10));
insert into public.projects(id,studio_id,name,total_area_m2,start_date,created_by,status) values
  (pg_temp.fid(30),pg_temp.fid(1),'Alpha project',100,pg_temp.month(),pg_temp.fid(10),'active'),
  (pg_temp.fid(31),pg_temp.fid(1),'Beta project',100,pg_temp.month(),pg_temp.fid(10),'active');

set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.fid(10)::text,true);
select public.finalize_finance_setup(pg_temp.fid(1));
reset role;
-- Model an existing book with a historic recognition start and no mid-month cutover timestamp.
update public.finance_settings set recognition_start_month=pg_temp.month() where studio_id=pg_temp.fid(1);
set local role authenticated;
select public.save_finance_schedule(pg_temp.fid(1),pg_temp.fid(51),jsonb_build_object(
  'kind','payroll','employeeId',pg_temp.fid(11),'revision',0,'name','Private payroll terms','amount','1000',
  'currency','UAH','categoryId',pg_temp.cat('salary'),'basis','net','employeePayout','1000',
  'employeeDeductions','','employerCostStatus','unknown','intervalMonths',1,'payoutDay',1,'paymentMonthOffset',0,
  'effectiveFrom',pg_temp.month(),'commitment','agreed','certainty','fixed','reason','Payroll fixture'));
select is(pg_temp.obligation(),(select id from public.finance_obligations
  where studio_id=pg_temp.fid(1) and schedule_id=pg_temp.result(51) and period_start=pg_temp.month()),
  'fixture resolves the schedule-generated obligation for its exact period');
select public.record_finance_labor_cost(pg_temp.fid(1),pg_temp.fid(61),jsonb_build_object(
  'obligationId',pg_temp.obligation(),'version',pg_temp.labor_version(pg_temp.obligation()),
  'reason','Confirm payroll fixture'));
select public.save_finance_labor_allocation(pg_temp.fid(1),pg_temp.fid(62),pg_temp.result(61),jsonb_build_object(
  'revision',0,'items',jsonb_build_array(
    jsonb_build_object('projectId',pg_temp.fid(30),'amount','666.67'),
    jsonb_build_object('projectId',pg_temp.fid(31),'amount','333.33')),'reason','Split payroll across projects'));

select is((public.get_finance_mcp_profitability(pg_temp.fid(1),pg_temp.month(),pg_temp.month_end(),null,1,1)
  ->'projects'->0->'categories'->'labor'->>'amount')::numeric,333.33::numeric,
  'project pagination preserves full-pool allocation rounding basis');
select is((public.get_finance_mcp_profitability(pg_temp.fid(1),pg_temp.month(),pg_temp.month_end(),null,1,1)
  ->'pnl'->'categories'->'labor'->>'amount')::numeric,1000::numeric,
  'studio P&L includes recognized labor once, independent of project pagination');
select ok(not (public.get_finance_mcp_profitability(pg_temp.fid(1),pg_temp.month(),pg_temp.month_end(),null,1,1)::text
  like '%Private Payroll Identity%'),'report projection does not return payroll identity');
select throws_like($$select public.get_finance_mcp_profitability(pg_temp.fid(1),pg_temp.month(),pg_temp.month()+31,null,0,50)$$,
  '%finance_input_invalid%','report query is limited to one calendar month');
select * from finish();
rollback;
