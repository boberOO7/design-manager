begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);

create function pg_temp.fid(n integer) returns uuid language sql immutable as $$
  select ('9b000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

create function pg_temp.edit_task(task uuid, target_stage text, included boolean)
returns void language sql as $$
  select public.update_task_details_with_collaborators(task, jsonb_build_object(
    'title', title, 'description', description, 'priority', priority, 'assignee_id', assignee_id,
    'progress_weight', progress_weight, 'completed_area_m2', completed_area_m2,
    'stage', target_stage, 'include_in_productivity', included
  )) from public.tasks where id=task
$$;

insert into public.studios(id,name) values (pg_temp.fid(1),'Task inclusion test');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select pg_temp.fid(n),'authenticated','authenticated','inclusion-'||n||'@example.test','{}','{}',now(),now()
from generate_series(10,11) n;
insert into public.profiles(id,full_name,email,system_role) values
  (pg_temp.fid(10),'Inclusion admin','inclusion-10@example.test','admin'),
  (pg_temp.fid(11),'Inclusion employee','inclusion-11@example.test','employee');
insert into public.studio_members(studio_id,user_id,system_role) values
  (pg_temp.fid(1),pg_temp.fid(10),'admin'), (pg_temp.fid(1),pg_temp.fid(11),'employee');
insert into public.projects(id,studio_id,name,project_type,total_area_m2,status,start_date,created_by) values
  (pg_temp.fid(20),pg_temp.fid(1),'Task inclusion project','private',100,'active',current_date,pg_temp.fid(10));
insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at) values
  (pg_temp.fid(20),pg_temp.fid(11),'designer',0,current_date);
insert into public.finance_settings(studio_id,base_currency,cutover_date,created_by) values
  (pg_temp.fid(1),'UAH',date_trunc('month',now() at time zone 'Europe/Kyiv')::date,pg_temp.fid(10));
insert into public.finance_accounts(id,studio_id,name,currency,opening_balance,created_by) values
  (pg_temp.fid(21),pg_temp.fid(1),'Bank','UAH',100000,pg_temp.fid(10));
insert into public.tasks(id,project_id,stage,title,status,assignee_id,created_by) values
  (pg_temp.fid(30),pg_temp.fid(20),'stage_1','Design A','todo',pg_temp.fid(11),pg_temp.fid(10)),
  (pg_temp.fid(31),pg_temp.fid(20),'stage_1','Design B','todo',pg_temp.fid(11),pg_temp.fid(10)),
  (pg_temp.fid(32),pg_temp.fid(20),'stage_4','Client support','todo',pg_temp.fid(11),pg_temp.fid(10));

select set_config('request.jwt.claim.sub',pg_temp.fid(10)::text,true);
set local role authenticated;
select ok((select include_in_productivity from public.tasks where id=pg_temp.fid(30)),
  'existing and default task configuration counts m²');
select lives_ok($$select pg_temp.edit_task(pg_temp.fid(32),'stage_4',false)$$,
  'admin can exclude an unfinished task');
select lives_ok($$select public.update_task_details_with_collaborators(pg_temp.fid(32), jsonb_build_object(
  'title','Client support','priority','normal','progress_weight',1,'assignee_id',pg_temp.fid(11),'stage','stage_1'
))$$, 'a move can omit the stored setting');
select ok((select not include_in_productivity and stage='stage_1' from public.tasks where id=pg_temp.fid(32)),
  'the excluded task keeps its setting when moved from Stage 4 to Stage 1');

select set_config('test.task_inclusion.visual', public.create_task_with_checklist(jsonb_build_object(
  'project_id',pg_temp.fid(20),'stage','stage_2','title','Visualization support','priority','normal',
  'assignee_id',pg_temp.fid(11),'completed_area_m2',7,'include_in_productivity',false
))::text,true);
select ok((select not include_in_productivity and completed_area_m2=7
  from public.tasks where id=current_setting('test.task_inclusion.visual')::uuid),
  'creation saves exclusion and preserves task area for progress');
select results_eq(
  $$select w.area_m2 from public.get_direction_productivity_workload(array[pg_temp.fid(20)]) w
    join public.tasks t on t.id=w.task_id order by t.title$$,
  $$values (0::numeric), (10::numeric), (10::numeric), (0::numeric)$$,
  'workload estimates exclude support tasks and split the full design share');
select public.save_stage_task_structure(pg_temp.fid(20),'stage_1','[]',jsonb_build_array(jsonb_build_object(
  'title','Copy of client support','source_task_id',pg_temp.fid(32),'checklist_template_id',null,
  'completed_area_m2',null
)),'{}');
select ok((select not include_in_productivity from public.tasks
  where project_id=pg_temp.fid(20) and title='Copy of client support'), 'a duplicate inherits its task setting');

select set_config('test.task_inclusion.template',public.save_project_template(
  pg_temp.fid(1),'private','Client support template',true,false,
  '[{"stage":"stage_4","title":"Template support","priority":"normal","include_in_productivity":false}]'
)::text,true);
select ok((select not include_in_productivity from public.project_template_tasks
  where template_id=current_setting('test.task_inclusion.template')::uuid), 'template save persists exclusion');
