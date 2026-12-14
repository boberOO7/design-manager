begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public,extensions;
select no_plan();

create function pg_temp.id(n integer) returns uuid language sql immutable as $$
  select ('ad120000-0000-0000-0000-' || lpad(n::text,12,'0'))::uuid;
$$;
create function pg_temp.actor(n integer) returns void language sql as $$
  select set_config('request.jwt.claim.sub',pg_temp.id(n)::text,true);
$$;

insert into public.studios(id,name) values
  (pg_temp.id(1),'Timer visibility'),(pg_temp.id(2),'Other timer visibility');
insert into auth.users(id,email) select pg_temp.id(n),'timer-visibility-'||n||'@example.test' from generate_series(10,14) n;
insert into public.profiles(id,email,full_name,system_role,is_active)
  select pg_temp.id(n),'timer-visibility-'||n||'@example.test','Timer member '||n,
    case when n in (10,14) then 'admin' else 'employee' end,true from generate_series(10,14) n;
insert into public.studio_members(studio_id,user_id,system_role,is_active) values
  (pg_temp.id(1),pg_temp.id(10),'admin',true),
  (pg_temp.id(1),pg_temp.id(11),'employee',true),
  (pg_temp.id(1),pg_temp.id(12),'employee',true),
  (pg_temp.id(1),pg_temp.id(13),'employee',false),
  (pg_temp.id(2),pg_temp.id(14),'admin',true);

insert into public.projects(id,studio_id,name,total_area_m2,status,start_date,created_by) values
  (pg_temp.id(20),pg_temp.id(1),'Timer project',0,'active',current_date,pg_temp.id(10)),
  (pg_temp.id(21),pg_temp.id(2),'Other timer project',0,'active',current_date,pg_temp.id(14));
insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at) values
  (pg_temp.id(20),pg_temp.id(11),'designer',0,current_date),
  (pg_temp.id(21),pg_temp.id(14),'designer',0,current_date);
insert into public.tasks(id,project_id,title,stage,status,assignee_id,created_by) values
  (pg_temp.id(30),pg_temp.id(20),'Visible review task','stage_1','in_progress',pg_temp.id(11),pg_temp.id(10)),
  (pg_temp.id(31),pg_temp.id(21),'Other studio review task','stage_1','in_progress',pg_temp.id(14),pg_temp.id(14));
insert into public.task_review_rounds(id,task_id,project_id,round_number,reviewer_id,completed_at,result) values
  (pg_temp.id(40),pg_temp.id(30),pg_temp.id(20),1,pg_temp.id(11),now() + interval '1 hour','approved'),
  (pg_temp.id(41),pg_temp.id(30),pg_temp.id(20),2,pg_temp.id(10),now() + interval '1 hour','approved'),
  (pg_temp.id(42),pg_temp.id(30),pg_temp.id(20),3,pg_temp.id(13),now() + interval '1 hour','approved'),
  (pg_temp.id(43),pg_temp.id(31),pg_temp.id(21),1,pg_temp.id(14),now() + interval '1 hour','approved');
insert into public.review_timer_sessions(id,studio_id,user_id,state,started_at,elapsed_us) values
  (pg_temp.id(50),pg_temp.id(1),pg_temp.id(11),'paused',now()-interval '4 minutes',1),
  (pg_temp.id(51),pg_temp.id(1),pg_temp.id(10),'paused',now()-interval '3 minutes',2),
  (pg_temp.id(52),pg_temp.id(1),pg_temp.id(13),'paused',now()-interval '2 minutes',3),
  (pg_temp.id(53),pg_temp.id(2),pg_temp.id(14),'paused',now()-interval '1 minute',4);
insert into public.review_timer_members(session_id,round_id) values
  (pg_temp.id(50),pg_temp.id(40)),(pg_temp.id(51),pg_temp.id(41)),
  (pg_temp.id(52),pg_temp.id(42)),(pg_temp.id(53),pg_temp.id(43));
insert into public.review_timer_intervals(session_id,started_at,ended_at)
  select id,started_at,now() from public.review_timer_sessions where studio_id in (pg_temp.id(1),pg_temp.id(2));

-- Run the original predicate over the unfiltered fixture, then compare exact
-- IDs with the real authenticated RLS result (including former memberships).
create function pg_temp.legacy_sessions() returns uuid[] language sql security definer set search_path='' as $$
  select array(select id from public.review_timer_sessions
    where studio_id in (pg_temp.id(1),pg_temp.id(2))
      and private.is_studio_member(studio_id)
      and (user_id=auth.uid() or private.is_studio_admin(studio_id)) order by id);
