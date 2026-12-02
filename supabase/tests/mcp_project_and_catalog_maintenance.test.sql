begin;
select no_plan();

create function pg_temp.maintenance_id(n integer) returns uuid language sql immutable as $$
  select ('dec02215-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.today_kyiv() returns date language sql stable as $$
  select (now() at time zone 'Europe/Kyiv')::date
$$;
create function pg_temp.claim_action(n integer, operation_name text, request_value jsonb, snapshot_value jsonb)
returns void language sql set search_path = '' as $$
  insert into public.ai_integration_action_intents(
    id,grant_id,user_id,studio_id,idempotency_key,operation,request_hash,payload,
    status,decided_at,guarded_write_at,expires_at
  )
  values (
    pg_temp.maintenance_id(n),pg_temp.maintenance_id(30),pg_temp.maintenance_id(10),pg_temp.maintenance_id(1),
    pg_temp.maintenance_id(n + 1000),operation_name,
    encode(extensions.digest(convert_to(request_value::text,'UTF8'),'sha256'),'hex'),
    jsonb_build_object('kind','domain','operation',operation_name,'request',request_value,
      'preview',jsonb_build_object('summary','MCP maintenance test','fields','[]'::jsonb,'snapshot',snapshot_value)),
    'claimed',now(),now(),now()+interval '1 minute'
  )
$$;

insert into public.studios(id,name) values (pg_temp.maintenance_id(1),'MCP maintenance test studio');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values (pg_temp.maintenance_id(10),'authenticated','authenticated','mcp-maintenance-admin@example.test','{}','{}',now(),now());
insert into public.profiles(id,full_name,email,system_role,is_active)
values (pg_temp.maintenance_id(10),'MCP maintenance admin','mcp-maintenance-admin@example.test','admin',true);
insert into public.studio_members(studio_id,user_id,system_role,is_active)
values (pg_temp.maintenance_id(1),pg_temp.maintenance_id(10),'admin',true);
insert into public.ai_integration_settings(studio_id,enabled,write_enabled)
values (pg_temp.maintenance_id(1),true,true);
insert into public.ai_integration_clients(client_id,client_name,redirect_uris)
values ('mcp-maintenance-test','MCP maintenance test',array['https://client.example/callback']);
insert into public.ai_integration_grants(id,user_id,studio_id,client_id,issuer,resource,scopes,expires_at)
values (pg_temp.maintenance_id(30),pg_temp.maintenance_id(10),pg_temp.maintenance_id(1),
  'mcp-maintenance-test','https://studio.example','https://studio.example/api/mcp',
  array['studioflow:read','studioflow:write','studioflow:crm'],now()+interval '1 day');
insert into public.projects(id,studio_id,name,total_area_m2,start_date,started_at,due_date,completed_at,status,created_by)
values
  (pg_temp.maintenance_id(100),pg_temp.maintenance_id(1),'Completed date fixture',12,
    pg_temp.today_kyiv()-40,pg_temp.today_kyiv()-20,null,pg_temp.today_kyiv()-10,'completed',pg_temp.maintenance_id(10)),
  (pg_temp.maintenance_id(101),pg_temp.maintenance_id(1),'Task deletion fixture',8,
    pg_temp.today_kyiv()-20,null,null,null,'active',pg_temp.maintenance_id(10));
insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at)
values (pg_temp.maintenance_id(101),pg_temp.maintenance_id(10),'designer',0,pg_temp.today_kyiv()-20);
insert into public.tasks(id,project_id,title,stage,status,priority,assignee_id,created_by)
values
  (pg_temp.maintenance_id(110),pg_temp.maintenance_id(101),'Eligible task','stage_1','todo','normal',pg_temp.maintenance_id(10),pg_temp.maintenance_id(10)),
  (pg_temp.maintenance_id(111),pg_temp.maintenance_id(101),'Task with recorded work','stage_1','todo','normal',pg_temp.maintenance_id(10),pg_temp.maintenance_id(10));
