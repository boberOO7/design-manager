begin;
select no_plan();
-- Test assertions run as the restricted gateway roles inside this transaction.
grant usage on schema extensions to studioflow_mcp;

insert into public.studios(id,name)
values ('cd200000-0000-0000-0000-000000000001','Delegated execution studio');
insert into auth.users(id,aud,role,email) values
  ('cd200000-0000-0000-0000-000000000010','authenticated','authenticated','delegated-admin@example.test'),
  ('cd200000-0000-0000-0000-000000000011','authenticated','authenticated','delegated-other@example.test');
insert into public.profiles(id,full_name,email,system_role) values
  ('cd200000-0000-0000-0000-000000000010','Delegated Admin','delegated-admin@example.test','admin'),
  ('cd200000-0000-0000-0000-000000000011','Delegated Other','delegated-other@example.test','employee');
insert into public.studio_members(studio_id,user_id,system_role) values
  ('cd200000-0000-0000-0000-000000000001','cd200000-0000-0000-0000-000000000010','admin');
insert into public.ai_integration_settings(studio_id,enabled,write_enabled)
values ('cd200000-0000-0000-0000-000000000001',true,true);
insert into public.ai_integration_clients(client_id,client_name,redirect_uris) values
  ('delegated-execution-client','Delegated execution test client',array['https://client.example/callback']);
insert into auth.oauth_clients(id,registration_type,redirect_uris,grant_types,token_endpoint_auth_method) values
  ('cd200000-0000-0000-0000-000000000024','manual','https://studio.example/oauth/supabase-return',
    'authorization_code,refresh_token','client_secret_basic');
insert into private.ai_integration_pilot(studio_id,native_client_id,user_ids) values
  ('cd200000-0000-0000-0000-000000000001','cd200000-0000-0000-0000-000000000024',
    array['cd200000-0000-0000-0000-000000000010']::uuid[]);
insert into auth.sessions(id,user_id,oauth_client_id,scopes) values
  ('cd200000-0000-0000-0000-000000000025','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000024','email'),
  ('cd200000-0000-0000-0000-000000000026','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000024','email'),
  ('cd200000-0000-0000-0000-000000000027','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000024','email'),
  ('cd200000-0000-0000-0000-000000000028','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000024','email'),
  ('cd200000-0000-0000-0000-000000000029','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000024','email'),
  ('cd200000-0000-0000-0000-000000000030','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000024','email');
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at,execution_consent) values
  ('cd200000-0000-0000-0000-000000000020','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
    'delegated-execution-client','https://studio.example','https://studio.example/api/mcp',array['studioflow:read','studioflow:write'],now()+interval '30 days',false),
  ('cd200000-0000-0000-0000-000000000021','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
    'delegated-execution-client','https://studio.example','https://studio.example/api/mcp',array['studioflow:read'],now()+interval '30 days',false),
  ('cd200000-0000-0000-0000-000000000022','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
    'delegated-execution-client','https://studio.example','https://studio.example/api/mcp',array['studioflow:read','studioflow:write'],now()+interval '30 days',true),
  ('cd200000-0000-0000-0000-000000000023','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
    'delegated-execution-client','https://studio.example','https://studio.example/api/mcp',array['studioflow:read','studioflow:write'],now()+interval '30 days',true),
  ('cd200000-0000-0000-0000-000000000024','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
    'delegated-execution-client','https://studio.example','https://studio.example/api/mcp',array['studioflow:read','studioflow:write'],now()+interval '30 days',true),
  ('cd200000-0000-0000-0000-000000000025','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
    'delegated-execution-client','https://studio.example','https://studio.example/api/mcp',array['studioflow:read','studioflow:write'],now()+interval '30 days',true);