select public.save_project_template(
  pg_temp.fid(1),'private','Client support template',true,false,
  (select jsonb_agg(jsonb_build_object('id',id,'stage',stage,'title',title,'priority',priority))
   from public.project_template_tasks where template_id=current_setting('test.task_inclusion.template')::uuid),
  p_template_id=>current_setting('test.task_inclusion.template')::uuid
);
select ok((select not include_in_productivity from public.project_template_tasks
  where template_id=current_setting('test.task_inclusion.template')::uuid),
  'a template save referencing the existing task ID preserves its exclusion');
select is(public.apply_project_template_stage(
  pg_temp.fid(20),current_setting('test.task_inclusion.template')::uuid,'stage_4','stage_3'
), 1, 'the template stage can be appended to a different existing stage');
select ok((select not include_in_productivity and stage='stage_3' from public.tasks
  where project_id=pg_temp.fid(20) and title='Template support'), 'appended task inherits exclusion');
select set_config('test.task_inclusion.new_project',public.create_project_from_template(jsonb_build_object(
  'studio_id',pg_temp.fid(1),'name','Project from task inclusion template','country_code','UA',
  'total_area_m2',100,'priority','normal','start_date',current_date
),p_template_id=>current_setting('test.task_inclusion.template')::uuid)::text,true);
select ok((select not include_in_productivity from public.tasks
  where project_id=current_setting('test.task_inclusion.new_project')::uuid and title='Template support'),
  'a new project inherits template exclusion');

select set_config('request.jwt.claim.sub',pg_temp.fid(11)::text,true);
select throws_ok($$update public.tasks set include_in_productivity=false where id=pg_temp.fid(30)$$,
  '42501',null,'assignee cannot bypass administrator-only edit via table update');
select throws_like($$select pg_temp.edit_task(pg_temp.fid(30),'stage_1',false)$$,
  '%Only active studio administrators%', 'assignee cannot bypass administrator-only edit via RPC');

update public.tasks set status='completed' where id in (
  pg_temp.fid(30),pg_temp.fid(31),pg_temp.fid(32),current_setting('test.task_inclusion.visual')::uuid
);
select set_config('request.jwt.claim.sub',pg_temp.fid(10)::text,true);
select results_eq(
  $$select a.credited_area_m2 from public.productivity_attributions a join public.tasks t on t.id=a.task_id
    where a.project_id=pg_temp.fid(20) and a.voided_at is null order by t.title$$,
  $$values (0::numeric), (10::numeric), (10::numeric), (0::numeric)$$,
  'completion preserves the full share for design tasks and records both zero-area completions');
select throws_ok($$select pg_temp.edit_task(pg_temp.fid(32),'stage_1',true)$$,
  'P0001','task_productivity_locked','a recorded completion locks the setting');
select lives_ok($$select public.update_task_correction(pg_temp.fid(30),'cancel_completion')$$,
  'admin can reopen a completed design task');
select throws_ok($$select pg_temp.edit_task(pg_temp.fid(30),'stage_1',false)$$,
  'P0001','task_productivity_locked','a reopened task retains the historical setting');
select is((select area_m2 from public.get_direction_productivity_workload(array[pg_temp.fid(20)])
  where task_id=pg_temp.fid(30)),10::numeric,'reopened workload shows the historical area');
update public.tasks set status='completed' where id=pg_temp.fid(30);
select is((select credited_area_m2 from public.productivity_attributions
  where task_id=pg_temp.fid(30) and voided_at is null),10::numeric,'recompletion restores the historical area');

select public.finalize_finance_setup(pg_temp.fid(1));
select public.save_finance_schedule(pg_temp.fid(1),pg_temp.fid(50),jsonb_build_object(
  'kind','payroll','employeeId',pg_temp.fid(11),'revision',0,'name','Task inclusion payroll',
  'payMethod','per_m2','ratePerM2','100','amount','','currency','UAH','basis','net','employeePayout','',
  'categoryId',(select id from public.finance_categories where studio_id=pg_temp.fid(1) and default_key='salary'),
  'employeeDeductions','0','employerCost','0','employerCostStatus','fixed','intervalMonths',1,'payoutDay',10,
  'paymentMonthOffset',1,'effectiveFrom',date_trunc('month',now() at time zone 'Europe/Kyiv')::date,
  'commitment','agreed','certainty','fixed','reason','Task area test'
));
select set_config('test.task_inclusion.payroll', public.get_finance_payroll_period(
  pg_temp.fid(1),(select id from public.finance_obligations where studio_id=pg_temp.fid(1)
    and employee_id=pg_temp.fid(11) and kind='payroll' and period_start=date_trunc('month',now() at time zone 'Europe/Kyiv')::date)
)->>'current',true);
select is((current_setting('test.task_inclusion.payroll')::jsonb->>'area')::numeric,20::numeric,
  'piecework payroll uses the same 20 credited square meters');
select is(jsonb_array_length(current_setting('test.task_inclusion.payroll')::jsonb->'sources'),2,
  'piecework payroll sources include only the two credited design tasks');

select * from finish();
rollback;
