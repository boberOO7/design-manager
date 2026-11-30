begin;
select no_plan();

insert into public.studios(id,name) values
  ('cd100000-0000-0000-0000-000000000001','AI actions studio'),
  ('cd100000-0000-0000-0000-000000000002','AI actions second studio');
insert into auth.users(id,aud,role,email) values
  ('cd100000-0000-0000-0000-000000000010','authenticated','authenticated','actions-admin@example.test'),
  ('cd100000-0000-0000-0000-000000000011','authenticated','authenticated','actions-outsider@example.test');
insert into public.profiles(id,full_name,email,system_role) values
  ('cd100000-0000-0000-0000-000000000010','Actions Admin','actions-admin@example.test','admin'),
  ('cd100000-0000-0000-0000-000000000011','Actions Outsider','actions-outsider@example.test','employee');
insert into public.studio_members(studio_id,user_id,system_role) values
  ('cd100000-0000-0000-0000-000000000001','cd100000-0000-0000-0000-000000000010','admin');
insert into public.ai_integration_settings(studio_id,enabled,write_enabled) values
  ('cd100000-0000-0000-0000-000000000001',true,true);
insert into public.ai_integration_clients(client_id,client_name,redirect_uris) values
  ('studioflow-actions-client','Actions test client',array['https://client.example/callback']);
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at) values
  ('cd100000-0000-0000-0000-000000000020','cd100000-0000-0000-0000-000000000010','cd100000-0000-0000-0000-000000000001','studioflow-actions-client','https://studio.example','https://studio.example/api/mcp',array['studioflow:read','studioflow:write'],now()+interval '30 days');

create temporary table ai_action_test_intents(label text primary key,id uuid,status text);
grant select,insert,update on ai_action_test_intents to service_role,authenticated;
create temporary table ai_action_task_fixtures(task_id uuid primary key,current_status text,updated_at timestamptz);
grant select on ai_action_task_fixtures to service_role;

set local role postgres;
update public.ai_integration_grants set scopes=array['studioflow:read'] where id='cd100000-0000-0000-0000-000000000020';
set local role service_role;
select throws_ok($$select * from public.ai_integration_prepare_action(
  'cd100000-0000-0000-0000-000000000020','cd100000-0000-0000-0000-000000000010','cd100000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd100000-0000-0000-0000-000000000030','update_task_status',
  '{"task_id":"t1","status":"review"}'::jsonb,'{"task_id":"t1","status":"review"}'::jsonb)$$,
  'P0001',null,'read-only grant cannot prepare a write action');
set local role postgres;
update public.ai_integration_grants set scopes=array['studioflow:read','studioflow:write'] where id='cd100000-0000-0000-0000-000000000020';
select throws_ok($$insert into public.studio_members(studio_id,user_id,system_role)
values ('cd100000-0000-0000-0000-000000000002','cd100000-0000-0000-0000-000000000010','admin')$$,
  '23505',null,'database enforces one active studio membership per actor');
insert into public.studio_members(studio_id,user_id,system_role,is_active)
values ('cd100000-0000-0000-0000-000000000002','cd100000-0000-0000-0000-000000000010','admin',false);
insert into public.projects(id,studio_id,name,total_area_m2,start_date,created_by,status) values
  ('cd100000-0000-0000-0000-000000000040','cd100000-0000-0000-0000-000000000001','Action write project',1,current_date,'cd100000-0000-0000-0000-000000000010','active');
insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at) values
  ('cd100000-0000-0000-0000-000000000040','cd100000-0000-0000-0000-000000000010','designer',1,current_date);
insert into public.tasks(id,project_id,title,stage,status,priority,assignee_id,created_by) values
  ('cd100000-0000-0000-0000-000000000041','cd100000-0000-0000-0000-000000000040','Guarded task one','stage_1','todo','normal','cd100000-0000-0000-0000-000000000010','cd100000-0000-0000-0000-000000000010'),
  ('cd100000-0000-0000-0000-000000000042','cd100000-0000-0000-0000-000000000040','Guarded task two','stage_1','todo','normal','cd100000-0000-0000-0000-000000000010','cd100000-0000-0000-0000-000000000010');
insert into ai_action_task_fixtures(task_id,current_status,updated_at)
select id,status,updated_at from public.tasks where id in (
  'cd100000-0000-0000-0000-000000000041','cd100000-0000-0000-0000-000000000042');
set local role service_role;