$$;
create function pg_temp.visible_sessions() returns uuid[] language sql as $$
  select array(select id from public.review_timer_sessions
    where studio_id in (pg_temp.id(1),pg_temp.id(2)) order by id);
$$;

set local role authenticated;
select pg_temp.actor(11);
select is(pg_temp.visible_sessions(),pg_temp.legacy_sessions(),'employee IDs match the previous policy');
select ok(not has_table_privilege('authenticated','public.review_timer_sessions','INSERT,UPDATE,DELETE'),
  'timer writes still require guarded RPCs');
select is((select count(*) from public.review_timer_sessions where studio_id=pg_temp.id(1)),1::bigint,
  'an employee sees only their own session');
select is((select count(*) from public.review_timer_members m join public.review_timer_sessions s on s.id=m.session_id
  where s.studio_id=pg_temp.id(1)),1::bigint,'embedded members follow the employee visible-session boundary');
select is((select count(*) from public.review_timer_sessions where studio_id=pg_temp.id(2)),0::bigint,
  'an employee cannot see another studio');
select is((select count(*) from public.review_timer_members where session_id in (pg_temp.id(51),pg_temp.id(53))),0::bigint,
  'a direct member read cannot reveal another reviewer or another studio');

select pg_temp.actor(10);
select is(pg_temp.visible_sessions(),pg_temp.legacy_sessions(),'administrator IDs match the previous policy');
select is((select count(*) from public.review_timer_sessions where studio_id=pg_temp.id(1)),3::bigint,
  'an active administrator sees active-studio sessions including former members');
select is((select count(*) from public.review_timer_members m join public.review_timer_sessions s on s.id=m.session_id
  where s.studio_id=pg_temp.id(1)),3::bigint,'embedded members are available only for administrator visible sessions');
select is((select count(*) from public.review_timer_sessions where studio_id=pg_temp.id(2)),0::bigint,
  'an administrator cannot see sessions outside their active studio');
select is((select count(*) from public.review_timer_members where session_id=pg_temp.id(53)),0::bigint,
  'a direct member read cannot reveal a different studio to an admin');

reset role;
update public.studio_members set system_role='employee' where studio_id=pg_temp.id(1) and user_id=pg_temp.id(10);
set local role authenticated;
select is(pg_temp.visible_sessions(),pg_temp.legacy_sessions(),'demoted IDs match the previous policy');
select is((select count(*) from public.review_timer_sessions where studio_id=pg_temp.id(1)),1::bigint,
  'demotion immediately limits the same session to its own timer');
select is((select count(*) from public.review_timer_members m join public.review_timer_sessions s on s.id=m.session_id
  where s.studio_id=pg_temp.id(1)),1::bigint,'demotion also limits embedded timer members');

reset role;
update public.studio_members set system_role='admin',is_active=false
  where studio_id=pg_temp.id(1) and user_id=pg_temp.id(10);
set local role authenticated;
select is((select count(*) from public.review_timer_sessions where studio_id=pg_temp.id(1)),0::bigint,
  'deactivation immediately revokes all sessions for the same administrator');
select is((select count(*) from public.review_timer_members m join public.review_timer_sessions s on s.id=m.session_id
  where s.studio_id=pg_temp.id(1)),0::bigint,'deactivation also revokes all embedded timer members');
select is(pg_temp.visible_sessions(),pg_temp.legacy_sessions(),'deactivated IDs match the previous policy');

reset role;
insert into public.studio_members(studio_id,user_id,system_role,is_active)
  values (pg_temp.id(2),pg_temp.id(10),'admin',true);
set local role authenticated;
select is(pg_temp.visible_sessions(),pg_temp.legacy_sessions(),'studio transfer matches the previous policy');
select is(pg_temp.visible_sessions(),array[pg_temp.id(53)],'a new admin cannot read even their own old studio history');
select is(array(select session_id from public.review_timer_intervals
  where session_id between pg_temp.id(50) and pg_temp.id(53)),array[pg_temp.id(53)],
  'direct interval access follows the same studio transfer');

reset role;
set local role anon;
select throws_ok($$select count(*) from public.review_timer_sessions$$,'42501',null,
  'anonymous users cannot read timer sessions');
select throws_ok($$select count(*) from public.review_timer_members$$,'42501',null,
  'anonymous users cannot read timer members');
reset role;
select * from finish();
rollback;
