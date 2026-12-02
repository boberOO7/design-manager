begin;
select no_plan();

insert into public.studios(id,name) values
('72300000-0000-4000-8000-000000000001','Contractors A'),
('72300000-0000-4000-8000-000000000002','Contractors B');
insert into auth.users(id,aud,role,email,raw_app_meta_data,raw_user_meta_data) values
('72300000-0000-4000-8000-000000000010','authenticated','authenticated','contractor-review-admin@test','{}','{}'),
('72300000-0000-4000-8000-000000000011','authenticated','authenticated','contractor-review-employee@test','{}','{}'),
('72300000-0000-4000-8000-000000000012','authenticated','authenticated','contractor-review-outsider@test','{}','{}');
insert into public.profiles(id,full_name,email,system_role,is_active) values
('72300000-0000-4000-8000-000000000010','Admin','contractor-review-admin@test','admin',true),
('72300000-0000-4000-8000-000000000011','Employee','contractor-review-employee@test','employee',true),
('72300000-0000-4000-8000-000000000012','Other admin','contractor-review-outsider@test','admin',true);
insert into public.studio_members(studio_id,user_id,system_role,is_active) values
('72300000-0000-4000-8000-000000000001','72300000-0000-4000-8000-000000000010','admin',true),
('72300000-0000-4000-8000-000000000001','72300000-0000-4000-8000-000000000011','employee',true),
('72300000-0000-4000-8000-000000000002','72300000-0000-4000-8000-000000000012','admin',true);
insert into public.contractor_categories(id,studio_id,name,color_key) values
('72300000-0000-4000-8000-000000000020','72300000-0000-4000-8000-000000000001','Category A','blue'),
('72300000-0000-4000-8000-000000000021','72300000-0000-4000-8000-000000000002','Category B','blue');
insert into public.contractors(id,category_id,name,emails,created_by) values
('72300000-0000-4000-8000-000000000030','72300000-0000-4000-8000-000000000020','Verified contact',array['verified@example.test'],'72300000-0000-4000-8000-000000000010'),
('72300000-0000-4000-8000-000000000032','72300000-0000-4000-8000-000000000021','Other studio',array['other@example.test'],'72300000-0000-4000-8000-000000000012');
insert into public.projects(id,studio_id,name,total_area_m2,status,start_date,created_by) values
('72300000-0000-4000-8000-000000000040','72300000-0000-4000-8000-000000000001','Assigned project',100,'active',current_date,'72300000-0000-4000-8000-000000000010'),
('72300000-0000-4000-8000-000000000041','72300000-0000-4000-8000-000000000001','Unassigned project',100,'active',current_date,'72300000-0000-4000-8000-000000000010'),
('72300000-0000-4000-8000-000000000042','72300000-0000-4000-8000-000000000002','Another studio’s project',100,'active',current_date,'72300000-0000-4000-8000-000000000012');
insert into public.project_members(project_id,user_id,project_role,assigned_area_m2,assigned_at) values
('72300000-0000-4000-8000-000000000040','72300000-0000-4000-8000-000000000011','designer',0,current_date);
select set_config('request.jwt.claim.sub','72300000-0000-4000-8000-000000000010',true);
set local role authenticated;

select is((select count(*) from public.get_contractor_rating_summaries('72300000-0000-4000-8000-000000000001')),0::bigint,'unrated records have no aggregate');
select throws_like($$insert into public.contractor_ratings(contractor_id) values ('72300000-0000-4000-8000-000000000030')$$,'%contractor_ratings_has_score%','an empty rating is invalid');
select throws_like($$insert into public.contractor_ratings(contractor_id,quality) values ('72300000-0000-4000-8000-000000000030',6)$$,'%check constraint%','scores above five are invalid');
select throws_like($$insert into public.contractor_ratings(contractor_id,quality) values ('72300000-0000-4000-8000-000000000030',0)$$,'%check constraint%','zero is not a score');
select lives_ok($$insert into public.contractor_ratings(contractor_id,quality,service) values ('72300000-0000-4000-8000-000000000030',5,3)$$,'admin can score a subset of criteria');
select lives_ok($$update public.contractors set blacklist_reason='Missed delivery windows' where id='72300000-0000-4000-8000-000000000030'$$,'admin can add a reason');
select lives_ok($$insert into public.contractor_reviews(contractor_id,project_id,body) values ('72300000-0000-4000-8000-000000000030','72300000-0000-4000-8000-000000000041','Restricted project review')$$,'admin can review against an accessible project');
select throws_like($$insert into public.contractor_reviews(contractor_id,project_id,body) values ('72300000-0000-4000-8000-000000000030','72300000-0000-4000-8000-000000000042','Cross studio')$$,'%row-level security%','reviews cannot link projects across studios');