insert into ai_action_test_intents(label,id,status)
select 'first',prepared.id,prepared.status
from ai_action_task_fixtures t
cross join lateral (select jsonb_build_object('taskId',t.task_id,'status','in_progress') as request) req
cross join lateral (select jsonb_build_object('request',req.request,'currentStatus',t.current_status,'updatedAt',t.updated_at) as payload) data
cross join lateral public.ai_integration_prepare_action(
  'cd100000-0000-0000-0000-000000000020','cd100000-0000-0000-0000-000000000010','cd100000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd100000-0000-0000-0000-000000000032','update_task_status',
  req.request,data.payload) prepared
where t.task_id='cd100000-0000-0000-0000-000000000041';
select is((select status from ai_action_test_intents where label='first'),'pending','approved scope creates a pending intent');
select is((select status from public.ai_integration_prepare_action(
  'cd100000-0000-0000-0000-000000000020','cd100000-0000-0000-0000-000000000010','cd100000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd100000-0000-0000-0000-000000000032','update_task_status',
  (select jsonb_build_object('taskId',task_id,'status','in_progress') from ai_action_task_fixtures where task_id='cd100000-0000-0000-0000-000000000041'),
  (select jsonb_build_object('request',jsonb_build_object('taskId',task_id,'status','in_progress'),'currentStatus',current_status,'updatedAt',updated_at)
    from ai_action_task_fixtures where task_id='cd100000-0000-0000-0000-000000000041'))),'pending','same idempotency key and canonical request returns the existing intent');
select throws_ok($$select * from public.ai_integration_prepare_action(
  'cd100000-0000-0000-0000-000000000020','cd100000-0000-0000-0000-000000000010','cd100000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd100000-0000-0000-0000-000000000032','update_task_status',
  '{"taskId":"cd100000-0000-0000-0000-000000000041","status":"completed"}'::jsonb,
  '{"request":{"taskId":"cd100000-0000-0000-0000-000000000041","status":"completed"},"currentStatus":"todo"}'::jsonb)$$,
  '23505',null,'same idempotency key cannot be reused for a different request');

set local request.jwt.claim.sub='cd100000-0000-0000-0000-000000000011';
set local role authenticated;
select is((select count(*)::integer from public.ai_integration_get_action_intent((select id from ai_action_test_intents where label='first'))),0,'another user cannot view the owner''s pending action');
select is((select count(*)::integer from public.ai_integration_claim_action((select id from ai_action_test_intents where label='first'),repeat('0',64),true)),0,'another user cannot claim the owner''s action');

set local request.jwt.claim.sub='cd100000-0000-0000-0000-000000000010';
select is((select count(*)::integer from public.ai_integration_get_action_intent((select id from ai_action_test_intents where label='first'))),1,'owner can inspect the action approval details');
select is((select count(*)::integer from public.ai_integration_claim_action((select id from ai_action_test_intents where label='first'),repeat('0',64),true)),0,'wrong payload fingerprint cannot claim an action');
insert into ai_action_test_intents(label,id,status)
select 'claimed',a.grant_id,'claimed' from public.ai_integration_claim_action(
  (select id from ai_action_test_intents where label='first'),
  (select fingerprint from public.ai_integration_get_action_intent((select id from ai_action_test_intents where label='first'))),true) a;
select is((select count(*)::integer from ai_action_test_intents where label='claimed'),1,'owner approval claims the action with the exact payload fingerprint');
select is((select count(*)::integer from public.ai_integration_claim_action((select id from ai_action_test_intents where label='first'),
  (select fingerprint from public.ai_integration_get_action_intent((select id from ai_action_test_intents where label='first'))),true)),0,'claimed intent cannot be claimed a second time');

select set_config('request.jwt.claims',jsonb_build_object(
  'sub','cd100000-0000-0000-0000-000000000010','role','authenticated',
  'studioflow_ai_action',(select id::text from ai_action_test_intents where label='first'))::text,true);
select set_config('request.jwt.claim.sub','cd100000-0000-0000-0000-000000000010',true);
set local role authenticated;
select set_config('request.headers',jsonb_build_object('x-studioflow-approved-action',
  (select id::text from ai_action_test_intents where label='first')||'.'||repeat('0',64))::text,true);
select throws_ok($$update public.tasks set status='in_progress' where id='cd100000-0000-0000-0000-000000000041'$$,
  '42501',null,'a forged execution ticket cannot authorize the guarded mutation');