insert into public.ai_integration_tokens(token_hash,grant_id,family_id,token_kind,expires_at) values
  (repeat('a',64),'cd200000-0000-0000-0000-000000000020','cd200000-0000-0000-0000-000000000030','access',now()+interval '10 minutes'),
  (repeat('b',64),'cd200000-0000-0000-0000-000000000021','cd200000-0000-0000-0000-000000000031','access',now()+interval '10 minutes'),
  (repeat('c',64),'cd200000-0000-0000-0000-000000000022','cd200000-0000-0000-0000-000000000032','access',now()+interval '10 minutes'),
  (repeat('d',64),'cd200000-0000-0000-0000-000000000023','cd200000-0000-0000-0000-000000000033','access',now()+interval '10 minutes'),
  (repeat('e',64),'cd200000-0000-0000-0000-000000000024','cd200000-0000-0000-0000-000000000034','access',now()+interval '10 minutes'),
  (repeat('f',64),'cd200000-0000-0000-0000-000000000025','cd200000-0000-0000-0000-000000000035','access',now()+interval '10 minutes');
insert into private.ai_integration_delegated_sessions(native_session_id,grant_id,proof_key,encrypted_tokens,access_expires_at) values
  ('cd200000-0000-0000-0000-000000000025','cd200000-0000-0000-0000-000000000020',repeat('a',64),'fixture',now()+interval '1 hour'),
  ('cd200000-0000-0000-0000-000000000026','cd200000-0000-0000-0000-000000000022',repeat('b',64),'fixture',now()+interval '1 hour'),
  ('cd200000-0000-0000-0000-000000000027','cd200000-0000-0000-0000-000000000023',repeat('c',64),'fixture',now()+interval '1 hour'),
  ('cd200000-0000-0000-0000-000000000028','cd200000-0000-0000-0000-000000000024',repeat('d',64),'fixture',now()+interval '1 hour'),
  ('cd200000-0000-0000-0000-000000000029','cd200000-0000-0000-0000-000000000025',repeat('e',64),'fixture',now()+interval '1 hour');
insert into public.projects(id,studio_id,name,total_area_m2,start_date,created_by,status) values
  ('cd200000-0000-0000-0000-000000000040','cd200000-0000-0000-0000-000000000001','Delegated project',1,current_date,
    'cd200000-0000-0000-0000-000000000010','active');
insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at) values
  ('cd200000-0000-0000-0000-000000000040','cd200000-0000-0000-0000-000000000010','designer',1,current_date);
insert into public.tasks(id,project_id,title,stage,status,priority,assignee_id,created_by) values
  ('cd200000-0000-0000-0000-000000000041','cd200000-0000-0000-0000-000000000040','Delegated guarded task',
    'stage_1','todo','normal','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000010');

create temporary table delegated_test_intents(label text primary key,id uuid,status text,fingerprint text,ticket text);
grant select,insert,update on delegated_test_intents to service_role,studioflow_mcp,authenticated;
create temporary table delegated_test_task_snapshot(updated_at timestamptz);
grant select on delegated_test_task_snapshot to service_role;
insert into delegated_test_task_snapshot select updated_at from public.tasks where id='cd200000-0000-0000-0000-000000000041';

set local role service_role;
select public.ai_integration_create_execution_code(
  repeat('g',43),'cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'delegated-execution-client','https://client.example/callback','https://studio.example','https://studio.example/api/mcp',
  translate(rtrim(encode(extensions.digest(convert_to(repeat('v',43),'UTF8'),'sha256'),'base64'),'='),'+/','-_'),
  'cd200000-0000-0000-0000-000000000030','cd200000-0000-0000-0000-000000000024',repeat('f',64),'fixture',
  now()+interval '1 hour',array['studioflow:read','studioflow:write']);
select is((select execution_consent from public.ai_integration_authorization_codes where code_hash=repeat('g',43)),true,
  'the trusted authorization-code issuer sets the explicit execution consent marker');
create temporary table delegated_issued_grant(id uuid);
grant select,insert on delegated_issued_grant to service_role;
insert into delegated_issued_grant
select (public.ai_integration_exchange_delegated_code(
  repeat('g',43),repeat('v',43),'https://client.example/callback','delegated-execution-client',
  'https://studio.example','https://studio.example/api/mcp',repeat('j',64),repeat('k',64),600,86400)->>'grant_id')::uuid;
