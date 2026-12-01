begin;
select plan(21);

insert into public.studios(id,name) values
  ('ad410000-0000-0000-0000-000000000001','First MCP administrator studio'),
  ('ad410000-0000-0000-0000-000000000002','Second MCP administrator studio');

insert into auth.users(id,aud,role,email)
select id,'authenticated','authenticated',label||'@example.test'
from (values
  ('ad410000-0000-0000-0000-000000000010'::uuid,'mcp-first-admin'),
  ('ad410000-0000-0000-0000-000000000011'::uuid,'mcp-second-admin'),
  ('ad410000-0000-0000-0000-000000000012'::uuid,'mcp-third-admin'),
  ('ad410000-0000-0000-0000-000000000013'::uuid,'mcp-employee'),
  ('ad410000-0000-0000-0000-000000000014'::uuid,'mcp-other-studio-admin')
) u(id,label);

insert into public.profiles(id,full_name,email,system_role)
select id,email,email,'admin'
from auth.users where id::text like 'ad410000-0000-0000-0000-00000000001%';

-- Deliberately keep the employee's profile descriptive role as admin.
insert into public.studio_members(studio_id,user_id,system_role) values
  ('ad410000-0000-0000-0000-000000000001','ad410000-0000-0000-0000-000000000010','admin'),
  ('ad410000-0000-0000-0000-000000000001','ad410000-0000-0000-0000-000000000011','admin'),
  ('ad410000-0000-0000-0000-000000000001','ad410000-0000-0000-0000-000000000012','admin'),
  ('ad410000-0000-0000-0000-000000000001','ad410000-0000-0000-0000-000000000013','employee'),
  ('ad410000-0000-0000-0000-000000000002','ad410000-0000-0000-0000-000000000014','admin');

insert into public.ai_integration_settings(studio_id,enabled,write_enabled) values
  ('ad410000-0000-0000-0000-000000000001',true,true),
  ('ad410000-0000-0000-0000-000000000002',true,false);

insert into auth.oauth_clients(id,client_type,registration_type,redirect_uris,grant_types,token_endpoint_auth_method) values
  ('ad410000-0000-0000-0000-000000000020','confidential','manual','https://studio.example/oauth/supabase-return','authorization_code,refresh_token','client_secret_basic'),
  ('ad410000-0000-0000-0000-000000000021','confidential','manual','https://other.example/callback','authorization_code,refresh_token','client_secret_basic');
insert into private.ai_integration_native_clients(native_client_id) values ('ad410000-0000-0000-0000-000000000020');

insert into auth.sessions(id,user_id,oauth_client_id,scopes) values
  ('ad410000-0000-0000-0000-000000000030','ad410000-0000-0000-0000-000000000011','ad410000-0000-0000-0000-000000000020','email'),
  ('ad410000-0000-0000-0000-000000000031','ad410000-0000-0000-0000-000000000013','ad410000-0000-0000-0000-000000000020','email'),
  ('ad410000-0000-0000-0000-000000000032','ad410000-0000-0000-0000-000000000011','ad410000-0000-0000-0000-000000000021','email');

insert into public.ai_integration_clients(client_id,client_name,redirect_uris) values
  ('administrator-availability-test','Administrator availability test',array['https://client.example/callback']);
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at) values
  ('ad410000-0000-0000-0000-000000000040','ad410000-0000-0000-0000-000000000011','ad410000-0000-0000-0000-000000000001',
   'administrator-availability-test','https://studio.example','https://studio.example/api/mcp',array['studioflow:read'],now()+interval '1 day'),
  ('ad410000-0000-0000-0000-000000000041','ad410000-0000-0000-0000-000000000013','ad410000-0000-0000-0000-000000000001',
   'administrator-availability-test','https://studio.example','https://studio.example/api/mcp',array['studioflow:read'],now()+interval '1 day'),
  ('ad410000-0000-0000-0000-000000000042','ad410000-0000-0000-0000-000000000011','ad410000-0000-0000-0000-000000000001',
   'administrator-availability-test','https://studio.example','https://studio.example/api/mcp',array['studioflow:read'],now()+interval '1 day');
insert into private.ai_integration_delegated_sessions(native_session_id,grant_id,proof_key,encrypted_tokens,access_expires_at) values
  ('ad410000-0000-0000-0000-000000000030','ad410000-0000-0000-0000-000000000040',repeat('a',64),'fixture',now()+interval '1 hour'),
  ('ad410000-0000-0000-0000-000000000031','ad410000-0000-0000-0000-000000000041',repeat('b',64),'fixture',now()+interval '1 hour'),
  ('ad410000-0000-0000-0000-000000000032','ad410000-0000-0000-0000-000000000042',repeat('c',64),'fixture',now()+interval '1 hour');

select ok(to_regclass('private.ai_integration_pilot') is null,'human pilot roster is retired');
select ok(not has_function_privilege('authenticated','public.ai_integration_admin_allows(uuid,uuid,uuid)','execute'),
  'regular sessions cannot invoke the service eligibility RPC');
select ok(not has_table_privilege('supabase_auth_admin','private.ai_integration_native_clients','select'),
  'Auth hook does not receive table access to the broker registry');
