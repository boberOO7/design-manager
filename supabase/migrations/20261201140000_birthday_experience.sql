create table private.birthday_greeting_claims (
  user_id uuid not null references public.profiles (id) on delete cascade,
  occurrence_year integer not null,
  primary key (user_id, occurrence_year)
);

alter table private.birthday_greeting_claims enable row level security;
revoke all on private.birthday_greeting_claims from public, anon, authenticated, service_role;

-- Match Calendar's Feb 28 observance in non-leap years. The occurrence year
-- stays with the birthday when the seven-day window crosses January 1.
create function private.birthday_greeting_occurrence(p_birth_date date, p_today date)
returns date
language sql
immutable
strict
set search_path = ''
as $$
  with occurrence_years as (
    select extract(year from p_today)::integer as year
    union
    select extract(year from (p_today - 7))::integer
  ),
  months as (
    select make_date(year, extract(month from p_birth_date)::integer, 1) as first_day
    from occurrence_years
  ),
  occurrences as (
    select first_day + (least(
      extract(day from p_birth_date)::integer,
      extract(day from (first_day + interval '1 month - 1 day'))::integer
    ) - 1) as birthday
    from months
  )
  select max(birthday)
  from occurrences
  where birthday between p_today - 7 and p_today;
$$;

revoke all on function private.birthday_greeting_occurrence(date, date) from public, anon, authenticated, service_role;

create function public.claim_birthday_greeting(p_studio_id uuid)
returns table (occasion text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor_id uuid := auth.uid();
  today date := (statement_timestamp() at time zone 'Europe/Kyiv')::date;
  birthday date;
begin
  select private.birthday_greeting_occurrence(profile.birth_date, today)
  into birthday
  from public.profiles profile
  where profile.id = actor_id and profile.is_active
    and (
      select count(*) = 1 and bool_and(member.studio_id = p_studio_id)
      from public.studio_members member
      where member.user_id = actor_id and member.is_active
    );

  if birthday is null then
    return;
  end if;

  return query
    insert into private.birthday_greeting_claims (user_id, occurrence_year)
    values (actor_id, extract(year from birthday)::integer)
    on conflict (user_id, occurrence_year) do nothing
    returning case when birthday = today then 'today'::text else 'belated'::text end;
end;
$$;

revoke all on function public.claim_birthday_greeting(uuid) from public, anon, service_role;
grant execute on function public.claim_birthday_greeting(uuid) to authenticated;