select is((select g.execution_consent from public.ai_integration_grants g join delegated_issued_grant i on i.id=g.id),true,
  'the OAuth code exchange copies execution consent to the resulting grant');
select is((select count(*)::integer from public.ai_integration_audit a
  where a.user_id='cd200000-0000-0000-0000-000000000010' and a.studio_id='cd200000-0000-0000-0000-000000000001'
    and a.client_id='delegated-execution-client' and a.action='delegated_execution_consented' and a.outcome='success'),1,
  'renewed execution consent is attributed to the actor, studio, and client at code issuance');

select is((select count(*)::integer from public.ai_integration_prepare_execution(
  'cd200000-0000-0000-0000-000000000020','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd200000-0000-0000-0000-000000000050','update_task_status',
  '{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"}'::jsonb,
  '{"request":{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"},"currentStatus":"todo"}'::jsonb)),
  0,'a pre-transition write grant without the new consent marker cannot prepare execution');
select is((select count(*)::integer from public.ai_integration_prepare_execution(
  'cd200000-0000-0000-0000-000000000021','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd200000-0000-0000-0000-000000000051','update_task_status',
  '{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"}'::jsonb,
  '{"request":{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"},"currentStatus":"todo"}'::jsonb)),
  0,'a read-only grant cannot prepare execution');

select is((select count(*)::integer from public.ai_integration_prepare_execution(
  'cd200000-0000-0000-0000-000000000022','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd200000-0000-0000-0000-000000000049','record_finance_movement',
  '{}'::jsonb,null)),
  0,'a delegated general write grant still cannot prepare a finance posting');

insert into delegated_test_intents(label,id,status,fingerprint)
select 'write',prepared.id,prepared.status,prepared.fingerprint
from public.ai_integration_prepare_execution(
  'cd200000-0000-0000-0000-000000000022','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd200000-0000-0000-0000-000000000052','update_task_status',
  '{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"}'::jsonb,
  jsonb_build_object('request',jsonb_build_object('taskId','cd200000-0000-0000-0000-000000000041','status','in_progress'),
    'currentStatus','todo','updatedAt',(select updated_at from delegated_test_task_snapshot))::jsonb) prepared;
select is((select status from delegated_test_intents where label='write'),'pending','freshly consented write grant prepares a pending immutable action');
select is((select count(*)::integer from public.ai_integration_prepare_execution(
  'cd200000-0000-0000-0000-000000000022','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd200000-0000-0000-0000-000000000052','update_task_status',
  '{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"}'::jsonb,
  (select payload from public.ai_integration_action_intents where id=(select id from delegated_test_intents where label='write')))),
  1,'same idempotency key and payload return the original intent');
select throws_ok($$select * from public.ai_integration_prepare_execution(
  'cd200000-0000-0000-0000-000000000022','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd200000-0000-0000-0000-000000000052','update_task_status',
  '{"taskId":"cd200000-0000-0000-0000-000000000041","status":"completed"}'::jsonb,
  '{"request":{"taskId":"cd200000-0000-0000-0000-000000000041","status":"completed"},"currentStatus":"todo"}'::jsonb)$$,
  '23505',null,'same idempotency key cannot be reused with substituted operation parameters');

insert into delegated_test_intents(label,id,status,fingerprint)
select 'cancel',prepared.id,prepared.status,prepared.fingerprint
from public.ai_integration_prepare_execution(
  'cd200000-0000-0000-0000-000000000022','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd200000-0000-0000-0000-000000000053','update_task_status',
  '{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"}'::jsonb,
  '{"request":{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"},"currentStatus":"todo"}'::jsonb) prepared;
select is((select status from public.ai_integration_decide_execution(
  (select id from delegated_test_intents where label='cancel'),
  (select fingerprint from delegated_test_intents where label='cancel'),
  'cd200000-0000-0000-0000-000000000022',repeat('c',64),'cd200000-0000-0000-0000-000000000026',false)),
  'declined','cancelling a prepared action records a terminal decline');
select is((select count(*)::integer from public.ai_integration_action_intents
  where id=(select id from delegated_test_intents where label='cancel') and execution_ticket_hash is null),1,
  'a cancelled intent receives no execution ticket');