select ok(has_function_privilege('supabase_auth_admin','studioflow_mcp_private.admin_has_access(uuid,uuid,uuid)','execute'),
  'Auth hook has the narrow eligibility privilege');

set local role service_role;
select is(public.ai_integration_admin_allows('ad410000-0000-0000-0000-000000000010','ad410000-0000-0000-0000-000000000001','ad410000-0000-0000-0000-000000000020'),true,'first administrator can connect');
select is(public.ai_integration_admin_allows('ad410000-0000-0000-0000-000000000011','ad410000-0000-0000-0000-000000000001','ad410000-0000-0000-0000-000000000020'),true,'second administrator can connect without roster enrollment');
select is(public.ai_integration_admin_allows('ad410000-0000-0000-0000-000000000012','ad410000-0000-0000-0000-000000000001','ad410000-0000-0000-0000-000000000020'),true,'third administrator can connect without roster enrollment');
select is(public.ai_integration_admin_allows('ad410000-0000-0000-0000-000000000013','ad410000-0000-0000-0000-000000000001','ad410000-0000-0000-0000-000000000020'),false,'employee profile metadata cannot supply administrator eligibility');
select is(public.ai_integration_admin_allows('ad410000-0000-0000-0000-000000000014','ad410000-0000-0000-0000-000000000001','ad410000-0000-0000-0000-000000000020'),false,'another studio administrator cannot authorize against the first studio');
select is(public.ai_integration_admin_allows('ad410000-0000-0000-0000-000000000014','ad410000-0000-0000-0000-000000000002','ad410000-0000-0000-0000-000000000020'),true,'another enabled studio can use the same trusted broker');
select is(public.ai_integration_admin_allows('ad410000-0000-0000-0000-000000000011',null,'ad410000-0000-0000-0000-000000000020'),false,'service eligibility requires an explicit target studio');
select is(public.ai_integration_admin_allows('ad410000-0000-0000-0000-000000000011','ad410000-0000-0000-0000-000000000001','ad410000-0000-0000-0000-000000000021'),false,'an unrelated confidential OAuth client cannot act as broker');
select is(public.ai_integration_pilot_allows('ad410000-0000-0000-0000-000000000012','ad410000-0000-0000-0000-000000000001','ad410000-0000-0000-0000-000000000020'),true,'the deployed application compatibility RPC follows the new eligibility rule');
select is((select count(*)::int from public.ai_integration_read_delegated_session('ad410000-0000-0000-0000-000000000040')),1,'the existing administrator grant stays bound to its native session');
select is((select count(*)::int from public.ai_integration_read_delegated_session('ad410000-0000-0000-0000-000000000041')),0,'an employee cannot use a previously issued grant');
select is((select count(*)::int from public.ai_integration_read_delegated_session('ad410000-0000-0000-0000-000000000042')),0,'an administrator grant cannot load a session from an untrusted broker');

reset role;
create temporary table mcp_admin_hook_events (actor text primary key, event jsonb not null);
insert into mcp_admin_hook_events
select actor,jsonb_build_object('user_id',id,'authentication_method','oauth_provider_authorization_code','claims',
  jsonb_build_object('sub',id,'client_id',client,'scope','email','session_id',session_id,'is_anonymous',false))
from (values
 ('admin','ad410000-0000-0000-0000-000000000011','ad410000-0000-0000-0000-000000000020','ad410000-0000-0000-0000-000000000030'),
 ('employee','ad410000-0000-0000-0000-000000000013','ad410000-0000-0000-0000-000000000020','ad410000-0000-0000-0000-000000000031')
) u(actor,id,client,session_id);

select is(
  (private.ai_integration_oauth_token_hook((select event from mcp_admin_hook_events where actor='admin')))#>>'{claims,sub}',
  '00000000-0000-0000-0000-000000000001','Auth issues a synthetic subject for a newly eligible administrator');
select throws_ok($$select private.ai_integration_oauth_token_hook(event) from mcp_admin_hook_events where actor='employee'$$,
  'P0001','Native OAuth session is unavailable for StudioFlow delegation','Auth refuses to mint or refresh an employee native JWT');

update public.studio_members set system_role='employee'
where user_id='ad410000-0000-0000-0000-000000000011' and studio_id='ad410000-0000-0000-0000-000000000001';
update public.ai_integration_settings set enabled=false
where studio_id='ad410000-0000-0000-0000-000000000002';
update public.profiles set is_active=false where id='ad410000-0000-0000-0000-000000000012';

set local role service_role;
select is((select count(*)::int from public.ai_integration_read_delegated_session('ad410000-0000-0000-0000-000000000040')),0,'demotion closes existing MCP access');
select is(public.ai_integration_admin_allows('ad410000-0000-0000-0000-000000000014','ad410000-0000-0000-0000-000000000002','ad410000-0000-0000-0000-000000000020'),false,'a disabled studio cannot connect');
select is(public.ai_integration_admin_allows('ad410000-0000-0000-0000-000000000012','ad410000-0000-0000-0000-000000000001','ad410000-0000-0000-0000-000000000020'),false,'an inactive profile cannot connect');

reset role;
select * from finish();
rollback;