select set_config('request.headers','{}',true);
select throws_ok($$update public.tasks set status='review' where id='cd100000-0000-0000-0000-000000000041'$$,
  'P0001',null,'status write that differs from the immutable approved payload is rejected');
select is((select status from public.tasks where id='cd100000-0000-0000-0000-000000000041'),'todo','rejected payload leaves the task unchanged');
select throws_ok($$update public.tasks set status='in_progress',title='Unapproved title' where id='cd100000-0000-0000-0000-000000000041'$$,
  'P0001',null,'an approved status change cannot also modify the task title');
select lives_ok($$update public.tasks set status='in_progress' where id='cd100000-0000-0000-0000-000000000041'$$,
  'the matching approved status write commits under the signed action claim');
select throws_ok($$update public.tasks set status='review' where id='cd100000-0000-0000-0000-000000000041'$$,
  'P0001',null,'a second guarded domain write cannot reuse the claimed action');
select is((select status from public.tasks where id='cd100000-0000-0000-0000-000000000041'),'in_progress','the duplicate guarded write leaves the original task result intact');

set local role service_role;
select throws_ok($$select public.ai_integration_finish_action((select id from ai_action_test_intents where label='first'),'cd100000-0000-0000-0000-000000000020','pending')$$,
  'P0001',null,'service cannot finish an intent with an invalid outcome');
select lives_ok($$select public.ai_integration_finish_action((select id from ai_action_test_intents where label='first'),'cd100000-0000-0000-0000-000000000020','completed')$$,
  'service records a terminal outcome for the claimed action');
select is((select status from public.ai_integration_action_intents where id=(select id from ai_action_test_intents where label='first')),'completed','a terminal action outcome cannot be overwritten');
select ok((select guarded_write_at is not null from public.ai_integration_action_intents where id=(select id from ai_action_test_intents where label='first')),
  'the committed guarded-write marker survives action finalization');
select is((select status from public.ai_integration_prepare_action(
  'cd100000-0000-0000-0000-000000000020','cd100000-0000-0000-0000-000000000010','cd100000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd100000-0000-0000-0000-000000000032','update_task_status',
  '{"taskId":"cd100000-0000-0000-0000-000000000041","status":"in_progress"}'::jsonb,
  (select payload from public.ai_integration_action_intents where id=(select id from ai_action_test_intents where label='first')))),'completed','idempotent replay returns the recorded terminal status');

insert into ai_action_test_intents(label,id,status)
select 'checklist',prepared.id,prepared.status
from lateral (select '{
  "projectId":"cd100000-0000-0000-0000-000000000040","title":"Guarded checklist task","stage":"stage_1","priority":"normal",
  "deadlines":[{"targetStatus":"review","dueDate":"2027-01-10"}],"checklist":[{"title":"Approved item","weight":1}]
}'::jsonb as request) req
cross join lateral public.ai_integration_prepare_action(
  'cd100000-0000-0000-0000-000000000020','cd100000-0000-0000-0000-000000000010','cd100000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd100000-0000-0000-0000-000000000034','create_task',
  req.request,jsonb_build_object('request',req.request)) prepared;
set local role authenticated;
select count(*) from public.ai_integration_claim_action((select id from ai_action_test_intents where label='checklist'),
  (select fingerprint from public.ai_integration_get_action_intent((select id from ai_action_test_intents where label='checklist'))),true);
select set_config('request.jwt.claims',jsonb_build_object(
  'sub','cd100000-0000-0000-0000-000000000010','role','authenticated',
  'studioflow_ai_action',(select id::text from ai_action_test_intents where label='checklist'))::text,true);
select throws_ok($$do $probe$
begin
  perform public.create_task_with_checklist(
    '{"project_id":"cd100000-0000-0000-0000-000000000040","title":"Guarded checklist task","stage":"stage_1",
      "priority":"normal","deadlines":[{"target_status":"review","due_date":"2027-01-11"}]}',
    '[{"title":"Unapproved item","weight":1}]');
  set constraints ai_integration_guard_task_options immediate;
end;
$probe$
$$,'P0001','Task creation contains unapproved options','altered checklist and deadline roll back with the task');
select ok(not exists(select 1 from public.tasks where title='Guarded checklist task'),'no parent task survives a deferred approval mismatch');
set local role service_role;
select ok((select guarded_write_at is null from public.ai_integration_action_intents
  where id=(select id from ai_action_test_intents where label='checklist')),'the guarded marker rolls back with an unapproved child write');

