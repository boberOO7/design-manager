-- Run the tenant consistency guard after RLS so unauthorized callers receive
-- the same permission error for missing, foreign and invisible project IDs.
drop trigger enforce_contractor_project_studio on public.contractor_projects;
create trigger enforce_contractor_project_studio
after insert or update of contractor_id, project_id on public.contractor_projects
for each row execute function private.enforce_contractor_project_studio();

alter table public.contractors
  add column blacklist_reason text check (blacklist_reason is null or char_length(btrim(blacklist_reason)) > 0);
grant update (blacklist_reason) on public.contractors to authenticated;

create function private.enforce_contractor_blacklist() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.blacklist_reason is distinct from old.blacklist_reason and not exists (
    select 1 from public.contractor_categories category
    join public.studio_members member on member.studio_id = category.studio_id
    join public.profiles profile on profile.id = member.user_id
    where category.id = new.category_id
      and member.user_id = (select auth.uid())
      and member.is_active and profile.is_active and member.system_role = 'admin'
  ) then
    raise exception 'contractor_blacklist_admin_required' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_contractor_blacklist() from public, anon, authenticated;
create trigger enforce_contractor_blacklist
before update of blacklist_reason on public.contractors
for each row execute function private.enforce_contractor_blacklist();

create table public.contractor_reviews (
  id uuid primary key default gen_random_uuid(),
  contractor_id uuid not null references public.contractors(id) on delete cascade,
  -- A review scoped to a project must not become studio-visible on project deletion.
  project_id uuid references public.projects(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  body text not null check (char_length(btrim(body)) > 0),
  created_at timestamptz not null default now()
);
create index contractor_reviews_by_contractor on public.contractor_reviews(contractor_id, created_at desc);
create index contractor_reviews_by_project on public.contractor_reviews(project_id) where project_id is not null;

create trigger enforce_contractor_review_project_studio
after insert or update of contractor_id, project_id on public.contractor_reviews
for each row execute function private.enforce_contractor_project_studio();

alter table public.contractor_reviews enable row level security;
revoke all on public.contractor_reviews from public, anon, authenticated;
grant select on public.contractor_reviews to authenticated;
grant insert (contractor_id, project_id, body) on public.contractor_reviews to authenticated;

create policy contractor_reviews_read on public.contractor_reviews for select to authenticated
using (
  case when project_id is null then
    exists (select 1 from public.contractors c where c.id = contractor_id)
  else private.can_read_contractor_project_link(contractor_id, project_id, false) end
);
create policy contractor_reviews_insert on public.contractor_reviews for insert to authenticated
with check (
  author_id = (select auth.uid()) and
  case when project_id is null then
    exists (select 1 from public.contractors c where c.id = contractor_id)
  else private.can_read_contractor_project_link(contractor_id, project_id, false) end
);

create table public.contractor_ratings (
  contractor_id uuid not null references public.contractors(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete restrict,
  quality smallint check (quality between 1 and 5),
  timeliness smallint check (timeliness between 1 and 5),
  value_score smallint check (value_score between 1 and 5),
  communication smallint check (communication between 1 and 5),
  service smallint check (service between 1 and 5),
  cooperation smallint check (cooperation between 1 and 5),
  primary key (contractor_id, author_id),
  constraint contractor_ratings_has_score check (num_nonnulls(quality, timeliness, value_score, communication, service, cooperation) > 0)
);

alter table public.contractor_ratings enable row level security;
revoke all on public.contractor_ratings from public, anon, authenticated;
grant select, delete on public.contractor_ratings to authenticated;
grant insert (contractor_id, author_id, quality, timeliness, value_score, communication, service, cooperation),
  update (quality, timeliness, value_score, communication, service, cooperation) on public.contractor_ratings to authenticated;
create policy contractor_ratings_admin_own on public.contractor_ratings for all to authenticated
using (
  author_id = (select auth.uid()) and exists (
    select 1 from public.contractors c
    join public.contractor_categories category on category.id = c.category_id
    where c.id = contractor_id and private.is_studio_admin(category.studio_id)
  )
)
with check (
  author_id = (select auth.uid()) and exists (
    select 1 from public.contractors c
    join public.contractor_categories category on category.id = c.category_id
    where c.id = contractor_id and private.is_studio_admin(category.studio_id)
  )
);

create function public.save_contractor_rating(
  p_contractor_id uuid, p_quality integer default null, p_timeliness integer default null, p_value_score integer default null,
  p_communication integer default null, p_service integer default null, p_cooperation integer default null
)
returns void language sql security invoker set search_path = ''
as $$
  insert into public.contractor_ratings(contractor_id, quality, timeliness, value_score, communication, service, cooperation)
  values (p_contractor_id, p_quality, p_timeliness, p_value_score, p_communication, p_service, p_cooperation)
  on conflict (contractor_id, author_id) do update set
    quality = excluded.quality, timeliness = excluded.timeliness, value_score = excluded.value_score,
    communication = excluded.communication, service = excluded.service, cooperation = excluded.cooperation
$$;
revoke all on function public.save_contractor_rating(uuid, integer, integer, integer, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.save_contractor_rating(uuid, integer, integer, integer, integer, integer, integer) to authenticated;

-- This RPC exposes only aggregates, and explicitly rechecks the contractor
-- directory's active profile/membership and cooperation status before reading.
create function public.get_contractor_rating_summaries(p_studio_id uuid, p_contractor_id uuid default null)
returns table (
  contractor_id uuid, average_score numeric, rating_count integer,
  quality numeric, timeliness numeric, value_score numeric, communication numeric, service numeric, cooperation numeric
)
language sql stable security definer set search_path = ''
as $$
  select c.id,
    (sum(coalesce(r.quality, 0) + coalesce(r.timeliness, 0) + coalesce(r.value_score, 0)
      + coalesce(r.communication, 0) + coalesce(r.service, 0) + coalesce(r.cooperation, 0)))::numeric
      / sum(num_nonnulls(r.quality, r.timeliness, r.value_score, r.communication, r.service, r.cooperation)),
    count(*)::integer, avg(r.quality), avg(r.timeliness), avg(r.value_score), avg(r.communication), avg(r.service), avg(r.cooperation)
  from public.contractor_ratings r
  join public.contractors c on c.id = r.contractor_id
  join public.contractor_categories category on category.id = c.category_id
  where category.studio_id = p_studio_id
    and (p_contractor_id is null or c.id = p_contractor_id)
    and exists (
      select 1 from public.studio_members member
      join public.profiles profile on profile.id = member.user_id
      where member.studio_id = category.studio_id
        and member.user_id = (select auth.uid())
        and member.is_active and profile.is_active
        and (c.cooperation_status = 'verified' or member.system_role = 'admin')
    )
  group by c.id
$$;
revoke all on function public.get_contractor_rating_summaries(uuid, uuid) from public, anon, authenticated;
grant execute on function public.get_contractor_rating_summaries(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
