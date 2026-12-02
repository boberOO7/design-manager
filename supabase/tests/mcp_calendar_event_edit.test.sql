begin;
select plan(8);

create function pg_temp.calendar_edit_id(n integer) returns uuid language sql immutable as $$
  select ('ce120000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

insert into public.studios(id,name) values(pg_temp.calendar_edit_id(1),'Calendar edit fixture');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
  (pg_temp.calendar_edit_id(10),'authenticated','authenticated','calendar-editor@example.test','{}','{}'),
  (pg_temp.calendar_edit_id(11),'authenticated','authenticated','calendar-invitee@example.test','{}','{}');
insert into public.profiles(id,full_name,email,system_role,is_active) values
  (pg_temp.calendar_edit_id(10),'Calendar Editor','calendar-editor@example.test','admin',true),
  (pg_temp.calendar_edit_id(11),'Calendar Organizer','calendar-invitee@example.test','admin',true);
insert into public.studio_members(studio_id,user_id,system_role,is_active) values
  (pg_temp.calendar_edit_id(1),pg_temp.calendar_edit_id(10),'admin',true),
  (pg_temp.calendar_edit_id(1),pg_temp.calendar_edit_id(11),'admin',true);
insert into public.ai_integration_settings(studio_id,enabled,write_enabled) values(pg_temp.calendar_edit_id(1),true,true);
insert into public.ai_integration_clients(client_id,client_name,redirect_uris)
values('mcp-calendar-edit-test','MCP calendar edit test',array['https://client.example/callback']);
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at) values
  (pg_temp.calendar_edit_id(50),pg_temp.calendar_edit_id(10),pg_temp.calendar_edit_id(1),'mcp-calendar-edit-test',
   'https://studio.example','https://studio.example/api/mcp',array['studioflow:read','studioflow:write'],now()+interval '1 day');
select set_config('request.jwt.claim.sub',pg_temp.calendar_edit_id(11)::text,true);
insert into public.calendar_events(id,studio_id,title,event_type,starts_at,ends_at,created_by,organizer_id)
values(pg_temp.calendar_edit_id(20),pg_temp.calendar_edit_id(1),'Review','general',
  '2026-12-03 08:00:00+00','2026-12-03 09:00:00+00',pg_temp.calendar_edit_id(11),pg_temp.calendar_edit_id(11));
insert into public.calendar_event_invites(event_id,user_id,status,invited_by,responded_at)
values(pg_temp.calendar_edit_id(20),pg_temp.calendar_edit_id(11),'pending',pg_temp.calendar_edit_id(11),null),
  (pg_temp.calendar_edit_id(20),pg_temp.calendar_edit_id(10),'pending',pg_temp.calendar_edit_id(11),null);
update public.calendar_event_invites set status='accepted'
where event_id=pg_temp.calendar_edit_id(20) and user_id=pg_temp.calendar_edit_id(11);

create function pg_temp.claim_calendar_edit(n integer, expected_updated_at timestamptz) returns void
language sql set search_path = '' as $$
  insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
    operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
  values(pg_temp.calendar_edit_id(n),pg_temp.calendar_edit_id(50),pg_temp.calendar_edit_id(10),pg_temp.calendar_edit_id(1),
    pg_temp.calendar_edit_id(n+1000),'edit_calendar_event',repeat('a',64),
    jsonb_build_object('kind','domain','operation','edit_calendar_event',
      'request',jsonb_build_object('eventId',pg_temp.calendar_edit_id(20),'title','Planning','attendeeIds',
        jsonb_build_array(pg_temp.calendar_edit_id(11),pg_temp.calendar_edit_id(10),pg_temp.calendar_edit_id(11))),
      'preview',jsonb_build_object('summary','Edit event','fields','[]'::jsonb,'snapshot',
        jsonb_build_object('event',jsonb_build_object('id',pg_temp.calendar_edit_id(20),'studio_id',pg_temp.calendar_edit_id(1),
          'title','Review','event_type','general','project_id',null,'all_day',false,'starts_at','2026-12-03 08:00:00+00',
          'ends_at','2026-12-03 09:00:00+00','description',null,'location',null,'meeting_url',null,'meeting_mode',null,
          'recurrence_rule',null,'cancelled_at',null,'organizer_id',pg_temp.calendar_edit_id(11),'updated_at',expected_updated_at),
          'details',jsonb_build_object('title','Planning','description',null,'location',null,'meetingUrl',null,'meetingMode',null),
          'inviteeIds',jsonb_build_array(pg_temp.calendar_edit_id(10),pg_temp.calendar_edit_id(11)),
          'requestedInviteeIds',jsonb_build_array(pg_temp.calendar_edit_id(10),pg_temp.calendar_edit_id(11))))),
    'claimed',now(),now(),now()+interval '1 minute')
$$;

select pg_temp.claim_calendar_edit(60,(select updated_at from public.calendar_events where id=pg_temp.calendar_edit_id(20)));
select pg_temp.claim_calendar_edit(61,now()-interval '1 hour');
select set_config('request.jwt.claim.sub',pg_temp.calendar_edit_id(10)::text,true);
set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.calendar_edit_id(60)::text,true);
select is(public.edit_mcp_calendar_event(),pg_temp.calendar_edit_id(20),'approved event detail edit returns its event id');
select is((select title from public.calendar_events where id=pg_temp.calendar_edit_id(20)),'Planning','event title is updated');
select is((select status::text from public.calendar_event_invites where event_id=pg_temp.calendar_edit_id(20) and user_id=pg_temp.calendar_edit_id(11)),
  'accepted','organizer RSVP stays unchanged when another administrator edits the event');
select is((select count(*) from public.calendar_event_invites where event_id=pg_temp.calendar_edit_id(20)),
  2::bigint,'explicit attendees keep the organizer and current administrator without duplicating invites');
select set_config('studioflow_ai.domain_intent_id','',true);
select throws_ok($$select public.edit_mcp_calendar_event()$$,'42501','Approved calendar event edit required',
  'event edits require an approved action');
select set_config('studioflow_ai.domain_intent_id',pg_temp.calendar_edit_id(61)::text,true);
select throws_like($$select public.edit_mcp_calendar_event()$$,'%changed or is not manageable%',
  'stale event details are rejected');
reset role;
select is((select mutation_endpoint from private.ai_integration_domain_tools where operation='edit_calendar_event'),
  'POST /rpc/edit_mcp_calendar_event','write gate registers the exact RPC endpoint');
select ok(private.ai_integration_can_use_action('edit_calendar_event',array['studioflow:read','studioflow:write'],true),
  'standard write consent exposes the calendar edit operation');

select * from finish();
rollback;
