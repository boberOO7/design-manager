begin;
select no_plan();

insert into public.studios(id,name)
values ('ca100000-0000-0000-0000-000000000001','AI integration OAuth test');
insert into auth.users(id,aud,role,email)
values ('ca100000-0000-0000-0000-000000000010','authenticated','authenticated','ai-oauth-admin@example.test'),
       ('ca100000-0000-0000-0000-000000000011','authenticated','authenticated','ai-oauth-employee@example.test');
insert into public.profiles(id,full_name,email,system_role)
select id,'AI integration actor',email,'admin' from auth.users
where id='ca100000-0000-0000-0000-000000000010';
insert into public.profiles(id,full_name,email,system_role)
select id,'AI integration actor',email,'employee' from auth.users
where id='ca100000-0000-0000-0000-000000000011';
insert into public.studio_members(studio_id,user_id,system_role)
values ('ca100000-0000-0000-0000-000000000001','ca100000-0000-0000-0000-000000000010','admin'),
       ('ca100000-0000-0000-0000-000000000001','ca100000-0000-0000-0000-000000000011','employee');

create temporary table ai_oauth_exchange(payload jsonb);
grant insert, select on ai_oauth_exchange to service_role;
grant select on ai_oauth_exchange to authenticated;

set local request.jwt.claim.sub='ca100000-0000-0000-0000-000000000010';
set local role authenticated;
select is((select enabled from public.ai_integration_get_settings()),false,'tenant integration defaults disabled');
select throws_ok($$select public.ai_integration_set_settings(false,true)$$,'P0001',null,'write grant cannot be activated before tenant enable');
select lives_ok($$select public.ai_integration_set_settings(true,false)$$,'active administrator enables read integration');
select is((select enabled from public.ai_integration_get_settings()),true,'tenant read integration is enabled');
select is((select write_enabled from public.ai_integration_get_settings()),false,'write integration remains disabled by default');
select throws_ok($$select * from public.ai_integration_grants$$,'42501',null,'authenticated user cannot read credential grant table');
select throws_ok($$select * from public.ai_integration_tokens$$,'42501',null,'authenticated user cannot read token table');
select ok(not has_function_privilege('anon','public.ai_integration_exchange_code(text,text,text,text,text,text,text,text,integer,integer)','execute'),'anonymous cannot exchange OAuth codes');
select ok(not has_function_privilege('authenticated','public.ai_integration_exchange_code(text,text,text,text,text,text,text,text,integer,integer)','execute'),'authenticated user cannot call service exchange');
select ok(not has_function_privilege('anon','public.ai_integration_get_settings()','execute'),'anonymous cannot call browser grant management');

set local role service_role;
select lives_ok($$select public.ai_integration_register_client(
  'studioflow-test-client','StudioFlow test client',array['https://client.example/callback'])$$,'service registers exact OAuth callback');
select lives_ok($$select public.ai_integration_create_code(
  'code_hash_for_ai_oauth_test_000000000001000000000000000000000000',
  'ca100000-0000-0000-0000-000000000010',
  'ca100000-0000-0000-0000-000000000001',
  'studioflow-test-client','https://client.example/callback',
  'https://studio.example','https://studio.example/api/mcp',
  translate(rtrim(encode(extensions.digest(convert_to('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-','UTF8'),'sha256'),'base64'),'='),'+/','-_'),
  array['studioflow:read'])$$,'service creates short lived read consent code for active member');
select throws_ok($$select public.ai_integration_create_code(
  'duplicate_code_hash_for_ai_oauth_test_00000100000000000000000000',
  'ca100000-0000-0000-0000-000000000010',
  'ca100000-0000-0000-0000-000000000001',
  'studioflow-test-client','https://client.example/callback',
  'https://studio.example','https://studio.example/api/mcp',
  translate(rtrim(encode(extensions.digest(convert_to('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-','UTF8'),'sha256'),'base64'),'='),'+/','-_'),
  array['studioflow:read'])$$,'23505',null,'one pending code is unique to the consent binding');
insert into ai_oauth_exchange
select public.ai_integration_exchange_code(
  'code_hash_for_ai_oauth_test_000000000001000000000000000000000000',
  'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-',
  'https://client.example/callback','studioflow-test-client',
  'https://studio.example','https://studio.example/api/mcp',
  'access_hash_for_ai_oauth_test_0000001000000000000000000000000000','refresh_hash_for_ai_oauth_test_000000100000000000000000000000000',300,86400);
