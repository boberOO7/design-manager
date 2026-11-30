-- Add exact read endpoints and audit actions for MCP Read Coverage 2.0.
-- A visible series occurrence must not reappear when its replacement is
-- outside the caller's work calendar. Project only the original series key.
create function public.get_work_calendar_override_keys(p_studio_id uuid, p_series_ids uuid[])
returns table (series_id uuid, occurrence_start timestamptz)
language sql stable security definer
set search_path = ''
as $$
  select parent.id, child.occurrence_start
  from public.calendar_events parent
  join public.calendar_events child on child.studio_id = parent.studio_id and child.series_id = parent.id
  where (select auth.jwt()->>'role') = 'studioflow_mcp'
    and current_setting('transaction_read_only') = 'on'
    and cardinality(p_series_ids) between 1 and 100
    and parent.studio_id = p_studio_id
    and parent.id = any(p_series_ids)
    and parent.series_id is null
    and parent.recurrence_rule is not null
    and parent.cancelled_at is null
    and parent.event_type <> 'interview'
    and parent.recruiting_cycle_id is null
    and child.occurrence_start is not null
    and private.can_view_calendar_event(parent.id);
$$;

revoke all on function public.get_work_calendar_override_keys(uuid, uuid[]) from public, anon;
grant execute on function public.get_work_calendar_override_keys(uuid, uuid[]) to authenticated;

create or replace function studioflow_mcp_private.pre_request()
returns void
language plpgsql
set search_path = ''
as $$
declare
  claims jsonb;
  proof text;
  proof_epoch text;
  request_method text;
  request_path text;
begin
  claims := current_setting('request.jwt.claims', true)::jsonb;
  if current_user <> 'studioflow_mcp' then
    -- A native OAuth JWT issued without the hook must not acquire ordinary
    -- Data API permissions under the authenticated role.
    if nullif(claims->>'client_id', '') is not null then
      raise insufficient_privilege using message = 'StudioFlow delegation cannot access the Data API';
    end if;
    return;
  end if;

  proof := current_setting('request.headers', true)::jsonb->>'x-studioflow-delegated-read';
  request_method := coalesce(current_setting('request.method', true), '');
  request_path := coalesce(current_setting('request.path', true), '');
  if claims->>'role' is distinct from 'studioflow_mcp'
    or claims->>'sub' is distinct from '00000000-0000-0000-0000-000000000001'
    or claims->>'scope' is distinct from 'email'
    or current_setting('transaction_read_only') is distinct from 'on'
    or request_method not in ('GET', 'HEAD')
    or request_path not in (
      '/studio_members', '/profiles', '/projects', '/tasks', '/project_task_stage_columns',
      '/task_deadline_completions', '/task_schedule_dependencies', '/calendar_events', '/work_log_entries',
      '/productivity_attributions', '/notifications', '/project_activity', '/rpc/get_personal_task_ids',
      '/task_active_deadlines', '/task_checklist_items', '/task_comments', '/task_corrections',
      '/task_correction_events', '/task_deadlines', '/task_review_rounds', '/task_status_periods',
      '/project_members', '/project_work_directions', '/calendar_event_invites', '/calendar_event_participants',
      '/time_off_requests', '/studio_days_off', '/work_log_days', '/review_timer_sessions',
      '/rpc/get_calendar_coworker_availability', '/rpc/get_work_log_aggregation',
      '/rpc/get_work_calendar_override_keys'
    )
    or proof is null or proof !~ '^[0-9]{10,12}[.][0-9a-f]{64}$'
  then
    raise insufficient_privilege using message = 'StudioFlow delegation cannot access the Data API';
  end if;

  proof_epoch := split_part(proof, '.', 1);
  if abs(proof_epoch::bigint - floor(extract(epoch from statement_timestamp()))) > 30
    or not studioflow_mcp_private.read_permitted(claims, proof_epoch, request_method, request_path, split_part(proof, '.', 2))
  then
    raise insufficient_privilege using message = 'StudioFlow delegation cannot access the Data API';
  end if;

  -- The authenticated RLS policies see the bound actor only during this
  -- broker-authorized, read-only PostgREST transaction.
  perform set_config('request.jwt.claims', jsonb_set(claims, '{sub}', claims->'studioflow_actor_id')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

alter table public.ai_integration_audit
  drop constraint ai_integration_audit_action_check,
  add constraint ai_integration_audit_action_check check (action in (
    'consent_approved','grant_revoked','token_exchange','refresh_replay','tenant_disabled','write_access_changed',
    'list_my_tasks','list_projects','project_health','list_calendar','personal_productivity',
    'team_productivity','list_notifications','daily_briefing','list_project_changes','list_work_log',
    'search_tasks','task_detail','task_collection','search_projects','project_detail',
    'team_directory','team_member_detail','team_activity','productivity_analysis','work_log_analysis','list_work_log_entries',
    'production_statistics','calendar_statistics','work_statistics','productivity_comparison','calendar_event_details','list_time_off','list_work_notifications'
  ));

create or replace function public.ai_integration_audit_tool(
  p_grant_id uuid, p_operation text, p_success boolean
)
returns void language plpgsql security definer set search_path = '' as $$
declare v_grant public.ai_integration_grants;
begin
  if p_operation not in (
    'list_my_tasks','list_projects','project_health','list_calendar','personal_productivity',
    'team_productivity','list_notifications','daily_briefing','list_project_changes','list_work_log',
    'search_tasks','task_detail','task_collection','search_projects','project_detail',
    'team_directory','team_member_detail','team_activity','productivity_analysis','work_log_analysis','list_work_log_entries',
    'production_statistics','calendar_statistics','work_statistics','productivity_comparison','calendar_event_details','list_time_off','list_work_notifications'
  ) then raise exception 'Invalid integration operation'; end if;
  select g.* into v_grant from public.ai_integration_grants g
  join public.ai_integration_settings s on s.studio_id=g.studio_id and s.enabled
  join public.studio_members sm on sm.studio_id=g.studio_id and sm.user_id=g.user_id and sm.is_active
  join public.profiles p on p.id=sm.user_id and p.is_active
  where g.id=p_grant_id and g.revoked_at is null and g.expires_at>now()
    and (select count(*) from public.studio_members active_member
      where active_member.user_id=g.user_id and active_member.is_active)=1
  for update of g;
  if not found then raise exception 'Active integration grant not found'; end if;
  if p_success and p_operation in (
    'team_productivity','team_activity','production_statistics','calendar_statistics','work_statistics','productivity_analysis','productivity_comparison'
  ) and not exists (
    select 1 from public.studio_members sm where sm.user_id=v_grant.user_id
      and sm.studio_id=v_grant.studio_id and sm.is_active and sm.system_role='admin'
  ) then
    insert into public.ai_integration_audit(user_id,studio_id,client_id,action,outcome)
      values(v_grant.user_id,v_grant.studio_id,v_grant.client_id,p_operation,'denied');
    return;
  end if;
  insert into public.ai_integration_audit(user_id,studio_id,client_id,action,outcome)
    values(v_grant.user_id,v_grant.studio_id,v_grant.client_id,p_operation,
      case when p_success then 'success' else 'denied' end);
  if p_success then
    update public.ai_integration_grants set last_used_at = statement_timestamp()
      where id = v_grant.id and (last_used_at is null or last_used_at < statement_timestamp());
  end if;
end;
$$;
