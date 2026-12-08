begin;
select no_plan();

insert into public.studios(id,name) values
('72100000-0000-4000-8000-000000000001','Contractors A'),
('72100000-0000-4000-8000-000000000002','Contractors B');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
('72100000-0000-4000-8000-000000000010','authenticated','authenticated','contractor-profile-admin@test','{}','{}'),
('72100000-0000-4000-8000-000000000011','authenticated','authenticated','contractor-profile-employee@test','{}','{}'),
('72100000-0000-4000-8000-000000000012','authenticated','authenticated','contractor-profile-outsider@test','{}','{}');
insert into public.profiles(id,full_name,email,system_role,is_active) values
('72100000-0000-4000-8000-000000000010','Admin','contractor-profile-admin@test','admin',true),
('72100000-0000-4000-8000-000000000011','Employee','contractor-profile-employee@test','employee',true),
('72100000-0000-4000-8000-000000000012','Other admin','contractor-profile-outsider@test','admin',true);
insert into public.studio_members(studio_id,user_id,system_role,is_active) values
('72100000-0000-4000-8000-000000000001','72100000-0000-4000-8000-000000000010','admin',true),
('72100000-0000-4000-8000-000000000001','72100000-0000-4000-8000-000000000011','employee',true),
('72100000-0000-4000-8000-000000000002','72100000-0000-4000-8000-000000000012','admin',true);
insert into public.contractor_categories(id,studio_id,name,color_key) values
('72100000-0000-4000-8000-000000000020','72100000-0000-4000-8000-000000000001','Category A','blue'),
('72100000-0000-4000-8000-000000000021','72100000-0000-4000-8000-000000000002','Category B','blue');
-- Simulate a row that existed before the required-email trigger was installed.
alter table public.contractors disable trigger enforce_contractor_company_email;
insert into public.contractors(id,category_id,name,emails,created_by) values
('72100000-0000-4000-8000-000000000030','72100000-0000-4000-8000-000000000020','Verified contact','{}','72100000-0000-4000-8000-000000000010'),
('72100000-0000-4000-8000-000000000032','72100000-0000-4000-8000-000000000021','Other studio',array['other@example.test'],'72100000-0000-4000-8000-000000000012');
alter table public.contractors enable trigger enforce_contractor_company_email;
select is((select emails from public.contractors where id='72100000-0000-4000-8000-000000000030'), '{}'::text[], 'legacy profiles get empty optional collections');
select is((select country_code from public.contractors where id='72100000-0000-4000-8000-000000000030'), null::text, 'legacy profiles do not get an inferred country');

select is((select designer_resources from public.contractors where id='72100000-0000-4000-8000-000000000030'), '{}'::text[], 'existing profiles start with no checked resources');

select set_config('request.jwt.claim.sub','72100000-0000-4000-8000-000000000010',true);
set local role authenticated;
select lives_ok($$update public.contractors set emails='{}' where id='72100000-0000-4000-8000-000000000030'$$,'a legacy empty-email row remains editable unchanged');
select throws_ok($$insert into public.contractors(category_id,name,emails,created_by) values ('72100000-0000-4000-8000-000000000020','Missing email','{}','72100000-0000-4000-8000-000000000010')$$,'23514','contractor_company_email_required','new contractors require at least one company email');
select lives_ok($$insert into public.contractors(category_id,name,emails,created_by) values ('72100000-0000-4000-8000-000000000020','Valid email',array['company@example.test'],'72100000-0000-4000-8000-000000000010')$$,'new contractors with a valid company email can be created');
select throws_ok($$update public.contractors set emails='{}' where name='Valid email' and category_id='72100000-0000-4000-8000-000000000020'$$,'23514','contractor_company_email_required','the last company email cannot be removed');
select lives_ok($$insert into public.contractor_private_terms values ('72100000-0000-4000-8000-000000000030','Private terms','Discount','Commission')$$,'admin can add private terms');
select is((select terms from public.contractor_private_terms),'Private terms','admin can read their studio terms');
select throws_like($$insert into public.contractor_private_terms(contractor_id,terms) values ('72100000-0000-4000-8000-000000000032','Other')$$,'%row-level security%','admin cannot write another studio terms');
select throws_like($$update public.contractors set external_links='[{"label":"Bad","kind":"resource","url":"javascript:alert(1)"}]' where id='72100000-0000-4000-8000-000000000030'$$,'%contractors_links_valid%','database rejects dangerous external links');