insert into delegated_test_intents(label,id,status,fingerprint)
select 'tampered',prepared.id,prepared.status,prepared.fingerprint
from public.ai_integration_prepare_execution(
  'cd200000-0000-0000-0000-000000000022','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd200000-0000-0000-0000-000000000054','update_task_status',
  '{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"}'::jsonb,
  '{"request":{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"},"currentStatus":"todo"}'::jsonb) prepared;
update public.ai_integration_action_intents set payload=jsonb_set(payload,'{request,status}','"review"'::jsonb)
where id=(select id from delegated_test_intents where label='tampered');
select is((select count(*)::integer from public.ai_integration_decide_execution(
  (select id from delegated_test_intents where label='tampered'),
  (select fingerprint from delegated_test_intents where label='tampered'),
  'cd200000-0000-0000-0000-000000000022',repeat('c',64),'cd200000-0000-0000-0000-000000000026',true)),
  0,'execute rejects a prepared payload whose exact stored fingerprint changed');

insert into delegated_test_intents(label,id,status,fingerprint)
select 'expired',prepared.id,prepared.status,prepared.fingerprint
from public.ai_integration_prepare_execution(
  'cd200000-0000-0000-0000-000000000022','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd200000-0000-0000-0000-000000000055','update_task_status',
  '{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"}'::jsonb,
  '{"request":{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"},"currentStatus":"todo"}'::jsonb) prepared;
update public.ai_integration_action_intents set expires_at=clock_timestamp()-interval '1 second'
where id=(select id from delegated_test_intents where label='expired');
select is((select count(*)::integer from public.ai_integration_decide_execution(
  (select id from delegated_test_intents where label='expired'),
  (select fingerprint from delegated_test_intents where label='expired'),
  'cd200000-0000-0000-0000-000000000022',repeat('c',64),'cd200000-0000-0000-0000-000000000026',true)),
  0,'expired intents cannot be claimed');

insert into delegated_test_intents(label,id,status,fingerprint)
select 'grant-revoked',prepared.id,prepared.status,prepared.fingerprint
from public.ai_integration_prepare_execution(
  'cd200000-0000-0000-0000-000000000025','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd200000-0000-0000-0000-000000000056','update_task_status',
  '{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"}'::jsonb,
  '{"request":{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"},"currentStatus":"todo"}'::jsonb) prepared;
set local role postgres;
update public.ai_integration_grants set revoked_at=clock_timestamp() where id='cd200000-0000-0000-0000-000000000025';
set local role service_role;
select is((select count(*)::integer from public.ai_integration_decide_execution(
  (select id from delegated_test_intents where label='grant-revoked'),
  (select fingerprint from delegated_test_intents where label='grant-revoked'),
  'cd200000-0000-0000-0000-000000000025',repeat('f',64),'cd200000-0000-0000-0000-000000000029',true)),
  0,'revoking the outer OAuth grant between prepare and execute denies the claim');

insert into delegated_test_intents(label,id,status,fingerprint)
select 'write-expiring',prepared.id,prepared.status,prepared.fingerprint
from public.ai_integration_prepare_execution(
  'cd200000-0000-0000-0000-000000000024','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd200000-0000-0000-0000-000000000058','update_task_status',
  '{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"}'::jsonb,
  '{"request":{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"},"currentStatus":"todo"}'::jsonb) prepared;
set local role postgres;
update public.ai_integration_grants set created_at=now()-interval '1 day',expires_at=clock_timestamp()-interval '1 second'
where id='cd200000-0000-0000-0000-000000000024';
set local role service_role;
select is((select count(*)::integer from public.ai_integration_decide_execution(
  (select id from delegated_test_intents where label='write-expiring'),
  (select fingerprint from delegated_test_intents where label='write-expiring'),
  'cd200000-0000-0000-0000-000000000024',repeat('e',64),'cd200000-0000-0000-0000-000000000028',true)),
  0,'expired outer grants cannot execute a previously prepared intent');

