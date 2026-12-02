begin;
select plan(15);

create function pg_temp.test_id(n integer) returns uuid language sql immutable as $$
  select ('dec02214-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

insert into public.studios(id,name) values
  (pg_temp.test_id(1),'MCP studio workflow fixture'),
  (pg_temp.test_id(2),'MCP studio workflow other studio');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
  (pg_temp.test_id(10),'authenticated','authenticated','mcp-studio-workflow-admin@example.test','{}','{}'),
  (pg_temp.test_id(11),'authenticated','authenticated','mcp-studio-workflow-team@example.test','{}','{}'),
  (pg_temp.test_id(12),'authenticated','authenticated','mcp-studio-workflow-other@example.test','{}','{}');
insert into public.profiles(id,full_name,email,system_role,is_active) values
  (pg_temp.test_id(10),'MCP Administrator','mcp-studio-workflow-admin@example.test','admin',true),
  (pg_temp.test_id(11),'MCP Teammate','mcp-studio-workflow-team@example.test','employee',true),
  (pg_temp.test_id(12),'MCP Other Administrator','mcp-studio-workflow-other@example.test','admin',true);
insert into public.studio_members(studio_id,user_id,system_role,is_active) values
  (pg_temp.test_id(1),pg_temp.test_id(10),'admin',true),
  (pg_temp.test_id(1),pg_temp.test_id(11),'employee',true),
  (pg_temp.test_id(2),pg_temp.test_id(12),'admin',true);
insert into public.projects(id,studio_id,name,total_area_m2,status,start_date,created_by) values
  (pg_temp.test_id(20),pg_temp.test_id(1),'Fixture project',100,'active',current_date,pg_temp.test_id(10)),
  (pg_temp.test_id(21),pg_temp.test_id(2),'Other studio project',100,'active',current_date,pg_temp.test_id(12));
insert into public.contractor_categories(id,studio_id,name,color_key) values
  (pg_temp.test_id(30),pg_temp.test_id(1),'Fixture category','blue');
insert into public.contractors(id,category_id,name,emails,created_by) values
  (pg_temp.test_id(31),pg_temp.test_id(30),'Fixture contractor',array['fixture@example.test'],pg_temp.test_id(10));
insert into public.office_assignments(id,studio_id,title,creator_id,responsible_id,deadline) values
  (pg_temp.test_id(40),pg_temp.test_id(1),'Order samples',pg_temp.test_id(10),pg_temp.test_id(10),current_date);
insert into public.ai_integration_settings(studio_id,enabled,write_enabled) values
  (pg_temp.test_id(1),true,true);
insert into public.ai_integration_clients(client_id,client_name,redirect_uris) values
  ('mcp-studio-workflows-test','MCP studio workflows test',array['https://client.example/callback']);
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at) values
  (pg_temp.test_id(50),pg_temp.test_id(10),pg_temp.test_id(1),'mcp-studio-workflows-test','https://studio.example',
    'https://studio.example/api/mcp',array['studioflow:read','studioflow:write','studioflow:confidential'],now()+interval '1 day');

create function pg_temp.claim(n integer, operation text, request jsonb, snapshot jsonb) returns void
language sql set search_path = '' as $$
  insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
    operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
  values(pg_temp.test_id(n),pg_temp.test_id(50),pg_temp.test_id(10),pg_temp.test_id(1),pg_temp.test_id(n+1000),
    operation,encode(extensions.digest(convert_to(request::text,'UTF8'),'sha256'),'hex'),
    jsonb_build_object('kind','domain','operation',operation,'request',request,
      'preview',jsonb_build_object('summary','Test preview','fields','[]'::jsonb,'snapshot',snapshot)),
    'claimed',now(),now(),now()+interval '1 minute')
$$;

select is((select count(*) from private.ai_integration_read_endpoints
  where path in ('/contractor_projects','/rpc/get_contractor_rating_summaries') and required_scope='studioflow:confidential'),
  2::bigint,'both contractor detail dependencies require confidential read access');
select ok(not private.ai_integration_can_use_action('set_contractor_project_link',
  array['studioflow:read','studioflow:write'],true),'standard write cannot link contractors');
