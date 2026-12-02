begin;
select no_plan();

create function pg_temp.fixture(n integer) returns uuid language sql immutable as $$
  select ('cd840000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.work_day() returns date language sql stable as $$ select current_date - 1 $$;
create function pg_temp.interval_block(p_start time,p_end time) returns jsonb language sql stable as $$
  select jsonb_build_object(
    'startsAt',to_char(((pg_temp.work_day()+p_start) at time zone 'Europe/Kyiv') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'endsAt',to_char(((pg_temp.work_day()+p_end) at time zone 'Europe/Kyiv') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'))
$$;

insert into public.studios(id,name) values(pg_temp.fixture(1),'MCP Work Log fixture');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values(pg_temp.fixture(2),'authenticated','authenticated','mcp-work-log@example.test','{}','{}',now(),now());
insert into public.profiles(id,full_name,email,system_role,is_active)
values(pg_temp.fixture(2),'MCP Work Log employee','mcp-work-log@example.test','employee',true);
insert into public.studio_members(studio_id,user_id,system_role,is_active)
values(pg_temp.fixture(1),pg_temp.fixture(2),'admin',true);
insert into public.ai_integration_settings(studio_id,enabled,write_enabled) values(pg_temp.fixture(1),true,true);
insert into public.ai_integration_clients(client_id,client_name,redirect_uris)
values('mcp-work-log-fixture','MCP Work Log fixture',array['https://client.example/callback']);
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at)
values(pg_temp.fixture(3),pg_temp.fixture(2),pg_temp.fixture(1),'mcp-work-log-fixture','https://studio.example',
  'https://studio.example/api/mcp',array['studioflow:read','studioflow:write'],now()+interval '1 day');
insert into public.projects(id,studio_id,name,total_area_m2,start_date,created_by,status)
values(pg_temp.fixture(4),pg_temp.fixture(1),'Work Log project',1,pg_temp.work_day(),pg_temp.fixture(2),'active');
insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at)
values(pg_temp.fixture(4),pg_temp.fixture(2),'designer',1,pg_temp.work_day());
insert into public.tasks(id,project_id,title,stage,status,priority,assignee_id,created_by)
values(pg_temp.fixture(5),pg_temp.fixture(4),'Interval task','stage_1','todo','normal',pg_temp.fixture(2),pg_temp.fixture(2)),
  (pg_temp.fixture(6),pg_temp.fixture(4),'Other task','stage_1','todo','normal',pg_temp.fixture(2),pg_temp.fixture(2));

insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
  operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
values(pg_temp.fixture(7),pg_temp.fixture(3),pg_temp.fixture(2),pg_temp.fixture(1),pg_temp.fixture(17),
  'save_work_log_entry',repeat('a',64),jsonb_build_object('kind','domain','operation','save_work_log_entry',
    'request',jsonb_build_object('workDate',pg_temp.work_day(),'taskId',pg_temp.fixture(5),'correctionId',null,
      'minutes',120,'timeBlocks',jsonb_build_array(pg_temp.interval_block('09:00','10:30'))),
    'preview',jsonb_build_object('summary','Save task work','fields','[]'::jsonb,
      'snapshot',jsonb_build_object('submittedAt',null,'entryId',null,'updatedAt',null))),
  'claimed',now(),now(),now()+interval '1 minute');

select set_config('request.jwt.claim.sub',pg_temp.fixture(2)::text,true);
set local role authenticated;
select lives_ok($$select public.set_studio_workday_guide_with_lunch(pg_temp.fixture(1),540,1080,720,780)$$,
  'an MCP Work Log fixture administrator can enable a fixed lunch policy');
select throws_ok($$select public.ai_integration_save_work_log_entry()$$,'42501',
  'Approved Work Log action required','manual Work Log save requires a transaction-bound intent');
select set_config('studioflow_ai.domain_intent_id',pg_temp.fixture(7)::text,true);
select lives_ok($$select public.ai_integration_save_work_log_entry()$$,
  'approved MCP save stores a validated task interval through the canonical day saver');
select is((select time_blocks from public.work_log_entries where user_id=pg_temp.fixture(2)
  and work_date=pg_temp.work_day() and task_id=pg_temp.fixture(5)),
  jsonb_build_array(pg_temp.interval_block('09:00','10:30')),'approved interval persists with the saved entry');
select is((select is_fixed from public.work_log_lunch_breaks where user_id=pg_temp.fixture(2)
  and work_date=pg_temp.work_day()), true, 'the MCP first save snapshots the fixed lunch interval');

reset role;
insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
  operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
select pg_temp.fixture(12),pg_temp.fixture(3),pg_temp.fixture(2),pg_temp.fixture(1),pg_temp.fixture(22),
  'save_work_log_entry',repeat('f',64),jsonb_build_object('kind','domain','operation','save_work_log_entry',
    'request',jsonb_build_object('workDate',pg_temp.work_day(),'taskId',pg_temp.fixture(5),'correctionId',null,
      'minutes',120,'timeBlocks',jsonb_build_array(pg_temp.interval_block('12:00','12:30'))),
    'preview',jsonb_build_object('summary','Save task work','fields','[]'::jsonb,'snapshot',jsonb_build_object(
      'submittedAt',day.submitted_at,'entryId',entry.id,'updatedAt',entry.updated_at))),
  'claimed',now(),now(),now()+interval '1 minute'
from public.work_log_entries entry join public.work_log_days day on day.user_id=entry.user_id and day.work_date=entry.work_date
where entry.user_id=pg_temp.fixture(2) and entry.work_date=pg_temp.work_day() and entry.task_id=pg_temp.fixture(5);

set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.fixture(12)::text,true);
select throws_like($$select public.ai_integration_save_work_log_entry()$$,'%lunch_policy_conflict%',
  'the guarded MCP saver rejects work intervals overlapping fixed lunch');
select is((select time_blocks from public.work_log_entries where user_id=pg_temp.fixture(2)
  and work_date=pg_temp.work_day() and task_id=pg_temp.fixture(5)),
  jsonb_build_array(pg_temp.interval_block('09:00','10:30')),
  'a rejected MCP interval leaves the previously approved task interval unchanged');

select lives_ok($$select public.save_daily_work_log(pg_temp.work_day(),jsonb_build_array(
  jsonb_build_object('activity_kind','task','task_id',pg_temp.fixture(5),'minutes',120),
  jsonb_build_object('activity_kind','task','task_id',pg_temp.fixture(6),'minutes',45)), '{}'::jsonb)$$,
  'canonical day editing can retain the timed task and add another task');

reset role;
insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
  operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
select pg_temp.fixture(8),pg_temp.fixture(3),pg_temp.fixture(2),pg_temp.fixture(1),pg_temp.fixture(18),
  'save_work_log_entry',repeat('b',64),jsonb_build_object('kind','domain','operation','save_work_log_entry',
    'request',jsonb_build_object('workDate',pg_temp.work_day(),'taskId',pg_temp.fixture(5),'correctionId',null,'minutes',120),
    'preview',jsonb_build_object('summary','Save task work','fields','[]'::jsonb,'snapshot',jsonb_build_object(
      'submittedAt',day.submitted_at,'entryId',entry.id,'updatedAt',entry.updated_at))),
  'claimed',now(),now(),now()+interval '1 minute'
from public.work_log_entries entry join public.work_log_days day on day.user_id=entry.user_id and day.work_date=entry.work_date
where entry.user_id=pg_temp.fixture(2) and entry.work_date=pg_temp.work_day() and entry.task_id=pg_temp.fixture(5);

set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.fixture(8)::text,true);
select lives_ok($$select public.ai_integration_save_work_log_entry()$$,
  'a legacy minute-only MCP request remains valid when its preview has no work date or interval property');