select set_config('request.jwt.claim.sub','72300000-0000-4000-8000-000000000011',true);
select is((select blacklist_reason from public.contractors),'Missed delivery windows','employees can see why an accessible contractor was blacklisted');
select throws_ok($$update public.contractors set blacklist_reason=null where id='72300000-0000-4000-8000-000000000030'$$,'42501','contractor_blacklist_admin_required','employee cannot clear blacklist');
select throws_like($$insert into public.contractor_ratings(contractor_id,communication) values ('72300000-0000-4000-8000-000000000030',5)$$,'%row-level security%','employee cannot rate');
select is((select count(*) from public.contractor_ratings),0::bigint,'employee cannot read individual ratings');
select is((select average_score from public.get_contractor_rating_summaries('72300000-0000-4000-8000-000000000001')),4::numeric,'employee can see the mean of present criteria');
select is((select count(*) from public.contractor_reviews),0::bigint,'employees cannot see reviews scoped to inaccessible projects');
select throws_like($$insert into public.contractor_reviews(contractor_id,project_id,body) values ('72300000-0000-4000-8000-000000000030','72300000-0000-4000-8000-000000000041','Inaccessible')$$,'%row-level security%','employees cannot attach inaccessible projects');
select throws_like($$insert into public.contractor_reviews(contractor_id,author_id,body) values ('72300000-0000-4000-8000-000000000030','72300000-0000-4000-8000-000000000010','Forged')$$,'%permission denied%','author identity cannot be forged');
select lives_ok($$insert into public.contractor_reviews(contractor_id,project_id,body) values ('72300000-0000-4000-8000-000000000030','72300000-0000-4000-8000-000000000040','Employee feedback')$$,'employee can post a text review');
select is((select author_id from public.contractor_reviews),'72300000-0000-4000-8000-000000000011'::uuid,'auth is the source of review attribution');
select ok((select created_at is not null from public.contractor_reviews),'review timestamp is recorded');

select set_config('request.jwt.claim.sub','72300000-0000-4000-8000-000000000012',true);
select is((select count(*) from public.get_contractor_rating_summaries('72300000-0000-4000-8000-000000000001')),0::bigint,'outsider cannot read the aggregate with a forged studio argument');
select is((select count(*) from public.contractor_reviews),0::bigint,'outsider cannot read reviews');
select throws_like($$insert into public.contractor_ratings(contractor_id,quality) values ('72300000-0000-4000-8000-000000000030',5)$$,'%row-level security%','outsider cannot rate another studio contractor');

set local role postgres;
update public.studio_members set system_role='admin' where user_id='72300000-0000-4000-8000-000000000011';
select set_config('request.jwt.claim.sub','72300000-0000-4000-8000-000000000011',true);
set local role authenticated;
select lives_ok($$insert into public.contractor_ratings(contractor_id,quality) values ('72300000-0000-4000-8000-000000000030',1)$$,'second admin can submit a distinct rating');
select is((select rating_count from public.get_contractor_rating_summaries('72300000-0000-4000-8000-000000000001')),2,'aggregate counts submissions');
select is((select round(average_score,2) from public.get_contractor_rating_summaries('72300000-0000-4000-8000-000000000001')),3.00::numeric,'all present scores are equally weighted');
select is((select quality from public.get_contractor_rating_summaries('72300000-0000-4000-8000-000000000001')),3::numeric,'criteria averages ignore missing scores');
select lives_ok($$select public.save_contractor_rating('72300000-0000-4000-8000-000000000030',p_quality=>4)$$,'admin can revise their own rating atomically through the RPC');
select is((select quality from public.get_contractor_rating_summaries('72300000-0000-4000-8000-000000000001')),4.5::numeric,'admin cannot revise other admins’ ratings');

select * from finish();
rollback;
