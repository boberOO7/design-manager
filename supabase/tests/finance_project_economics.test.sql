begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(11);

create function pg_temp.eid(n integer) returns uuid language sql immutable as $$
  select ('8e000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid;
$$;
create function pg_temp.today() returns date language sql stable as $$
  select (now() at time zone 'Europe/Kyiv')::date;
$$;

insert into public.studios(id,name) values (pg_temp.eid(1),'Economics studio'), (pg_temp.eid(2),'Other studio');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select pg_temp.eid(n),'authenticated','authenticated','economics-'||n||'@test','{}','{}',now(),now() from generate_series(10,12) n;
insert into public.profiles(id,full_name,email,system_role,is_active)
select pg_temp.eid(n),'Economics tester','economics-'||n||'@test',case when n=11 then 'employee' else 'admin' end,true from generate_series(10,12) n;
insert into public.studio_members(studio_id,user_id,system_role,is_active) values
  (pg_temp.eid(1),pg_temp.eid(10),'admin',true), (pg_temp.eid(1),pg_temp.eid(11),'employee',true), (pg_temp.eid(2),pg_temp.eid(12),'admin',true);
insert into public.finance_settings(studio_id,base_currency,cutover_date,created_by) values
  (pg_temp.eid(1),'UAH',pg_temp.today()-30,pg_temp.eid(10)), (pg_temp.eid(2),'UAH',pg_temp.today()-30,pg_temp.eid(12));
insert into public.projects(id,studio_id,name,total_area_m2,created_by,status) values
  (pg_temp.eid(20),pg_temp.eid(1),'Submitted time',125.50,pg_temp.eid(10),'active'),
  (pg_temp.eid(21),pg_temp.eid(1),'Draft time',0,pg_temp.eid(10),'active'),
  (pg_temp.eid(22),pg_temp.eid(2),'Other project',50,pg_temp.eid(12),'active');
insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at) values
  (pg_temp.eid(20),pg_temp.eid(11),'designer',0,pg_temp.today()-3),
  (pg_temp.eid(21),pg_temp.eid(11),'designer',0,pg_temp.today()-3),
  (pg_temp.eid(22),pg_temp.eid(12),'designer',0,pg_temp.today()-3);
insert into public.tasks(id,project_id,title,assignee_id,created_by) values
  (pg_temp.eid(30),pg_temp.eid(20),'Submitted design',pg_temp.eid(11),pg_temp.eid(10)),
  (pg_temp.eid(31),pg_temp.eid(21),'Unsubmitted design',pg_temp.eid(11),pg_temp.eid(10)),
  (pg_temp.eid(32),pg_temp.eid(22),'Foreign design',pg_temp.eid(12),pg_temp.eid(12));
insert into public.work_log_entries(id,studio_id,user_id,task_id,work_date,minutes,activity_kind,internal_activity_type) values
  (pg_temp.eid(40),pg_temp.eid(1),pg_temp.eid(11),pg_temp.eid(30),pg_temp.today()-2,30,'task',null),
  (pg_temp.eid(41),pg_temp.eid(1),pg_temp.eid(11),pg_temp.eid(31),pg_temp.today()-1,120,'task',null),
  (pg_temp.eid(42),pg_temp.eid(1),pg_temp.eid(11),null,pg_temp.today()-2,15,'internal','team_walkthrough'),
  (pg_temp.eid(43),pg_temp.eid(2),pg_temp.eid(12),pg_temp.eid(32),pg_temp.today()-2,60,'task',null);
insert into public.work_log_days(studio_id,user_id,work_date) values
  (pg_temp.eid(1),pg_temp.eid(11),pg_temp.today()-2), (pg_temp.eid(2),pg_temp.eid(12),pg_temp.today()-2);
update public.work_log_entries set minutes = 75 where id = pg_temp.eid(40);
update public.work_log_days set submitted_at = submitted_at + interval '1 minute' where studio_id = pg_temp.eid(1) and user_id = pg_temp.eid(11) and work_date = pg_temp.today()-2;