select is((select time_blocks from public.work_log_entries where user_id=pg_temp.fixture(2)
  and work_date=pg_temp.work_day() and task_id=pg_temp.fixture(5)),
  jsonb_build_array(pg_temp.interval_block('09:00','10:30')),'minute-only replacement preserves saved intervals');

reset role;
insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
  operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
select pg_temp.fixture(9),pg_temp.fixture(3),pg_temp.fixture(2),pg_temp.fixture(1),pg_temp.fixture(19),
  'remove_work_log_entry',repeat('c',64),jsonb_build_object('kind','domain','operation','remove_work_log_entry',
    'request',jsonb_build_object('workDate',pg_temp.work_day(),'entryId',target.id),
    'preview',jsonb_build_object('summary','Remove task work','fields','[]'::jsonb,'snapshot',jsonb_build_object(
      'workDate',pg_temp.work_day(),'submittedAt',day.submitted_at,
      'entries',(select jsonb_agg(jsonb_build_object('id',entry.id,'activity_kind',entry.activity_kind,
        'task_id',entry.task_id,'review_round_id',entry.review_round_id,'correction_id',entry.correction_id,
        'internal_activity_type',entry.internal_activity_type,'minutes',entry.minutes,'time_blocks',entry.time_blocks,
        'updated_at',entry.updated_at) order by entry.id)
        from public.work_log_entries entry where entry.user_id=pg_temp.fixture(2) and entry.work_date=pg_temp.work_day())))),
  'claimed',now(),now(),now()+interval '1 minute'
