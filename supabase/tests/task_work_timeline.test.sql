begin;

select plan(48);
create function pg_temp.tid(n integer) returns uuid language sql immutable
  as $$ select ('421da200-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid $$;

insert into public.studios(id, name) values
  (pg_temp.tid(1), 'Work timeline studio'), (pg_temp.tid(2), 'Other timeline studio');
insert into auth.users(id, aud, role, email, created_at, updated_at)
select pg_temp.tid(n), 'authenticated', 'authenticated', 'timeline-' || n || '@example.test', now(), now()
from unnest(array[10, 11, 12, 13]) as n;
insert into public.profiles(id, full_name, email, system_role)
select pg_temp.tid(n), 'Timeline ' || n, 'timeline-' || n || '@example.test', role
from (values (10,'admin'),(11,'employee'),(12,'employee'),(13,'admin')) as people(n,role);
insert into public.studio_members(studio_id, user_id, system_role) values
  (pg_temp.tid(1), pg_temp.tid(10), 'admin'), (pg_temp.tid(1), pg_temp.tid(11), 'employee'),
  (pg_temp.tid(1), pg_temp.tid(12), 'employee'), (pg_temp.tid(2), pg_temp.tid(13), 'admin');
insert into public.projects(id, studio_id, name, total_area_m2, start_date, created_by) values
  (pg_temp.tid(20), pg_temp.tid(1), 'Timeline project', 1, current_date, pg_temp.tid(10)),
  (pg_temp.tid(21), pg_temp.tid(2), 'Private other project', 1, current_date, pg_temp.tid(13));
insert into public.project_members(project_id, user_id, project_role, assigned_area_m2, assigned_at) values
  (pg_temp.tid(20), pg_temp.tid(11), 'designer', 0, current_date),
  (pg_temp.tid(20), pg_temp.tid(12), 'designer', 0, current_date),
  (pg_temp.tid(21), pg_temp.tid(13), 'designer', 0, current_date);
insert into public.tasks(id, project_id, title, assignee_id, created_by) values
  (pg_temp.tid(30), pg_temp.tid(20), 'Timeline task', pg_temp.tid(11), pg_temp.tid(10)),
  (pg_temp.tid(31), pg_temp.tid(21), 'Other timeline task', pg_temp.tid(13), pg_temp.tid(13));

create function pg_temp.save_time(total integer, blocks jsonb default null)
returns void language sql as $$
  select public.save_daily_work_log('2026-11-24',
    jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
      'activity_kind', 'task', 'task_id', pg_temp.tid(30), 'minutes', total, 'time_blocks', blocks
    ))), '{}'::jsonb)
$$;

