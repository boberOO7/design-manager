begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(45);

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

insert into public.studios(id,name) values (pg_temp.fid(1),'Task inclusion test'), (pg_temp.fid(2),'Other studio');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select pg_temp.fid(n),'authenticated','authenticated','inclusion-'||n||'@example.test','{}','{}',now(),now()
from generate_series(10,12) n;
insert into public.profiles(id,full_name,email,system_role) values
  (pg_temp.fid(10),'Inclusion admin','inclusion-10@example.test','admin'),
  (pg_temp.fid(11),'Inclusion employee','inclusion-11@example.test','employee'),
  (pg_temp.fid(12),'Other admin','inclusion-12@example.test','admin');
insert into public.studio_members(studio_id,user_id,system_role) values
  (pg_temp.fid(1),pg_temp.fid(10),'admin'), (pg_temp.fid(1),pg_temp.fid(11),'employee'),
  (pg_temp.fid(2),pg_temp.fid(12),'admin');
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
select set_config('request.jwt.claim.sub',pg_temp.fid(11)::text,true);
select throws_like($$select public.update_task_details_with_collaborators(pg_temp.fid(30),'{"include_in_productivity":false}')$$,
  '%Only active studio administrators%', 'an employee cannot change completed-task area accounting');
select set_config('request.jwt.claim.sub',pg_temp.fid(12)::text,true);
select throws_like($$select public.update_task_details_with_collaborators(pg_temp.fid(30),'{"include_in_productivity":false}')$$,
  '%Only active studio administrators%', 'an administrator cannot change another studio’s completed credit');
select set_config('request.jwt.claim.sub',pg_temp.fid(10)::text,true);

create temporary table completion_before as select id,completed_at,credited_area_m2,contributor_id
  from public.productivity_attributions where task_id=pg_temp.fid(30);
select lives_ok($$select public.update_task_details_with_collaborators(pg_temp.fid(30),'{"include_in_productivity":false}')$$,
  'admin can exclude a completed task through the accounting-only RPC');
select ok((select status='completed' and not include_in_productivity from public.tasks where id=pg_temp.fid(30)),
  'exclusion preserves the task’s status');
select ok((select area_excluded and voided_at is null from public.productivity_attributions where task_id=pg_temp.fid(30)),
  'the active completion remains countable while its area is excluded');
