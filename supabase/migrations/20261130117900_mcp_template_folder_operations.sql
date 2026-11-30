-- Guard approved folder management and template moves while reusing the
-- existing move_templates_to_folder transaction and template constraints.

create function private.guard_ai_template_folder_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  action public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
begin
  if action_id is null then return new; end if;
  select a.* into action from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid());
  if not found then return new; end if;
  if action.operation not in ('create_template_folder','rename_template_folder') then return new; end if;
  if action.status<>'claimed' or action.guarded_write_at is null
    or not coalesce(private.is_studio_admin(action.studio_id),false)
  then raise insufficient_privilege using message='Approved studio administrator template folder action required'; end if;

  request:=action.payload->'request';
  snapshot:=action.payload#>'{preview,snapshot}';
  if action.operation='create_template_folder' then
    if tg_op<>'INSERT' or new.studio_id is distinct from action.studio_id
      or new.kind is distinct from request->>'kind'
      or new.name is distinct from request->>'name'
    then raise insufficient_privilege using message='Template folder creation differs from the approved action'; end if;
  else
    if tg_op<>'UPDATE' or old.studio_id is distinct from action.studio_id
      or old.id is distinct from (request->>'folderId')::uuid
      or old.id is distinct from (snapshot->>'folderId')::uuid
      or old.kind is distinct from snapshot->>'kind'
      or old.name is distinct from snapshot->>'name'
      or new.name is distinct from request->>'name'
      or (to_jsonb(new)-'name') is distinct from (to_jsonb(old)-'name')
    then raise exception 'Template folder changed after approval'; end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_ai_template_folder_write() from public,anon,authenticated,service_role;
create trigger guard_ai_template_folder_write_before_insert_or_update
before insert or update on public.template_folders
for each row execute function private.guard_ai_template_folder_write();

create function private.guard_ai_template_folder_move()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  action public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
  expected jsonb;
  folder_name text;
  folder_kind text;
  expected_kind text;
  destination_id uuid;
begin
  if action_id is null then return new; end if;
  select a.* into action from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid());
  if not found then return new; end if;
  if action.operation<>'move_templates_to_folder' then return new; end if;
  if action.status<>'claimed' or action.guarded_write_at is null
    or not coalesce(private.is_studio_admin(action.studio_id),false)
  then raise insufficient_privilege using message='Approved studio administrator template move required'; end if;

  request:=action.payload->'request';
  snapshot:=action.payload#>'{preview,snapshot}';
  expected_kind:=case tg_table_name
    when 'project_templates' then 'project'
    when 'checklist_templates' then 'checklist'
    else null end;
  if expected_kind is null or request->>'kind' is distinct from expected_kind
    or snapshot->>'kind' is distinct from expected_kind
    or old.studio_id is distinct from action.studio_id or new.studio_id is distinct from action.studio_id
    or old.id is distinct from new.id or old.name is distinct from new.name
    or old.updated_at is distinct from new.updated_at
    or (to_jsonb(new)-'folder_id'-'updated_at') is distinct from (to_jsonb(old)-'folder_id'-'updated_at')
    or not exists (select 1 from jsonb_array_elements_text(request->'templateIds') selected(value)
      where selected.value=old.id::text)
  then raise insufficient_privilege using message='Template move differs from the approved batch'; end if;

  select item into expected from jsonb_array_elements(snapshot->'templates') item
  where item->>'id'=old.id::text;
  if expected is null or old.name is distinct from expected->>'name'
    or old.updated_at is distinct from (expected->>'updatedAt')::timestamptz
    or old.folder_id is distinct from nullif(expected->>'folderId','')::uuid
  then raise exception 'Template changed after folder move approval'; end if;

  if old.folder_id is null then
    if expected->>'folderName' is not null then raise exception 'Template origin folder changed after approval'; end if;
  else
    select folder.name,folder.kind into folder_name,folder_kind from public.template_folders folder
    where folder.id=old.folder_id and folder.studio_id=action.studio_id for share;
    if not found or folder_kind is distinct from expected_kind
      or folder_name is distinct from expected->>'folderName'
    then raise exception 'Template origin folder changed after approval'; end if;
  end if;

  destination_id:=nullif(request->>'destinationFolderId','')::uuid;
  if new.folder_id is distinct from destination_id then
    raise insufficient_privilege using message='Template destination differs from the approved action';
  end if;
  if destination_id is null then
    if snapshot->>'destinationFolderName' is not null then
      raise exception 'Template destination folder changed after approval';
    end if;
  else
    select folder.name,folder.kind into folder_name,folder_kind from public.template_folders folder
    where folder.id=destination_id and folder.studio_id=action.studio_id for share;
    if not found or folder_kind is distinct from expected_kind
      or folder_name is distinct from snapshot->>'destinationFolderName'
    then raise exception 'Template destination folder changed after approval'; end if;
  end if;
  return new;
end;
$$;
revoke all on function private.guard_ai_template_folder_move() from public,anon,authenticated,service_role;
create trigger guard_ai_template_folder_move_before_update
before update on public.project_templates
for each row execute function private.guard_ai_template_folder_move();
create trigger guard_ai_template_folder_move_before_update
before update on public.checklist_templates
for each row execute function private.guard_ai_template_folder_move();

create function public.move_mcp_templates_to_folder()
returns void language plpgsql security definer set search_path = '' as $$
declare
  action public.ai_integration_action_intents;
  request jsonb;
  template_ids uuid[];
begin
  select a.* into action from public.ai_integration_action_intents a
  where a.id=private.ai_integration_domain_intent_id() and a.user_id=(select auth.uid())
    and a.operation='move_templates_to_folder' and a.status='claimed' and a.guarded_write_at is not null
  for update;
  if not found or not coalesce(private.is_studio_admin(action.studio_id),false) then
    raise insufficient_privilege using message='Approved template move required';
  end if;
  request:=action.payload->'request';
  select array_agg(value::uuid order by ordinality) into template_ids
  from jsonb_array_elements_text(request->'templateIds') with ordinality;
  perform public.move_templates_to_folder(
    action.studio_id, request->>'kind', template_ids, (request->>'destinationFolderId')::uuid
  );
end;
$$;
revoke all on function public.move_mcp_templates_to_folder() from public,anon,authenticated,service_role;
grant execute on function public.move_mcp_templates_to_folder() to authenticated;

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint) values
  ('list_template_folders','studioflow:read',true,null),
  ('create_template_folder','studioflow:write',true,'POST /template_folders'),
  ('rename_template_folder','studioflow:write',true,'PATCH /template_folders'),
  ('move_templates_to_folder','studioflow:write',true,'POST /rpc/move_mcp_templates_to_folder');

notify pgrst,'reload schema';
