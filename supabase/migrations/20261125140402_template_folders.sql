create table public.template_folders (
  id uuid primary key default gen_random_uuid(),
  studio_id uuid not null references public.studios(id) on delete cascade,
  kind text not null check (kind in ('project', 'checklist')),
  name text not null check (name = btrim(name) and char_length(name) between 1 and 120),
  unique (studio_id, id)
);

create unique index template_folders_studio_kind_name_key
  on public.template_folders(studio_id, kind, lower(name));

alter table public.template_folders enable row level security;
revoke all on public.template_folders from public, anon, authenticated;
grant select, delete on public.template_folders to authenticated;
grant insert (studio_id, kind, name), update (name) on public.template_folders to authenticated;

create policy template_folders_studio_read on public.template_folders for select to authenticated
  using ((select private.is_studio_member(studio_id)));
create policy template_folders_admin_manage on public.template_folders for all to authenticated
  using ((select private.is_studio_admin(studio_id)))
  with check ((select private.is_studio_admin(studio_id)));

alter table public.project_templates add column folder_id uuid,
  add constraint project_templates_studio_folder_fkey foreign key (studio_id, folder_id)
    references public.template_folders(studio_id, id) on delete set null (folder_id);
alter table public.checklist_templates add column folder_id uuid,
  add constraint checklist_templates_studio_folder_fkey foreign key (studio_id, folder_id)
    references public.template_folders(studio_id, id) on delete set null (folder_id);

create index project_templates_folder_idx on public.project_templates(studio_id, folder_id) where folder_id is not null;
create index checklist_templates_folder_idx on public.checklist_templates(studio_id, folder_id) where folder_id is not null;

create function public.move_templates_to_folder(p_studio_id uuid, p_kind text, p_template_ids uuid[], p_folder_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  moved_count integer;
begin
  if not coalesce(private.is_studio_admin(p_studio_id), false) then
    raise exception 'Only studio administrators can organize templates';
  end if;
  if coalesce(cardinality(p_template_ids), 0) = 0
    or cardinality(p_template_ids) <> (select count(distinct id) from unnest(p_template_ids) as items(id))
    or p_kind is null or p_kind not in ('project', 'checklist') then
    raise exception 'Choose distinct templates from one catalog';
  end if;
  if p_folder_id is not null then
    perform 1 from public.template_folders
    where studio_id = p_studio_id and kind = p_kind and id = p_folder_id for key share;
    if not found then raise exception 'Choose a folder from this catalog'; end if;
  end if;

  if p_kind = 'project' then
    update public.project_templates set folder_id = p_folder_id
    where studio_id = p_studio_id and id = any(p_template_ids);
  else
    update public.checklist_templates set folder_id = p_folder_id
    where studio_id = p_studio_id and id = any(p_template_ids);
  end if;
  get diagnostics moved_count = row_count;
  if moved_count <> cardinality(p_template_ids) then
    raise exception 'All selected templates must be available in this catalog';
  end if;
end;
$$;
revoke all on function public.move_templates_to_folder(uuid, text, uuid[], uuid) from public, anon;
grant execute on function public.move_templates_to_folder(uuid, text, uuid[], uuid) to authenticated;

-- Keep existing save validation and task/item replacement in the same transaction.
alter function public.save_checklist_template(uuid, text, jsonb, uuid) set schema private;
alter function public.save_project_template(uuid, text, text, boolean, boolean, jsonb, uuid, jsonb, jsonb) set schema private;
revoke all on function private.save_checklist_template(uuid, text, jsonb, uuid) from public, anon, authenticated;
revoke all on function private.save_project_template(uuid, text, text, boolean, boolean, jsonb, uuid, jsonb, jsonb) from public, anon, authenticated;

create function public.save_checklist_template(
  p_studio_id uuid, p_name text, p_stages jsonb, p_template_id uuid default null, p_folder_id uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  saved_id uuid;
begin
  saved_id := private.save_checklist_template(p_studio_id, p_name, p_stages, p_template_id);
  if p_template_id is null and p_folder_id is not null then
    perform public.move_templates_to_folder(p_studio_id, 'checklist', array[saved_id], p_folder_id);
  end if;
  return saved_id;
end;
$$;

create function public.save_project_template(
  p_studio_id uuid, p_project_type text, p_name text, p_is_active boolean, p_is_default boolean, p_tasks jsonb,
  p_template_id uuid default null, p_stage_progress_methods jsonb default null, p_stage_names jsonb default null,
  p_folder_id uuid default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  saved_id uuid;
begin
  saved_id := private.save_project_template(p_studio_id, p_project_type, p_name, p_is_active, p_is_default, p_tasks,
    p_template_id, p_stage_progress_methods, p_stage_names);
  if p_template_id is null and p_folder_id is not null then
    perform public.move_templates_to_folder(p_studio_id, 'project', array[saved_id], p_folder_id);
  end if;
  return saved_id;
end;
$$;

revoke all on function public.save_checklist_template(uuid, text, jsonb, uuid, uuid) from public, anon;
revoke all on function public.save_project_template(uuid, text, text, boolean, boolean, jsonb, uuid, jsonb, jsonb, uuid) from public, anon;
grant execute on function public.save_checklist_template(uuid, text, jsonb, uuid, uuid) to authenticated;
grant execute on function public.save_project_template(uuid, text, text, boolean, boolean, jsonb, uuid, jsonb, jsonb, uuid) to authenticated;
notify pgrst, 'reload schema';