select ok(exists(select 1 from public.project_activity where entity_id=pg_temp.fid(30)
  and actor_id=pg_temp.fid(10) and changes#>>'{include_in_productivity,to}'='false'),
  'the correction is recorded with its administrator actor');
select is((select effective_area_m2 from public.productivity_attributions where task_id=pg_temp.fid(31)),
  20::numeric, 'the sole included completion receives the excluded share');
select pg_temp.edit_task((select id from public.tasks where project_id=pg_temp.fid(20) and title='Copy of client support'),'stage_1',true);
select is((select w.area_m2 from public.get_direction_productivity_workload(array[pg_temp.fid(20)]) w
  join public.tasks t on t.id=w.task_id where t.title='Copy of client support'),5::numeric,
  'an open included task shares the released area with the completed task');
update public.tasks set assignee_id=pg_temp.fid(11) where project_id=pg_temp.fid(20) and title='Copy of client support';
update public.tasks set status='completed' where project_id=pg_temp.fid(20) and title='Copy of client support';
select is((select a.effective_area_m2 from public.productivity_attributions a join public.tasks t on t.id=a.task_id
  where t.project_id=pg_temp.fid(20) and t.title='Copy of client support'),5::numeric,
  'the pending share is awarded once and matches workload');
select public.update_task_details_with_collaborators(pg_temp.fid(30),'{"include_in_productivity":true}');
select is((select a.effective_area_m2 from public.productivity_attributions a join public.tasks t on t.id=a.task_id
  where t.project_id=pg_temp.fid(20) and t.title='Copy of client support'),0::numeric,
  're-enabling the donor reclaims the transferred area even after another task completes');
select is((select sum(effective_area_m2) from public.productivity_attributions where project_id=pg_temp.fid(20) and voided_at is null),
  20::numeric, 'the allocation never spends the released area twice');
select public.update_task_details_with_collaborators(
  (select id from public.tasks where project_id=pg_temp.fid(20) and title='Copy of client support'),
  '{"include_in_productivity":false}');
select public.update_task_details_with_collaborators(pg_temp.fid(30),'{"include_in_productivity":false}');

select lives_ok($$select public.update_task_correction(pg_temp.fid(30),'cancel_completion')$$,
  'admin can reopen an excluded completed design task');
select is((select area_m2 from public.get_direction_productivity_workload(array[pg_temp.fid(20)])
  where task_id=pg_temp.fid(30)),0::numeric,'reopened workload respects the exclusion');
select pg_temp.edit_task(pg_temp.fid(30),'stage_1',true);
select is((select area_m2 from public.get_direction_productivity_workload(array[pg_temp.fid(20)])
  where task_id=pg_temp.fid(30)),10::numeric,'a reopened task can restore its historical workload');
select pg_temp.edit_task(pg_temp.fid(30),'stage_1',false);
update public.tasks set status='completed' where id=pg_temp.fid(30);
select ok((select area_excluded and voided_at is null from public.productivity_attributions where task_id=pg_temp.fid(30)),
  'recompletion retains the exclusion without duplicating credit');
select results_eq(
  $$select id,completed_at,credited_area_m2,contributor_id from public.productivity_attributions where task_id=pg_temp.fid(30)$$,
  $$select id,completed_at,credited_area_m2,contributor_id from completion_before$$,
  'the original completion identity, amount, date and contributor stay fixed');
select public.update_task_details_with_collaborators(pg_temp.fid(30),'{"include_in_productivity":true}');
select ok((select not area_excluded and credited_area_m2=10 from public.productivity_attributions where task_id=pg_temp.fid(30)),
  're-enabling restores the originally credited area');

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

create function pg_temp.payroll_period() returns jsonb language sql as $$
  select public.get_finance_payroll_period(pg_temp.fid(1),id) from public.finance_obligations
  where studio_id=pg_temp.fid(1) and employee_id=pg_temp.fid(11) and kind='payroll'
    and period_start=date_trunc('month',now() at time zone 'Europe/Kyiv')::date
$$;
select public.update_task_details_with_collaborators(pg_temp.fid(31),'{"include_in_productivity":false}');
set constraints finance_piecework_attribution_refresh immediate;
select is((pg_temp.payroll_period()->'current'->>'area')::numeric,20::numeric,
  'the live payroll basis uses the redistributed area');
select results_eq(
  $$select (source->>'area')::numeric from jsonb_array_elements(pg_temp.payroll_period()->'current'->'sources') source$$,
  $$values (20::numeric)$$,'only the eligible completion funds the draft payout');
select public.update_task_details_with_collaborators(pg_temp.fid(31),'{"include_in_productivity":true}');
select public.confirm_finance_payroll_earning(pg_temp.fid(1),pg_temp.fid(51),jsonb_build_object(
  'obligationId',pg_temp.payroll_period()->>'obligationId','revision',0,'digest',pg_temp.payroll_period()->'current'->>'digest',
  'finalAmount','2000','reason','Approved test payroll'
));
select public.record_finance_expected_payment(pg_temp.fid(1),pg_temp.fid(52),
  (pg_temp.payroll_period()->>'expectedItemId')::uuid,jsonb_build_object(
    'kind','outgoing','date',(now() at time zone 'Europe/Kyiv')::date,'amount','500','accountId',pg_temp.fid(21),
    'categoryId',(select id from public.finance_categories where studio_id=pg_temp.fid(1) and default_key='salary')),500);
select public.update_task_details_with_collaborators(pg_temp.fid(31),'{"include_in_productivity":false}');
select is((pg_temp.payroll_period()->>'sourceChanged')::boolean,true,'an exclusion changes the reviewed payroll basis');
select is((pg_temp.payroll_period()->'confirmed'->'source'->>'area')::numeric,20::numeric,
  'the confirmed revision preserves its original source');
select is((pg_temp.payroll_period()->>'paid')::numeric,500::numeric,'the exclusion preserves recorded payments');
select is((select amount from public.finance_expected_items where id=(pg_temp.payroll_period()->>'expectedItemId')::uuid),
  2000::numeric,'the confirmed payout requires separate Finance approval to change');
delete from public.tasks where id=pg_temp.fid(31);
select ok((select area_excluded and credited_area_m2=10 and voided_at is null from public.productivity_attributions where task_id=pg_temp.fid(31)),
  'the exclusion and completed-task credit survive deleting the task');

delete from public.tasks where project_id=pg_temp.fid(20) and title='Template support' and status='todo';
select public.set_project_work_direction_status(pg_temp.fid(20),
  (select id from public.project_work_directions where project_id=pg_temp.fid(20) and is_default),
  'completed',(select stage_configuration_version from public.projects where id=pg_temp.fid(20)));
select lives_ok($$select public.update_task_details_with_collaborators(pg_temp.fid(30),'{"include_in_productivity":false}')$$,
  'admin can exclude a completed task in a completed direction');
select throws_like($$update public.tasks set title='Unauthorized metadata change' where id=pg_temp.fid(30)$$,
  '%direction_completed_read_only%', 'other edits remain blocked in the completed direction');
update public.projects set status='completed' where id=pg_temp.fid(20);
select lives_ok($$select public.update_task_details_with_collaborators(pg_temp.fid(30),'{"include_in_productivity":true}')$$,
  'admin can restore credit on a completed project');
update public.projects set status='archived', archived_at=current_date where id=pg_temp.fid(20);
select throws_like($$select public.update_task_details_with_collaborators(pg_temp.fid(30),'{"include_in_productivity":false}')$$,
  '%Archived project tasks are read-only%', 'archive keeps completed accounting read-only');

select * from finish();
rollback;
