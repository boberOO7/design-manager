begin;
select no_plan();

insert into public.studios(id,name)
values ('cd100000-0000-0000-0000-000000000001','AI actions studio');
insert into auth.users(id,aud,role,email)
values ('cd100000-0000-0000-0000-000000000010','authenticated','authenticated','actions-admin@example.test');
insert into public.profiles(id,full_name,email,system_role)
values ('cd100000-0000-0000-0000-000000000010','Actions Admin','actions-admin@example.test','admin');
insert into public.studio_members(studio_id,user_id,system_role)
values ('cd100000-0000-0000-0000-000000000001','cd100000-0000-0000-0000-000000000010','admin');
insert into public.ai_integration_settings(studio_id,enabled,write_enabled)
values ('cd100000-0000-0000-0000-000000000001',true,true);
insert into public.ai_integration_clients(client_id,client_name,redirect_uris)
values ('studioflow-actions-client','Actions test client',array['https://client.example/callback']);
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at)
values ('cd100000-0000-0000-0000-000000000020','cd100000-0000-0000-0000-000000000010',
  'cd100000-0000-0000-0000-000000000001','studioflow-actions-client','https://studio.example',
  'https://studio.example/api/mcp',array['studioflow:read','studioflow:write'],now()+interval '30 days');

select ok(not (select execution_consent from public.ai_integration_grants
  where id='cd100000-0000-0000-0000-000000000020'),
  'a grant created without the new explicit execution consent marker remains non-executable');
select ok(not has_function_privilege('authenticated','public.ai_integration_claim_action(uuid,text,boolean)','execute'),
  'the StudioFlow browser can no longer claim MCP action intents');
select ok(not has_function_privilege('service_role','public.ai_integration_issue_execution_ticket(uuid,uuid,uuid)','execute'),
  'the old browser execution-ticket issuer is retired');
select ok(not has_function_privilege('authenticated','public.ai_integration_prepare_execution(uuid,uuid,uuid,text,text,uuid,text,jsonb,jsonb)','execute'),
  'authenticated callers cannot prepare delegated execution intents');
select ok(not has_function_privilege('authenticated','public.ai_integration_decide_execution(uuid,text,uuid,text,uuid,boolean)','execute'),
  'authenticated callers cannot decide or claim delegated execution intents');
select ok(not has_function_privilege('authenticated','public.ai_integration_finish_execution(uuid,uuid,text,jsonb)','execute'),
  'authenticated callers cannot report delegated execution outcomes');
select ok(has_function_privilege('service_role',
  'public.ai_integration_create_execution_code(text,uuid,uuid,text,text,text,text,text,uuid,uuid,text,text,timestamptz,text[])','execute'),
  'only the trusted OAuth broker can issue the consent-marked authorization code');
select ok(not has_function_privilege('authenticated',
  'public.ai_integration_create_execution_code(text,uuid,uuid,text,text,text,text,text,uuid,uuid,text,text,timestamptz,text[])','execute'),
  'browser clients cannot self-issue execution consent');
select throws_ok($$insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at,execution_consent)
  values ('cd100000-0000-0000-0000-000000000021','cd100000-0000-0000-0000-000000000010',
    'cd100000-0000-0000-0000-000000000001','studioflow-actions-client','https://studio.example',
    'https://studio.example/api/mcp',array['studioflow:read'],now()+interval '30 days',true)$$,
  '23514',null,'read-only OAuth scopes cannot be marked as delegated execution consent');

select * from finish();
rollback;