select set_config('request.jwt.claim.sub','72100000-0000-4000-8000-000000000011',true);
select is((select count(*) from public.contractor_private_terms),0::bigint,'employee cannot read any private row');
select ok(not (select to_jsonb(c) ?| array['terms','discounts','commissions'] from public.contractors c where id='72100000-0000-4000-8000-000000000030'),'select star on the profile cannot expose private terms');
select throws_like($$insert into public.contractor_private_terms(contractor_id,terms) values ('72100000-0000-4000-8000-000000000030','Overwrite')$$,'%row-level security%','employee cannot write terms');
select lives_ok($$update public.contractors set phone='+48600123456', country_code='PL', kind='supplier', emails=array['anna@test.example','sales@test.example'], contacts='[{"name":"Anna","phone":"+48600123456"}]' where id='72100000-0000-4000-8000-000000000030'$$,'employee keeps permission to edit optional profile fields');
select is((select phone from public.contractors where id='72100000-0000-4000-8000-000000000030'),'+48600123456','foreign telephone is stored as entered');
select throws_like($$update public.contractors set contacts='[{"name":"Anna","position":42}]' where id='72100000-0000-4000-8000-000000000030'$$,'%contractors_contacts_valid%','database rejects malformed contacts');

select throws_ok($$update public.contractors set emails=array['invalid'] where id='72100000-0000-4000-8000-000000000030'$$,'23514','contractor_email_invalid','the database rejects malformed organization email addresses');
select throws_ok($$update public.contractors set contacts='[{"name":"Anna","email":"invalid"}]' where id='72100000-0000-4000-8000-000000000030'$$,'23514','contractor_contact_channel_invalid','the database rejects malformed contact emails');
select throws_ok($$update public.contractors set phone='malformed' where id='72100000-0000-4000-8000-000000000030'$$,'23514','contractor_phone_invalid','the database rejects new malformed phones');

select lives_ok($$update public.contractors set designer_resources='{models_3d,textures}' where id='72100000-0000-4000-8000-000000000030'$$, 'employee can update resources on a visible contractor');
select is((select designer_resources from public.contractors where id='72100000-0000-4000-8000-000000000030'), '{models_3d,textures}'::text[], 'employee can read the stored flags');
select throws_like($$update public.contractors set designer_resources='{https://example.test}' where id='72100000-0000-4000-8000-000000000030'$$, '%contractors_designer_resources_valid%', 'the checklist only accepts known material types');
select throws_like($$update public.contractors set designer_resources='{textures,textures}' where id='72100000-0000-4000-8000-000000000030'$$, '%contractors_designer_resources_valid%', 'the checklist rejects duplicates');
select throws_like($$update public.contractors set designer_resources=array[null::text] where id='72100000-0000-4000-8000-000000000030'$$, '%contractors_designer_resources_valid%', 'the checklist rejects null categories');

select set_config('request.jwt.claim.sub','72100000-0000-4000-8000-000000000012',true);
select is((select count(*) from public.contractor_private_terms),0::bigint,'admin from another studio cannot see terms');
select is((select count(*) from public.contractors where country_code='PL'),0::bigint,'admin from another studio cannot see profile fields');
select is((select count(*) from public.contractors where designer_resources @> '{models_3d}'), 0::bigint, 'an administrator from another studio cannot read checked resources');
select results_eq($$update public.contractors set designer_resources='{}' where id='72100000-0000-4000-8000-000000000030' returning id$$,
  array[]::uuid[], 'an administrator from another studio cannot change checked resources');
set local role anon;
select throws_like($$select * from public.contractor_private_terms$$,'%permission denied%','anonymous users cannot read terms');
select * from finish();
rollback;