select is(jsonb_typeof(payload),'object','authorization code exchanges atomically into a grant') from ai_oauth_exchange;
select is(payload->>'user_id','ca100000-0000-0000-0000-000000000010','exchange binds the approved user') from ai_oauth_exchange;
select is(payload->>'studio_id','ca100000-0000-0000-0000-000000000001','exchange binds the approved tenant') from ai_oauth_exchange;
select is((select count(*)::integer from public.ai_integration_tokens
  where grant_id in (select (payload->>'grant_id')::uuid from ai_oauth_exchange)),2,'only token hashes are stored for the issued pair');
select is((select count(*)::integer from public.ai_integration_authorization_codes
  where code_hash='code_hash_for_ai_oauth_test_000000000001000000000000000000000000' and used_at is not null),1,'authorization code is single use');
select throws_ok($$select public.ai_integration_exchange_code(
  'code_hash_for_ai_oauth_test_000000000001000000000000000000000000','abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-',
  'https://client.example/callback','studioflow-test-client','https://studio.example',
  'https://studio.example/api/mcp','next_access_hash_for_ai_oauth_test_00100000000000000000000000000','next_refresh_hash_for_ai_oauth_test_0010000000000000000000000000',300,86400
)$$,'P0001',null,'used authorization code cannot be exchanged twice');
select is((select count(*)::integer from public.ai_integration_tokens
  where grant_id in (select (payload->>'grant_id')::uuid from ai_oauth_exchange)),2,'code replay creates no additional tokens');
select is((select count(*)::integer from public.ai_integration_resolve_access(
  'access_hash_for_ai_oauth_test_0000001000000000000000000000000000','https://studio.example',
  'https://studio.example/api/mcp')),1,'valid access token resolves to bound actor');
select is((select count(*)::integer from public.ai_integration_resolve_access(
  'access_hash_for_ai_oauth_test_0000001000000000000000000000000000','https://attacker.example',
  'https://studio.example/api/mcp')),0,'issuer mismatch cannot resolve token');
select is((select count(*)::integer from public.ai_integration_resolve_access(
  'access_hash_for_ai_oauth_test_0000001000000000000000000000000000','https://studio.example',
  'https://attacker.example/mcp')),0,'resource mismatch cannot resolve token');

select lives_ok($$select public.ai_integration_register_client(
  'https://chatgpt.com/oauth/codex/client.json','Codex',array['http://127.0.0.1/callback','http://localhost/callback']
)$$,'published native client is registered with the portless callbacks');
select lives_ok($$select public.ai_integration_create_code(
  repeat('n',64), 'ca100000-0000-0000-0000-000000000010', 'ca100000-0000-0000-0000-000000000001',
  'https://chatgpt.com/oauth/codex/client.json','http://127.0.0.1:48101/callback',
  'https://studio.example','https://studio.example/api/mcp',
  translate(rtrim(encode(extensions.digest(convert_to(repeat('v',43),'UTF8'),'sha256'),'base64'),'='),'+/','-_'),
  array['studioflow:read'])$$,'native client may choose a loopback port');
select throws_ok($$select public.ai_integration_exchange_code(
  repeat('n',64),repeat('v',43),'http://127.0.0.1:48102/callback','https://chatgpt.com/oauth/codex/client.json',
  'https://studio.example','https://studio.example/api/mcp',repeat('a',64),repeat('r',64),300,86400
)$$,'P0001',null,'authorization code retains the precise port from consent');
select lives_ok($$select public.ai_integration_exchange_code(
  repeat('n',64),repeat('v',43),'http://127.0.0.1:48101/callback','https://chatgpt.com/oauth/codex/client.json',
  'https://studio.example','https://studio.example/api/mcp',repeat('a',64),repeat('r',64),300,86400
)$$,'native authorization code exchanges on the exact callback');
select lives_ok($$select public.ai_integration_audit_tool(
  (select grant_id from public.ai_integration_tokens where token_hash=repeat('a',64)),'list_projects',false
)$$,'failed MCP call is audited');
select is((select g.last_used_at from public.ai_integration_grants g
  join public.ai_integration_tokens t on t.grant_id=g.id where t.token_hash=repeat('a',64)),
  null::timestamptz,'failed MCP call does not mark usage');
select lives_ok($$select public.ai_integration_audit_tool(
  (select grant_id from public.ai_integration_tokens where token_hash=repeat('a',64)),'list_projects',true
)$$,'successful MCP call is audited');
set local role authenticated;
select is((select count(*)::integer from public.ai_integration_list_grants() where last_used_at is not null),1,
  'activity belongs to the exact connection used');