insert into delegated_test_intents(label,id,status,fingerprint)
select 'token-revoked',prepared.id,prepared.status,prepared.fingerprint
from public.ai_integration_prepare_execution(
  'cd200000-0000-0000-0000-000000000023','cd200000-0000-0000-0000-000000000010','cd200000-0000-0000-0000-000000000001',
  'https://studio.example','https://studio.example/api/mcp','cd200000-0000-0000-0000-000000000057','update_task_status',
  '{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"}'::jsonb,
  '{"request":{"taskId":"cd200000-0000-0000-0000-000000000041","status":"in_progress"},"currentStatus":"todo"}'::jsonb) prepared;
insert into delegated_test_intents(label,id,status,fingerprint,ticket)
select 'token-claimed',(select id from delegated_test_intents where label='token-revoked'),decision.status,
  (select fingerprint from delegated_test_intents where label='token-revoked'),decision.ticket
from public.ai_integration_decide_execution(
  (select id from delegated_test_intents where label='token-revoked'),
  (select fingerprint from delegated_test_intents where label='token-revoked'),
  'cd200000-0000-0000-0000-000000000023',repeat('d',64),'cd200000-0000-0000-0000-000000000027',true) decision;
update public.ai_integration_tokens set revoked_at=clock_timestamp() where token_hash=repeat('d',64);

set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object(
  'sub','cd200000-0000-0000-0000-000000000010','role','authenticated','client_id','cd200000-0000-0000-0000-000000000024',
  'studioflow_ai_action',(select id::text from delegated_test_intents where label='write'))::text,true);
select set_config('request.headers','{}',true);
select throws_ok($$select studioflow_mcp_private.pre_request()$$,'42501',null,
  'a normal authenticated client cannot reuse native OAuth claims or the retired signed action claim');
set local role service_role;

insert into delegated_test_intents(label,id,status,fingerprint,ticket)
select 'claimed',(select id from delegated_test_intents where label='write'),decision.status,
  (select fingerprint from delegated_test_intents where label='write'),decision.ticket
from public.ai_integration_decide_execution(
  (select id from delegated_test_intents where label='write'),
  (select fingerprint from delegated_test_intents where label='write'),
  'cd200000-0000-0000-0000-000000000022',repeat('c',64),'cd200000-0000-0000-0000-000000000026',true) decision;
update delegated_test_intents set id=(select id from delegated_test_intents where label='write') where label='claimed';
select is((select status from delegated_test_intents where label='claimed'),'claimed','matching native grant and payload claim the intent once');
select is((select count(*)::integer from public.ai_integration_decide_execution(
  (select id from delegated_test_intents where label='write'),
  (select fingerprint from delegated_test_intents where label='write'),
  'cd200000-0000-0000-0000-000000000022',repeat('c',64),'cd200000-0000-0000-0000-000000000026',true)),
  1,'a duplicate decision resolves the existing claim without issuing a second ticket');
select is((select ticket from public.ai_integration_decide_execution(
  (select id from delegated_test_intents where label='write'),repeat('0',64),
  'cd200000-0000-0000-0000-000000000022',repeat('c',64),'cd200000-0000-0000-0000-000000000026',true)),
  null,'wrong payload fingerprint cannot obtain an execution ticket');

set local role studioflow_mcp;
select ok(not studioflow_mcp_private.write_permitted(
  jsonb_build_object('role','studioflow_mcp','sub','00000000-0000-0000-0000-000000000001',
    'scope','email','studioflow_actor_id','cd200000-0000-0000-0000-000000000011',
    'session_id','cd200000-0000-0000-0000-000000000026','client_id','cd200000-0000-0000-0000-000000000024'),
  'PATCH','/tasks',(select id::text||'.'||ticket from delegated_test_intents where label='claimed')),
  'delegation for a different actor cannot use the ticket');
select ok(not studioflow_mcp_private.write_permitted(
  jsonb_build_object('role','studioflow_mcp','sub','00000000-0000-0000-0000-000000000001',
    'scope','email','studioflow_actor_id','cd200000-0000-0000-0000-000000000010',
    'session_id','cd200000-0000-0000-0000-000000000025','client_id','cd200000-0000-0000-0000-000000000024'),
  'PATCH','/tasks',(select id::text||'.'||ticket from delegated_test_intents where label='claimed')),
  'ticket cannot be replayed through a different native session');
