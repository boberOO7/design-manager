begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('3e000000-0000-0000-0000-' || lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.actor(n integer) returns void language sql as $$
  select set_config('request.jwt.claim.sub',pg_temp.id(n)::text,true);
$$;

insert into public.studios(id,name) values (pg_temp.id(1),'Templates A'), (pg_temp.id(2),'Templates B');
insert into auth.users(id,email)
  select pg_temp.id(n),'template-folder-'||n||'@example.test' from generate_series(10,12) n;
insert into public.profiles(id,email,full_name,system_role)
  select pg_temp.id(n),'template-folder-'||n||'@example.test','Member '||n,case when n=11 then 'employee' else 'admin' end from generate_series(10,12) n;
insert into public.studio_members(studio_id,user_id,system_role) values
  (pg_temp.id(1),pg_temp.id(10),'admin'), (pg_temp.id(1),pg_temp.id(11),'employee'), (pg_temp.id(2),pg_temp.id(12),'admin');
insert into public.template_folders(id,studio_id,kind,name) values
  (pg_temp.id(20),pg_temp.id(1),'project','Residential'),
  (pg_temp.id(21),pg_temp.id(1),'checklist','Residential'),
  (pg_temp.id(22),pg_temp.id(2),'project','Residential');

set local role authenticated;
select pg_temp.actor(10);
select lives_ok($$insert into public.template_folders(studio_id,kind,name) values (pg_temp.id(1),'checklist','Finishes')$$,'admin can create a folder');
select throws_ok($$insert into public.template_folders(studio_id,kind,name) values (pg_temp.id(1),'checklist','residential')$$,'23505',null,'folder names are unique per studio and catalog');
select public.save_project_template(pg_temp.id(1),'private','New in folder',true,false,'[]',p_folder_id=>pg_temp.id(20));
select public.save_project_template(pg_temp.id(1),'private','Existing one',true,false,'[]');
select public.save_project_template(pg_temp.id(1),'private','Existing two',true,false,'[]');
select public.save_checklist_template(pg_temp.id(1),'Saved checklist','[{"title":"First","weight":3},{"title":"Second","weight":1}]',p_folder_id=>pg_temp.id(21));
select is((select folder_id from public.project_templates where name='New in folder'),pg_temp.id(20),'new project template saves in its folder');
select is((select folder_id from public.checklist_templates where name='Saved checklist'),pg_temp.id(21),'new checklist template saves in its folder');
select is((select array_agg(weight order by position) from public.checklist_template_items where template_id=(select id from public.checklist_templates where name='Saved checklist')),
  array[3,1]::numeric[],'saving to a folder retains item weights and order');
select throws_ok($$select public.save_checklist_template(pg_temp.id(1),'Wrong folder','[{"title":"First","weight":3}]',p_folder_id=>pg_temp.id(20))$$,'P0001',null,'a folder from another catalog rolls back the save');
select is((select count(*) from public.checklist_templates where name='Wrong folder'),0::bigint,'invalid folder leaves no saved checklist');
select throws_ok($$select public.move_templates_to_folder(pg_temp.id(1),'project',array(select id from public.project_templates where name='Existing one')||pg_temp.id(999),pg_temp.id(20))$$,
  'P0001',null,'an unavailable template rolls back the entire move');
select is((select folder_id from public.project_templates where name='Existing one'),null::uuid,'a failed batch does not move its valid template');
select throws_ok($$select public.move_templates_to_folder(pg_temp.id(1),'project',array(select id from public.project_templates where name like 'Existing %'),pg_temp.id(22))$$,
  'P0001',null,'another studio’s folder is rejected');
select public.move_templates_to_folder(pg_temp.id(1),'project',array(select id from public.project_templates where name like 'Existing %'),pg_temp.id(20));
select is((select count(*) from public.project_templates where folder_id=pg_temp.id(20)),3::bigint,'batch move assigns exactly the selected templates');
select public.move_templates_to_folder(pg_temp.id(1),'project',array(select id from public.project_templates where name='Existing one'));
select is((select folder_id from public.project_templates where name='Existing one'),null::uuid,'moving out of a folder clears its link');
update public.template_folders set name='Homes' where id=pg_temp.id(20);
select is((select name from public.template_folders where id=pg_temp.id(20)),'Homes','renaming keeps the folder identity');

select pg_temp.actor(11);
select is((select count(*) from public.template_folders where studio_id=pg_temp.id(2)),0::bigint,'another studio’s folders are private');
select throws_ok($$insert into public.template_folders(studio_id,kind,name) values (pg_temp.id(1),'checklist','Forbidden')$$,'42501',null,'an employee cannot create folders');
select throws_ok($$select public.move_templates_to_folder(pg_temp.id(1),'project',array(select id from public.project_templates where name='Existing one'),pg_temp.id(20))$$,
  'P0001',null,'an employee cannot move templates');
select pg_temp.actor(10);
delete from public.template_folders where id=pg_temp.id(20);
select is((select count(*) from public.project_templates where studio_id=pg_temp.id(1) and folder_id is null),3::bigint,'deleting a folder retains its templates without a folder');
select is((select folder_id from public.checklist_templates where name='Saved checklist'),pg_temp.id(21),'deleting a project folder does not affect the checklist catalog');
reset role;

select * from finish();
rollback;