select ok(not private.ai_integration_can_use_action('manage_office_assignment',
  array['studioflow:read','studioflow:write'],false),'employee cannot manage the assignment metadata');

select pg_temp.claim(60,'set_contractor_project_link',
  jsonb_build_object('contractorId',pg_temp.test_id(31),'projectId',pg_temp.test_id(20),'linked',true),
  '{"linked":false,"contractorName":"Fixture contractor","projectName":"Fixture project"}');
select pg_temp.claim(61,'set_contractor_project_link',
  jsonb_build_object('contractorId',pg_temp.test_id(31),'projectId',pg_temp.test_id(20),'linked',false),
  '{"linked":true,"contractorName":"Fixture contractor","projectName":"Fixture project"}');
select pg_temp.claim(62,'set_contractor_project_link',
  jsonb_build_object('contractorId',pg_temp.test_id(31),'projectId',pg_temp.test_id(21),'linked',true),
  '{"linked":false,"contractorName":"Fixture contractor","projectName":"Other studio project"}');
select pg_temp.claim(63,'manage_office_assignment',
  jsonb_build_object('assignmentId',pg_temp.test_id(40),'responsibleId',pg_temp.test_id(11),
    'priority','urgent','status','in_progress','deadline',null),
  (select jsonb_build_object('updatedAt',updated_at,'responsibleName','MCP Teammate')
    from public.office_assignments where id=pg_temp.test_id(40)));
select pg_temp.claim(64,'manage_office_assignment',
  jsonb_build_object('assignmentId',pg_temp.test_id(40),'responsibleId',pg_temp.test_id(11),
    'priority','low','status','assigned','deadline',null),
  jsonb_build_object('updatedAt',now()-interval '1 hour','responsibleName','MCP Teammate'));

select set_config('request.jwt.claim.sub',pg_temp.test_id(10)::text,true);
set local role authenticated;
select throws_ok($$select public.set_mcp_contractor_project_link()$$,'42501','Approved StudioFlow action required',
  'contractor link requires a matching claimed action');
select throws_ok($$select public.manage_mcp_office_assignment()$$,'42501','Approved StudioFlow action required',
  'office assignment management requires a matching claimed action');

select set_config('studioflow_ai.domain_intent_id',pg_temp.test_id(60)::text,true);
select is(public.set_mcp_contractor_project_link(),true,'approved contractor link succeeds');
select is((select count(*) from public.contractor_projects where contractor_id=pg_temp.test_id(31) and project_id=pg_temp.test_id(20)),
  1::bigint,'link is visible after creation');
select throws_like($$select public.set_mcp_contractor_project_link()$$,'%changed after preview%',
  'a changed link state invalidates an old preview');
select set_config('studioflow_ai.domain_intent_id',pg_temp.test_id(61)::text,true);
select is(public.set_mcp_contractor_project_link(),true,'approved contractor unlink succeeds');
select is((select count(*) from public.contractor_projects where contractor_id=pg_temp.test_id(31)),
  0::bigint,'unlink removes the requested association');
select set_config('studioflow_ai.domain_intent_id',pg_temp.test_id(62)::text,true);
select throws_ok($$select public.set_mcp_contractor_project_link()$$,'42501',null,'cross-studio link is denied');

select set_config('studioflow_ai.domain_intent_id',pg_temp.test_id(63)::text,true);
select is(public.manage_mcp_office_assignment(),pg_temp.test_id(40),'approved assignment edit succeeds');
select is((select row(responsible_id,priority,status::text,deadline) from public.office_assignments where id=pg_temp.test_id(40)),
  row(pg_temp.test_id(11),'urgent'::text,'in_progress'::text,null::date),
  'assignment is reassigned, reprioritized and cleared using the canonical RPC');
select set_config('studioflow_ai.domain_intent_id',pg_temp.test_id(64)::text,true);
select throws_like($$select public.manage_mcp_office_assignment()$$,'%changed after preview%','stale assignment preview is rejected');
select set_config('studioflow_ai.domain_intent_id',pg_temp.test_id(60)::text,true);
select throws_ok($$select public.manage_mcp_office_assignment()$$,'42501','Approved StudioFlow action required',
  'a contractor intent cannot mutate an assignment');
reset role;
select * from finish();
rollback;
