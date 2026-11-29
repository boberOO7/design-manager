begin;
select no_plan();

insert into public.studios(id,name) values
  ('cb100000-0000-0000-0000-000000000001','AI digest test studio');
insert into auth.users(id,aud,role,email) values
  ('cb100000-0000-0000-0000-000000000010','authenticated','authenticated','digest-a@example.test'),
  ('cb100000-0000-0000-0000-000000000011','authenticated','authenticated','digest-b@example.test');
insert into public.profiles(id,full_name,email,system_role) values
  ('cb100000-0000-0000-0000-000000000010','Digest A','digest-a@example.test','employee'),
  ('cb100000-0000-0000-0000-000000000011','Digest B','digest-b@example.test','employee');
insert into public.studio_members(studio_id,user_id,system_role) values
  ('cb100000-0000-0000-0000-000000000001','cb100000-0000-0000-0000-000000000010','employee'),
  ('cb100000-0000-0000-0000-000000000001','cb100000-0000-0000-0000-000000000011','employee');
insert into public.ai_integration_settings(studio_id,enabled,write_enabled) values
  ('cb100000-0000-0000-0000-000000000001',true,false);
insert into public.ai_integration_clients(client_id,client_name,redirect_uris) values
  ('studioflow-digest-client','Digest client',array['https://client.example/callback']);
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at) values
  ('cb100000-0000-0000-0000-000000000020','cb100000-0000-0000-0000-000000000010','cb100000-0000-0000-0000-000000000001','studioflow-digest-client','https://studio.example','https://studio.example/api/mcp',array['studioflow:read'],now()+interval '30 days'),
  ('cb100000-0000-0000-0000-000000000021','cb100000-0000-0000-0000-000000000010','cb100000-0000-0000-0000-000000000001','studioflow-digest-client','https://studio.example','https://studio.example/api/mcp',array['studioflow:read'],now()+interval '30 days'),
  ('cb100000-0000-0000-0000-000000000023','cb100000-0000-0000-0000-000000000010','cb100000-0000-0000-0000-000000000001','studioflow-digest-client','https://studio.example','https://studio.example/api/mcp',array['studioflow:write'],now()+interval '30 days'),
  ('cb100000-0000-0000-0000-000000000024','cb100000-0000-0000-0000-000000000010','cb100000-0000-0000-0000-000000000001','studioflow-digest-client','https://studio.example','https://studio.example/api/mcp',array['studioflow:read','studioflow:write'],now()+interval '30 days'),
  ('cb100000-0000-0000-0000-000000000022','cb100000-0000-0000-0000-000000000011','cb100000-0000-0000-0000-000000000001','studioflow-digest-client','https://studio.example','https://studio.example/api/mcp',array['studioflow:read'],now()+interval '30 days');

select set_config('request.jwt.claim.sub','cb100000-0000-0000-0000-000000000010',true);
set local role authenticated;

select is((select enabled from public.ai_integration_get_digest_preference()),false,'personal digest is disabled by default');
select throws_ok(
  $$select public.ai_integration_set_digest_preference(true,'cb100000-0000-0000-0000-000000000022')$$,
  'P0001',null,'a user cannot opt into another member''s grant');
select throws_ok(
  $$select public.ai_integration_set_digest_preference(true,'cb100000-0000-0000-0000-000000000023')$$,
  'P0001',null,'a user cannot opt into a write-only grant they own');
select lives_ok(
  $$select public.ai_integration_set_digest_preference(true,'cb100000-0000-0000-0000-000000000020')$$,
  'a user can enable a personal digest with their active read grant');
select lives_ok(
  $$select public.ai_integration_set_digest_preference(true,'cb100000-0000-0000-0000-000000000024')$$,
  'a read grant remains valid when it includes additional scopes');
select lives_ok(
  $$select public.ai_integration_set_digest_preference(true,'cb100000-0000-0000-0000-000000000021')$$,
  'a user can replace the selected AI client grant');
select is((select count(*)::integer from public.ai_integration_get_digest_preference()),1,'a user has one digest preference across clients');
select is((select grant_id from public.ai_integration_get_digest_preference()),'cb100000-0000-0000-0000-000000000021'::uuid,'preference is bound to the selected active grant');
select throws_ok($$select * from public.ai_integration_daily_digest_preferences$$,'42501',null,'preference rows are not directly visible');

