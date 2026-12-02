create type public.contractor_kind as enum ('contractor', 'showroom', 'manufacturer', 'supplier');

create function private.valid_contractor_entries(entries jsonb, is_contact boolean)
returns boolean language sql immutable set search_path = ''
as $$
  select case when jsonb_typeof(entries) <> 'array' then false
    else not exists (
      select 1 from jsonb_array_elements(entries) as entry(value)
      where case when jsonb_typeof(value) <> 'object' then true
        when is_contact then
          value - array['name', 'position', 'phone', 'email'] <> '{}'::jsonb
          or jsonb_typeof(value->'name') is distinct from 'string'
          or coalesce(char_length(btrim(value->>'name')), 0) not between 1 and 200
          or exists (
            select 1 from jsonb_each(value) as field(key, content)
            where jsonb_typeof(content) <> 'string' or char_length(content #>> '{}') > 200
          )
        else
          value - array['label', 'url', 'kind'] <> '{}'::jsonb
          or jsonb_typeof(value->'label') is distinct from 'string'
          or coalesce(char_length(btrim(value->>'label')), 0) not between 1 and 200
          or jsonb_typeof(value->'url') is distinct from 'string'
          or coalesce(value->>'url', '') !~* '^https?://[^[:space:]]+$'
          or char_length(value->>'url') > 500
          or coalesce(value->>'kind', '') not in ('social', 'resource')
      end
    )
  end
$$;
revoke all on function private.valid_contractor_entries(jsonb, boolean) from public, anon;
grant execute on function private.valid_contractor_entries(jsonb, boolean) to authenticated, service_role;

alter table public.contractors
  add column emails text[] not null default '{}',
  add column contacts jsonb not null default '[]',
  add column country_code text check (country_code ~ '^[A-Z]{2}$'),
  add column city text check (char_length(btrim(city)) between 1 and 200),
  add column kind public.contractor_kind,
  add column contact_source text check (char_length(btrim(contact_source)) between 1 and 200),
  add column price_segment text check (char_length(btrim(price_segment)) between 1 and 200),
  add column brands text[] not null default '{}',
  add column tags text[] not null default '{}',
  add column external_links jsonb not null default '[]',
  add constraint contractors_contacts_valid check (private.valid_contractor_entries(contacts, true)),
  add constraint contractors_links_valid check (private.valid_contractor_entries(external_links, false)),
  add constraint contractors_profile_arrays_no_nulls check (
    array_position(emails, null) is null and array_position(brands, null) is null and array_position(tags, null) is null
  );

grant insert (emails, contacts, country_code, city, kind, contact_source, price_segment, brands, tags, external_links),
      update (emails, contacts, country_code, city, kind, contact_source, price_segment, brands, tags, external_links)
on public.contractors to authenticated;

create table public.contractor_private_terms (
  contractor_id uuid primary key references public.contractors(id) on delete cascade,
  terms text,
  discounts text,
  commissions text
);
alter table public.contractor_private_terms enable row level security;
revoke all on public.contractor_private_terms from public, anon, authenticated;
grant select, insert, update, delete on public.contractor_private_terms to authenticated;

-- The contractor lookup also inherits the directory's active-profile and status rules.
create policy contractor_private_terms_admin on public.contractor_private_terms
for all to authenticated
using (
  exists (
    select 1 from public.contractors c
    join public.contractor_categories category on category.id = c.category_id
    where c.id = contractor_private_terms.contractor_id
      and private.is_studio_admin(category.studio_id)
  )
)
with check (
  exists (
    select 1 from public.contractors c
    join public.contractor_categories category on category.id = c.category_id
    where c.id = contractor_private_terms.contractor_id
      and private.is_studio_admin(category.studio_id)
  )
);

notify pgrst, 'reload schema';