select is((select is_usable from public.ai_integration_list_grants() where client_id='https://chatgpt.com/oauth/codex/client.json'),
  false,'grant without a delegated pilot session is not active');
set local request.jwt.claim.sub='ca100000-0000-0000-0000-000000000011';
select is((select count(*)::integer from public.ai_integration_list_grants()),0,'employee cannot read another user’s connections');
set local request.jwt.claim.sub='ca100000-0000-0000-0000-000000000010';
select lives_ok($$select public.ai_integration_revoke_grant(
  (select id from public.ai_integration_list_grants() where client_id='https://chatgpt.com/oauth/codex/client.json')
)$$,'owner can revoke a stale connection');
set local role service_role;

insert into ai_oauth_exchange
select public.ai_integration_rotate_refresh(
  'refresh_hash_for_ai_oauth_test_000000100000000000000000000000000','rotated_access_hash_for_ai_oauth_test_00000100000000000000000000',
  'rotated_refresh_hash_for_ai_oauth_test_0000010000000000000000000','studioflow-test-client',
  'https://studio.example','https://studio.example/api/mcp',300,86400);
select is((select count(*)::integer from public.ai_integration_tokens
  where grant_id in (select (payload->>'grant_id')::uuid from ai_oauth_exchange)),4,'refresh rotates atomically to new token hashes');
select throws_ok($$select public.ai_integration_rotate_refresh(
  'refresh_hash_for_ai_oauth_test_000000100000000000000000000000000','replay_access_hash_for_ai_oauth_test_000000010000000000000000000',
  'replay_refresh_hash_for_ai_oauth_test_00000010000000000000000000','wrong-client',
  'https://studio.example','https://studio.example/api/mcp',300,86400
)$$,'P0001',null,'wrong client cannot consume or revoke a token family');
select is((select count(*)::integer from public.ai_integration_resolve_access(
  'rotated_access_hash_for_ai_oauth_test_00000100000000000000000000','https://studio.example',
  'https://studio.example/api/mcp')),1,'binding failure leaves rotated token valid');
select is(public.ai_integration_rotate_refresh(
  'refresh_hash_for_ai_oauth_test_000000100000000000000000000000000','replay_access_hash_for_ai_oauth_test_000000010000000000000000000',
  'replay_refresh_hash_for_ai_oauth_test_00000010000000000000000000','studioflow-test-client',
  'https://studio.example','https://studio.example/api/mcp',300,86400,array['studioflow:read']
) ->> 'error','invalid_grant','reused refresh token is rejected after replay revocation commits');
select is((select count(*)::integer from public.ai_integration_resolve_access(
  'rotated_access_hash_for_ai_oauth_test_00000100000000000000000000','https://studio.example',
  'https://studio.example/api/mcp')),0,'refresh replay revokes grant and token family');

set local role postgres;
select is((select count(*)::integer from public.ai_integration_tokens
  where grant_id in (select (payload->>'grant_id')::uuid from ai_oauth_exchange)),4,'rotated token records contain only stored hashes');
set local request.jwt.claim.sub='ca100000-0000-0000-0000-000000000010';
set local role authenticated;
select is((select count(*)::integer from public.ai_integration_list_grants()),0,'revoked grants are omitted from active integrations');
select lives_ok($$select public.ai_integration_revoke_grant((select (payload->>'grant_id')::uuid from ai_oauth_exchange limit 1))$$,'owner revokes their grant');
select throws_ok($$select public.ai_integration_set_settings(false,true)$$,'P0001',null,'tenant cannot disable read access while retaining writes');
select lives_ok($$select public.ai_integration_set_settings(false,false)$$,'administrator disables integrations');
select is((select enabled from public.ai_integration_get_settings()),false,'tenant setting reverts to disabled');
set local request.jwt.claim.sub='ca100000-0000-0000-0000-000000000011';
select throws_ok($$select public.ai_integration_set_settings(true,false)$$,'P0001',null,'employee cannot change tenant integration settings');
set local role postgres;
select ok((select bool_and(relrowsecurity) from pg_class where oid in (
  'public.ai_integration_settings'::regclass,'public.ai_integration_clients'::regclass,
  'public.ai_integration_grants'::regclass,'public.ai_integration_authorization_codes'::regclass,
  'public.ai_integration_tokens'::regclass,'public.ai_integration_rate_limits'::regclass,
  'public.ai_integration_audit'::regclass)),'all integration credential tables keep RLS enabled');
select * from finish();
rollback;
