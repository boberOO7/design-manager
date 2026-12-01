begin;

select plan(18);

select is(private.birthday_greeting_occurrence('2000-02-29', '2027-03-07'), date '2027-02-28', 'Feb 29 is observed on Feb 28 in non-leap years');
select is(private.birthday_greeting_occurrence('2000-02-29', '2028-02-28'), null::date, 'the leap-year occurrence does not start early');
select is(private.birthday_greeting_occurrence('2000-02-29', '2028-02-29'), date '2028-02-29', 'the leap-year occurrence is on Feb 29');
select is(private.birthday_greeting_occurrence('1990-12-27', '2027-01-03'), date '2026-12-27', 'day 7 retains the birthday occurrence year');
select is(private.birthday_greeting_occurrence('1990-12-27', '2027-01-04'), null::date, 'the window excludes day 8');

insert into public.studios (id, name) values
  ('bd000000-0000-0000-0000-000000000001', 'Birthday Studio A'),
  ('bd000000-0000-0000-0000-000000000002', 'Birthday Studio B');

create temporary table birthday_test_actors (id uuid, label text, offset_days integer, profile_active boolean);
insert into birthday_test_actors values
  ('bd000000-0000-0000-0000-000000000010', 'today', 0, true),
  ('bd000000-0000-0000-0000-000000000011', 'belated', 7, true),
  ('bd000000-0000-0000-0000-000000000012', 'expired', 8, true),
  ('bd000000-0000-0000-0000-000000000013', 'nonmember', 0, true),
  ('bd000000-0000-0000-0000-000000000014', 'inactive-member', 0, true),
  ('bd000000-0000-0000-0000-000000000015', 'inactive-profile', 0, false),
  ('bd000000-0000-0000-0000-000000000016', 'missing-birthday', null, true);

insert into auth.users (id, aud, role, email)
select id, 'authenticated', 'authenticated', label || '@birthday.example.test'
from birthday_test_actors;

insert into public.profiles (id, full_name, email, system_role, is_active, birth_date)
select id, label, label || '@birthday.example.test', 'employee', profile_active,
  make_date(2000, extract(month from occurrence)::integer, extract(day from occurrence)::integer)
from birthday_test_actors
cross join lateral (select (statement_timestamp() at time zone 'Europe/Kyiv')::date - offset_days as occurrence) dates;

insert into public.studio_members (studio_id, user_id, system_role, is_active)
select 'bd000000-0000-0000-0000-000000000001', id, 'employee', label <> 'inactive-member'
from birthday_test_actors where label <> 'nonmember';

select ok(not has_function_privilege('anon', 'public.claim_birthday_greeting(uuid)', 'execute'), 'anonymous callers cannot execute the RPC');
select ok(not has_table_privilege('authenticated', 'private.birthday_greeting_claims', 'select'), 'authenticated callers cannot read claims directly');
select ok(not has_table_privilege('authenticated', 'private.birthday_greeting_claims', 'insert'), 'authenticated callers cannot insert claims directly');

set local role authenticated;
select is((select count(*) from public.claim_birthday_greeting('bd000000-0000-0000-0000-000000000001')), 0::bigint, 'a request without a user cannot claim');
select set_config('request.jwt.claim.sub', 'bd000000-0000-0000-0000-000000000010', true);
select is((select count(*) from public.claim_birthday_greeting('bd000000-0000-0000-0000-000000000002')), 0::bigint, 'a different studio cannot claim');
select is((select occasion from public.claim_birthday_greeting('bd000000-0000-0000-0000-000000000001')), 'today', 'the eligible user wins the first claim');
select is((select count(*) from public.claim_birthday_greeting('bd000000-0000-0000-0000-000000000001')), 0::bigint, 'a repeated claim does not return a greeting');
select set_config('request.jwt.claim.sub', 'bd000000-0000-0000-0000-000000000011', true);
select is((select occasion from public.claim_birthday_greeting('bd000000-0000-0000-0000-000000000001')), 'belated', 'another user wins their own claim on day 7');
select set_config('request.jwt.claim.sub', 'bd000000-0000-0000-0000-000000000012', true);
select is((select count(*) from public.claim_birthday_greeting('bd000000-0000-0000-0000-000000000001')), 0::bigint, 'an expired greeting cannot be claimed');
select set_config('request.jwt.claim.sub', 'bd000000-0000-0000-0000-000000000013', true);
select is((select count(*) from public.claim_birthday_greeting('bd000000-0000-0000-0000-000000000001')), 0::bigint, 'a nonmember cannot claim');
select set_config('request.jwt.claim.sub', 'bd000000-0000-0000-0000-000000000014', true);
select is((select count(*) from public.claim_birthday_greeting('bd000000-0000-0000-0000-000000000001')), 0::bigint, 'an inactive membership cannot claim');
select set_config('request.jwt.claim.sub', 'bd000000-0000-0000-0000-000000000015', true);
select is((select count(*) from public.claim_birthday_greeting('bd000000-0000-0000-0000-000000000001')), 0::bigint, 'an inactive profile cannot claim');
select set_config('request.jwt.claim.sub', 'bd000000-0000-0000-0000-000000000016', true);
select is((select count(*) from public.claim_birthday_greeting('bd000000-0000-0000-0000-000000000001')), 0::bigint, 'an unset birthday cannot be claimed');

select * from finish();
rollback;