insert into public.work_log_entries(studio_id,user_id,work_date,activity_kind,task_id,minutes)
values (pg_temp.maintenance_id(1),pg_temp.maintenance_id(10),pg_temp.today_kyiv()-1,'task',pg_temp.maintenance_id(111),30);
insert into public.crm_leads(id,studio_id,client_name,first_contact_date,status)
values
  (pg_temp.maintenance_id(120),pg_temp.maintenance_id(1),'Deletable lead',pg_temp.today_kyiv(),'new'),
  (pg_temp.maintenance_id(121),pg_temp.maintenance_id(1),'Lead with proposal',pg_temp.today_kyiv(),'proposal');
insert into public.crm_lead_proposals(studio_id,lead_id,revision,request_id,snapshot,pdf,created_by)
values (pg_temp.maintenance_id(1),pg_temp.maintenance_id(121),1,pg_temp.maintenance_id(122),
  jsonb_build_object('schemaVersion','3','leadId',pg_temp.maintenance_id(121)::text,'revision','1','projectNumber','100'),
  decode('255044462d','hex'),pg_temp.maintenance_id(10));
insert into public.template_folders(id,studio_id,kind,name)
values (pg_temp.maintenance_id(130),pg_temp.maintenance_id(1),'project','MCP folder');
insert into public.project_templates(id,studio_id,project_type,name,created_by,folder_id)
values (pg_temp.maintenance_id(131),pg_temp.maintenance_id(1),'other','MCP project template',pg_temp.maintenance_id(10),pg_temp.maintenance_id(130));
insert into public.checklist_templates(id,studio_id,name,created_by)
values (pg_temp.maintenance_id(132),pg_temp.maintenance_id(1),'Unrelated checklist',pg_temp.maintenance_id(10));

select is((select count(*)::integer from private.ai_integration_domain_tools
  where operation in ('update_project_actual_dates','delete_project_task','delete_crm_lead','delete_template_folder')
    and mutation_endpoint is not null and admin_only),4,
  'all four cleanup actions require an administrator and a guarded write endpoint');
select is((select required_scope from private.ai_integration_domain_tools where operation='delete_crm_lead'),
  'studioflow:crm','lead deletion retains the dedicated CRM scope');

select set_config('request.jwt.claim.sub',pg_temp.maintenance_id(10)::text,true);
set local role authenticated;
select set_config('studioflow_ai.domain_intent_id','',true);
select throws_ok($$select public.update_mcp_project_actual_dates()$$,'42501',
  'Approved StudioFlow action required','project date correction requires an approved intent');
select throws_ok($$select public.delete_mcp_project_task()$$,'42501',
  'Approved StudioFlow action required','task deletion requires an approved intent');
select throws_ok($$select public.delete_mcp_crm_lead()$$,'42501',
  'Approved StudioFlow action required','lead deletion requires an approved intent');
select throws_ok($$select public.delete_mcp_template_folder()$$,'42501',
  'Approved StudioFlow action required','template folder deletion requires an approved intent');

reset role;
select pg_temp.claim_action(40,'update_project_actual_dates',
  jsonb_build_object('projectId',pg_temp.maintenance_id(100),
    'actualStartDate',pg_temp.today_kyiv()-30,'completionDate',pg_temp.today_kyiv()-25),
  (select jsonb_build_object('updatedAt',updated_at,'actualStartDate',started_at,
    'completionDate',completed_at,'status',status,'archivedAt',archived_at)
    from public.projects where id=pg_temp.maintenance_id(100)));
set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.maintenance_id(40)::text,true);
select lives_ok($$select public.update_mcp_project_actual_dates()$$,
  'a paired earlier start and completion correction succeeds');
select is((select started_at from public.projects where id=pg_temp.maintenance_id(100)),
  pg_temp.today_kyiv()-30,'the earlier actual start is saved');
select is((select completed_at from public.projects where id=pg_temp.maintenance_id(100)),
  pg_temp.today_kyiv()-25,'the earlier completion date is saved');

reset role;
select pg_temp.claim_action(41,'update_project_actual_dates',
  jsonb_build_object('projectId',pg_temp.maintenance_id(100),
    'actualStartDate',pg_temp.today_kyiv()-18,'completionDate',pg_temp.today_kyiv()-15),
  (select jsonb_build_object('updatedAt',updated_at,'actualStartDate',started_at,
    'completionDate',completed_at,'status',status,'archivedAt',archived_at)
    from public.projects where id=pg_temp.maintenance_id(100)));
