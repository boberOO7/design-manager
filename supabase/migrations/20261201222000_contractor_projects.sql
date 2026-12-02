create table public.contractor_projects (
  contractor_id uuid not null references public.contractors(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  primary key (contractor_id, project_id)
);
create index contractor_projects_by_project on public.contractor_projects(project_id);

-- Independently enforce tenant integrity for direct SQL and the Data API.
create function private.enforce_contractor_project_studio()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.project_id is not null and not exists (
    select 1 from public.contractors c
    join public.contractor_categories category on category.id = c.category_id
    join public.projects project on project.id = new.project_id and project.studio_id = category.studio_id
    where c.id = new.contractor_id
  ) then
    raise exception 'contractor_project_studio_mismatch' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function private.enforce_contractor_project_studio() from public, anon, authenticated;

create trigger enforce_contractor_project_studio
before insert or update of contractor_id, project_id on public.contractor_projects
for each row execute function private.enforce_contractor_project_studio();

-- The contractor lookup runs as the caller, so it inherits active membership,
-- active profile and verified/prospective RLS. Use canonical project access as
-- an explicit condition in addition to the project lookup's own RLS.
create function private.can_read_contractor_project_link(p_contractor_id uuid, p_project_id uuid, p_require_open boolean)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select private.can_access_project(p_project_id) and exists (
    select 1 from public.contractors c
    join public.contractor_categories category on category.id = c.category_id
    join public.projects project on project.id = p_project_id and project.studio_id = category.studio_id
    where c.id = p_contractor_id
      and (not p_require_open or (project.archived_at is null and project.status <> 'archived'))
  )
$$;
revoke all on function private.can_read_contractor_project_link(uuid, uuid, boolean) from public, anon;
grant execute on function private.can_read_contractor_project_link(uuid, uuid, boolean) to authenticated;

alter table public.contractor_projects enable row level security;
revoke all on public.contractor_projects from public, anon, authenticated;
grant select, insert, delete on public.contractor_projects to authenticated;

create policy contractor_projects_read on public.contractor_projects for select to authenticated
using (private.can_read_contractor_project_link(contractor_id, project_id, false));

create policy contractor_projects_insert on public.contractor_projects for insert to authenticated
with check (private.can_read_contractor_project_link(contractor_id, project_id, true));

create policy contractor_projects_delete on public.contractor_projects for delete to authenticated
using (private.can_read_contractor_project_link(contractor_id, project_id, true));

notify pgrst, 'reload schema';
