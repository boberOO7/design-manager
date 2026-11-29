begin;
select no_plan();

insert into public.studios(id,name) values
  ('cc100000-0000-0000-0000-000000000001','AI comments studio'),
  ('cc100000-0000-0000-0000-000000000002','AI comments other studio');
insert into auth.users(id,aud,role,email) values
  ('cc100000-0000-0000-0000-000000000010','authenticated','authenticated','comments-admin@example.test'),
  ('cc100000-0000-0000-0000-000000000011','authenticated','authenticated','comments-member@example.test'),
  ('cc100000-0000-0000-0000-000000000012','authenticated','authenticated','comments-outsider@example.test');
insert into public.profiles(id,full_name,email,system_role) values
  ('cc100000-0000-0000-0000-000000000010','Comments Admin','comments-admin@example.test','admin'),
  ('cc100000-0000-0000-0000-000000000011','Comments Member','comments-member@example.test','employee'),
  ('cc100000-0000-0000-0000-000000000012','Comments Outsider','comments-outsider@example.test','employee');
insert into public.studio_members(studio_id,user_id,system_role) values
  ('cc100000-0000-0000-0000-000000000001','cc100000-0000-0000-0000-000000000010','admin'),
  ('cc100000-0000-0000-0000-000000000001','cc100000-0000-0000-0000-000000000011','employee');
insert into public.projects(id,studio_id,name,total_area_m2,start_date,created_by,status) values
  ('cc100000-0000-0000-0000-000000000020','cc100000-0000-0000-0000-000000000001','Comment project',1,current_date,'cc100000-0000-0000-0000-000000000010','active'),
  ('cc100000-0000-0000-0000-000000000021','cc100000-0000-0000-0000-000000000001','Archived project',1,current_date,'cc100000-0000-0000-0000-000000000010','archived');
update public.projects set archived_at=now() where id='cc100000-0000-0000-0000-000000000021';
insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at) values
  ('cc100000-0000-0000-0000-000000000020','cc100000-0000-0000-0000-000000000011','designer',1,current_date),
  ('cc100000-0000-0000-0000-000000000021','cc100000-0000-0000-0000-000000000011','designer',1,current_date);
insert into public.tasks(id,project_id,title,assignee_id,created_by) values
  ('cc100000-0000-0000-0000-000000000030','cc100000-0000-0000-0000-000000000020','Accessible task','cc100000-0000-0000-0000-000000000011','cc100000-0000-0000-0000-000000000010'),
  ('cc100000-0000-0000-0000-000000000031','cc100000-0000-0000-0000-000000000021','Archived task','cc100000-0000-0000-0000-000000000011','cc100000-0000-0000-0000-000000000010');
insert into public.task_comments(id,studio_id,project_id,task_id,author_id,body) values
  ('cc100000-0000-0000-0000-000000000040','cc100000-0000-0000-0000-000000000001','cc100000-0000-0000-0000-000000000020','cc100000-0000-0000-0000-000000000030','cc100000-0000-0000-0000-000000000011','Existing comment');

set local request.jwt.claim.sub='cc100000-0000-0000-0000-000000000011';
set local role authenticated;
select is((select count(*)::integer from public.task_comments where task_id='cc100000-0000-0000-0000-000000000030'),1,'current project member can read comments on an accessible task');
select lives_ok($$insert into public.task_comments(studio_id,project_id,task_id,author_id,body) values
  ('cc100000-0000-0000-0000-000000000001','cc100000-0000-0000-0000-000000000020','cc100000-0000-0000-0000-000000000030','cc100000-0000-0000-0000-000000000011','Member comment')$$,'active project member can add a comment as themselves');
select throws_ok($$insert into public.task_comments(studio_id,project_id,task_id,author_id,body) values
  ('cc100000-0000-0000-0000-000000000001','cc100000-0000-0000-0000-000000000020','cc100000-0000-0000-0000-000000000030','cc100000-0000-0000-0000-000000000010','Impersonated author')$$,'42501',null,'member cannot attribute a comment to another author');
select throws_ok($$insert into public.task_comments(studio_id,project_id,task_id,author_id,body) values
  ('cc100000-0000-0000-0000-000000000002','cc100000-0000-0000-0000-000000000020','cc100000-0000-0000-0000-000000000030','cc100000-0000-0000-0000-000000000011','Wrong studio')$$,'42501',null,'studio id must match the task project tenant');
select throws_ok($$insert into public.task_comments(studio_id,project_id,task_id,author_id,body) values
  ('cc100000-0000-0000-0000-000000000001','cc100000-0000-0000-0000-000000000021','cc100000-0000-0000-0000-000000000031','cc100000-0000-0000-0000-000000000011','Archived project')$$,'42501',null,'cannot add comments to an archived project');
select throws_ok($$insert into public.task_comments(studio_id,project_id,task_id,author_id,body) values
  ('cc100000-0000-0000-0000-000000000001','cc100000-0000-0000-0000-000000000020','cc100000-0000-0000-0000-000000000030','cc100000-0000-0000-0000-000000000011','   ')$$,'23514',null,'comment body cannot be blank');
select throws_ok($$update public.task_comments set body='Edited' where id='cc100000-0000-0000-0000-000000000040'$$,'42501',null,'authenticated users cannot edit comments');
select throws_ok($$delete from public.task_comments where id='cc100000-0000-0000-0000-000000000040'$$,'42501',null,'authenticated users cannot delete comments');

set local request.jwt.claim.sub='cc100000-0000-0000-0000-000000000012';
select is((select count(*)::integer from public.task_comments where id='cc100000-0000-0000-0000-000000000040'),0,'nonmember cannot read another project''s comments');
select throws_ok($$insert into public.task_comments(studio_id,project_id,task_id,author_id,body) values
  ('cc100000-0000-0000-0000-000000000001','cc100000-0000-0000-0000-000000000020','cc100000-0000-0000-0000-000000000030','cc100000-0000-0000-0000-000000000012','Unauthorized')$$,'42501',null,'nonmember cannot add a comment to an inaccessible task');

set local role postgres;
select ok((select relrowsecurity from pg_class where oid='public.task_comments'::regclass),'task comments keep row level security enabled');
select ok(not has_table_privilege('authenticated','public.task_comments','UPDATE'),'authenticated role has no update grant on comments');
select ok(not has_table_privilege('authenticated','public.task_comments','DELETE'),'authenticated role has no delete grant on comments');
select * from finish();
rollback;