select ok(not studioflow_mcp_private.write_permitted(
  jsonb_build_object('role','studioflow_mcp','sub','00000000-0000-0000-0000-000000000001',
    'scope','email','studioflow_actor_id','cd200000-0000-0000-0000-000000000010',
    'session_id','cd200000-0000-0000-0000-000000000026','client_id','cd200000-0000-0000-0000-000000000099'),
  'PATCH','/tasks',(select id::text||'.'||ticket from delegated_test_intents where label='claimed')),
  'ticket cannot be replayed through a different native client');
select ok(not studioflow_mcp_private.write_permitted(
  jsonb_build_object('role','studioflow_mcp','sub','00000000-0000-0000-0000-000000000001',
    'scope','email','studioflow_actor_id','cd200000-0000-0000-0000-000000000010',
    'session_id','cd200000-0000-0000-0000-000000000026','client_id','cd200000-0000-0000-0000-000000000024'),
  'DELETE','/tasks',(select id::text||'.'||ticket from delegated_test_intents where label='claimed')),
  'ticket is bound to its exact mutation endpoint');
select ok(not studioflow_mcp_private.write_permitted(
  jsonb_build_object('role','studioflow_mcp','sub','00000000-0000-0000-0000-000000000001',
    'scope','email','studioflow_actor_id','cd200000-0000-0000-0000-000000000010',
    'session_id','cd200000-0000-0000-0000-000000000027','client_id','cd200000-0000-0000-0000-000000000024'),
  'PATCH','/tasks',(select id::text||'.'||ticket from delegated_test_intents where label='token-claimed')),
  'revoking the access token after prepare and claim blocks the guarded request');

select set_config('request.jwt.claims',jsonb_build_object(
  'sub','00000000-0000-0000-0000-000000000001','role','studioflow_mcp','scope','email',
  'studioflow_actor_id','cd200000-0000-0000-0000-000000000010',
  'session_id','cd200000-0000-0000-0000-000000000026','client_id','cd200000-0000-0000-0000-000000000024')::text,true);
select set_config('request.headers',jsonb_build_object('x-studioflow-approved-action',
  (select id::text||'.'||ticket from delegated_test_intents where label='claimed'))::text,true);
select set_config('request.method','PATCH',true);
select set_config('request.path','/tasks',true);
select set_config('request.headers','{}',true);
select throws_ok($$select studioflow_mcp_private.pre_request()$$,'42501',null,
  'a delegated write without the request ticket is denied');
select set_config('request.headers',jsonb_build_object('x-studioflow-approved-action',
  (select id::text||'.'||ticket from delegated_test_intents where label='claimed'))::text,true);
select lives_ok($$select studioflow_mcp_private.pre_request()$$,
  'matching native proof switches to the verified actor for the one guarded write');
select lives_ok($$update public.tasks set status='in_progress'
  where id='cd200000-0000-0000-0000-000000000041'$$,
  'the exact task status change commits through native delegated execution');
select is((select status from public.tasks where id='cd200000-0000-0000-0000-000000000041'),'in_progress',
  'the delegated actor identity is applied to the successful write');

set local role service_role;
select lives_ok($$select public.ai_integration_finish_execution(
  (select id from delegated_test_intents where label='write'),'cd200000-0000-0000-0000-000000000022','completed',
  '{"status":"in_progress"}'::jsonb)$$,'service records the delegated mutation receipt');
select is((select status from public.ai_integration_action_intents
  where id=(select id from delegated_test_intents where label='write')),'completed',
  'a successful guarded write is finalized as completed');
select is((select count(*)::integer from public.ai_integration_audit
  where grant_id='cd200000-0000-0000-0000-000000000022'
    and intent_id=(select id from delegated_test_intents where label='write')
    and action='update_task_status' and outcome='success'),1,
  'the completed write audit records its grant and intent source');

select * from finish();
rollback;
