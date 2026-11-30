-- Bind CRM conversion to the approved lead, project and template, then use the existing atomic project workflow.
create or replace function public.ai_integration_create_project_from_template(
  p_project jsonb,
  p_stage_assignees jsonb,
  p_template_id uuid default null,
  p_expected_template_updated_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  project_input jsonb;
  expected_project jsonb;
  expected_assignees jsonb;
  template_updated_at timestamptz;
  template_project_type text;
  lead_id uuid;
  lead_status text;
  lead_project_id uuid;
  lead_updated_at timestamptz;
begin
  if action_id is null then
    raise insufficient_privilege using message='Approved StudioFlow action required';
  end if;

  select a.* into intent
  from public.ai_integration_action_intents a
  where a.id=action_id and a.user_id=(select auth.uid()) and a.operation in ('create_project_from_template','convert_crm_lead_to_project')
    and a.status='claimed' and a.guarded_write_at is not null
  for update;
  if not found or not coalesce(private.is_studio_admin(intent.studio_id),false) then
    raise insufficient_privilege using message='Approved StudioFlow project creation required';
  end if;

  request := intent.payload->'request';
  project_input := request->'project';
  expected_project := jsonb_build_object(
    'studio_id',intent.studio_id,
    'name',project_input->'name',
    'project_type',project_input->'project_type',
    'project_type_custom',case when project_input->>'project_type'='other' then coalesce(project_input->'project_type_custom','null'::jsonb) else 'null'::jsonb end,
    'country_code',project_input->'country_code',
    'city',to_jsonb(nullif(btrim(project_input->>'city'),'')),
    'city_geonames_id',coalesce(project_input->'city_geonames_id','null'::jsonb),
    'site_address',to_jsonb(nullif(btrim(project_input->>'site_address'),'')),
    'client_name',to_jsonb(nullif(btrim(project_input->>'client_name'),'')),
    'description',to_jsonb(nullif(btrim(project_input->>'description'),'')),
    'total_area_m2',project_input->'total_area_m2',
    'priority',project_input->'priority',
    'start_date',coalesce(project_input->'start_date','null'::jsonb),
    'due_date',coalesce(project_input->'due_date','null'::jsonb),
    'directions',coalesce(request->'directions','[]'::jsonb)
  );
  select coalesce(jsonb_agg(jsonb_build_object(
      'stage',assignment->'stage', 'assignee_id',assignment->'assigneeId'
    ) order by ordinality),'[]'::jsonb)
  into expected_assignees
  from jsonb_array_elements(coalesce(request->'stageAssignees','[]'::jsonb)) with ordinality as rows(assignment,ordinality);

  if intent.operation='convert_crm_lead_to_project' then
    lead_id := (request->>'leadId')::uuid;
    select l.status::text,l.project_id,l.updated_at into lead_status,lead_project_id,lead_updated_at from public.crm_leads l
    where l.id=lead_id and l.studio_id=intent.studio_id for update;
    if not found or lead_project_id is not null or lead_status in ('lost','invalid')
      or lead_status is distinct from intent.payload#>>'{preview,snapshot,leadStatus}'
      or lead_updated_at is distinct from (intent.payload#>>'{preview,snapshot,leadUpdatedAt}')::timestamptz
    then raise exception 'CRM lead changed after approval or is unavailable'; end if;
    expected_project := expected_project || jsonb_build_object('source_lead_id',lead_id);
  end if;

  if p_project is distinct from expected_project
    or p_stage_assignees is distinct from expected_assignees
    or p_template_id is distinct from nullif(request->>'templateId','')::uuid
    or p_expected_template_updated_at is distinct from nullif(intent.payload#>>'{preview,snapshot,templateUpdatedAt}','')::timestamptz
  then
    raise insufficient_privilege using message='Project creation differs from the approved action';
  end if;

  if p_template_id is not null then
    select t.updated_at,t.project_type into template_updated_at,template_project_type
    from public.project_templates t
    where t.id=p_template_id and t.studio_id=intent.studio_id and t.is_active
    for share;
    if not found or template_updated_at is distinct from p_expected_template_updated_at
      or template_project_type is distinct from project_input->>'project_type'
    then
      raise exception 'Project template changed after approval';
    end if;
  elsif p_expected_template_updated_at is not null then
    raise insufficient_privilege using message='Unexpected project template version';
  end if;

  return public.create_project_from_template(p_project,p_stage_assignees,p_template_id);
end;
$$;

insert into private.ai_integration_domain_tools(operation,required_scope,admin_only,mutation_endpoint)
values ('convert_crm_lead_to_project','studioflow:crm',true,'POST /rpc/ai_integration_create_project_from_template');

create or replace function private.ai_integration_guard_crm_lead_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  action_id uuid := private.ai_integration_domain_intent_id();
  intent public.ai_integration_action_intents;
  request jsonb;
  snapshot jsonb;
  approved_record jsonb;
begin
  if action_id is null then return new; end if;
  select * into intent from public.ai_integration_action_intents action
  where action.id = action_id and action.user_id = (select auth.uid()) for share;
  if not found or not private.ai_integration_lock_write_context(intent.grant_id,intent.user_id,intent.studio_id,intent.operation)
    or not private.is_active_crm_admin(intent.studio_id) then
    raise insufficient_privilege using message = 'CRM access is no longer authorized';
  end if;
  request := intent.payload->'request';
  snapshot := intent.payload#>'{preview,snapshot}';

  if tg_op = 'INSERT' and intent.operation = 'create_crm_lead' then
    approved_record := snapshot->'record';
    if approved_record is null or new.studio_id is distinct from intent.studio_id or new.internal_notes is not null
      or new.invalid_reason is not null or new.project_id is not null or new.last_contacted_at is not null
      or (to_jsonb(new) - array['id','created_at','updated_at','invalid_reason','last_contacted_at','project_id','internal_notes'])
        is distinct from approved_record then
      raise exception 'CRM lead differs from the approved action';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and intent.operation = 'update_crm_lead' then
    approved_record := snapshot->'record';
    if old.id is distinct from (request->>'leadId')::uuid or old.studio_id is distinct from intent.studio_id
      or old.updated_at is distinct from (snapshot->>'updatedAt')::timestamptz
      or approved_record is null or new.internal_notes is distinct from old.internal_notes
      or new.status is distinct from old.status or new.invalid_reason is distinct from old.invalid_reason
      or new.project_id is distinct from old.project_id or new.last_contacted_at is distinct from old.last_contacted_at
      or (to_jsonb(new) - array['id','studio_id','created_at','updated_at','invalid_reason','last_contacted_at','project_id','internal_notes','status'])
        is distinct from approved_record then
      raise exception 'CRM lead differs from the approved action';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and intent.operation = 'update_crm_lead_status' then
    if old.id is distinct from (request->>'leadId')::uuid or old.studio_id is distinct from intent.studio_id
      or old.updated_at is distinct from (snapshot->>'updatedAt')::timestamptz
      or old.status is distinct from snapshot->>'status'
      or old.invalid_reason::text is distinct from snapshot->>'invalidReason'
      or old.next_contact_at is distinct from nullif(snapshot->>'nextContactAt','')::timestamptz
      or new.status::text is distinct from request->>'status'
      or new.invalid_reason::text is distinct from (case when request->>'status' = 'invalid' then request->>'invalidReason' else null end)
      or new.next_contact_at is distinct from (case when request->>'status' = 'invalid' then null else old.next_contact_at end)
      or (to_jsonb(new) - array['status','invalid_reason','next_contact_at','updated_at'])
        is distinct from (to_jsonb(old) - array['status','invalid_reason','next_contact_at','updated_at']) then
      raise exception 'CRM lead status differs from the approved action';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and intent.operation = 'update_crm_lead_follow_up' then
    if old.id is distinct from (request->>'leadId')::uuid or old.studio_id is distinct from intent.studio_id
      or old.updated_at is distinct from (snapshot->>'updatedAt')::timestamptz
      or old.status is distinct from snapshot->>'status'
      or old.next_contact_at is distinct from nullif(snapshot->>'currentNextContactAt','')::timestamptz
      or old.last_contacted_at is distinct from nullif(snapshot->>'currentLastContactedAt','')::timestamptz
      or (request->>'action' = 'schedule' and (old.status = 'invalid'
        or new.next_contact_at is distinct from (snapshot->>'nextContactAt')::timestamptz))
      or (request->>'action' <> 'schedule' and new.next_contact_at is not null)
      or new.last_contacted_at is distinct from old.last_contacted_at
      or (to_jsonb(new) - array['next_contact_at','last_contacted_at','updated_at'])
        is distinct from (to_jsonb(old) - array['next_contact_at','last_contacted_at','updated_at']) then
      raise exception 'CRM lead follow-up differs from the approved action';
    end if;
    if request->>'action' = 'complete' then
      new.last_contacted_at := intent.decided_at;
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' and intent.operation = 'convert_crm_lead_to_project' then
    if old.id is distinct from (request->>'leadId')::uuid or old.studio_id is distinct from intent.studio_id
      or old.project_id is not null or old.status in ('lost','invalid')
      or old.status::text is distinct from snapshot->>'leadStatus'
      or old.updated_at is distinct from (snapshot->>'leadUpdatedAt')::timestamptz
      or new.status is distinct from 'won'::public.crm_lead_status
      or (to_jsonb(new) - array['status','project_id','updated_at'])
        is distinct from (to_jsonb(old) - array['status','project_id','updated_at'])
      or not exists (
        select 1 from public.projects project
        where project.id=new.project_id and project.studio_id=intent.studio_id
          and project.created_by=intent.user_id and project.name=request#>>'{project,name}'
          and project.xmin=pg_current_xact_id()::xid
      ) then
      raise exception 'CRM project link differs from the approved action';
    end if;
    return new;
  end if;

  raise exception 'AI approval does not authorize this CRM lead mutation';
end;
$$;
