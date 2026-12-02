begin;
select no_plan();

insert into public.studios(id,name) values
('72200000-0000-4000-8000-000000000001','Contractors A'),
('72200000-0000-4000-8000-000000000002','Contractors B');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
('72200000-0000-4000-8000-000000000010','authenticated','authenticated','contractor-project-admin@test','{}','{}'),
('72200000-0000-4000-8000-000000000011','authenticated','authenticated','contractor-project-employee@test','{}','{}'),
('72200000-0000-4000-8000-000000000012','authenticated','authenticated','contractor-project-outsider@test','{}','{}');
insert into public.profiles(id,full_name,email,system_role,is_active) values
('72200000-0000-4000-8000-000000000010','Admin','contractor-project-admin@test','admin',true),
('72200000-0000-4000-8000-000000000011','Employee','contractor-project-employee@test','employee',true),
('72200000-0000-4000-8000-000000000012','Other admin','contractor-project-outsider@test','admin',true);
insert into public.studio_members(studio_id,user_id,system_role,is_active) values
('72200000-0000-4000-8000-000000000001','72200000-0000-4000-8000-000000000010','admin',true),
('72200000-0000-4000-8000-000000000001','72200000-0000-4000-8000-000000000011','employee',true),
('72200000-0000-4000-8000-000000000002','72200000-0000-4000-8000-000000000012','admin',true);
insert into public.contractor_categories(id,studio_id,name,color_key) values
('72200000-0000-4000-8000-000000000020','72200000-0000-4000-8000-000000000001','Category A','blue'),
('72200000-0000-4000-8000-000000000021','72200000-0000-4000-8000-000000000002','Category B','blue');
insert into public.contractors(id,category_id,name,emails,created_by) values
('72200000-0000-4000-8000-000000000030','72200000-0000-4000-8000-000000000020','Verified contact',array['verified@example.test'],'72200000-0000-4000-8000-000000000010'),
('72200000-0000-4000-8000-000000000032','72200000-0000-4000-8000-000000000021','Other studio',array['other@example.test'],'72200000-0000-4000-8000-000000000012');
insert into public.projects(id,studio_id,name,total_area_m2,status,start_date,created_by) values
('72200000-0000-4000-8000-000000000040','72200000-0000-4000-8000-000000000001','Assigned project',100,'active',current_date,'72200000-0000-4000-8000-000000000010'),
('72200000-0000-4000-8000-000000000041','72200000-0000-4000-8000-000000000001','Unassigned project',100,'active',current_date,'72200000-0000-4000-8000-000000000010'),
('72200000-0000-4000-8000-000000000042','72200000-0000-4000-8000-000000000002','Another studio’s project',100,'active',current_date,'72200000-0000-4000-8000-000000000012');
insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at) values
('72200000-0000-4000-8000-000000000040','72200000-0000-4000-8000-000000000011','designer',0,current_date);
select throws_ok($$insert into public.contractor_projects values ('72200000-0000-4000-8000-000000000030','72200000-0000-4000-8000-000000000042')$$,'23514','contractor_project_studio_mismatch','even privileged writes cannot cross studio boundaries');

select set_config('request.jwt.claim.sub','72200000-0000-4000-8000-000000000010',true);
set local role authenticated;
select lives_ok($$insert into public.contractor_projects values ('72200000-0000-4000-8000-000000000030','72200000-0000-4000-8000-000000000041')$$,'admin can link an accessible, unassigned project');
select set_config('request.jwt.claim.sub','72200000-0000-4000-8000-000000000011',true);
select is((select count(*) from public.contractor_projects),0::bigint,'same-studio employee cannot see an inaccessible project link');
select throws_like($$insert into public.contractor_projects values ('72200000-0000-4000-8000-000000000030','72200000-0000-4000-8000-000000000041')$$,'%row-level security%','employee cannot link an inaccessible project');
select lives_ok($$insert into public.contractor_projects values ('72200000-0000-4000-8000-000000000030','72200000-0000-4000-8000-000000000040')$$,'employee can link their assigned project');
select is((select project.name from public.contractor_projects link join public.projects project on project.id=link.project_id where link.contractor_id='72200000-0000-4000-8000-000000000030'),'Assigned project','contractor view shows only accessible projects');
select is((select contractor.name from public.contractor_projects link join public.contractors contractor on contractor.id=link.contractor_id where link.project_id='72200000-0000-4000-8000-000000000040'),'Verified contact','project view shows its linked contractor');
select set_config('request.jwt.claim.sub','72200000-0000-4000-8000-000000000012',true);
select is((select count(*) from public.contractor_projects),0::bigint,'other studio cannot see links');
with removed as (delete from public.contractor_projects returning contractor_id)
select is((select count(*) from removed),0::bigint,'other studio cannot unlink');
select set_config('request.jwt.claim.sub','72200000-0000-4000-8000-000000000011',true);
with removed as (delete from public.contractor_projects returning project_id)
select is((select project_id from removed),'72200000-0000-4000-8000-000000000040'::uuid,'employee can unlink only their project');
select * from finish();
rollback;
