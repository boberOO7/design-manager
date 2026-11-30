-- Bind the new workflow actions to the approved payload and the exact row
-- version read during preview. Existing project and invitation triggers remain
-- responsible for the underlying StudioFlow business rules.

insert into private.ai_integration_domain_tools(operation, required_scope, admin_only, mutation_endpoint) values
  ('change_project_lifecycle','studioflow:write',true,'PATCH /projects'),
  ('archive_project','studioflow:write',true,'PATCH /projects'),
  ('restore_project','studioflow:write',true,'PATCH /projects'),
  ('respond_calendar_invitation','studioflow:write',false,'PATCH /calendar_event_invites');

create function private.guard_ai_project_lifecycle_action()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
  expected_status text;
begin
  if action_id is null or (new.status is not distinct from old.status and new.archived_at is not distinct from old.archived_at) then
    return new;
  end if;

  select a.* into intent from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.studio_id=old.studio_id
    and a.operation in ('change_project_lifecycle','archive_project','restore_project')
    and a.status='claimed' and a.guarded_write_at is not null
  for update;
  if not found or not coalesce(private.is_studio_admin(old.studio_id),false) then
    raise insufficient_privilege using message='Approved administrator project lifecycle action required';
  end if;

  request := intent.payload->'request';
  snapshot := intent.payload#>'{preview,snapshot}';
  if request->>'projectId' is distinct from old.id::text
    or nullif(snapshot->>'updatedAt','')::timestamptz is distinct from old.updated_at
    or snapshot->>'status' is distinct from old.status
    or nullif(snapshot->>'archivedAt','')::date is distinct from old.archived_at
    or nullif(snapshot->>'completedAt','')::date is distinct from old.completed_at
    or nullif(snapshot->>'stageConfigurationVersion','')::integer is distinct from old.stage_configuration_version
  then
    raise exception 'Project changed after lifecycle action approval';
  end if;

  if intent.operation='change_project_lifecycle' then
    expected_status := case request->>'action'
      when 'start' then 'active'
      when 'pause' then 'paused'
      when 'resume' then 'active'
      when 'complete' then 'completed'
      when 'reopen' then 'active'
      when 'return_to_planned' then 'planned'
      else null end;
    if request->>'action' is null or new.status is distinct from expected_status or new.archived_at is not null then
      raise insufficient_privilege using message='Project lifecycle change differs from the approved action';
    end if;
  elsif intent.operation='archive_project' then
    if new.status<>'archived' or new.archived_at is null or new.completed_at is distinct from old.completed_at then
      raise insufficient_privilege using message='Project archive differs from the approved action';
    end if;
  else
    expected_status := case when old.completed_at is not null then 'completed' else 'paused' end;
    if (old.status<>'archived' and old.archived_at is null)
      or new.status is distinct from expected_status or new.archived_at is not null
      or new.completed_at is distinct from old.completed_at
    then
      raise insufficient_privilege using message='Project restore differs from the approved action';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.guard_ai_project_lifecycle_action() from public, anon, authenticated, service_role;
create trigger guard_ai_project_lifecycle_action_before_update
before update of status, archived_at on public.projects
for each row execute function private.guard_ai_project_lifecycle_action();

create function private.guard_ai_calendar_invitation_response()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
  event_studio_id uuid;
begin
  if action_id is null or new.status is not distinct from old.status then return new; end if;

  select event.studio_id into event_studio_id from public.calendar_events event where event.id=old.event_id;
  select a.* into intent from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.studio_id=event_studio_id
    and a.operation='respond_calendar_invitation'
    and a.status='claimed' and a.guarded_write_at is not null
  for update;
  if not found then
    raise insufficient_privilege using message='Approved calendar invitation response required';
  end if;

  request := intent.payload->'request';
  snapshot := intent.payload#>'{preview,snapshot}';
  if request->>'inviteId' is distinct from old.id::text
    or request->>'response' is distinct from new.status::text
    or snapshot->>'eventId' is distinct from old.event_id::text
    or snapshot->>'status' is distinct from old.status::text
    or nullif(snapshot->>'respondedAt','')::timestamptz is distinct from old.responded_at
    or old.user_id is distinct from (select auth.uid())
    or new.event_id is distinct from old.event_id
    or new.user_id is distinct from old.user_id
    or new.status not in ('accepted','declined')
  then
    raise insufficient_privilege using message='Invitation response differs from the approved action';
  end if;
  return new;
end;
$$;
revoke execute on function private.guard_ai_calendar_invitation_response() from public, anon, authenticated, service_role;
create trigger guard_ai_calendar_invitation_response_before_update
before update of status on public.calendar_event_invites
for each row execute function private.guard_ai_calendar_invitation_response();

notify pgrst,'reload schema';
