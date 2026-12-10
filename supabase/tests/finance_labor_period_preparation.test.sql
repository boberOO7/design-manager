begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(28);

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('8e300000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.month_start(delta integer) returns date language sql stable as $$
  select (date_trunc('month',now() at time zone 'Europe/Kyiv')+make_interval(months=>delta))::date
$$;
create function pg_temp.workday(n integer) returns date language sql stable as $$
  select (pg_temp.month_start(-1)+d)::date from generate_series(0,9) d
  where extract(isodow from pg_temp.month_start(-1)+d)<6 order by d limit 1 offset n
$$;
create function pg_temp.period(employee integer) returns jsonb language sql stable as $$
  select p from jsonb_array_elements(public.get_finance_calculated_labor_reporting(pg_temp.id(1))->'periods') p
  where p->>'employeeId'=pg_temp.id(employee)::text and (p->>'periodStart')::date=pg_temp.month_start(-1)
$$;

insert into public.studios(id,name) values (pg_temp.id(1),'Prepared labor studio');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select pg_temp.id(n),'authenticated','authenticated','prepared-labor-'||n||'@test','{}','{}',now(),now()
from generate_series(10,12) n;
insert into public.profiles(id,full_name,email,system_role,is_active)
select pg_temp.id(n),'Prepared labor tester','prepared-labor-'||n||'@test',case when n=10 then 'admin' else 'employee' end,true
from generate_series(10,12) n;
insert into public.studio_members(studio_id,user_id,system_role,is_active,joined_at)
select pg_temp.id(1),pg_temp.id(n),case when n=10 then 'admin' else 'employee' end,true,pg_temp.month_start(-6)
from generate_series(10,12) n;
insert into public.projects(id,studio_id,name,total_area_m2,created_by,status)
values (pg_temp.id(20),pg_temp.id(1),'Prepared hours',10,pg_temp.id(10),'active'),
  (pg_temp.id(21),pg_temp.id(1),'Historical assignment',10,pg_temp.id(10),'active');
insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at)
values (pg_temp.id(20),pg_temp.id(11),'designer',0,pg_temp.month_start(-6));
insert into public.tasks(id,project_id,title,assignee_id,created_by)
values (pg_temp.id(30),pg_temp.id(20),'Prepared task',pg_temp.id(11),pg_temp.id(10)),
  (pg_temp.id(31),pg_temp.id(20),'Additional session',pg_temp.id(11),pg_temp.id(10));
insert into public.finance_settings(studio_id,base_currency,cutover_date,created_by)
values (pg_temp.id(1),'UAH',pg_temp.month_start(-3),pg_temp.id(10));
insert into public.finance_accounts(id,studio_id,name,currency,opening_balance,created_by)
values (pg_temp.id(40),pg_temp.id(1),'Test cash','UAH',0,pg_temp.id(10));
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.id(10)::text,true);
select public.finalize_finance_setup(pg_temp.id(1));
reset role;
insert into public.finance_schedules(id,studio_id,kind,employee_id,created_by)
values (pg_temp.id(50),pg_temp.id(1),'payroll',pg_temp.id(11),pg_temp.id(10));
insert into public.finance_schedule_terms(id,studio_id,schedule_id,revision,name,amount,currency,category_id,interval_months,payout_day,
  payment_month_offset,effective_from,commitment,certainty,basis,employee_payout,employee_deductions,employer_cost,employer_cost_status,reason,created_by)
values (pg_temp.id(51),pg_temp.id(1),pg_temp.id(50),1,'Prepared salary',1000,'UAH',
  (select id from public.finance_categories where studio_id=pg_temp.id(1) and default_key='salary'),1,31,0,pg_temp.month_start(-1),
  'agreed','fixed','net',1000,0,0,'fixed','Prepared labor test',pg_temp.id(10));

set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.id(11)::text,true);
select public.save_daily_work_log(pg_temp.workday(0),
  jsonb_build_array(jsonb_build_object('activity_kind','task','task_id',pg_temp.id(30),'minutes',60)));
select set_config('request.jwt.claim.sub',pg_temp.id(12)::text,true);
select public.save_daily_work_log(pg_temp.workday(0),'[]');
reset role;
select set_config('request.jwt.claim.sub',pg_temp.id(10)::text,true);

create temp table labor_before as select pg_temp.period(11) as result;
select is((select count(*) from private.finance_labor_period_work where studio_id=pg_temp.id(1)),0::bigint,
  'reading earlier data does not initialize the projection');
select is(private.refresh_finance_labor_period_work(pg_temp.id(1)),2,'backfill includes closed salary and missing-payroll periods');
select is(pg_temp.period(11),(select result from labor_before),'prepared salary result equals the live result');
select ok(not exists(select 1 from private.finance_labor_period_work
  where studio_id=pg_temp.id(1) and period_end>=pg_temp.month_start(0)), 'the open period remains live');
select is(private.refresh_finance_labor_period_work(pg_temp.id(1)),0,'matching revisions require no rebuild');
select ok(not has_table_privilege('authenticated','private.finance_labor_period_work','select')
  and not has_function_privilege('authenticated','private.refresh_finance_labor_period_work(uuid)','execute'),
  'neither stored evidence nor the worker is directly available to authenticated callers');

set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.id(11)::text,true);
select lives_ok($$select public.save_daily_work_log(pg_temp.workday(1),
  jsonb_build_array(jsonb_build_object('activity_kind','task','task_id',pg_temp.id(30),'minutes',120)))$$,
  'an employee can add work to the closed month using the normal Worklog entry point');
reset role;
select set_config('request.jwt.claim.sub',pg_temp.id(10)::text,true);

