alter table public.contractors
  add column designer_resources text[] not null default '{}',
  add constraint contractors_designer_resources_valid check (
    array_position(designer_resources, null) is null
    and designer_resources <@ array['models_3d', 'textures', 'bim_libraries']::text[]
    and cardinality(designer_resources) =
      ('models_3d' = any(designer_resources))::int
      + ('textures' = any(designer_resources))::int
      + ('bim_libraries' = any(designer_resources))::int
  );

grant insert (designer_resources), update (designer_resources)
on public.contractors to authenticated;

comment on column public.contractors.designer_resources is
  'Material categories marked as available on the studio drive. Uses the existing contractor row policies.';