insert into ai_action_test_intents(label,id,status)
select 'revoked',prepared.id,prepared.status
from ai_action_task_fixtures t
cross join lateral (select jsonb_build_object('taskId',t.task_id,'status','in_progress') as request) req
cross join lateral (select jsonb_build_object('request',req.request,'currentStatus',t.current_status,'updatedAt',t.updated_at) as payload) data
cross join lateral public.ai_integration_prepare_action(
  'cd100000-0000-0000-0000-000000000020','cd100000-0000-0000-0000-000000000010','cd100000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd100000-0000-0000-0000-000000000033','update_task_status',
  req.request,data.payload) prepared
where t.task_id='cd100000-0000-0000-0000-000000000042';
set local request.jwt.claim.sub='cd100000-0000-0000-0000-000000000010';
set local role authenticated;
insert into ai_action_test_intents(label,id,status)
select 'revoked-claimed',action.grant_id,'claimed'
from public.ai_integration_claim_action((select id from ai_action_test_intents where label='revoked'),
  (select fingerprint from public.ai_integration_get_action_intent((select id from ai_action_test_intents where label='revoked'))),true) action;
set local role postgres;
update public.ai_integration_grants set revoked_at=now() where id='cd100000-0000-0000-0000-000000000020';
select set_config('request.jwt.claims',jsonb_build_object(
  'sub','cd100000-0000-0000-0000-000000000010','role','authenticated',
  'studioflow_ai_action',(select id::text from ai_action_test_intents where label='revoked'))::text,true);
set local role authenticated;
select throws_ok($$update public.tasks set status='in_progress' where id='cd100000-0000-0000-0000-000000000042'$$,
  'P0001',null,'grant revocation after approval blocks the business write');
select is((select status from public.tasks where id='cd100000-0000-0000-0000-000000000042'),'todo','revoked approval leaves the second task unchanged');
set local role service_role;
select lives_ok($$select public.ai_integration_finish_action((select id from ai_action_test_intents where label='revoked'),'cd100000-0000-0000-0000-000000000020','completed')$$,
  'unmarked claimed action can be finalized after a failed guarded write');
select is((select status from public.ai_integration_action_intents where id=(select id from ai_action_test_intents where label='revoked')),'uncertain',
  'completion without a committed domain-write marker is recorded as uncertain');

set local role postgres;
create temporary table ai_action_expired_identity as
  select id,request_hash,status from public.ai_integration_action_intents
  where id=(select id from ai_action_test_intents where label='first');
update public.ai_integration_action_intents set expires_at=now()-interval '1 minute'
  where id=(select id from ai_action_expired_identity);
select lives_ok($$select private.ai_integration_prune_expired()$$,'scheduled pruning can clear expired approval text');
select ok(exists(select 1 from public.ai_integration_action_intents a join ai_action_expired_identity old using(id)
  where a.payload='{}'::jsonb and a.request_hash=old.request_hash and a.status=old.status
    and a.guarded_write_at is not null),'pruning preserves the recorded outcome, guarded marker and idempotency hash');
select ok((select payload<>'{}'::jsonb from public.ai_integration_action_intents
  where id=(select id from ai_action_test_intents where label='revoked')),'pruning keeps payloads in their approval window');
select is((select schedule from cron.job where jobname='studioflow-ai-prune-expired' and active),'* * * * *',
  'payload pruning checks each minute');
select ok(not has_table_privilege('authenticated','public.ai_integration_action_intents','SELECT'),'authenticated users cannot directly read action intent storage');
select ok(not has_table_privilege('authenticated','public.ai_integration_action_intents','INSERT'),'authenticated users cannot forge action intents');
select ok(not has_function_privilege('authenticated','public.ai_integration_prepare_action(uuid,uuid,uuid,text,text,uuid,text,jsonb,jsonb)','execute'),'authenticated user cannot prepare service-side actions');
select ok(not has_function_privilege('authenticated','public.ai_integration_finish_action(uuid,uuid,text)','execute'),'authenticated user cannot report execution outcomes');
select ok(not has_function_privilege('authenticated','public.ai_integration_issue_execution_ticket(uuid,uuid,uuid)','execute'),'only the server can issue an execution ticket');
select ok(not has_function_privilege('anon','public.ai_integration_claim_action(uuid,text,boolean)','execute'),'anonymous users cannot approve actions');
select * from finish();
rollback;