from public.work_log_entries target join public.work_log_days day on day.user_id=target.user_id and day.work_date=target.work_date
where target.user_id=pg_temp.fixture(2) and target.work_date=pg_temp.work_day() and target.task_id=pg_temp.fixture(5);

set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.fixture(9)::text,true);
select lives_ok($$select public.remove_mcp_work_log_entry()$$,
  'approved removal deletes only the selected manual task entry');
select is((select count(*)::integer from public.work_log_entries where user_id=pg_temp.fixture(2)
  and work_date=pg_temp.work_day() and task_id=pg_temp.fixture(5)),0,'selected task row is removed');
select is((select minutes from public.work_log_entries where user_id=pg_temp.fixture(2)
  and work_date=pg_temp.work_day() and task_id=pg_temp.fixture(6)),45,'other task rows survive removal');

reset role;
insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
  operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
select pg_temp.fixture(10),pg_temp.fixture(3),pg_temp.fixture(2),pg_temp.fixture(1),pg_temp.fixture(20),
  'remove_work_log_entry',repeat('d',64),jsonb_build_object('kind','domain','operation','remove_work_log_entry',
    'request',jsonb_build_object('workDate',pg_temp.work_day(),'entryId',target.id),
    'preview',jsonb_build_object('summary','Remove task work','fields','[]'::jsonb,'snapshot',jsonb_build_object(
      'workDate',pg_temp.work_day(),'submittedAt',day.submitted_at,'entries','[]'::jsonb))),
  'claimed',now(),now(),now()+interval '1 minute'
from public.work_log_entries target join public.work_log_days day on day.user_id=target.user_id and day.work_date=target.work_date
where target.user_id=pg_temp.fixture(2) and target.work_date=pg_temp.work_day() and target.task_id=pg_temp.fixture(6);

set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.fixture(10)::text,true);
select throws_like($$select public.remove_mcp_work_log_entry()$$,'%saved Work Log entries changed after approval%',
  'a stale Work Log snapshot cannot remove a row');
select is((select count(*)::integer from public.work_log_entries where user_id=pg_temp.fixture(2)
  and work_date=pg_temp.work_day() and task_id=pg_temp.fixture(6)),1,'stale removal leaves the task row intact');

reset role;
update public.studio_members set system_role='admin' where user_id=pg_temp.fixture(2) and studio_id=pg_temp.fixture(1);
select public.save_daily_work_log(pg_temp.work_day(),jsonb_build_array(jsonb_build_object(
  'activity_kind','internal','internal_activity_type','studio_work','minutes',60,
  'time_blocks',jsonb_build_array(pg_temp.interval_block('13:00','14:00')))), '{}'::jsonb);
insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
  operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
select pg_temp.fixture(11),pg_temp.fixture(3),pg_temp.fixture(2),pg_temp.fixture(1),pg_temp.fixture(21),
  'save_internal_work_log_entry',repeat('e',64),jsonb_build_object('kind','domain','operation','save_internal_work_log_entry',
    'request',jsonb_build_object('workDate',pg_temp.work_day(),'activityType','studio_work','minutes',75),
    'preview',jsonb_build_object('summary','Update internal work','fields','[]'::jsonb,'snapshot',jsonb_build_object(
      'workDate',pg_temp.work_day(),'activityType','studio_work','minutes',75,'submittedAt',day.submitted_at,
      'entries',jsonb_build_array(to_jsonb(entry))))),
  'claimed',now(),now(),now()+interval '1 minute'
from public.work_log_entries entry join public.work_log_days day on day.user_id=entry.user_id and day.work_date=entry.work_date
where entry.user_id=pg_temp.fixture(2) and entry.work_date=pg_temp.work_day() and entry.activity_kind='internal';
set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.fixture(11)::text,true);
select lives_ok($$select public.save_mcp_internal_work_log_entry()$$, 'approved internal minutes update succeeds for existing timed work');
select results_eq($$select minutes,time_blocks from public.work_log_entries where user_id=pg_temp.fixture(2)
  and work_date=pg_temp.work_day() and internal_activity_type='studio_work'$$,
  $$select 75,jsonb_build_array(pg_temp.interval_block('13:00','14:00'))$$,
  'the minutes update preserves the internal interval');

select * from finish();
rollback;