select ok((select input_revision<>private.finance_labor_work_revision(studio_id,employee_id,period_start,period_end)
  from private.finance_labor_period_work where studio_id=pg_temp.id(1) and employee_id=pg_temp.id(11)),
  'late Worklog atomically invalidates the employee’s older prepared row');
select ok((select input_revision=private.finance_labor_work_revision(studio_id,employee_id,period_start,period_end)
  from private.finance_labor_period_work where studio_id=pg_temp.id(1) and employee_id=pg_temp.id(12)),
  'an unrelated employee remains prepared');
create temp table labor_after as select pg_temp.period(11) as result;
select is((select (result->>'completedDays')::int from labor_after),2,
  'the next report includes the late submission before the worker runs');
select ok((select (a.result->'allocations'->0->>'amount')::numeric>(b.result->'allocations'->0->>'amount')::numeric
  from labor_after a cross join labor_before b),'the extra hours immediately change the calculated project cost');
select is(private.refresh_finance_labor_period_work(pg_temp.id(1)),1,'the worker refreshes only the affected period');
select is(pg_temp.period(11),(select result from labor_after),'the rebuilt projection gives the same result as live fallback');

savepoint worklog_removal;
delete from public.work_log_days where studio_id=pg_temp.id(1) and user_id=pg_temp.id(11) and work_date=pg_temp.workday(1);
select is((pg_temp.period(11)->>'completedDays')::int,1,'removing the submission invalidates the row even when minutes remain');
rollback to worklog_removal;
select is(pg_temp.period(11),(select result from labor_after),'rolling back a source edit also rolls back its invalidation');

savepoint extra_hours;
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.id(11)::text,true);
select lives_ok($$select public.save_daily_work_log(pg_temp.workday(0),jsonb_build_array(
  jsonb_build_object('activity_kind','task','task_id',pg_temp.id(30),'minutes',90),
  jsonb_build_object('activity_kind','task','task_id',pg_temp.id(31),'minutes',60)))$$,
  'the employee can correct and add entries on an already submitted historical day');
reset role;
select set_config('request.jwt.claim.sub',pg_temp.id(10)::text,true);
create temp table labor_extra as select pg_temp.period(11) as result;
select is((select (result->>'completedDays')::int from labor_extra),2,
  'extra hours on a submitted day do not create another submitted day');
select ok((select (e.result->'allocations'->0->>'amount')::numeric>(a.result->'allocations'->0->>'amount')::numeric
  from labor_extra e cross join labor_after a),
  'extra hours on the same day also change the prepared period result immediately');
select is(private.refresh_finance_labor_period_work(pg_temp.id(1)),1,'the worker prepares the correction to the already submitted day');
select is(pg_temp.period(11),(select result from labor_extra),'the prepared correction matches the live report exactly');
rollback to extra_hours;

savepoint historical_assignment;
insert into public.project_activity(studio_id,project_id,entity_type,action_type,changes,created_at)
values (pg_temp.id(1),pg_temp.id(21),'project_member','project_member_added',jsonb_build_object('member_id',pg_temp.id(11)),
  pg_temp.month_start(-1)::timestamp at time zone 'Europe/Kyiv');
select ok(pg_temp.period(11)->'projectIds' ? pg_temp.id(21)::text,
  'a historical membership change updates the project scope on missing Worklog days');
rollback to historical_assignment;

create temp table month_revisions as
select m.month,private.finance_labor_work_revision(pg_temp.id(1),pg_temp.id(11),
  pg_temp.month_start(m.month),pg_temp.month_start(m.month+1)-1) as revision
from (values (-2),(-1)) m(month);
savepoint moved_work;
update public.work_log_entries set work_date=pg_temp.month_start(-2)+2
where studio_id=pg_temp.id(1) and user_id=pg_temp.id(11) and work_date=pg_temp.workday(0);
select isnt(private.finance_labor_work_revision(pg_temp.id(1),pg_temp.id(11),pg_temp.month_start(-1),pg_temp.month_start(0)-1),
  (select revision from month_revisions where month=-1),'moving work invalidates its old month');
select isnt(private.finance_labor_work_revision(pg_temp.id(1),pg_temp.id(11),pg_temp.month_start(-2),pg_temp.month_start(-1)-1),
  (select revision from month_revisions where month=-2),'moving work also invalidates its new month');
rollback to moved_work;

insert into public.studio_days_off(studio_id,date,name,created_by)
values (pg_temp.id(1),pg_temp.workday(1),'Historical closure',pg_temp.id(10));
select ok((pg_temp.period(11)->>'expectedMinutes')::int<(select (result->>'expectedMinutes')::int from labor_after),
  'a shared historical calendar change also invalidates prepared evidence');
select is(private.refresh_finance_labor_period_work(pg_temp.id(1)),2,'a shared input rebuilds both affected employees');
delete from public.work_log_days where studio_id=pg_temp.id(1) and user_id=pg_temp.id(12) and work_date=pg_temp.workday(0);
select is(private.refresh_finance_labor_period_work(pg_temp.id(1)),1,'removing all evidence of an inferred period prunes the prepared row');
select ok(not exists(select 1 from private.finance_labor_period_work where studio_id=pg_temp.id(1) and employee_id=pg_temp.id(12)),
  'removed inferred periods leave no prepared evidence behind');
select ok(not exists(select 1 from public.finance_recognition_entries where studio_id=pg_temp.id(1))
  and not exists(select 1 from public.finance_labor_calculations where studio_id=pg_temp.id(1)),
  'preparation never posts or adds accounting history');
select * from finish();
rollback;