set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.maintenance_id(41)::text,true);
select lives_ok($$select public.update_mcp_project_actual_dates()$$,
  'a paired later start and completion correction succeeds');
select is((select row(started_at,completed_at) from public.projects where id=pg_temp.maintenance_id(100)),
  row(pg_temp.today_kyiv()-18,pg_temp.today_kyiv()-15),'both later actual dates are saved');

reset role;
select pg_temp.claim_action(42,'delete_project_task',jsonb_build_object('taskId',pg_temp.maintenance_id(110)),
  (select jsonb_build_object('projectId',p.id,'projectName',p.name,'title',t.title,'status',t.status,'updatedAt',t.updated_at)
    from public.tasks t join public.projects p on p.id=t.project_id where t.id=pg_temp.maintenance_id(110)));
select pg_temp.claim_action(43,'delete_project_task',jsonb_build_object('taskId',pg_temp.maintenance_id(111)),
  (select jsonb_build_object('projectId',p.id,'projectName',p.name,'title',t.title,'status',t.status,'updatedAt',t.updated_at)
    from public.tasks t join public.projects p on p.id=t.project_id where t.id=pg_temp.maintenance_id(111)));
set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.maintenance_id(42)::text,true);
select is(public.delete_mcp_project_task(),true,'eligible task deletion succeeds');
select ok(not exists(select 1 from public.tasks where id=pg_temp.maintenance_id(110)),
  'eligible task is removed');
select set_config('studioflow_ai.domain_intent_id',pg_temp.maintenance_id(43)::text,true);
select throws_like($$select public.delete_mcp_project_task()$$,'%recorded work and cannot be deleted%',
  'task deletion with recorded Work Log time is refused');
select ok(exists(select 1 from public.tasks where id=pg_temp.maintenance_id(111)),
  'task with recorded work remains intact');

reset role;
select pg_temp.claim_action(44,'delete_crm_lead',jsonb_build_object('leadId',pg_temp.maintenance_id(120)),
  (select jsonb_build_object('clientName',client_name,'status',status,'updatedAt',updated_at)
    from public.crm_leads where id=pg_temp.maintenance_id(120)));
select pg_temp.claim_action(45,'delete_crm_lead',jsonb_build_object('leadId',pg_temp.maintenance_id(121)),
  (select jsonb_build_object('clientName',client_name,'status',status,'updatedAt',updated_at)
    from public.crm_leads where id=pg_temp.maintenance_id(121)));
set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.maintenance_id(44)::text,true);
select is(public.delete_mcp_crm_lead(),true,'CRM lead without saved proposals can be deleted');
select ok(not exists(select 1 from public.crm_leads where id=pg_temp.maintenance_id(120)),
  'eligible CRM lead is removed');
select set_config('studioflow_ai.domain_intent_id',pg_temp.maintenance_id(45)::text,true);
select throws_like($$select public.delete_mcp_crm_lead()$$,'%saved proposals and cannot be deleted%',
  'CRM lead with an immutable proposal cannot be deleted');
select ok(exists(select 1 from public.crm_leads where id=pg_temp.maintenance_id(121)),
  'CRM lead with a saved proposal remains intact');

reset role;
select pg_temp.claim_action(46,'delete_template_folder',
  jsonb_build_object('folderId',pg_temp.maintenance_id(130),'kind','project'),
  jsonb_build_object('name','MCP folder','kind','project','templateIds',jsonb_build_array(pg_temp.maintenance_id(131))));
set local role authenticated;
select set_config('studioflow_ai.domain_intent_id',pg_temp.maintenance_id(46)::text,true);
select is(public.delete_mcp_template_folder(),true,'populated template folder can be deleted');
select ok(not exists(select 1 from public.template_folders where id=pg_temp.maintenance_id(130)),
  'template folder is removed');
select is((select folder_id from public.project_templates where id=pg_temp.maintenance_id(131)),
  null::uuid,'folder templates become uncategorized');
select is((select folder_id from public.checklist_templates where id=pg_temp.maintenance_id(132)),
  null::uuid,'unrelated checklist remains uncategorized');

select * from finish();
rollback;