select set_config('request.jwt.claim.sub', pg_temp.tid(11)::text, true);
set local role authenticated;
select lives_ok($$select pg_temp.save_time(110, '[
  {"startsAt":"2026-11-24T06:00:00.000Z","endsAt":"2026-11-24T07:00:00.000Z"},
  {"startsAt":"2026-11-24T10:00:00.000Z","endsAt":"2026-11-24T10:30:00.000Z"}
]')$$, 'the timer-aware daily writer stores two intervals with untimed minutes');
select is((select minutes from public.work_log_entries where task_id=pg_temp.tid(30)),110,'canonical duration includes both intervals once');
select is(jsonb_array_length(public.get_work_log_timer_snapshot('2026-11-24')#>'{entries,0,time_blocks}'),2,'timer snapshot preserves both intervals');
select lives_ok($$select pg_temp.save_time(95)$$, 'a duration-only caller can update the same record');
select is((select jsonb_array_length(time_blocks) from public.work_log_entries where task_id=pg_temp.tid(30)),2,'omitted intervals preserve stored data');
select throws_like($$select pg_temp.save_time(80)$$,'%work_log_time_blocks_check%','legacy duration edits cannot undercount saved intervals');
select throws_like($$select pg_temp.save_time(120, '[
  {"startsAt":"2026-11-24T06:00:00.000Z","endsAt":"2026-11-24T07:00:00.000Z"},
  {"startsAt":"2026-11-24T06:30:00.000Z","endsAt":"2026-11-24T07:30:00.000Z"}
]')$$, '%valid work intervals%', 'overlapping intervals for one row are rejected');
select throws_like($$select pg_temp.save_time(90, '[
  {"startsAt":"2026-11-24T21:30:00.000Z","endsAt":"2026-11-24T23:00:00.000Z"}
]')$$, '%valid work intervals%', 'an interval cannot continue past Kyiv midnight');
select lives_ok($$select pg_temp.save_time(95, '[]')$$,'explicitly clearing intervals leaves a duration-only record');
select is((select jsonb_array_length(time_blocks) from public.work_log_entries where task_id=pg_temp.tid(30)),0,'intervals are cleared');
select lives_ok($$insert into public.task_plan_slots(id, studio_id, task_id, starts_at, ends_at)
  values(pg_temp.tid(50), pg_temp.tid(1), pg_temp.tid(30), '2026-11-28 06:00Z', '2026-11-28 07:00Z')$$,'a member can plan their own work');
select throws_like($$insert into public.task_plan_slots(studio_id, task_id, starts_at, ends_at)
  values(pg_temp.tid(1), pg_temp.tid(31), '2026-11-28 06:00Z', '2026-11-28 07:00Z')$$,'%row-level security%','a task from another studio is unavailable');
select throws_like($$update public.task_plan_slots set user_id=pg_temp.tid(12) where id=pg_temp.tid(50)$$,'%permission denied%','the owner cannot assign a slot to someone else');
select lives_ok($$update public.task_plan_slots set starts_at='2026-11-28 09:00Z', ends_at='2026-11-28 10:00Z' where id=pg_temp.tid(50)$$,'the owner can move a slot');
select lives_ok($$update public.task_plan_slots set starts_at='2026-11-28 21:30Z', ends_at='2026-11-28 23:00Z' where id=pg_temp.tid(50)$$,
  'a Calendar slot can cross Kyiv midnight when displayed in another timezone');
select set_config('request.jwt.claim.sub', pg_temp.tid(12)::text, true);
select is((select count(*)::integer from public.task_plan_slots where id=pg_temp.tid(50)),0,'a coworker cannot read a personal plan');
select set_config('request.jwt.claim.sub', pg_temp.tid(10)::text, true);
with removed as (delete from public.task_plan_slots where id=pg_temp.tid(50) returning id)
select is((select count(*)::integer from removed),0,'an administrator cannot delete another member’s plan');

set local role postgres;
create temporary table lunch_revision_baseline as
  select count(*) as count from public.work_log_day_revisions where studio_id=pg_temp.tid(1);
select set_config('request.jwt.claim.sub', pg_temp.tid(11)::text, true);
set local role authenticated;

create function pg_temp.save_lunch(total integer, breaks jsonb)
returns void language sql as $$
  select public.save_daily_work_log_with_lunch('2026-11-24',
    jsonb_build_array(jsonb_build_object('activity_kind', 'task', 'task_id', pg_temp.tid(30), 'minutes', total)),
    breaks, '{}'::jsonb)
$$;
select lives_ok($$select pg_temp.save_lunch(95, '[{"startsAt":"2026-11-24T10:00:00.000Z","endsAt":"2026-11-24T10:45:00.000Z"}]')$$,
  'a member can save an interval for lunch alongside the daily log');
select is((select jsonb_array_length(intervals) from public.work_log_lunch_breaks where user_id=pg_temp.tid(11)), 1, 'the owner can read the saved lunch interval');
select is((select sum(minutes)::integer from public.work_log_entries where user_id=pg_temp.tid(11)), 95, 'lunch contributes no working minutes');

set local role postgres;
select is((select count(*) from public.work_log_day_revisions where studio_id=pg_temp.tid(1))
  - (select count from lunch_revision_baseline), 1::bigint, 'lunch save produces only the usual submission revision');
set local role authenticated;

select pg_temp.save_time(100);
select is((select jsonb_array_length(intervals) from public.work_log_lunch_breaks where user_id=pg_temp.tid(11)), 1, 'the legacy save preserves existing lunch');
select throws_like($$select pg_temp.save_lunch(90, '[{"startsAt":"2026-11-24T21:30:00.000Z","endsAt":"2026-11-24T23:00:00.000Z"}]')$$,
  '%valid lunch intervals%', 'a break cannot continue past Kyiv midnight');
select is((select minutes from public.work_log_entries where task_id=pg_temp.tid(30)), 100, 'rejected lunch leaves the original day entries intact');
select throws_like($$update public.work_log_lunch_breaks set intervals='[]'$$, '%permission denied%', 'authenticated callers cannot change a break outside the guarded save');

select set_config('request.jwt.claim.sub', pg_temp.tid(12)::text, true);
select is((select count(*)::integer from public.work_log_lunch_breaks), 0, 'a coworker cannot read another member’s break');
select set_config('request.jwt.claim.sub', pg_temp.tid(11)::text, true);
select lives_ok($$select pg_temp.save_lunch(100, '[]')$$, 'explicit empty lunch intervals clear the record');
select is((select count(*)::integer from public.work_log_lunch_breaks), 0, 'the empty break is removed');

select is((select array[workday_guide_start_minute,workday_guide_end_minute] from public.studios where id=pg_temp.tid(1)),
  array[540,1080], 'active studio members read the 09:00–18:00 default guide');
select throws_like($$select public.set_studio_workday_guide(pg_temp.tid(1),570,1110)$$,
  '%Only an active studio administrator%', 'employees cannot change the guide');
select set_config('request.jwt.claim.sub', pg_temp.tid(10)::text, true);
select lives_ok($$select public.set_studio_workday_guide(pg_temp.tid(1),570,1110)$$,
  'an administrator can change the guide for their studio');
select throws_like($$select public.set_studio_workday_guide(pg_temp.tid(2),570,1110)$$,
  '%Only an active studio administrator%', 'an administrator cannot change another studio');
select throws_like($$select public.set_studio_workday_guide(pg_temp.tid(1),1110,570)$$,
  '%ordered workday guide%', 'the end must follow the start');
select throws_like($$select public.set_studio_workday_guide(pg_temp.tid(1),570,1441)$$,
  '%ordered workday guide%', 'the guide cannot extend beyond midnight');
select throws_like($$update public.studios set workday_guide_start_minute=600 where id=pg_temp.tid(1)$$,
  '%permission denied%', 'the guide can be changed only through the guarded RPC');
select is((select standard_workday_minutes from public.studios where id=pg_temp.tid(1)), 480,
  'changing the guide preserves the studio capacity duration');
select set_config('request.jwt.claim.sub', pg_temp.tid(11)::text, true);
select is((select array[workday_guide_start_minute,workday_guide_end_minute] from public.studios where id=pg_temp.tid(1)),
  array[570,1110], 'the saved guide is visible to other members of the studio');
select set_config('request.jwt.claim.sub', pg_temp.tid(10)::text, true);
select lives_ok($$select public.save_daily_work_log('2026-11-24',jsonb_build_array(
  jsonb_build_object('activity_kind','internal','internal_activity_type','studio_work','minutes',60,
    'time_blocks','[{"startsAt":"2026-11-24T08:00:00.000Z","endsAt":"2026-11-24T09:00:00.000Z"}]'::jsonb)), '{}'::jsonb)$$,
  'administrators can save an interval for internal work');
select is((select minutes from public.work_log_entries where user_id=pg_temp.tid(10)
  and work_date='2026-11-24' and internal_activity_type='studio_work'), 60,
  'an internal interval keeps its canonical duration');
select is((select jsonb_array_length(time_blocks) from public.work_log_entries where user_id=pg_temp.tid(10)
  and work_date='2026-11-24' and internal_activity_type='studio_work'), 1,
  'the internal interval persists with the entry');
select set_config('request.jwt.claim.sub', pg_temp.tid(11)::text, true);
select throws_like($$select public.save_daily_work_log('2026-11-24',jsonb_build_array(
  jsonb_build_object('activity_kind','internal','internal_activity_type','studio_work','minutes',60,
    'time_blocks','[{"startsAt":"2026-11-24T08:00:00.000Z","endsAt":"2026-11-24T09:00:00.000Z"}]'::jsonb)), '{}'::jsonb)$$,
  '%Only studio administrators%', 'employees cannot save intervals for internal work');
reset role;
insert into public.task_review_rounds(id,task_id,project_id,round_number,reviewer_id,submitted_at)
values (pg_temp.tid(60),pg_temp.tid(30),pg_temp.tid(20),1,pg_temp.tid(11),'2026-11-25 07:00Z');
insert into public.task_review_round_reviewers(round_id,reviewer_id,position)
values (pg_temp.tid(60),pg_temp.tid(11),0);
insert into public.review_timer_daily(user_id,studio_id,round_id,work_date,minutes)
values (pg_temp.tid(11),pg_temp.tid(1),pg_temp.tid(60),'2026-11-25',15);
set local role authenticated;
select lives_ok($$select public.save_daily_work_log('2026-11-25',jsonb_build_array(jsonb_build_object(
  'activity_kind','review','task_id',pg_temp.tid(30),'review_round_id',pg_temp.tid(60),'minutes',60,
  'time_blocks','[{"startsAt":"2026-11-25T08:00:00.000Z","endsAt":"2026-11-25T09:00:00.000Z"}]'::jsonb)),
  jsonb_build_object(pg_temp.tid(60)::text,10))$$, 'an assigned reviewer can save a timed interval with a timer snapshot');
select is((select minutes from public.work_log_entries where review_round_id=pg_temp.tid(60)),65,
  'the saved review duration includes the later five timer minutes once');
select is(jsonb_array_length(public.get_work_log_timer_snapshot('2026-11-25')#>'{entries,0,time_blocks}'),1,
  'the reloaded day includes the saved review interval');
select lives_ok($$select public.save_daily_work_log('2026-11-25','[]',jsonb_build_object(pg_temp.tid(60)::text,10))$$,
  'removing a timed review succeeds if the timer accrued additional minutes');
select results_eq($$select minutes, time_blocks from public.work_log_entries where review_round_id=pg_temp.tid(60)$$,
  $$values (5,'[]'::jsonb)$$, 'removing a timed review clears the interval and keeps the new timer minutes');
select is((select count(*)::integer from public.studios where id=pg_temp.tid(2)), 0,
  'members cannot read another studio’s guide');
select ok(not has_function_privilege('anon', 'public.set_studio_workday_guide(uuid,integer,integer)', 'execute'),
  'anonymous callers cannot execute the guide setter');

select * from finish();
rollback;