-- Include a historical assignment that starts before today's membership row.
-- A same-timestamp removal wins by ID, starting at midnight Kyiv time.
insert into public.project_activity(id,studio_id,project_id,entity_type,action_type,changes,created_at) values
  (pg_temp.eid(50),pg_temp.eid(1),pg_temp.eid(21),'project_member','project_member_added',jsonb_build_object('member_id',pg_temp.eid(11)),
    ((pg_temp.today()-5)::timestamp + interval '23 hours') at time zone 'Europe/Kyiv'),
  (pg_temp.eid(51),pg_temp.eid(1),pg_temp.eid(21),'project_member','project_member_added',jsonb_build_object('member_id',pg_temp.eid(11)),
    (pg_temp.today()-4)::timestamp at time zone 'Europe/Kyiv'),
  (pg_temp.eid(52),pg_temp.eid(1),pg_temp.eid(21),'project_member','project_member_removed',jsonb_build_object('member_id',pg_temp.eid(11)),
    (pg_temp.today()-4)::timestamp at time zone 'Europe/Kyiv');

select set_eq($$select * from private.finance_employee_projects_on_days(pg_temp.eid(1),pg_temp.eid(11),array[pg_temp.today()-5,pg_temp.today()-3])$$,
  $$values (pg_temp.eid(20)), (pg_temp.eid(21))$$, 'the batch includes current fallback assignments and historically active projects');
select is_empty($$select * from private.finance_employee_projects_on_days(pg_temp.eid(1),pg_temp.eid(11),array[pg_temp.today()-4])$$,
  'the latest Kyiv-day event wins, including removals at midnight');
select is_empty($$select * from private.finance_employee_projects_on_days(pg_temp.eid(2),pg_temp.eid(11),array[pg_temp.today()-5,pg_temp.today()-3])$$,
  'the batch does not use another studio membership');
select ok(not has_function_privilege('anon','public.get_finance_project_economics(uuid,jsonb)','EXECUTE'), 'anonymous callers have no execute grant');
select ok(not has_function_privilege('authenticated','private.finance_management_report_inputs(uuid,jsonb)','EXECUTE'), 'shared input helper has no direct authenticated grant');
select ok(not has_function_privilege('authenticated','private.finance_employee_projects_on_days(uuid,uuid,date[])','EXECUTE')
  and not has_function_privilege('authenticated','private.finance_management_base_report(uuid,boolean)','EXECUTE'),
  'the batch and base report helpers have no direct authenticated grants');
set local role authenticated;
select set_config('request.jwt.claim.sub',pg_temp.eid(11)::text,true);
select throws_ok($$select public.get_finance_project_economics(pg_temp.eid(1))$$, 'P0001', 'finance_admin_required', 'an employee cannot read project economics');
select set_config('request.jwt.claim.sub',pg_temp.eid(10)::text,true);
select throws_ok($$select public.get_finance_project_economics(pg_temp.eid(2))$$, 'P0001', 'finance_admin_required', 'an admin cannot read another studio');

set local transaction_read_only = on;
with snapshot as materialized (select public.get_finance_project_economics(pg_temp.eid(1)) as report)
select is(report->'projectMetadata',jsonb_build_array(
  jsonb_build_object('id',pg_temp.eid(20),'status','active','area','125.50','completedAt',null,'trackedMinutes',75),
  jsonb_build_object('id',pg_temp.eid(21),'status','active','area','0','completedAt',null,'trackedMinutes',0)
), 'only current submitted project time appears in the read-only projection')
from snapshot;

with reports as materialized (select public.get_finance_project_economics(pg_temp.eid(1)) as overview,
  public.get_finance_management_reporting(pg_temp.eid(1)) as management)
select is(overview - 'projectMetadata', (management - array['sources','expenseAutomation','months']) || jsonb_build_object(
  'projectReporting', (management->'projectReporting') - array['receipts','events','matched','cashHistory']
), 'overview and full reporting agree on canonical economic facts') from reports;
select ok(public.get_finance_management_reporting(pg_temp.eid(1)) ?& array['months','sources','expenseAutomation'],
  'full reporting retains monthly evidence and audit queues');
select * from finish();
rollback;