set local role postgres;
select is(private.run_ai_integration_daily_digest('2026-10-24 08:59:00 Europe/Kyiv'::timestamptz),0,'digest waits until 09:00 during daylight saving time');
select is(private.run_ai_integration_daily_digest('2026-10-24 09:00:00 Europe/Kyiv'::timestamptz),1,'digest sends at 09:00 EEST');
select is(private.run_ai_integration_daily_digest('2026-10-25 08:59:00 Europe/Kyiv'::timestamptz),0,'digest waits until 09:00 after the autumn clock change');
select is(private.run_ai_integration_daily_digest('2026-10-25 09:00:00 Europe/Kyiv'::timestamptz),1,'digest sends at 09:00 EET after the autumn clock change');
select is(private.run_ai_integration_daily_digest('2026-10-25 23:59:00 Europe/Kyiv'::timestamptz),0,'a late retry does not duplicate the local day across the DST boundary');
select is((select count(*)::integer from public.notifications where notification_type='studioflow_daily_digest' and recipient_id='cb100000-0000-0000-0000-000000000010'),2,'DST boundary sends one notification per local day');
select is(private.run_ai_integration_daily_digest('2026-11-29 08:59:00 Europe/Kyiv'::timestamptz),0,'digest waits until 09:00 Europe/Kyiv');
select is(private.run_ai_integration_daily_digest('2026-11-29 09:00:00 Europe/Kyiv'::timestamptz),1,'digest sends at the opted-in local hour');
select is(private.run_ai_integration_daily_digest('2026-11-29 23:59:00 Europe/Kyiv'::timestamptz),0,'late hourly retry does not duplicate the local day');
select is((select count(*)::integer from public.notifications where notification_type='studioflow_daily_digest' and recipient_id='cb100000-0000-0000-0000-000000000010' and metadata->>'date'='2026-11-29'),1,'one daily in-app notification is created');
select is((select href from public.notifications where notification_type='studioflow_daily_digest' and recipient_id='cb100000-0000-0000-0000-000000000010' limit 1),'/my-tasks','digest links to the existing personal task surface');
select is(private.run_ai_integration_daily_digest('2026-11-30 09:00:00 Europe/Kyiv'::timestamptz),1,'the next local day can send once');

set local role authenticated;
select lives_ok($$select public.ai_integration_set_digest_preference(false,null)$$,'the first member cancels future reminders');
set local request.jwt.claim.sub='cb100000-0000-0000-0000-000000000011';
select lives_ok(
  $$select public.ai_integration_set_digest_preference(true,'cb100000-0000-0000-0000-000000000022')$$,
  'a second member can independently opt in');
set local role postgres;
update public.ai_integration_grants set revoked_at=now() where id='cb100000-0000-0000-0000-000000000022';
select is(private.run_ai_integration_daily_digest('2026-12-01 09:00:00 Europe/Kyiv'::timestamptz),0,'revoked access stops scheduled reminders');
select is((select count(*)::integer from public.notifications where notification_type='studioflow_daily_digest' and recipient_id='cb100000-0000-0000-0000-000000000011'),0,'revocation creates no reminder');

select set_config('request.jwt.claim.sub','cb100000-0000-0000-0000-000000000010',true);
set local role authenticated;
select lives_ok($$select public.ai_integration_set_digest_preference(true,'cb100000-0000-0000-0000-000000000021')$$,'the first member can enable reminders again');
set local role postgres;
update public.ai_integration_settings set enabled=false where studio_id='cb100000-0000-0000-0000-000000000001';
select is(private.run_ai_integration_daily_digest('2026-12-02 09:00:00 Europe/Kyiv'::timestamptz),0,'tenant disable stops scheduled reminders');
set local role authenticated;
select lives_ok($$select public.ai_integration_set_digest_preference(false,null)$$,'the user can cancel their daily digest even while tenant integrations are disabled');
set local role postgres;
update public.ai_integration_grants set created_at=now()-interval '200 days',expires_at=now()-interval '190 days'
  where id='cb100000-0000-0000-0000-000000000022';
select lives_ok($$select private.ai_integration_prune_expired()$$,'expired grant with an enabled preference does not block pruning');
select ok(not exists(select 1 from public.ai_integration_grants where id='cb100000-0000-0000-0000-000000000022'),
  'expired grant is removed');
select ok(exists(select 1 from public.ai_integration_daily_digest_preferences
  where user_id='cb100000-0000-0000-0000-000000000011' and grant_id is null and not enabled),
  'pruning detaches and disables the preference while keeping its deduplication row');
select is((select schedule from cron.job where jobname='studioflow-ai-daily-digest' and database=current_database()),'0 * * * *','digest is scheduled on the local hour boundary');
select is((select active from cron.job where jobname='studioflow-ai-daily-digest' and database=current_database()),false,'scheduled digest delivery requires operator activation');
select ok(not has_function_privilege('anon','public.ai_integration_set_digest_preference(boolean,uuid)','execute'),'anonymous users cannot opt in');

select * from finish();
rollback;
