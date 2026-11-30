begin;
select plan(7);

create function pg_temp.fixture(n integer) returns uuid language sql immutable as $$
  select ('cd830000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

insert into public.studios(id,name) values(pg_temp.fixture(1),'MCP conversion fixture');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values(pg_temp.fixture(2),'authenticated','authenticated','mcp-conversion@example.test','{}','{}',now(),now());
insert into public.profiles(id,full_name,email,system_role,is_active)
values(pg_temp.fixture(2),'CRM conversion administrator','mcp-conversion@example.test','admin',true);
insert into public.studio_members(studio_id,user_id,system_role,is_active)
values(pg_temp.fixture(1),pg_temp.fixture(2),'admin',true);
insert into public.crm_leads(id,studio_id,client_name,first_contact_date,status,internal_notes)
values(pg_temp.fixture(3),pg_temp.fixture(1),'Conversion client',current_date,'proposal','Private note preserved');
insert into public.ai_integration_settings(studio_id,enabled,write_enabled) values(pg_temp.fixture(1),true,true);
insert into public.ai_integration_clients(client_id,client_name,redirect_uris)
values('crm-conversion-fixture','CRM conversion fixture',array['https://client.example/callback']);
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at)
values(pg_temp.fixture(4),pg_temp.fixture(2),pg_temp.fixture(1),'crm-conversion-fixture','https://studio.example',
  'https://studio.example/api/mcp',array['studioflow:read','studioflow:write','studioflow:crm'],now()+interval '1 day');

create function pg_temp.project_payload() returns jsonb language sql stable as $$
  select jsonb_build_object('studio_id',pg_temp.fixture(1),'source_lead_id',pg_temp.fixture(3),
    'name','Project from CRM','project_type','private','project_type_custom',null,'country_code','UA',
    'city','Kyiv','city_geonames_id',null,'site_address','Test address','client_name','Conversion client',
    'description','Approved project description','total_area_m2',32,'priority','normal',
    'start_date',current_date,'due_date',null,'directions','[]'::jsonb)
$$;

insert into public.ai_integration_action_intents(id,grant_id,user_id,studio_id,idempotency_key,
  operation,request_hash,payload,status,decided_at,guarded_write_at,expires_at)
select pg_temp.fixture(5),pg_temp.fixture(4),pg_temp.fixture(2),pg_temp.fixture(1),pg_temp.fixture(6),
  'convert_crm_lead_to_project',repeat('a',64),jsonb_build_object('kind','domain','operation','convert_crm_lead_to_project',
    'request',jsonb_build_object('leadId',lead.id,'project',pg_temp.project_payload()-array['studio_id','source_lead_id','directions'],
      'templateId',null,'stageAssignees','[]'::jsonb,'directions','[]'::jsonb),
    'preview',jsonb_build_object('summary','Link an approved lead to a new project','fields','[]'::jsonb,
      'snapshot',jsonb_build_object('templateUpdatedAt',null,'leadStatus',lead.status,'leadUpdatedAt',lead.updated_at))),
  'claimed',now(),now(),now()+interval '1 minute'
from public.crm_leads lead where lead.id=pg_temp.fixture(3);

select set_config('request.jwt.claim.sub',pg_temp.fixture(2)::text,true);
set local role authenticated;
select throws_ok($$select public.ai_integration_create_project_from_template(pg_temp.project_payload(),'[]'::jsonb)$$,
  '42501','Approved StudioFlow action required','conversion requires an approved action context');
select set_config('studioflow_ai.domain_intent_id',pg_temp.fixture(5)::text,true);
select throws_ok($$select public.ai_integration_create_project_from_template(
  pg_temp.project_payload()||jsonb_build_object('description','Changed after approval'),'[]'::jsonb)$$,
  '42501','Project creation differs from the approved action','approved project details are sticky');
select is((select count(*) from public.projects where studio_id=pg_temp.fixture(1)),0::bigint,
  'altered request creates no partial project');
select lives_ok($$select public.ai_integration_create_project_from_template(pg_temp.project_payload(),'[]'::jsonb)$$,
  'the approved conversion creates the project through the canonical workflow');
select is((select status::text from public.crm_leads where id=pg_temp.fixture(3)),'won',
  'conversion links a won lead');
select is((select p.description from public.crm_leads l join public.projects p on p.id=l.project_id
  where l.id=pg_temp.fixture(3)),'Approved project description','nonempty approved text reaches the new project');
select is((select count(*) from public.crm_lead_history h join public.crm_leads l on l.id=h.lead_id
  where l.id=pg_temp.fixture(3) and h.project_id=l.project_id and h.event_type='project_linked'),1::bigint,
  'canonical conversion records one linked-project history event');

select * from finish();
rollback;
